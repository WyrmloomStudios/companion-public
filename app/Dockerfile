# The SvelteKit client, as a Node service.
#
# Built with `@sveltejs/adapter-node` into `build/`, which is a plain Node
# server reading PORT and the runtime environment. Every setting the app
# needs is read at runtime (`$env/dynamic/*`), so one image serves any
# environment: nothing is baked in at build time.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/build ./build
EXPOSE 3000
CMD ["node", "build"]
