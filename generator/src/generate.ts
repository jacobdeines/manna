// Builds one day's content pack:  npm run generate -- [--date 2026-12-06] [--force] [--dry-run]
//
// 1. Picks a theme, passages, historic quotes and the next chapter of the Bible walk,
//    skipping anything still on cooldown (see rotation.ts).
// 2. Fetches the real scripture text (bible.helloao.org), in every translation the app offers.
// 3. Asks Claude for explainers, background, word studies, reflections and a devotional.
// 4. Writes content/packs/<date>.json, updates content/index.json and content/state/history.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPassage, findVerse, numbered, readingText, verseRef, type Passage } from "./bible.js";
import {
  ContentWriter,
  PASSAGE_EXTRAS,
  type Backend,
  type DayCards,
  type DeeperCards,
  type PassageCards,
  type PassageExtra,
  type WalkSummary,
} from "./claude.js";
import { activeSeasons, upcomingWindows, type Season } from "./seasons.js";
import { translatePack, addTranslations } from "./translate.js";
import { advanceWalk, loadHistory, pick, saveHistory, seededRandom, walkProgress } from "./rotation.js";
import type { Card, DeeperFile, Pack, PackIndex, ThemeIndex } from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
// Dry runs write to a scratch folder so placeholder packs never get published.
// --content-dir points a run elsewhere (the workflow's test runs use a scratch copy).
const contentDirArg = process.argv.indexOf("--content-dir");
const contentDir =
  contentDirArg >= 0
    ? path.resolve(process.argv[contentDirArg + 1])
    : process.argv.includes("--dry-run")
      ? path.join(root, ".dry-run")
      : path.resolve(root, "..", "content");

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;

const config = readJson<{
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  backend?: Backend;
  translation: string;
  tradition: string;
  timezone?: string;
  themesPerPack?: number;
  catalogPassagesPerTheme?: number;
  aiSuggestedPassagesPerTheme?: number;
  /** Extra cards per passage (background, word study, reflection), cycling: [2, 1] alternates. */
  extrasPerPassage?: number[];
  /** Days a pack is spread over when EVERY_N_DAYS isn't set (the workflow sets it). */
  releaseOverDays?: number;
  voicesPerDay: number;
  cooldownDays: { passage: number; voice: number; theme: number; seasonalTheme?: number };
  chapterWalk: { enabled: boolean; start: { book: string; chapter: number } };
  deeper?: { enabled: boolean; passages: number; themesPerPack?: number };
  recentTitlesForPrompt: number;
  packsInIndex: number;
}>(path.join(root, "config.json"));
const themes = readJson<string[]>(path.join(root, "data", "themes.json"));
const seasons = readJson<Season[]>(path.join(root, "data", "seasons.json"));
const catalog = readJson<string[]>(path.join(root, "data", "passages.json"));
const voices = readJson<{ id: string; quote: string; author: string; work: string; year?: string }[]>(
  path.join(root, "data", "voices.json"),
);
const books = readJson<[string, number][]>(path.join(root, "data", "books.json"));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}

