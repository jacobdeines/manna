// The church year and a few holidays. In a season's window, the generator gives some of each
// pack's theme slots to that season's themes, and themes.json tells the app which topics are in
// season so its feed can favor them.

export type Anchor = "advent" | "christmas" | "epiphany" | "newYear" | "easter" | "thanksgiving";

export interface Offset {
  anchor: Anchor;
  days: number;
}

export interface Season {
  id: string;
  name: string;
  from: Offset;
  to: Offset;
  /** The days around the holiday itself: every theme slot goes to the season. */
  peak?: { from: Offset; to: Offset };
  /** Each theme with the passages that suit it, used before any model-suggested ones. */
  themes: Record<string, string[]>;
  /** Themes that only suit part of the season, e.g. Advent themes end before Christmas. */
  themeDates?: Record<string, { from?: Offset; to?: Offset }>;
}

/** A season's dates in one year, "YYYY-MM-DD", inclusive. */
export interface SeasonWindow {
  id: string;
  name: string;
  from: string;
  to: string;
  peakFrom?: string;
  peakTo?: string;
  themes: string[];
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const plus = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Western Easter (anonymous Gregorian algorithm). */
function easter(y: number): string {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

/** The anchor dates for a "season year": Advent of `y` through Epiphany and New Year of `y + 1`. */
function anchors(y: number): Record<Anchor, string> {
  const christmas = iso(y, 12, 25);
  // First Sunday of Advent: the fourth Sunday before Christmas.
  const sundayBefore = plus(christmas, -(weekday(christmas) || 7));
  const nov1 = iso(y, 11, 1);
  return {
    advent: plus(sundayBefore, -21),
    christmas,
    epiphany: iso(y + 1, 1, 6),
    newYear: iso(y + 1, 1, 1),
    easter: easter(y),
    // US Thanksgiving: the fourth Thursday of November.
    thanksgiving: plus(nov1, ((4 - weekday(nov1) + 7) % 7) + 21),
  };
}

export function windowsFor(seasons: Season[], year: number): SeasonWindow[] {
  const a = anchors(year);
  const at = (o: Offset) => plus(a[o.anchor], o.days);
  return seasons.map((s) => ({
    id: s.id,
    name: s.name,
    from: at(s.from),
    to: at(s.to),
    ...(s.peak ? { peakFrom: at(s.peak.from), peakTo: at(s.peak.to) } : {}),
    themes: Object.keys(s.themes),
  }));
}

/** Season windows that haven't ended by `date`, through about a year ahead, soonest first. */
export function upcomingWindows(seasons: Season[], date: string): SeasonWindow[] {
  const y = Number(date.slice(0, 4));
  const horizon = plus(date, 400);
  return [y - 1, y, y + 1]
    .flatMap((year) => windowsFor(seasons, year))
    .filter((w) => w.to >= date && w.from <= horizon)
    .sort((p, q) => p.from.localeCompare(q.from));
}

/** The seasons `date` falls in: whether it's a peak day, and the themes that suit that day. */
export function activeSeasons(
  seasons: Season[],
  date: string,
): { season: Season; peak: boolean; themes: string[] }[] {
  const windows = upcomingWindows(seasons, date).filter((w) => w.from <= date && date <= w.to);
  return windows.map((w) => {
    const season = seasons.find((s) => s.id === w.id)!;
    // Anchors are relative to the season year the window started in.
    const a = anchors(Number(w.from.slice(0, 4)));
    const at = (o: Offset) => plus(a[o.anchor], o.days);
    const themes = Object.keys(season.themes).filter((t) => {
      const d = season.themeDates?.[t];
      return (!d?.from || at(d.from) <= date) && (!d?.to || date <= at(d.to));
    });
    return { season, peak: !!w.peakFrom && w.peakFrom <= date && date <= w.peakTo!, themes };
  });
}
