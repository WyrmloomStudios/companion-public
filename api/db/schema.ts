import { Persona } from '../src/companions/companion-persona';
import { BidEcho } from '../src/emotion/habituation';
import { EventPayload, Terms } from '../src/expectations/terms';
import { sql } from 'drizzle-orm';
import {
  pgTable,
  pgEnum,
  text,
  json,
  timestamp,
  integer,
  bigint,
  bigserial,
  real,
  boolean,
  unique,
  uniqueIndex,
  jsonb,
  check,
  index,
  date,
  uuid,
  primaryKey,
  foreignKey,
} from 'drizzle-orm/pg-core';

export const dayOfWeekEnum = pgEnum('day_of_week', [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
]);

export const arcStatus = pgEnum('arc_status', [
  'BREWING',
  'ACTIVE',
  'RESOLVING',
  'RESOLVED',
  'INTERRUPTED',
]);

export const arcScope = pgEnum('arc_scope', ['GLOBAL', 'USER']);

export const arcOrigin = pgEnum('arc_origin', ['relationship', 'life']);

export const pendingPhotoStatus = pgEnum('pending_photo_status', [
  'developing',
  'ready',
  'sending',
  'sent',
  'withheld',
  'failed',
  'abandoned',
]);

export const lifeEndReason = pgEnum('life_end_reason', ['ended', 'corrected']);

export const learnedFrom = pgEnum('learned_from', [
  'told',

  'looked_up',

  'lived',
]);

export const lifeChangeSource = pgEnum('life_change_source', [
  'arc',
  'event',
  'dialogue',
  'seed',

  'filled',
]);

export const concernKind = pgEnum('concern_kind', [
  'personal',
  'relational',
  'commitment',
]);

export const concernStatus = pgEnum('concern_status', [
  'open',
  'progressing',
  'blocked',
  'achieved',
  'failed',
  'abandoned',
]);

export const concernDisclosure = pgEnum('concern_disclosure', [
  'volunteer',
  'when_relevant',
  'only_if_asked',
]);

export const concernEventKind = pgEnum('concern_event_kind', [
  'progress',
  'setback',
  'blocked',
  'unblocked',
  'deadline_near',
  'achieved',
  'failed',
  'promise_kept',
  'promise_broken',
]);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name'),
  timezone: text('timezone').notNull().default('UTC'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow(),
});

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),

    showPreviews: boolean('show_previews').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('push_subscriptions_endpoint_unique').on(table.endpoint),
    index('push_subscriptions_user_idx').on(table.userId),
  ],
);

export const companions = pgTable(
  'companions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull().unique(),
    description: text('description').notNull(),
    imageUrl: text('image_url').notNull(),
    messageExampleCTA: text('message_example_cta').notNull(),
    age: integer('age').notNull().default(0),
    gender: text('gender').notNull(),

    pronouns: text('pronouns'),
    whoIs: text('who_is').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    worldId: text('world_id').references(() => worlds.id),

    phoneNumber: text('phone_number').unique(),
    exampleDialogues: json('example_dialogues').$type<
      {
        user: string;
        response: string;
      }[]
    >(),

    appearance: json('appearance').$type<{
      age: number;
      build: string;
      height: string;
      skinTone: string;
      eyes: string;
      face: string;
      hair?: string;
      marks: string[];

      body?: { detail: string; from: 'dressed' | 'fitted' }[];
    }>(),

    lora: json('lora').$type<{
      file: string;

      token?: string;

      weight: number;

      version?: string;

      sha256?: string;
    }>(),
    interests: json('interests').$type<string[]>(),
    tags: json('tags').$type<{
      displayTags: string[];
      personality: string[];
      energy: string[];
      likes: string[];
      dislikes: string[];
    }>(),

    persona: json('persona').$type<Persona>(),

    opinions: json('opinions').$type<{
      leanings: string[];

      positions: string[];

      blindSpots: string[];

      indifferent: string[];
    }>(),

    defaultWarmth: integer('default_warmth').notNull().default(60),
    defaultEnergy: integer('default_energy').notNull().default(50),
    defaultGuard: integer('default_guard').notNull().default(30),

    defaultWarmthBaseline: integer('default_warmth_baseline')
      .notNull()
      .default(60),
    defaultEnergyBaseline: integer('default_energy_baseline')
      .notNull()
      .default(50),
    defaultGuardBaseline: integer('default_guard_baseline')
      .notNull()
      .default(30),

    warmthDecayRate: real('warmth_decay_rate').notNull().default(0.05),
    energyDecayRate: real('energy_decay_rate').notNull().default(0.08),
    guardDecayRate: real('guard_decay_rate').notNull().default(0.02),

    defaultPlayfulness: integer('default_playfulness').notNull().default(50),
    defaultPlayfulnessBaseline: integer('default_playfulness_baseline')
      .notNull()
      .default(50),
    playfulnessDecayRate: real('playfulness_decay_rate')
      .notNull()
      .default(0.06),

    defaultFrustration: integer('default_frustration').notNull().default(50),
    defaultFrustrationBaseline: integer('default_frustration_baseline')
      .notNull()
      .default(50),
    frustrationDecayRate: real('frustration_decay_rate')
      .notNull()
      .default(0.07),

    defaultValence: integer('default_valence').notNull().default(50),
    defaultValenceBaseline: integer('default_valence_baseline')
      .notNull()
      .default(50),
    valenceDecayRate: real('valence_decay_rate').notNull().default(0.05),

    defaultIntensity: integer('default_intensity').notNull().default(50),
    defaultIntensityBaseline: integer('default_intensity_baseline')
      .notNull()
      .default(50),
    intensityDecayRate: real('intensity_decay_rate').notNull().default(0.1),

    defaultInhibition: integer('default_inhibition').notNull().default(50),
    defaultInhibitionBaseline: integer('default_inhibition_baseline')
      .notNull()
      .default(50),
    inhibitionDecayRate: real('inhibition_decay_rate').notNull().default(0.03),

    defaultCloseness: integer('default_closeness').notNull().default(0),
  },
  (t) => [index('idx_companions_world_id').on(t.worldId)],
);

