import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Clock } from "./budget.ts";
import { config } from "./config.ts";
import type { Company } from "./data.ts";
import { verdictSchema } from "./verdicts.ts";

/** Git-ignored. */
export const STATE_FOLDER = fileURLToPath(new URL("../state/", import.meta.url));

const savedVerdict = verdictSchema.extend({ fingerprint: z.string() });
export type SavedVerdict = z.infer<typeof savedVerdict>;

const spending = z.object({ day: z.string(), runId: z.string(), requestId: z.string().nullable(), usd: z.number().nonnegative() });

/**
 * One company's saved spending and verdicts, in its own folder. Both files only grow, one line at a
 * time, so a crash loses nothing that was saved, and two runs at once both see what the other spent.
 */
export class CompanyStore {
  readonly #folder: string;
  readonly #clock: Clock;

  constructor(company: Company, clock: Clock, stateFolder: string = STATE_FOLDER) {
    this.#folder = join(stateFolder, company);
    this.#clock = clock;
    mkdirSync(join(this.#folder, "runs"), { recursive: true });
  }

  #today(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: config.timeZone }).format(this.#clock.date());
  }

  recordSpending(runId: string, requestId: string | null, usd: number): void {
    append(join(this.#folder, "spending.jsonl"), spending.parse({ day: this.#today(), runId, requestId, usd }));
  }

  spentToday(): number {
    const today = this.#today();
    return readLines(join(this.#folder, "spending.jsonl"), spending)
      .filter((s) => s.day === today)
      .reduce((sum, s) => sum + s.usd, 0);
  }

  #runFile(runId: string): string {
    if (!/^[\w-]+$/.test(runId)) throw new Error(`"${runId}" isn't a run id.`); // never a path to another company
    return join(this.#folder, "runs", `${runId}.jsonl`);
  }

  saveVerdicts(runId: string, verdicts: SavedVerdict[]): void {
    append(this.#runFile(runId), verdicts);
  }

  loadVerdicts(runId: string): SavedVerdict[] {
    const file = this.#runFile(runId);
    if (!existsSync(file)) throw new Error(`This company has no saved run ${runId}.`);
    return readLines(file, z.array(savedVerdict)).flat();
  }
}

function append(file: string, value: unknown): void {
  appendFileSync(file, `${JSON.stringify(value)}\n`);
}

/** Throws on a line it can't read: guessing what was spent could break the daily cap. */
function readLines<T>(file: string, schema: z.ZodType<T>): T[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  return lines.map((line, i) => {
    try {
      return schema.parse(JSON.parse(line));
    } catch {
      throw new Error(`Line ${i + 1} of ${file} can't be read. Check it before the next run.`);
    }
  });
}
