import { MessageAttachment } from '../database/message.repository';

export const MOST_GLANCES = 4;

export function undescribedPictures(
  attachments: readonly MessageAttachment[] | null | undefined,
): MessageAttachment[] {
  return (attachments ?? [])
    .filter((one) => one.isImage && !one.description?.trim())
    .slice(0, MOST_GLANCES);
}

export function attachmentSummary(
  attachments: readonly MessageAttachment[],
): string {
  if (!attachments.length) return '(no attachments)';

  const counts = { photo: 0, video: 0, link: 0, file: 0 };
  for (const attachment of attachments) {
    counts[
      attachment.kind === 'link'
        ? 'link'
        : attachment.isImage
          ? 'photo'
          : attachment.isVideo
            ? 'video'
            : 'file'
    ]++;
  }

  const delivered = Object.entries(counts)
    .filter(([, n]) => n)
    .map(([kind, n]) => `${n} ${kind} attachment(s) delivered`)
    .join('; ');

  const looked = attachments
    .map((attachment) => attachment.description?.trim())
    .filter((what): what is string => Boolean(what));

  if (!looked.length) return `${delivered}. Contents have not been inspected.`;

  const seen = looked.map((what) => `"${what}"`).join('; ');

  const unseen = attachments.length - looked.length;
  const rest = unseen ? ` The other ${unseen} have not been inspected.` : '';

  return (
    `${delivered}. Looked at: ${seen}.${rest} ` +
    'A description is what somebody saw in the picture, not a guess -- ' +
    'treat it as what the picture is of. It does not establish who made or ' +
    'did the thing shown, or when.'
  );
}
