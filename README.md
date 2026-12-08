# Companion

A chat app whose characters behave like people rather than like very good
repliers. Each companion has a mood that moves and decays, a memory, a job
and a week, things they want from you, grudges they hold and get over,
bad days, and a reason for most of what they say. They text first, go
quiet when they are busy, remember what you agreed to, and send pictures
that look like the same person every time.

This repository is published as a portfolio piece. It is **source-available,
not open source**: see [Licence](#licence).

## What is in here

| Path | What it is |
| --- | --- |
| `api/` | The backend. NestJS, PostgreSQL through Drizzle, socket.io, about fifty feature modules. |
| `app/` | The client. SvelteKit, installable as a PWA, with push notifications. |
| `api/sim/` | Simulation and measurement scripts: replay conversations against the engine and the models, and read what happened. |
| `api/workflows/`, `comfyui/` | The image-generation graphs (ComfyUI) and a few sample outputs. |
| `DEPLOY.md`, `.do/app.yaml` | Deployment to DigitalOcean App Platform. |

## How a turn works

1. **Read the message.** A sentiment classifier (GoEmotions labels) and an
   LLM appraiser read what was said: who it was aimed at, how it lands, what
   was asked or promised.
2. **Move the state.** A deterministic emotion engine (`api/src/emotion`)
   applies that reading to the companion's state for this person: warmth,
   energy, guard, playfulness, frustration, valence, intensity and
   inhibition, plus trust, familiarity and closeness. Every axis has a
   baseline it decays back to, and the engine is pure and unit-tested, so
   the same inputs always give the same mood.
3. **Assemble the prompt.** The prompt is built from blocks, each with one
   job: who they are, how they feel right now and why, what they remember,
   what day they are having, what they want, what is unresolved between
   you.
4. **Reply, with tools.** The model answers over a socket stream and can
   look something up, send a link, take a photograph, or step away for a
   minute.
5. **Persist.** Mood, memory, agreements and wants are written inside one
   transaction, so a crash never leaves half a turn behind.

## The layers on top

- **Memory** (`memory`, `knowledge`): conversations are summarised into a
  vector store and retrieved by relevance, with a cursor in Postgres so a
  restart never loses a batch.
- **A life of their own** (`schedule`, `life`, `director`, `body`): a weekly
  schedule, days with events, longer story arcs, sleep debt, colds and
  hangovers. A companion at work answers like somebody at work.
- **Wanting things** (`drives`, `wants`, `initiation`): standing drives and
  specific wants that build up, get voiced, and lead to them texting first.
- **Keeping score** (`expectations`, `grudges`, `fights`, `between`):
  promises and plans are extracted and followed up; being let down becomes
  a grudge with a cause; arguments rupture and repair.
- **Pictures** (`images`): selfies generated through ComfyUI on a serverless
  GPU, with a trained adapter per character for a consistent face, outfit
  continuity across a day, and an optional vision check that audits what was sent.
- **Other people** (`groups`, `meetings`, `people`): group chats with
  several companions, companions who meet each other, and a cast of people
  in each companion's life that stays consistent.
- **Other places** (`channels`, `push`): the same conversation over
  Telegram or Discord, and web push for messages they start.

## Engineering notes

- **Tested.** The API has a large unit suite and an integration suite that
  runs against a real, disposable Postgres database. The harness derives
  the test database's name itself and refuses to run against anything that
  does not end in `_test`.
- **Measured, not guessed.** The `sim:*` scripts exist because prompt and
  engine changes are easy to argue about and hard to see.
- **Written down.** Comments explain why a thing is the way it is, including
  what was tried first and did not work.

## Running it

The app depends on several hosted services (an OpenAI-compatible LLM
endpoint, Chroma Cloud, Upstash Redis, Cloudflare R2, RunPod, Exa and a
Hugging Face inference endpoint), so it does not start from a bare clone.
`DEPLOY.md` walks through a full deployment, and `.do/app.yaml` names every
setting.

The parts that need nothing but Node and Postgres:

```bash
cd api
npm ci
# in .env: DATABASE_URL, and any value for CHROMA_DB_KEY and CHROMA_DB_TENANT
npm test                    # unit tests
npm run test:integration    # against a local Postgres; uses <database>_test
```

```bash
cd app
npm ci
npm run check
npm test
```

## Licence

Copyright (c) 2026 Wyrmloom Studios. All rights reserved.

The code, the written characters and the images are published for viewing
and evaluation only. You may read them; you may not use, copy, modify,
redistribute or train models on them without written permission. The full
terms are in [`LICENSE`](LICENSE).