/** Stand-in for Claude so the pipeline can be tested without an API key. */
class DryRunWriter {
  async passageCards(a: { ref: string; numberedText: string }): Promise<PassageCards> {
    const firstKey = /\[(\d+:\d+)\]/.exec(a.numberedText)?.[1] ?? "1:1";
    return {
      spotlightVerse: firstKey,
      hook: "Dry run kicker",
      explainer: { title: `About ${a.ref}`, body: "Placeholder explainer (dry run)." },
      context: { title: "Did you know?", body: "Placeholder background (dry run)." },
      wordStudy: {
        englishWord: "word",
        original: "λόγος",
        transliteration: "logos",
        language: "Greek",
        strongs: "G3056",
        meaning: "word, message",
        body: "Placeholder word study (dry run).",
      },
      reflect: "Placeholder reflection question?",
    };
  }
  async dayCards(a: { themes: string[]; passages: { ref: string }[]; voices: { id: string }[] }): Promise<DayCards> {
    return {
      devotional: {
        ref: a.passages[0].ref,
        title: "Placeholder devotional",
        body: "Dry run devotional body.",
        application: "Dry run application.",
        prayer: "Dry run prayer.",
      },
      voiceNotes: a.voices.map((v, i) => ({ id: v.id, theme: a.themes[i % a.themes.length], note: "Dry run note." })),
    };
  }
  async walkSummary(a: { numberedText: string }): Promise<WalkSummary> {
    const firstKey = /\[(\d+:\d+)\]/.exec(a.numberedText)?.[1] ?? "1:1";
    return { title: "Placeholder chapter", summary: "Dry run summary.", keyVerse: firstKey, takeaway: "Dry run." };
  }
  async suggestPassages(): Promise<{ suggestions: { ref: string; why: string }[] }> {
    const refs = ["Isaiah 26:3-4", "Psalm 46:1-3", "Colossians 3:12-15", "Micah 6:6-8"];
    return { suggestions: refs.map((ref) => ({ ref, why: "dry run" })) };
  }
  async threadPassages(): Promise<{ suggestions: { ref: string; why: string }[] }> {
    const refs = ["Genesis 28:15-17", "Psalm 139:7-12", "Isaiah 43:1-3", "Romans 8:35-39", "1 John 4:9-12"];
    return { suggestions: refs.map((ref) => ({ ref, why: "dry run" })) };
  }
  async deeperCards(a: { passages: { ref: string; numberedText: string }[] }): Promise<DeeperCards> {
    return {
      overview: { title: "Placeholder overview", body: "Dry run: the theme across Scripture." },
      passages: a.passages.map((p) => ({
        ref: p.ref,
        spotlightVerse: /\[(\d+:\d+)\]/.exec(p.numberedText)?.[1] ?? "1:1",
        title: `What ${p.ref} adds`,
        body: "Placeholder (dry run).",
      })),
      reflect: "Placeholder deeper reflection?",
    };
  }
}

/** File-name form of a theme: "God's love" -> "gods-love". The app reads it from themes.json. */
/** Which passage a reference points at: exact match first, then the same book and chapter. */
export function passageIndexFor(ref: string, refs: string[]): number {
  const norm = (r: string) => r.toLowerCase().replace(/\s+/g, " ").trim();
  const exact = refs.findIndex((r) => norm(r) === norm(ref));
  if (exact >= 0) return exact;
  const chapter = (r: string) => norm(r).replace(/^psalms\b/, "psalm").split(":")[0];
  return refs.findIndex((r) => chapter(r) === chapter(ref));
}

export const slugify = (theme: string) =>
  theme
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Book names as bible-api and readers expect them ("Psalms 23" reads better as "Psalm 23"). */
const chapterRef = (book: string, chapter: number) => `${book === "Psalms" ? "Psalm" : book} ${chapter}`;

const sameRef = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * "Go deeper" cards for today's theme: a few passages that trace it through the Bible,
 * an overview and a reflection. They are shown only when a reader opens the topic.
 */
