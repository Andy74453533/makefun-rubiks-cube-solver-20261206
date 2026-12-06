// main.ts — a Rubik's Cube 3x3x3 solver built on Herbert Kociemba's two-phase
// algorithm, written from scratch in TypeScript for Node 22 (no dependencies).
//
// The program answers a whole set in one run: it reads /input/<id>/cube.txt for
// every instance id and writes /output/<id>/solution.txt with a move string in
// the half-turn metric that solves the cube. The search is budgeted by a fixed
// number of search nodes, never by the clock, so two runs write identical bytes.
//
// Local test run:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// ------------------------------------------------------------------ the cube

const FACES = 'URFDLB';

/** Facelet numbers of each corner position, in Kociemba's net order. */
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
/** Facelet numbers of each edge position. */
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter turns as cubie permutations. For the turn of face f, the
// cubie now at position `to` came from position cp[to] (corners) / ep[to]
// (edges), and turned by co[to] / eo[to] on the way. Positions: corners URF,
// UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB,
// FR, FL, BL, BR.
const MOVES = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

/** A move number is face * 3 + power: 0 a quarter turn, 1 a half turn, 2 a counter-quarter turn. */
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

export class Cube {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;

  constructor() {
    this.cp = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
    this.co = new Int8Array(8);
    this.ep = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    this.eo = new Int8Array(12);
  }

  clone(): Cube {
    const c = new Cube();
    c.cp.set(this.cp);
    c.co.set(this.co);
    c.ep.set(this.ep);
    c.eo.set(this.eo);
    return c;
  }

  /** Reset to the solved cube. */
  identity(): Cube {
    for (let i = 0; i < 8; i++) { this.cp[i] = i; this.co[i] = 0; }
    for (let i = 0; i < 12; i++) { this.ep[i] = i; this.eo[i] = 0; }
    return this;
  }

  /** Apply one quarter turn of face f (0..5), in place. */
  quarter(f: number): Cube {
    const mv = MOVES[f];
    const cp = new Int8Array(8);
    const co = new Int8Array(8);
    const ep = new Int8Array(12);
    const eo = new Int8Array(12);
    for (let to = 0; to < 8; to++) {
      const from = mv.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + mv.co[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = mv.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + mv.eo[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }

  /** Apply move number m (face * 3 + power). */
  turn(m: number): Cube {
    for (let k = 0; k <= m % 3; k++) this.quarter((m / 3) | 0);
    return this;
  }

  apply(moves: readonly number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The 54-letter facelet string of this cube. */
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    }
    return out.join('');
  }

  /** The cube a facelet string names, or null when it names no cube. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** Parity (0 even, 1 odd) of the corner permutation. */
export function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ coordinates
//
// Kociemba's coordinates, each a single number that summarises one aspect of a
// cube. Phase 1 drives twist (corner orientation), flip (edge orientation)
// and slice (which slots hold the four middle-slice edges) all to zero, which
// lands the cube in the subgroup <U, D, R2, F2, L2, B2>. Phase 2 then solves
// inside that subgroup, tracking the corner permutation of URF..DLF, the edge
// permutation of UR..DF (both only meaningful once the U/D cubies sit in U/D
// slots, which phase 1 guarantees), the permutation of the middle-slice edges,
// and the corner parity.

function cnk(n: number, k: number): number {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
const fact = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};

/** Rank of the combination `slots` (ascending, m of them): sum of C(s[k], k+1). */
function combRank(slots: readonly number[]): number {
  let r = 0;
  for (let k = 0; k < slots.length; k++) r += cnk(slots[k], k + 1);
  return r;
}
/** The combination of `count` slots out of 0..top-1 with the given rank. */
function combUnrank(rank: number, count: number, top: number): number[] {
  const out: number[] = [];
  let r = rank;
  for (let k = count; k >= 1; k--) {
    let s = k - 1;
    while (s + 1 < top && cnk(s + 1, k) <= r) s++;
    out.push(s);
    r -= cnk(s, k);
  }
  return out.reverse();
}

/** Lehmer rank of `seq`, a permutation of the sorted list `base`. */
function permRank(seq: readonly number[], base: readonly number[]): number {
  const rest = [...base];
  let r = 0;
  for (let i = 0; i < seq.length; i++) {
    const k = rest.indexOf(seq[i]);
    r = r * (seq.length - i) + k;
    rest.splice(k, 1);
  }
  return r;
}
/** The permutation of `base` with the given Lehmer rank. */
function permUnrank(rank: number, base: readonly number[]): number[] {
  const rest = [...base];
  const out: number[] = [];
  let r = rank;
  for (let i = base.length; i >= 1; i--) {
    const f = fact(i - 1);
    const k = (r / f) | 0;
    r %= f;
    out.push(rest.splice(k, 1)[0]);
  }
  return out;
}

// --- twist: corner orientation as a base-3 number over the first 7 corners.
const twistGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c: Cube, v: number): void => {
  c.identity();
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    parity += v % 3;
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
};

// --- flip: edge orientation as a base-2 number over the first 11 edges.
const flipGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c: Cube, v: number): void => {
  c.identity();
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    parity += v % 2;
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
};

// --- slice: which 4 of the 12 edge slots hold the middle-slice edges (FR, FL,
// BL, BR, ids 8..11); 495 values. Counted from the home position, so the
// solved cube — slice edges in slots 8, 9, 10, 11 — has slice 0.
const sliceGet = (c: Cube): number => {
  const slots: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) slots.push(i);
  return 494 - combRank(slots);
};
const sliceSet = (c: Cube, v: number): void => {
  c.identity();
  const slots = combUnrank(494 - v, 4, 12);
  let next = 0;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) { c.ep[i] = 8 + slots.indexOf(i); }
    else { c.ep[i] = next++; }
  }
};