export const userPlatforms = pgTable(
  'user_platforms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    platformId: text('platform_id').notNull(),

    companionId: uuid('companion_id').references(() => companions.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    uniqueIndex('user_platforms_platform_id_unique').on(
      t.platform,
      t.platformId,
    ),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),

    compressedUpToSeq: bigint('compressed_up_to_seq', { mode: 'number' }),

    expectationsReadUpToSeq: bigint('expectations_read_up_to_seq', {
      mode: 'number',
    }),

    expectationsReadAttempts: integer('expectations_read_attempts')
      .notNull()
      .default(0),
  },
  (t) => [
    uniqueIndex('conversations_user_companion_unique').on(
      t.userId,
      t.companionId,
    ),
    index('idx_conversations_user').on(t.userId),
    index('idx_conversations_companion').on(t.companionId),
  ],
);

export const emotionalState = pgTable(
  'emotional_state',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    warmth: real('warmth').default(60),
    energy: real('energy').default(50),
    guard: real('guard').default(30),

    warmthBaseline: integer('warmth_baseline').default(60),
    energyBaseline: integer('energy_baseline').default(50),
    guardBaseline: integer('guard_baseline').default(30),

    warmthDecayRate: real('warmth_decay_rate').default(0.05),
    energyDecayRate: real('energy_decay_rate').default(0.08),
    guardDecayRate: real('guard_decay_rate').default(0.02),

    playfulness: real('playfulness').default(50),
    playfulnessBaseline: integer('playfulness_baseline').default(50),
    playfulnessDecayRate: real('playfulness_decay_rate').default(0.06),

    frustration: real('frustration').default(50),
    frustrationBaseline: integer('frustration_baseline').default(50),
    frustrationDecayRate: real('frustration_decay_rate').default(0.07),

    valence: real('valence').default(50),
    valenceBaseline: integer('valence_baseline').default(50),
    valenceDecayRate: real('valence_decay_rate').default(0.05),

    intensity: real('intensity').default(50),
    intensityBaseline: integer('intensity_baseline').default(50),
    intensityDecayRate: real('intensity_decay_rate').default(0.1),

    inhibition: real('inhibition').default(50),
    inhibitionBaseline: integer('inhibition_baseline').default(50),
    inhibitionDecayRate: real('inhibition_decay_rate').default(0.03),

    closeness: real('closeness').default(0),

    trustScore: real('trust_score').default(0.5),
    familiarity: real('familiarity').default(0.0),
    interactionCount: integer('interaction_count').default(0),

    userEmotionProfile: json('user_emotion_profile').$type<
      Record<string, number>
    >(),

    recentBids: json('recent_bids').$type<BidEcho[]>(),

    askedForSpaceAge: integer('asked_for_space_age'),

    hurtAge: integer('hurt_age'),

    rivalAge: integer('rival_age'),

    pressedCount: integer('pressed_count').notNull().default(0),
    pressedAge: integer('pressed_age'),

    compliance: real('compliance').default(0.5),

    askedOfCompanion: boolean('asked_of_her').default(false),

    pendingDeference: real('pending_deference'),
    pendingDominance: real('pending_dominance'),
    learningAgeMs: integer('learning_age_ms').default(0),
    deferenceDrift: real('deference_drift').default(0),
    dominanceDrift: real('dominance_drift').default(0),

    reflectedAt: timestamp('reflected_at', { withTimezone: true }),

    secretsTold: text('secrets_told')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),

    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    uniqueIndex('emotional_state_user_companion_unique').on(
      t.userId,
      t.companionId,
    ),
    index('idx_emotional_state_companion').on(t.companionId),
  ],
);

export const emotionalHistory = pgTable(
  'emotional_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    warmth: real('warmth'),
    energy: real('energy'),
    guard: real('guard'),

    frustration: real('frustration'),
    trigger: text('trigger'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    index('idx_emotion_history_user_companion_time').on(
      t.userId,
      t.companionId,
      t.recordedAt,
    ),
  ],
);

export const scheduleProfiles = pgTable(
  'schedule_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    timezone: text('timezone').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    drawnFor: date('drawn_for', { mode: 'string' }),
  },
  (t) => [
    uniqueIndex('schedule_profiles_pair_unique').on(t.userId, t.companionId),
  ],
);

export const scheduleTimeBlocks = pgTable(
  'schedule_time_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => scheduleProfiles.id, { onDelete: 'cascade' }),
    dayOfWeek: dayOfWeekEnum('day_of_week').notNull(),
    startTime: text('start_time').notNull(),
    endTime: text('end_time').notNull(),
    activity: text('activity').notNull(),
    energyLevel: integer('energy_level').notNull(),
    isRecurring: boolean('is_recurring').notNull().default(false),
    adherence: real('adherence').notNull(),
    isDynamic: boolean('is_dynamic').notNull().default(false),
  },
  (t) => [index('schedule_time_blocks_profile_idx').on(t.profileId)],
);

