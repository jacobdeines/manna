// Scripture text comes from the Free Use Bible API (bible.helloao.org), which serves
// public-domain translations with no key. The model never writes scripture text itself.

export interface Verse {
  book: string;
  chapter: number;
  verse: number;
  text: string;
}

export interface Passage {
  ref: string;
  translation: string;
  verses: Verse[];
}

/** The translations a reader can choose, by the code shown in the app. All public domain. */
export const TRANSLATIONS: Record<string, { apiId: string; name: string }> = {
  BSB: { apiId: "BSB", name: "Berean Standard Bible" },
  WEB: { apiId: "ENGWEBP", name: "World English Bible" },
  KJV: { apiId: "eng_kjv", name: "King James Version" },
  ASV: { apiId: "eng_asv", name: "American Standard Version" },
  YLT: { apiId: "eng_ylt", name: "Young's Literal Translation" },
};

const API = "https://bible.helloao.org/api";

/** USFM book ids by lower-case name, with the common alternatives. */
const BOOKS: [string, string][] = [
  ["GEN", "Genesis"], ["EXO", "Exodus"], ["LEV", "Leviticus"], ["NUM", "Numbers"], ["DEU", "Deuteronomy"],
  ["JOS", "Joshua"], ["JDG", "Judges"], ["RUT", "Ruth"], ["1SA", "1 Samuel"], ["2SA", "2 Samuel"],
  ["1KI", "1 Kings"], ["2KI", "2 Kings"], ["1CH", "1 Chronicles"], ["2CH", "2 Chronicles"], ["EZR", "Ezra"],
  ["NEH", "Nehemiah"], ["EST", "Esther"], ["JOB", "Job"], ["PSA", "Psalms"], ["PRO", "Proverbs"],
  ["ECC", "Ecclesiastes"], ["SNG", "Song of Solomon"], ["ISA", "Isaiah"], ["JER", "Jeremiah"],
  ["LAM", "Lamentations"], ["EZK", "Ezekiel"], ["DAN", "Daniel"], ["HOS", "Hosea"], ["JOL", "Joel"],
  ["AMO", "Amos"], ["OBA", "Obadiah"], ["JON", "Jonah"], ["MIC", "Micah"], ["NAM", "Nahum"],
  ["HAB", "Habakkuk"], ["ZEP", "Zephaniah"], ["HAG", "Haggai"], ["ZEC", "Zechariah"], ["MAL", "Malachi"],
  ["MAT", "Matthew"], ["MRK", "Mark"], ["LUK", "Luke"], ["JHN", "John"], ["ACT", "Acts"], ["ROM", "Romans"],
  ["1CO", "1 Corinthians"], ["2CO", "2 Corinthians"], ["GAL", "Galatians"], ["EPH", "Ephesians"],
  ["PHP", "Philippians"], ["COL", "Colossians"], ["1TH", "1 Thessalonians"], ["2TH", "2 Thessalonians"],
  ["1TI", "1 Timothy"], ["2TI", "2 Timothy"], ["TIT", "Titus"], ["PHM", "Philemon"], ["HEB", "Hebrews"],
  ["JAS", "James"], ["1PE", "1 Peter"], ["2PE", "2 Peter"], ["1JN", "1 John"], ["2JN", "2 John"],
  ["3JN", "3 John"], ["JUD", "Jude"], ["REV", "Revelation"],
];
const ALIASES: Record<string, string> = {
  psalm: "PSA",
  "song of songs": "SNG",
  songs: "SNG",
  "song of song": "SNG",
  revelations: "REV",
  "revelation of john": "REV",
  canticles: "SNG",
  qoheleth: "ECC",
};
const bookId = new Map<string, { id: string; name: string }>();
for (const [id, name] of BOOKS) bookId.set(name.toLowerCase(), { id, name });
for (const [alias, id] of Object.entries(ALIASES)) bookId.set(alias, { id, name: BOOKS.find((b) => b[0] === id)![1] });

interface ParsedRef {
  book: { id: string; name: string };
  chapter: number;
  /** Absent for a whole chapter. */
  from?: number;
  toChapter: number;
  to?: number;
}

/** "Luke 2:8-20", "Psalm 23", "Mark 4:35-5:2", "John 3:16". Undefined when it can't be read. */
export function parseRef(ref: string): ParsedRef | undefined {
  const m = /^\s*(.+?)\.?\s+(\d+)(?::(\d+)(?:\s*[-–]\s*(?:(\d+):)?(\d+))?)?\s*$/.exec(ref);
  if (!m) return undefined;
  const name = m[1].toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").replace(/^(i{1,3})\s/, (r) => `${r.trim().length} `);
  const book = bookId.get(name);
  if (!book) return undefined;
  const chapter = Number(m[2]);
  const from = m[3] ? Number(m[3]) : undefined;
  const toChapter = m[4] ? Number(m[4]) : chapter;
  const to = m[5] ? Number(m[5]) : from;
  return { book, chapter, from, toChapter, to };
}

