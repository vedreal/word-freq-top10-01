# Notes

## Approach

- `main.ts` is the one-line shim `import './main.mjs';` suggested by the
  rules: locally (Node 24) running the whole program as `.ts` cost about
  85 ms per run more than the same code as `.mjs`, and even an empty
  `.ts` cost about 45 ms more than an empty `.mjs` (type-stripping).
  The shim keeps that fixed cost minimal; every entrant pays some of it.
- One pass over the raw bytes with a 0 sentinel appended, so the word
  scan needs no bounds check. Bytes below `a` are whitespace (the input
  alphabet is a-z plus space/tab/LF/CR).
- 1-3 letter words: direct counters in a flat `Int32Array(18278)`.
- 4-10 letter words: packed as a base-32 fraction
  `sum((c-96) / 32^(i+1))`. Exact in a double (50 bits), unique per
  word, and numeric order is exactly lexicographic order, including the
  prefix rule ("ab" < "aba"). Counted in a custom open-addressing
  table (`Float64Array` keys + `Int32Array` counts, linear probing,
  grow at 70% load), so no string is allocated per occurrence and the
  final top-10 scan only visits occupied slots.
- 11-20 letter words: a pair of such fractions in a second table
  (covers "constructor", 11 letters). Longer words: a `Map` keyed by
  the word itself. Equality is always the full word, never a hash
  alone, so crafted hash-collision pairs cannot merge.
- Hash: all 50 packed bits are folded and avalanched
  (`imul` + xor-shift). An earlier version that took low bits of a
  plain multiply clustered catastrophically (short words have zero low
  bits) and was several times slower on prose-like inputs.
- Top 10 is maintained by insertion into a sorted 10-entry list with a
  threshold guard, so most distinct words cost one comparison.

Variants measured and rejected: direct counters up to 4 letters
(475k-entry array, no net gain), reverse-Horner packing, object
(null-prototype) instead of Map for long words, larger/smaller initial
table capacity, inlining the hash.

## Correctness

- All 4 public kit examples match the reference byte for byte
  (ex1-brief, ex2-edges, ex3-few, p1-practice).
- Fuzz vs a Python `Counter` reference: 123 cases, 0 failures. Covers
  empty/whitespace-only input, no trailing whitespace, CRLF/CR/tab
  runs, ties at 10th place, all 18,278 words of 1-3 letters, prefix
  families (ab/aba/abaa/abab/abb), "constructor" and friends, length
  boundaries 3/4, 10/11, 20/21, 3,000-letter words sharing a
  2,999-letter prefix, and counts past 65,535 up to 131,074.

## Benchmarks (local, Node 24, shared/throttled CPU: relative only)

Fresh process per run, median of 9, order rotated. Nine cases: eight
synthetics mimicking the hidden-test descriptions in the rules
(1-2 letter skew, 38,400-way tie, 88k distinct, one-line 233k words,
Zipf prose, 7 distinct with huge counts, 3.8 MB long words, mixed
whitespace) plus the 1.37 MB practice example. Local Node startup is
about 90 ms (`.mjs`) to 135 ms (`.ts`) per run here, which dominates
the totals; the grader subtracts a null-entry control.

| program | total of per-case medians |
|---|---|
| naive `split(/\s+/)` + Map + full sort | 1766 ms |
| `match(/[a-z]+/g)` + Map + top-10 | 1487 ms |
| this entry (main.ts shim) | 1616 ms |
| this entry's code as plain `.mjs` | 1255 ms |

In-process compute only (same nine cases, median of 15-21, rotated):
this solver about 114 ms total, versus about 320 ms for the first
packed-table version before the hash-avalanche and direct-counter
fixes. Per case compute is roughly 2 ms (short-word skew) to 26 ms
(3.8 MB long-word case).
