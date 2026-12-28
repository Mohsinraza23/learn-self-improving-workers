import { config } from "./config.ts";
import type { Company } from "./data.ts";
import { PRICES } from "./prices.ts";
import type { RunReport } from "./triage.ts";

/** One page about one run, written from the run's own numbers and never by hand. */
export function runRecord(company: Company, report: RunReport, about: { command: string; started: string; printed: string }): string {
  const { usage } = report;
  const tools = [...report.toolCalls].map(([name, count]) => `${name} x${count}`).join(", ");
  const rows = {
    Trigger: `a person, on the command line: \`${about.command}\``,
    Company: company,
    Started: about.started,
    Model: config.model,
    "Tools called": tools || "none",
    "Stop reason": `${report.reason} (${report.detail})`,
    Documents: `${report.verdicts.size} checked, ${report.unchecked.size} not checked`,
    "Model calls": `${report.turns}`,
    Time: `${(report.ms / 1000).toFixed(1)} s`,
    "Prompt tokens": `${usage.prompt}, of which ${usage.cacheRead} read from the cache and ${usage.cacheWrite} written to it`,
    "Output tokens": `${usage.output}`,
    Cost: `$${report.usd.toFixed(5)}, from the token counts and the prices checked on ${PRICES.checkedOn}`,
    "Cost without caching": `$${report.uncachedUsd.toFixed(5)}, worked out for the same tokens`,
    "Attempts with no answer": `${report.costUnknown}`,
    "Request ids": report.requestIds.map((id) => `\`${id}\``).join(" ") || "none",
    "Run id": `\`${report.runId}\``,
  };
  const table = Object.entries(rows).map(([name, value]) => `| ${name} | ${value.replaceAll("|", "\\|")} |`);
  return [
    `# Run: ${company}`,
    "",
    "One real run on the Claude Messages API.",
    "",
    "| | |",
    "|---|---|",
    ...table,
    "",
    "## What it printed",
    "",
    "```text",
    about.printed,
    "```",
    "",
  ].join("\n");
}
