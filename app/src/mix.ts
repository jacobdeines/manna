import type { SeenMap } from "./storage";
import type { Card, ExplainerCard, Pack, VerseCard } from "./types";

/**
 * Cards that belong together: one passage's verse, explainer, word study and so on (a "run"), or a
 * single stand-alone card (quote, chapter walk) shown as a short break between runs. The feed
 * orders groups, never the cards inside one, so a reflection never shows up before its passage.
 */
export interface Group {
  key: string;
  /** The topic, for the card's chip and to keep topics taking turns. Undefined for the chapter walk. */
  theme?: string;
  /** The pack's date ("seed" for the welcome pack). */
  date: string;
  /** When the group's last card was released: the pack's date, or a card's release date. */
  release: string;
  single: boolean;
  /** Position in its pack, to keep pack order among equals. */
  order: number;
  cards: Card[];
}

export type Tag = "New" | "From earlier";

export interface MixPick {
  group: Group;
  /** true when the group still had cards the reader hasn't seen. */
  fresh: boolean;
  tag?: Tag;
}

const DAY = 86_400_000;
const PASSAGE_TYPES = new Set<Card["type"]>(["verse", "explainer", "context", "wordstudy", "quiz", "reflect"]);
/** Passage runs between two single cards. */
const RUNS_PER_BREAK = 2;
/** Cards released within this many days (today counts as 0) are marked New. */
const NEW_WITHIN_DAYS = 1;
/** How much likelier an unread passage on an in-season topic is to come up next. */
const SEASONAL_WEIGHT = 4;

/** "Exodus 16:11-18" -> "Exodus 16", "1 John 4:7" -> "1 John 4". */
export function chapterOf(ref: string): string {
  const m = /^(.+?\s\d+)(?=[:\s.,–-]|$)/.exec(ref.trim());
  return (m ? m[1] : ref.trim()).replace(/^Psalms\b/, "Psalm");
}

/** A card's topic: its own, or (packs with one theme) the pack's. Undefined for theme-less cards. */
export function themeOfCard(card: Card, pack: Pack): string | undefined {
  return card.theme ?? (pack.themes ? undefined : pack.theme);
}

function groupKey(card: Card): string {
  if (card.group) return card.group;
  // Packs made before cards carried a group: a passage's cards share its chapter.
  if (PASSAGE_TYPES.has(card.type) && "ref" in card && card.ref) return chapterOf(card.ref);
  return card.id;
}

export function groupPack(pack: Pack): Group[] {
  const groups = new Map<string, Group>();
  for (const card of pack.cards) {
    const k = groupKey(card);
    let g = groups.get(k);
    if (!g) {
      g = {
        key: `${pack.date}|${k}`,
        theme: themeOfCard(card, pack),
        date: pack.date,
        release: pack.date,
        single: false,
        order: groups.size,
        cards: [],
      };
      groups.set(k, g);
    }
    g.cards.push(card);
    if (card.release && card.release > g.release) g.release = card.release;
  }
  for (const g of groups.values()) g.single = g.cards.length === 1;
  return [...groups.values()];
}

/** Newest first, with the bundled welcome pack ("seed") always oldest. */
export function byNewest(a: { date: string }, b: { date: string }): number {
  if (a.date === b.date) return 0;
  if (a.date === "seed") return 1;
  if (b.date === "seed") return -1;
  return b.date.localeCompare(a.date);
}

/** "1 As the deer pants… 2 My soul thirsts…" -> verses by number. */
export function splitVerses(passageText: string): { verse: number; text: string }[] {
  const first = /^(\d+)\s/.exec(passageText);
  if (!first) return [];
  const out: { verse: number; text: string }[] = [];
  let n = Number(first[1]);
  let pos = first[0].length;
  for (;;) {
    // The next verse number must follow the current one; a reset to 1 means a new chapter, so stop.
    const marker = ` ${n + 1} `;
    const at = passageText.indexOf(marker, pos);
    if (at < 0) {
      out.push({ verse: n, text: passageText.slice(pos).trim() });
      return out;
    }
    out.push({ verse: n, text: passageText.slice(pos, at).trim() });
    n += 1;
    pos = at + marker.length;
  }
}

/**
 * Orders the whole feed, one group at a time:
 * - New passage runs first (released today or yesterday), topics taking turns, then older
 *   unread runs, recent days slightly favored, so a half-read pack drifts back in without
 *   ever becoming a backlog;
 * - a single card (quote, chapter walk, a verse from a passage already read) after every
 *   couple of runs, as a short break;
 * - once everything is read, what the reader has gone longest without seeing, marked
 *   "From earlier", with single verses from read passages between runs.
 */
export class Mixer {
  private groups: Group[] = [];
  private keys = new Set<string>();
  private shown = new Set<string>();
  private order: string[] = [];
  private lastThemes: string[] = [];
  private runsSinceBreak = 0;
  private versesMade = new Set<string>();
  private versesFrom = new Map<string, number>();
  private verseNext = true;
  private lastRun = "";
  /** Topics in season (Christmas, Easter…), lower-cased; null until the topic index is read. */
  private seasonal: Set<string> | null = null;

