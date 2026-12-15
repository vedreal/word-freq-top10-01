// Fastest top-10 word frequency (Node 22, standard library only).
// main.ts is a one-line shim importing this file, so Node's TypeScript
// type-stripping never has to process the whole program.
//
// Input : the only file in /input (<id>.in), ASCII lowercase words a-z
//         separated by spaces, tabs, LFs and CRs (runs of them, possibly
//         at either end, possibly no trailing whitespace).
// Output: /output/<id>.out, up to 10 lines "<word> <count>", count
//         descending, ties in ascending lexicographic (byte) order, so a
//         tie at 10th place keeps the lexicographically smallest words.
//
// Method, one pass over the raw bytes (a 0 sentinel byte is appended so
// the word scan needs no bounds check):
//   - words of 1-3 letters: direct counters in a flat Int32Array;
//   - words of 4-10 letters: packed into a base-32 fraction
//     sum((c-96) / 32^(i+1)), exact in a double (50 bits), unique per
//     word, and numeric order equals lexicographic order (a word that
//     prefixes another is smaller). Counted in a custom open-addressing
//     table keyed by that number: no string is allocated per occurrence;
//   - words of 11-20 letters: two such fractions (letters 1-10, 11-20)
//     in a second table, compared as a pair;
//   - longer words: a Map keyed by the word itself.
// Equality is therefore always the full word, never a hash alone, and
// words like "constructor" count correctly. The hash mixes all packed
// bits with an avalanche step; taking low bits of a plain multiply
// would cluster badly (short words have zero low bits).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const argIn = process.argv[2];
let inPath, outPath;
if (argIn) {
  inPath = argIn;
  outPath = process.argv[3];
} else {
  const name = readdirSync('/input')[0];
  inPath = '/input/' + name;
  outPath = '/output/' + name.replace(/\.in$/, '.out');
}
const raw = readFileSync(inPath);
const n = raw.length;
const buf = Buffer.allocUnsafe(n + 1);
raw.copy(buf);
buf[n] = 0; // sentinel: stops the word scan at end of input

// Packed-word table (4-10 letters): key 0 = empty slot.
let cap = 1024;
while (cap * 6 < n && cap < 262144) cap *= 2;
let mask = cap - 1;
let keys = new Float64Array(cap);
let counts = new Int32Array(cap);
let touched = []; // occupied slots, for the final scan

// Direct counters for 1-3 letters: 26 + 26^2 + 26^3 slots.
const dcounts = new Int32Array(18278);
const dtouched = [];

// Second table for 11-20 letters, allocated on first use.
let cap2 = 4096, mask2 = cap2 - 1;
let keys2a = null, keys2b = null, counts2 = null, touched2 = null;

let longMap = null; // Map<string, number> for words over 20 letters
let text = null; // latin1 view of the input, built on the first such word

// Base-32 fraction weights 1/32, 1/32^2, ..., 1/32^10.
const SC = [0.03125, 0.0009765625, 3.0517578125e-5, 9.5367431640625e-7,
  2.9802322387695312e-8, 9.313225746154785e-10, 2.9103830456733704e-11,
  9.094947017729282e-13, 2.8421709430404007e-14, 8.881784197001252e-16];

function hashK(k) {
  const x = k * 1125899906842624; // k * 2^50, an exact integer
  let h = Math.imul((x >>> 0) ^ ((x / 4294967296) | 0), 2654435761);
  h ^= h >>> 16;
  return h;
}

function grow() {
  const oldKeys = keys, oldCounts = counts, oldTouched = touched;
  cap *= 2;
  mask = cap - 1;
  keys = new Float64Array(cap);
  counts = new Int32Array(cap);
  touched = [];
  for (let j = 0; j < oldTouched.length; j++) {
    const s = oldTouched[j];
    const k = oldKeys[s];
    let slot = hashK(k) & mask;
    while (keys[slot] !== 0) slot = (slot + 1) & mask;
    keys[slot] = k;
    counts[slot] = oldCounts[s];
    touched.push(slot);
  }
}

function grow2() {
  const oldA = keys2a, oldB = keys2b, oldCounts = counts2, oldTouched = touched2;
  cap2 *= 2;
  mask2 = cap2 - 1;
  keys2a = new Float64Array(cap2);
  keys2b = new Float64Array(cap2);
  counts2 = new Int32Array(cap2);
  touched2 = [];
  for (let j = 0; j < oldTouched.length; j++) {
    const s = oldTouched[j];
    const ka = oldA[s], kb = oldB[s];
    let slot = (hashK(ka) ^ Math.imul((kb * 4294967296) >>> 0, 2246822519)) & mask2;
    while (keys2a[slot] !== 0) slot = (slot + 1) & mask2;
    keys2a[slot] = ka;
    keys2b[slot] = kb;
    counts2[slot] = oldCounts[s];
    touched2.push(slot);
  }
}

