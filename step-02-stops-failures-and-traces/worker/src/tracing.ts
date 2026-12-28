import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT_CONTEXT, SpanStatusCode, trace, type Context, type Span, type SpanOptions, type Tracer } from "@opentelemetry/api";
import { JsonTraceSerializer } from "@opentelemetry/otlp-transformer";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import type { Company } from "./data.ts";

/** Git-ignored. */
export const TRACES_FOLDER = fileURLToPath(new URL("../traces/", import.meta.url));

/** Where a new span goes: which trace, and under which span. */
export interface Scope {
  tracer: Tracer;
  parent: Context;
}

/** Records nothing. For code that runs outside a traced run, such as a small test. */
export const noTrace: Scope = { tracer: trace.getTracer("none"), parent: ROOT_CONTEXT };

/** One run's trace, saved as one OTLP JSON file, the format trace viewers read. */
export class RunTrace {
  readonly scope: Scope;
  readonly #exporter = new InMemorySpanExporter();
  readonly #provider: TracerProvider;

  constructor() {
    this.#provider = new TracerProvider({
      resource: resourceFromAttributes({ "service.name": "stockroom-ap-worker" }),
      spanProcessors: [new SimpleSpanProcessor({ exporter: this.#exporter })],
    });
    this.scope = { tracer: this.#provider.getTracer("stockroom-ap-worker"), parent: ROOT_CONTEXT };
  }

  /** Returns the file's path. A restarted run gets a new file, because its trace has a new id. */
  async save(company: Company, runId: string, tracesFolder: string = TRACES_FOLDER): Promise<string> {
    if (!/^[\w-]+$/.test(runId)) throw new Error("That isn't a run id."); // never a path to another company
    await this.#provider.forceFlush();
    const spans = this.#exporter.getFinishedSpans();
    const json = JsonTraceSerializer.serializeRequest(spans);
    if (!json) throw new Error("The trace couldn't be turned into JSON.");
    const folder = join(tracesFolder, company);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${runId}-${spans[0]?.spanContext().traceId.slice(0, 8)}.json`);
    writeFileSync(file, json);
    return file;
  }
}

/** Runs some work inside a new span. The span always ends, and a thrown error marks it as failed. */
export async function inSpan<T>(
  { tracer, parent }: Scope,
  name: string,
  options: SpanOptions,
  work: (span: Span, inside: Scope) => Promise<T>,
): Promise<T> {
  const span = tracer.startSpan(name, options, parent);
  try {
    return await work(span, { tracer, parent: trace.setSpan(parent, span) });
  } catch (error) {
    markFailed(span, errorType(error), error);
    throw error;
  } finally {
    span.end();
  }
}

/** A short name for the kind of error: the HTTP status when there is one. */
function errorType(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "connection_error";
  return error instanceof Anthropic.APIError && error.status !== undefined ? String(error.status) : "error";
}

export function markFailed(span: Span, type: string, error: unknown, length?: number): void {
  span.setAttribute("error.type", type);
  span.setStatus({ code: SpanStatusCode.ERROR, message: brief(error instanceof Error ? error.message : String(error), length) });
}

/** Cuts a text short for a span, so no whole document fits, and takes out anything shaped like a key. */
export function brief(text: string, length = 160): string {
  const safe = text.replace(/\bsk-[\w-]+/g, "[key removed]").replace(/\s+/g, " ");
  return safe.length > length ? `${safe.slice(0, length - 1)}…` : safe;
}

/** A tool call's input as "name=value", each value cut short. Lists and objects are only named. */
export function summarizeInput(input: unknown): string {
  if (typeof input !== "object" || input === null) return typeof input;
  const fields = Object.entries(input).map(([key, value]) =>
    typeof value === "object" && value !== null ? `${brief(key, 30)}=[…]` : `${brief(key, 30)}=${brief(String(value), 40)}`,
  );
  return brief(fields.join(", ")) || "none";
}
