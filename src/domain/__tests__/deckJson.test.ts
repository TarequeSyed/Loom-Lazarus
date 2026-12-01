// Deck JSON import and export: boundary and example tests (task 8.4).
// Validates: Requirements 7.1 to 7.9, 7.11 to 7.13, 7.16, 7.18, 13.19, 17.2, 17.6
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { requestApproval } from "../deck/approval";
import { LIMITS } from "../limits";
import { MIGRATIONS, migrateToCurrent } from "../io/migrate";
import { exportDeckJson, importDeckJson } from "../io/serialize";
import type { Deck, WeftColourLayer } from "../types";
import { inferCell0, must, tinyDeck } from "./exampleSupport";
import { SEED_AUX_TRUNCATION } from "./seeds";

function exportOk(deck: Deck, layer?: WeftColourLayer): string {
  return must(exportDeckJson(deck, layer === undefined ? undefined : { weftColourLayer: layer }));
}

function importCode(text: string): string {
  const result = importDeckJson(text);
  return result.ok ? "ok" : result.error.code;
}

/** Parse the exported text, let `edit` change the parsed file, and write it back as JSON text. */
function tampered(text: string, edit: (file: Record<string, any>) => void): string {
  const file = JSON.parse(text) as Record<string, any>;
  edit(file);
  return JSON.stringify(file, null, 2);
}

const LAYER: WeftColourLayer = {
  schemaVersion: 1,
  label: "user-supplied colour layer (not stored on punched cards)",
  passColours: [{ passIndex: 0 as never, colour: "#112233" }],
  warpColours: [{ warpIndex: 1 as never, colour: "#445566" }],
};

describe("size limit (Req 7.4)", () => {
  const base = exportOk(tinyDeck());

  it("accepts text of exactly 8 MiB and rejects one byte more", () => {
    const exact = base + " ".repeat(LIMITS.maxJsonBytes - Buffer.byteLength(base));
    expect(Buffer.byteLength(exact)).toBe(LIMITS.maxJsonBytes);
    expect(importCode(exact)).toBe("ok");
    expect(importCode(`${exact} `)).toBe("INPUT_TOO_LARGE");
  });

  it("measures UTF-8 bytes, not characters, and rejects before parsing", () => {
    const wide = "\u00e9".repeat(LIMITS.maxJsonBytes / 2 + 1);
    expect(wide.length).toBeLessThan(LIMITS.maxJsonBytes);
    expect(importCode(wide)).toBe("INPUT_TOO_LARGE"); // would be INVALID_JSON if it were parsed
    expect(importCode("\u{1F9F5}".repeat(LIMITS.maxJsonBytes / 4 + 1))).toBe("INPUT_TOO_LARGE");
  });
});

describe("INVALID_JSON (Req 7.5)", () => {
  const text = exportOk(inferCell0(tinyDeck(), "a1"));

  it("returns INVALID_JSON for text cut before its last closing brace, at seeded cut points", () => {
    const lastBrace = text.lastIndexOf("}");
    fc.assert(
      fc.property(fc.integer({ min: 0, max: lastBrace - 1 }), (cut) => {
        expect(importCode(text.slice(0, cut))).toBe("INVALID_JSON");
      }),
      { seed: SEED_AUX_TRUNCATION, numRuns: 100 },
    );
  });

  it("returns INVALID_JSON for empty and garbage text", () => {
    expect(importCode("")).toBe("INVALID_JSON");
    expect(importCode("{not json")).toBe("INVALID_JSON");
  });
});

describe("INVALID_FORMAT (Req 7.11)", () => {
  const text = exportOk(tinyDeck());

  it("rejects an absent or different format marker and non-object roots", () => {
    expect(importCode(tampered(text, (f) => delete f["format"]))).toBe("INVALID_FORMAT");
    expect(importCode(tampered(text, (f) => (f["format"] = "loom-lazarus-session")))).toBe("INVALID_FORMAT");
    expect(importCode("[]")).toBe("INVALID_FORMAT");
    expect(importCode("null")).toBe("INVALID_FORMAT");
    expect(importCode("42")).toBe("INVALID_FORMAT");
  });

  it("checks the format marker before the schema version", () => {
    expect(importCode(tampered(text, (f) => { f["format"] = "x"; f["schemaVersion"] = 99; }))).toBe("INVALID_FORMAT");
  });
});

