import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PackSource } from "../content";
import type { SeenMap } from "../storage";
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

/** Card ids start with their pack's date ("2026-12-10-verse-1", "seed-3"). */
const dateOfId = (id: string) => (id.startsWith("seed-") ? "seed" : id.slice(0, 10));

/** Every topic so far, most recent first. Tapping one opens its topic feed. */
export function TopicsSheet({ visible, source, loaded, seen, refreshKey, onOpen, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [seenByDate, setSeenByDate] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const counts: Record<string, number> = {};
    for (const id of Object.keys(seen)) {
      const d = dateOfId(id);
      counts[d] = (counts[d] ?? 0) + 1;
    }
    setSeenByDate(counts);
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
        const read = Math.min(total, t.dates.reduce((sum, d) => sum + (seenByDate[d] ?? 0), 0));
        return { ...t, total, share: total ? read / total : 0 };
      }),
    [topics, seenByDate],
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
                accessibilityLabel={`${item.theme}, ${item.total} cards`}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.theme}</Text>
                  <Text style={styles.meta}>
                    {dayLabel(item.dates[0])}
                    {item.dates.length > 1 ? ` · ${item.dates.length} days` : ""} · {item.cardCount} cards
                  </Text>
                  {item.deeperCount ? (
                    <View style={styles.deeper}>
                      <Ionicons name="compass-outline" size={13} color={colors.gold} />
                      <Text style={styles.deeperText}>{item.deeperCount} to go deeper</Text>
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
  meta: { color: colors.muted, fontFamily: sans, fontSize: 13, marginTop: 4 },
  deeper: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
  deeperText: { color: colors.gold, fontFamily: sans, fontSize: 12, fontWeight: "600" },
  track: { height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.08)", marginTop: 12, overflow: "hidden" },
  fill: { height: 3, backgroundColor: colors.gold, opacity: 0.7 },
});
