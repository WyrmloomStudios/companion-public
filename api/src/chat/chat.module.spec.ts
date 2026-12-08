import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { ImagesModule } from '../images/images.module';
import { PhotoService } from '../images/photo.service';

describe('wiring a photograph into a conversation', () => {
  it('builds a PhotoService from the module that exports it', async () => {
    const app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          ignoreEnvVars: true,
          skipProcessEnv: true,
          load: [() => ({})],
        }),
        ImagesModule,
      ],
    }).compile();

    expect(app.get(PhotoService)).toBeInstanceOf(PhotoService);
    await app.close();
  });

  it('reports itself unavailable when no workflow is configured', async () => {
    const app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          ignoreEnvVars: true,
          skipProcessEnv: true,
          load: [() => ({})],
        }),
        ImagesModule,
      ],
    }).compile();

    expect(app.get(PhotoService).available).toBe(false);
    await app.close();
  });
});
