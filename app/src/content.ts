import { Platform } from "react-native";
import { CONTENT_BASE_URL } from "./config";
import { byNewest, themeOfCard } from "./mix";
import { cacheDeeper, cachePack, loadCachedPacks, loadDeeper, loadThemeIndex, localDate, storeThemeIndex } from "./storage";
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

const sameTheme = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Card types the app no longer shows (older packs still contain them). */
const RETIRED = new Set<Card["type"]>(["quiz"]);
const shows = (c: Card, today: string) => !RETIRED.has(c.type) && (!c.release || c.release <= today);

/**
 * The pack as the reader may see it today: cards with a later release date are held back,
 * and retired card types (quizzes) are left out.
 */
export function released(pack: Pack, today = localDate()): Pack {
  if (pack.cards.every((c) => shows(c, today))) return pack;
  return { ...pack, cards: pack.cards.filter((c) => shows(c, today)) };
}

/** Only the pack's cards on one theme. */
function onTheme(pack: Pack, theme: string): Pack {
  return { ...pack, cards: pack.cards.filter((c) => sameTheme(themeOfCard(c, pack) ?? "", theme)) };
}

/** Card id prefix for one theme's cards in a pack (newer packs put the theme's slug in ids). */
const slugify = (theme: string) =>
  theme
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const idPrefix = (pack: Pack, theme: string) => (pack.themes ? `${pack.date}-${slugify(theme)}-` : `${pack.date}-`);

/** Everything on one topic: its daily packs (newest first) and its go-deeper cards. */
export interface TopicContent {
  packs: Pack[];
  /** Go-deeper sets, newest first. */
  deeper: { date: string; cards: Card[] }[];
}

/**
 * Supplies packs newest-first, each as released today (see `released`). Cached packs show
 * instantly; the remote index is checked in the background, and older days load as the
 * reader scrolls toward the end.
 */
export class PackSource {
  private index: PackIndex | null = null;
  private themes: ThemeIndex | null = null;
  private delivered = new Set<string>();
  /** Every pack handed out, in full, so a new day can release more of it. */
  private full = new Map<string, Pack>();

  private give(pack: Pack): Pack {
    this.full.set(pack.date, pack);
    return released(pack);
  }

  /** A pack handed out earlier, as released today. */
  current(pack: Pack): Pack {
    return released(this.full.get(pack.date) ?? pack);
  }

  /** Packs cached before they carried every translation are fetched again, once. */
  private async upgraded(pack: Pack): Promise<Pack> {
    if (pack.translations || pack.date === "seed" || !CONTENT_BASE_URL) return pack;
    return (await this.fetchPack(pack.date, false)) ?? pack;
  }

