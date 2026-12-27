import { parseArgs } from "node:util";
import { createClient } from "./client.ts";
import { config } from "./config.ts";

// A fixed list, so a company name can never become a path to other files.
const COMPANIES = ["karachi-foods", "lahore-traders"];

try {
  const { values } = parseArgs({ options: { company: { type: "string" } } });
  if (!values.company || !COMPANIES.includes(values.company)) {
    throw new Error(`Usage: npm run triage -- --company <${COMPANIES.join(" | ")}>`);
  }

  const client = createClient();
  console.log(`Company: ${values.company}`);
  console.log(`Model:   ${config.model}`);
  console.log(`API:     ${client.baseURL}`);
  console.log("Key:     loaded from the repo root .env");

  // The loop is instruction 5 of this step. Fail until then, so this never looks like a real triage.
  throw new Error("The setup works, but the agent loop isn't built yet.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
