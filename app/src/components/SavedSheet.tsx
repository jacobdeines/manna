import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, sans, serif, typeLabel } from "../theme";
import { useTranslation } from "../translation";
import type { Card } from "../types";

export function cardSnippet(card: Card, translation?: string): string {
  switch (card.type) {
    case "verse":
      return (translation && card.texts?.[translation]) || card.text;
    case "voice":
      return `“${card.quote}” (${card.author})`;
    case "quiz":
      return card.question;
    case "reflect":
      return card.prompt;
    case "wordstudy":
      return `${card.original} (${card.transliteration}): ${card.meaning}`;
    default:
      return card.title;
  }
}

export function SavedSheet({ visible, saved, onClose, onRemove }: {
  visible: boolean;
  saved: Card[];
  onClose: () => void;
  onRemove: (card: Card) => void;
}) {
  const insets = useSafeAreaInsets();
  const { code } = useTranslation();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} transparent>
      <View style={[styles.sheet, { paddingTop: insets.top + 12, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.heading}>Saved</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={28} color={colors.text} />
          </Pressable>
        </View>
        <FlatList
          data={saved}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ padding: 20, gap: 12 }}
          ListEmptyComponent={
            <Text style={styles.empty}>Double-tap any card, or tap the heart, to keep it here.</Text>
          }
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.type}>{(item.label ?? typeLabel[item.type]).toUpperCase()}</Text>
                <Text style={styles.snippet} numberOfLines={4}>
                  {cardSnippet(item, code)}
                </Text>
                {"ref" in item && item.ref ? <Text style={styles.ref}>{item.ref}</Text> : null}
              </View>
              <Pressable onPress={() => onRemove(item)} hitSlop={10} accessibilityLabel="Remove">
                <Ionicons name="heart" size={22} color="#FF5A6E" />
              </Pressable>
            </View>
          )}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: "#0E0D12" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20 },
  heading: { color: colors.text, fontFamily: serif, fontSize: 30 },
  empty: { color: colors.muted, fontFamily: sans, fontSize: 16, textAlign: "center", marginTop: 60 },
  row: {
    flexDirection: "row",
    gap: 14,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.05)",
    alignItems: "flex-start",
  },
  type: { color: colors.gold, fontFamily: sans, fontSize: 11, letterSpacing: 1.4, marginBottom: 6 },
  snippet: { color: colors.text, fontFamily: serif, fontSize: 17, lineHeight: 24 },
  ref: { color: colors.muted, fontFamily: sans, fontSize: 13, marginTop: 6 },
});