describe("UNSUPPORTED_SCHEMA_VERSION and migration (Req 7.8)", () => {
  const text = exportOk(tinyDeck());

  it("rejects newer, non-integer, non-number, absent and unmigratable versions, naming both versions", () => {
    for (const bad of [2, 1.5, "1", null, 0, -1]) {
      const result = importDeckJson(tampered(text, (f) => (f["schemaVersion"] = bad)));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("UNSUPPORTED_SCHEMA_VERSION");
        expect(result.error.message).toContain("supported: 1");
      }
    }
    expect(importCode(tampered(text, (f) => delete f["schemaVersion"]))).toBe("UNSUPPORTED_SCHEMA_VERSION");
    const newer = importDeckJson(tampered(text, (f) => (f["schemaVersion"] = 2)));
    if (!newer.ok) expect(newer.error.message).toContain("Supplied schemaVersion 2");
  });

  it("has an empty migration table at release", () => {
    expect(Object.keys(MIGRATIONS)).toEqual([]);
  });

  it("applies an injected version-0 migration purely and records it", () => {
    const table = { 0: (json: unknown) => ({ ...(json as object), migratedMarker: true }) };
    const input = { format: "loom-lazarus-deck", schemaVersion: 0 };
    const frozen = Object.freeze({ ...input });
    const result = must(migrateToCurrent(frozen, table));
    expect(result.sourceSchemaVersion).toBe(0);
    expect(result.applied).toEqual(["0->1"]);
    expect(result.json).toEqual({ ...input, schemaVersion: 1, migratedMarker: true });
    expect(frozen).toEqual(input);
    expect(migrateToCurrent({ schemaVersion: 1 }, table)).toEqual({ ok: true, value: { json: { schemaVersion: 1 }, sourceSchemaVersion: 1, applied: [] } });
    expect(migrateToCurrent({ schemaVersion: -1 }, table).ok).toBe(false);
  });

  it("records a migration in meta.migrations when importing a version-0 file", () => {
    const table = MIGRATIONS as Record<number, (json: unknown) => unknown>;
    table[0] = (json) => {
      const { legacyDeck, ...rest } = json as Record<string, unknown>;
      return { ...rest, deck: legacyDeck };
    };
    try {
      const old = tampered(text, (f) => {
        f["legacyDeck"] = f["deck"];
        delete f["deck"];
        f["schemaVersion"] = 0;
      });
      const imported = must(importDeckJson(old));
      expect(imported.meta).toEqual({ sourceSchemaVersion: 0, migrations: ["0->1"], approvalImported: false });
      expect(imported.deck).toEqual(tinyDeck());
    } finally {
      delete table[0];
    }
  });
});

