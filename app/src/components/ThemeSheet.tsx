import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PackSource } from "../content";
import { groupPack } from "../mix";
import { colors, serif } from "../theme";
import type { Card, Pack } from "../types";
import { CardPager } from "./CardPager";
import { cardItems, type FeedItem } from "./CardView";

interface Props {
  /** The theme to show, or null when closed. */
  theme: string | null;
  source: PackSource;
  /** Packs the main feed has already loaded. */
  loaded: Pack[];
  savedIds: Set<string>;
  onToggleLike: (card: Card) => void;
  onShare: (card: Card) => void;
  onVisible: (index: number, item: FeedItem) => void;
  onClose: () => void;
}

/** Every card on one topic, in pack order (newest pack first), then its go-deeper cards. */
export function ThemeSheet({ theme, source, loaded, savedIds, onToggleLike, onShare, onVisible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<FeedItem[] | null>(null);

  useEffect(() => {
    if (!theme) return;
    let alive = true;
    setItems(null);
    source.topic(theme, loaded).then(({ packs, deeper }) => {
      if (!alive) return;
      // Just this topic's cards: newest pack first, each passage's cards together (older packs
      // stored passages interleaved), then the topic's go-deeper sets.
      const cards = [
        ...packs.flatMap((p) => groupPack(p).flatMap((g) => g.cards)),
        ...deeper.flatMap((s) => s.cards),
      ];
      setItems(cards.flatMap((card) => cardItems(card, card.id)));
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
