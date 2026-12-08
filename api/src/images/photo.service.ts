import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

import { bodyLooks } from '../body/body';
import { BodyService } from '../body/body.service';
import {
  Appearance,
  Fit,
  Lora,
  adapterStamp,
  bodyUnder,
  imagePromptFor,
} from '../companions/appearance';
import {
  ResolvedOutfit,
  outfitEffectOf,
  resolveOutfit,
  stayedOutOvernight,
  wornAs,
} from './clothing';
import { ComfyClient } from './comfy.client';
import { CHOSEN_CAMERA, lightAtHour } from './daylight';
import { Taken } from './taken';
import { PhotoCheckService } from './photo-check.service';

const ENRICH_BUDGET_MS = 30_000;
import { FaceState, expressionFor } from './expression';
import { DEFAULT_LIMITS, GpuBusy, GpuPermit, GpuQueue } from './gpu-queue';
import { ImageStore } from './image-store';
import { ImagesRepository } from './images.repository';
import { OutfitRepository } from './outfit.repository';
import { PhotoPromptService } from './photo-prompt.service';
import {
  detailOmitted,
  fitFor,
  negativeFor,
  photoIsAttached,
  sceneFor,
  urgencyFor,
} from './photo';
import {
  WhereSheIs,
  cannotRightNow,
  couldPhotograph,
  placeClaimsIn,
} from './plausible-photo';
import {
  fillWorkflow,
  framingFrom,
  graphFor,
  HeldBy,
  negativeIn,
  someSeed,
  Workflows,
} from './workflow';
import type { Models } from './workflow';
import { COMFY_MODELS, COMFY_WORKFLOW } from './workflow.provider';

export interface PhotoResult {
  told: string;

  photo?: {
    path: string;
    bytes: number;
    description: string;
    seed: number;

    prompt: string;
  };
}

export interface PhotoPlan {
  userId: string;
  companionId: string;
  conversationId: string | null;

  groupId?: string | null;
  what: string;
  subject?: 'self' | 'scene';

  heldBy?: HeldBy;
  fit: Fit;
  seed: number;

  brief: string;

  fallback: string;
  lora: Lora | null;

  stated?: string | null;

  takenAt: string;

  when?: string | null;
  outfit: ResolvedOutfit | null;
  urgency: 'waiting' | 'whenever';

  chance: string;

  omitted: string[];
}

export type Prepared = { declined: string } | { plan: PhotoPlan };

export interface PhotoRequest {
  userId: string;
  companionId: string;
  conversationId: string | null;

  taken?: Taken | null;

  groupId?: string | null;

  what: string;

  subject?: 'self' | 'scene';

  heldBy?: HeldBy;

  setting?: string | null;

  framing?: string | null;

  wearing?: string | null;

  fit?: Fit | null;

  light?: string | null;
  camera?: string | null;
  background?: string | null;

  expression?: string | null;

  feeling?: FaceState | null;

  looks?: string | null;

  theyAsked: boolean;

  where: WhereSheIs;
  appearance: Appearance | null;
  lora: Lora | null;

  current?: readonly string[];
  gender?: string | null;
  closeness: number;

  companionHour?: number | null;

  signal?: AbortSignal;
}

@Injectable()
export class PhotoService {
  private readonly logger = new Logger(PhotoService.name);

  private readonly queue: GpuQueue;

  constructor(
    private readonly comfy: ComfyClient,
    private readonly store: ImageStore,
    private readonly images: ImagesRepository,
    private readonly outfits: OutfitRepository,
    private readonly prompts: PhotoPromptService,

    @Optional()
    @Inject(COMFY_WORKFLOW)
    private readonly workflows: Workflows | null = null,

    @Optional()
    @Inject(COMFY_MODELS)
    private readonly models: Models = {},

    @Optional()
    @Inject(BodyService)
    private readonly body: BodyService | null = null,

    @Optional()
    @Inject(PhotoCheckService)
    private readonly checker: PhotoCheckService | null = null,
  ) {
    const atOnce = (comfy as Partial<ComfyClient> | undefined)?.concurrency;
    this.queue = new GpuQueue({
      ...DEFAULT_LIMITS,
      atOnce: typeof atOnce === 'number' ? atOnce : DEFAULT_LIMITS.atOnce,
    });
  }

  tryReserveSlot(): GpuPermit | null {
    return this.queue.tryAcquire();
  }

  hasFreeSlot(): boolean {
    return this.queue.free > 0;
  }

  get available(): boolean {
    return this.workflows !== null;
  }

