import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB_TOKEN } from './database.tokens';
import { conversations, messages } from '../../db/schema';
import * as schema from '../../db/schema';

export const MESSAGE_ORDER_LOCK = 8201;

function unseenPicture(except?: string) {
  return sql`exists (
  select 1
  from jsonb_array_elements(${messages.attachments}::jsonb) as item(one)
  where coalesce((item.one->>'isImage')::boolean, false)
    and coalesce(item.one->>'description', '') = ''
    ${except === undefined ? sql`` : sql`and item.one->>'url' <> ${except}`}
)`;
}

export type MessageTx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];

export type MessageAttachment = {
  url: string;
  name: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;

  description?: string;

  kind?: 'link';
  title?: string;
  thumbnail?: string;
  provider?: 'youtube' | 'soundcloud' | 'spotify' | 'other';
  embedId?: string;
};

type NewMessage = {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: MessageAttachment[];
};

export type HistoryMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments: MessageAttachment[];
  createdAt: Date;

  seq: number;

  readAt: Date | null;
};

type MessageRow = {
  id: string;
  role: string;
  content: string;
  attachments: MessageAttachment[] | null;
  createdAt: Date | null;
  seq: number;
  readAt: Date | null;
};

function toHistoryMessage(row: MessageRow): HistoryMessage {
  return {
    id: row.id,
    role: row.role as 'user' | 'assistant',
    content: row.content,
    attachments: row.attachments ?? [],
    createdAt: row.createdAt ?? new Date(),
    seq: row.seq,
    readAt: row.readAt ?? null,
  };
}