export const companionTrips = pgTable(
  'companion_trips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    place: text('place').notNull(),

    timezone: text('timezone').notNull(),

    why: text('why').notNull(),
    departsAt: timestamp('departs_at', { withTimezone: true }).notNull(),
    returnsAt: timestamp('returns_at', { withTimezone: true }).notNull(),

    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('companion_trips_pair_idx').on(t.userId, t.companionId, t.departsAt),
    check('companion_trips_order', sql`${t.returnsAt} > ${t.departsAt}`),
    check('companion_trips_source', sql`${t.source} in ('life', 'chat')`),
  ],
);

export const appointmentConstraints = pgTable(
  'appointment_constraints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => scheduleProfiles.id, { onDelete: 'cascade' }),
    earliestTime: text('earliest_time').notNull(),
    latestTime: text('latest_time').notNull(),
    maxPerDay: integer('max_per_day').notNull(),
  },
  (t) => [index('idx_appointment_constraints_profile').on(t.profileId)],
);

export const shiftConstraints = pgTable('shift_constraints', {
  id: uuid('id').primaryKey().defaultRandom(),
  profileId: uuid('profile_id')
    .notNull()
    .references(() => scheduleProfiles.id, { onDelete: 'cascade' }),
  startTime: text('start_time').notNull(),
  endTime: text('end_time').notNull(),
  minDaysPerWeek: integer('min_days_per_week').notNull(),
  maxDaysPerWeek: integer('max_days_per_week').notNull(),

  days: dayOfWeekEnum('days').array(),
});

export const companionEventHardLimits = pgTable(
  'companion_event_hard_limits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    canDie: boolean('can_die').notNull().default(false),
    canBeImprisoned: boolean('can_be_imprisoned').notNull().default(false),
    canLoseIdentity: boolean('can_lose_identity').notNull().default(false),
    canRelocate: boolean('can_relocate').notNull().default(false),
    canGetPregnant: boolean('can_get_pregnant').notNull().default(false),
    customLimits: text('custom_limits').array(),
  },

  (t) => [
    uniqueIndex('companion_event_hard_limits_companion_unique').on(
      t.companionId,
    ),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),

    readAt: timestamp('read_at', { withTimezone: true }),

    role: text('role').notNull(),
    content: text('content').notNull(),

    attachments: json('attachments').$type<
      {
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
      }[]
    >(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),

    seq: bigserial('seq', { mode: 'number' }).notNull(),

    attachmentRevision: integer('attachment_revision').notNull().default(0),
    expectationsAttachmentRevision: integer('expectations_attachment_revision')
      .notNull()
      .default(0),
    expectationsAttachmentAttempts: integer('expectations_attachment_attempts')
      .notNull()
      .default(0),
  },
  (t) => [
    index('idx_messages_conversation_created').on(
      t.conversationId,
      t.createdAt,
    ),
    index('idx_messages_conversation_seq').on(t.conversationId, t.seq),
    index('idx_messages_pending_descriptions')
      .on(t.conversationId, t.seq)
      .where(
        sql`${t.attachmentRevision} > ${t.expectationsAttachmentRevision}`,
      ),
  ],
);

export const lifeArcs = pgTable(
  'life_arcs',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .default(sql`NULL`),
    scope: arcScope('scope').notNull().default('USER'),
    origin: arcOrigin('origin').notNull().default('relationship'),
    title: text('title').notNull(),
    description: text('description').notNull(),
    emotionalWeight: integer('emotional_weight').notNull(),
    status: arcStatus('status').notNull().default('BREWING'),
    triggersDailyEvents: boolean('triggers_daily_events')
      .notNull()
      .default(true),
    lastEvaluatedAt: timestamp('last_evaluated_at').default(sql`NULL`),
    startedAt: timestamp('started_at').notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at').default(sql`NULL`),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
    worldId: text('world_id').references(() => worlds.id),
  },
  (t) => [
    index('life_arcs_companion_user_idx').on(t.companionId, t.userId),
    index('life_arcs_status_idx').on(t.status),
  ],
);

export const arcEvaluations = pgTable('arc_evaluations', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  arcId: text('arc_id')
    .notNull()
    .references(() => lifeArcs.id, { onDelete: 'cascade' }),
  previousStatus: arcStatus('previous_status').notNull(),
  newStatus: arcStatus('new_status').notNull(),
  reasoning: text('reasoning').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const dailyEvents = pgTable(
  'daily_events',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    activity: text('activity').notNull(),
    blockContext: text('block_context'),

    fromTime: text('from_time'),
    untilTime: text('until_time'),

    startsAt: timestamp('starts_at', { withTimezone: true }),
    emotionalWeight: integer('emotional_weight').notNull(),

    mentioned: boolean('mentioned').notNull().default(false),

    viceId: text('vice_id'),

    viceFeels: text('vice_feels'),

    consequenceAt: timestamp('consequence_at', { withTimezone: true }),

    feltAt: timestamp('felt_at', { withTimezone: true }),

    craftId: text('craft_id'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('daily_events_companion_date_idx').on(t.companionId, t.date),
    index('daily_events_vice_due_idx').on(
      t.userId,
      t.companionId,
      t.consequenceAt,
    ),
  ],
);

export const companionClaims = pgTable(
  'companion_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),

    groupId: uuid('group_id').references(() => groupChats.id, {
      onDelete: 'cascade',
    }),

    batchId: text('batch_id'),
    subject: text('subject').notNull(),

    claim: text('claim').notNull(),

    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    index('companion_claims_pair_idx').on(t.userId, t.companionId),

    index('companion_claims_group_idx').on(t.groupId),
  ],
);

