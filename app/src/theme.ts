import { Platform } from "react-native";
import type { Card } from "./types";

export const serif = Platform.select({ ios: "Georgia", android: "serif", default: "Georgia, 'Times New Roman', serif" });
export const sans = Platform.select({ ios: "System", android: "sans-serif", default: "system-ui, -apple-system, sans-serif" });

export const colors = {
  text: "#FBF7F0",
  muted: "rgba(251,247,240,0.68)",
  faint: "rgba(251,247,240,0.38)",
  gold: "#E9C46A",
  line: "rgba(251,247,240,0.16)",
  chip: "rgba(0,0,0,0.28)",
};

const verseGradients: [string, string][] = [
  ["#10172E", "#2B2F6B"],
  ["#1B1230", "#53265C"],
  ["#0E2026", "#1F4D5A"],
  ["#2A1710", "#6B3420"],
  ["#141414", "#3A3530"],
  ["#0F1D17", "#2D5A45"],
];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function gradientFor(card: Card | { type: "day" | "mix" | "theme" | "section" | "end"; id: string }): [string, string] {
  switch (card.type) {
    case "verse":
      return verseGradients[hash(card.id) % verseGradients.length];
    case "explainer":
      return ["#16181D", "#2C3140"];
    case "context":
      return ["#1E1A12", "#4A3F24"];
    case "devotional":
      return ["#1F0F1A", "#5B1F3A"];
    case "voice":
      return ["#1C150F", "#3D2C1E"];
    case "wordstudy":
      return ["#0B1F22", "#174A4F"];
    case "quiz":
      return ["#101A33", "#233F7A"];
    case "reflect":
      return ["#15151F", "#3B3552"];
    case "walk":
      return ["#0D1424", "#1E3355"];
    case "day":
    case "theme":
      return ["#0B0B0F", "#2A2118"];
    case "mix":
    case "section":
      return ["#0B0B0F", "#1A2230"];
    default:
      return ["#0B0B0F", "#1C1C24"];
  }
}

export const typeLabel: Record<Card["type"], string> = {
  verse: "Scripture",
  explainer: "What's happening",
  context: "Did you know",
  devotional: "Devotional",
  voice: "Voices of the church",
  wordstudy: "Word study",
  quiz: "Quick quiz",
  reflect: "Reflect",
  walk: "Through the Bible",
};