let i = 0;
while (i < n) {
  if (buf[i] < 97) { i++; continue; } // whitespace: 9, 10, 13, 32
  const start = i;
  while (buf[i] > 96) i++; // sentinel stops this at end of input
  const len = i - start;

  if (len <= 3) {
    let idx;
    if (len === 1) idx = buf[start] - 97;
    else if (len === 2) idx = 26 + (buf[start] - 97) * 26 + buf[start + 1] - 97;
    else idx = 702 + (buf[start] - 97) * 676 + (buf[start + 1] - 97) * 26 + buf[start + 2] - 97;
    if (dcounts[idx] === 0) dtouched.push(idx);
    dcounts[idx]++;
    continue;
  }
  if (len > 20) {
    if (longMap === null) {
      longMap = new Map();
      text = buf.toString('latin1', 0, n); // exclude the sentinel byte
    }
    const w = text.slice(start, i);
    const c = longMap.get(w);
    longMap.set(w, c === undefined ? 1 : c + 1);
    continue;
  }
  let k = 0;
  const first = len < 10 ? len : 10;
  for (let j = 0; j < first; j++) k += (buf[start + j] - 96) * SC[j];
  if (len > 10) {
    let k2 = 0;
    for (let j = 10; j < len; j++) k2 += (buf[start + j] - 96) * SC[j - 10];
    if (keys2a === null) {
      keys2a = new Float64Array(cap2);
      keys2b = new Float64Array(cap2);
      counts2 = new Int32Array(cap2);
      touched2 = [];
    }
    let slot = (hashK(k) ^ Math.imul((k2 * 4294967296) >>> 0, 2246822519)) & mask2;
    for (;;) {
      const ek = keys2a[slot];
      if (ek === k && keys2b[slot] === k2) { counts2[slot]++; break; }
      if (ek === 0) {
        keys2a[slot] = k;
        keys2b[slot] = k2;
        counts2[slot] = 1;
        touched2.push(slot);
        if (touched2.length * 10 > cap2 * 7) grow2();
        break;
      }
      slot = (slot + 1) & mask2;
    }
    continue;
  }
  let slot = hashK(k) & mask;
  for (;;) {
    const ek = keys[slot];
    if (ek === k) { counts[slot]++; break; }
    if (ek === 0) {
      keys[slot] = k;
      counts[slot] = 1;
      touched.push(slot);
      if (touched.length * 10 > cap * 7) grow();
      break;
    }
    slot = (slot + 1) & mask;
  }
}

// Top 10, kept sorted: count descending, word ascending.
// tK/tK2: packed fractions (0 for a word held as a string), tS: word
// string (decoded lazily and cached), tC: count.
const tK = [], tK2 = [], tS = [], tC = [];

function decode(k) {
  let w = '';
  let x = k;
  while (x > 0) {
    x *= 32;
    const d = x | 0;
    w += String.fromCharCode(96 + d);
    x -= d;
  }
  return w;
}

function wordOf(k, k2, s) {
  return s !== null ? s : decode(k) + (k2 ? decode(k2) : '');
}

// Is candidate (k, k2, s, c) strictly before entry j in answer order?
function before(k, k2, s, c, j) {
  if (c !== tC[j]) return c > tC[j];
  if (s === null && tS[j] === null) {
    if (k !== tK[j]) return k < tK[j]; // numeric order = lexicographic
    return k2 < tK2[j];
  }
  const ws = wordOf(k, k2, s);
  let es = tS[j];
  if (es === null) es = tS[j] = wordOf(tK[j], tK2[j], null);
  return ws < es;
}

function consider(k, k2, s, c) {
  const m = tC.length;
  if (m === 10 && !before(k, k2, s, c, 9)) return;
  let j = m < 10 ? m : 9;
  while (j > 0 && before(k, k2, s, c, j - 1)) {
    tK[j] = tK[j - 1];
    tK2[j] = tK2[j - 1];
    tS[j] = tS[j - 1];
    tC[j] = tC[j - 1];
    j--;
  }
  tK[j] = k;
  tK2[j] = k2;
  tS[j] = s;
  tC[j] = c;
}

for (let j = 0; j < touched.length; j++) {
  const slot = touched[j];
  const c = counts[slot];
  if (tC.length < 10 || c >= tC[9]) consider(keys[slot], 0, null, c);
}
if (touched2 !== null) {
  for (let j = 0; j < touched2.length; j++) {
    const slot = touched2[j];
    const c = counts2[slot];
    if (tC.length < 10 || c >= tC[9]) consider(keys2a[slot], keys2b[slot], null, c);
  }
}
for (let j = 0; j < dtouched.length; j++) {
  const idx = dtouched[j];
  let w;
  if (idx < 26) w = String.fromCharCode(97 + idx);
  else if (idx < 702) {
    const x = idx - 26;
    w = String.fromCharCode(97 + ((x / 26) | 0), 97 + (x % 26));
  } else {
    const x = idx - 702;
    w = String.fromCharCode(97 + ((x / 676) | 0), 97 + (((x / 26) | 0) % 26), 97 + (x % 26));
  }
  consider(0, 0, w, dcounts[idx]);
}
if (longMap !== null) {
  for (const [w, c] of longMap) consider(0, 0, w, c);
}

let out = '';
for (let j = 0; j < tC.length; j++) {
  out += wordOf(tK[j], tK2[j], tS[j]) + ' ' + tC[j] + '\n';
}
writeFileSync(outPath, out);
