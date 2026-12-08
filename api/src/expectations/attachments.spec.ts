import { MessageAttachment } from '../database/message.repository';
import { attachmentSummary } from './attachments';

const file = (over: Partial<MessageAttachment> = {}): MessageAttachment => ({
  url: 'http://localhost:3000/dev/files/a.jpg',
  name: 'a.jpg',
  size: 2048,
  isImage: true,
  isVideo: false,
  ...over,
});

describe('nothing arrived', () => {
  it('says so plainly', () => {
    expect(attachmentSummary([])).toBe('(no attachments)');
  });
});

describe('something arrived that nobody looked at', () => {
  it('reports delivery and says the contents are unknown', () => {
    const said = attachmentSummary([file()]);

    expect(said).toContain('1 photo attachment(s) delivered');
    expect(said).toContain('Contents have not been inspected.');
  });

  it('counts each kind separately', () => {
    const said = attachmentSummary([
      file(),
      file(),
      file({ isImage: false, isVideo: true }),
      file({ isImage: false, isVideo: false, name: 'notes.pdf' }),
    ]);

    expect(said).toContain('2 photo attachment(s) delivered');
    expect(said).toContain('1 video attachment(s) delivered');
    expect(said).toContain('1 file attachment(s) delivered');
  });

  it('treats a blank description as no description', () => {
    expect(attachmentSummary([file({ description: '   ' })])).toContain(
      'Contents have not been inspected.',
    );
  });
});

describe('something arrived that somebody looked at', () => {
  const dinner = file({ description: 'a plate of pasta on a kitchen table' });

  it('says what the picture is of', () => {
    const said = attachmentSummary([dinner]);

    expect(said).toContain('Looked at:');
    expect(said).toContain('"a plate of pasta on a kitchen table"');
  });

  it('stops claiming the contents are unknown', () => {
    expect(attachmentSummary([dinner])).not.toContain(
      'Contents have not been inspected.',
    );
  });

  it('says the description is what somebody saw', () => {
    expect(attachmentSummary([dinner])).toContain('not a guess');
  });

  it('still refuses to establish who or when', () => {
    expect(attachmentSummary([dinner])).toContain(
      'does not establish who made or did the thing shown, or when',
    );
  });

  it('carries every description when several were looked at', () => {
    const said = attachmentSummary([
      file({ description: 'a dog on a sofa' }),
      file({ description: 'the same dog, asleep' }),
    ]);

    expect(said).toContain('"a dog on a sofa"');
    expect(said).toContain('"the same dog, asleep"');
  });

  it('says how many of a mixed set were not inspected', () => {
    const said = attachmentSummary([
      file({ description: 'a dog on a sofa' }),
      file(),
      file(),
    ]);

    expect(said).toContain('"a dog on a sofa"');
    expect(said).toContain('The other 2 have not been inspected.');
  });

  it('does not mention others when there were none', () => {
    expect(attachmentSummary([dinner])).not.toContain('The other');
  });
});