type ChapterItem =
  | { type: "verse"; number: number; content: (string | { text?: string; descriptive?: boolean })[] }
  | { type: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chapters = new Map<string, Promise<ChapterItem[]>>();

async function fetchChapter(apiId: string, book: string, chapter: number): Promise<ChapterItem[]> {
  const url = `${API}/${apiId}/${book}/${chapter}.json`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const res = await fetch(url);
      if (res.status === 404) throw new Error(`no chapter ${book} ${chapter} in ${apiId}`);
      if (!res.ok) {
        lastError = new Error(`bible api ${res.status} for ${book} ${chapter} (${apiId})`);
        continue;
      }
      const data = (await res.json()) as { chapter: { content: ChapterItem[] } };
      return data.chapter.content;
    } catch (err) {
      lastError = err;
      if (err instanceof Error && err.message.startsWith("no chapter")) break;
    }
  }
  throw lastError;
}

function chapter(apiId: string, book: string, n: number): Promise<ChapterItem[]> {
  const key = `${apiId}/${book}/${n}`;
  let p = chapters.get(key);
  if (!p) {
    p = fetchChapter(apiId, book, n);
    // A failed fetch shouldn't stay cached.
    p.catch(() => chapters.delete(key));
    chapters.set(key, p);
  }
  return p;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").replace(/\s+([,;:.!?’”])/g, "$1").trim();
}

/** A passage in one translation, by its code (BSB, WEB, KJV…). */
export async function fetchPassage(ref: string, translation: string): Promise<Passage> {
  const code = translation.toUpperCase();
  const t = TRANSLATIONS[code];
  if (!t) throw new Error(`unknown translation ${translation}`);
  const r = parseRef(ref);
  if (!r) throw new Error(`can't read the reference "${ref}"`);
  const verses: Verse[] = [];
  for (let c = r.chapter; c <= r.toChapter; c++) {
    for (const item of await chapter(t.apiId, r.book.id, c)) {
      if (item.type !== "verse" || !("number" in item)) continue;
      const n = item.number;
      if (r.from !== undefined && c === r.chapter && n < r.from) continue;
      if (r.to !== undefined && c === r.toChapter && n > r.to) continue;
      // Psalm titles ("A Psalm of David.") are marked descriptive; they aren't part of the verse text.
      const text = clean(
        item.content
          .map((part) => (typeof part === "string" ? part : part.descriptive ? "" : (part.text ?? "")))
          .join(" "),
      );
      if (text) verses.push({ book: r.book.name, chapter: c, verse: n, text });
    }
  }
  if (!verses.length) throw new Error(`no verses returned for "${ref}" (${code})`);
  // Keep the reference as requested so rotation history matches the catalog entry.
  return { ref, translation: code, verses };
}

export function verseRef(v: Verse): string {
  return `${v.book === "Psalms" ? "Psalm" : v.book} ${v.chapter}:${v.verse}`;
}

/** "3:16" style key used when the model points at a verse inside a passage. */
export function verseKey(v: Verse): string {
  return `${v.chapter}:${v.verse}`;
}

/** Numbered text for prompts: "[3:16] For God so loved..." */
export function numbered(p: Passage): string {
  return p.verses.map((v) => `[${verseKey(v)}] ${v.text}`).join("\n");
}

/** Reading text for cards: "16 For God so loved... 17 For God didn't send..." */
export function readingText(p: Passage): string {
  return p.verses.map((v) => `${v.verse} ${v.text}`).join(" ");
}

export function findVerse(p: Passage, key: string): Verse | undefined {
  const k = key.replace(/^[^\d]*/, "").trim(); // tolerate "John 3:16" as well as "3:16"
  return p.verses.find((v) => verseKey(v) === k) ?? p.verses.find((v) => String(v.verse) === k);
}

/** A passage's reading text in every translation, by code. Translations that fail are left out. */
export async function readingTexts(ref: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const code of Object.keys(TRANSLATIONS)) {
    try {
      out[code] = readingText(await fetchPassage(ref, code));
    } catch (err) {
      console.warn(`No ${code} text for ${ref}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return out;
}

/** A single verse's text (no verse number) in every translation, by code. */
export async function verseTexts(ref: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const code of Object.keys(TRANSLATIONS)) {
    try {
      const p = await fetchPassage(ref, code);
      out[code] = p.verses.map((v) => v.text).join(" ");
    } catch (err) {
      console.warn(`No ${code} text for ${ref}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return out;
}
