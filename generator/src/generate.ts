// Builds one day's content pack:  npm run generate -- [--date 2026-12-06] [--force] [--dry-run]
//
// 1. Picks a theme, passages, historic quotes and the next chapter of the Bible walk,
//    skipping anything still on cooldown (see rotation.ts).
// 2. Fetches the real scripture text (bible-api.com).
// 3. Asks Claude for explainers, background, word studies, quizzes and a devotional.
// 4. Writes content/packs/<date>.json, updates content/index.json and content/state/history.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPassage, findVerse, numbered, readingText, verseRef, type Passage } from "./bible.js";
import { ContentWriter, type Backend, type DayCards, type DeeperCards, type PassageCards, type WalkSummary } from "./claude.js";
import { advanceWalk, loadHistory, pick, saveHistory, seededRandom, walkProgress } from "./rotation.js";
import type { Card, DeeperFile, Pack, PackIndex, ThemeIndex } from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
// Dry runs write to a scratch folder so placeholder packs never get published.
const contentDir = process.argv.includes("--dry-run")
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
  catalogPassagesPerDay: number;
  aiSuggestedPassagesPerDay: number;
  voicesPerDay: number;
  cooldownDays: { passage: number; voice: number; theme: number };
  chapterWalk: { enabled: boolean; start: { book: string; chapter: number } };
  deeper?: { enabled: boolean; passages: number };
  recentTitlesForPrompt: number;
  packsInIndex: number;
}>(path.join(root, "config.json"));
const themes = readJson<string[]>(path.join(root, "data", "themes.json"));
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
      quiz: { question: "Placeholder question?", choices: ["A", "B", "C", "D"], answerIndex: 0, explanation: "Dry run." },
      reflect: "Placeholder reflection question?",
    };
  }
  async dayCards(a: { passages: { ref: string }[]; voices: { id: string }[] }): Promise<DayCards> {
    return {
      devotional: {
        ref: a.passages[0].ref,
        title: "Placeholder devotional",
        body: "Dry run devotional body.",
        application: "Dry run application.",
        prayer: "Dry run prayer.",
      },
      voiceNotes: a.voices.map((v) => ({ id: v.id, note: "Dry run note." })),
    };
  }
  async walkSummary(a: { numberedText: string }): Promise<WalkSummary> {
    const firstKey = /\[(\d+:\d+)\]/.exec(a.numberedText)?.[1] ?? "1:1";
    return { title: "Placeholder chapter", summary: "Dry run summary.", keyVerse: firstKey, takeaway: "Dry run." };
  }
  async suggestPassages(): Promise<{ suggestions: { ref: string; why: string }[] }> {
    return { suggestions: [{ ref: "Isaiah 26:3-4", why: "dry run" }] };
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
      quiz: { question: "Placeholder deeper question?", choices: ["A", "B", "C", "D"], answerIndex: 1, explanation: "Dry run." },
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
 * an overview, a quiz and a reflection. They are shown only when a reader opens the topic.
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
  const id = (type: string) => `${date}-deeper-${type}-${++n}`;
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
  const quiz = d.quiz;
  if (quiz.choices.length >= 2 && quiz.answerIndex >= 0 && quiz.answerIndex < quiz.choices.length) {
    cards.push({ id: id("quiz"), ai: true, type: "quiz", ...quiz, group: `deeper:${date}` });
  }
  cards.push({ id: id("reflect"), ai: true, type: "reflect", prompt: d.reflect, group: `deeper:${date}` });
  return { cards, refs: passages.map((p) => p.ref) };
}