  /** Packs available right away: cached ones, or the bundled seed. */
  async initial(): Promise<Pack[]> {
    const cached = Object.values(await loadCachedPacks()).sort((a, b) => b.date.localeCompare(a.date));
    const first = cached.length ? await Promise.all(cached.slice(0, 3).map((p) => this.upgraded(p))) : [seedPack];
    first.forEach((p) => this.delivered.add(p.date));
    return first.map((p) => this.give(p));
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
    return packs.map((p) => this.give(p));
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
      const pack = cached[date] ? await this.upgraded(cached[date]) : await this.fetchPack(date);
      this.delivered.add(date);
      if (pack) return this.give(pack);
    }
    if (!this.delivered.has("seed")) {
      this.delivered.add("seed");
      return this.give(seedPack);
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

  /** Topics in season today (Christmas, Easter…), from the topic index. */
  async seasonalThemes(): Promise<string[]> {
    const index = await this.themeIndex();
    const today = localDate();
    return (index?.seasons ?? []).filter((s) => s.from <= today && today <= s.to).flatMap((s) => s.themes);
  }

  /** Packs on this device: the ones on screen, the cached ones and the welcome pack, as released today. */
  private async local(loaded: Pack[]): Promise<Pack[]> {
    const byDate = new Map<string, Pack>();
    const cached = await Promise.all(Object.values(await loadCachedPacks()).map((p) => this.upgraded(p)));
    for (const p of [seedPack, ...cached, ...loaded]) byDate.set(p.date, p);
    return [...byDate.values()].map((p) => this.current(p));
  }

  /**
   * Every topic so far, most recent first: the published topic index, plus any
   * packs on this device it doesn't list (such as the welcome pack).
   */
  async topics(loaded: Pack[]): Promise<Topic[]> {
    const index = await this.themeIndex();
    const today = localDate();
    const topics: Topic[] = (index?.themes ?? []).map((t) => ({
      ...t,
      // Hide days not released yet (the index is built when a pack is made).
      dates: t.dates.filter((d) => d <= today),
      idPrefixes: t.idPrefixes ? [...t.idPrefixes] : undefined,
    }));
    for (const pack of await this.local(loaded)) {
      const counts = new Map<string, number>();
      for (const c of pack.cards) {
        const theme = themeOfCard(c, pack);
        if (theme) counts.set(theme, (counts.get(theme) ?? 0) + 1);
      }
      for (const [theme, n] of counts) {
        let t = topics.find((x) => sameTheme(x.theme, theme));
        if (!t) {
          t = { theme, slug: "", dates: [], cardCount: 0, deeperCount: 0, idPrefixes: [] };
          topics.push(t);
        }
        if (!t.dates.includes(pack.date)) {
          t.dates.push(pack.date);
          t.cardCount += n;
          const prefix = pack.date === "seed" ? "seed-" : idPrefix(pack, theme);
          if (t.idPrefixes && !t.idPrefixes.includes(prefix)) t.idPrefixes.push(prefix);
        }
      }
    }
    for (const t of topics) t.dates.sort((a, b) => byNewest({ date: a }, { date: b }));
    // In-season topics (Christmas, Easter…) lead the list, then the most recent.
    const seasonal = (await this.seasonalThemes()).map((s) => s.toLowerCase());
    const inSeason = (t: Topic) => (seasonal.includes(t.theme.toLowerCase()) ? 0 : 1);
    return topics
      .filter((t) => t.dates.length)
      .sort((a, b) => inSeason(a) - inSeason(b) || byNewest({ date: a.dates[0] }, { date: b.dates[0] }));
  }

  /**
   * Everything on one topic that can be reached: packs already loaded or cached, the
   * welcome pack, every day the topic index lists, and its go-deeper cards. Packs come back
   * holding only this topic's cards.
   */
  async topic(theme: string, loaded: Pack[]): Promise<TopicContent> {
    const index = await this.themeIndex();
    const entry = index?.themes.find((t) => sameTheme(t.theme, theme));
    const byDate = new Map<string, Pack>();
    for (const p of await this.local(loaded)) {
      const mine = onTheme(p, theme);
      if (mine.cards.length) byDate.set(p.date, mine);
    }
    const today = localDate();
    const listed = [
      ...(entry?.dates ?? []),
      ...(this.index?.packs ?? [])
        .filter((e) => (e.themes ?? [e.theme]).some((t) => sameTheme(t, theme)))
        .map((e) => e.date),
    ].filter((d) => d <= today);
    const missing = [...new Set(listed)].filter((d) => !byDate.has(d));
    const [fetched, deeper] = await Promise.all([
      Promise.all(missing.map((d) => this.fetchPack(d, false))),
      entry?.deeperCount ? this.deeper(entry.slug) : Promise.resolve(null),
    ]);
    for (const p of fetched) {
      if (!p) continue;
      const mine = onTheme(released(p), theme);
      if (mine.cards.length) byDate.set(p.date, mine);
    }
    const sets = (deeper?.sets ?? []).map((s) => ({ ...s, cards: s.cards.filter((c) => !RETIRED.has(c.type)) }));
    return { packs: [...byDate.values()].sort(byNewest), deeper: sets };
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
