import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import webpush, { WebPushError } from 'web-push';

import * as schema from '../../db/schema';
import { companions, pushSubscriptions } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { resolvePublicAssetUrl } from '../companions/companions.service';
import { PresenceService } from './presence.service';
import {
  buildGroupPushPayload,
  buildPushPayload,
  PushPayload,
} from './push.payload';

export type IncomingSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

type Vapid = { publicKey: string; privateKey: string; subject: string };

const TTL_SECONDS = 6 * 60 * 60;

@Injectable()
export class PushService {
  private logger = new Logger('PushService');
  private readonly vapid: Vapid | null;

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private presence: PresenceService,
    config: ConfigService,
  ) {
    this.vapid = vapidFrom(
      config.get<string>('VAPID_PUBLIC_KEY'),
      config.get<string>('VAPID_PRIVATE_KEY'),
      config.get<string>('VAPID_SUBJECT'),
    );

    if (this.vapid) {
      this.logger.log('Push notifications are on');
    } else {
      this.logger.log('VAPID keys are not set; push notifications are off');
    }
  }

  get available(): boolean {
    return this.vapid !== null;
  }

  publicKey(): string | null {
    return this.vapid?.publicKey ?? null;
  }

  async subscribe(
    userId: string,
    subscription: IncomingSubscription,
    showPreviews?: boolean,
  ): Promise<{ showPreviews: boolean }> {
    const [row] = await this.db
      .insert(pushSubscriptions)
      .values({
        userId,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        ...(showPreviews === undefined ? {} : { showPreviews }),
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId,
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
          ...(showPreviews === undefined ? {} : { showPreviews }),
        },
      })
      .returning({ showPreviews: pushSubscriptions.showPreviews });

    return { showPreviews: row.showPreviews };
  }

  async find(
    userId: string,
    endpoint: string,
  ): Promise<{ showPreviews: boolean } | null> {
    const [row] = await this.db
      .select({ showPreviews: pushSubscriptions.showPreviews })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, userId),
          eq(pushSubscriptions.endpoint, endpoint),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, userId),
          eq(pushSubscriptions.endpoint, endpoint),
        ),
      );
  }

  async notifyAway(
    userId: string,
    companionId: string,
    said: { messages: readonly string[]; photo: boolean; link?: boolean },
  ): Promise<void> {
    if (!this.vapid) return;
    if (!said.messages.length && !said.photo && !said.link) return;
    if (this.presence.isWatching(userId, companionId)) return;

    try {
      const subscriptions = await this.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId));
      if (!subscriptions.length) return;

      const [companion] = await this.db
        .select({ name: companions.name, imageUrl: companions.imageUrl })
        .from(companions)
        .where(eq(companions.id, companionId))
        .limit(1);
      if (!companion) return;

      await Promise.all(
        subscriptions.map((subscription) =>
          this.send(
            subscription,
            buildPushPayload({
              companionId,
              companionName: companion.name,
              icon: resolvePublicAssetUrl(companion.imageUrl),
              messages: said.messages,
              photo: said.photo,
              link: said.link ?? false,
              showPreviews: subscription.showPreviews,
            }),
          ),
        ),
      );
    } catch (err) {
      this.logger.warn(
        `Could not notify ${userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async notifyGroup(
    userId: string,
    groupId: string,
    turn: {
      title: string;

      icon?: string;
      lines: readonly { name: string; content: string }[];
    },
  ): Promise<void> {
    if (!this.vapid) return;
    if (!turn.lines.length) return;
    if (this.presence.isWatchingGroup(userId, groupId)) return;

    try {
      const subscriptions = await this.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId));
      await Promise.all(
        subscriptions.map((subscription) =>
          this.send(
            subscription,
            buildGroupPushPayload({
              groupId,
              title: turn.title,
              icon: turn.icon,
              lines: turn.lines,
              showPreviews: subscription.showPreviews,
            }),
          ),
        ),
      );
    } catch (err) {
      this.logger.warn(
        `Could not notify ${userId} of a group: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async send(
    subscription: typeof pushSubscriptions.$inferSelect,
    payload: PushPayload,
  ): Promise<void> {
    const vapid = this.vapid!;
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        {
          TTL: TTL_SECONDS,
          urgency: 'high',
          vapidDetails: vapid,
        },
      );
    } catch (err) {
      if (
        err instanceof WebPushError &&
        (err.statusCode === 404 || err.statusCode === 410)
      ) {
        await this.db
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.id, subscription.id));
        this.logger.log(`Removed expired push subscription ${subscription.id}`);
        return;
      }

      this.logger.warn(
        `Push to ${subscription.id} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

export function vapidFrom(
  publicKey: string | undefined,
  privateKey: string | undefined,
  subject: string | undefined,
): Vapid | null {
  const values = [publicKey, privateKey, subject].map((v) => v?.trim() ?? '');
  const set = values.filter(Boolean).length;
  if (set === 0) return null;
  if (set < 3) {
    throw new Error(
      'Push is half configured: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must all be set, or none of them. Generate a pair with `npx web-push generate-vapid-keys`.',
    );
  }

  const [pub, priv, subj] = values;

  webpush.setVapidDetails(subj, pub, priv);
  return { publicKey: pub, privateKey: priv, subject: subj };
}
