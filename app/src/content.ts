import { Platform } from "react-native";
import { CONTENT_BASE_URL } from "./config";
import { byNewest } from "./mix";
import { cacheDeeper, cachePack, loadCachedPacks, loadDeeper, loadThemeIndex, storeThemeIndex } from "./storage";
import type { Card, DeeperFile, Pack, PackIndex, ThemeIndex, Topic } from "./types";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const seedPack = require("../assets/seed-pack.json") as Pack;

async function getJson<T>(url: string): Promise<T> {
  // In a browser a Cache-Control request header triggers a CORS preflight, which GitHub's raw host rejects.
  const res = await fetch(
    url,
    Platform.OS === "web" ? { cache: "no-cache" } : { headers: { "Cache-Control": "no-cache" } },
  );
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return (await res.json()) as T;
}

/**
 * Supplies packs newest-first. Cached packs show instantly; the remote index is checked
 * in the background, and older days load as the reader scrolls toward the end.
 */
const sameTheme = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Everything on one topic: its daily packs (newest first) and its go-deeper cards. */
export interface TopicContent {
  packs: Pack[];
  /** Go-deeper sets, newest first. */
  deeper: { date: string; cards: Card[] }[];
}

export class PackSource {
  private index: PackIndex | null = null;
  private themes: ThemeIndex | null = null;
  private delivered = new Set<string>();

  /** Packs available right away: cached ones, or the bundled seed. */
  async initial(): Promise<Pack[]> {
    const cached = Object.values(await loadCachedPacks()).sort((a, b) => b.date.localeCompare(a.date));
    const first = cached.length ? cached.slice(0, 2) : [seedPack];
    first.forEach((p) => this.delivered.add(p.date));
    return first;
  }

  /** Any packs newer than what is on screen (normally just today's). */
  async refresh(): Promise<Pack[]> {
    if (!CONTENT_BASE_URL) return [];
    try {
      this.index = await getJson<PackIndex>(`${CONTENT_BASE_URL}/index.json`);
    } catch {
      return [];
    }
    const newest = [...this.delivered].filter((d) => d !== "seed").sort().pop() ?? "";
    const fresh = this.index.packs.filter((p) => p.date > newest).slice(0, 2);
    const packs = (await Promise.all(fresh.map((p) => this.fetchPack(p.date)))).filter((p): p is Pack => !!p);
    // Real packs replace the bundled seed at the top; the seed moves to the end of the archive.
    if (packs.length) this.delivered.delete("seed");
    return packs;
  }

  /** The next older pack not yet shown, or null when the archive is exhausted. */
  async older(): Promise<Pack | null> {
    const cached = await loadCachedPacks();
    const candidates = [
      ...(this.index?.packs.map((p) => p.date) ?? []),
      ...Object.keys(cached),
    ]
      .filter((d) => !this.delivered.has(d))
      .sort()
      .reverse();
    for (const date of candidates) {
      const pack = cached[date] ?? (await this.fetchPack(date));
      if (pack) {
        this.delivered.add(date);
        return pack;
      }
      this.delivered.add(date);
    }
    if (!this.delivered.has("seed")) {
      this.delivered.add("seed");
      return seedPack;
    }
    return null;
  }

  /** The topic index (themes.json): fetched once per session, with an offline copy. */
  private async themeIndex(): Promise<ThemeIndex | null> {
    if (this.themes) return this.themes;
    if (CONTENT_BASE_URL) {
      try {
        this.themes = await getJson<ThemeIndex>(`${CONTENT_BASE_URL}/themes.json`);
        void storeThemeIndex(this.themes);
        return this.themes;
      } catch {
        // offline or not published yet: fall back to the saved copy
      }
    }
    return (this.themes = await loadThemeIndex());
  }

  /**
   * Every topic so far, most recent first: the published topic index, plus any
   * packs on this device it doesn't list (such as the welcome pack).
   */
  async topics(loaded: Pack[]): Promise<Topic[]> {
    const index = await this.themeIndex();
    const topics: Topic[] = (index?.themes ?? []).map((t) => ({ ...t, dates: [...t.dates] }));
    const local = [...loaded, ...Object.values(await loadCachedPacks()), seedPack];
    for (const p of local) {
      let t = topics.find((x) => sameTheme(x.theme, p.theme));
      if (!t) {
        t = { theme: p.theme, slug: "", dates: [], cardCount: 0, deeperCount: 0 };
        topics.push(t);
      }
      if (!t.dates.includes(p.date)) {
        t.dates.push(p.date);
        t.cardCount += p.cards.length;
      }
    }
    for (const t of topics) t.dates.sort((a, b) => byNewest({ date: a }, { date: b }));
    return topics.sort((a, b) => byNewest({ date: a.dates[0] }, { date: b.dates[0] }));
  }

  /**
   * Everything on one topic that can be reached: packs already loaded or cached, the
   * welcome pack, every day the topic index lists, and its go-deeper cards.
   */
  async topic(theme: string, loaded: Pack[]): Promise<TopicContent> {
    const index = await this.themeIndex();
    const entry = index?.themes.find((t) => sameTheme(t.theme, theme));
    const byDate = new Map<string, Pack>();
    for (const p of [...loaded, ...Object.values(await loadCachedPacks()), seedPack]) {
      if (sameTheme(p.theme, theme)) byDate.set(p.date, p);
    }
    const listed = [
      ...(entry?.dates ?? []),
      ...(this.index?.packs ?? []).filter((e) => sameTheme(e.theme, theme)).map((e) => e.date),
    ];
    const missing = [...new Set(listed)].filter((d) => !byDate.has(d));
    const [fetched, deeper] = await Promise.all([
      Promise.all(missing.map((d) => this.fetchPack(d, false))),
      entry?.deeperCount ? this.deeper(entry.slug) : Promise.resolve(null),
    ]);
    for (const p of fetched) if (p) byDate.set(p.date, p);
    return { packs: [...byDate.values()].sort(byNewest), deeper: deeper?.sets ?? [] };
  }

  private async deeper(slug: string): Promise<DeeperFile | null> {
    try {
      const file = await getJson<DeeperFile>(`${CONTENT_BASE_URL}/deeper/${slug}.json`);
      void cacheDeeper(file);
      return file;
    } catch {
      return (await loadDeeper())[slug] ?? null;
    }
  }

  private async fetchPack(date: string, deliver = true): Promise<Pack | null> {
    try {
      const pack = await getJson<Pack>(`${CONTENT_BASE_URL}/packs/${date}.json`);
      if (deliver) this.delivered.add(pack.date);
      await cachePack(pack);
      return pack;
    } catch {
      return null;
    }
  }
}
