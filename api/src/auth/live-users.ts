export const LIVE_FOR_MS = 60_000;

export class LiveUsers {
  private readonly checked = new Map<string, number>();

  constructor(
    private readonly exists: (userId: string) => Promise<boolean>,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async isLive(userId: string): Promise<boolean> {
    const at = this.checked.get(userId);
    if (at !== undefined && this.now() - at < LIVE_FOR_MS) return true;

    let found: boolean;
    try {
      found = await this.exists(userId);
    } catch {
      return true;
    }

    if (found) {
      this.checked.set(userId, this.now());
      return true;
    }
    this.checked.delete(userId);
    return false;
  }

  forget(userId: string): void {
    this.checked.delete(userId);
  }
}
