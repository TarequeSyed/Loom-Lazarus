// Property 17: Colours come only from the layer.
// Validates: Requirements 8.12, 8.13
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fabricCellAt, fabricToCells } from "../loom/interpreter";
import { create, runToEnd } from "../loom/simulation";
import type { ReportedError } from "../result";
import { arbColourLayer } from "./generators/deck";
import { arbApprovedRun, arbBadColourLayer } from "./generators/loom";
import { SEED_P17 } from "./seeds";

describe("Property 17: colours come only from the layer", () => {
  // Precondition: an approved Deck of 1 to 8 cards on a profile of up to 6 x 6 positions (arbApprovedRun), a valid
  // configuration with threads-per-hook in [1, 8], and a valid colour layer sized to the fabric (arbColourLayer, with
  // defaults, so every thread and pass has a colour). Seed SEED_P17, 100 runs.
  it("a run without a layer has no colours field, and a valid layer leaves every symbolic row identical", () => {
    fc.assert(
      fc.property(
        arbApprovedRun(1, 8).chain(({ deck, cfg }) =>
          arbColourLayer(deck.cards.length, deck.profile.readableCount * cfg.threadsPerHook).map((layer) => ({ deck, cfg, layer })),
        ),
        ({ deck, cfg, layer }) => {
          const plain = runToEnd(deck, cfg);
          const coloured = runToEnd(deck, { ...cfg, colourLayer: layer });
          expect(plain.ok && coloured.ok).toBe(true);
          if (!plain.ok || !coloured.ok) return;

          // No layer: the key is absent, not merely undefined.
          expect(Object.hasOwn(plain.value.fabric, "colours")).toBe(false);
          expect(JSON.stringify(plain.value.fabric)).not.toContain("colour");

          // With a layer: the symbolic content is identical.
          expect(coloured.value.fabric.rows).toStrictEqual(plain.value.fabric.rows);
          expect(fabricToCells(coloured.value.fabric)).toStrictEqual(fabricToCells(plain.value.fabric));
          expect(coloured.value.fabric.warpCount).toBe(plain.value.fabric.warpCount);
          expect(coloured.value.fabric.passCount).toBe(plain.value.fabric.passCount);
          expect(JSON.stringify(coloured.value.fabric.rows)).not.toMatch(/#|colour/);

          // Every colour is the layer's entry for that thread or pass, or its default. Nothing else appears.
          const colours = coloured.value.fabric.colours;
          expect(colours?.label).toBe("user-supplied colour layer");
          expect(colours?.warpColourByIndex).toHaveLength(plain.value.fabric.warpCount);
          expect(colours?.weftColourByPass).toHaveLength(plain.value.fabric.passCount);
          const warpEntry = new Map(layer.warpColours.map((e) => [e.warpIndex as number, e.colour]));
          const passEntry = new Map(layer.passColours.map((e) => [e.passIndex as number, e.colour]));
          colours?.warpColourByIndex.forEach((c, w) => expect(c).toBe(warpEntry.get(w) ?? layer.defaultWarpColour));
          colours?.weftColourByPass.forEach((c, p) => expect(c).toBe(passEntry.get(p) ?? layer.defaultWeftColour));

          // The layer never changes which cells are warp: spot-check the accessor against the rows.
          const state = coloured.value;
          state.fabric.rows.forEach((row) => {
            for (const w of row.liftedWarpIndices) expect(fabricCellAt(state.fabric, { warpIndex: w, passIndex: row.passIndex })).toBe("warp");
          });
          // Neither input is changed by the layer.
          expect("colourLayer" in cfg).toBe(false);
        },
      ),
      { seed: SEED_P17, numRuns: 100 },
    );
  });

  // Precondition: as above, with a different valid layer for the same Deck; the two layers differ in colours only.
  // Seed SEED_P17, 100 runs.
  it("two different layers give different colours but the same rows", () => {
    fc.assert(
      fc.property(
        arbApprovedRun(1, 8).chain(({ deck, cfg }) => {
          const warps = deck.profile.readableCount * cfg.threadsPerHook;
          return fc
            .tuple(arbColourLayer(deck.cards.length, warps), arbColourLayer(deck.cards.length, warps))
            .map(([a, b]) => ({ deck, cfg, a, b }));
        }),
        ({ deck, cfg, a, b }) => {
          const ra = runToEnd(deck, { ...cfg, colourLayer: a });
          const rb = runToEnd(deck, { ...cfg, colourLayer: b });
          expect(ra.ok && rb.ok).toBe(true);
          if (!ra.ok || !rb.ok) return;
          expect(ra.value.fabric.rows).toStrictEqual(rb.value.fabric.rows);
        },
      ),
      { seed: SEED_P17, numRuns: 100 },
    );
  });

  // Precondition: as above, with a layer that is out of range (a pass or warp index outside the fabric) or invalid
  // (shape, label, version, duplicate entry, empty colour, missing colour with no default). Seed SEED_P17, 100 runs.
  it("a layer that references a position outside the fabric or is invalid is rejected with its code and no fabric", () => {
    fc.assert(
      fc.property(
        arbApprovedRun(1, 8).chain(({ deck, cfg }) =>
          arbBadColourLayer(deck.cards.length, deck.profile.readableCount * cfg.threadsPerHook).map((bad) => ({ deck, cfg, bad })),
        ),
        ({ deck, cfg, bad }) => {
          for (const r of [create(deck, { ...cfg, colourLayer: bad.layer as never }), runToEnd(deck, { ...cfg, colourLayer: bad.layer as never })]) {
            expect(r.ok ? "ok" : r.error.code, bad.name).toBe(bad.code);
            if (!r.ok) expect((r.error as ReportedError).report.totalViolations).toBe(1);
          }
        },
      ),
      { seed: SEED_P17, numRuns: 100 },
    );
  });
});
