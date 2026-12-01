# SVG export caveat

Every SVG written by `exportCardSvg` and `exportDeckSvg` states this caveat in a visible text note and in a `<desc>` element:

> Not validated for physical laser cutting or any physical loom. Dimensions are unverified unless marked verified in the Machine_Profile.

The sentence above is the exported constant `SVG_CAVEAT` (`src/domain/svg/exportSvg.ts`). The UI should reuse the constant. A test checks that this file contains the constant exactly.

## What this means

- The SVG is a documentation drawing of a card. It is not a cutting file and not a machine file. The export makes no claim that it is ready for cutting or for any machine.
- The Garín profile declares no physical dimensions (assumption A9). Export in `mm` fails with `PHYSICAL_DIMENSIONS_UNAVAILABLE`. Export in `px` uses an explicit scale and is a drawing of grid positions only.
- The positions of the eight reserved elements are a placeholder inferred from the 51 x 8 grid geometry (assumption A1, unverified). They are labelled "inferred location" in the SVG.
- The SVG metadata records the profile identifier, scale, unit and the verification status and basis of the geometry fields.
- Cards of an unapproved deck are marked "unapproved". Inferred cells are labelled as inferred.
- Fresh validation runs first. A deck that fails it returns `INVALID_DECK` and no SVG is written, so no SVG is labelled approved for a deck the validator rejects. An approval record in imported data is not evidence that anyone reviewed the values.
- Output is byte-identical for equal inputs.
- The card format is described in Rodas Lorente et al. (2025), https://doi.org/10.1007/s11042-025-20917-9. The assumptions about it are listed in `docs/domain-assumptions.md`.
