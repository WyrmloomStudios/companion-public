# The API, as DigitalOcean App Platform (or any Docker host) runs it.
#
# Two stages. The first installs everything and compiles `src` to `dist`
# with the Nest CLI. The second carries the compiled output, the runtime
# dependencies, and the files the server reads from disk at startup: the
# reference library, the ComfyUI workflow and model lists, and the
# migrations with their runner. `tsx` is kept so the pre-deploy job can run
# `db/migrate.ts` from the same image; everything else development-only is
# left behind.
#
# Debian slim rather than Alpine: `bcrypt` and `onnxruntime-node` ship
# prebuilt binaries for glibc and would otherwise have to compile.

FROM node:24-bookworm-slim AS build
WORKDIR /app
# onnxruntime-node's install step downloads CUDA binaries on linux/x64 by
# default: hundreds of megabytes nothing here uses. The CPU runtime is in
# the package already.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
# `postinstall` runs `git config ... || true`; there is no git here and
# that is fine, the hook path is a development convenience.
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
ENV ONNXRUNTIME_NODE_INSTALL=skip
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install -g tsx@4 && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY db ./db
# The seed imports personas and appearance from `src/`, and `tsx` runs it
# from source, so the sources ride along for the console: a few megabytes
# of TypeScript, and `db/seed.ts` runs in the container.
COPY src ./src
COPY drizzle ./drizzle
COPY workflows ./workflows
COPY reference-library.jsonc ./reference-library.jsonc
# Uploads fall back to this folder only when R2 is not configured, and a
# container's disk does not survive a deploy: configure R2.
RUN mkdir -p dev/uploads
EXPOSE 3000
# The build compiles `db/` and `scripts/` alongside `src/` (the schema is
# imported from `db/`), so the common root is the project and the entry
# lands at dist/src/main.js, not dist/main.js.
CMD ["node", "dist/src/main"]
