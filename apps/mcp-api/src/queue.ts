// A fair queue for heavy jobs (exports): at most `limit` run at once on the server, and at most one per user,
// so one user queueing ten exports can't starve everyone else. Waiting jobs start in arrival order, skipping
// users who already have one running.
export class FairQueue {
  private active = new Map<string, number>();
  private running = 0;
  private waiting: { owner: string; start: () => void }[] = [];
  private limit: number;
  private perOwner: number;
  constructor(limit: number, perOwner = 1) { this.limit = limit; this.perOwner = perOwner; }

  /** Resolves with a release function once `owner` may start. Call release when the job ends, however it ends. */
  slot(owner: string): Promise<() => void> {
    return new Promise((resolve) => {
      this.waiting.push({ owner, start: () => resolve(this.releaser(owner)) });
      this.pump();
    });
  }
  get stats() { return { running: this.running, waiting: this.waiting.length }; }

  private releaser(owner: string) {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.running--;
      const n = (this.active.get(owner) ?? 1) - 1;
      if (n) this.active.set(owner, n); else this.active.delete(owner);
      this.pump();
    };
  }
  private served = new Map<string, number>();
  private turn = 0;
  /** Round robin: of the jobs whose owner has room, start the one whose owner was served longest ago (then arrival order). */
  private pump() {
    while (this.running < this.limit) {
      let pick = -1;
      for (let i = 0; i < this.waiting.length; i++) {
        const o = this.waiting[i].owner;
        if ((this.active.get(o) ?? 0) >= this.perOwner) continue;
        if (pick < 0 || (this.served.get(o) ?? -1) < (this.served.get(this.waiting[pick].owner) ?? -1)) pick = i;
      }
      if (pick < 0) return;
      const [w] = this.waiting.splice(pick, 1);
      this.running++;
      this.active.set(w.owner, (this.active.get(w.owner) ?? 0) + 1);
      this.served.set(w.owner, this.turn++);
      w.start();
    }
  }
}

export const exportQueue = new FairQueue(Math.max(1, Number(process.env.EDIGATOR_EXPORT_CONCURRENCY) || 2));
