import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PackSource } from "../content";
import { localDate, type SeenMap } from "../storage";
import { colors, sans, serif } from "../theme";
import type { Pack, Topic } from "../types";

interface Props {
  visible: boolean;
  source: PackSource;
  /** Packs the main feed has already loaded. */
  loaded: Pack[];
  seen: SeenMap;
  /** Changes when a topic feed closes, so the read bars catch up. */
  refreshKey?: unknown;
  onOpen: (theme: string) => void;
  onClose: () => void;
}

const dayLabel = (date: string) =>
  date === "seed"
    ? "Welcome pack"
    : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Card ids start with their pack's date and, in newer packs, the theme ("2026-12-21-grace-verse-1"). */
const prefixesFor = (t: Topic) => t.idPrefixes ?? t.dates.map((d) => (d === "seed" ? "seed-" : `${d}-`));

const daysAgo = (date: string) =>
  date === "seed" ? Infinity : (Date.parse(`${localDate()}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000;

/** Every topic so far, most recent first. Tapping one opens its topic feed. */
export function TopicsSheet({ visible, source, loaded, seen, refreshKey, onOpen, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [seenIds, setSeenIds] = useState<string[]>([]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setSeenIds(Object.keys(seen));
    source.topics(loaded).then((t) => alive && setTopics(t));
    return () => {
      alive = false;
    };
    // Refresh each time the sheet opens or a topic feed closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, refreshKey]);

  const rows = useMemo(
    () =>
      (topics ?? []).map((t) => {
        const total = t.cardCount + t.deeperCount;
        const prefixes = prefixesFor(t);
        // Verses the feed makes from passages ("…-explainer-2-v5") aren't part of the topic's count.
        const mine = seenIds.filter((id) => !/-v\d+$/.test(id) && prefixes.some((p) => id.startsWith(p)));
        const read = Math.min(total, mine.length);
        const readDaily = mine.filter((id) => !id.includes("-deeper-")).length;
        const share = total ? read / total : 0;
        // "New" while the latest day's cards (not the go-deeper ones) are still unread.
        return { ...t, total, share, isNew: daysAgo(t.dates[0]) <= 1 && readDaily < t.cardCount };
      }),
    [topics, seenIds],
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} transparent>
      <View style={[styles.sheet, { paddingTop: insets.top + 12, paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
          <Text style={styles.heading}>Topics</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={28} color={colors.text} />
          </Pressable>
        </View>
        {topics ? (
          <FlatList
            data={rows}
            keyExtractor={(t) => t.theme}
            contentContainerStyle={{ padding: 20, gap: 12 }}
            ListHeaderComponent={
              <Text style={styles.intro}>Every theme so far, newest first. Open one for all of its cards.</Text>
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onOpen(item.theme)}
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel={item.theme}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.theme}</Text>
                  <View style={styles.metaRow}>
                    {item.isNew ? (
                      <View style={styles.newTag}>
                        <Text style={styles.newTagText}>New</Text>
                      </View>
                    ) : null}
                    <Text style={styles.meta}>{dayLabel(item.dates[0])}</Text>
                  </View>
                  {item.deeperCount ? (
                    <View style={styles.deeper}>
                      <Ionicons name="compass-outline" size={13} color={colors.gold} />
                      <Text style={styles.deeperText}>Go deeper</Text>
                    </View>
                  ) : null}
                  <View style={styles.track}>
                    <View style={[styles.fill, { width: `${Math.round(item.share * 100)}%` }]} />
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.faint} />
              </Pressable>
            )}
          />
        ) : (
          <ActivityIndicator color={colors.gold} style={{ marginTop: 60 }} />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: "#0E0D12" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20 },
  heading: { color: colors.text, fontFamily: serif, fontSize: 30 },
  intro: { color: colors.muted, fontFamily: sans, fontSize: 14, lineHeight: 20, marginBottom: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  name: { color: colors.text, fontFamily: serif, fontSize: 21, lineHeight: 28 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
  meta: { color: colors.muted, fontFamily: sans, fontSize: 13 },
  newTag: { backgroundColor: colors.gold, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 },
  newTagText: { color: "#1A1408", fontFamily: sans, fontSize: 10, fontWeight: "700", letterSpacing: 0.4 },
  deeper: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
  deeperText: { color: colors.gold, fontFamily: sans, fontSize: 12, fontWeight: "600" },
  track: { height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.08)", marginTop: 12, overflow: "hidden" },
  fill: { height: 3, backgroundColor: colors.gold, opacity: 0.7 },
});