  constructor(
    private seen: SeenMap,
    private today: string,
    private random: () => number = Math.random,
  ) {}

  add(packs: Pack[]) {
    for (const pack of packs) {
      for (const g of groupPack(pack)) {
        if (this.keys.has(g.key)) continue;
        this.keys.add(g.key);
        this.groups.push(g);
      }
    }
  }

  /** Topics in season today: unread ones come up more often, and they come back first as repeats. */
  setSeasonal(themes: Iterable<string>) {
    this.seasonal = new Set([...themes].map((t) => t.toLowerCase()));
  }

  get hasSeasonal() {
    return this.seasonal !== null;
  }

  get size() {
    return this.groups.length;
  }

  /** Unread groups still waiting their turn. */
  freshLeft(): number {
    return this.groups.filter((g) => !this.shown.has(g.key) && this.isFresh(g)).length;
  }

  /** true while unread passage runs remain. */
  hasFreshRuns(): boolean {
    return this.groups.some((g) => !g.single && !this.shown.has(g.key) && this.isFresh(g));
  }

  next(now = Date.now()): MixPick | null {
    if (!this.groups.length) return null;
    const freshRuns = this.pool((g) => !g.single && this.isFresh(g));
    const wantBreak = this.runsSinceBreak >= RUNS_PER_BREAK || (!freshRuns.length && this.runsSinceBreak > 0);
    if (wantBreak) {
      const single = this.nextSingle(freshRuns.length > 0, now);
      if (single) {
        this.runsSinceBreak = 0;
        return single;
      }
    }
    const run = this.nextRun(freshRuns, now);
    if (run) {
      this.runsSinceBreak += 1;
      return run;
    }
    // Only single cards are left.
    this.runsSinceBreak = 0;
    return this.nextSingle(false, now);
  }

  /** Groups not yet shown this session that match. */
  private pool(match: (g: Group) => boolean) {
    return this.groups.filter((g) => !this.shown.has(g.key) && match(g));
  }

  private nextRun(freshRuns: Group[], now: number): MixPick | null {
    const fresh = freshRuns.length ? freshRuns : this.pool((g) => !g.single && this.isFresh(g));
    if (fresh.length) {
      const brandNew = fresh.filter((g) => this.isNew(g));
      if (brandNew.length) {
        // Newest pack first, then pack order (a pack's first day before its second), topics taking turns.
        brandNew.sort((a, b) => byNewest(a, b) || a.order - b.order);
        return this.take(this.spaced(brandNew)[0], true, "New");
      }
      const group = this.pickWeighted(
        this.spaced(fresh),
        (g) => (1 + 3 * Math.exp(-this.ageDays(g, now) / 3)) * (this.inSeason(g) ? SEASONAL_WEIGHT : 1),
      );
      return this.take(group, true);
    }
    let stale = this.pool((g) => !g.single);
    if (!stale.length) {
      if (!this.groups.some((g) => !g.single)) return null;
      this.newRound();
      stale = this.pool((g) => !g.single);
      if (!stale.length) return null;
    }
    // Longest unseen first, with a little variety among the oldest few. In a season, its
    // topics take every other repeat while they last.
    stale.sort((a, b) => this.lastSeen(a) - this.lastSeen(b));
    this.seasonalTurn = !this.seasonalTurn;
    const seasonal = stale.filter((g) => this.inSeason(g));
    if (this.seasonalTurn && seasonal.length) stale = seasonal;
    const oldest = this.spaced(stale).slice(0, 3);
    return this.take(oldest[Math.floor(this.random() * oldest.length)], false, "From earlier");
  }

  private nextSingle(duringFresh: boolean, now: number): MixPick | null {
    const fresh = this.pool((g) => g.single && this.isFresh(g));
    if (fresh.length) {
      fresh.sort((a, b) => byNewest(a, b) || a.order - b.order);
      const g = fresh[0];
      return this.take(g, true, this.isNew(g) ? "New" : undefined);
    }
    // Once caught up, breaks alternate between a verse from a read passage and an earlier quote or walk.
    const verseTurn = duringFresh || this.verseNext;
    this.verseNext = !verseTurn;
    if (verseTurn) {
      const verse = this.verseFromRead();
      if (verse) return { group: verse, fresh: true };
      if (duringFresh) return null; // don't break up unread runs with repeats
    }
    return this.staleSingle(now) ?? (verseTurn ? null : this.verseAsPick());
  }

  private verseAsPick(): MixPick | null {
    const verse = this.verseFromRead();
    return verse ? { group: verse, fresh: true } : null;
  }

  private staleSingle(now: number): MixPick | null {
    let stale = this.pool((g) => g.single);
    if (!stale.length) {
      if (!this.groups.some((g) => g.single)) return null;
      this.newRound();
      stale = this.pool((g) => g.single);
      if (!stale.length) return null;
    }
    stale.sort((a, b) => this.lastSeen(a) - this.lastSeen(b) || this.ageDays(a, now) - this.ageDays(b, now));
    return this.take(stale[0], false, "From earlier");
  }