export const worlds = pgTable(
  'worlds',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    description: text('description').notNull(),
    worldRules: text('world_rules').notNull(),
    eventGuidelines: text('event_guidelines').notNull(),
    arcGuidelines: text('arc_guidelines').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },

  (t) => [uniqueIndex('worlds_name_unique').on(t.name)],
);

export const userWorldStates = pgTable('user_world_states', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  worldId: text('world_id')
    .notNull()
    .references(() => worlds.id, { onDelete: 'cascade' }),
  resetCount: integer('reset_count').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const userCompanionWorldState = pgTable('user_companion_world_state', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  companionId: uuid('companion_id')
    .notNull()
    .references(() => companions.id, { onDelete: 'cascade' }),
  worldId: text('world_id')
    .notNull()
    .references(() => worlds.id, { onDelete: 'cascade' }),
  worldDataId: text('world_data_id').references(() => companionWorldData.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const companionWorldData = pgTable('companion_world_data', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  companionId: uuid('companion_id')
    .notNull()
    .references(() => companions.id, { onDelete: 'cascade' }),
  worldId: text('world_id')
    .notNull()
    .references(() => worlds.id, { onDelete: 'cascade' }),

  isAlive: boolean('is_alive').notNull().default(true),
  worldRole: text('world_role'),
  currentLocation: text('current_location'),

  powerLevel: integer('power_level').default(1),
  faction: text('faction'),

  sharedEvents: text('shared_events').array(),

  relationshipStatus: text('relationship_status').notNull().default('single'),
  relationshipPartnerId: uuid('relationship_partner_id')
    .references(() => companions.id)
    .default(sql`NULL`),

  relationshipWithUser: text('relationship_with_user')
    .notNull()
    .default('stranger'),

  companionFeeling: text('companion_feeling').notNull().default('neutral'),

  userFeelingPerceived: text('user_feeling_perceived')
    .notNull()
    .default('neutral'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const companionConcerns = pgTable(
  'companion_concerns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    kind: concernKind('kind').notNull(),
    status: concernStatus('status').notNull().default('open'),

    description: text('description').notNull(),

    desiredOutcome: text('desired_outcome'),

    nextAction: text('next_action'),

    obstacle: text('obstacle'),

    stakes: text('stakes'),

    weight: integer('weight').notNull().default(5),

    disclosure: concernDisclosure('disclosure')
      .notNull()
      .default('when_relevant'),

    promisedInMessageId: uuid('promised_in_message_id').references(
      () => messages.id,
      { onDelete: 'set null' },
    ),

    fulfilmentCondition: text('fulfilment_condition'),

    arcId: text('arc_id').references(() => lifeArcs.id, {
      onDelete: 'set null',
    }),

    dueAt: timestamp('due_at', { withTimezone: true }),

    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    lastMentionedAt: timestamp('last_mentioned_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('companion_concerns_pair_status_idx').on(
      t.userId,
      t.companionId,
      t.status,
    ),
    index('companion_concerns_due_idx').on(t.dueAt),
  ],
);

export const concernEvents = pgTable(
  'concern_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    concernId: uuid('concern_id')
      .notNull()
      .references(() => companionConcerns.id, { onDelete: 'cascade' }),

    kind: concernEventKind('kind').notNull(),

    description: text('description').notNull(),

    appliedToEmotionAt: timestamp('applied_to_emotion_at', {
      withTimezone: true,
    }),

    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('concern_events_concern_idx').on(t.concernId, t.occurredAt),

    index('concern_events_unapplied_idx').on(t.appliedToEmotionAt),
  ],
);

export const dailyEventDisclosures = pgTable(
  'daily_event_disclosures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: text('event_id')
      .notNull()
      .references(() => dailyEvents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    offeredAt: timestamp('offered_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('daily_event_disclosures_event_user_unique').on(
      t.eventId,
      t.userId,
    ),
    index('daily_event_disclosures_user_idx').on(t.userId),
  ],
);

export const initiationReason = pgEnum('initiation_reason', [
  'daily_event',
  'check_in',
  'repair',

  'life_news',

  'follow_up',

  'amends',

  'asking',

  'sharing',
]);

export const companionInitiations = pgTable(
  'companion_initiations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    reason: initiationReason('reason').notNull(),

    sourceEventId: text('source_event_id').references(() => dailyEvents.id, {
      onDelete: 'cascade',
    }),

    dedupeKey: text('dedupe_key').notNull(),

    messageId: uuid('message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),

    groupId: uuid('group_id').references(() => groupChats.id, {
      onDelete: 'set null',
    }),
    groupMessageId: uuid('group_message_id').references(
      () => groupMessages.id,
      { onDelete: 'set null' },
    ),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_initiations_dedupe_unique').on(
      t.userId,
      t.companionId,
      t.dedupeKey,
    ),

    index('companion_initiations_pair_idx').on(
      t.userId,
      t.companionId,
      t.createdAt,
    ),
  ],
);

export const companionLife = pgTable(
  'companion_life',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    kind: text('kind').notNull(),

    subject: text('subject').notNull(),

    detail: text('detail').notNull(),

    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: lifeEndReason('end_reason'),
    startedBy: text('started_by'),
    endedBy: text('ended_by'),
  },
  (t) => [index('companion_life_pair_idx').on(t.userId, t.companionId)],
);

export const companionLifeChanges = pgTable(
  'companion_life_changes',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    at: timestamp('at', { withTimezone: true }).notNull(),

    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow(),

    reason: text('reason').notNull(),
    source: lifeChangeSource('source').notNull(),

    sourceId: text('source_id'),

    dedupeKey: text('dedupe_key').notNull(),

    basedOnVersion: integer('based_on_version').notNull(),
  },
  (t) => [
    uniqueIndex('companion_life_changes_dedupe').on(
      t.userId,
      t.companionId,
      t.dedupeKey,
    ),
    index('companion_life_changes_pair_idx').on(t.userId, t.companionId, t.at),
  ],
);

