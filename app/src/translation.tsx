// The reader's Bible translation. Packs carry every verse and passage in each of these
// (all public domain); a card shows the chosen one, or its own text when it predates them.
// Tap the translation next to any reference to change it.

import { Ionicons } from "@expo/vector-icons";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Text as FitText } from "./components/Fit";
import { loadTranslation, storeTranslation } from "./storage";
import { colors, sans, serif } from "./theme";
import type { ExplainerCard, VerseCard, WalkCard } from "./types";

export const TRANSLATIONS: { code: string; name: string; note: string }[] = [
  { code: "BSB", name: "Berean Standard Bible", note: "Modern and readable" },
  { code: "WEB", name: "World English Bible", note: "Modern, a little more formal" },
  { code: "KJV", name: "King James Version", note: "The classic of 1611" },
  { code: "ASV", name: "American Standard Version", note: "Formal and literal, 1901" },
  { code: "YLT", name: "Young's Literal Translation", note: "Word for word, for close study" },
];
export const DEFAULT_TRANSLATION = "BSB";

interface TranslationState {
  code: string;
  /** Opens the list of translations. */
  choose: () => void;
}

const Ctx = createContext<TranslationState>({ code: DEFAULT_TRANSLATION, choose: () => {} });

export const useTranslation = () => useContext(Ctx);

/** A verse in the reader's translation, and the translation it's actually in. */
export function verseText(card: VerseCard, code: string): { text: string; translation: string } {
  const t = card.texts?.[code];
  return t ? { text: t, translation: code } : { text: card.text, translation: card.translation };
}

export function passageText(card: ExplainerCard, code: string): { text: string; translation: string } {
  const t = card.passageTexts?.[code];
  return t ? { text: t, translation: code } : { text: card.passageText, translation: card.translation };
}

export function keyVerseText(card: WalkCard, code: string): string {
  return card.keyVerse.texts?.[code] ?? card.keyVerse.text;
}

export function TranslationProvider({ children }: { children: React.ReactNode }) {
  const [code, setCode] = useState(DEFAULT_TRANSLATION);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    loadTranslation().then((saved) => {
      if (saved && TRANSLATIONS.some((t) => t.code === saved)) setCode(saved);
    });
  }, []);

  const pick = useCallback((next: string) => {
    setCode(next);
    void storeTranslation(next);
    setOpen(false);
  }, []);

  const value = useMemo(() => ({ code, choose: () => setOpen(true) }), [code]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.heading}>Bible translation</Text>
            {TRANSLATIONS.map((t) => {
              const active = t.code === code;
              return (
                <Pressable
                  key={t.code}
                  style={[styles.row, active && styles.rowActive]}
                  onPress={() => pick(t.code)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={styles.code}>{t.code}</Text>
                  <View style={styles.names}>
                    <Text style={styles.name}>{t.name}</Text>
                    <Text style={styles.note}>{t.note}</Text>
                  </View>
                  {active ? <Ionicons name="checkmark" size={22} color={colors.gold} /> : null}
                </Pressable>
              );
            })}
            <Text style={styles.footer}>All five are in the public domain.</Text>
          </Pressable>
        </Pressable>
      </Modal>
    </Ctx.Provider>
  );
}

/** "Luke 2:19 · BSB ▾": the reference, with the translation as a button. */
export function RefLine({ refText, translation, style }: { refText: string; translation: string; style: object }) {
  const { choose } = useTranslation();
  return (
    <FitText style={style}>
      {refText} ·{" "}
      <FitText onPress={choose} accessibilityRole="button" accessibilityHint="Choose a Bible translation" style={styles.link}>
        {translation}
        <FitText style={styles.caret}> ▾</FitText>
      </FitText>
    </FitText>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", padding: 24 },
  sheet: { backgroundColor: "#16131F", borderRadius: 18, paddingVertical: 20, paddingHorizontal: 16 },
  heading: { color: colors.text, fontFamily: serif, fontSize: 24, marginBottom: 12, paddingHorizontal: 8 },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 8, borderRadius: 12 },
  rowActive: { backgroundColor: "rgba(255,255,255,0.06)" },
  code: { color: colors.gold, fontFamily: sans, fontWeight: "700", fontSize: 15, width: 52 },
  names: { flex: 1 },
  name: { color: colors.text, fontFamily: sans, fontSize: 16 },
  note: { color: colors.text, opacity: 0.6, fontFamily: sans, fontSize: 13, marginTop: 2 },
  footer: { color: colors.text, opacity: 0.45, fontFamily: sans, fontSize: 12, marginTop: 12, paddingHorizontal: 8 },
  link: { textDecorationLine: "underline", textDecorationStyle: "dotted" },
  caret: { fontSize: 11 },
});