async function buildDeeper(args: {
  writer: ContentWriter | DryRunWriter;
  theme: string;
  date: string;
  count: number;
  /** Passages to leave out: today's, recent ones and earlier deeper sets. */
  avoid: string[];
  recentTitles: string[];
}): Promise<{ cards: Card[]; refs: string[] } | null> {
  const { writer, theme, date, avoid } = args;
  const { suggestions } = await writer.threadPassages({ theme, count: args.count, avoid });
  const passages: Passage[] = [];
  for (const s of suggestions) {
    if (passages.length >= args.count) break;
    if (avoid.some((a) => sameRef(a, s.ref)) || passages.some((p) => sameRef(p.ref, s.ref))) continue;
    try {
      const p = await fetchPassage(s.ref, config.translation);
      if (p.verses.length >= 2 && p.verses.length <= 20) passages.push(p);
    } catch {
      console.warn(`Skipping deeper passage that didn't resolve: ${s.ref}`);
    }
  }
  if (passages.length < 2) {
    console.warn("Too few deeper passages resolved; skipping deeper cards today.");
    return null;
  }

  const d = await writer.deeperCards({
    theme,
    translation: passages[0].translation,
    passages: passages.map((p) => ({ ref: p.ref, numberedText: numbered(p) })),
    recentTitles: args.recentTitles,
  });

  let n = 0;
  const id = (type: string) => `${date}-${slugify(theme)}-deeper-${type}-${++n}`;
  const cards: Card[] = [
    {
      id: id("context"),
      ai: true,
      type: "context",
      label: "Across Scripture",
      ref: passages.map((p) => p.ref).join(" · "),
      ...d.overview,
      group: `deeper:${date}`,
    },
  ];
  passages.forEach((p, i) => {
    const written = d.passages.find((x) => sameRef(x.ref, p.ref)) ?? d.passages[i];
    if (!written) return;
    const spot = findVerse(p, written.spotlightVerse) ?? p.verses[0];
    const group = `deeper:${p.ref}`;
    cards.push(
      { id: id("verse"), ai: false, type: "verse", ref: verseRef(spot), text: spot.text, translation: p.translation, group },
      {
        id: id("explainer"),
        ai: true,
        type: "explainer",
        ref: p.ref,
        title: written.title,
        body: written.body,
        passageText: readingText(p),
        translation: p.translation,
        group,
      },
    );
  });
  cards.push({ id: id("reflect"), ai: true, type: "reflect", prompt: d.reflect, group: `deeper:${date}` });
  await addTranslations(cards, passages[0].translation);
  return { cards, refs: passages.map((p) => p.ref) };
}

async function backfillTranslations() {
  const files: string[] = [];
  const packsDir = path.join(contentDir, "packs");
  if (fs.existsSync(packsDir)) files.push(...fs.readdirSync(packsDir).filter((f) => f.endsWith(".json")).map((f) => path.join(packsDir, f)));
  const extra = arg("pack-file");
  if (extra) files.push(path.resolve(extra));
  for (const file of files) {
    const pack = readJson<Pack>(file);
    const n = await translatePack(pack);
    fs.writeFileSync(file, JSON.stringify(pack, null, 2) + "\n");
    console.log(`${path.basename(file)}: ${n} cards updated (${pack.translations?.join(", ")})`);
  }
  const deeperDir = path.join(contentDir, "deeper");
  for (const f of fs.existsSync(deeperDir) ? fs.readdirSync(deeperDir).filter((x) => x.endsWith(".json")) : []) {
    const file = path.join(deeperDir, f);
    const deeper = readJson<DeeperFile>(file);
    let n = 0;
    for (const set of deeper.sets) {
      const base = set.cards.find((c) => c.type === "verse" || c.type === "explainer");
      n += await addTranslations(set.cards, base && "translation" in base ? base.translation : "WEB");
    }
    fs.writeFileSync(file, JSON.stringify(deeper, null, 2) + "\n");
    console.log(`deeper/${f}: ${n} cards updated`);
  }
}

/** The theme a card belongs to: its own, or (older packs) its pack's. Undefined for theme-less cards. */
function themeOfCard(card: Card, pack: Pack): string | undefined {
  return card.theme ?? (pack.themes ? undefined : pack.theme);
}

