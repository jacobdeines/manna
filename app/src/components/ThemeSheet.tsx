import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PackSource } from "../content";
import type { SeenMap } from "../storage";
import { colors, serif } from "../theme";
import type { Card, Pack } from "../types";
import { CardPager } from "./CardPager";
import type { FeedItem } from "./CardView";

interface Props {
  /** The theme to show, or null when closed. */
  theme: string | null;
  source: PackSource;
  /** Packs the main feed has already loaded. */
  loaded: Pack[];
  savedIds: Set<string>;
  /** Cards already read, to decide which section comes first. */
  seen: SeenMap;
  onToggleLike: (card: Card) => void;
  onShare: (card: Card) => void;
  onVisible: (index: number, item: FeedItem) => void;
  onClose: () => void;
}

/**
 * Everything on one theme: its go-deeper cards and every card from the days it came up,
 * newest first. Whichever part still has unread cards comes first.
 */
export function ThemeSheet({ theme, source, loaded, savedIds, seen, onToggleLike, onShare, onVisible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<FeedItem[] | null>(null);

  useEffect(() => {
    if (!theme) return;
    let alive = true;
    setItems(null);
    source.topic(theme, loaded).then(({ packs, deeper }) => {
      if (!alive) return;
      const daily = packs.flatMap((p) => p.cards);
      const extra = deeper.flatMap((s) => s.cards);
      const asItems = (cards: Card[]) => cards.map((card): FeedItem => ({ kind: "card", key: card.id, card }));
      const header: FeedItem = {
        kind: "theme",
        key: `theme-${theme}`,
        theme,
        count: daily.length,
        days: packs.length,
        deeper: extra.length,
      };
      if (!extra.length) {
        setItems([header, ...asItems(daily)]);
        return;
      }
      const deeperPart: FeedItem[] = [
        {
          kind: "section",
          key: "section-deeper",
          icon: "compass-outline",
          title: "Go deeper",
          body: `Passages that trace ${theme.toLowerCase()} through the whole Bible.`,
        },
        ...asItems(extra),
      ];
      const dailyPart: FeedItem[] = daily.length
        ? [
            {
              kind: "section",
              key: "section-daily",
              icon: "calendar-outline",
              title: "From the daily feed",
              body: packs.length > 1 ? `Every card from the ${packs.length} days on this topic.` : "Every card from the day this was the topic.",
            },
            ...asItems(daily),
          ]
        : [];
      const unread = (cards: Card[]) => cards.some((c) => !seen[c.id]);
      const deeperFirst = unread(extra) || !unread(daily);
      setItems([header, ...(deeperFirst ? [...deeperPart, ...dailyPart] : [...dailyPart, ...deeperPart])]);
    });
    return () => {
      alive = false;
    };
    // Only reload when a different theme opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  return (
    <Modal visible={!!theme} animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        {items ? (
          <CardPager
            items={items}
            savedIds={savedIds}
            onToggleLike={onToggleLike}
            onShare={onShare}
            onVisible={onVisible}
          />
        ) : (
          <ActivityIndicator color={colors.gold} style={{ flex: 1 }} />
        )}
        <View style={[styles.topBar, { top: insets.top + 10 }]} pointerEvents="box-none">
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Back to feed" style={styles.back}>
            <Ionicons name="chevron-down" size={26} color={colors.text} />
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {theme}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B0B0F" },
  topBar: { position: "absolute", left: 14, right: 20, flexDirection: "row", alignItems: "center", gap: 8 },
  back: { padding: 4 },
  title: { color: colors.text, fontFamily: serif, fontSize: 20, flexShrink: 1 },
});
