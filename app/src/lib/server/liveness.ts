export const LIVE_FOR_MS = 60_000;

type Fetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ status: number; ok: boolean }>;

export function liveness(fetcher: Fetch, now: () => number = () => Date.now()) {
  const checked = new Map<string, number>();

  return async function stillLive(
    userId: string,
    token: string,
    base: string,
  ): Promise<boolean> {
    const at = checked.get(userId);
    if (at !== undefined && now() - at < LIVE_FOR_MS) return true;

    let status: number;
    let ok: boolean;
    try {
      const res = await fetcher(`${base}/account`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(3_000),
      });
      status = res.status;
      ok = res.ok;
    } catch {
      return true;
    }

    if (status === 401) {
      checked.delete(userId);
      return false;
    }
    if (ok) checked.set(userId, now());
    return true;
  };
}