export const companionKnowledge = pgTable(
  'companion_knowledge',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),

    batchId: text('batch_id'),

    subject: text('subject').notNull(),

    fact: text('fact').notNull(),
    source: learnedFrom('source').notNull(),

    supersededAt: timestamp('superseded_at', { withTimezone: true }),

    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [index('companion_knowledge_pair_idx').on(t.userId, t.companionId)],
);

export const searchKind = pgEnum('search_kind', [
  'asked',
  'curious',

  'sharing',
]);

export const companionPeople = pgTable(
  'companion_people',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    name: text('name').notNull(),

    nameKey: text('name_key').notNull(),

    relation: text('relation'),

    about: text('about'),

    source: text('source').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_people_pair_name').on(
      t.userId,
      t.companionId,
      t.nameKey,
    ),
  ],
);

export const companionStories = pgTable(
  'companion_stories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),

    happenedAt: timestamp('happened_at', { withTimezone: true }).notNull(),

    summary: text('summary').notNull(),

    medium: text('medium'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique('companion_stories_id_user').on(t.id, t.userId),
    index('companion_stories_user_idx').on(t.userId),

    check('companion_stories_kind', sql`${t.kind} in ('met', 'caught_up')`),
    check(
      'companion_stories_medium',
      sql`${t.medium} is null or ${t.medium} in ('text', 'in_person')`,
    ),
  ],
);

export const companionStoryParticipants = pgTable(
  'companion_story_participants',
  {
    storyId: uuid('story_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    take: text('take').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.storyId, t.companionId] }),
    foreignKey({
      name: 'companion_story_participants_story_user_fk',
      columns: [t.storyId, t.userId],
      foreignColumns: [companionStories.id, companionStories.userId],
    }).onDelete('cascade'),
    index('companion_story_participants_pair_idx').on(t.userId, t.companionId),
  ],
);

export const companionRegard = pgTable(
  'companion_regard',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    otherId: uuid('other_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    knowsAs: text('knows_as').notNull(),
    closeness: real('closeness').notNull(),
    trust: real('trust').notNull(),
    tension: real('tension').notNull(),
    metAt: timestamp('met_at', { withTimezone: true }).notNull(),

    lastContactAt: timestamp('last_contact_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_regard_direction').on(
      t.userId,
      t.companionId,
      t.otherId,
    ),
    check('companion_regard_not_self', sql`${t.companionId} <> ${t.otherId}`),
    check(
      'companion_regard_ranges',
      sql`${t.closeness} between 0 and 1 and ${t.trust} between -1 and 1 and ${t.tension} between 0 and 1`,
    ),
  ],
);

export const companionPairLooks = pgTable(
  'companion_pair_looks',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    firstId: uuid('first_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    secondId: uuid('second_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    looks: integer('looks').notNull().default(0),

    quiet: integer('quiet').notNull().default(0),
    nextLookAt: timestamp('next_look_at', { withTimezone: true }),
    lastLookedAt: timestamp('last_looked_at', { withTimezone: true }),

    answeredAt: timestamp('answered_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.firstId, t.secondId] }),
    check('companion_pair_looks_ordered', sql`${t.firstId} < ${t.secondId}`),
  ],
);

export const worldLookBudget = pgTable('world_look_budget', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lastLookAt: timestamp('last_look_at', { withTimezone: true }).notNull(),

  lastKind: text('last_kind'),
});

export const companionContacts = pgTable(
  'companion_contacts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    how: text('how').notNull(),
    learnedAt: timestamp('learned_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.companionId, t.contactId] }),
    check(
      'companion_contacts_not_self',
      sql`${t.companionId} <> ${t.contactId}`,
    ),
    check(
      'companion_contacts_how',
      sql`${t.how} in ('given', 'swapped', 'group')`,
    ),
  ],
);

export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    groupPrivacy: text('group_privacy').notNull().default('realistic'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'user_settings_group_privacy',
      sql`${t.groupPrivacy} in ('realistic', 'private')`,
    ),
  ],
);

export const groupChats = pgTable(
  'group_chats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    title: text('title'),

    startedBy: text('started_by').notNull().default('user'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('group_chats_user_idx').on(t.userId, t.lastMessageAt)],
);

export const groupMembers = pgTable(
  'group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groupChats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    addedBy: text('added_by').notNull().default('user'),
    joinedAt: timestamp('joined_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    joinedSeq: bigint('joined_seq', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.companionId] }),
    index('group_members_pair_idx').on(t.userId, t.companionId),
  ],
);

export const companionGroupStarts = pgTable(
  'companion_group_starts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.companionId] })],
);

export const groupRemovals = pgTable(
  'group_removals',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groupChats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    removedAt: timestamp('removed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.companionId] }),
    index('group_removals_pair_idx').on(t.userId, t.companionId),
  ],
);

