# App

The client: SvelteKit (Svelte 5), installable as a PWA, talking to the API
over HTTP and socket.io. The overview is in the [root README](../README.md).

```bash
npm ci
# in .env: where the API is, and the shared AUTH_SECRET
npm run dev
```

```bash
npm run check   # svelte-check
npm test        # node's test runner over src/**/*.test.ts
npm run build
```

`src/routes` holds the pages (landing, sign-in, home, a chat with one
companion, group chats, settings); `src/lib` the socket client, group
logic, styles and types; `src/service-worker.ts` handles push and offline.