// --- slice edges (FRtoBR): slice * 24 + the permutation of the four
// middle-slice edges in slot order; 11880 values.
const sliceEdgeGet = (c: Cube): number => {
  const seq: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) seq.push(c.ep[i]);
  return sliceGet(c) * 24 + permRank(seq, [8, 9, 10, 11]);
};
const sliceEdgeSet = (c: Cube, v: number): void => {
  const slice = (v / 24) | 0;
  const order = permUnrank(v % 24, [8, 9, 10, 11]);
  c.identity();
  const slots = combUnrank(494 - slice, 4, 12);
  let next = 0;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) { c.ep[i] = order[slots.indexOf(i)]; }
    else { c.ep[i] = next++; }
  }
};

// --- corners URF..DLF (ids 0..5): combination of their 6 slots among the 8
// corner slots, times the permutation of the six cubies in slot order; 20160.
const corner6Get = (c: Cube): number => {
  const slots: number[] = [];
  const seq: number[] = [];
  for (let i = 0; i < 8; i++) {
    if (c.cp[i] <= 5) { slots.push(i); seq.push(c.cp[i]); }
  }
  return combRank(slots) * 720 + permRank(seq, [0, 1, 2, 3, 4, 5]);
};
const corner6Set = (c: Cube, v: number): void => {
  const slots = combUnrank((v / 720) | 0, 6, 8);
  const order = permUnrank(v % 720, [0, 1, 2, 3, 4, 5]);
  c.identity();
  let next = 6;
  for (let i = 0; i < 8; i++) {
    if (slots.includes(i)) { c.cp[i] = order[slots.indexOf(i)]; }
    else { c.cp[i] = next++; }
  }
};

// --- edges UR..DF (ids 0..5): combination of their 6 slots among the 8 U/D
// slots, times the permutation of the six cubies in slot order; 20160. Only
// meaningful on a phase-1 cube, where all six sit in U/D slots.
const edge6Get = (c: Cube): number => {
  const slots: number[] = [];
  const seq: number[] = [];
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] <= 5) { slots.push(i); seq.push(c.ep[i]); }
  }
  return combRank(slots) * 720 + permRank(seq, [0, 1, 2, 3, 4, 5]);
};
const edge6Set = (c: Cube, v: number): void => {
  const slots = combUnrank((v / 720) | 0, 6, 8);
  const order = permUnrank(v % 720, [0, 1, 2, 3, 4, 5]);
  c.identity();
  let next = 6;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) { c.ep[i] = order[slots.indexOf(i)]; }
    else { c.ep[i] = next++; }
  }
};

// ------------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_SLICE_EDGE = 11880;
const N_CORNER6 = 20160;
const N_EDGE6 = 20160;
/** The slice value whose slots are exactly the middle slice (8, 9, 10, 11). */
const SLICE_HOME = 0;
/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  slice: Int32Array;
  sliceEdge: Int32Array;
  corner6: Int32Array;
  edge6: Int32Array;
  sliceTwist: Int8Array;
  sliceFlip: Int8Array;
  sliceCorner: Int8Array;
  sliceEdgePrun: Int8Array;
}