export const groupMessages = pgTable(
  'group_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groupChats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id').references(() => companions.id, {
      onDelete: 'cascade',
    }),
    kind: text('kind').notNull().default('text'),
    content: text('content').notNull(),

    attachments: json('attachments').$type<
      {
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
      }[]
    >(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('group_messages_group_seq_idx').on(t.groupId, t.seq),
    check('group_messages_kind', sql`${t.kind} in ('text', 'system')`),
  ],
);

export const companionSearches = pgTable(
  'companion_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    kind: searchKind('kind').notNull(),

    tool: text('tool').notNull(),

    query: text('query').notNull(),

    outcome: text('outcome').notNull().default('reserved'),

    results: integer('results'),
    reservedAt: timestamp('reserved_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    index('companion_searches_pair_idx').on(
      t.userId,
      t.companionId,
      t.kind,
      t.reservedAt,
    ),

    index('companion_searches_when_idx').on(t.reservedAt),
  ],
);

export const curiosityState = pgEnum('curiosity_state', [
  'wondering',

  'answering',
  'answered',
  'abandoned',
]);

export const companionCuriosity = pgTable(
  'companion_curiosity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    question: text('question').notNull(),

    because: text('because').notNull(),
    state: curiosityState('state').notNull().default('wondering'),

    searchId: uuid('search_id').references(() => companionSearches.id, {
      onDelete: 'set null',
    }),
    askedAt: timestamp('asked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    index('companion_curiosity_pair_idx').on(t.userId, t.companionId, t.state),
  ],
);

export const wantShape = pgEnum('want_shape', [
  'attention',
  'favour',
  'task',
  'telling',
  'play',
  'change',
]);

export const wantStatus = pgEnum('want_status', [
  'forming',
  'voiced',
  'satisfied',
  'refused',
  'missed',
  'let_go',
]);

export const companionWants = pgTable(
  'companion_wants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    shape: wantShape('shape').notNull(),

    what: text('what').notNull(),

    because: text('because').notNull(),

    strength: integer('strength').notNull().default(5),

    romantic: boolean('romantic').notNull().default(false),

    deadlineHint: text('deadline_hint'),
    status: wantStatus('status').notNull().default('forming'),

    settledWhy: text('settled_why'),

    expectationId: uuid('expectation_id').references(() => expectations.id, {
      onDelete: 'set null',
    }),
    voicedInMessageId: uuid('voiced_in_message_id').references(
      () => messages.id,
      { onDelete: 'set null' },
    ),

    raisedAt: timestamp('raised_at', { withTimezone: true }),
    voicedAt: timestamp('voiced_at', { withTimezone: true }),
    settledAt: timestamp('settled_at', { withTimezone: true }),

    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('companion_wants_pair_idx').on(t.userId, t.companionId, t.status),

    uniqueIndex('companion_wants_one_open')
      .on(t.userId, t.companionId)
      .where(sql`${t.status} IN ('forming', 'voiced')`),
    uniqueIndex('companion_wants_expectation_unique').on(t.expectationId),
  ],
);

export const foundStatus = pgEnum('found_status', [
  'kept',
  'shared',
  'dropped',
]);

export const companionFound = pgTable(
  'companion_found',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    url: text('url').notNull(),
    title: text('title').notNull(),

    provider: text('provider').notNull(),

    embedId: text('embed_id'),
    thumbnail: text('thumbnail'),
    host: text('host').notNull(),

    why: text('why').notNull(),
    status: foundStatus('status').notNull().default('kept'),
    foundAt: timestamp('found_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    sharedAt: timestamp('shared_at', { withTimezone: true }),
    sharedInMessageId: uuid('shared_in_message_id').references(
      () => messages.id,
      { onDelete: 'set null' },
    ),

    sharedInGroupMessageId: uuid('shared_in_group_message_id').references(
      () => groupMessages.id,
      { onDelete: 'set null' },
    ),
  },
  (t) => [
    index('companion_found_pair_idx').on(t.userId, t.companionId, t.status),
    uniqueIndex('companion_found_one_kept')
      .on(t.userId, t.companionId)
      .where(sql`${t.status} = 'kept'`),
    uniqueIndex('companion_found_url_unique').on(
      t.userId,
      t.companionId,
      t.url,
    ),
  ],
);

export const driveKind = pgEnum('drive_kind', [
  'be_with',
  'be_wanted',
  'have_them',
  'be_theirs',
]);

export const companionDrives = pgTable(
  'companion_drives',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    kind: driveKind('kind').notNull(),

    strength: real('strength').notNull(),

    satisfied: real('satisfied').notNull(),
    satisfiedAt: timestamp('satisfied_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    paceMs: integer('pace_ms'),
    fedAt: timestamp('fed_at', { withTimezone: true }),
    starvedAt: timestamp('starved_at', { withTimezone: true }),
    fed: integer('fed').notNull().default(0),
    starved: integer('starved').notNull().default(0),

    why: text('why').notNull().default(''),

    saidAt: timestamp('said_at', { withTimezone: true }),

    shownAt: timestamp('shown_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_drives_pair_kind').on(
      t.userId,
      t.companionId,
      t.kind,
    ),
  ],
);

export const companionImages = pgTable(
  'companion_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),

    groupId: uuid('group_id').references(() => groupChats.id, {
      onDelete: 'cascade',
    }),

    path: text('path').notNull(),

    prompt: text('prompt').notNull(),

    description: text('description').notNull(),

    seed: text('seed').notNull(),

    lora: text('lora').notNull().default('none'),

    looked: jsonb('looked').$type<PhotoLookedJson>(),

    takenAt: timestamp('taken_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('companion_images_pair_idx').on(t.userId, t.companionId),

    index('companion_images_group_idx').on(t.groupId),
  ],
);

