export type PendingMessage = { id: string; delivered: boolean; seq?: number };
export type CompletionScope = { clientMessageId?: string; throughSeq?: number };

export function completedMessages(
  pending: readonly PendingMessage[],
  scope?: CompletionScope,
): PendingMessage[] {
  if (scope?.clientMessageId !== undefined) {
    return pending.filter((item) => item.id === scope.clientMessageId);
  }
  if (scope?.throughSeq !== undefined) {
    const through = scope.throughSeq;
    return pending.filter((item) => item.seq !== undefined && item.seq <= through);
  }

  return pending.slice(0, 1);
}

export function acknowledgeMessage<T extends { id: string; seq?: number }>(
  message: T,
  receipt: { seq: number; clientMessageId?: string },
): T & { delivered?: boolean } {
  if (message.id !== receipt.clientMessageId && message.seq !== receipt.seq) return message;
  return { ...message, seq: receipt.seq, delivered: true };
}

export function readReceipt<T extends { seq?: number; from: string; status?: string }>(
  list: readonly T[],
  seq: number,
): T[] {
  return list.map((m) =>
    m.from === 'user' && m.seq === seq && m.status !== 'failed'
      ? { ...m, status: 'read' }
      : m,
  );
}

export function recoveredStatus(
  current: string | undefined,
  readAt: string | null | undefined,
): 'read' | 'sent' {
  return readAt || current === 'read' ? 'read' : 'sent';
}

export function stillOnSent(
  list: readonly { seq?: number; from: string; status?: string }[],
): number[] {
  return list
    .filter(
      (m) =>
        m.from === 'user' &&
        m.seq !== undefined &&
        (m.status === 'sent' || m.status === 'sending'),
    )
    .map((m) => m.seq as number)
    .slice(-100);
}

export type LocalMessage = {
  id: string;
  seq?: number;
  from: 'user' | 'companion';
  text: string;
  status?: string;
};

export function adoptedBy(
  local: readonly LocalMessage[],
  recovered: { seq: number; role: string; content: string },
): string | null {
  if (recovered.role !== 'user') return null;

  const match = local.find(
    (m) =>
      m.from === 'user' &&
      m.status === 'failed' &&
      m.seq === undefined &&
      m.text === recovered.content,
  );

  return match?.id ?? null;
}