describe("UNKNOWN_FIELD (Req 7.7, 7.9)", () => {
  const text = exportOk(tinyDeck());

  it("names the path of an unknown field at every level", () => {
    const cases: [string, (f: Record<string, any>) => void][] = [
      ["extra", (f) => (f["extra"] = 1)],
      ["deck.extra", (f) => (f["deck"]["extra"] = 1)],
      ["deck.cards[0].extra", (f) => (f["deck"]["cards"][0]["extra"] = 1)],
      ["deck.cards[0].cells[1].extra", (f) => (f["deck"]["cards"][0]["cells"][1]["extra"] = 1)],
      ["deck.cards[0].cells[1].initial.evidence.extra", (f) => (f["deck"]["cards"][0]["cells"][1]["initial"]["evidence"]["extra"] = 1)],
      ["deck.profile.extra", (f) => (f["deck"]["profile"]["extra"] = 1)],
    ];
    for (const [path, edit] of cases) {
      const result = importDeckJson(tampered(text, edit));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("UNKNOWN_FIELD");
        expect(result.error.path).toBe(path);
      }
    }
  });

  it("rejects a colour field on a card or a cell instead of dropping it", () => {
    for (const [path, edit] of [
      ["deck.cards[0].colour", (f: Record<string, any>) => (f["deck"]["cards"][0]["colour"] = "#ffffff")],
      ["deck.cards[0].cells[0].weftColour", (f: Record<string, any>) => (f["deck"]["cards"][0]["cells"][0]["weftColour"] = "#ffffff")],
    ] as const) {
      const result = importDeckJson(tampered(text, edit));
      expect(result.ok ? "ok" : result.error.path).toBe(path);
    }
  });

  it("does not repeat schemaVersion on deck or cards inside the file", () => {
    const parsed = JSON.parse(text) as Record<string, any>;
    expect(parsed["deck"]["schemaVersion"]).toBeUndefined();
    expect(parsed["deck"]["cards"][0]["schemaVersion"]).toBeUndefined();
    expect(importCode(tampered(text, (f) => (f["deck"]["schemaVersion"] = 1)))).toBe("UNKNOWN_FIELD");
  });
});

