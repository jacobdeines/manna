import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import os from "node:os";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * How the generator reaches Claude:
 * - "claude-code": runs the Claude Code CLI in print mode, signed in with a Claude
 *   subscription (CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`). For personal use.
 * - "api": calls the Claude API with ANTHROPIC_API_KEY (billed per use in the Console).
 *   Use this if the app is published for other people.
 */
export type Backend = "claude-code" | "api";

export interface ModelSettings {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  tradition: string;
  backend: Backend;
}

const passageCore = {
  spotlightVerse: z
    .string()
    .describe('The single most striking verse to show on its own, as "chapter:verse" from the bracketed labels'),
  hook: z.string().describe("A 3-8 word kicker shown above the spotlight verse. Not a question, no clickbait."),
  explainer: z.object({
    title: z.string().describe("At most 8 words"),
    body: z.string().describe("60-110 words: what is happening in the passage and what it means"),
  }),
};

/** Optional cards for a passage; each pack rotates which ones a passage gets. */
const passageExtras = {
  context: z.object({
    title: z.string().describe('A "did you know" headline, at most 8 words'),
    body: z.string().describe("40-80 words of well-established historical, cultural or literary background"),
  }),
  wordStudy: z.object({
    englishWord: z.string().describe("The word as it appears in the passage text above"),
    original: z.string().describe("The Hebrew, Aramaic or Greek word in its original script"),
    transliteration: z.string(),
    language: z.string().describe("Hebrew, Aramaic or Greek"),
    strongs: z.string().describe('Strong\'s number such as "G26" or "H2617", or "" if not certain'),
    meaning: z.string().describe("Short gloss, at most 8 words"),
    body: z.string().describe("40-80 words on why this word matters here"),
  }),
  quiz: z.object({
    question: z.string().describe("Answerable from the passage or the explainer"),
    choices: z.array(z.string()).describe("Exactly 4 short choices"),
    answerIndex: z.number().int().describe("0-based index of the correct choice"),
    explanation: z.string().describe("1-2 sentences"),
  }),
  reflect: z.string().describe("One honest, personal reflection question, at most 25 words"),
};
export type PassageExtra = keyof typeof passageExtras;
export const PASSAGE_EXTRAS = Object.keys(passageExtras) as PassageExtra[];

const extraNames: Record<PassageExtra, string> = {
  context: "a background card (historical, cultural or literary)",
  wordStudy: "a word study on one Hebrew, Aramaic or Greek word",
  quiz: "a quick quiz question",
  reflect: "a reflection question",
};

/** Schema for one passage's cards: the core cards plus the extras asked for. */
export function passageSchema(extras: PassageExtra[]) {
  return z.object({
    ...passageCore,
    ...Object.fromEntries(extras.map((e) => [e, passageExtras[e]])),
  });
}
const AllPassageCards = z.object({ ...passageCore, ...passageExtras });
export type PassageCards = z.infer<z.ZodObject<typeof passageCore>> &
  Partial<Omit<z.infer<typeof AllPassageCards>, keyof typeof passageCore>>;

export const DayCards = z.object({
  devotional: z.object({
    ref: z.string().describe("Exactly one of the passage references given"),
    title: z.string().describe("At most 8 words"),
    body: z.string().describe("110-160 words in 2-3 short paragraphs separated by blank lines"),
    application: z.string().describe("One concrete thing to do today, 1-2 sentences"),
    prayer: z.string().describe("40-70 words, addressed to God"),
  }),
  voiceNotes: z
    .array(
      z.object({
        id: z.string(),
        theme: z.string().describe("The one of today's themes this quote fits best, exactly as given"),
        note: z.string().describe("One sentence; do not restate the quote"),
      }),
    )
    .describe("One entry per quote supplied, connecting it to its theme or to today's passages"),
});
export type DayCards = z.infer<typeof DayCards>;

export const WalkSummary = z.object({
  title: z.string().describe("At most 8 words"),
  summary: z.string().describe("60-100 words: what happens in this chapter and why it matters"),
  keyVerse: z.string().describe('Key verse as "chapter:verse" from the bracketed labels'),
  takeaway: z.string().describe("One sentence"),
});
export type WalkSummary = z.infer<typeof WalkSummary>;

export const PassageSuggestions = z.object({
  suggestions: z
    .array(z.object({ ref: z.string().describe('e.g. "Isaiah 26:3-4"'), why: z.string() }))
    .describe("3 candidate passages, best first"),
});
export type PassageSuggestions = z.infer<typeof PassageSuggestions>;

export const DeeperCards = z.object({
  overview: z.object({
    title: z.string().describe("At most 8 words"),
    body: z
      .string()
      .describe("70-120 words: how this theme develops across the whole Bible, from the Old Testament to the New"),
  }),
  passages: z
    .array(
      z.object({
        ref: z.string().describe("Exactly one of the passage references given, in the order given"),
        spotlightVerse: z.string().describe('The verse that best carries the theme, as "chapter:verse" from the bracketed labels'),
        title: z.string().describe("At most 8 words"),
        body: z.string().describe("50-90 words: what this passage adds to the theme that the others do not"),
      }),
    )
    .describe("One entry per passage given"),
  quiz: z.object({
    question: z.string().describe("About how the theme develops across these passages"),
    choices: z.array(z.string()).describe("Exactly 4 short choices"),
    answerIndex: z.number().int().describe("0-based index of the correct choice"),
    explanation: z.string().describe("1-2 sentences"),
  }),
  reflect: z.string().describe("One honest, personal reflection question, at most 25 words"),
});
export type DeeperCards = z.infer<typeof DeeperCards>;

function systemPrompt(tradition: string): string {
  return `You write short, scroll-friendly content for Manna, a phone app that helps people engage with the Bible through a feed of full-screen cards, like a short-video app but for Scripture.

Theological frame: ${tradition}. Stay within historic Christian orthodoxy. Where faithful Christians genuinely disagree (baptism, end times, spiritual gifts, church government and the like), do not take sides: stay on common ground or note the range of views in a few words.

Rules:
- Ground everything in the passage text provided. Never invent Bible verses or put words in a passage that are not there.
- Never invent quotations or attribute words to real people. Quote no author except quotes supplied to you.
- Historical, cultural and linguistic claims must be well established in mainstream scholarship. If you are not sure, leave it out.
- Write for a phone screen: plain, warm, concrete language and short sentences. Explain any technical term. No clichés, hype or emojis.
- Speak to the reader as "you". Do not guilt or lecture; point to God's grace and character.
- Do not repeat the titles or angles listed as recently used.`;
}

/** Runs `claude -p` once and returns its JSON result line. */
function runClaudeCode(args: string[], input: string, timeoutMs: number): Promise<string> {
  const bin = process.env.CLAUDE_BIN ?? "claude";
  return new Promise((resolve, reject) => {
    // Run outside the repo so no project settings or CLAUDE.md files are picked up.
    const child = spawn(bin, args, { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (out.trim()) resolve(out);
      else reject(new Error(`claude exited with code ${code}: ${err.trim().slice(0, 500)}`));
    });
    child.stdin.end(input);
  });
}

export class ContentWriter {
  private client: Anthropic | null = null;
  constructor(private settings: ModelSettings) {}

  private ask<T extends z.ZodType>(schema: T, prompt: string): Promise<z.infer<T>> {
    return this.settings.backend === "api" ? this.askApi(schema, prompt) : this.askClaudeCode(schema, prompt);
  }

  /** Claude Code in print mode, no tools, with the answer constrained to the schema. */
  private async askClaudeCode<T extends z.ZodType>(schema: T, prompt: string): Promise<z.infer<T>> {
    const jsonSchema = z.toJSONSchema(schema) as Record<string, unknown>;
    delete jsonSchema.$schema;
    const args = [
      "-p",
      "--output-format",
      "json",
      "--model",
      this.settings.model,
      "--effort",
      this.settings.effort,
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--system-prompt",
      systemPrompt(this.settings.tradition),
      "--json-schema",
      JSON.stringify(jsonSchema),
    ];
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const raw = await runClaudeCode(args, prompt, 10 * 60_000);
        const line = raw.trim().split("\n").pop() ?? "";
        const result = JSON.parse(line) as {
          is_error?: boolean;
          result?: string;
          structured_output?: unknown;
        };
        if (result.is_error) throw new Error(`claude reported an error: ${result.result ?? "unknown"}`);
        const value = result.structured_output ?? JSON.parse(result.result ?? "");
        return schema.parse(value);
      } catch (e) {
        lastError = e;
        if (attempt < 2) console.warn(`Claude Code call failed, retrying once: ${(e as Error).message}`);
      }
    }
    throw lastError;
  }

  private async askApi<T extends z.ZodType>(schema: T, prompt: string): Promise<z.infer<T>> {
    this.client ??= new Anthropic();
    const response = await this.client.beta.messages.parse({
      model: this.settings.model,
      max_tokens: 16000,
      // If a safety classifier declines (rare for this content), the API re-runs the
      // request on a fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(this.settings.tradition),
      output_config: { effort: this.settings.effort, format: betaZodOutputFormat(schema) },
      messages: [{ role: "user", content: prompt }],
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`model declined: ${response.stop_details?.explanation ?? "no explanation"}`);
    }
    if (response.stop_reason === "max_tokens") throw new Error("response hit max_tokens");
    if (!response.parsed_output) throw new Error("response did not match the schema");
    return response.parsed_output;
  }

  passageCards(args: {
    theme: string;
    ref: string;
    translation: string;
    numberedText: string;
    recentTitles: string[];
    extras: PassageExtra[];
  }): Promise<PassageCards> {
    const wanted = ["a spotlight verse with a short kicker", "an explainer", ...args.extras.map((e) => extraNames[e])];
    return this.ask(
      passageSchema(args.extras),
      `Today's theme: ${args.theme}

Passage: ${args.ref} (${args.translation})
<passage>
${args.numberedText}
</passage>

Recently used titles and angles (do not repeat):
${args.recentTitles.map((t) => `- ${t}`).join("\n") || "- (none yet)"}

Write these cards for this passage: ${wanted.join(", ")}. Let the passage speak on its own terms; connect it to the theme only where that connection is natural.`,
    ) as Promise<PassageCards>;
  }

  dayCards(args: {
    themes: string[];
    passages: { ref: string; text: string }[];
    voices: { id: string; quote: string; author: string; work: string }[];
    recentTitles: string[];
  }): Promise<DayCards> {
    return this.ask(
      DayCards,
      `Today's themes: ${args.themes.join("; ")}

Today's passages:
${args.passages.map((p) => `<passage ref="${p.ref}">\n${p.text}\n</passage>`).join("\n")}

Quotes from historic Christian voices appearing in today's feed (these are verified; do not alter them):
${args.voices.map((v) => `- id=${v.id}: "${v.quote}" (${v.author}, ${v.work})`).join("\n")}

Recently used titles and angles (do not repeat):
${args.recentTitles.map((t) => `- ${t}`).join("\n") || "- (none yet)"}

Write today's devotional, built on one of today's passages, and a one-sentence note for each quote, naming the theme it fits best.`,
    );
  }

  walkSummary(args: { ref: string; translation: string; numberedText: string }): Promise<WalkSummary> {
    return this.ask(
      WalkSummary,
      `This is today's stop on a chapter-by-chapter walk through the whole Bible.

Chapter: ${args.ref} (${args.translation})
<passage>
${args.numberedText}
</passage>

Summarize the chapter for someone reading along.`,
    );
  }

  suggestPassages(args: { theme: string; avoid: string[] }): Promise<PassageSuggestions> {
    return this.ask(
      PassageSuggestions,
      `Today's theme: ${args.theme}

Suggest 3 Bible passages of 3-12 verses that speak to this theme. Favor passages that are less familiar but rewarding, from across both Testaments. Use standard English book names and chapter:verse references. Do not suggest any of these, which were used recently:
${args.avoid.join(", ")}`,
    );
  }

  /** Passages that trace a theme through the Bible, for a topic's "go deeper" cards. */
  threadPassages(args: { theme: string; count: number; avoid: string[] }): Promise<PassageSuggestions> {
    return this.ask(
      PassageSuggestions,
      `Theme: ${args.theme}

A reader has opened this theme to go deeper. Suggest ${args.count + 2} Bible passages of 3-12 verses that together trace how this theme develops across Scripture: start in the Old Testament and end in the New, each adding something the others do not. List them in canonical order. Use standard English book names and chapter:verse references. Do not suggest any of these, which this reader has already seen:
${args.avoid.join(", ") || "(none)"}`,
    );
  }

  deeperCards(args: {
    theme: string;
    translation: string;
    passages: { ref: string; numberedText: string }[];
    recentTitles: string[];
  }): Promise<DeeperCards> {
    return this.ask(
      DeeperCards,
      `Theme: ${args.theme}

These passages (${args.translation}) trace the theme through the Bible, in canonical order:
${args.passages.map((p) => `<passage ref="${p.ref}">\n${p.numberedText}\n</passage>`).join("\n")}

Recently used titles and angles (do not repeat):
${args.recentTitles.map((t) => `- ${t}`).join("\n") || "- (none yet)"}

Write "go deeper" cards for a reader who chose to explore this theme: an overview of the theme across Scripture, a card for each passage showing what it adds, a quiz on how the theme develops, and a reflection question.`,
    );
  }
}
