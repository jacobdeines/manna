// Picks today's theme, passages and quotes so content doesn't repeat until its
// cooldown has passed. When everything is on cooldown, the least recently used
// items come back first, so the library cycles around naturally.

import fs from "node:fs";
import path from "node:path";

export interface History {
  passages: Record<string, string>; // ref -> last used date
  voices: Record<string, string>;
  themes: Record<string, string>;
  walk: { book: string; chapter: number };
  recentTitles: string[];
  lastGenerated?: string;
}

export function loadHistory(file: string, walkStart: { book: string; chapter: number }): History {
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as History;
  return { passages: {}, voices: {}, themes: {}, walk: { ...walkStart }, recentTitles: [] };
}

export function saveHistory(file: string, history: History): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(history, null, 2) + "\n");
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Small deterministic RNG so a re-run for the same date picks the same things. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Pick `n` keys. Items off cooldown are chosen at random (never-used ones first);
 * if there aren't enough, the least recently used items on cooldown fill the gap.
 */
export function pick(
  keys: string[],
  used: Record<string, string>,
  n: number,
  today: string,
  cooldownDays: number,
  rand: () => number,
  exclude: Set<string> = new Set(),
): string[] {
  const candidates = keys.filter((k) => !exclude.has(k));
  const neverUsed = shuffle(candidates.filter((k) => !used[k]), rand);
  const offCooldown = shuffle(
    candidates.filter((k) => used[k] && daysBetween(used[k], today) >= cooldownDays),
    rand,
  );
  const onCooldown = candidates
    .filter((k) => used[k] && daysBetween(used[k], today) < cooldownDays)
    .sort((a, b) => used[a].localeCompare(used[b]));
  return [...neverUsed, ...offCooldown, ...onCooldown].slice(0, n);
}

export function advanceWalk(
  walk: { book: string; chapter: number },
  books: [string, number][],
): { book: string; chapter: number } {
  const i = books.findIndex(([b]) => b === walk.book);
  const [, chapters] = books[i];
  if (walk.chapter < chapters) return { book: walk.book, chapter: walk.chapter + 1 };
  const [nextBook] = books[(i + 1) % books.length]; // after Revelation 22, back to Genesis 1
  return { book: nextBook, chapter: 1 };
}

/** Rough progress label for the chapter walk, e.g. "Mark 4 of 16". */
export function walkProgress(walk: { book: string; chapter: number }, books: [string, number][]): string {
  const entry = books.find(([b]) => b === walk.book);
  return `${walk.book} ${walk.chapter} of ${entry ? entry[1] : "?"}`;
}
