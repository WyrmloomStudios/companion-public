import 'dotenv/config';

import { readFileSync } from 'fs';
import { resolve } from 'path';

import { simGraphPaths } from './workflow-paths';

interface ObjectInfo {
  python_module?: unknown;
}

async function main() {
  const base = process.env.COMFY_BASE_URL?.trim().replace(/\/$/, '');
  if (!base) {
    console.log('COMFY_BASE_URL has to be set.');
    process.exitCode = 1;
    return;
  }

  const paths = simGraphPaths();
  const classes = [
    ...new Set(
      paths.flatMap((path) =>
        Object.values(
          JSON.parse(
            readFileSync(resolve(__dirname, '..', path), 'utf8'),
          ) as Record<string, { class_type?: unknown }>,
        )
          .map((node) => node.class_type)
          .filter((c): c is string => typeof c === 'string'),
      ),
    ),
  ].sort();

  const res = await fetch(`${base}/object_info`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    console.log(`${base}/object_info answered ${res.status} ${res.statusText}`);
    process.exitCode = 1;
    return;
  }
  const info = (await res.json()) as Record<string, ObjectInfo>;

  const packs = new Map<string, string[]>();
  const missing: string[] = [];
  let builtIn = 0;

  for (const name of classes) {
    const entry = info[name];
    if (!entry) {
      missing.push(name);
      continue;
    }
    const module =
      typeof entry.python_module === 'string' ? entry.python_module : '';
    const custom = /^custom_nodes\.([^.]+)/.exec(module);
    if (!custom) {
      builtIn += 1;
      continue;
    }
    const pack = custom[1];
    packs.set(pack, [...(packs.get(pack) ?? []), name]);
  }

  console.log(
    `${classes.length} classes in ${paths.join(', ')}, ${builtIn} built in.\n`,
  );
  for (const [pack, names] of [...packs].sort()) {
    console.log(`${pack}\n  ${names.join(', ')}`);
  }
  if (missing.length) {
    console.log(
      `\nNot on this pod at all, so the graph cannot run here either:\n  ${missing.join(', ')}`,
    );
  }
  console.log(
    '\nEach directory above is a custom_nodes folder on the pod; its git remote is the repository to put in workflows/worker/Dockerfile:',
  );
  console.log('  git -C <ComfyUI>/custom_nodes/<directory> remote -v');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
