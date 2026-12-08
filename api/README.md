# API

The backend: NestJS, PostgreSQL through Drizzle, socket.io for the chat
stream. The overview of what it does is in the [root README](../README.md).

## Layout

| Path | What it is |
| --- | --- |
| `src/` | One directory per feature module. `emotion/` is the engine; `chat/` is the turn; `prompt/` assembles what the model reads. |
| `db/` | The schema (`schema.ts`), the seed (companions, worlds, schedules) and the maintenance scripts. |
| `drizzle/` | The generated baseline migration. |
| `sim/` | Simulation and measurement scripts (`npm run sim`, `npm run sim:*`). See `sim/README.md`. |
| `test/integration/` | Tests that need a real Postgres. |
| `workflows/` | The image-generation graphs and the worker image for the GPU endpoint. |

## Setup

```bash
npm ci
```

Settings come from the environment, or from a `.env` file here; `../DEPLOY.md`
and `../.do/app.yaml` name them. `DATABASE_URL` is required for
anything that touches the database, and `CHROMA_DB_KEY` / `CHROMA_DB_TENANT`
must be set for the app module to load.

```bash
npm run db:migrate   # apply the schema
npm run db:seed      # companions, worlds, schedules, a dev account
npm run start:dev
```

## Checks

```bash
npm run lint:check
npm test                    # unit tests, no services needed
npm run test:integration    # needs Postgres; runs against <database>_test only
```

The integration harness derives the test database's name from
`DATABASE_URL` and refuses any database whose name does not end in `_test`,
because the suites truncate tables.

`npm install` points `core.hooksPath` at `../.githooks`, whose pre-commit
hook lints staged TypeScript.