@Injectable()
export class MessageRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async ensureConversation(
    userId: string,
    companionId: string,
  ): Promise<string> {
    const existing = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .limit(1);

    if (existing[0]) return existing[0].id;

    const [row] = await this.db
      .insert(conversations)
      .values({ userId, companionId })
      .returning({ id: conversations.id });

    return row.id;
  }

  async insertMany(
    rows: NewMessage[],

    hooks?: {
      claim: (
        tx: Parameters<
          Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
        >[0],
      ) => Promise<boolean>;
      record: (
        tx: Parameters<
          Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
        >[0],
        inserted: { id: string; seq: number }[],
      ) => Promise<void>;
    },

    alongside?: (
      tx: MessageTx,

      inserted: { id: string; seq: number }[],
    ) => Promise<void>,
  ): Promise<number[]> {
    if (rows.length === 0) return [];

    const touched = [...new Set(rows.map((row) => row.conversationId))].sort();

    return this.db.transaction(async (tx) => {
      for (const conversationId of touched) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(${MESSAGE_ORDER_LOCK}, hashtext(${conversationId}))`,
        );
      }

      let claimed = false;
      if (hooks) {
        for (const conversationId of touched) {
          await tx
            .select({ id: conversations.id })
            .from(conversations)
            .where(eq(conversations.id, conversationId))
            .for('update');
        }
        claimed = await hooks.claim(tx);
      }

      const inserted = await tx
        .insert(messages)
        .values(rows)
        .returning({ id: messages.id, seq: messages.seq });

      if (hooks && claimed) await hooks.record(tx, inserted);
      if (alongside) await alongside(tx, inserted);
      return inserted.map((row) => row.seq);
    });
  }

  async idOfSeq(conversationId: string, seq: number): Promise<string | null> {
    const [row] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(eq(messages.conversationId, conversationId), eq(messages.seq, seq)),
      )
      .limit(1);

    return row?.id ?? null;
  }

  async describeAttachment(
    messageId: string,
    url: string,
    description: string,
  ): Promise<void> {
    if (!description.trim()) return;
    const undescribed = sql`exists (
      select 1
      from jsonb_array_elements(${messages.attachments}::jsonb) as item(one)
      where item.one->>'url' = ${url}
        and coalesce(item.one->>'description', '') = ''
    )`;

    await this.db
      .update(messages)
      .set({
        attachments: sql`(
          select jsonb_agg(
            case
              when item.one->>'url' = ${url}
                and coalesce(item.one->>'description', '') = ''
              then item.one || jsonb_build_object('description', ${description}::text)
              else item.one
            end
            order by item.ord
          )::text::json
          from jsonb_array_elements(${messages.attachments}::jsonb)
            with ordinality as item(one, ord)
        )`,
        attachmentRevision: sql`${messages.attachmentRevision} + 1`,
        expectationsAttachmentAttempts: 0,
      })
      .where(and(eq(messages.id, messageId), undescribed));
  }

  async findConversationId(
    userId: string,
    companionId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .limit(1);

    return row?.id ?? null;
  }

  async findMessagesBeforeSeq(
    conversationId: string,
    seq: number,
    limit: number,
  ): Promise<{ role: string; content: string }[]> {
    const rows = await this.db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(
        and(eq(messages.conversationId, conversationId), lt(messages.seq, seq)),
      )
      .orderBy(desc(messages.seq))
      .limit(limit);

    return rows.reverse();
  }

  async activePairs(
    withinMs: number,
    now = new Date(),
  ): Promise<{ userId: string; companionId: string }[]> {
    const since = new Date(now.getTime() - withinMs);
    return this.db
      .select({
        userId: conversations.userId,
        companionId: conversations.companionId,
      })
      .from(conversations)
      .where(spokeSince(since));
  }

  async findMessages(
    userId: string,
    companionId: string,
    limit = 50,
  ): Promise<HistoryMessage[]> {
    const conversation = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .limit(1);

    if (!conversation[0]) return [];

    const rows = await this.db
      .select({
        id: messages.id,
        role: messages.role,
        content: messages.content,
        attachments: messages.attachments,
        createdAt: messages.createdAt,
        seq: messages.seq,
        readAt: messages.readAt,
      })
      .from(messages)
      .where(eq(messages.conversationId, conversation[0].id))

      .orderBy(desc(messages.seq))
      .limit(limit);

    rows.reverse();

    return rows.map(toHistoryMessage);
  }

  async findMessagesAfterSeqForPair(
    userId: string,
    companionId: string,
    afterSeq: number,
    limit = 200,
  ): Promise<HistoryMessage[]> {
    const [conversation] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      )
      .limit(1);

    if (!conversation) return [];

    return this.findMessagesAfterSeq(conversation.id, afterSeq, limit);
  }

  async findMessagesAfterSeq(
    conversationId: string,
    afterSeq: number,
    limit = 500,
  ): Promise<HistoryMessage[]> {
    const rows = await this.db
      .select({
        id: messages.id,
        role: messages.role,
        content: messages.content,
        attachments: messages.attachments,
        createdAt: messages.createdAt,
        seq: messages.seq,
        readAt: messages.readAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.seq, afterSeq),
        ),
      )
      .orderBy(messages.seq)
      .limit(limit);

    return rows.map(toHistoryMessage);
  }

  async countMessagesInRange(
    conversationId: string,
    afterSeq: number,
    upToSeq: number,
  ): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.seq, afterSeq),
          lte(messages.seq, upToSeq),
        ),
      );

    return row?.total ?? 0;
  }

  async getCompressionCursor(conversationId: string): Promise<number | null> {
    const [row] = await this.db
      .select({ seq: conversations.compressedUpToSeq })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    return row?.seq ?? null;
  }

  async advanceCompressionCursor(
    conversationId: string,
    upToSeq: number,
  ): Promise<void> {
    await this.db
      .update(conversations)
      .set({
        compressedUpToSeq: sql`greatest(coalesce(${conversations.compressedUpToSeq}, 0), ${upToSeq})`,
      })
      .where(eq(conversations.id, conversationId));
  }

  async listConversations(
    userId: string,
  ): Promise<{ companionId: string; conversationId: string }[]> {
    const rows = await this.db
      .select({ id: conversations.id, companionId: conversations.companionId })
      .from(conversations)
      .where(eq(conversations.userId, userId));

    return rows.map((row) => ({
      companionId: row.companionId,
      conversationId: row.id,
    }));
  }

  async clearMessages(userId: string, companionId: string): Promise<void> {
    await this.db.delete(messages).where(
      inArray(
        messages.conversationId,
        this.db
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.userId, userId),
              eq(conversations.companionId, companionId),
            ),
          ),
      ),
    );
  }

  async deleteConversation(userId: string, companionId: string): Promise<void> {
    await this.db
      .delete(conversations)
      .where(
        and(
          eq(conversations.userId, userId),
          eq(conversations.companionId, companionId),
        ),
      );
  }

  async getPopularCompanionIds(limit = 3): Promise<string[]> {
    const rows = await this.db
      .select({
        companionId: conversations.companionId,
        userCount: sql<number>`count(distinct ${conversations.userId})`,
      })
      .from(conversations)
      .groupBy(conversations.companionId)
      .orderBy(desc(sql`count(distinct ${conversations.userId})`))
      .limit(limit);

    return rows.map((row) => row.companionId);
  }

  async deleteAllConversations(userId: string): Promise<void> {
    await this.db.delete(conversations).where(eq(conversations.userId, userId));
  }

  async markRead(
    conversationId: string,
    at: Date = new Date(),
    throughSeq?: number,
  ): Promise<number[]> {
    const rows = await this.db
      .update(messages)
      .set({ readAt: at })
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, 'user'),
          isNull(messages.readAt),
          throughSeq === undefined ? undefined : lte(messages.seq, throughSeq),

          sql`not ${unseenPicture()}`,
        ),
      )
      .returning({ seq: messages.seq });

    return rows.map((row) => row.seq);
  }

  async markSeen(
    conversationId: string,
    seq: number,
    seen: { by: 'glance' } | { by: 'look'; url: string },
    at: Date = new Date(),
  ): Promise<boolean> {
    const rows = await this.db
      .update(messages)
      .set({ readAt: at })
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.seq, seq),
          eq(messages.role, 'user'),
          isNull(messages.readAt),
          sql`not ${unseenPicture(seen.by === 'look' ? seen.url : undefined)}`,
        ),
      )
      .returning({ seq: messages.seq });

    return rows.length > 0;
  }

  async caughtUpTo(conversationId: string, seq: number): Promise<boolean> {
    const [row] = await this.db
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, 'user'),
          gte(messages.seq, seq),
          isNotNull(messages.readAt),
        ),
      )
      .limit(1);

    return row !== undefined;
  }

  async readAmong(
    conversationId: string,
    seqs: readonly number[],
  ): Promise<number[]> {
    if (!seqs.length) return [];
    const rows = await this.db
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, 'user'),
          inArray(messages.seq, [...seqs]),
          isNotNull(messages.readAt),
        ),
      );

    return rows.map((row) => row.seq);
  }
}

export function spokeSince(since: Date) {
  return sql`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id} and ${messages.role} = 'user' and ${messages.createdAt} >= ${since})`;
}