export type PhotoPlanJson = Record<string, unknown>;

export type PhotoLookedJson = Record<string, unknown>;

export const photoFeedback = pgTable(
  'photo_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    imageId: uuid('image_id')
      .notNull()
      .references(() => companionImages.id, { onDelete: 'cascade' }),

    messageSeq: bigint('message_seq', { mode: 'number' }).notNull(),

    kind: text('kind').notNull(),

    said: text('said').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('photo_feedback_message_idx').on(t.imageId, t.messageSeq),
    index('photo_feedback_pair_idx').on(t.userId, t.companionId),
  ],
);

export const betweenUs = pgTable(
  'between_us',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),

    kind: text('kind').notNull(),

    words: text('words').notNull(),

    key: text('key').notNull(),

    about: text('about'),

    coinedBy: text('coined_by').notNull(),

    take: text('take'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('between_us_key_idx').on(
      t.userId,
      t.companionId,
      t.kind,
      t.key,
    ),
    check(
      'between_us_kind',
      sql`${t.kind} in ('name_for_user', 'name_for_companion', 'joke', 'ritual', 'first')`,
    ),
    check('between_us_coined_by', sql`${t.coinedBy} in ('user', 'companion')`),
    check(
      'between_us_take',
      sql`${t.take} is null or ${t.take} in ('likes', 'dislikes', 'unsure')`,
    ),
  ],
);

export const betweenUsUses = pgTable(
  'between_us_uses',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => betweenUs.id, { onDelete: 'cascade' }),
    chunkId: text('chunk_id').notNull(),

    at: timestamp('at', { withTimezone: true }).notNull(),

    seq: bigint('seq', { mode: 'number' }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.chunkId] })],
);

export const companionGrudges = pgTable(
  'companion_grudges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    kind: text('kind').notNull(),

    cause: text('cause').notNull(),

    sourceKey: text('source_key').notNull(),

    expectationId: uuid('expectation_id').references(() => expectations.id, {
      onDelete: 'set null',
    }),

    fightId: uuid('fight_id').references(() => pairFights.id, {
      onDelete: 'set null',
    }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }),

    settledBy: text('settled_by'),

    settledSource: text('settled_source'),

    shownAt: timestamp('shown_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_grudges_source_idx').on(
      t.userId,
      t.companionId,
      t.sourceKey,
    ),
    check('companion_grudges_kind', sql`${t.kind} in ('cruel', 'let_down')`),
    check(
      'companion_grudges_settled_by',
      sql`${t.settledBy} is null or ${t.settledBy} in ('apology', 'corrected')`,
    ),
    index('companion_grudges_expectation_idx').on(t.expectationId),
    index('companion_grudges_fight_idx').on(t.fightId),
  ],
);

export const pairFights = pgTable(
  'pair_fights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),

    madeUpAt: timestamp('made_up_at', { withTimezone: true }),

    madeUpSource: text('made_up_source'),

    shownAt: timestamp('shown_at', { withTimezone: true }),

    parts: integer('parts').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('pair_fights_pair_idx').on(t.userId, t.companionId)],
);

export const companionHurts = pgTable(
  'companion_hurts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    cause: text('cause'),

    sourceKey: text('source_key').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    lastReproachedAt: timestamp('last_reproached_at', {
      withTimezone: true,
    }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),

    closedBy: text('closed_by'),

    fightId: uuid('fight_id').references(() => pairFights.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_hurts_source_idx').on(
      t.userId,
      t.companionId,
      t.sourceKey,
    ),
    index('companion_hurts_fight_idx').on(t.fightId),
    check(
      'companion_hurts_closed_by',
      sql`${t.closedBy} is null or ${t.closedBy} in ('accepted')`,
    ),
  ],
);

export const viceCues = pgTable(
  'vice_cues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    date: date('date').notNull(),
    viceId: text('vice_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('vice_cues_day_idx').on(t.userId, t.companionId, t.date)],
);

export const companionProjects = pgTable(
  'companion_projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    craftId: text('craft_id').notNull(),
    title: text('title').notNull(),

    premise: text('premise'),

    status: text('status').notNull().default('active'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('companion_projects_active_idx')
      .on(t.userId, t.companionId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export const makingSessions = pgTable(
  'making_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    date: date('date').notNull(),

    eventId: text('event_id').references(() => dailyEvents.id, {
      onDelete: 'set null',
    }),

    projectId: uuid('project_id').references(() => companionProjects.id, {
      onDelete: 'cascade',
    }),
    fromAt: timestamp('from_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),

    status: text('status').notNull().default('claimed'),

    version: integer('version'),

    body: text('body'),

    take: text('take'),

    pride: text('pride'),

    offeredAt: timestamp('offered_at', { withTimezone: true }),

    shownAt: timestamp('shown_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('making_sessions_day_idx').on(t.userId, t.companionId, t.date),
    index('making_sessions_pair_ends_idx').on(
      t.userId,
      t.companionId,
      t.endsAt,
    ),
  ],
);

export const pairArguments = pgTable(
  'pair_arguments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    about: text('about'),

    quote: text('quote'),

    firstSource: text('first_source').notNull(),

    secondSource: text('second_source'),

    lastSource: text('last_source').notNull(),

    sources: text('sources')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    pushes: integer('pushes').notNull().default(1),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }),

    settledBy: text('settled_by'),
    settledSource: text('settled_source'),
    fightId: uuid('fight_id').references(() => pairFights.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('pair_arguments_source_idx').on(
      t.userId,
      t.companionId,
      t.firstSource,
    ),
    index('pair_arguments_fight_idx').on(t.fightId),
    check(
      'pair_arguments_settled_by',
      sql`${t.settledBy} is null or ${t.settledBy} in ('peace')`,
    ),
  ],
);

export const pendingPhotos = pgTable(
  'pending_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    groupId: uuid('group_id').references(() => groupChats.id, {
      onDelete: 'cascade',
    }),

    what: text('what').notNull(),

    plan: jsonb('plan').$type<PhotoPlanJson>().notNull(),

    status: pendingPhotoStatus('status').notNull().default('developing'),

    sendAt: timestamp('send_at', { withTimezone: true }),

    announcedAt: timestamp('announced_at', { withTimezone: true }),

    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),

    path: text('path'),
    bytes: integer('bytes'),

    sentInSeq: bigint('sent_in_seq', { mode: 'number' }),

    sentInGroupMessageId: uuid('sent_in_group_message_id').references(
      () => groupMessages.id,
      { onDelete: 'set null' },
    ),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    readyAt: timestamp('ready_at', { withTimezone: true }),

    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    index('pending_photos_pair_idx').on(t.userId, t.companionId),

    index('pending_photos_due_idx').on(t.status, t.nextAttemptAt),

    check(
      'pending_photos_ready_has_path',
      sql`${t.status} not in ('ready', 'sending', 'sent') or ${t.path} is not null`,
    ),

    check(
      'pending_photos_one_place',
      sql`(${t.conversationId} is null) <> (${t.groupId} is null)`,
    ),
  ],
);