  private async outfitNow(
    request: PhotoRequest,
    now: Date,
  ): Promise<ResolvedOutfit | null> {
    const said = request.wearing?.trim();
    if (said) return { wearing: said, condition: 'fresh', from: 'stated' };

    if (request.taken) return null;

    if (request.subject === 'scene') return null;

    const last = await this.outfits
      .lastWorn(request.userId, request.companionId)
      .catch((err: unknown) => {
        this.logger.warn(`Could not read last outfit: ${String(err)}`);
        return null;
      });

    const inherited = resolveOutfit({
      wearing: null,
      last,
      hour: request.companionHour,
      now,

      awayOvernight: stayedOutOvernight(request.where.doing),
    });

    if (!inherited) return null;

    const unsupported = placeClaimsIn(inherited.wearing).filter(
      (claim) => !couldPhotograph(claim, request.where),
    );
    if (unsupported.length) {
      this.logger.debug(
        `Not inheriting "${inherited.wearing}": nothing puts them at ${unsupported.join(', ')}`,
      );
      return null;
    }

    return inherited;
  }

  async prepare(request: PhotoRequest): Promise<Prepared> {
    const { what, userId, companionId } = request;

    const chance = couldPhotograph(what, request.where);
    if (!chance) {
      this.logger.debug(`No photo of "${what}": nothing puts them there`);
      return { declined: cannotRightNow(what) };
    }

    const claims = [
      request.setting?.trim(),
      ...[
        request.framing,
        request.background,
        request.camera,
        request.light,
        request.expression,
        request.wearing,

        request.taken?.said,
      ].flatMap((field) => placeClaimsIn(field ?? '')),
    ].filter((claim): claim is string => !!claim);

    for (const elsewhere of new Set(claims)) {
      const there = couldPhotograph(elsewhere, request.where);
      if (!there) {
        this.logger.debug(
          `No photo at "${elsewhere}": nothing puts them there`,
        );
        return { declined: cannotRightNow(elsewhere) };
      }
    }

    if (!this.workflows) {
      return { declined: cannotRightNow(what) };
    }

    const fit = fitFor(request.fit, request.closeness);
    const seed = someSeed();

    const now = new Date();

    const stated = request.wearing;
    const outfit = await this.outfitNow(request, now);

    const wearing = wornAs(outfit) ?? request.wearing;

    const workflow = graphFor(this.workflows, {
      subject: request.subject,
      heldBy: request.heldBy,
    });

    const body = bodyUnder(request.appearance, fit);

    const looks =
      request.subject === 'scene' || request.taken
        ? null
        : request.looks !== undefined
          ? request.looks
          : this.body
            ? await untilAborted(
                this.body
                  .now(request.userId, request.companionId)
                  .then((now) => (now ? bodyLooks(now) : null))
                  .catch(() => null),
                request.signal,
              )
            : null;

    const composed = (floor: { light?: string; camera?: string } = {}) => {
      const scene = sceneFor({
        ...request,
        wearing,
        light: request.light?.trim() || floor.light,
        camera: request.camera?.trim() || floor.camera,
        fit,
        body,

        showing: [request.taken ? null : expressionFor(request.feeling), looks]
          .filter(Boolean)
          .join('; '),
      });

      return request.subject === 'scene'
        ? { prompt: scene, lora: null }
        : imagePromptFor({
            appearance: request.appearance,
            lora: request.lora,
            current: request.current,
            fit: 'dressed',
            scene,
            gender: request.gender,
            style: 'prose',
          });
    };

    const { prompt, lora } = composed(
      request.taken ? { light: lightAtHour(request.taken.hour) } : {},
    );

    const framing = framingFrom(workflow);

    const styled = (text: string) =>
      framing ? `${text.replace(/[.,\s]+$/, '')}. ${framing}` : text;

    const brief = styled(prompt);

    return {
      plan: {
        userId,
        companionId,
        conversationId: request.conversationId,
        groupId: request.groupId ?? null,
        what,
        subject: request.subject,

        heldBy:
          request.subject === 'scene'
            ? undefined
            : (request.heldBy ?? undefined),
        fit,
        seed,
        brief,
        fallback: styled(
          composed({
            light: lightAtHour(
              request.taken?.hour ?? request.companionHour ?? Number.NaN,
            ),
            camera: CHOSEN_CAMERA,
          }).prompt,
        ),
        lora,
        stated,
        takenAt: (request.taken?.at ?? now).toISOString(),
        when: request.taken?.said ?? null,
        outfit,
        urgency: urgencyFor(request.theyAsked),
        chance: chance.kind,
        omitted: detailOmitted(request),
      },
    };
  }

  async discard(path: string): Promise<void> {
    await this.images.forget(path);
    await this.store.remove(path);
  }