/** Rebuilds themes.json from every pack and deeper file on disk. */
function writeThemeIndex(dir: string) {
  const byTheme = new Map<string, ThemeIndex["themes"][number]>();
  const packsDir = path.join(dir, "packs");
  const files = fs.existsSync(packsDir) ? fs.readdirSync(packsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)) : [];
  for (const f of files) {
    const pack = readJson<Pack>(path.join(packsDir, f));
    const slug = slugify(pack.theme);
    const entry = byTheme.get(slug) ?? { theme: pack.theme, slug, dates: [], cardCount: 0, deeperCount: 0 };
    entry.dates.push(pack.date);
    entry.cardCount += pack.cards.length;
    byTheme.set(slug, entry);
  }
  for (const entry of byTheme.values()) {
    entry.dates.sort().reverse();
    const deeperFile = path.join(dir, "deeper", `${entry.slug}.json`);
    if (fs.existsSync(deeperFile)) {
      entry.deeperCount = readJson<DeeperFile>(deeperFile).sets.reduce((sum, s) => sum + s.cards.length, 0);
    }
  }
  const index: ThemeIndex = {
    updatedAt: new Date().toISOString(),
    themes: [...byTheme.values()].sort((a, b) => b.dates[0].localeCompare(a.dates[0])),
  };
  fs.writeFileSync(path.join(dir, "themes.json"), JSON.stringify(index, null, 2) + "\n");
  return index.themes.length;
}

