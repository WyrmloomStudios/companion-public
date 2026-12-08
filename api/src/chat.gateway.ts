import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Namespace, Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { ChatHandlerService } from './chat/chat.service';
import { AuthService } from './auth/auth.service';
import { clockOf } from './auth/clock';
import { Arriving } from './common/arriving';
import { asInt, asRecord } from './common/untrusted';
import { PresenceService } from './push/presence.service';
import { SentimentService } from './sentiment/sentiment.service';
import {
  handshakeValue,
  MAX_CONTENT_CHARS,
  toIncomingMessage,
} from './chat/message-payload';

export function pairRoom(userId: string, companionId: string): string {
  return `pair:${userId}:${companionId}`;
}

@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin:
      process.env.ALLOWED_ORIGINS?.split(',')
        .map((s) => s.trim())
        .filter(Boolean) || '*',
    credentials: true,
  },
  pingTimeout: 30000,
  pingInterval: 15000,
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private logger = new Logger('ChatGateway');

  private connections = new Map<
    string,
    { userId: string; companionId: string; timezone: string }
  >();

  constructor(
    private chatHandler: ChatHandlerService,
    private auth: AuthService,
    private presence: PresenceService,

    private sentiment: SentimentService,
  ) {}

  private arriving = new Arriving();

  async handleConnection(client: Socket) {
    const arrived = this.arriving.begin(client.id);
    try {
      const { auth, query } = client.handshake;
      const token = handshakeValue(auth, query, 'token');
      const companionId = handshakeValue(auth, query, 'companionId');

      if (!token) {
        client.emit('error', { message: 'No auth token' });
        client.disconnect();
        return;
      }

      if (!companionId) {
        client.emit('error', { message: 'No companionId provided' });
        client.disconnect();
        return;
      }

      const session = await this.auth.validateToken(token);
      if (!session) {
        this.logger.warn(
          `Invalid token — AUTH_SECRET set: ${!!process.env.AUTH_SECRET}, token length: ${token.length}`,
        );
        client.emit('error', { message: 'Invalid token' });
        client.disconnect();
        return;
      }

      const { userId } = session;

      if (!(await this.auth.isLive(userId))) {
        client.emit('account:deleted', {});
        client.disconnect();
        return;
      }

      const timezone = clockOf(
        handshakeValue(auth, query, 'timezone'),
        session.timezone,
      );
      await this.auth
        .keepTimezone(userId, timezone)
        .catch((err: unknown) =>
          this.logger.warn(
            `Could not keep ${userId}'s timezone: ${String(err)}`,
          ),
        );

      if (!client.connected) {
        this.logger.debug(
          `Socket ${client.id} disconnected during auth; skipping registration`,
        );
        return;
      }

      client.on('disconnect', (reason: string) => {
        this.logger.log(`Socket ${client.id} disconnected: ${reason}`);
      });

      this.connections.set(client.id, { userId, companionId, timezone });

      this.sentiment.warm();
      client.join(`user:${userId}`);

      client.join(pairRoom(userId, companionId));

      await this.chatHandler.afterDeletes(userId, companionId);

      this.chatHandler.registerSocket(userId, companionId, client.id);

      this.presence.connected(
        client.id,
        userId,
        companionId,
        asRecord(auth)?.hidden !== true,
      );

      this.logger.log(
        `Connected: ${userId} → companion ${companionId} (${client.id})`,
      );

      const state = await this.chatHandler.getEmotionState(userId, companionId);
      client.emit('state:sync', { emotionState: state });
    } catch (err) {
      this.logger.error(
        `Connection error: ${err instanceof Error ? err.message : String(err)}`,
      );
      client.disconnect();
    } finally {
      arrived();
    }
  }

  handleDisconnect(client: Socket) {
    this.presence.disconnected(client.id);
    const connection = this.connections.get(client.id);
    if (connection) {
      void this.chatHandler
        .handleDisconnect(connection.userId, connection.companionId, client.id)
        .catch((err: unknown) =>
          this.logger.error(
            `Disconnect cleanup failed for ${connection.userId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      this.connections.delete(client.id);
      this.logger.log(`Disconnected: ${connection.userId}`);
    }
  }

  @SubscribeMessage('message')
  async handleMessage(
    @ConnectedSocket() client: Socket,

    @MessageBody() body: unknown,
  ) {
    await this.arriving.settled(client.id);
    const connection = this.connections.get(client.id);
    if (!connection) {
      client.emit('error', { message: 'Not connected', retryable: true });
      return;
    }

    const data = toIncomingMessage(body);
    if (!data) {
      client.emit('error', { message: 'Malformed message' });
      return;
    }

    const rawContent = asRecord(body)?.content;
    if (
      typeof rawContent === 'string' &&
      rawContent.length > MAX_CONTENT_CHARS
    ) {
      client.emit('error', {
        message: 'Message too long',
        clientMessageId: data.clientMessageId,
      });
      return;
    }

    if (!data.content.trim() && data.attachments.length === 0) {
      client.emit('error', {
        message: 'Empty message',
        clientMessageId: data.clientMessageId,
      });
      return;
    }

    await this.chatHandler.handleMessage(
      connection.userId,
      connection.companionId,
      data.content,
      client,
      data.attachments,
      connection.timezone,
      data.clientMessageId,
    );
  }

  @SubscribeMessage('typing')
  handleTyping() {
    this.sentiment.warm();
  }

  @SubscribeMessage('presence')
  handlePresence(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: unknown,
  ) {
    const visible = asRecord(data)?.visible;
    if (typeof visible === 'boolean') this.presence.report(client.id, visible);

    if (visible === true) this.sentiment.warm();
  }

  @SubscribeMessage('history:since')
  async handleHistorySince(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<void> {
    await this.arriving.settled(client.id);
    const connection = this.connections.get(client.id);
    if (!connection) return;

    const payload = asRecord(body);
    const afterSeq = asInt(payload?.afterSeq, 0, Number.MAX_SAFE_INTEGER);

    if (afterSeq === null) {
      client.emit('error', { message: 'history:since needs an afterSeq' });
      return;
    }

    const unread = Array.isArray(payload?.unread)
      ? payload.unread
          .filter(
            (seq): seq is number =>
              Number.isInteger(seq) && (seq as number) >= 0,
          )
          .slice(0, 200)
      : [];

    try {
      const [missed, read] = await Promise.all([
        this.chatHandler.messagesSince(
          connection.userId,
          connection.companionId,
          afterSeq,
        ),
        unread.length
          ? this.chatHandler.readAmong(
              connection.userId,
              connection.companionId,
              unread,
            )
          : Promise.resolve([] as number[]),
      ]);

      client.emit('history:missed', {
        read,
        messages: missed.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          attachments: m.attachments ?? [],
          createdAt: m.createdAt,
          seq: m.seq,

          readAt: m.readAt,
        })),
      });
    } catch (err) {
      this.logger.error(
        `Catch-up failed for ${connection.userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  sendToUser(userId: string, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit(event, payload);
  }

  private pairListeners: ((
    userId: string,
    companionId: string,
    event: string,
    payload: unknown,
  ) => void)[] = [];

  onPair(
    listener: (
      userId: string,
      companionId: string,
      event: string,
      payload: unknown,
    ) => void,
  ): void {
    this.pairListeners.push(listener);
  }

  sendToPair(
    userId: string,
    companionId: string,
    event: string,
    payload: unknown,
    everywhere = false,
  ): void {
    if (everywhere) {
      for (const listener of this.pairListeners) {
        try {
          listener(userId, companionId, event, payload);
        } catch (err) {
          this.logger.warn(
            `A pair listener threw on ${event}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    if (!this.server) return;
    this.server.to(pairRoom(userId, companionId)).emit(event, payload);
  }

  isPairConnected(userId: string, companionId: string): boolean {
    const room = this.rooms()?.get(pairRoom(userId, companionId));
    return !!room && room.size > 0;
  }

  isUserOnline(userId: string): boolean {
    const room = this.rooms()?.get(`user:${userId}`);
    return !!room && room.size > 0;
  }

  private rooms() {
    return (this.server as unknown as Namespace | undefined)?.adapter?.rooms;
  }
}
