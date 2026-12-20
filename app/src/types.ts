// Pack format shared with the generator. Keep in sync with generator/src/types.ts.

interface CardBase {
  id: string;
  /** true when the card's prose was written by an AI model (scripture text and historic quotes never are). */
  ai: boolean;
  /** Cards about the same passage share a group, so the mixed feed keeps them together. */
  group?: string;
  /** Replaces the card type's usual label (e.g. "Across Scripture" instead of "Did you know"). */
  label?: string;
  /** The card's theme, when a pack covers more than one. Falls back to the pack's theme. */
  theme?: string;
  /** "YYYY-MM-DD": the app keeps the card back until this local date (packs spread over days). */
  release?: string;
}

export interface VerseCard extends CardBase {
  type: "verse";
  ref: string;
  /** The text in the pack's base translation (`translation`). */
  text: string;
  translation: string;
  /** The same verse in each translation a reader can choose, by code (BSB, WEB, KJV…). */
  texts?: Record<string, string>;
  kicker?: string;
}

export interface ExplainerCard extends CardBase {
  type: "explainer";
  ref: string;
  title: string;
  body: string;
  passageText: string;
  translation: string;
  /** The passage in each translation a reader can choose, by code. */
  passageTexts?: Record<string, string>;
}

export interface ContextCard extends CardBase {
  type: "context";
  ref: string;
  title: string;
  body: string;
}

export interface DevotionalCard extends CardBase {
  type: "devotional";
  ref: string;
  title: string;
  body: string;
  application: string;
  prayer: string;
}

export interface VoiceCard extends CardBase {
  type: "voice";
  voiceId: string;
  quote: string;
  author: string;
  work: string;
  year?: string;
  note?: string;
}

export interface WordStudyCard extends CardBase {
  type: "wordstudy";
  ref: string;
  englishWord: string;
  original: string;
  transliteration: string;
  language: string;
  strongs?: string;
  meaning: string;
  body: string;
  /** The translation `englishWord` comes from. */
  translation?: string;
}

export interface QuizCard extends CardBase {
  type: "quiz";
  ref?: string;
  question: string;
  choices: string[];
  answerIndex: number;
  explanation: string;
}

export interface ReflectCard extends CardBase {
  type: "reflect";
  ref?: string;
  prompt: string;
}

export interface WalkCard extends CardBase {
  type: "walk";
  ref: string;
  title: string;
  summary: string;
  keyVerse: { ref: string; text: string; texts?: Record<string, string> };
  takeaway: string;
  progress: string;
}

export type Card =
  | VerseCard
  | ExplainerCard
  | ContextCard
  | DevotionalCard
  | VoiceCard
  | WordStudyCard
  | QuizCard
  | ReflectCard
  | WalkCard;

export interface Pack {
  version: 1;
  date: string;
  /** Display name for the whole pack; with several themes, they joined ("Rest & Prayer"). */
  theme: string;
  /** Every theme in the pack (newer packs). Each card names its own in `theme`. */
  themes?: string[];
  generatedAt: string;
  model: string;
  /** The base translation: the one the writing was based on. */
  translation: string;
  /** Every translation the pack's scripture comes in (newer packs). */
  translations?: string[];
  cards: Card[];
}

export interface PackIndex {
  updatedAt: string;
  packs: { date: string; theme: string; themes?: string[]; cardCount: number }[];
}

/** Extra cards for one theme, shown only in that topic's feed (deeper/<slug>.json). */
export interface DeeperFile {
  theme: string;
  slug: string;
  updatedAt: string;
  /** One set per day the theme came up, newest first. */
  sets: { date: string; cards: Card[] }[];
}

/** Every theme the feed has covered, with every day it came up (themes.json). */
export interface ThemeIndex {
  updatedAt: string;
  themes: {
    theme: string;
    slug: string;
    /** Days with a pack on this theme, newest first. */
    dates: string[];
    cardCount: number;
    deeperCount: number;
    /** Card id prefixes for this theme's cards (to count what a reader has seen). */
    idPrefixes?: string[];
  }[];
  /** Church seasons and holidays from now to about a year ahead; dates inclusive. */
  seasons?: { id: string; name: string; from: string; to: string; themes: string[] }[];
}

export type Topic = ThemeIndex["themes"][number];
