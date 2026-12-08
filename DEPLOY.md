# Deploying to DigitalOcean App Platform

One app with three components and a database: the API (`api/`), the client
(`app/`), a pre-deploy job that runs the migrations, and a managed Postgres.
The spec is `.do/app.yaml`. Everything else the API talks to is already a
hosted service you have accounts for: Chroma Cloud, Upstash Redis,
Cloudflare R2, RunPod, Exa, Z.ai and Hugging Face.

The browser reaches the API on the app's own origin under `/api`, which the
platform routes to the API component and strips. Same origin, so no
cross-site cookies and no second host for the sockets; the client puts the
`/api` prefix in socket.io's `path`, where the handshake uses it.

## Before the first deploy

1. **Push `master`.** The spec deploys from `your-org/your-repo` on push;
   put your own repository's path there first.
2. **Have the R2 bucket's public base.** Uploads and generated pictures live
   in the bucket; the `ASSET_CDN_BASE` is its public URL. Without R2,
   uploads are refused in production rather than written to a disk that
   vanishes on deploy.
3. **Keep your VAPID keys.** Take the three `VAPID_*` values from
   `api/.env`; they are set once on the platform and never regenerated.
   New keys would break every existing push subscription.

## Create the app

With `doctl` (recommended, since the spec is the record):

```bash
doctl apps create --spec .do/app.yaml
```

Or in the console: Create App, pick the GitHub repo, then replace the
generated spec with `.do/app.yaml` under *Edit App Spec*.

The first build will fail to start until the variables below are set; that
is expected. Set them, then *Deploy*.

## Set the variables in the console

Secrets are deliberately not in the spec. Add them to each component as
encrypted environment variables (*Settings → component → Environment
Variables*, tick *Encrypt*).

**`api` secrets**

| Key | Where it comes from |
|---|---|
| `AUTH_SECRET` | Long random string; the **same value** on `app` |
| `SIGNUP_INVITE_CODE` | Yours to pick; give it to whoever you invite. Unset, nobody can sign up |
| `LLM_API_KEY` | Z.ai |
| `HF_API_KEY` | Hugging Face |
| `CHROMA_DB_KEY` | Chroma Cloud |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash |
| `EXA_API_KEY` | Exa |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Cloudflare R2 |

**`api` values the spec leaves empty** (not secret, but yours): `LLM_MODEL`,
`APPRAISAL_MODEL`, `VISION_MODEL`, `R2_ENDPOINT`, `R2_BUCKET`,
`ASSET_CDN_BASE`, `CHROMA_DB_TENANT`, `UPSTASH_REDIS_REST_URL`. Copy them
from `api/.env`. R2 needs all four of its values and the public base
together, or the store stays off and uploads are refused.

**All-or-nothing groups, not in the spec at all.** Add each group whole or
not at all; a group with one value missing stops the API from starting.

- Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secrets) and
  `VAPID_SUBJECT` (your `mailto:` address), from your existing `api/.env`.
- Pictures: `RUNPOD_API_KEY` (secret) and `RUNPOD_ENDPOINT_ID`.

**`app` secret**: `AUTH_SECRET`, identical to the API's. The session cookie
is signed in the app and verified in the API with it.

Everything else in the spec is a platform binding (`${companion-db.DATABASE_URL}`,
`${companion-db.CA_CERT}`, `${APP_URL}`) or fixed. The CA certificate binding is
what lets the API and the migrate job verify the managed database's
certificate, which is signed by DigitalOcean's own CA; `db/connection.ts`
takes `sslmode` off the URL and verifies against that CA instead. `TZ` is
the zone the crons fire in; the spec says `Etc/UTC`, so change it to yours.

## The dev database and its limits

A dev database's user cannot create schemas, and Drizzle's own migrator
begins by creating one. The migrate job therefore runs our own
`db/migrate.ts` with `MIGRATIONS_SCHEMA=public`, which keeps Drizzle's
bookkeeping table beside the tables and never creates a schema. Two
things follow:

- App Platform grants that user its rights on the `public` schema during
  a deployment that completes. If a deploy fails before that has ever
  happened, the next migrate job can fail with "permission denied for
  schema public". DigitalOcean's fix is to delete the dev database, deploy
  once successfully, create a new dev database and deploy again.
- A managed database cluster has none of this: its user owns the
  database, Drizzle's own migrator would work, and the seed needs no
  flag. If the dev database keeps fighting, switch to the smallest
  cluster; nothing in the repo changes but the database name in the spec.