async function main() {
  const dryRun = flag("dry-run");
  const date = arg("date") ?? todayIn(config.timezone ?? "America/New_York");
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
  const [theme] = pick(themes, history.themes, 1, date, config.cooldownDays.theme, rand);
  const refs = pick(catalog, history.passages, config.catalogPassagesPerDay, date, config.cooldownDays.passage, rand);
  const todaysVoices = pick(
    voices.map((v) => v.id),
    history.voices,
    config.voicesPerDay,
    date,
    config.cooldownDays.voice,
    rand,
  ).map((id) => voices.find((v) => v.id === id)!);

  console.log(`Date ${date} · theme "${theme}" · catalog passages: ${refs.join(", ")}`);

  const passages: Passage[] = [];
  for (const ref of refs) passages.push(await fetchPassage(ref, config.translation));

  // A model-suggested passage widens the pool beyond the catalog. Every suggestion is
  // checked against the real text and against the cooldown before it is used.
  if (config.aiSuggestedPassagesPerDay > 0) {
    const recentlyUsed = Object.entries(history.passages)
      .filter(([, d]) => Date.parse(date) - Date.parse(d) < config.cooldownDays.passage * 86_400_000)
      .map(([r]) => r);
    const avoid = [...new Set([...recentlyUsed, ...refs])];
    try {
      const { suggestions } = await writer.suggestPassages({ theme, avoid });
      let added = 0;
      for (const s of suggestions) {
        if (added >= config.aiSuggestedPassagesPerDay) break;
        if (avoid.some((a) => a.toLowerCase() === s.ref.toLowerCase())) continue;
        try {
          const p = await fetchPassage(s.ref, config.translation);
          if (p.verses.length < 2 || p.verses.length > 20) continue;
          passages.push(p);
          added++;
          console.log(`Model-suggested passage: ${p.ref}`);
        } catch {
          console.warn(`Skipping suggested passage that didn't resolve: ${s.ref}`);
        }
      }
    } catch (err) {
      console.warn("Passage suggestion failed; continuing with catalog passages only.", err);
    }
  }

  const walkRef = chapterRef(history.walk.book, history.walk.chapter);
  const walkPassage = config.chapterWalk.enabled ? await fetchPassage(walkRef, config.translation) : undefined;

  // --- Write the cards (calls run in parallel) -----------------------------------
  const [passageResults, day, walk] = await Promise.all([
    Promise.all(
      passages.map((p) =>
        writer.passageCards({
          theme,
          ref: p.ref,
          translation: p.translation,
          numberedText: numbered(p),
          recentTitles,
        }),
      ),
    ),
    writer.dayCards({
      theme,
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
  const id = (type: string) => `${date}-${type}-${++n}`;

  const perPassage: Card[][] = passages.map((p, i) => {
    const r = passageResults[i];
    const spot = findVerse(p, r.spotlightVerse) ?? p.verses[0];
    const quiz = r.quiz;
    const quizOk = quiz.choices.length >= 2 && quiz.answerIndex >= 0 && quiz.answerIndex < quiz.choices.length;
    const lead: Card[] = [
      { id: id("verse"), ai: false, type: "verse", ref: verseRef(spot), text: spot.text, translation: p.translation, kicker: r.hook },
      {
        id: id("explainer"),
        ai: true,
        type: "explainer",
        ref: p.ref,
        title: r.explainer.title,
        body: r.explainer.body,
        passageText: readingText(p),
        translation: p.translation,
      },
    ];
    const quizAndContext: Card[] = [
      ...(quizOk ? [{ id: id("quiz"), ai: true, type: "quiz", ref: p.ref, ...quiz } as Card] : []),
      { id: id("context"), ai: true, type: "context", ref: p.ref, ...r.context },
    ];
    const wordAndReflect: Card[] = [
      {
        id: id("wordstudy"),
        ai: true,
        type: "wordstudy",
        ref: p.ref,
        ...r.wordStudy,
        strongs: r.wordStudy.strongs || undefined,
      },
      { id: id("reflect"), ai: true, type: "reflect", ref: p.ref, prompt: r.reflect },
    ];
    // Alternate the order between passages so the same card types don't bunch up.
    const ordered =
      i % 2 === 0 ? [...lead, ...quizAndContext, ...wordAndReflect] : [...lead, ...wordAndReflect, ...quizAndContext];
    // The app's mixed feed keeps a passage's cards together, in this order.
    return ordered.map((c) => ({ ...c, group: p.ref }));
  });

  // The devotional is built on one of today's passages: it closes that passage's group, so it
  // always comes after the passage itself (here and in the app's mixed feed).
  const extras: Card[] = [];
  const devotional: Card = { id: id("devotional"), ai: true, type: "devotional", ...day.devotional };
  const devotionalHome = passageIndexFor(day.devotional.ref, passages.map((p) => p.ref));
  if (devotionalHome >= 0) perPassage[devotionalHome].push({ ...devotional, group: passages[devotionalHome].ref });
  else extras.push(devotional);
  todaysVoices.forEach((v, i) => {
    extras.push({
      id: id("voice"),
      ai: false,
      type: "voice",
      voiceId: v.id,
      quote: v.quote,
      author: v.author,
      work: v.work,
      year: v.year,
      note: day.voiceNotes.find((x) => x.id === v.id)?.note,
    });
    if (i === 0 && walk && walkPassage) {
      const key = findVerse(walkPassage, walk.keyVerse) ?? walkPassage.verses[0];
      extras.push({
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
  });

  // Interleave: two cards at a time from each passage in turn, then spread the
  // day-level cards (quotes, chapter walk) evenly through the feed.
  const cards: Card[] = [];
  const queues = perPassage.map((q) => [...q]);
  for (let turn = 0; queues.some((q) => q.length); turn++) {
    cards.push(...queues[turn % queues.length].splice(0, 2));
  }
  const gap = cards.length / (extras.length + 1);
  extras.forEach((extra, k) => cards.splice(Math.round(gap * (k + 1)) + k, 0, extra));

  const pack: Pack = {
    version: 1,
    date,
    theme,
    generatedAt: new Date().toISOString(),
    model: dryRun ? "dry-run" : config.model,
    translation: config.translation.toUpperCase(),
    cards,
  };

  // --- Save -----------------------------------------------------------------------
  fs.mkdirSync(path.dirname(packFile), { recursive: true });
  fs.writeFileSync(packFile, JSON.stringify(pack, null, 2) + "\n");

  const index: PackIndex = fs.existsSync(indexFile)
    ? readJson<PackIndex>(indexFile)
    : { updatedAt: "", packs: [] };
  index.packs = [
    { date, theme, cardCount: cards.length },
    ...index.packs.filter((p) => p.date !== date),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, config.packsInIndex);
  index.updatedAt = new Date().toISOString();
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2) + "\n");

  // --- Go deeper: extra cards for this theme, shown when a reader opens the topic ----
  // Optional: if anything fails here, today's pack is still published.
  const deeperRefs: string[] = [];
  if (config.deeper?.enabled) {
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
        avoid: [...new Set([...passages.map((p) => p.ref), ...earlier, ...recent])],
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
        console.log(`Wrote ${set.cards.length} go-deeper cards (${set.refs.join(", ")})`);
      }
    } catch (err) {
      console.warn("Go-deeper cards failed; the daily pack is unaffected.", err);
    }
  }
  const themeCount = writeThemeIndex(contentDir);
  console.log(`themes.json lists ${themeCount} themes`);

  {
    for (const r of deeperRefs) history.passages[r] = date;
    history.themes[theme] = date;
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

  console.log(`Wrote ${cards.length} cards to ${path.relative(process.cwd(), packFile)}${dryRun ? " (dry run)" : ""}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
