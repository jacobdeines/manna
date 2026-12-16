import type { SeenMap } from "./storage";
import type { Card, Pack } from "./types";

/**
 * A run of cards that belong together: one passage's verse, explainer, quiz and so on,
 * or a single stand-alone card (devotional, quote, chapter walk). The mixed feed shuffles
 * groups, never the cards inside one, so a quiz never shows up before its passage.
 */
export interface Group {
  key: string;
  theme: string;
  date: string;
  cards: Card[];
}

const DAY = 86_400_000;
const PASSAGE_TYPES = new Set<Card["type"]>(["verse", "explainer", "context", "wordstudy", "quiz", "reflect"]);

/** "Exodus 16:11-18" -> "Exodus 16", "1 John 4:7" -> "1 John 4". */
export function chapterOf(ref: string): string {
  const m = /^(.+?\s\d+)(?=[:\s.,–-]|$)/.exec(ref.trim());
  return (m ? m[1] : ref.trim()).replace(/^Psalms\b/, "Psalm");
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
      g = { key: `${pack.date}|${k}`, theme: pack.theme, date: pack.date, cards: [] };
      groups.set(k, g);
    }
    g.cards.push(card);
  }
  return [...groups.values()];
}

/** Newest first, with the bundled welcome pack ("seed") always oldest. */
export function byNewest(a: { date: string }, b: { date: string }): number {
  if (a.date === b.date) return 0;
  if (a.date === "seed") return 1;
  if (b.date === "seed") return -1;
  return b.date.localeCompare(a.date);
}

export interface MixPick {
  group: Group;
  /** true when the group still had cards the reader hasn't seen. */
  fresh: boolean;
}

/**
 * Chooses what comes after today's pack, one group at a time:
 * - groups with unseen cards first, with a gentle boost for the last few days, so a
 *   half-read pack drifts back in without ever becoming a backlog;
 * - no theme twice in a row;
 * - once everything is seen, revisit groups, longest-unseen most likely;
 * - nothing repeats within a session until every group has had a turn.
 */
export class Mixer {
  private groups: Group[] = [];
  private keys = new Set<string>();
  private shown = new Set<string>();
  private order: string[] = [];
  private lastThemes: string[] = [];

  constructor(
    private seen: SeenMap,
    private random: () => number = Math.random,
  ) {}

  add(packs: Pack[], alreadyShown = false) {
    for (const pack of packs) {
      for (const g of groupPack(pack)) {
        if (this.keys.has(g.key)) continue;
        this.keys.add(g.key);
        this.groups.push(g);
        if (alreadyShown) this.markShown(g.key);
      }
    }
  }

  get size() {
    return this.groups.length;
  }

  /** Unseen groups still waiting their turn this session. */
  freshLeft(): number {
    return this.groups.filter((g) => !this.shown.has(g.key) && this.isFresh(g)).length;
  }

  next(now = Date.now()): MixPick | null {
    if (!this.groups.length) return null;
    let pool = this.groups.filter((g) => !this.shown.has(g.key));
    if (!pool.length) {
      // Everything has had a turn: start a new round, keeping the last few out.
      const keepOut = Math.min(8, Math.floor(this.groups.length / 2));
      this.shown = new Set(keepOut ? this.order.slice(-keepOut) : []);
      pool = this.groups.filter((g) => !this.shown.has(g.key));
    }
    const fresh = pool.filter((g) => this.isFresh(g));
    const tier = fresh.length ? fresh : pool;
    const spaced = tier.filter((g) => !this.lastThemes.includes(g.theme));
    const candidates = spaced.length ? spaced : tier;

    const weight = (g: Group) =>
      fresh.length
        ? 1 + 3 * Math.exp(-this.ageDays(g, now) / 3)
        : Math.max(0.05, Math.min(1, (now - this.lastSeen(g)) / (30 * DAY)));
    const group = this.pickWeighted(candidates, weight);

    this.markShown(group.key);
    this.lastThemes = [group.theme, ...this.lastThemes].slice(0, 2);
    if (!fresh.length) return { group, fresh: false };
    // Skip the cards already seen, so a half-read passage picks up where it left off.
    return { group: { ...group, cards: group.cards.filter((c) => !this.seen[c.id]) }, fresh: true };
  }

  private markShown(key: string) {
    this.shown.add(key);
    this.order.push(key);
    if (this.order.length > 200) this.order.splice(0, 100);
  }

  private isFresh(g: Group) {
    return g.cards.some((c) => !this.seen[c.id]);
  }

  private lastSeen(g: Group) {
    return Math.max(0, ...g.cards.map((c) => this.seen[c.id] ?? 0));
  }

  private ageDays(g: Group, now: number) {
    if (g.date === "seed") return 365;
    const t = new Date(`${g.date}T12:00:00`).getTime();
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
