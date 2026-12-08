import { VisionRefusedError, visionRefusedForContent } from './vision.refusal';

describe('a vision provider refusing the content', () => {
  it('recognises the answers Z.ai and OpenAI-shaped providers give', () => {
    expect(
      visionRefusedForContent({
        status: 400,
        message:
          '400 System detected potentially unsafe or sensitive content in input or generation. Please avoid using prompts that may generate sensitive content.',
      }),
    ).toBe(true);
    expect(
      visionRefusedForContent({ status: 400, error: { code: 1301 } }),
    ).toBe(true);
    expect(
      visionRefusedForContent({
        status: 400,
        error: { code: 'content_policy_violation', message: 'rejected' },
      }),
    ).toBe(true);
    expect(visionRefusedForContent(new VisionRefusedError('no'))).toBe(true);
  });

  it('is not any other failure', () => {
    expect(
      visionRefusedForContent({ status: 429, error: { code: '1305' } }),
    ).toBe(false);
    expect(visionRefusedForContent({ status: 400, message: 'bad image' })).toBe(
      false,
    );
    expect(visionRefusedForContent({ status: 503 })).toBe(false);
    expect(visionRefusedForContent(new Error('offline'))).toBe(false);
    expect(visionRefusedForContent(null)).toBe(false);
    expect(visionRefusedForContent('sensitive content')).toBe(false);

    expect(
      visionRefusedForContent({
        status: 500,
        message: 'safety system is down',
      }),
    ).toBe(false);
  });
});
