# Manna

A free, scroll-style Bible app for Android and iOS. Full-screen cards you swipe through like a short-video feed: Scripture, plain-language explanations, historical background, Greek and Hebrew word studies, reflection questions, a daily devotional, a chapter-a-day walk through the whole Bible, and quotes from historic Christian voices.

New content arrives every morning ("manna": enough for today, fresh tomorrow).

```
manna/
├── app/          Expo (React Native) app: Android, iOS and web from one codebase
├── generator/    Nightly content generator (Node + Claude API)
├── content/      Published packs: index.json, themes.json, packs/<date>.json, deeper/<topic>.json, state/history.json
└── .github/workflows/daily-pack.yml   Runs the generator every other night and commits the pack
```

## How the content works

Every other night the generator builds one **pack**: two themes, each with two passages (one from the catalog, one suggested by Claude). Every passage gets its key verse and the passage with an explainer, plus one or two rotating extras (background, word study or reflection). Add a devotional, two quotes and the day's chapter-walk stop, and a pack is about 18 cards.

**Spread over two days.** The pack releases half of itself the morning it's made and the rest the next morning (one passage from each theme per day), so something new turns up every day. Each card's `release` date controls this; the split follows `EVERY_N_DAYS` in the workflow.

Where each card comes from:

| Card | Source |
|---|---|
| Scripture verse, full passage, key verses | Fetched from the [Free Use Bible API](https://bible.helloao.org) in five public-domain translations: BSB, WEB, KJV, ASV and YLT. Never written by AI. |
| Voices of the church | Hand-curated, verified public-domain quotes in `generator/data/voices.json`. AI only adds a one-line note connecting the quote to the day. |
| Explainer, background, word study, reflection, devotional, chapter summary | Written by Claude from the real passage text, labeled **AI-assisted** in the app. |

**Seasons and holidays.** `generator/data/seasons.json` lists Advent and Christmas, New Year, Lent, Holy Week, Easter, Pentecost and (US) Thanksgiving. Each has its dates relative to Christmas, Easter or Thanksgiving, its own themes, and passages for each theme. Advent themes stop at Christmas and the Magi start after it (`themeDates`). In a season, one of each pack's two themes is a seasonal one; on the days around the holiday itself (`peak`: Dec 19–26, Holy Week, Easter weekend) both are. The prompts also mention the season. `content/themes.json` lists the season dates for the coming year, and the app uses them: unread passages on in-season topics come up about twice as often, they take every other repeat once everything is read, and they lead the Topics list. Seasonal themes have their own short cooldown (`cooldownDays.seasonalTheme`, 6 days), so each comes back a few times in a long season, with different passages.

**Avoiding repeats.** `content/state/history.json` records when each theme, passage and quote was last used. Each one has a cooldown (`generator/config.json → cooldownDays`). Items off cooldown are picked first (never-used ones before the rest); when everything is on cooldown, the least recently used come back first, so the library cycles around on its own. With the defaults:

- 60 themes, each at most once a month; at two themes every other day, a theme comes back about every two months.
- About 190 catalog passages, 2 per pack, so the catalog cycles in about 6 months (and the 90-day passage cooldown always holds).
- 1 extra passage per theme suggested by Claude. It's checked against the real text and the cooldown list, which keeps the pool growing beyond the catalog.
- A chapter-a-day walk (starting in Mark by default) that wraps from Revelation 22 back to Genesis 1, about 3¼ years per lap.
- The last 40 titles are passed to the model so it doesn't reuse an angle.

**How the feed is ordered.** The feed is one endless scroll of cards, with no headers or divider cards. It opens on the first card you haven't read. New passage runs come first (marked with a small **New** tag), woven together so topics take turns, then older unread ones, recent days slightly favored. Quotes, chapter-walk stops and single verses sit between passage runs as short breaks. When everything is read, the feed simply keeps going with what you've gone longest without seeing, marked **From earlier**, plus single verses drawn from passages you've read. A card's topic chip, or the Topics screen (stacked-cards icon, top right), opens one topic's own feed: just that topic's cards, newest first, each passage's cards together, then its go-deeper cards.

**Going deeper.** Each run the generator also writes 6–10 "go deeper" cards for one of the pack's themes (the one with fewer sets so far; `deeper.themesPerPack` in `config.json`) into `content/deeper/<topic>.json`: a few passages that trace the theme from the Old Testament to the New, with an overview and a reflection. They appear only in that topic's feed, and each time the theme comes back (about every two months) the file gains a new set. `content/themes.json` lists every theme with every day it came up, so a topic's feed can reach its whole history, not just the last 60 days in `index.json`. Turn this off with `deeper.enabled` in `generator/config.json`.

**Theological guardrails** live in the system prompt in `generator/src/claude.ts` and the `tradition` setting in `config.json`. They tell the model to stay within historic creedal orthodoxy, avoid taking sides on intra-Christian debates, never invent quotes or verses, and only state well-established scholarship. Edit `tradition` to match your church background.

## Run the app on your phone (no build needed)

1. Install **Expo Go** from the Play Store (or App Store).
2. On this PC:
   ```powershell
   cd app
   npm install
   npx expo start
   ```
3. Scan the QR code with Expo Go. The phone and PC need to be on the same Wi-Fi.

`npx expo start --web` opens it in a browser instead.

## Turn on nightly content

1. Create a **public** GitHub repo (the app reads packs from raw.githubusercontent.com) and push this folder.
2. Give the nightly job a way to reach Claude, as a repository secret (**Settings → Secrets and variables → Actions**, or `gh secret set <NAME>`):
   - **With a Claude subscription (default, for personal use):** run `npx @anthropic-ai/claude-code setup-token`, sign in, and save the token it prints as `CLAUDE_CODE_OAUTH_TOKEN`. The token lasts a year. Generation then counts against your subscription's usage limits instead of costing extra.
   - **With the Claude API (if you publish the app for other people):** set `"backend": "api"` in `generator/config.json`, save a Console API key as `ANTHROPIC_API_KEY`, and pass it to the "Generate" step in `.github/workflows/daily-pack.yml` instead of the token. Anthropic's terms reserve subscription sign-in for your own use; products serving other people should use an API key.
3. Set `expo.extra.contentBaseUrl` in `app/app.json` to
   `https://raw.githubusercontent.com/<your-user>/<repo>/main/content`.
4. Run the workflow once by hand (**Actions → Daily manna → Run workflow**). After that it makes a new pack every other night at 08:15 UTC. Change `EVERY_N_DAYS` in the workflow to change how often (1 = every night); a manual run always makes a pack.

Generate locally instead:

```powershell
cd generator
npm install
npm install -g @anthropic-ai/claude-code   # the default backend runs Claude Code, signed in with your subscription
npm run generate                 # today's pack
npm run generate -- --backend api   # or bill the Claude API (needs ANTHROPIC_API_KEY)
npm run generate -- --date 2026-12-25 --force
npm run generate:dry             # whole pipeline with placeholder text, no API calls (writes to generator/.dry-run)
npm run serve                    # serve ../content on http://localhost:8090 (add -- --dry for dry-run packs)
```

To point the app at a local server, set `contentBaseUrl` to `http://<your-PC's-LAN-IP>:8090` and restart Expo with `npx expo start --clear`. The app config is baked into the bundle, so a plain restart keeps the old value.

**Cost.** Each pack is 7–8 Claude calls (5–6 for the daily cards, 2 for the go-deeper cards). With the default Claude Code backend they count against your subscription's usage limits. On the API backend, the default `claude-opus-5-5` model costs roughly $0.30–0.70 a day. Change `model` in `generator/config.json` to `claude-sonnet-5-5` or `claude-haiku-5-5` to cut that.

## Install it as a real app (APK)

Expo Go is fine for daily use. For a standalone install:

```powershell
npm install -g eas-cli
cd app
eas build -p android --profile preview   # builds an installable APK in Expo's cloud (free tier)
```

iOS works from the same code. Installing on an iPhone without the App Store needs an Apple Developer account ($99/yr). Expo Go on iOS works without one.

## Extending

- **More voices:** add verified quotes to `generator/data/voices.json`, with a precise source (work, chapter or section). Public-domain sources include Spurgeon's *Morning and Evening*, Matthew Henry's commentary, Augustine, Calvin, Bunyan, à Kempis and the historic catechisms and creeds (most are on ccel.org).
- **More passages / themes:** edit `generator/data/passages.json` and `themes.json`; seasonal ones in `seasons.json`.
- **Translations:** readers pick one by tapping the translation next to any reference ("Luke 2:19 · BSB ▾"). Every pack stores each verse and passage in all five (`texts`, `passageTexts`, `keyVerse.texts`), so this works offline; the card's own `text` is the base translation. Claude writes from the base, `translation` in `config.json` (BSB), so word studies say "in the BSB" when the reader uses another. The list lives in `generator/src/bible.ts` (`TRANSLATIONS`) and `app/src/translation.tsx`. After adding one, run `npx tsx src/generate.ts --add-translations --pack-file ../app/assets/seed-pack.json` in `generator/` to fill it into the published packs, go-deeper sets and the welcome pack.
- **Seed pack:** `generator/seed/seed-draft.json` is the hand-written pack bundled into the app for first launch and offline use. `npm run seed` fills in its scripture text and writes `app/assets/seed-pack.json`.