/** Rebuilds themes.json from every pack and deeper file on disk. */
function writeThemeIndex(dir: string, date: string) {
  const byTheme = new Map<string, ThemeIndex["themes"][number]>();
  const entryFor = (theme: string) => {
    const slug = slugify(theme);
    let e = byTheme.get(slug);
    if (!e) {
      e = { theme, slug, dates: [], cardCount: 0, deeperCount: 0, idPrefixes: [] };
      byTheme.set(slug, e);
    }
    return e;
  };
  const packsDir = path.join(dir, "packs");
  const files = fs.existsSync(packsDir) ? fs.readdirSync(packsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)) : [];
  for (const f of files) {
    const pack = readJson<Pack>(path.join(packsDir, f));
    const counts = new Map<string, number>();
    for (const c of pack.cards) {
      const t = themeOfCard(c, pack);
      // Older packs have quizzes; the app no longer shows them.
      if (t && c.type !== "quiz") counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    for (const [theme, n] of counts) {
      const e = entryFor(theme);
      if (!e.dates.includes(pack.date)) e.dates.push(pack.date);
      e.cardCount += n;
      // Newer packs prefix card ids with the theme's slug; older ones (one theme a day) only the date.
      e.idPrefixes!.push(pack.themes ? `${pack.date}-${e.slug}-` : `${pack.date}-`);
    }
  }
  for (const entry of byTheme.values()) {
    entry.dates.sort().reverse();
    const deeperFile = path.join(dir, "deeper", `${entry.slug}.json`);
    if (fs.existsSync(deeperFile)) {
      const file = readJson<DeeperFile>(deeperFile);
      entry.deeperCount = file.sets.reduce((sum, s) => sum + s.cards.filter((c) => c.type !== "quiz").length, 0);
      for (const set of file.sets) {
        // Deeper card ids: "<date>-<slug>-deeper-…" (newer) or "<date>-deeper-…" (older).
        const prefix = set.cards.some((c) => c.id.startsWith(`${set.date}-${entry.slug}-`))
          ? `${set.date}-${entry.slug}-`
          : `${set.date}-deeper-`;
        if (!entry.idPrefixes!.some((p) => prefix.startsWith(p))) entry.idPrefixes!.push(prefix);
      }
    }
  }
  const index: ThemeIndex = {
    updatedAt: new Date().toISOString(),
    themes: [...byTheme.values()].sort((a, b) => b.dates[0].localeCompare(a.dates[0])),
    // The app favors in-season topics in the feed and the Topics list.
    seasons: upcomingWindows(seasons, date).map(({ id, name, from, to, themes }) => ({ id, name, from, to, themes })),
  };
  fs.writeFileSync(path.join(dir, "themes.json"), JSON.stringify(index, null, 2) + "\n");
  return index.themes.length;
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function shuffled<T>(items: T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function main() {
  // --reindex only rebuilds themes.json from the packs and deeper files on disk.
  const date = arg("date") ?? todayIn(config.timezone ?? "America/New_York");
  // --add-translations fills every translation into the packs and go-deeper sets on disk
  // (and any --pack-file, such as the app's welcome pack), then stops.
  if (flag("add-translations")) {
    await backfillTranslations();
    return;
  }
  if (flag("reindex")) {
    console.log(`themes.json lists ${writeThemeIndex(contentDir, date)} themes`);
    return;
  }
  const dryRun = flag("dry-run");
  const packFile = path.join(contentDir, "packs", `${date}.json`);
  const historyFile = path.join(contentDir, "state", "history.json");
  const indexFile = path.join(contentDir, "index.json");

  if (fs.existsSync(packFile) && !flag("force")) {
    console.log(`Pack for ${date} already exists; use --force to regenerate.`);
    return;
  }

  const history = loadHistory(historyFile, config.chapterWalk.start);
  const rand = seededRandom(date);
  const writer = dryRun
    ? new DryRunWriter()
    : new ContentWriter({
        model: config.model,
        effort: config.effort,
        tradition: config.tradition,
        // --backend api|claude-code overrides config.json for one run.
        backend: (arg("backend") as Backend | undefined) ?? config.backend ?? "claude-code",
      });
  const recentTitles = history.recentTitles.slice(-config.recentTitlesForPrompt);

  // --- Choose today's material -------------------------------------------------
  // Each pack covers a few themes, each with a couple of passages, so the feed changes
  // subject often. Catalog passages are general; the model-suggested ones fit their theme.
  // In a church season or near a holiday, one theme slot (every slot on the days around the
  // holiday itself) goes to the season's themes, and those themes draw on the season's passages.
  const slots = config.themesPerPack ?? 1;
  const inSeason = activeSeasons(seasons, date);
  const seasonFor = new Map<string, Season>();
  for (const { season, themes: fitting } of inSeason) for (const t of fitting) if (!seasonFor.has(t)) seasonFor.set(t, season);
  const seasonalSlots = inSeason.length === 0 ? 0 : inSeason.some((s) => s.peak) ? slots : Math.min(1, slots);
  const seasonalThemes = pick([...seasonFor.keys()], history.themes, seasonalSlots, date, config.cooldownDays.seasonalTheme ?? 6, rand);
  const todaysThemes = [
    ...seasonalThemes,
    ...pick(themes, history.themes, slots - seasonalThemes.length, date, config.cooldownDays.theme, rand, new Set(seasonalThemes)),
  ];
  const occasion = inSeason.length
    ? `Season: ${inSeason.map((s) => s.season.name).join(" and ")} (today is ${date}). Let the season shape the writing where it fits naturally; don't force it.`
    : undefined;
  if (inSeason.length) console.log(`In season: ${inSeason.map((s) => `${s.season.name}${s.peak ? " (peak)" : ""}`).join(", ")}`);
  const perTheme = config.catalogPassagesPerTheme ?? 1;
  const catalogRefs: string[] = [];
  const offCooldown = (refs: string[]) =>
    refs.filter((r) => !history.passages[r] || Date.parse(date) - Date.parse(history.passages[r]) >= config.cooldownDays.passage * 86_400_000);
  for (const theme of todaysThemes) {
    const season = seasonFor.get(theme);
    // A seasonal theme uses its own passages; once those are used this season, others from
    // the same season; only then does a passage come back.
    const own = season?.themes[theme];
    const pool = !own
      ? catalog
      : offCooldown(own).length
        ? own
        : offCooldown(Object.values(season!.themes).flat()).length
          ? [...new Set(Object.values(season!.themes).flat())]
          : own;
    catalogRefs.push(
      ...pick(pool, history.passages, perTheme, date, config.cooldownDays.passage, rand, new Set(catalogRefs)),
    );
  }
  const todaysVoices = pick(
    voices.map((v) => v.id),
    history.voices,
    config.voicesPerDay,
    date,
    config.cooldownDays.voice,
    rand,
  ).map((id) => voices.find((v) => v.id === id)!);

  console.log(`Date ${date} · themes ${todaysThemes.map((t) => `"${t}"`).join(", ")} · catalog passages: ${catalogRefs.join(", ")}`);

  /** Today's passages, each with the theme it serves. */
  const chosen: { passage: Passage; theme: string }[] = [];
  for (const [i, theme] of todaysThemes.entries()) {
    for (const ref of catalogRefs.slice(i * perTheme, (i + 1) * perTheme)) {
      chosen.push({ passage: await fetchPassage(ref, config.translation), theme });
    }
  }

  // A model-suggested passage per theme widens the pool beyond the catalog. Every suggestion
  // is checked against the real text and against the cooldown before it is used.
  const aiPerTheme = config.aiSuggestedPassagesPerTheme ?? 1;
  if (aiPerTheme > 0) {
    const recentlyUsed = Object.entries(history.passages)
      .filter(([, d]) => Date.parse(date) - Date.parse(d) < config.cooldownDays.passage * 86_400_000)
      .map(([r]) => r);
    for (const theme of todaysThemes) {
      const avoid = [...new Set([...recentlyUsed, ...chosen.map((c) => c.passage.ref)])];
      try {
        const { suggestions } = await writer.suggestPassages({ theme, avoid, occasion });
        let added = 0;
        for (const s of suggestions) {
          if (added >= aiPerTheme) break;
          if (avoid.some((a) => sameRef(a, s.ref)) || chosen.some((c) => sameRef(c.passage.ref, s.ref))) continue;
          try {
            const p = await fetchPassage(s.ref, config.translation);
            if (p.verses.length < 2 || p.verses.length > 20) continue;
            chosen.push({ passage: p, theme });
            added++;
            console.log(`Model-suggested passage for "${theme}": ${p.ref}`);
          } catch {
            console.warn(`Skipping suggested passage that didn't resolve: ${s.ref}`);
          }
        }
      } catch (err) {
        console.warn(`Passage suggestion failed for "${theme}"; continuing without it.`, err);
      }
    }
  }
  // Keep each theme's passages together, in theme order.
  chosen.sort((x, y) => todaysThemes.indexOf(x.theme) - todaysThemes.indexOf(y.theme));
  const passages = chosen.map((c) => c.passage);

  // Every passage gets its verse and explainer; the extra cards rotate, so passages don't all
  // run through the same sequence. Across a pack, each kind of extra comes up at least once.
  const extraCounts = config.extrasPerPassage?.length ? config.extrasPerPassage : [2, 1];
  const extraCycle = shuffled(PASSAGE_EXTRAS, rand);
  let cursor = 0;
  // Counts alternate within each theme, offset per theme, so each release day gets a mix.
  const placeInTheme = chosen.map((c, i) => chosen.slice(0, i).filter((x) => x.theme === c.theme).length);
  const extrasFor: PassageExtra[][] = chosen.map((c, i) => {
    const slot = placeInTheme[i] + todaysThemes.indexOf(c.theme);
    const k = Math.min(extraCounts[slot % extraCounts.length], PASSAGE_EXTRAS.length);
    const out: PassageExtra[] = [];
    while (out.length < k) {
      const e = extraCycle[cursor++ % extraCycle.length];
      if (!out.includes(e)) out.push(e);
    }
    return out;
  });

  const walkRef = chapterRef(history.walk.book, history.walk.chapter);
  const walkPassage = config.chapterWalk.enabled ? await fetchPassage(walkRef, config.translation) : undefined;

  // --- Write the cards (calls run in parallel) -----------------------------------
  const [passageResults, day, walk] = await Promise.all([
    Promise.all(
      chosen.map(({ passage: p, theme }, i) =>
        writer.passageCards({
          theme,
          occasion,
          ref: p.ref,
          translation: p.translation,
          numberedText: numbered(p),
          recentTitles,
          extras: extrasFor[i],
        }),
      ),
    ),
    writer.dayCards({
      themes: todaysThemes,
      occasion,
      passages: passages.map((p) => ({ ref: p.ref, text: readingText(p) })),
      voices: todaysVoices,
      recentTitles,
    }),
    walkPassage
      ? writer.walkSummary({ ref: walkPassage.ref, translation: walkPassage.translation, numberedText: numbered(walkPassage) })
      : Promise.resolve(undefined),
  ]);

  // --- Assemble -------------------------------------------------------------------
  let n = 0;
  // Card ids carry the theme's slug, so the app can tell each theme's cards apart.
  const id = (type: string, theme?: string) => (theme ? `${date}-${slugify(theme)}-${type}-${++n}` : `${date}-${type}-${++n}`);

  const perPassage: Card[][] = chosen.map(({ passage: p, theme }, i) => {
    const r = passageResults[i];
    const wanted = new Set(extrasFor[i]);
    const spot = findVerse(p, r.spotlightVerse) ?? p.verses[0];
    const cards: Card[] = [
      { id: id("verse", theme), ai: false, type: "verse", ref: verseRef(spot), text: spot.text, translation: p.translation, kicker: r.hook },
      {
        id: id("explainer", theme),
        ai: true,
        type: "explainer",
        ref: p.ref,
        title: r.explainer.title,
        body: r.explainer.body,
        passageText: readingText(p),
        translation: p.translation,
      },
    ];
    for (const e of extrasFor[i]) {
      if (!wanted.has(e)) continue;
      if (e === "context" && r.context) {
        cards.push({ id: id("context", theme), ai: true, type: "context", ref: p.ref, ...r.context });
      } else if (e === "wordStudy" && r.wordStudy) {
        cards.push({
          id: id("wordstudy", theme),
          ai: true,
          type: "wordstudy",
          ref: p.ref,
          ...r.wordStudy,
          strongs: r.wordStudy.strongs || undefined,
        });
      } else if (e === "reflect" && r.reflect) {
        cards.push({ id: id("reflect", theme), ai: true, type: "reflect", ref: p.ref, prompt: r.reflect });
      }
    }
    // The app's mixed feed keeps a passage's cards together, in this order.
    return cards.map((c) => ({ ...c, group: p.ref, theme }));
  });

  // The devotional is built on one of today's passages: it closes that passage's group, so it
  // always comes after the passage itself (here and in the app's mixed feed).
  const singles: Card[] = [];
  const devotionalHome = passageIndexFor(day.devotional.ref, passages.map((p) => p.ref));
  const devotionalTheme = devotionalHome >= 0 ? chosen[devotionalHome].theme : todaysThemes[0];
  const devotional: Card = {
    id: id("devotional", devotionalTheme),
    ai: true,
    type: "devotional",
    ...day.devotional,
    theme: devotionalTheme,
  };
  if (devotionalHome >= 0) perPassage[devotionalHome].push({ ...devotional, group: passages[devotionalHome].ref });
  else singles.push(devotional);

  if (walk && walkPassage) {
    const key = findVerse(walkPassage, walk.keyVerse) ?? walkPassage.verses[0];
    singles.push({
      id: id("walk"),
      ai: true,
      type: "walk",
      ref: walkPassage.ref,
      title: walk.title,
      summary: walk.summary,
      keyVerse: { ref: verseRef(key), text: key.text },
      takeaway: walk.takeaway,
      progress: walkProgress(history.walk, books),
    });
  }
  todaysVoices.forEach((v, i) => {
    const note = day.voiceNotes.find((x) => x.id === v.id);
    const theme = todaysThemes.find((t) => note && sameRef(t, note.theme)) ?? todaysThemes[i % todaysThemes.length];
    singles.push({
      id: id("voice", theme),
      ai: false,
      type: "voice",
      voiceId: v.id,
      quote: v.quote,
      author: v.author,
      work: v.work,
      year: v.year,
      note: note?.note,
      theme,
    });
  });

  // --- Spread the pack over the days until the next one ----------------------------
  // The nightly job runs every EVERY_N_DAYS days; each pack releases part of itself on each of
  // those days, so something new turns up every morning. Each day gets a passage from every
  // theme, plus a share of the quotes and the chapter walk.
  const spread = Math.max(1, Math.min(7, Number(process.env.EVERY_N_DAYS ?? config.releaseOverDays ?? 1) || 1));
  const days: { groups: Card[][]; singles: Card[] }[] = Array.from({ length: spread }, () => ({ groups: [], singles: [] }));
  const seenInTheme = new Map<string, number>();
  perPassage.forEach((group, i) => {
    const theme = chosen[i].theme;
    const k = seenInTheme.get(theme) ?? 0;
    seenInTheme.set(theme, k + 1);
    days[k % spread].groups.push(group);
  });
  // Single cards go to whichever day is lightest so far (counting screens: a devotional is 4).
  const screens = (c: Card) => (c.type === "devotional" ? 4 : c.type === "explainer" ? 2 : 1);
  const load = (d: (typeof days)[number]) =>
    d.groups.flat().reduce((sum, c) => sum + screens(c), 0) + d.singles.reduce((sum, c) => sum + screens(c), 0);
  for (const card of singles) {
    const lightest = days.reduce((best, d) => (load(d) < load(best) ? d : best), days[0]);
    lightest.singles.push(card);
  }

  // Within a day: whole passage groups, alternating themes, with the single cards between them.
  const cards: Card[] = [];
  days.forEach((d, dayIndex) => {
    const release = dayIndex > 0 ? addDays(date, dayIndex) : undefined;
    const run: Card[] = [];
    const gap = Math.max(1, Math.ceil(d.groups.length / (d.singles.length + 1)));
    let s = 0;
    d.groups.forEach((g, gi) => {
      run.push(...g);
      if ((gi + 1) % gap === 0 && s < d.singles.length) run.push(d.singles[s++]);
    });
    run.push(...d.singles.slice(s));
    cards.push(...run.map((c) => (release ? { ...c, release } : c)));
  });

  const pack: Pack = {
    version: 1,
    date,
    theme: todaysThemes.join(" & "),
    themes: todaysThemes,
    generatedAt: new Date().toISOString(),
    model: dryRun ? "dry-run" : config.model,
    translation: config.translation.toUpperCase(),
    cards,
  };

  // Every translation a reader can pick, for each verse and passage.
  await translatePack(pack);

  // --- Save -----------------------------------------------------------------------
  fs.mkdirSync(path.dirname(packFile), { recursive: true });
  fs.writeFileSync(packFile, JSON.stringify(pack, null, 2) + "\n");

  const index: PackIndex = fs.existsSync(indexFile)
    ? readJson<PackIndex>(indexFile)
    : { updatedAt: "", packs: [] };
  index.packs = [
    { date, theme: pack.theme, themes: todaysThemes, cardCount: cards.length },
    ...index.packs.filter((p) => p.date !== date),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, config.packsInIndex);
  index.updatedAt = new Date().toISOString();
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2) + "\n");

  // --- Go deeper: extra cards for a theme, shown when a reader opens the topic ---------
  // Optional: if anything fails here, today's pack is still published. To save calls, only
  // some of today's themes get a set: the ones with the fewest sets so far.
  const deeperRefs: string[] = [];
  if (config.deeper?.enabled) {
    const setsFor = (theme: string) => {
      const f = path.join(contentDir, "deeper", `${slugify(theme)}.json`);
      return fs.existsSync(f) ? readJson<DeeperFile>(f).sets.length : 0;
    };
    const deeperThemes = [...todaysThemes]
      .sort((a, b) => setsFor(a) - setsFor(b))
      .slice(0, Math.max(0, config.deeper.themesPerPack ?? todaysThemes.length));
    for (const theme of deeperThemes) {
      const slug = slugify(theme);
      const deeperFile = path.join(contentDir, "deeper", `${slug}.json`);
      const existing: DeeperFile = fs.existsSync(deeperFile)
        ? readJson<DeeperFile>(deeperFile)
        : { theme, slug, updatedAt: "", sets: [] };
      const earlier = existing.sets
        .filter((s) => s.date !== date)
        .flatMap((s) => s.cards.flatMap((c) => (c.type === "explainer" ? [c.ref] : [])));
      const recent = Object.entries(history.passages)
        .filter(([, d]) => Date.parse(date) - Date.parse(d) < config.cooldownDays.passage * 86_400_000)
        .map(([r]) => r);
      try {
        const set = await buildDeeper({
          writer,
          theme,
          date,
          count: config.deeper.passages,
          avoid: [...new Set([...passages.map((p) => p.ref), ...earlier, ...recent, ...deeperRefs])],
          recentTitles,
        });
        if (set) {
          existing.sets = [{ date, cards: set.cards }, ...existing.sets.filter((s) => s.date !== date)].sort((a, b) =>
            b.date.localeCompare(a.date),
          );
          existing.theme = theme;
          existing.updatedAt = new Date().toISOString();
          fs.mkdirSync(path.dirname(deeperFile), { recursive: true });
          fs.writeFileSync(deeperFile, JSON.stringify(existing, null, 2) + "\n");
          deeperRefs.push(...set.refs);
          console.log(`Wrote ${set.cards.length} go-deeper cards for "${theme}" (${set.refs.join(", ")})`);
        }
      } catch (err) {
        console.warn(`Go-deeper cards failed for "${theme}"; the daily pack is unaffected.`, err);
      }
    }
  }
  const themeCount = writeThemeIndex(contentDir, date);
  console.log(`themes.json lists ${themeCount} themes`);

  {
    for (const r of deeperRefs) history.passages[r] = date;
    for (const t of todaysThemes) history.themes[t] = date;
    for (const p of passages) history.passages[p.ref] = date;
    for (const v of todaysVoices) history.voices[v.id] = date;
    if (walkPassage) history.walk = advanceWalk(history.walk, books);
    for (const c of cards) {
      if ("title" in c) history.recentTitles.push(`${c.title} (${c.ref})`);
    }
    history.recentTitles = history.recentTitles.slice(-200);
    history.lastGenerated = date;
    saveHistory(historyFile, history);
  }

  const perDay = days.map((d) => d.groups.reduce((sum, g) => sum + g.length, 0) + d.singles.length);
  console.log(
    `Wrote ${cards.length} cards (${perDay.join(" + ")} over ${spread} day${spread > 1 ? "s" : ""}) to ${path.relative(process.cwd(), packFile)}${dryRun ? " (dry run)" : ""}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
