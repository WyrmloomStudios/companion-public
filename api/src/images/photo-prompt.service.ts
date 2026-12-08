import { Injectable } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import { Fit, subjectNounFor } from '../companions/appearance';
import { LEG_COVER, coversLegs } from './photo';

export const PHOTO_PROSE = [
  'Write the final image-generation prompt as a detailed photographic caption.',

  'Return only one coherent paragraph, using complete sentences and third-person visual description. Take as many words as the picture needs and no more; do not pad, and do not stop short of describing it. No headings, lists, tags, markdown or commentary.',
  'Describe the image as already visible: establish the subject and composition, then pose or arrangement, materials and surfaces, illumination, background depth and small physical details. Connect these naturally rather than listing attributes separated by commas.',
  'Use the supplied brief as the source of truth. Preserve the subject, identity, action, setting, garments, fit, chosen expression, emotional tells, camera position and supplied lighting. Do not change identity, age, body shape, gender, hair or distinctive marks.',

  'When the brief has an identityToken, it is the word the image model knows this person by, not a label, a code or a typo to tidy away. Begin the paragraph with it as the subject, exactly as given, with the same case and spacing and nothing between its words, then go straight on to what the person is doing. Do not replace it with a description such as "a tall person", and do not write about it as a name or a label ("identified as", "known as", "token").',
  'Add plausible photographic detail to things already present: fabric weave and folds, a worn seam, wood grain, ceramic glaze, reflections, restrained skin texture, a soft shadow or a small imperfection. For example, describe the soft worn collar and stitching of a denim jacket, the grain of a specified wooden table, or a faint condensation ring beside an existing cold drink. These are examples, not props to insert into every picture.',

  'Do not invent a new location, person, possession, garment, weather condition or activity, and do not fill a sparse brief with an unrelated story. These are claims about a real life and are checked elsewhere.',

  'A clothed subject is dressed from top to bottom. When the brief names only what is worn on top, also name what is worn on the legs in a few words, choosing something that suits the rest of the outfit, and describe it no further; it is the one garment you may add.',
  'Lighting, camera position and background depth are yours to supply when the brief does not. They are true of every photograph and are not claims about where the subject is, so if the brief is silent on them, decide them and describe them concretely: where the light comes from and how hard it is, where the camera sits and how much it holds, what is behind the subject and how far out of focus it falls. Where the brief does state any of them, keep what it says exactly and add only texture.',

  "A selfie is held in the subject's own hand at arm's length, at about eye level or a little above, with the face in the frame. A selfie that holds the whole body is taken in a mirror.",

  'When the brief says cameraHeldBy is someone else, it is not a selfie: another person took it from where they are, at a distance and angle a person holding a phone could reach, and they are out of the frame unless the brief puts them in it.',
  'For a scene photograph, keep the companion out of the frame: no added face, body, clothing or identity. For a portrait, preserve the described person and what they are wearing; never describe fewer, smaller or thinner garments than the brief does. The resolved fit is a hard constraint. Describe the clothes, not what they cover.',
  'Keep one clear composition. Rich texture must not crop away the requested subject, change the camera angle or replace the requested action. Avoid generic quality tags such as masterpiece, best quality or 8k. Aim for the density of a detailed vision-model caption, not keyword prompting.',
].join('\n');

const LOCATIVE =
  /\b(?:in|at|on|outside|inside|near|by|behind|beside|through|across|from)\s+(?:the\s+|a\s+|an\s+)?((?:[A-Z][a-z]+)(?:[ ](?:of|de|la|the|[A-Z][a-z]+))*)/g;

const NOT_A_PLACE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/i;

export function introducedPlaces(prose: string, brief: string): string[] {
  const known = brief.toLowerCase();
  const found = new Set<string>();

  for (const [, name] of prose.matchAll(LOCATIVE)) {
    const place = name.trim();

    if (!place || NOT_A_PLACE.test(place)) continue;

    if (known.includes(place.toLowerCase())) continue;

    found.add(place);
  }

  return [...found];
}

const WORD = '[\\p{L}\\p{N}\\p{M}_]';

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function asWords(words: readonly string[], flags: string): RegExp {
  return new RegExp(
    `(?<!${WORD})${words.map(literal).join('\\s+')}(?!${WORD})`,
    flags,
  );
}

export function hasIdentityToken(prose: string, token: string): boolean {
  return asWords([token.trim()], 'u').test(prose);
}

const PERSON = ['female', 'male', 'non-binary'].map(subjectNounFor).join('|');

