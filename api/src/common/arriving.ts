export class Arriving {
  private pending = new Map<string, Promise<void>>();

  begin(socketId: string): () => void {
    let done!: () => void;
    const setUp = new Promise<void>((resolve) => (done = resolve));
    this.pending.set(socketId, setUp);
    return () => {
      done();
      if (this.pending.get(socketId) === setUp) this.pending.delete(socketId);
    };
  }

  settled(socketId: string): Promise<void> {
    return this.pending.get(socketId) ?? Promise.resolve();
  }
}
