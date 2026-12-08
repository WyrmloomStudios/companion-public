import { Injectable } from '@nestjs/common';

@Injectable()
export class PresenceService {
  private sockets = new Map<
    string,
    { userId: string; on: string; visible: boolean }
  >();

  private early = new Map<string, boolean>();

  connected(
    socketId: string,
    userId: string,
    companionId: string,
    visible = true,
  ): void {
    this.register(socketId, userId, chatOn(companionId), visible);
  }

  connectedToGroup(
    socketId: string,
    userId: string,
    groupId: string,
    visible = true,
  ): void {
    this.register(socketId, userId, groupOn(groupId), visible);
  }

  private register(
    socketId: string,
    userId: string,
    on: string,
    visible: boolean,
  ): void {
    const reported = this.early.get(socketId);
    this.early.delete(socketId);
    this.sockets.set(socketId, { userId, on, visible: reported ?? visible });
  }

  report(socketId: string, visible: boolean): void {
    const socket = this.sockets.get(socketId);
    if (socket) socket.visible = visible;
    else this.early.set(socketId, visible);
  }

  disconnected(socketId: string): void {
    this.sockets.delete(socketId);
    this.early.delete(socketId);
  }

  isWatching(userId: string, companionId: string): boolean {
    return this.watching(userId, chatOn(companionId));
  }

  isWatchingGroup(userId: string, groupId: string): boolean {
    return this.watching(userId, groupOn(groupId));
  }

  private watching(userId: string, on: string): boolean {
    for (const socket of this.sockets.values()) {
      if (socket.visible && socket.userId === userId && socket.on === on) {
        return true;
      }
    }
    return false;
  }
}

function chatOn(companionId: string): string {
  return `chat:${companionId}`;
}

function groupOn(groupId: string): string {
  return `group:${groupId}`;
}