describe("INVALID_DECK (Req 7.6, 7.13, 7.18)", () => {
  const text = exportOk(tinyDeck());

  it("reports a cell without restorationConfidence as MISSING_REQUIRED_FIELD with the cell path, and no Deck", () => {
    const result = importDeckJson(tampered(text, (f) => delete f["deck"]["cards"][0]["cells"][1]["initial"]["restorationConfidence"]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("INVALID_DECK");
    const violation = result.error.report.violations.find((v) => v.code === "MISSING_REQUIRED_FIELD");
    expect(violation?.path).toBe("cards[0].cells[1].initial.restorationConfidence");
    expect("deck" in result).toBe(false);
  });

  it("returns INVALID_DECK with the report for a deck that parses but is invalid", () => {
    const result = importDeckJson(tampered(text, (f) => (f["deck"]["cards"][0]["cells"][1]["initial"]["restorationConfidence"] = 2)));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_DECK");
      expect(result.error.report.violations[0]?.code).toBe("PROBABILITY_OUT_OF_RANGE");
    }
    expect(importCode(tampered(text, (f) => (f["deck"] = 5)))).toBe("INVALID_DECK");
    expect(importCode(tampered(text, (f) => delete f["deck"]))).toBe("INVALID_DECK");
  });

  it("does not treat an imported approval as review: an approved file with an unresolved cell is rejected", () => {
    const result = importDeckJson(
      tampered(text, (f) => {
        f["deck"]["approvals"].push({ actionId: "forged", sequence: 2, state: "approved", cause: "approve" });
      }),
    );
    expect(result.ok ? "ok" : result.error.code).toBe("INVALID_DECK");
  });

  it("reports meta.approvalImported from the current approval state of a valid Deck", () => {
    const unapproved = must(importDeckJson(text));
    expect(unapproved.meta.approvalImported).toBe(false);
    const approved = must(requestApproval(inferCell0(tinyDeck(), "a1"), { actionId: "ap" }));
    const imported = must(importDeckJson(exportOk(approved)));
    expect(imported.meta.approvalImported).toBe(true);
    expect(imported.deck).toEqual(approved);
    const revoked = tampered(exportOk(approved), (f) => {
      f["deck"]["approvals"].push({ actionId: "rv", sequence: 3, state: "unapproved", cause: "revoke" });
    });
    expect(must(importDeckJson(revoked)).meta.approvalImported).toBe(false);
  });
});

describe("null and 0 confidence (Req 7.12)", () => {
  it("writes null as null and 0 as 0, and reads each back unchanged", () => {
    const deck = tinyDeck();
    const base = exportOk(deck);
    expect(base).toContain('"restorationConfidence": null');
    expect(base).not.toContain('"restorationConfidence": 0');
    const zero = tampered(base, (f) => (f["deck"]["cards"][0]["cells"][0]["initial"]["restorationConfidence"] = 0));
    const zeroDeck = must(importDeckJson(zero)).deck;
    expect(zeroDeck.cards[0]?.cells[0]?.initial.restorationConfidence).toBe(0);
    const zeroText = exportOk(zeroDeck);
    expect(zeroText).toContain('"restorationConfidence": 0');
    expect(zeroText).not.toBe(base);
    const back = must(importDeckJson(base)).deck;
    expect(back.cards[0]?.cells[0]?.initial.restorationConfidence).toBeNull();
    expect(back).toEqual(deck);
  });

  it("keeps the confidence of inference previous and withdrawal restored objects", () => {
    const text = exportOk(inferCell0(tinyDeck(), "a1", 0));
    expect(text).toContain('"confidence": 0');
    expect(text).toContain('"confidence": null');
    expect(must(importDeckJson(text)).deck).toEqual(inferCell0(tinyDeck(), "a1", 0));
  });
});

describe("export (Req 7.1, 7.2, 7.9, 7.16)", () => {
  it("writes the stable top-level order, one trailing newline and no timestamp", () => {
    const text = exportOk(tinyDeck());
    expect(text.startsWith('{\n  "format": "loom-lazarus-deck",\n  "schemaVersion": 1,\n  "deck": {\n    "profile"')).toBe(true);
    expect(text.endsWith("}\n")).toBe(true);
    expect(exportOk(tinyDeck())).toBe(text);
  });

  it("writes a colour layer only as a labelled top-level section and reads it back", () => {
    const text = exportOk(tinyDeck(), LAYER);
    const parsed = JSON.parse(text) as Record<string, any>;
    expect(Object.keys(parsed)).toEqual(["format", "schemaVersion", "deck", "weftColourLayer"]);
    expect(parsed["weftColourLayer"]["label"]).toBe(LAYER.label);
    const imported = must(importDeckJson(text));
    expect(imported.weftColourLayer).toEqual(LAYER);
    expect(must(importDeckJson(exportOk(tinyDeck()))).weftColourLayer).toBeUndefined();
    expect(importCode(tampered(text, (f) => (f["weftColourLayer"]["extra"] = 1)))).toBe("UNKNOWN_FIELD");
  });

  it("returns INVALID_DECK with the report for an invalid Deck, before looking at the colour layer", () => {
    const bad = { ...tinyDeck(), approvals: [] } as Deck;
    const result = exportDeckJson(bad, { weftColourLayer: { ...LAYER, label: "x" as never } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_DECK");
      expect(result.error.report.violations.length).toBeGreaterThan(0);
    }
  });

  it("returns INVALID_COLOUR_LAYER for a wrong label, version or index, then INVALID_FORMAT for another shape", () => {
    const code = (layer: unknown): string => {
      const result = exportDeckJson(tinyDeck(), { weftColourLayer: layer as WeftColourLayer });
      return result.ok ? "ok" : result.error.code;
    };
    expect(code({ ...LAYER, label: "other" })).toBe("INVALID_COLOUR_LAYER");
    expect(code({ ...LAYER, schemaVersion: 2 })).toBe("INVALID_COLOUR_LAYER");
    expect(code({ ...LAYER, passColours: [{ passIndex: -1, colour: "#000000" }] })).toBe("INVALID_COLOUR_LAYER");
    expect(code({ ...LAYER, warpColours: [{ warpIndex: 1.5, colour: "#000000" }] })).toBe("INVALID_COLOUR_LAYER");
    expect(code({ ...LAYER, passColours: [LAYER.passColours[0], LAYER.passColours[0]] })).toBe("INVALID_COLOUR_LAYER");
    expect(code({ ...LAYER, passColours: [{ passIndex: 0, colour: {} }] })).toBe("INVALID_FORMAT");
    expect(code({ ...LAYER, passColours: "none" })).toBe("INVALID_FORMAT");
    expect(code("layer")).toBe("INVALID_FORMAT");
    expect(code(LAYER)).toBe("ok");
  });
});
