import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import { PhotoCheckService } from './photo-check.service';

const config = (value?: string) =>
  ({ get: () => value }) as unknown as ConfigService;

const REPLY = JSON.stringify({
  face_box: [384, 15, 608, 282],
  camera_low: true,
  below_waist: 'jeans',
  above_waist: 'a hoodie',
  fabric: 'opaque',
});

const picture = () =>
  sharp({
    create: {
      width: 1632,
      height: 2040,
      channels: 3,
      background: { r: 200, g: 180, b: 160 },
    },
  })
    .png()
    .toBuffer();

const shot = { fit: 'dressed' as const };

describe('the photo check service', () => {
  it('is off unless chosen', () => {
    const llm = { see: jest.fn() };
    expect(new PhotoCheckService(config(), llm as never).mode).toBe('off');
    expect(new PhotoCheckService(config('enforce'), llm as never).mode).toBe(
      'off',
    );
    expect(new PhotoCheckService(config(' Shadow '), llm as never).mode).toBe(
      'shadow',
    );
  });

  it('sends a shrunk JPEG and judges what comes back', async () => {
    const llm = { see: jest.fn().mockResolvedValue(REPLY) };
    const service = new PhotoCheckService(config('shadow'), llm as never);

    const looked = await service.look(await picture());

    const [, pictures, options] = llm.see.mock.calls[0] as [
      string,
      { bytes: Buffer; mime: string }[],
      { max_tokens: number },
    ];
    expect(pictures[0].mime).toBe('image/jpeg');
    const sent = await sharp(pictures[0].bytes).metadata();
    expect(sent.width).toBe(1024);
    expect(sent.height).toBe(1280);

    expect(options.max_tokens).toBeGreaterThanOrEqual(3000);

    expect(looked.seen?.cameraLow).toBe(true);
    expect(looked.problems).toEqual([]);
  });

  it('answers nothing, rather than throwing, when the model fails', async () => {
    const llm = { see: jest.fn().mockRejectedValue(new Error('cold worker')) };
    const service = new PhotoCheckService(config('shadow'), llm as never);

    const looked = await service.look(await picture());

    expect(looked.seen).toBeNull();
    expect(looked.problems).toEqual([]);
  });

  it('answers nothing for bytes that are not a picture', async () => {
    const llm = { see: jest.fn() };
    const service = new PhotoCheckService(config('shadow'), llm as never);

    const looked = await service.look(Buffer.from('png'));

    expect(looked.seen).toBeNull();
    expect(llm.see).not.toHaveBeenCalled();
  });

  it('keeps what it saw on the photograph, in shadow', async () => {
    const llm = { see: jest.fn().mockResolvedValue(REPLY) };
    let kept: (args: unknown[]) => void = () => undefined;
    const noted = new Promise<unknown[]>((resolve) => (kept = resolve));
    const images = {
      noteLooked: jest.fn((...args: unknown[]) => {
        kept(args);
        return Promise.resolve();
      }),
    };
    const service = new PhotoCheckService(
      config('shadow'),
      llm as never,
      images as never,
    );

    service.shadow(await picture(), {
      ...shot,
      companionId: 'c1',
      path: 'generated/x.png',
      what: 'a selfie',
    });
    const [path, looked] = (await noted) as [
      string,
      { seen: { cameraLow: boolean }; problems: string[] },
    ];

    expect(path).toBe('generated/x.png');
    expect(looked.seen.cameraLow).toBe(true);
    expect(looked.problems).toEqual([]);
  });

  it('asks nothing in shadow when it is off', async () => {
    const llm = { see: jest.fn() };
    const service = new PhotoCheckService(config('off'), llm as never);

    service.shadow(await picture(), {
      ...shot,
      companionId: 'c1',
      path: 'p.png',
      what: 'a selfie',
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(llm.see).not.toHaveBeenCalled();
  });
});