const NOT_DESCRIBING =
  'and|or|with|of|in|on|at|by|a|an|the|another|other|second|both|each|every|some|several|one|two|three|this|that|these|those|its|their|my|your|our';

const PREDICATE = `(?=\\s*[,.;:]|\\s+(?:with|in|on|at|by|from|wearing|who|whose)(?!${WORD})|\\s+\\p{L}+(?:s|ed|ing)(?!${WORD}))`;

function openingSubject(noun: string): RegExp {
  const describing = `(?:(?!(?:${NOT_DESCRIBING})(?!${WORD}))[\\p{L}\\p{N}\\p{Pd}]+,?\\s+){0,3}`;
  return new RegExp(
    `^(an?|the)(\\s+${describing})(${noun})(?![\\p{L}\\p{N}\\p{M}_'’\\p{Pd}])${PREDICATE}`,
    'iu',
  );
}

export function withIdentityToken(prose: string, token: string): string | null {
  const exact = token.trim();
  if (!exact || hasIdentityToken(prose, exact)) return prose;

  const words = exact.split(/\s+/);

  const loose = asWords(words, 'iu').exec(prose);
  if (loose) {
    return (
      prose.slice(0, loose.index) +
      exact +
      prose.slice(loose.index + loose[0].length)
    );
  }

  if (words.length > 2) return null;
  const [id, noun] = words;
  if (asWords([id], 'iu').test(prose)) return null;

  const subject = openingSubject(noun ? literal(noun) : PERSON).exec(prose);
  if (!subject) return null;

  const [opening, article, describing, said] = subject;
  const rest = prose.slice(opening.length);

  const agreed =
    describing.trim() || /^the$/i.test(article)
      ? article
      : asCaseOf(article, /^[aeiou]/i.test(exact) ? 'an' : 'a');

  const named = noun ? exact : `${exact} ${said.toLowerCase()}`;

  return `${agreed}${describing}${named}${rest}`;
}

function asCaseOf(model: string, word: string): string {
  return model[0] === model[0].toUpperCase()
    ? word.charAt(0).toUpperCase() + word.slice(1)
    : word;
}

export interface PhotoPromptBrief {
  prompt: string;
  subject: 'self' | 'scene';
  fit: Fit;
  identityToken?: string;

  cameraHeldBy?: 'someone else';
}

@Injectable()
export class PhotoPromptService {
  constructor(private readonly llm: LlmService) {}

  async enhance(
    brief: PhotoPromptBrief,
    signal?: AbortSignal,
  ): Promise<string> {
    signal?.throwIfAborted();
    const written = (
      await this.llm.chat(
        PHOTO_PROSE,
        [{ role: 'user', content: JSON.stringify(brief) }],
        {
          temperature: 0.45,

          max_tokens: 6000,

          timeoutMs: 180000,

          maxRetries: 2,
          signal,
        },
      )
    ).trim();
    signal?.throwIfAborted();

    const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

    if (
      words(written) < words(brief.prompt) ||
      (written.match(/[.!?](?:\s|$)/g) ?? []).length < 4 ||
      /[\r\n]|^\s*(?:prompt|caption)\s*:/i.test(written)
    ) {
      throw new Error(
        'Photo prompt enrichment did not return a detailed prose paragraph',
      );
    }

    const token = brief.identityToken?.trim();

    const prose =
      token && brief.subject === 'self'
        ? withIdentityToken(written, token)
        : written;
    if (prose === null || (token && !hasIdentityToken(prose, token))) {
      throw new Error('Photo prompt enrichment dropped the identity token');
    }

    const invented = introducedPlaces(prose, brief.prompt);
    if (invented.length) {
      throw new Error(
        `Photo prompt enrichment introduced a place that was not in the brief: ${invented.join(', ')}`,
      );
    }

    const legs =
      brief.subject === 'self' && !coversLegs(prose)
        ? LEG_COVER[brief.fit]
        : undefined;
    if (legs && coversLegs(brief.prompt)) {
      throw new Error(
        'Photo prompt enrichment dropped what is worn on the legs',
      );
    }
    const withLegs = legs ? `, with ${legs}` : '';
    const coverage =
      brief.subject === 'self'
        ? brief.fit === 'dressed'
          ? `The subject is fully clothed in loose, relaxed-fit clothing of thick, heavyweight fabric${withLegs}.`
          : `The subject is in fitted clothing${withLegs}.`
        : '';
    return [prose, coverage].filter(Boolean).join(' ');
  }
}
