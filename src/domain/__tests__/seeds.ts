// Seeds for property tests: SEED_Pn = 20260100 + n (Req 13.1). P25 to P29 are the withdrawal properties.
export const SEED_P1 = 20260101;
export const SEED_P2 = 20260102;
export const SEED_P3 = 20260103;
export const SEED_P4 = 20260104;
export const SEED_P5 = 20260105;
export const SEED_P6 = 20260106;
export const SEED_P7 = 20260107;
export const SEED_P8 = 20260108;
export const SEED_P9 = 20260109;
export const SEED_P10 = 20260110;
export const SEED_P11 = 20260111;
export const SEED_P12 = 20260112;
export const SEED_P13 = 20260113;
export const SEED_P14 = 20260114;
export const SEED_P15 = 20260115;
export const SEED_P16 = 20260116;
export const SEED_P17 = 20260117;
export const SEED_P18 = 20260118;
export const SEED_P19 = 20260119;
export const SEED_P20 = 20260120;
export const SEED_P21 = 20260121;
export const SEED_P22 = 20260122;
export const SEED_P23 = 20260123;
export const SEED_P24 = 20260124;
export const SEED_P25 = 20260125;
export const SEED_P26 = 20260126;
export const SEED_P27 = 20260127;
export const SEED_P28 = 20260128;
export const SEED_P29 = 20260129;

// Auxiliary seeds 20260190 to 20260199 (Req 13.26): generator self-checks and auxiliary writer properties.
// 20260193 to 20260199 are reserved; add each use to the design's seed register.
export const SEED_AUX_PROFILE_VALIDATES = 20260190;
export const SEED_AUX_DECK_VALIDATES = 20260191;
export const SEED_AUX_CANONICAL = 20260192;
/** Seeded damage function in the deriveDamagedDeck example test (core.test.ts). */
export const SEED_AUX_DAMAGE = 20260193;
/** Seeded truncation points in the deck JSON corruption-boundary examples (deckJson.test.ts, task 8.4). */
export const SEED_AUX_TRUNCATION = 20260194;

export const ALL_SEEDS: readonly number[] = [
  SEED_P1,
  SEED_P2,
  SEED_P3,
  SEED_P4,
  SEED_P5,
  SEED_P6,
  SEED_P7,
  SEED_P8,
  SEED_P9,
  SEED_P10,
  SEED_P11,
  SEED_P12,
  SEED_P13,
  SEED_P14,
  SEED_P15,
  SEED_P16,
  SEED_P17,
  SEED_P18,
  SEED_P19,
  SEED_P20,
  SEED_P21,
  SEED_P22,
  SEED_P23,
  SEED_P24,
  SEED_P25,
  SEED_P26,
  SEED_P27,
  SEED_P28,
  SEED_P29,
];

