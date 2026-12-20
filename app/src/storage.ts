import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Card, DeeperFile, Pack, ThemeIndex } from "./types";

const KEYS = {
  packs: "manna.packs.v1",
  saved: "manna.saved.v1",
  seen: "manna.seen.v2",
  seenV1: "manna.seen.v1",
  streak: "manna.streak.v1",
  themes: "manna.themes.v1",
  deeper: "manna.deeper.v1",
  translation: "manna.translation.v1",
};

async function read<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});

// --- Cached packs (so the feed works offline) ---------------------------------------
export const loadCachedPacks = () => read<Record<string, Pack>>(KEYS.packs, {});
export async function cachePack(pack: Pack) {
  const all = await loadCachedPacks();
  all[pack.date] = pack;
  // Keep the most recent 30 days on the device.
  const dates = Object.keys(all).sort().reverse();
  for (const d of dates.slice(30)) delete all[d];
  await write(KEYS.packs, all);
}

// --- Topic index and go-deeper cards (offline copies) -----------------------------------
export const loadThemeIndex = () => read<ThemeIndex | null>(KEYS.themes, null);
export const storeThemeIndex = (index: ThemeIndex) => write(KEYS.themes, index);

export const loadDeeper = () => read<Record<string, DeeperFile>>(KEYS.deeper, {});
export async function cacheDeeper(file: DeeperFile) {
  const all = await loadDeeper();
  all[file.slug] = file;
  // Keep the 20 topics opened most recently.
  const slugs = Object.keys(all).sort((a, b) => all[b].updatedAt.localeCompare(all[a].updatedAt));
  for (const s of slugs.slice(20)) delete all[s];
  await write(KEYS.deeper, all);
}

// --- Saved cards ------------------------------------------------------------------------
export const loadTranslation = () => read<string | null>(KEYS.translation, null);
export const storeTranslation = (code: string) => write(KEYS.translation, code);

export const loadSaved = () => read<Card[]>(KEYS.saved, []);
export const storeSaved = (cards: Card[]) => write(KEYS.saved, cards);

// --- Seen cards: id -> when it was last on screen (ms) ------------------------------------
export type SeenMap = Record<string, number>;

export async function loadSeen(): Promise<SeenMap> {
  const map = await read<SeenMap | null>(KEYS.seen, null);
  if (map) return map;
  // Older installs kept a bare list of ids.
  const ids = await read<string[]>(KEYS.seenV1, []);
  const now = Date.now();
  return Object.fromEntries(ids.map((id) => [id, now]));
}

export function storeSeen(seen: SeenMap) {
  const entries = Object.entries(seen);
  const kept = entries.length > 4000 ? entries.sort((a, b) => b[1] - a[1]).slice(0, 4000) : entries;
  return write(KEYS.seen, Object.fromEntries(kept));
}

// --- Daily streak -------------------------------------------------------------------------
export function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function touchStreak(): Promise<number> {
  const today = localDate();
  const yesterday = localDate(new Date(Date.now() - 86_400_000));
  const s = await read<{ last: string; count: number }>(KEYS.streak, { last: "", count: 0 });
  const next =
    s.last === today ? s : { last: today, count: s.last === yesterday ? s.count + 1 : 1 };
  await write(KEYS.streak, next);
  return next.count;
}
