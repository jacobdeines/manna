// Scripture text comes from bible-api.com (public-domain translations such as the
// World English Bible and KJV). The model never writes scripture text itself.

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

const API = "https://bible-api.com";

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchPassage(ref: string, translation: string): Promise<Passage> {
  const url = `${API}/${encodeURIComponent(ref)}?translation=${translation}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(2000 * attempt);
    try {
      const res = await fetch(url);
      if (res.status === 429) {
        lastError = new Error(`rate limited fetching ${ref}`);
        continue;
      }
      if (!res.ok) throw new Error(`bible-api ${res.status} for "${ref}"`);
      const data = (await res.json()) as {
        verses?: { book_name: string; chapter: number; verse: number; text: string }[];
      };
      if (!data.verses?.length) throw new Error(`no verses returned for "${ref}"`);
      return {
        // Keep the reference as requested so rotation history matches the catalog entry.
        ref,
        translation: translation.toUpperCase(),
        verses: data.verses.map((v) => ({
          book: v.book_name,
          chapter: v.chapter,
          verse: v.verse,
          text: clean(v.text),
        })),
      };
    } catch (err) {
      lastError = err;
      // A 404 / bad reference won't get better on retry.
      if (err instanceof Error && /bible-api 4\d\d|no verses/.test(err.message)) break;
    }
  }
  throw lastError;
}

export function verseRef(v: Verse): string {
  return `${v.book} ${v.chapter}:${v.verse}`;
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