## Seed the companions

The seed makes the companions, and a development account only when
`DEV_USER_PASSWORD` is set -- `DEV_USER_EMAIL` names it, `dev@example.com`
by default. Set both in a developer's `api/.env` and never on the
platform, so the production seed makes no account anyone could sign in
to. Re-running the seed with a new password rotates the account's.

The managed database starts empty. The migrations run on deploy; the
companions do not, so the seed is run once by hand.

The simplest way needs nothing on your machine: open the `companion-api`
component, use its *Console* tab (a shell inside the running container,
where the image already holds the seed and `tsx`, and `DATABASE_URL` is
already set), and run:

```bash
DATABASE_URL="$DATABASE_URL&uselibpqcompat=true" tsx db/seed.ts
```

From your own machine instead, with the connection string from the
database's *Connection Details*. In PowerShell, which does not take the
`VAR=value command` form:

```powershell
cd api
$env:DATABASE_URL = '<the connection string>&uselibpqcompat=true'
npm run db:seed
Remove-Item Env:DATABASE_URL
```

In bash: `cd api && DATABASE_URL='<the connection string>&uselibpqcompat=true' npm run db:seed`.

The `&uselibpqcompat=true` matters either way: the seed opens its own
connection without the CA, and that flag makes `sslmode=require` mean what
it means in libpq, encrypted and unverified, instead of failing against
the cluster's private certificate. From your machine, your IP must also be
allowed under the database's *Trusted Sources*, or the connection is
refused.

## Start over

To drop everything in the database and seed it again from scratch -- every
account, conversation, memory and setting gone, the companions as the seed
makes them -- use the `companion-api` component's *Console* tab:

```bash
MIGRATIONS_SCHEMA=public tsx db/reset.ts
```

It names the database and its host and wants the database's name typed
back (`--yes` skips that). It drops every table, view, sequence, function
and type in `public`, and the migrations' bookkeeping, but never the schema
itself, which a dev database's user could not create again: do not use
`db:wipe` here, which drops it. Then the migrations and the seed, with
`uselibpqcompat` added for the seed. Restart or redeploy `companion-api`
afterwards, so it lets go of sessions for accounts that no longer exist.

Only Postgres: the memory store, R2 and Redis keep what they hold, under
ids nothing reads again. Locally, `npm run db:reset` does the same.

## Check it

- `https://<your-app>.ondigitalocean.app/api/health` answers `{"ok":true}`.
- Sign up, open a companion, send a message, send a photo. The photo's URL
  should be under your `ASSET_CDN_BASE`.
- *Runtime Logs* on the `api` component show the turn timings the app
  logs; a `Could not start ...` warning on every turn means a hosted
  service's variable is wrong.

## Vision

Photos are described by a separate vision model, set with three `api`
variables: `VISION_BASE_URL`, `VISION_API_KEY` (encrypted) and
`VISION_MODEL`. With all three empty the chat provider is asked instead.

The one running now is `GLM-4.6V-Flash` on a RunPod serverless vLLM
endpoint. `VISION_BASE_URL` is the endpoint's OpenAI route,
`https://api.runpod.ai/v2/<endpoint id>/openai/v1`, and `VISION_MODEL`
must be exactly the id the endpoint serves. For the quick deploy that is
the lowercase `zai-org/glm-4.6v-flash`, not the Hugging Face spelling; a
wrong name is a 404 saying the model does not exist. Ask the endpoint when
in doubt, with the RunPod key as a bearer token:

    GET https://api.runpod.ai/v2/<endpoint id>/openai/v1/models

The worker will answer to a name of your choosing instead if you set
`OPENAI_SERVED_MODEL_NAME_OVERRIDE` in its environment variables.

Served this way the model returns its reasoning inline, between `<think>`
tags, and sometimes wraps the answer in `<|begin_of_box|>` markers. The
API strips both. On time, measured once on 2026-10-11: a warm call answers
in three or four seconds, and a call that has to wake an idle worker took
about a minute, which is why the API allows a background look ninety
seconds. Raising *Idle Timeout* on the endpoint (Manage → Edit Endpoint)
keeps a worker warm between the photos of one conversation at the price
of the idle minutes; an active worker removes the wait entirely at the
price of the whole month.

