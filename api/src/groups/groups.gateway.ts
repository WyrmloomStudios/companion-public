import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';

import { AuthService } from '../auth/auth.service';
import { clockOf } from '../auth/clock';
import { Arriving } from '../common/arriving';
import { handshakeValue, MAX_CONTENT_CHARS } from '../chat/message-payload';
import { asInt, asRecord, asString } from '../common/untrusted';
import { PresenceService } from '../push/presence.service';
import { GroupChatService, wire } from './group-chat.service';
import { GroupsRepository } from './groups.repository';

export function groupRoom(groupId: string): string {
  return `group:${groupId}`;
}

@WebSocketGateway({
  namespace: '/group',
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
export class GroupsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Namespace;

  private readonly logger = new Logger(GroupsGateway.name);
  private connections = new Map<
    string,
    { userId: string; groupId: string; timezone: string }
  >();

  constructor(
    private groupChat: GroupChatService,
    private groups: GroupsRepository,
    private auth: AuthService,
    private presence: PresenceService,
  ) {}

  afterInit(): void {
    this.groupChat.attach({
      toGroup: (groupId, event, payload) =>
        this.server.to(groupRoom(groupId)).emit(event, payload),
      toSocket: (socketId, event, payload) =>
        this.server.to(socketId).emit(event, payload),
      toGroupExcept: (groupId, socketId, event, payload) =>
        this.server
          .to(groupRoom(groupId))
          .except(socketId)
          .emit(event, payload),
    });
  }

  changed(groupId: string): void {
    this.server?.to(groupRoom(groupId)).emit('group:changed', {});
  }

  private arriving = new Arriving();

  async handleConnection(client: Socket): Promise<void> {
    const arrived = this.arriving.begin(client.id);
    try {
      const { auth, query } = client.handshake;
      const token = handshakeValue(auth, query, 'token');
      const groupId = handshakeValue(auth, query, 'groupId');
      if (!token || !groupId) {
        client.emit('error', { message: 'No auth token or groupId' });
        client.disconnect();
        return;
      }
      const session = await this.auth.validateToken(token);
      if (!session) {
        client.emit('error', { message: 'Invalid token' });
        client.disconnect();
        return;
      }
      if (!(await this.auth.isLive(session.userId))) {
        client.emit('account:deleted', {});
        client.disconnect();
        return;
      }

      if ((await this.groups.ownerOf(groupId)) !== session.userId) {
        client.emit('error', { message: 'No such group' });
        client.disconnect();
        return;
      }
      if (!client.connected) return;

      const timezone = clockOf(
        handshakeValue(auth, query, 'timezone'),
        session.timezone,
      );
      await this.auth
        .keepTimezone(session.userId, timezone)
        .catch((err: unknown) =>
          this.logger.warn(
            `Could not keep ${session.userId}'s timezone: ${String(err)}`,
          ),
        );
      if (!client.connected) return;
      this.connections.set(client.id, {
        userId: session.userId,
        groupId,
        timezone,
      });

      this.presence.connectedToGroup(
        client.id,
        session.userId,
        groupId,
        asRecord(auth)?.hidden !== true,
      );
      await client.join(groupRoom(groupId));
    } catch (err) {
      this.logger.error(`Group connection error: ${String(err)}`);
      client.disconnect();
    } finally {
      arrived();
    }
  }

  handleDisconnect(client: Socket): void {
    this.connections.delete(client.id);
    this.presence.disconnected(client.id);
  }

  @SubscribeMessage('message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<void> {
    await this.arriving.settled(client.id);
    const record = asRecord(body);
    const clientMessageId = asString(record?.clientMessageId, 100) ?? undefined;
    const connection = this.connections.get(client.id);
    if (!connection) {
      client.emit('error', {
        message: 'Not connected',
        retryable: true,
        clientMessageId,
      });
      return;
    }
    const raw = record?.content;
    if (typeof raw !== 'string' || !raw.trim()) {
      client.emit('error', { message: 'Empty message', clientMessageId });
      return;
    }
    if (raw.length > MAX_CONTENT_CHARS) {
      client.emit('error', { message: 'Message too long', clientMessageId });
      return;
    }
    this.groupChat.handleMessage(
      connection.userId,
      connection.groupId,
      raw,
      client.id,
      clientMessageId,
      connection.timezone,
    );
  }

  @SubscribeMessage('history:since')
  async handleSince(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<void> {
    await this.arriving.settled(client.id);
    const connection = this.connections.get(client.id);
    if (!connection) return;
    const after =
      asInt(asRecord(body)?.afterSeq, 0, Number.MAX_SAFE_INTEGER) ?? 0;
    const messages = await this.groups.messages(connection.groupId, { after });
    client.emit('history:missed', { messages: messages.map(wire) });
  }

  @SubscribeMessage('presence')
  handlePresence(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): void {
    const visible = asRecord(body)?.visible;
    if (typeof visible === 'boolean') this.presence.report(client.id, visible);
  }
}