export const companionOutfit = pgTable(
  'companion_outfit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    wearing: text('wearing').notNull(),

    condition: text('condition'),

    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('companion_outfit_pair_unique').on(t.userId, t.companionId),
  ],
);

export const expectationActor = pgEnum('expectation_actor', [
  'user',
  'companion',
]);

export const expectationBasis = pgEnum('expectation_basis', [
  'requested',
  'intended',
  'committed',
]);

export const expectationResolution = pgEnum('expectation_resolution', [
  'pending',
  'fulfilled',
  'partly_fulfilled',
  'missed',
  'declined',
  'withdrawn',

  'lapsed',
]);

export const expectationEventKind = pgEnum('expectation_event_kind', [
  'proposed',
  'accepted',
  'declined',
  'amended',
  'evidence',
  'window_closed',
  'followed_up',
  'resolved',
  'withdrawn',

  'assessed',
]);

export const expectations = pgTable(
  'expectations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companionId: uuid('companion_id')
      .notNull()
      .references(() => companions.id, { onDelete: 'cascade' }),

    responsibleActor: expectationActor('responsible_actor').notNull(),

    proposedBy: expectationActor('proposed_by').notNull(),

    terms: jsonb('terms').$type<Terms>().notNull(),

    version: integer('version').notNull().default(1),

    basis: expectationBasis('basis').notNull().default('requested'),

    originatedInMessageId: uuid('originated_in_message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    acceptedInMessageId: uuid('accepted_in_message_id').references(
      () => messages.id,
      { onDelete: 'set null' },
    ),

    acceptedVersion: integer('accepted_version'),

    weight: real('weight').notNull().default(0.5),

    resolution: expectationResolution('resolution')
      .notNull()
      .default('pending'),

    nextEvaluationAt: timestamp('next_evaluation_at', { withTimezone: true }),

    concernId: uuid('concern_id').references(() => companionConcerns.id, {
      onDelete: 'set null',
    }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('expectations_pair_idx').on(t.userId, t.companionId, t.resolution),

    index('expectations_due_idx')
      .on(t.nextEvaluationAt)
      .where(
        sql`${t.resolution} = 'pending' AND ${t.nextEvaluationAt} IS NOT NULL`,
      ),
    index('expectations_concern_idx').on(t.concernId),

    check(
      'expectations_committed_needs_acceptance',
      sql`${t.basis} <> 'committed' OR (${t.acceptedInMessageId} IS NOT NULL AND ${t.acceptedVersion} IS NOT NULL AND ${t.acceptedVersion} = ${t.version})`,
    ),

    check(
      'expectations_version_mirrors_terms',
      sql`(${t.terms}->'version' = to_jsonb(${t.version})) IS TRUE`,
    ),
    check('expectations_version_positive', sql`${t.version} >= 1`),
    check(
      'expectations_weight_bounded',
      sql`${t.weight} >= 0 AND ${t.weight} <= 1`,
    ),
  ],
);

export const expectationEvents = pgTable(
  'expectation_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expectationId: uuid('expectation_id')
      .notNull()
      .references(() => expectations.id, { onDelete: 'cascade' }),

    kind: expectationEventKind('kind').notNull(),

    description: text('description').notNull(),

    payload: jsonb('payload').$type<EventPayload>(),

    messageId: uuid('message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),

    termsVersion: integer('terms_version').notNull(),

    dedupeKey: text('dedupe_key'),

    seq: integer('seq').notNull(),

    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    noticedAt: timestamp('noticed_at', { withTimezone: true }),

    appliedToEmotionAt: timestamp('applied_to_emotion_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('expectation_events_expectation_idx').on(
      t.expectationId,
      t.occurredAt,
    ),

    index('expectation_events_unapplied_idx').on(t.appliedToEmotionAt),

    uniqueIndex('expectation_events_dedupe_idx').on(
      t.expectationId,
      t.kind,
      t.dedupeKey,
    ),

    uniqueIndex('expectation_events_seq_idx').on(t.expectationId, t.seq),
  ],
);
