export type GroupMember = {
  companionId: string;
  name: string;
  imageUrl: string;

  joinedAt: string;
};

export type GroupSpeaker = {
  companionId: string;
  name: string;
  imageUrl: string;
};

import type { MediaAttachment } from "../chat/media.ts";

export type GroupMessageKind = "text" | "system";

export type GroupMessage = {
  id: string;

  seq: number;

  kind: GroupMessageKind;

  speaker: GroupSpeaker | null;
  content: string;

  attachments?: MediaAttachment[];

  createdAt: string;
};

export type GroupLastMessage = {
  content: string;

  media?: "photo" | "link" | null;

  speakerName: string | null;

  at: string;
};

export type GroupSummary = {
  id: string;

  title: string | null;
  members: GroupMember[];

  readOnly: boolean;
  lastMessage: GroupLastMessage | null;
};

export type GroupDetail = {
  id: string;
  title: string | null;
  readOnly: boolean;
  members: GroupMember[];
  messages: GroupMessage[];
};

export type CreateGroupBody = {
  companionIds: string[];
  title?: string;
};

export const GROUP_MAX_COMPANIONS = 3;

export const GROUP_MIN_COMPANIONS = 2;

export const NAME_REQUIRED = "name_required";

export type GroupPrivacy = "realistic" | "private";

export type AccountSettings = {
  displayName: string | null;
  groupPrivacy: GroupPrivacy;
};

export type AccountSettingsUpdate = {
  displayName?: string;
  groupPrivacy?: GroupPrivacy;
};

export type GroupSocketAuth = {
  token: string;
  groupId: string;
  hidden: boolean;

  timezone?: string;
};

export type GroupOutgoingMessage = {
  clientMessageId: string;
  content: string;
};

export type GroupHistorySince = { afterSeq: number };

export type GroupPresence = { visible: boolean };

export type GroupReceipt = {
  seq: number;
  clientMessageId: string;

  at: string;
};

export type GroupMessageEvent = { message: GroupMessage };

export type GroupActivity = {
  companionId: string;
  state: "composing" | "idle";
};

export type GroupEnd = {
  throughSeq: number;

  silent?: boolean;
};

export type GroupHistoryMissed = { messages: GroupMessage[] };

export type GroupChanged = Record<string, never>;

export type GroupSocketError = {
  message: string;
  retryable?: boolean;
  clientMessageId?: string;
};
