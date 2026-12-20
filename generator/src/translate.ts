// Adds every reader-selectable translation to a pack's scripture: verse cards, explainer
// passages and the chapter walk's key verse. The card's own `text` stays as written (the
// pack's base translation), so older apps keep working.

import { readingTexts, TRANSLATIONS, verseTexts } from "./bible.js";
import type { Card, Pack } from "./types.js";

export const TRANSLATION_CODES = Object.keys(TRANSLATIONS);

const complete = (texts: Record<string, string> | undefined) => !!texts && TRANSLATION_CODES.every((c) => texts[c]);

/** Fills in missing translations on these cards (in place). Returns how many cards changed. */
export async function addTranslations(cards: Card[], baseTranslation: string): Promise<number> {
  let changed = 0;
  for (const card of cards) {
    try {
      if (card.type === "verse" && !complete(card.texts)) {
        card.texts = { ...(await verseTexts(card.ref)), ...card.texts };
        changed++;
      } else if (card.type === "explainer" && !complete(card.passageTexts)) {
        card.passageTexts = { ...(await readingTexts(card.ref)), ...card.passageTexts };
        changed++;
      } else if (card.type === "walk" && !complete(card.keyVerse.texts)) {
        card.keyVerse.texts = { ...(await verseTexts(card.keyVerse.ref)), ...card.keyVerse.texts };
        changed++;
      } else if (card.type === "wordstudy" && !card.translation) {
        // The word it studies is the base translation's word.
        card.translation = baseTranslation;
        changed++;
      }
    } catch (err) {
      console.warn(`Couldn't add translations to ${card.id} (${"ref" in card ? card.ref : ""}):`, err);
    }
  }
  return changed;
}

export async function translatePack(pack: Pack): Promise<number> {
  const n = await addTranslations(pack.cards, pack.translation);
  pack.translations = TRANSLATION_CODES.filter((c) =>
    pack.cards.some((card) => (card.type === "verse" ? card.texts?.[c] : card.type === "explainer" ? card.passageTexts?.[c] : false)),
  );
  return n;
}
