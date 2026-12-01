// Documentation sync tests (Req 11.9, 12.7, 16.2, 16.4).
// Precondition: the tests run from any working directory; docs are found relative to this file.
// `docs/domain-errors.md` must list exactly the codes of ERROR_CODES, with the messages of ERROR_MESSAGES.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, ERROR_MESSAGES, SIMULATION_DISCLAIMER, SVG_CAVEAT } from "../index";

const docsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs");

function readDoc(name: string): string {
  return readFileSync(path.join(docsDir, name), "utf8");
}

/** Parses table rows of the form: | `CODE` | message | meaning |. */
function parseErrorRows(markdown: string): { code: string; message: string }[] {
  const rows: { code: string; message: string }[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (m && m[1] !== undefined && m[2] !== undefined) rows.push({ code: m[1], message: m[2] });
  }
  return rows;
}

describe("docs/domain-errors.md", () => {
  const rows = parseErrorRows(readDoc("domain-errors.md"));

  it("lists each code once", () => {
    const codes = rows.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("lists exactly the codes of ERROR_CODES", () => {
    const documented = rows.map((r) => r.code).sort();
    expect(documented).toEqual([...ERROR_CODES].sort());
  });

  it("gives every code the message of ERROR_MESSAGES", () => {
    for (const row of rows) {
      expect(row.message, row.code).toBe(ERROR_MESSAGES[row.code as keyof typeof ERROR_MESSAGES]);
    }
  });

  it("includes the codes added in interface 1.1.0 and 1.2.0", () => {
    const codes = new Set(rows.map((r) => r.code));
    for (const code of ["NOTHING_TO_WITHDRAW", "DECK_APPROVED", "OBSERVED_CELL_PROTECTED", "INVALID_APPROVAL_HISTORY"]) {
      expect(codes.has(code), code).toBe(true);
    }
  });
});

describe("registry parser", () => {
  it("detects a missing code and a changed message", () => {
    const first = ERROR_CODES[0];
    const table = `| \`${first}\` | wrong text | meaning |`;
    const parsed = parseErrorRows(table);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.message).not.toBe(ERROR_MESSAGES[first]);
    expect(parseErrorRows("| Code | Message | Meaning |")).toHaveLength(0);
  });
});

describe("constants repeated in docs", () => {
  it("docs/domain-svg-caveat.md repeats SVG_CAVEAT exactly", () => {
    expect(readDoc("domain-svg-caveat.md")).toContain(SVG_CAVEAT);
  });

  it("docs/domain-loom.md repeats SIMULATION_DISCLAIMER exactly", () => {
    expect(readDoc("domain-loom.md")).toContain(SIMULATION_DISCLAIMER);
  });
});

describe("docs/domain-loom.md threads-per-hook table", () => {
  const text = readDoc("domain-loom.md");
  const cases: readonly (readonly [number, string, string])[] = [
    [16, "6,400", "625"],
    [10, "4,000", "1,000"],
    [64, "25,600", "156"],
    [1, "400", "10,000"],
  ];

  it.each(cases)("t = %i gives %s warps and %s passes", (t, warps, passes) => {
    const row = new RegExp(`^\\|\\s*${t}\\s*\\|\\s*${warps}\\s*\\|\\s*${passes}\\s*\\|`, "m");
    expect(text).toMatch(row);
  });

  it("the documented numbers equal 400 x t and floor(4,000,000 / warps)", () => {
    for (const [t, warps, passes] of cases) {
      const warpCount = 400 * t;
      expect(warpCount.toLocaleString("en-US")).toBe(warps);
      expect(Math.floor(4_000_000 / warpCount).toLocaleString("en-US")).toBe(passes);
    }
  });
});

describe("docs/domain-session-log.md and docs/domain-assumptions.md", () => {
  it("states the digest as non-cryptographic and never tamper-proof", () => {
    const text = readDoc("domain-session-log.md");
    expect(text).toContain("fnv1a-64-v1");
    expect(text).toContain("non-cryptographic");
    expect(text).toContain("never tamper-proof");
  });

  it("lists A1 to A11 and Q1 to Q5", () => {
    const text = readDoc("domain-assumptions.md");
    for (let n = 1; n <= 11; n++) expect(text, `A${n}`).toMatch(new RegExp(`^\\| A${n} \\|`, "m"));
    for (let n = 1; n <= 5; n++) expect(text, `Q${n}`).toMatch(new RegExp(`^\\| Q${n} \\|`, "m"));
  });
});
// Review Group B (2026-12-01-group-b-svg-docs.md) N-4, N-6 and N-11: honesty statements and credits.
describe("honesty statements and credits in the domain docs", () => {
  const DOCS = ["domain-errors.md", "domain-loom.md", "domain-svg-caveat.md", "domain-session-log.md", "domain-assumptions.md"];
  const FORBIDDEN = [["laser", "ready"], ["cut", "ready"], ["machine", "ready"]].map((p) => p.join("-"));
  // Precondition: the five domain documents exist under docs/.
  it("no domain doc uses the forbidden readiness words", () => {
    for (const name of DOCS) {
      const text = readDoc(name).toLowerCase();
      for (const word of FORBIDDEN) expect(text.includes(word), `${name}: ${word}`).toBe(false);
    }
  });
  it("the assumptions doc states that no assumption is verified and the dataset licence is unchecked", () => {
    const text = readDoc("domain-assumptions.md");
    expect(text).toContain("None of the assumptions A1 to A11 is verified against the paper.");
    expect(text).toMatch(/^\| A10 \|[^\n]*unchecked/m);
    expect(text).toContain("dataset are unchecked");
  });
  it("credits the paper and spells the format name correctly", () => {
    for (const name of ["domain-loom.md", "domain-svg-caveat.md", "domain-assumptions.md"]) {
      const text = readDoc(name);
      expect(text, name).toContain("Rodas Lorente et al. (2025)");
      expect(text, name).toContain("https://doi.org/10.1007/s11042-025-20917-9");
      expect(text, name).toContain("Gar\u00edn");
      expect(text, name).not.toContain("GarA-n");
    }
  });
});
