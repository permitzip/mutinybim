import { randomUUID } from "node:crypto";
import type { PostgresCommitStore } from "./pg-store";

export type LeaseLossReason = "renewal_refused" | "renewal_deadline_passed";

export interface LeaseStats {
  renewals: number;
  renewErrors: number;
  /** Longest time from sending one successful renewal to hearing back about the next (ms); close to the TTL means the model nearly moved. */
  maxRenewGapMs: number;
}

/**
 * Keeps one model's lease alive. Renews every `renewMs`; the database answers
 * by its own clock. The moment a renewal is refused, or no renewal has
 * succeeded for long enough that the lease may already have run out, the
 * model is given up through `onLost` (stop commits, tell clients, release).
 *
 * The database fence is what actually stops a stale write; this keeper only
 * stops this process from trying, and hands the model on quickly.
 */
export class LeaseKeeper {
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the last request that got us the lease was sent. Its answer can arrive long after the database started the clock. */
  private lastOk: number;
  private renewing = false;
  private stopped = false;
  private onStop: () => void = () => undefined;
  readonly stats: LeaseStats = { renewals: 0, renewErrors: 0, maxRenewGapMs: 0 };

  constructor(
    private readonly modelId: string,
    private readonly store: Pick<PostgresCommitStore, "renewLease">,
    private readonly ttlMs: number,
    private readonly renewMs: number,
    /** On `clock`, when the request that took the lease was sent. */
    takenAt: number,
    private readonly onLost: (reason: LeaseLossReason) => void,
    private readonly clock: () => number = () => performance.now(),
    /**
     * Drills only: false stops renewing and stops the local deadline, so the lease
     * lapses while this process still believes it owns the model and only the
     * database's write fence stands in the way.
     */
    private readonly processChecks: () => boolean = () => true,
  ) {
    this.lastOk = takenAt;
  }

  /**
   * Renews `renewMs` after the lease was asked for, then every `renewMs`. If taking it was so slow
   * that a renewal is due now, resolves once that is answered or the model is given up: only the
   * database knows if the lease still stands.
   */
  async start(): Promise<void> {
    const due = this.renewMs - (this.clock() - this.lastOk);
    const repeat = (): void => {
      this.timer = setInterval(() => void this.tick(), this.renewMs);
    };
    if (due <= 0) {
      repeat();
      await Promise.race([this.renew(), new Promise<void>((resolve) => (this.onStop = resolve))]);
      return;
    }
    this.timer = setTimeout(() => {
      repeat();
      void this.tick();
    }, due);
  }

  /**
   * True while a renewal succeeded recently enough that the lease cannot have
   * expired yet on the database clock (one renewal interval of margin).
   */
  fresh(): boolean {
    if (!this.processChecks()) return !this.stopped;
    return !this.stopped && this.clock() - this.lastOk < this.ttlMs - this.renewMs;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.onStop();
  }

  /** False once the model is given up, which this does if the lease may have run out. */
  holds(): boolean {
    if (!this.fresh()) this.lose("renewal_deadline_passed");
    return !this.stopped;
  }

  async tick(): Promise<void> {
    // Checked before renewing: after a pause the first thing this process knows is how long it was gone.
    if (this.holds()) await this.renew();
  }

  private async renew(): Promise<void> {
    if (this.renewing || !this.processChecks()) return;
    this.renewing = true;
    const sentAt = this.clock();
    try {
      const ok = await this.store.renewLease();
      if (this.stopped) return;
      if (!ok) {
        this.lose("renewal_refused");
        return;
      }
      this.stats.renewals += 1;
      this.stats.maxRenewGapMs = Math.max(this.stats.maxRenewGapMs, Math.round(this.clock() - this.lastOk));
      this.lastOk = sentAt;
    } catch (err) {
      this.stats.renewErrors += 1;
      console.error("[bim-authority] lease renewal failed; will retry until the deadline", { modelId: this.modelId, err });
    } finally {
      this.renewing = false;
    }
    this.holds();
  }

  private lose(reason: LeaseLossReason): void {
    if (this.stopped) return;
    this.stop();
    this.onLost(reason);
  }
}

/** What an open has taken so far. */
export interface Opening {
  /** Unique within a process too, so a delayed release cannot cancel a later open. */
  readonly leaseId: string;
  store?: Pick<PostgresCommitStore, "releaseLease">;
  keeper?: Pick<LeaseKeeper, "stop">;
  /** Answers everyone waiting for the model now. */
  lost: (err: Error) => void;
}

/**
 * Opens a model, one open at a time. If its lease is lost first, everyone waiting is told at once, and so is
 * anyone who asks before that open has really ended, so retries can't pile up loads. A failed open hands its
 * lease back, waiting at most `releaseWaitMs` for the answer. Each opening has its own lease owner.
 * Until release or expiry the database will refuse another attempt, even on this machine.
 */
export function openOnce<T>(creating: Map<string, Promise<T>>, modelId: string, releaseWaitMs: number, open: (opening: Opening) => Promise<T>, undo: () => void): Promise<T> {
  const current = creating.get(modelId);
  if (current) return current;
  const opening: Opening = { leaseId: randomUUID(), lost: () => undefined };
  const lost = new Promise<never>((_resolve, reject) => (opening.lost = reject));
  const ended = open(opening)
    .catch(async (err: unknown) => {
      opening.keeper?.stop();
      const released = opening.store?.releaseLease().catch((releaseErr: unknown) => console.error("[bim-authority] release after failed load failed", { modelId, releaseErr }));
      let limit: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([released, new Promise((resolve) => (limit = setTimeout(resolve, releaseWaitMs)))]);
      clearTimeout(limit);
      undo();
      throw err;
    })
    .finally(() => creating.delete(modelId));
  const answer = Promise.race([ended, lost]);
  creating.set(modelId, answer);
  return answer;
}
