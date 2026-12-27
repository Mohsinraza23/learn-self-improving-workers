import { z } from "zod";

export const verdictSchema = z.object({
  document: z.string(),
  mark: z.enum(["match", "mismatch", "needs a person"]),
  reasons: z.array(z.string()),
});
export type Verdict = z.infer<typeof verdictSchema>;

/**
 * Reads the model's answer for the documents it was given. A document is left out when its
 * entry is missing, given twice or unclear, so the caller reports it as not checked.
 */
export function parseVerdicts(text: string, documents: string[], repeats: Map<string, string>): Verdict[] {
  const byLength = documents.toSorted((a, b) => b.length - a.length); // so "A-1: x" is never read as "A-1"
  const entries = new Map<string, Verdict | null>();
  let current: Verdict | null = null;

  for (const line of text.split(/\r?\n/)) {
    const document = byLength.find((d) => line.startsWith(`${d}:`));
    if (document === undefined) {
      const reason = /^\s+- (.+)$/.exec(line)?.[1];
      if (reason) current?.reasons.push(reason.trim());
      continue;
    }
    const answer = /^\s*(match|mismatch|needs a person)\s*(?::\s*(.*))?$/.exec(line.slice(document.length + 1));
    const mark = verdictSchema.shape.mark.safeParse(answer?.[1]);
    current = mark.success ? { document, mark: mark.data, reasons: answer?.[2] ? [answer[2].trim()] : [] } : null;
    entries.set(document, entries.has(document) ? null : current);
  }

  return [...entries.values()].flatMap((verdict) => {
    if (!verdict) return [];
    // Code found the repeats, so the model can't overrule them.
    const first = repeats.get(verdict.document);
    if (first !== undefined) {
      const said = verdict.reasons.some((r) => r.includes(`repeats ${first}`));
      return [{ ...verdict, mark: "needs a person" as const, reasons: said ? verdict.reasons : [`repeats ${first}`, ...verdict.reasons] }];
    }
    // A match has no reasons, and the other two always have one. Anything else is unclear.
    return (verdict.mark === "match") === (verdict.reasons.length === 0) ? [verdict] : [];
  });
}