let T: Tables | null = null;

/** Move table for one coordinate: entry [value * 18 + move] is the value after the move. */
function buildMoveTable(get: (c: Cube) => number, set: (c: Cube, v: number) => void, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const c = new Cube();
  for (let i = 0; i < size; i++) {
    set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        c.quarter(f);
        table[i * 18 + f * 3 + p] = get(c);
      }
      c.quarter(f); // fourth quarter turn restores the representative
    }
  }
  return table;
}

/** Breadth-first pruning table: entry [state] is the distance to 0, -1 when unreachable. */
function buildPruning(size: number, moves: readonly number[], next: (state: number, move: number) => number): Int8Array {
  const table = new Int8Array(size).fill(-1);
  table[0] = 0;
  let frontier: number[] = [0];
  let depth = 0;
  while (frontier.length > 0) {
    const following: number[] = [];
    depth++;
    for (const s of frontier) {
      for (const m of moves) {
        const j = next(s, m);
        if (table[j] === -1) {
          table[j] = depth;
          following.push(j);
        }
      }
    }
    frontier = following;
  }
  return table;
}

/** Build every table once. */
export function initTables(): Tables {
  if (T !== null) return T;
  const twist = buildMoveTable(twistGet, twistSet, N_TWIST);
  const flip = buildMoveTable(flipGet, flipSet, N_FLIP);
  const slice = buildMoveTable(sliceGet, sliceSet, N_SLICE);
  const sliceEdge = buildMoveTable(sliceEdgeGet, sliceEdgeSet, N_SLICE_EDGE);
  const corner6 = buildMoveTable(corner6Get, corner6Set, N_CORNER6);
  const edge6 = buildMoveTable(edge6Get, edge6Set, N_EDGE6);
  const allMoves = Array.from({ length: 18 }, (_, m) => m);
  const sliceTwist = buildPruning(N_TWIST * N_SLICE, allMoves, (i, m) => {
    const s = i % N_SLICE;
    const t = (i / N_SLICE) | 0;
    return twist[t * 18 + m] * N_SLICE + slice[s * 18 + m];
  });
  const sliceFlip = buildPruning(N_FLIP * N_SLICE, allMoves, (i, m) => {
    const s = i % N_SLICE;
    const f = (i / N_SLICE) | 0;
    return flip[f * 18 + m] * N_SLICE + slice[s * 18 + m];
  });
  // Phase-2 pruning: (coordinate * 24 + slice-edge permutation) * 2 + parity.
  const parityAfter = (parity: number, m: number): number => parity ^ (m % 3 === 1 ? 0 : 1);
  const sliceCorner = buildPruning(N_CORNER6 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const c = ((i / 2 / 24) | 0);
    return (corner6[c * 18 + m] * 24 + (sliceEdge[(SLICE_HOME * 24 + perm) * 18 + m] % 24)) * 2 + parityAfter(parity, m);
  });
  const sliceEdgePrun = buildPruning(N_EDGE6 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const e = ((i / 2 / 24) | 0);
    return (edge6[e * 18 + m] * 24 + (sliceEdge[(SLICE_HOME * 24 + perm) * 18 + m] % 24)) * 2 + parityAfter(parity, m);
  });
  T = { twist, flip, slice, sliceEdge, corner6, edge6, sliceTwist, sliceFlip, sliceCorner, sliceEdgePrun };
  return T;
}

// ------------------------------------------------------------------ the search
//
// Iterative-deepening two-phase search. Phase 1 walks the cube into the
// subgroup with IDA* over (flip, twist, slice); every phase-1 solution found
// is handed to phase 2, which solves inside the subgroup with IDA* over
// (corner6, edge6, slice permutation, parity). The search keeps the shortest
// solution found and keeps looking for shorter ones until a fixed node budget
// is spent, so the answer depends only on the work done, never on the clock.

/** Search nodes allowed per cube. Tuned so a set of ten stays well inside the 60 s wall. */
const NODE_BUDGET = 20000000;
/** The longest solution the search will accept. */
const MAX_LENGTH = 22;

/** The phase-2 moves allowed after a move of face `last` (6 = no previous move). */
const NEXT2: readonly (readonly number[])[] = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)),
);