  async produce(
    plan: PhotoPlan,
    signal?: AbortSignal,

    permit?: GpuPermit,
  ): Promise<NonNullable<PhotoResult['photo']>> {
    if (!this.workflows) throw new Error('no image workflow is loaded');
    const workflow = graphFor(this.workflows, plan);

    let full = '';

    let generatedBytes: Buffer | undefined;
    const inSlot = <T>(work: () => Promise<T>): Promise<T> =>
      permit
        ? this.queue.within(permit, work)
        : this.queue.run(plan.urgency, work);
    const stored = await inSlot(async () => {
      const budget = AbortSignal.timeout(ENRICH_BUDGET_MS);
      const deadline = signal ? AbortSignal.any([budget, signal]) : budget;

      try {
        full = await this.prompts.enhance(
          {
            prompt: plan.brief,
            subject: plan.subject ?? 'self',
            fit: plan.fit,
            identityToken: plan.lora?.token,
            ...(plan.heldBy === 'other'
              ? { cameraHeldBy: 'someone else' as const }
              : {}),
          },
          deadline,
        );
      } catch (err) {
        if (signal?.aborted) throw err;

        full = plan.fallback;

        this.logger.warn(
          `Prompt enrichment failed for ${plan.companionId}, using the composed brief: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      const filled = fillWorkflow(workflow, {
        prompt: full,
        negative: negativeFor(plan.fit, negativeIn(workflow)),
        lora: plan.lora,
        models: this.models,
        seed: plan.seed,
      });
      const generated = await this.comfy.run(filled, signal);
      generatedBytes = generated.bytes;
      return this.store.put(generated.bytes, generated.contentType, signal);
    });

    const description = plan.when
      ? `${plan.what}, taken ${plan.when}`
      : plan.what;

    try {
      await this.images.record({
        userId: plan.userId,
        companionId: plan.companionId,
        conversationId: plan.conversationId,
        groupId: plan.groupId ?? null,
        path: stored.path,
        prompt: full,
        description,
        takenAt: new Date(plan.takenAt),
        seed: plan.seed,
        lora: adapterStamp(plan.lora),
      });
    } catch (err) {
      await this.store.remove(stored.path).catch((cleanup: unknown) => {
        this.logger.warn(
          `Could not remove unrecorded image ${stored.path}: ${String(cleanup)}`,
        );
      });
      throw err;
    }

    if (!plan.when) {
      await this.outfits
        .apply(
          outfitEffectOf({
            wearing: plan.stated,
            subject: plan.subject,
          }),
          { userId: plan.userId, companionId: plan.companionId },
          {
            said: plan.stated,
            at: new Date(plan.takenAt),

            condition: plan.outfit?.condition ?? 'fresh',

            worn: plan.outfit?.wearing,
            wornSince: plan.outfit?.since,
          },
        )
        .catch((err: unknown) => {
          this.logger.warn(`Could not record outfit: ${String(err)}`);
        });
    }

    this.logger.log(
      `Photo for ${plan.companionId}: ${plan.what} [${plan.fit}] via ${plan.chance} (${stored.bytes}b, ${full.length}-char prose prompt)` +
        (plan.omitted.length
          ? ` -- brief omitted ${plan.omitted.join(', ')}`
          : ''),
    );

    try {
      if (generatedBytes) {
        this.checker?.shadow(generatedBytes, {
          fit: plan.fit,
          companionId: plan.companionId,
          path: stored.path,
          what: plan.what,
        });
      }
    } catch (err) {
      this.logger.warn(`Photo check failed to start: ${String(err)}`);
    }

    return {
      path: stored.path,
      bytes: stored.bytes,
      description,
      seed: plan.seed,
      prompt: full,
    };
  }

  async take(request: PhotoRequest): Promise<PhotoResult> {
    const prepared = await this.prepare(request);
    if ('declined' in prepared) return { told: prepared.declined };

    try {
      const photo = await this.produce(prepared.plan, request.signal);
      return { told: photoIsAttached(request.what), photo };
    } catch (err) {
      if (err instanceof GpuBusy) {
        this.logger.debug(
          `Skipped an unprompted photo of "${request.what}": GPU busy`,
        );
      } else {
        const cause = (err as { cause?: unknown }).cause;
        this.logger.error(
          `Photo of "${request.what}" failed: ${
            err instanceof Error ? err.message : String(err)
          }${
            cause
              ? `\ncause: ${cause instanceof Error ? cause.message : JSON.stringify(cause)}`
              : ''
          }`,
        );
      }

      return { told: cannotRightNow(request.what) };
    }
  }
}

function untilAborted<T>(read: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return read;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    read.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', stop);
        reject(err);
      },
    );
  });
}
