import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createClient } from "../src/client.ts";
import { config } from "../src/config.ts";
import { readApiKey } from "../src/env.ts";

const folder = mkdtempSync(join(tmpdir(), "lsiw-step-02-"));

function envFile(name: string, content: string): string {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
}

// Stand in for the values Claude Code puts in the shell.
before(() => {
  process.env["ANTHROPIC_API_KEY"] = "key-from-shell";
  process.env["ANTHROPIC_BASE_URL"] = "https://shell.invalid";
});
after(() => rmSync(folder, { recursive: true }));

test("a request uses the .env key and the pinned address, not the shell's", async () => {
  const key = readApiKey(envFile("good.env", "ANTHROPIC_API_KEY=key-from-file\n"));

  const sent: { url: string; auth: string | null }[] = [];
  const client = createClient(key).withOptions({
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return Response.json({ id: config.model, type: "model" });
    },
  });
  await client.models.retrieve(config.model);

  assert.deepEqual(sent, [
    { url: `https://api.anthropic.com/v1/models/${config.model}`, auth: "Bearer key-from-file" },
  ]);
});

test("a missing file, missing key or placeholder is an error, never the shell's key", () => {
  assert.throws(() => readApiKey(join(folder, "none.env")), /Can't read/);
  assert.throws(() => readApiKey(envFile("empty.env", "OTHER=1\n")), /no real value/);
  assert.throws(
    () => readApiKey(envFile("copied.env", "ANTHROPIC_API_KEY=your-bootcamp-workspace-key-here\n")),
    /no real value/,
  );
});
