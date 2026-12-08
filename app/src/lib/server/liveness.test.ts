import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_FOR_MS, liveness } from "./liveness.ts";

function fixture(answer: () => Promise<{ status: number; ok: boolean }>) {
  let clock = 1_000_000;
  const calls: string[] = [];
  const stillLive = liveness(
    async (url, init) => {
      calls.push(`${url} ${init?.headers?.authorization ?? ""}`);
      return answer();
    },
    () => clock,
  );
  return {
    stillLive,
    calls,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

test("asks the API once a minute while the account is there", async () => {
  const f = fixture(async () => ({ status: 204, ok: true }));
  assert.equal(await f.stillLive("u1", "tok", "http://api"), true);
  assert.equal(await f.stillLive("u1", "tok", "http://api"), true);
  assert.deepEqual(f.calls, ["http://api/account Bearer tok"]);
  f.tick(LIVE_FOR_MS);
  assert.equal(await f.stillLive("u1", "tok", "http://api"), true);
  assert.equal(f.calls.length, 2);
});

test("drops the session on a 401, every time it is asked", async () => {
  const f = fixture(async () => ({ status: 401, ok: false }));
  assert.equal(await f.stillLive("u1", "tok", "http://api"), false);
  assert.equal(await f.stillLive("u1", "tok", "http://api"), false);
  assert.equal(f.calls.length, 2);
});

test("keeps the session when the API is away or answers oddly, without caching that", async () => {
  const away = fixture(async () => {
    throw new Error("ECONNREFUSED");
  });
  assert.equal(await away.stillLive("u1", "tok", "http://api"), true);
  assert.equal(await away.stillLive("u1", "tok", "http://api"), true);
  assert.equal(away.calls.length, 2);

  const odd = fixture(async () => ({ status: 503, ok: false }));
  assert.equal(await odd.stillLive("u1", "tok", "http://api"), true);
  assert.equal(await odd.stillLive("u1", "tok", "http://api"), true);
  assert.equal(odd.calls.length, 2);
});