  /**
   * A verse card made from a passage the reader has read (its explainer seen): a verse other
   * than the one already shown on its own. Costs nothing to make, so the feed never runs dry.
   */
  private verseFromRead(): Group | null {
    // Rotate through passages: the one drawn from least so far, then the one read longest ago.
    const made = (g: Group) => this.versesFrom.get(g.key) ?? 0;
    const read = this.groups
      .filter((g) => !g.single && g.cards.some((c) => c.type === "explainer" && this.seen[c.id]))
      // …but not the passage that was just on screen.
      .sort(
        (a, b) =>
          Number(a.key === this.lastRun) - Number(b.key === this.lastRun) ||
          made(a) - made(b) ||
          this.lastSeen(a) - this.lastSeen(b),
      );
    for (const g of read) {
      const explainer = g.cards.find((c): c is ExplainerCard => c.type === "explainer");
      if (!explainer || !/:\d/.test(explainer.ref) && !/^\S.*\s\d+$/.test(explainer.ref)) continue;
      // Passages that cross chapters ("Mark 4:35-5:2") can't be split reliably.
      if (/[-–]\s*\d+:/.test(explainer.ref)) continue;
      const chapter = chapterOf(explainer.ref);
      const shownRefs = new Set(g.cards.flatMap((c) => (c.type === "verse" ? [c.ref] : [])));
      const candidates = splitVerses(explainer.passageText).filter(
        (v) =>
          v.text.length >= 50 &&
          v.text.length <= 260 &&
          !shownRefs.has(`${chapter}:${v.verse}`) &&
          !this.versesMade.has(`${explainer.id}-v${v.verse}`) &&
          !this.seen[`${explainer.id}-v${v.verse}`],
      );
      if (!candidates.length) continue;
      const v = candidates[Math.floor(this.random() * candidates.length)];
      const id = `${explainer.id}-v${v.verse}`;
      // The same verse in each translation the passage comes in.
      const texts: Record<string, string> = {};
      for (const [code, passage] of Object.entries(explainer.passageTexts ?? {})) {
        const match = splitVerses(passage).find((x) => x.verse === v.verse);
        if (match) texts[code] = match.text;
      }
      this.versesMade.add(id);
      this.versesFrom.set(g.key, made(g) + 1);
      const card: VerseCard = {
        id,
        ai: false,
        type: "verse",
        ref: `${chapter}:${v.verse}`,
        text: v.text,
        translation: explainer.translation,
        ...(Object.keys(texts).length ? { texts } : {}),
        theme: g.theme,
      };
      return { key: `verse|${id}`, theme: g.theme, date: g.date, release: g.release, single: true, order: 0, cards: [card] };
    }
    return null;
  }

  private take(group: Group, fresh: boolean, tag?: Tag): MixPick {
    this.shown.add(group.key);
    this.order.push(group.key);
    if (this.order.length > 400) this.order.splice(0, 200);
    if (group.theme) this.lastThemes = [group.theme, ...this.lastThemes].slice(0, 2);
    if (!group.single) this.lastRun = group.key;
    if (!fresh) return { group, fresh, tag };
    // Skip the cards already seen, so a half-read passage picks up where it left off.
    return { group: { ...group, cards: group.cards.filter((c) => !this.seen[c.id]) }, fresh, tag };
  }

  /** Everything has had a turn: start a new round, keeping the most recent few out. */
  private newRound() {
    const keepOut = Math.min(8, Math.floor(this.groups.length / 2));
    this.shown = new Set(keepOut ? this.order.slice(-keepOut) : []);
  }

  /** Prefers groups whose topic wasn't just shown (keeps the given order). */
  private spaced(groups: Group[]): Group[] {
    const ok = groups.filter((g) => !g.theme || !this.lastThemes.includes(g.theme));
    return ok.length ? ok : groups;
  }

  private seasonalTurn = false;

  private inSeason(g: Group) {
    return !!g.theme && !!this.seasonal?.has(g.theme.toLowerCase());
  }

  private isFresh(g: Group) {
    return g.cards.some((c) => !this.seen[c.id]);
  }

  private isNew(g: Group) {
    if (g.release === "seed") return false;
    const days = (Date.parse(`${this.today}T12:00:00Z`) - Date.parse(`${g.release}T12:00:00Z`)) / DAY;
    return days <= NEW_WITHIN_DAYS;
  }

  private lastSeen(g: Group) {
    return Math.max(0, ...g.cards.map((c) => this.seen[c.id] ?? 0));
  }

  private ageDays(g: Group, now: number) {
    if (g.date === "seed") return 365;
    const t = new Date(`${g.release}T12:00:00`).getTime();
    return Number.isNaN(t) ? 365 : Math.max(0, (now - t) / DAY);
  }

  private pickWeighted(items: Group[], weight: (g: Group) => number): Group {
    const ws = items.map(weight);
    let r = this.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < items.length; i++) {
      r -= ws[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
}
