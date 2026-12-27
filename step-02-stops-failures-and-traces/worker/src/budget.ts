/** Every run ends with exactly one of these. */
export type StopReason = "finished" | "turn_limit" | "cost_cap" | "time_limit" | "model_declined" | "failed";

/** Ends a batch from anywhere inside it, with a reason of our own. */
export class Stop extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

/** Time and chance, passed in so that tests never really wait. */
export interface Clock {
  /** Milliseconds that only go forward, so changing the computer's clock can't stretch a limit. */
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
  date(): Date;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
  date: () => new Date(),
};

export interface Limits {
  turns: number;
  usd: number;
  ms: number;
}

/** One batch's turns, dollars and time. The time starts when it is created. */
export class RunBudget {
  /** Replies received. A failed attempt isn't a turn, but it does use up time. */
  turns = 0;
  usd = 0;
  readonly #limits: Limits;
  readonly #clock: Clock;
  readonly #started: number;

  constructor(limits: Limits, clock: Clock) {
    this.#limits = limits;
    this.#clock = clock;
    this.#started = clock.now();
  }

  elapsedMs(): number {
    return this.#clock.now() - this.#started;
  }

  remainingMs(): number {
    return Math.max(0, this.#limits.ms - this.elapsedMs());
  }

  /** Call before every model call, retries included. A call already under way still finishes and is paid for. */
  check(): void {
    const { turns, usd, ms } = this.#limits;
    if (this.turns >= turns) throw new Stop("turn_limit", `the batch limit of ${turns} turns was reached`);
    if (this.usd >= usd) throw new Stop("cost_cap", `the batch cap of $${usd.toFixed(2)} was reached`);
    if (this.remainingMs() === 0) throw new Stop("time_limit", `the batch limit of ${ms / 1000} s was reached`);
  }

  record(usd: number): void {
    this.turns++;
    this.usd += usd;
  }
}
