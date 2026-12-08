CREATE TYPE "public"."arc_origin" AS ENUM('relationship', 'life');--> statement-breakpoint
CREATE TYPE "public"."arc_scope" AS ENUM('GLOBAL', 'USER');--> statement-breakpoint
CREATE TYPE "public"."arc_status" AS ENUM('BREWING', 'ACTIVE', 'RESOLVING', 'RESOLVED', 'INTERRUPTED');--> statement-breakpoint
CREATE TYPE "public"."concern_disclosure" AS ENUM('volunteer', 'when_relevant', 'only_if_asked');--> statement-breakpoint
CREATE TYPE "public"."concern_event_kind" AS ENUM('progress', 'setback', 'blocked', 'unblocked', 'deadline_near', 'achieved', 'failed', 'promise_kept', 'promise_broken');--> statement-breakpoint
CREATE TYPE "public"."concern_kind" AS ENUM('personal', 'relational', 'commitment');--> statement-breakpoint
CREATE TYPE "public"."concern_status" AS ENUM('open', 'progressing', 'blocked', 'achieved', 'failed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."curiosity_state" AS ENUM('wondering', 'answering', 'answered', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."day_of_week" AS ENUM('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY');--> statement-breakpoint
CREATE TYPE "public"."drive_kind" AS ENUM('be_with', 'be_wanted', 'have_them', 'be_theirs');--> statement-breakpoint
CREATE TYPE "public"."expectation_actor" AS ENUM('user', 'companion');--> statement-breakpoint
CREATE TYPE "public"."expectation_basis" AS ENUM('requested', 'intended', 'committed');--> statement-breakpoint
CREATE TYPE "public"."expectation_event_kind" AS ENUM('proposed', 'accepted', 'declined', 'amended', 'evidence', 'window_closed', 'followed_up', 'resolved', 'withdrawn', 'assessed');--> statement-breakpoint
CREATE TYPE "public"."expectation_resolution" AS ENUM('pending', 'fulfilled', 'partly_fulfilled', 'missed', 'declined', 'withdrawn', 'lapsed');--> statement-breakpoint
CREATE TYPE "public"."found_status" AS ENUM('kept', 'shared', 'dropped');--> statement-breakpoint
CREATE TYPE "public"."initiation_reason" AS ENUM('daily_event', 'check_in', 'repair', 'life_news', 'follow_up', 'amends', 'asking', 'sharing');--> statement-breakpoint
CREATE TYPE "public"."learned_from" AS ENUM('told', 'looked_up', 'lived');--> statement-breakpoint
CREATE TYPE "public"."life_change_source" AS ENUM('arc', 'event', 'dialogue', 'seed', 'filled');--> statement-breakpoint
CREATE TYPE "public"."life_end_reason" AS ENUM('ended', 'corrected');--> statement-breakpoint
CREATE TYPE "public"."pending_photo_status" AS ENUM('developing', 'ready', 'sending', 'sent', 'withheld', 'failed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."search_kind" AS ENUM('asked', 'curious', 'sharing');--> statement-breakpoint
CREATE TYPE "public"."want_shape" AS ENUM('attention', 'favour', 'task', 'telling', 'play', 'change');--> statement-breakpoint
CREATE TYPE "public"."want_status" AS ENUM('forming', 'voiced', 'satisfied', 'refused', 'missed', 'let_go');--> statement-breakpoint
CREATE TABLE "appointment_constraints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"earliest_time" text NOT NULL,
	"latest_time" text NOT NULL,
	"max_per_day" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "arc_evaluations" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"arc_id" text NOT NULL,
	"previous_status" "arc_status" NOT NULL,
	"new_status" "arc_status" NOT NULL,
	"reasoning" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "between_us" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"conversation_id" uuid,
	"kind" text NOT NULL,
	"words" text NOT NULL,
	"key" text NOT NULL,
	"about" text,
	"coined_by" text NOT NULL,
	"take" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "between_us_kind" CHECK ("between_us"."kind" in ('name_for_user', 'name_for_companion', 'joke', 'ritual', 'first')),
	CONSTRAINT "between_us_coined_by" CHECK ("between_us"."coined_by" in ('user', 'companion')),
	CONSTRAINT "between_us_take" CHECK ("between_us"."take" is null or "between_us"."take" in ('likes', 'dislikes', 'unsure'))
);
--> statement-breakpoint
CREATE TABLE "between_us_uses" (
	"item_id" uuid NOT NULL,
	"chunk_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"seq" bigint,
	CONSTRAINT "between_us_uses_item_id_chunk_id_pk" PRIMARY KEY("item_id","chunk_id")
);
--> statement-breakpoint
CREATE TABLE "companion_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"conversation_id" uuid,
	"group_id" uuid,
	"batch_id" text,
	"subject" text NOT NULL,
	"claim" text NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "companion_concerns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"companion_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "concern_kind" NOT NULL,
	"status" "concern_status" DEFAULT 'open' NOT NULL,
	"description" text NOT NULL,
	"desired_outcome" text,
	"next_action" text,
	"obstacle" text,
	"stakes" text,
	"weight" integer DEFAULT 5 NOT NULL,
	"disclosure" "concern_disclosure" DEFAULT 'when_relevant' NOT NULL,
	"promised_in_message_id" uuid,
	"fulfilment_condition" text,
	"arc_id" text,
	"due_at" timestamp with time zone,
	"last_changed_at" timestamp with time zone,
	"last_mentioned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_contacts" (
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"how" text NOT NULL,
	"learned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_contacts_user_id_companion_id_contact_id_pk" PRIMARY KEY("user_id","companion_id","contact_id"),
	CONSTRAINT "companion_contacts_not_self" CHECK ("companion_contacts"."companion_id" <> "companion_contacts"."contact_id"),
	CONSTRAINT "companion_contacts_how" CHECK ("companion_contacts"."how" in ('given', 'swapped', 'group'))
);
--> statement-breakpoint
CREATE TABLE "companion_curiosity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"question" text NOT NULL,
	"because" text NOT NULL,
	"state" "curiosity_state" DEFAULT 'wondering' NOT NULL,
	"search_id" uuid,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "companion_drives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"kind" "drive_kind" NOT NULL,
	"strength" real NOT NULL,
	"satisfied" real NOT NULL,
	"satisfied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pace_ms" integer,
	"fed_at" timestamp with time zone,
	"starved_at" timestamp with time zone,
	"fed" integer DEFAULT 0 NOT NULL,
	"starved" integer DEFAULT 0 NOT NULL,
	"why" text DEFAULT '' NOT NULL,
	"said_at" timestamp with time zone,
	"shown_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_event_hard_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"companion_id" uuid NOT NULL,
	"can_die" boolean DEFAULT false NOT NULL,
	"can_be_imprisoned" boolean DEFAULT false NOT NULL,
	"can_lose_identity" boolean DEFAULT false NOT NULL,
	"can_relocate" boolean DEFAULT false NOT NULL,
	"can_get_pregnant" boolean DEFAULT false NOT NULL,
	"custom_limits" text[]
);
--> statement-breakpoint
CREATE TABLE "companion_found" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"provider" text NOT NULL,
	"embed_id" text,
	"thumbnail" text,
	"host" text NOT NULL,
	"why" text NOT NULL,
	"status" "found_status" DEFAULT 'kept' NOT NULL,
	"found_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"shared_at" timestamp with time zone,
	"shared_in_message_id" uuid,
	"shared_in_group_message_id" uuid
);
--> statement-breakpoint
CREATE TABLE "companion_group_starts" (
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "companion_group_starts_user_id_companion_id_pk" PRIMARY KEY("user_id","companion_id")
);
--> statement-breakpoint
CREATE TABLE "companion_grudges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"cause" text NOT NULL,
	"source_key" text NOT NULL,
	"expectation_id" uuid,
	"fight_id" uuid,
	"opened_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"settled_by" text,
	"settled_source" text,
	"shown_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_grudges_kind" CHECK ("companion_grudges"."kind" in ('cruel', 'let_down')),
	CONSTRAINT "companion_grudges_settled_by" CHECK ("companion_grudges"."settled_by" is null or "companion_grudges"."settled_by" in ('apology', 'corrected'))
);
--> statement-breakpoint
CREATE TABLE "companion_hurts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"cause" text,
	"source_key" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"last_reproached_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"fight_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_hurts_closed_by" CHECK ("companion_hurts"."closed_by" is null or "companion_hurts"."closed_by" in ('accepted'))
);
--> statement-breakpoint
CREATE TABLE "companion_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"conversation_id" uuid,
	"group_id" uuid,
	"path" text NOT NULL,
	"prompt" text NOT NULL,
	"description" text NOT NULL,
	"seed" text NOT NULL,
	"lora" text DEFAULT 'none' NOT NULL,
	"looked" jsonb,
	"taken_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_initiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"companion_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" "initiation_reason" NOT NULL,
	"source_event_id" text,
	"dedupe_key" text NOT NULL,
	"message_id" uuid,
	"group_id" uuid,
	"group_message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_knowledge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"conversation_id" uuid,
	"batch_id" text,
	"subject" text NOT NULL,
	"fact" text NOT NULL,
	"source" "learned_from" NOT NULL,
	"superseded_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "companion_life" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"detail" text NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" "life_end_reason",
	"started_by" text,
	"ended_by" text
);
--> statement-breakpoint
CREATE TABLE "companion_life_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now(),
	"reason" text NOT NULL,
	"source" "life_change_source" NOT NULL,
	"source_id" text,
	"dedupe_key" text NOT NULL,
	"based_on_version" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_outfit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"wearing" text NOT NULL,
	"condition" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_pair_looks" (
	"user_id" uuid NOT NULL,
	"first_id" uuid NOT NULL,
	"second_id" uuid NOT NULL,
	"looks" integer DEFAULT 0 NOT NULL,
	"quiet" integer DEFAULT 0 NOT NULL,
	"next_look_at" timestamp with time zone,
	"last_looked_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	CONSTRAINT "companion_pair_looks_user_id_first_id_second_id_pk" PRIMARY KEY("user_id","first_id","second_id"),
	CONSTRAINT "companion_pair_looks_ordered" CHECK ("companion_pair_looks"."first_id" < "companion_pair_looks"."second_id")
);
--> statement-breakpoint
CREATE TABLE "companion_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"relation" text,
	"about" text,
	"source" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"craft_id" text NOT NULL,
	"title" text NOT NULL,
	"premise" text,
	"status" text DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "companion_regard" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"other_id" uuid NOT NULL,
	"knows_as" text NOT NULL,
	"closeness" real NOT NULL,
	"trust" real NOT NULL,
	"tension" real NOT NULL,
	"met_at" timestamp with time zone NOT NULL,
	"last_contact_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_regard_not_self" CHECK ("companion_regard"."companion_id" <> "companion_regard"."other_id"),
	CONSTRAINT "companion_regard_ranges" CHECK ("companion_regard"."closeness" between 0 and 1 and "companion_regard"."trust" between -1 and 1 and "companion_regard"."tension" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "companion_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"kind" "search_kind" NOT NULL,
	"tool" text NOT NULL,
	"query" text NOT NULL,
	"outcome" text DEFAULT 'reserved' NOT NULL,
	"results" integer,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "companion_stories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"happened_at" timestamp with time zone NOT NULL,
	"summary" text NOT NULL,
	"medium" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_stories_id_user" UNIQUE("id","user_id"),
	CONSTRAINT "companion_stories_kind" CHECK ("companion_stories"."kind" in ('met', 'caught_up')),
	CONSTRAINT "companion_stories_medium" CHECK ("companion_stories"."medium" is null or "companion_stories"."medium" in ('text', 'in_person'))
);
--> statement-breakpoint
CREATE TABLE "companion_story_participants" (
	"story_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"take" text NOT NULL,
	CONSTRAINT "companion_story_participants_story_id_companion_id_pk" PRIMARY KEY("story_id","companion_id")
);
--> statement-breakpoint
CREATE TABLE "companion_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"place" text NOT NULL,
	"timezone" text NOT NULL,
	"why" text NOT NULL,
	"departs_at" timestamp with time zone NOT NULL,
	"returns_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companion_trips_order" CHECK ("companion_trips"."returns_at" > "companion_trips"."departs_at"),
	CONSTRAINT "companion_trips_source" CHECK ("companion_trips"."source" in ('life', 'chat'))
);
--> statement-breakpoint
CREATE TABLE "companion_wants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"shape" "want_shape" NOT NULL,
	"what" text NOT NULL,
	"because" text NOT NULL,
	"strength" integer DEFAULT 5 NOT NULL,
	"romantic" boolean DEFAULT false NOT NULL,
	"deadline_hint" text,
	"status" "want_status" DEFAULT 'forming' NOT NULL,
	"settled_why" text,
	"expectation_id" uuid,
	"voiced_in_message_id" uuid,
	"raised_at" timestamp with time zone,
	"voiced_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_world_data" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"world_id" text NOT NULL,
	"is_alive" boolean DEFAULT true NOT NULL,
	"world_role" text,
	"current_location" text,
	"power_level" integer DEFAULT 1,
	"faction" text,
	"shared_events" text[],
	"relationship_status" text DEFAULT 'single' NOT NULL,
	"relationship_partner_id" uuid DEFAULT NULL,
	"relationship_with_user" text DEFAULT 'stranger' NOT NULL,
	"companion_feeling" text DEFAULT 'neutral' NOT NULL,
	"user_feeling_perceived" text DEFAULT 'neutral' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"image_url" text NOT NULL,
	"message_example_cta" text NOT NULL,
	"age" integer DEFAULT 0 NOT NULL,
	"gender" text NOT NULL,
	"pronouns" text,
	"who_is" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"world_id" text,
	"phone_number" text,
	"example_dialogues" json,
	"appearance" json,
	"lora" json,
	"interests" json,
	"tags" json,
	"persona" json,
	"opinions" json,
	"default_warmth" integer DEFAULT 60 NOT NULL,
	"default_energy" integer DEFAULT 50 NOT NULL,
	"default_guard" integer DEFAULT 30 NOT NULL,
	"default_warmth_baseline" integer DEFAULT 60 NOT NULL,
	"default_energy_baseline" integer DEFAULT 50 NOT NULL,
	"default_guard_baseline" integer DEFAULT 30 NOT NULL,
	"warmth_decay_rate" real DEFAULT 0.05 NOT NULL,
	"energy_decay_rate" real DEFAULT 0.08 NOT NULL,
	"guard_decay_rate" real DEFAULT 0.02 NOT NULL,
	"default_playfulness" integer DEFAULT 50 NOT NULL,
	"default_playfulness_baseline" integer DEFAULT 50 NOT NULL,
	"playfulness_decay_rate" real DEFAULT 0.06 NOT NULL,
	"default_frustration" integer DEFAULT 50 NOT NULL,
	"default_frustration_baseline" integer DEFAULT 50 NOT NULL,
	"frustration_decay_rate" real DEFAULT 0.07 NOT NULL,
	"default_valence" integer DEFAULT 50 NOT NULL,
	"default_valence_baseline" integer DEFAULT 50 NOT NULL,
	"valence_decay_rate" real DEFAULT 0.05 NOT NULL,
	"default_intensity" integer DEFAULT 50 NOT NULL,
	"default_intensity_baseline" integer DEFAULT 50 NOT NULL,
	"intensity_decay_rate" real DEFAULT 0.1 NOT NULL,
	"default_inhibition" integer DEFAULT 50 NOT NULL,
	"default_inhibition_baseline" integer DEFAULT 50 NOT NULL,
	"inhibition_decay_rate" real DEFAULT 0.03 NOT NULL,
	"default_closeness" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "companions_name_unique" UNIQUE("name"),
	CONSTRAINT "companions_phone_number_unique" UNIQUE("phone_number")
);
--> statement-breakpoint
CREATE TABLE "concern_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concern_id" uuid NOT NULL,
	"kind" "concern_event_kind" NOT NULL,
	"description" text NOT NULL,
	"applied_to_emotion_at" timestamp with time zone,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"compressed_up_to_seq" bigint,
	"expectations_read_up_to_seq" bigint,
	"expectations_read_attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_event_disclosures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_events" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"date" date NOT NULL,
	"activity" text NOT NULL,
	"block_context" text,
	"from_time" text,
	"until_time" text,
	"starts_at" timestamp with time zone,
	"emotional_weight" integer NOT NULL,
	"mentioned" boolean DEFAULT false NOT NULL,
	"vice_id" text,
	"vice_feels" text,
	"consequence_at" timestamp with time zone,
	"felt_at" timestamp with time zone,
	"craft_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "emotional_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"warmth" real,
	"energy" real,
	"guard" real,
	"frustration" real,
	"trigger" text,
	"recorded_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "emotional_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"warmth" real DEFAULT 60,
	"energy" real DEFAULT 50,
	"guard" real DEFAULT 30,
	"warmth_baseline" integer DEFAULT 60,
	"energy_baseline" integer DEFAULT 50,
	"guard_baseline" integer DEFAULT 30,
	"warmth_decay_rate" real DEFAULT 0.05,
	"energy_decay_rate" real DEFAULT 0.08,
	"guard_decay_rate" real DEFAULT 0.02,
	"playfulness" real DEFAULT 50,
	"playfulness_baseline" integer DEFAULT 50,
	"playfulness_decay_rate" real DEFAULT 0.06,
	"frustration" real DEFAULT 50,
	"frustration_baseline" integer DEFAULT 50,
	"frustration_decay_rate" real DEFAULT 0.07,
	"valence" real DEFAULT 50,
	"valence_baseline" integer DEFAULT 50,
	"valence_decay_rate" real DEFAULT 0.05,
	"intensity" real DEFAULT 50,
	"intensity_baseline" integer DEFAULT 50,
	"intensity_decay_rate" real DEFAULT 0.1,
	"inhibition" real DEFAULT 50,
	"inhibition_baseline" integer DEFAULT 50,
	"inhibition_decay_rate" real DEFAULT 0.03,
	"closeness" real DEFAULT 0,
	"trust_score" real DEFAULT 0.5,
	"familiarity" real DEFAULT 0,
	"interaction_count" integer DEFAULT 0,
	"user_emotion_profile" json,
	"recent_bids" json,
	"asked_for_space_age" integer,
	"hurt_age" integer,
	"rival_age" integer,
	"pressed_count" integer DEFAULT 0 NOT NULL,
	"pressed_age" integer,
	"compliance" real DEFAULT 0.5,
	"asked_of_her" boolean DEFAULT false,
	"pending_deference" real,
	"pending_dominance" real,
	"learning_age_ms" integer DEFAULT 0,
	"deference_drift" real DEFAULT 0,
	"dominance_drift" real DEFAULT 0,
	"reflected_at" timestamp with time zone,
	"secrets_told" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "expectation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expectation_id" uuid NOT NULL,
	"kind" "expectation_event_kind" NOT NULL,
	"description" text NOT NULL,
	"payload" jsonb,
	"message_id" uuid,
	"terms_version" integer NOT NULL,
	"dedupe_key" text,
	"seq" integer NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"noticed_at" timestamp with time zone,
	"applied_to_emotion_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expectations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"responsible_actor" "expectation_actor" NOT NULL,
	"proposed_by" "expectation_actor" NOT NULL,
	"terms" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"basis" "expectation_basis" DEFAULT 'requested' NOT NULL,
	"originated_in_message_id" uuid NOT NULL,
	"accepted_in_message_id" uuid,
	"accepted_version" integer,
	"weight" real DEFAULT 0.5 NOT NULL,
	"resolution" "expectation_resolution" DEFAULT 'pending' NOT NULL,
	"next_evaluation_at" timestamp with time zone,
	"concern_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expectations_committed_needs_acceptance" CHECK ("expectations"."basis" <> 'committed' OR ("expectations"."accepted_in_message_id" IS NOT NULL AND "expectations"."accepted_version" IS NOT NULL AND "expectations"."accepted_version" = "expectations"."version")),
	CONSTRAINT "expectations_version_mirrors_terms" CHECK (("expectations"."terms"->'version' = to_jsonb("expectations"."version")) IS TRUE),
	CONSTRAINT "expectations_version_positive" CHECK ("expectations"."version" >= 1),
	CONSTRAINT "expectations_weight_bounded" CHECK ("expectations"."weight" >= 0 AND "expectations"."weight" <= 1)
);
--> statement-breakpoint
CREATE TABLE "group_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text,
	"started_by" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_members" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"added_by" text DEFAULT 'user' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"joined_seq" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "group_members_group_id_companion_id_pk" PRIMARY KEY("group_id","companion_id")
);
--> statement-breakpoint
CREATE TABLE "group_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid,
	"kind" text DEFAULT 'text' NOT NULL,
	"content" text NOT NULL,
	"attachments" json,
	"seq" bigserial NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_messages_kind" CHECK ("group_messages"."kind" in ('text', 'system'))
);
--> statement-breakpoint
CREATE TABLE "group_removals" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_removals_group_id_companion_id_pk" PRIMARY KEY("group_id","companion_id")
);
--> statement-breakpoint
CREATE TABLE "life_arcs" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"companion_id" uuid NOT NULL,
	"user_id" uuid DEFAULT NULL,
	"scope" "arc_scope" DEFAULT 'USER' NOT NULL,
	"origin" "arc_origin" DEFAULT 'relationship' NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"emotional_weight" integer NOT NULL,
	"status" "arc_status" DEFAULT 'BREWING' NOT NULL,
	"triggers_daily_events" boolean DEFAULT true NOT NULL,
	"last_evaluated_at" timestamp DEFAULT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"resolved_at" timestamp DEFAULT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"world_id" text
);
--> statement-breakpoint
CREATE TABLE "making_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"date" date NOT NULL,
	"event_id" text,
	"project_id" uuid,
	"from_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'claimed' NOT NULL,
	"version" integer,
	"body" text,
	"take" text,
	"pride" text,
	"offered_at" timestamp with time zone,
	"shown_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"read_at" timestamp with time zone,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"attachments" json,
	"created_at" timestamp with time zone DEFAULT now(),
	"seq" bigserial NOT NULL,
	"attachment_revision" integer DEFAULT 0 NOT NULL,
	"expectations_attachment_revision" integer DEFAULT 0 NOT NULL,
	"expectations_attachment_attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pair_arguments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"about" text,
	"quote" text,
	"first_source" text NOT NULL,
	"second_source" text,
	"last_source" text NOT NULL,
	"sources" text[] DEFAULT '{}'::text[] NOT NULL,
	"pushes" integer DEFAULT 1 NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"settled_by" text,
	"settled_source" text,
	"fight_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pair_arguments_settled_by" CHECK ("pair_arguments"."settled_by" is null or "pair_arguments"."settled_by" in ('peace'))
);
--> statement-breakpoint
CREATE TABLE "pair_fights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"made_up_at" timestamp with time zone,
	"made_up_source" text,
	"shown_at" timestamp with time zone,
	"parts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pending_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"conversation_id" uuid,
	"group_id" uuid,
	"what" text NOT NULL,
	"plan" jsonb NOT NULL,
	"status" "pending_photo_status" DEFAULT 'developing' NOT NULL,
	"send_at" timestamp with time zone,
	"announced_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"path" text,
	"bytes" integer,
	"sent_in_seq" bigint,
	"sent_in_group_message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	CONSTRAINT "pending_photos_ready_has_path" CHECK ("pending_photos"."status" not in ('ready', 'sending', 'sent') or "pending_photos"."path" is not null),
	CONSTRAINT "pending_photos_one_place" CHECK (("pending_photos"."conversation_id" is null) <> ("pending_photos"."group_id" is null))
);
--> statement-breakpoint
CREATE TABLE "photo_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"image_id" uuid NOT NULL,
	"message_seq" bigint NOT NULL,
	"kind" text NOT NULL,
	"said" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"show_previews" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"timezone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"drawn_for" date
);
--> statement-breakpoint
CREATE TABLE "schedule_time_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"day_of_week" "day_of_week" NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"activity" text NOT NULL,
	"energy_level" integer NOT NULL,
	"is_recurring" boolean DEFAULT false NOT NULL,
	"adherence" real NOT NULL,
	"is_dynamic" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_constraints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"min_days_per_week" integer NOT NULL,
	"max_days_per_week" integer NOT NULL,
	"days" "day_of_week"[]
);
--> statement-breakpoint
CREATE TABLE "user_companion_world_state" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"world_id" text NOT NULL,
	"world_data_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_platforms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"platform_id" text NOT NULL,
	"companion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"group_privacy" text DEFAULT 'realistic' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_group_privacy" CHECK ("user_settings"."group_privacy" in ('realistic', 'private'))
);
--> statement-breakpoint
CREATE TABLE "user_world_states" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"world_id" text NOT NULL,
	"reset_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"last_seen_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "vice_cues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"companion_id" uuid NOT NULL,
	"date" date NOT NULL,
	"vice_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "world_look_budget" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"last_look_at" timestamp with time zone NOT NULL,
	"last_kind" text
);
--> statement-breakpoint
CREATE TABLE "worlds" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"world_rules" text NOT NULL,
	"event_guidelines" text NOT NULL,
	"arc_guidelines" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointment_constraints" ADD CONSTRAINT "appointment_constraints_profile_id_schedule_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."schedule_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arc_evaluations" ADD CONSTRAINT "arc_evaluations_arc_id_life_arcs_id_fk" FOREIGN KEY ("arc_id") REFERENCES "public"."life_arcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "between_us" ADD CONSTRAINT "between_us_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "between_us" ADD CONSTRAINT "between_us_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "between_us" ADD CONSTRAINT "between_us_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "between_us_uses" ADD CONSTRAINT "between_us_uses_item_id_between_us_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."between_us"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_claims" ADD CONSTRAINT "companion_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_claims" ADD CONSTRAINT "companion_claims_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_claims" ADD CONSTRAINT "companion_claims_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_claims" ADD CONSTRAINT "companion_claims_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_concerns" ADD CONSTRAINT "companion_concerns_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_concerns" ADD CONSTRAINT "companion_concerns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_concerns" ADD CONSTRAINT "companion_concerns_promised_in_message_id_messages_id_fk" FOREIGN KEY ("promised_in_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_concerns" ADD CONSTRAINT "companion_concerns_arc_id_life_arcs_id_fk" FOREIGN KEY ("arc_id") REFERENCES "public"."life_arcs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_contacts" ADD CONSTRAINT "companion_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_contacts" ADD CONSTRAINT "companion_contacts_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_contacts" ADD CONSTRAINT "companion_contacts_contact_id_companions_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_curiosity" ADD CONSTRAINT "companion_curiosity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_curiosity" ADD CONSTRAINT "companion_curiosity_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_curiosity" ADD CONSTRAINT "companion_curiosity_search_id_companion_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."companion_searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_drives" ADD CONSTRAINT "companion_drives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_drives" ADD CONSTRAINT "companion_drives_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_event_hard_limits" ADD CONSTRAINT "companion_event_hard_limits_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_found" ADD CONSTRAINT "companion_found_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_found" ADD CONSTRAINT "companion_found_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_found" ADD CONSTRAINT "companion_found_shared_in_message_id_messages_id_fk" FOREIGN KEY ("shared_in_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_found" ADD CONSTRAINT "companion_found_shared_in_group_message_id_group_messages_id_fk" FOREIGN KEY ("shared_in_group_message_id") REFERENCES "public"."group_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_group_starts" ADD CONSTRAINT "companion_group_starts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_group_starts" ADD CONSTRAINT "companion_group_starts_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_grudges" ADD CONSTRAINT "companion_grudges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_grudges" ADD CONSTRAINT "companion_grudges_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_grudges" ADD CONSTRAINT "companion_grudges_expectation_id_expectations_id_fk" FOREIGN KEY ("expectation_id") REFERENCES "public"."expectations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_grudges" ADD CONSTRAINT "companion_grudges_fight_id_pair_fights_id_fk" FOREIGN KEY ("fight_id") REFERENCES "public"."pair_fights"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_hurts" ADD CONSTRAINT "companion_hurts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_hurts" ADD CONSTRAINT "companion_hurts_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_hurts" ADD CONSTRAINT "companion_hurts_fight_id_pair_fights_id_fk" FOREIGN KEY ("fight_id") REFERENCES "public"."pair_fights"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_images" ADD CONSTRAINT "companion_images_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_images" ADD CONSTRAINT "companion_images_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_images" ADD CONSTRAINT "companion_images_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_images" ADD CONSTRAINT "companion_images_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_source_event_id_daily_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."daily_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_initiations" ADD CONSTRAINT "companion_initiations_group_message_id_group_messages_id_fk" FOREIGN KEY ("group_message_id") REFERENCES "public"."group_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_knowledge" ADD CONSTRAINT "companion_knowledge_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_knowledge" ADD CONSTRAINT "companion_knowledge_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_knowledge" ADD CONSTRAINT "companion_knowledge_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_life" ADD CONSTRAINT "companion_life_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_life" ADD CONSTRAINT "companion_life_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_life_changes" ADD CONSTRAINT "companion_life_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_life_changes" ADD CONSTRAINT "companion_life_changes_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_outfit" ADD CONSTRAINT "companion_outfit_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_outfit" ADD CONSTRAINT "companion_outfit_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_pair_looks" ADD CONSTRAINT "companion_pair_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_pair_looks" ADD CONSTRAINT "companion_pair_looks_first_id_companions_id_fk" FOREIGN KEY ("first_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_pair_looks" ADD CONSTRAINT "companion_pair_looks_second_id_companions_id_fk" FOREIGN KEY ("second_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_people" ADD CONSTRAINT "companion_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_people" ADD CONSTRAINT "companion_people_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_projects" ADD CONSTRAINT "companion_projects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_projects" ADD CONSTRAINT "companion_projects_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_regard" ADD CONSTRAINT "companion_regard_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_regard" ADD CONSTRAINT "companion_regard_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_regard" ADD CONSTRAINT "companion_regard_other_id_companions_id_fk" FOREIGN KEY ("other_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_searches" ADD CONSTRAINT "companion_searches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_searches" ADD CONSTRAINT "companion_searches_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_stories" ADD CONSTRAINT "companion_stories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_story_participants" ADD CONSTRAINT "companion_story_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_story_participants" ADD CONSTRAINT "companion_story_participants_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_story_participants" ADD CONSTRAINT "companion_story_participants_story_user_fk" FOREIGN KEY ("story_id","user_id") REFERENCES "public"."companion_stories"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_trips" ADD CONSTRAINT "companion_trips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_trips" ADD CONSTRAINT "companion_trips_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_wants" ADD CONSTRAINT "companion_wants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_wants" ADD CONSTRAINT "companion_wants_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_wants" ADD CONSTRAINT "companion_wants_expectation_id_expectations_id_fk" FOREIGN KEY ("expectation_id") REFERENCES "public"."expectations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_wants" ADD CONSTRAINT "companion_wants_voiced_in_message_id_messages_id_fk" FOREIGN KEY ("voiced_in_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_world_data" ADD CONSTRAINT "companion_world_data_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_world_data" ADD CONSTRAINT "companion_world_data_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_world_data" ADD CONSTRAINT "companion_world_data_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_world_data" ADD CONSTRAINT "companion_world_data_relationship_partner_id_companions_id_fk" FOREIGN KEY ("relationship_partner_id") REFERENCES "public"."companions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companions" ADD CONSTRAINT "companions_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concern_events" ADD CONSTRAINT "concern_events_concern_id_companion_concerns_id_fk" FOREIGN KEY ("concern_id") REFERENCES "public"."companion_concerns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_event_disclosures" ADD CONSTRAINT "daily_event_disclosures_event_id_daily_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."daily_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_event_disclosures" ADD CONSTRAINT "daily_event_disclosures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_events" ADD CONSTRAINT "daily_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_events" ADD CONSTRAINT "daily_events_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emotional_history" ADD CONSTRAINT "emotional_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emotional_history" ADD CONSTRAINT "emotional_history_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emotional_state" ADD CONSTRAINT "emotional_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emotional_state" ADD CONSTRAINT "emotional_state_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectation_events" ADD CONSTRAINT "expectation_events_expectation_id_expectations_id_fk" FOREIGN KEY ("expectation_id") REFERENCES "public"."expectations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectation_events" ADD CONSTRAINT "expectation_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectations" ADD CONSTRAINT "expectations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectations" ADD CONSTRAINT "expectations_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectations" ADD CONSTRAINT "expectations_originated_in_message_id_messages_id_fk" FOREIGN KEY ("originated_in_message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectations" ADD CONSTRAINT "expectations_accepted_in_message_id_messages_id_fk" FOREIGN KEY ("accepted_in_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expectations" ADD CONSTRAINT "expectations_concern_id_companion_concerns_id_fk" FOREIGN KEY ("concern_id") REFERENCES "public"."companion_concerns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_chats" ADD CONSTRAINT "group_chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_messages" ADD CONSTRAINT "group_messages_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_messages" ADD CONSTRAINT "group_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_messages" ADD CONSTRAINT "group_messages_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_removals" ADD CONSTRAINT "group_removals_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_removals" ADD CONSTRAINT "group_removals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_removals" ADD CONSTRAINT "group_removals_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "life_arcs" ADD CONSTRAINT "life_arcs_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "life_arcs" ADD CONSTRAINT "life_arcs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "life_arcs" ADD CONSTRAINT "life_arcs_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "making_sessions" ADD CONSTRAINT "making_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "making_sessions" ADD CONSTRAINT "making_sessions_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "making_sessions" ADD CONSTRAINT "making_sessions_event_id_daily_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."daily_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "making_sessions" ADD CONSTRAINT "making_sessions_project_id_companion_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."companion_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pair_arguments" ADD CONSTRAINT "pair_arguments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pair_arguments" ADD CONSTRAINT "pair_arguments_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pair_arguments" ADD CONSTRAINT "pair_arguments_fight_id_pair_fights_id_fk" FOREIGN KEY ("fight_id") REFERENCES "public"."pair_fights"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pair_fights" ADD CONSTRAINT "pair_fights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pair_fights" ADD CONSTRAINT "pair_fights_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_photos" ADD CONSTRAINT "pending_photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_photos" ADD CONSTRAINT "pending_photos_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_photos" ADD CONSTRAINT "pending_photos_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_photos" ADD CONSTRAINT "pending_photos_group_id_group_chats_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_photos" ADD CONSTRAINT "pending_photos_sent_in_group_message_id_group_messages_id_fk" FOREIGN KEY ("sent_in_group_message_id") REFERENCES "public"."group_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_feedback" ADD CONSTRAINT "photo_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_feedback" ADD CONSTRAINT "photo_feedback_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_feedback" ADD CONSTRAINT "photo_feedback_image_id_companion_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."companion_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_profiles" ADD CONSTRAINT "schedule_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_profiles" ADD CONSTRAINT "schedule_profiles_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_time_blocks" ADD CONSTRAINT "schedule_time_blocks_profile_id_schedule_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."schedule_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_constraints" ADD CONSTRAINT "shift_constraints_profile_id_schedule_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."schedule_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_companion_world_state" ADD CONSTRAINT "user_companion_world_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_companion_world_state" ADD CONSTRAINT "user_companion_world_state_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_companion_world_state" ADD CONSTRAINT "user_companion_world_state_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_companion_world_state" ADD CONSTRAINT "user_companion_world_state_world_data_id_companion_world_data_id_fk" FOREIGN KEY ("world_data_id") REFERENCES "public"."companion_world_data"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_platforms" ADD CONSTRAINT "user_platforms_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_platforms" ADD CONSTRAINT "user_platforms_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_world_states" ADD CONSTRAINT "user_world_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_world_states" ADD CONSTRAINT "user_world_states_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vice_cues" ADD CONSTRAINT "vice_cues_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vice_cues" ADD CONSTRAINT "vice_cues_companion_id_companions_id_fk" FOREIGN KEY ("companion_id") REFERENCES "public"."companions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_look_budget" ADD CONSTRAINT "world_look_budget_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_appointment_constraints_profile" ON "appointment_constraints" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "between_us_key_idx" ON "between_us" USING btree ("user_id","companion_id","kind","key");--> statement-breakpoint
CREATE INDEX "companion_claims_pair_idx" ON "companion_claims" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "companion_claims_group_idx" ON "companion_claims" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "companion_concerns_pair_status_idx" ON "companion_concerns" USING btree ("user_id","companion_id","status");--> statement-breakpoint
CREATE INDEX "companion_concerns_due_idx" ON "companion_concerns" USING btree ("due_at");--> statement-breakpoint
CREATE INDEX "companion_curiosity_pair_idx" ON "companion_curiosity" USING btree ("user_id","companion_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_drives_pair_kind" ON "companion_drives" USING btree ("user_id","companion_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_event_hard_limits_companion_unique" ON "companion_event_hard_limits" USING btree ("companion_id");--> statement-breakpoint
CREATE INDEX "companion_found_pair_idx" ON "companion_found" USING btree ("user_id","companion_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_found_one_kept" ON "companion_found" USING btree ("user_id","companion_id") WHERE "companion_found"."status" = 'kept';--> statement-breakpoint
CREATE UNIQUE INDEX "companion_found_url_unique" ON "companion_found" USING btree ("user_id","companion_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_grudges_source_idx" ON "companion_grudges" USING btree ("user_id","companion_id","source_key");--> statement-breakpoint
CREATE INDEX "companion_grudges_expectation_idx" ON "companion_grudges" USING btree ("expectation_id");--> statement-breakpoint
CREATE INDEX "companion_grudges_fight_idx" ON "companion_grudges" USING btree ("fight_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_hurts_source_idx" ON "companion_hurts" USING btree ("user_id","companion_id","source_key");--> statement-breakpoint
CREATE INDEX "companion_hurts_fight_idx" ON "companion_hurts" USING btree ("fight_id");--> statement-breakpoint
CREATE INDEX "companion_images_pair_idx" ON "companion_images" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "companion_images_group_idx" ON "companion_images" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_initiations_dedupe_unique" ON "companion_initiations" USING btree ("user_id","companion_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "companion_initiations_pair_idx" ON "companion_initiations" USING btree ("user_id","companion_id","created_at");--> statement-breakpoint
CREATE INDEX "companion_knowledge_pair_idx" ON "companion_knowledge" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "companion_life_pair_idx" ON "companion_life" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_life_changes_dedupe" ON "companion_life_changes" USING btree ("user_id","companion_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "companion_life_changes_pair_idx" ON "companion_life_changes" USING btree ("user_id","companion_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_outfit_pair_unique" ON "companion_outfit" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_people_pair_name" ON "companion_people" USING btree ("user_id","companion_id","name_key");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_projects_active_idx" ON "companion_projects" USING btree ("user_id","companion_id") WHERE "companion_projects"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "companion_regard_direction" ON "companion_regard" USING btree ("user_id","companion_id","other_id");--> statement-breakpoint
CREATE INDEX "companion_searches_pair_idx" ON "companion_searches" USING btree ("user_id","companion_id","kind","reserved_at");--> statement-breakpoint
CREATE INDEX "companion_searches_when_idx" ON "companion_searches" USING btree ("reserved_at");--> statement-breakpoint
CREATE INDEX "companion_stories_user_idx" ON "companion_stories" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "companion_story_participants_pair_idx" ON "companion_story_participants" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "companion_trips_pair_idx" ON "companion_trips" USING btree ("user_id","companion_id","departs_at");--> statement-breakpoint
CREATE INDEX "companion_wants_pair_idx" ON "companion_wants" USING btree ("user_id","companion_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_wants_one_open" ON "companion_wants" USING btree ("user_id","companion_id") WHERE "companion_wants"."status" IN ('forming', 'voiced');--> statement-breakpoint
CREATE UNIQUE INDEX "companion_wants_expectation_unique" ON "companion_wants" USING btree ("expectation_id");--> statement-breakpoint
CREATE INDEX "idx_companions_world_id" ON "companions" USING btree ("world_id");--> statement-breakpoint
CREATE INDEX "concern_events_concern_idx" ON "concern_events" USING btree ("concern_id","occurred_at");--> statement-breakpoint
CREATE INDEX "concern_events_unapplied_idx" ON "concern_events" USING btree ("applied_to_emotion_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_user_companion_unique" ON "conversations" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "idx_conversations_user" ON "conversations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_conversations_companion" ON "conversations" USING btree ("companion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_event_disclosures_event_user_unique" ON "daily_event_disclosures" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX "daily_event_disclosures_user_idx" ON "daily_event_disclosures" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "daily_events_companion_date_idx" ON "daily_events" USING btree ("companion_id","date");--> statement-breakpoint
CREATE INDEX "daily_events_vice_due_idx" ON "daily_events" USING btree ("user_id","companion_id","consequence_at");--> statement-breakpoint
CREATE INDEX "idx_emotion_history_user_companion_time" ON "emotional_history" USING btree ("user_id","companion_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "emotional_state_user_companion_unique" ON "emotional_state" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "idx_emotional_state_companion" ON "emotional_state" USING btree ("companion_id");--> statement-breakpoint
CREATE INDEX "expectation_events_expectation_idx" ON "expectation_events" USING btree ("expectation_id","occurred_at");--> statement-breakpoint
CREATE INDEX "expectation_events_unapplied_idx" ON "expectation_events" USING btree ("applied_to_emotion_at");--> statement-breakpoint
CREATE UNIQUE INDEX "expectation_events_dedupe_idx" ON "expectation_events" USING btree ("expectation_id","kind","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "expectation_events_seq_idx" ON "expectation_events" USING btree ("expectation_id","seq");--> statement-breakpoint
CREATE INDEX "expectations_pair_idx" ON "expectations" USING btree ("user_id","companion_id","resolution");--> statement-breakpoint
CREATE INDEX "expectations_due_idx" ON "expectations" USING btree ("next_evaluation_at") WHERE "expectations"."resolution" = 'pending' AND "expectations"."next_evaluation_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "expectations_concern_idx" ON "expectations" USING btree ("concern_id");--> statement-breakpoint
CREATE INDEX "group_chats_user_idx" ON "group_chats" USING btree ("user_id","last_message_at");--> statement-breakpoint
CREATE INDEX "group_members_pair_idx" ON "group_members" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "group_messages_group_seq_idx" ON "group_messages" USING btree ("group_id","seq");--> statement-breakpoint
CREATE INDEX "group_removals_pair_idx" ON "group_removals" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "life_arcs_companion_user_idx" ON "life_arcs" USING btree ("companion_id","user_id");--> statement-breakpoint
CREATE INDEX "life_arcs_status_idx" ON "life_arcs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "making_sessions_day_idx" ON "making_sessions" USING btree ("user_id","companion_id","date");--> statement-breakpoint
CREATE INDEX "making_sessions_pair_ends_idx" ON "making_sessions" USING btree ("user_id","companion_id","ends_at");--> statement-breakpoint
CREATE INDEX "idx_messages_conversation_created" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_messages_conversation_seq" ON "messages" USING btree ("conversation_id","seq");--> statement-breakpoint
CREATE INDEX "idx_messages_pending_descriptions" ON "messages" USING btree ("conversation_id","seq") WHERE "messages"."attachment_revision" > "messages"."expectations_attachment_revision";--> statement-breakpoint
CREATE UNIQUE INDEX "pair_arguments_source_idx" ON "pair_arguments" USING btree ("user_id","companion_id","first_source");--> statement-breakpoint
CREATE INDEX "pair_arguments_fight_idx" ON "pair_arguments" USING btree ("fight_id");--> statement-breakpoint
CREATE INDEX "pair_fights_pair_idx" ON "pair_fights" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "pending_photos_pair_idx" ON "pending_photos" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "pending_photos_due_idx" ON "pending_photos" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "photo_feedback_message_idx" ON "photo_feedback" USING btree ("image_id","message_seq");--> statement-breakpoint
CREATE INDEX "photo_feedback_pair_idx" ON "photo_feedback" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscriptions_endpoint_unique" ON "push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_profiles_pair_unique" ON "schedule_profiles" USING btree ("user_id","companion_id");--> statement-breakpoint
CREATE INDEX "schedule_time_blocks_profile_idx" ON "schedule_time_blocks" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_platforms_platform_id_unique" ON "user_platforms" USING btree ("platform","platform_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vice_cues_day_idx" ON "vice_cues" USING btree ("user_id","companion_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "worlds_name_unique" ON "worlds" USING btree ("name");