The same model can look at each photograph a companion sends, set with
the `api` variable `PHOTO_CHECK`. Unset or `off`, nothing is asked. Set
to `shadow`, every photograph is checked after it has been sent: what was
seen (a face cut by the frame, a low camera, what she is wearing) is
logged as `Photo check (shadow) ...` and kept on the photograph's row
(`companion_images.looked`). Only a photograph whose outfit is not the one
described is called a problem; her framing is hers
and is only recorded. Nothing is delayed, retaken or held back in
shadow mode. Each check is a vision call of about 6 to 17 seconds on a
warm worker, and keeps the worker awake for its idle timeout, so it costs
endpoint time on every photograph.

What users say about a photograph is recorded whatever `PHOTO_CHECK` is
set to: a message in the half hour after one, among the first three
after it, is read by one small `appraisal` call, and a remark about the
picture ("lol I can't see your face", "omg you look so good") lands in
`photo_feedback` with its kind. `npm run sim:photo-feedback` in the `api`
console reads them back against what the check saw.

## Telegram

On Telegram each companion is her own bot, the way she is on Discord: her
own chat in their list, her name, her picture, her bio. One bot per
companion, from `@BotFather`: `/newbot`, named as the companion, with a
username of your choosing (it is the handle her bio shows), then
`/setuserpic` for her portrait, which only BotFather can set. Her name and
the description on her card are written to the bot's profile by the API
at startup.

Add the tokens to the `companion-api` component as one encrypted variable,
`TELEGRAM_BOT_TOKENS`, as `Name=token` pairs separated by commas or
newlines (`Brielle=123:abc,Dani=456:def`), and redeploy. The API polls
every bot itself, so no webhook and no public route are involved, and the
same tokens work on your laptop. `TELEGRAM_BOT_TOKEN`, the old shared bot,
is no longer read.

In the app, *Settings → Connections → Telegram → Connect* shows a link to
each companion's bot carrying a one-time code; opening any one connects
the Telegram account, and every companion's bot knows it after that. Her
handle is in her bio on the chat page. Telegram lets a bot write only to
somebody who has opened it, so she can text first once they have started
her chat. `/unlink` disconnects. Photos sent there reach her the same way
photos from the app do, through R2.

## Discord

On Discord each companion is her own bot, with her name and her picture,
and the conversation is a direct message with her. One application per
companion, in the [Developer Portal](https://discord.com/developers/applications):
*New Application*, named as the companion; under *Bot*, set her avatar,
*Reset Token* and copy it. No privileged intent is needed: a bot reads
its own DMs without one. Put the tokens in `DISCORD_BOT_TOKENS` on the
`companion-api` component as an encrypted variable, one `Name=token` pair
per companion separated by commas, with the name spelled as the
companion's.

Users can DM a bot only from a server they share with it, so the settings
page's *Connect* under Discord shows an *Invite to a server* link per
companion: add them to a private server of yours once. Then open a DM
with any of them and send the code from the settings page. From then on,
every companion's DM is hers, and she can message you there first.

## Things to know

- **One API instance.** Crons and the per-pair locks live in the process.
  Scale vertically, not horizontally.
- **Memory.** The API runs the memory embedder in-process (onnxruntime;
  it fetches a 25 MB model from Hugging Face on first use after every cold
  start, so the component needs egress to huggingface.co) and holds
  uploads in memory; the spec gives it two gigabytes. If the component
  restarts with no error, it was out of memory: go up a size. Sentiment is
  an API call to Hugging Face, not in-process.
- **The variable names**, with what each is for, are in the spec,
  `.do/app.yaml`.
- **Sign-up takes an invite code.** Set `SIGNUP_INVITE_CODE` on `api` and
  give it to the people you invite. Unset, sign-up is closed in production
  (and open in development); existing accounts log in either way.
- **Login and sign-up are rate-limited**, counted in Upstash: 10 failed
  logins an account and 30 an address per 15 minutes, 5 sign-ups an
  address an hour, and 50 wrong invite codes an hour from anybody, after
  which sign-up pauses. The app tells the API the browser's address,
  signed with `AUTH_SECRET`, from `ADDRESS_HEADER=do-connecting-ip` (in
  the spec). If Upstash is down the limits let everything through.
- **Redeploys.** Every push to `master` builds and deploys both components;
  the migrate job runs first and a failed migration stops the deploy.
- **Local test of the images:**

  ```bash
  docker build -t companion-api ./api
  ```

  ```bash
  docker build -t companion-app ./app
  ```

  The API image also runs the migrations: `docker run --rm -e DATABASE_URL=... companion-api tsx db/migrate.ts`.