export function solveCube(
  facelets: string,
  nodeBudget: number = NODE_BUDGET,
  opts: { maxD1?: number; phase2Cap?: number } = {},
): number[] | null {
  const tables = initTables();
  const start = Cube.fromFacelets(facelets);
  if (start === null) return null;
  if (start.isSolved()) return [];

  const flip0 = flipGet(start);
  const twist0 = twistGet(start);
  const slice0 = sliceGet(start);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = MAX_LENGTH + 1;
  let spent = 0;
  let stopped = false;
  let firstOnly = false;
  // Budget knobs: a phase-1 depth cap keeps the search where short totals
  // live (a deeper phase 1 needs a very short phase 2 to help), and a
  // per-attempt phase-2 cap stops one hard phase-2 search from eating the
  // whole budget. Both are fixed work limits, never the clock.
  const maxD1Default = opts.maxD1 ?? MAX_LENGTH;
  const phase2CapDefault = opts.phase2Cap ?? Infinity;
  let maxD1 = maxD1Default;
  let phase2Cap = phase2CapDefault;
  let attemptSpent = 0;
  let attemptAborted = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(tables.sliceFlip[flip * N_SLICE + slice], tables.sliceTwist[twist * N_SLICE + slice]);
  const dist2 = (edge6v: number, corner6v: number, perm: number, parity: number): number =>
    Math.max(
      tables.sliceEdgePrun[(edge6v * 24 + perm) * 2 + parity],
      tables.sliceCorner[(corner6v * 24 + perm) * 2 + parity],
    );

  function phase2(depth: number, togo: number, edge6v: number, corner6v: number, perm: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stopped = true;
      return false;
    }
    if (++attemptSpent > phase2Cap) {
      // This phase-1 prefix's phase 2 is too hard: abandon the prefix, not the search.
      attemptAborted = true;
      return false;
    }
    if (togo === 0) return dist2(edge6v, corner6v, perm, parity) === 0;
    if (dist2(edge6v, corner6v, perm, parity) > togo) return false;
    for (const m of NEXT2[last]) {
      path[depth] = m;
      const perm2 = tables.sliceEdge[(SLICE_HOME * 24 + perm) * 18 + m] % 24;
      if (
        phase2(
          depth + 1,
          togo - 1,
          tables.edge6[edge6v * 18 + m],
          tables.corner6[corner6v * 18 + m],
          perm2,
          parity ^ (m % 3 === 1 ? 0 : 1),
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stopped) return false;
    }
    return false;
  }

  function tryPhase2(d1: number): void {
    // Replay the phase-1 prefix on the start cube to read the phase-2 coordinates.
    const c = start.clone();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const edge6v = edge6Get(c);
    const corner6v = corner6Get(c);
    const perm = sliceEdgeGet(c) % 24;
    const parity = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(edge6v, corner6v, perm, parity);
    attemptSpent = 0;
    attemptAborted = false;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edge6v, corner6v, perm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstOnly) stopped = true;
        return;
      }
      if (stopped || attemptAborted) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stopped = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) tryPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    for (let face = 0; face < 6; face++) {
      if (face === last || (last < 6 && last >= 3 && face === last - 3)) continue;
      for (let p = 0; p < 3; p++) {
        const m = face * 3 + p;
        path[depth] = m;
        phase1(
          depth + 1,
          togo - 1,
          tables.flip[flip * 18 + m],
          tables.twist[twist * 18 + m],
          tables.slice[slice * 18 + m],
          face,
        );
        if (stopped) return;
      }
    }
  }

  const search = (budget: number, onlyFirst: boolean): void => {
    spent = 0;
    stopped = false;
    firstOnly = onlyFirst;
    nodeBudget = budget;
    for (let d1 = 0; d1 < bestLen && d1 <= maxD1 && !stopped; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  };

  search(nodeBudget, false);
  if (best === null) {
    // Practically unreachable for a 16-18 move scramble, but never leave a
    // cube unanswered: take the first solution of at most 22 moves instead,
    // with the caps lifted.
    maxD1 = MAX_LENGTH;
    phase2Cap = Infinity;
    search(10000000, true);
  }
  return best;
}

// ------------------------------------------------------------------ the driver

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  for (const id of readdirSync(inputDir).sort()) {
    const cubeFile = join(inputDir, id, 'cube.txt');
    if (!existsSync(cubeFile)) continue;
    const facelets = readFileSync(cubeFile, 'utf8').trim();
    const moves = solveCube(facelets);
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
