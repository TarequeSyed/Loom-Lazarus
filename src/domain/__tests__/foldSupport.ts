// Independent fold and step check shared by Properties 8 and 26 (test support, not production code).
import { expect } from "vitest";
import { effectiveView } from "../card/card";
import { validateDeck } from "../deck/validate";
import type { Cell, Deck, Provenance } from "../types";

export interface FoldedView {
  value: 0 | 1 | undefined;
  provenance: Provenance;
  confidence: number | null;
  evidenceText: string;
}

export function foldIndependently(cell: Cell): FoldedView {
  const v: FoldedView = {
    value: cell.initial.effectiveValue,
    provenance: cell.initial.provenance,
    confidence: cell.initial.restorationConfidence,
    evidenceText: cell.initial.evidence.text,
  };
  for (const e of cell.history) {
    if (e.kind === "user-edit") {
      v.value = e.newValue;
      v.provenance = "user-edited";
    } else if (e.kind === "inference") {
      v.value = e.value;
      v.provenance = e.provenance;
      v.confidence = e.confidence;
      v.evidenceText = e.evidence.text;
    } else if (e.kind === "undo") {
      v.value = e.restoredValue;
      v.provenance = e.restoredProvenance;
    } else {
      v.value = e.restored.value;
      v.provenance = e.restored.provenance;
      v.confidence = e.restored.confidence;
      v.evidenceText = e.restored.evidence.text;
    }
  }
  return v;
}

/** Append-only, raw, confidence, fold and validity checks between two consecutive Decks. */
export function checkStep(before: Deck, after: Deck): void {
  before.cards.forEach((card, c) => {
    const next = after.cards.find((x) => x.cardId === card.cardId);
    expect(next, `card ${card.cardId} kept`).toBeDefined();
    card.cells.forEach((cell, r) => {
      const now = next?.cells[r];
      if (now === undefined) throw new Error(`cell ${c}/${r} missing`);
      expect(now.history.length).toBeGreaterThanOrEqual(cell.history.length);
      expect(now.history.slice(0, cell.history.length)).toStrictEqual(cell.history);
      expect(now.raw).toStrictEqual(cell.raw);
      const added = now.history.slice(cell.history.length);
      const confidenceBefore = effectiveView(cell).restorationConfidence;
      const confidenceAfter = effectiveView(now).restorationConfidence;
      if (!added.some((e) => e.kind === "inference" || e.kind === "withdrawal")) {
        expect(confidenceAfter).toBe(confidenceBefore);
      }
      const v = effectiveView(now);
      const f = foldIndependently(now);
      expect({ value: v.effectiveValue, provenance: v.provenance, confidence: v.restorationConfidence, evidenceText: v.evidence.text }).toStrictEqual(f);
    });
  });
  const valid = validateDeck(after);
  if (!valid.ok) throw new Error(JSON.stringify(valid.error.report.violations.slice(0, 3)));
}
