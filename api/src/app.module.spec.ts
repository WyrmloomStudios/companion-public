import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { AppModule } from './app.module';

describe('the application the container has to build', () => {
  it('resolves every dependency in the module graph', async () => {
    const app = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true }), AppModule],
    }).compile();

    await app.close();
  }, 30_000);
});
