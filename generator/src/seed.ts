// Fills a hand-written draft pack with real scripture text and verified quotes, then
// writes it into the app as the bundled offline pack:  npm run seed
//
// Any card with an empty scripture field gets its text from bible.helloao.org, and voice
// cards get their quote from data/voices.json, so nothing quoted is typed by hand.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPassage, readingText } from "./bible.js";
import type { Pack } from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const draftFile = path.join(root, "seed", "seed-draft.json");
const outFile = path.resolve(root, "..", "app", "assets", "seed-pack.json");

const voices = JSON.parse(fs.readFileSync(path.join(root, "data", "voices.json"), "utf8")) as {
  id: string;
  quote: string;
  author: string;
  work: string;
  year?: string;
}[];

async function main() {
  const pack = JSON.parse(fs.readFileSync(draftFile, "utf8")) as Pack;
  const translation = pack.translation.toLowerCase();
  const cache = new Map<string, string>();
  const text = async (ref: string) => {
    if (!cache.has(ref)) cache.set(ref, readingText(await fetchPassage(ref, translation)));
    return cache.get(ref)!;
  };
  /** A single verse without its leading verse number. */
  const verse = async (ref: string) => (await text(ref)).replace(/^\d+\s+/, "");

  for (const card of pack.cards) {
    switch (card.type) {
      case "verse":
        if (!card.text) card.text = await verse(card.ref);
        break;
      case "explainer":
        if (!card.passageText) card.passageText = await text(card.ref);
        break;
      case "walk":
        if (!card.keyVerse.text) card.keyVerse.text = await verse(card.keyVerse.ref);
        break;
      case "voice": {
        const v = voices.find((x) => x.id === card.voiceId);
        if (!v) throw new Error(`unknown voice ${card.voiceId}`);
        Object.assign(card, { quote: v.quote, author: v.author, work: v.work, year: v.year });
        break;
      }
      case "wordstudy": {
        const passage = await text(card.ref);
        if (!passage.toLowerCase().includes(card.englishWord.toLowerCase())) {
          console.warn(`Word study "${card.englishWord}" not found in ${card.ref} (${pack.translation}): ${passage}`);
        }
        break;
      }
    }
  }

  pack.generatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(pack, null, 2) + "\n");
  console.log(`Wrote ${pack.cards.length} cards to ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
