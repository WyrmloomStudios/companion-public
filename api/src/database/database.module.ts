import { Module, Global } from '@nestjs/common';
import { db } from '../../db';
import { MessageRepository } from './message.repository';
export { DB_TOKEN } from './database.tokens';
import { DB_TOKEN } from './database.tokens';

@Global()
@Module({
  providers: [{ provide: DB_TOKEN, useValue: db }, MessageRepository],
  exports: [DB_TOKEN, MessageRepository],
})
export class DatabaseModule {}
