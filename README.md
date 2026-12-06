# Rubik's Cube Solver — make.fun entry

[![make.fun — rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Andy74453533/makefun-rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Andy74453533/makefun-rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Entry for the [make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) — a $150 prize pool shared by the top 50 entries.

## The solver

`main.ts` (Node 22, standard library only, no dependencies) is a from-scratch
implementation of Herbert Kociemba's two-phase algorithm. It answers a whole
set of 10 cubes in one run: it reads `/input/<id>/cube.txt` (a 54-letter
facelet string) for every instance and writes `/output/<id>/solution.txt`
with a move string in the half-turn metric.

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` with
  IDA\* over three coordinates — corner orientation (2,187), edge
  orientation (2,048) and the middle-slice edge positions (495) — guided by
  breadth-first pruning tables.
- **Phase 2** solves inside the subgroup with IDA\* over the corner
  permutation (20,160), the U/D edge permutation (20,160), the middle-slice
  edge permutation (24) and the corner parity, again with pruning tables.
- Unlike a first-solution solver, the search **keeps looking for shorter
  solutions** until a fixed node budget (20,000,000 nodes per cube) is spent,
  so the answer depends only on the work done — never on the clock. Two runs
  write byte-identical output.

## Practice score

On the kit's practice set (10 cubes, 16–18 move scrambles):

| | Score | Avg. solution |
|---|---|---|
| This solver | **667,388** | 19.7 moves |
| House baseline (two-phase 1.0.0) | 585,405 | 21.7 moves |

Every practice instance solved; total wall time ≈ 11.5 s of the 60 s budget
(table build ≈ 2 s included). On a second set of 10 freshly drawn 16–18 move
scrambles it averaged 18.6 moves in 11.4 s.

## How it runs

```sh
node main.ts            # reads /input, writes /output
```

For local testing the directories can be overridden, as the kit's starter does:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Layout

- `main.ts` — the whole solver: cubie model, Kociemba coordinates, move and
  pruning tables, the two-phase search, and the driver.
- `LICENSE` — MIT.
