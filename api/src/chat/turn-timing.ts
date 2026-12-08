export class TurnTimer {
  private readonly started: number;
  private last: number;
  private readonly stages: [string, number][] = [];
  private toolMs = 0;
  private toolCalls = 0;
  private firstShownMs: number | null = null;
  private readonly details = new Map<string, string>();

  constructor(private readonly clock: () => number = Date.now) {
    this.started = clock();
    this.last = this.started;
  }

  mark(stage: string): void {
    const now = this.clock();
    this.stages.push([stage, now - this.last]);
    this.last = now;
  }

  detail(stage: string, parts: Record<string, number | string>): void {
    const text = Object.entries(parts)
      .filter(([, v]) => typeof v === 'string' || v >= 1)
      .map(([k, v]) => (typeof v === 'string' ? `${k} ${v}` : `${k} ${fmt(v)}`))
      .join(' · ');
    if (text) this.details.set(stage, text);
  }

  tool(ms: number): void {
    this.toolMs += ms;
    this.toolCalls += 1;
  }

  shown(): void {
    this.firstShownMs ??= this.clock() - this.started;
  }

  breakdown(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [stage, ms] of this.stages) out[stage] = (out[stage] ?? 0) + ms;
    if (out.model !== undefined)
      out.model = Math.max(0, out.model - this.toolMs);
    if (this.toolCalls) out.tools = this.toolMs;
    return out;
  }

  summary(): string {
    const parts = Object.entries(this.breakdown()).map(([stage, ms]) => {
      if (stage === 'tools') return `tools ${fmt(ms)} (${this.toolCalls})`;
      const detail = this.details.get(stage);
      return detail ? `${stage} ${fmt(ms)} (${detail})` : `${stage} ${fmt(ms)}`;
    });
    if (this.firstShownMs !== null) {
      parts.push(`first shown ${fmt(this.firstShownMs)}`);
    }
    parts.push(`total ${fmt(this.clock() - this.started)}`);
    return parts.join(' · ');
  }
}

function fmt(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export function slowest(
  timing: Record<string, number> | undefined,
  count = 3,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(timing ?? {})
      .sort(([, a], [, b]) => b - a)
      .slice(0, count),
  );
}
