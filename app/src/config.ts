import Constants from "expo-constants";

/**
 * Where the nightly packs are published: a folder containing index.json and packs/<date>.json.
 * With a public GitHub repo this is e.g.
 *   https://raw.githubusercontent.com/<you>/manna/main/content
 * Set it in app.json under expo.extra.contentBaseUrl. Empty = bundled seed pack only.
 */
export const CONTENT_BASE_URL: string =
  ((Constants.expoConfig?.extra as { contentBaseUrl?: string } | undefined)?.contentBaseUrl ?? "").replace(/\/$/, "");
