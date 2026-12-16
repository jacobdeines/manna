import React, { useEffect, useRef, useState, type RefObject } from "react";
import { ActivityIndicator, FlatList, LayoutChangeEvent, View, type ListViewToken } from "react-native";
import { colors } from "../theme";
import type { Card } from "../types";
import { useWebPaging } from "../webPaging";
import { CardView, type FeedItem } from "./CardView";

interface Props {
  items: FeedItem[];
  savedIds: Set<string>;
  onToggleLike: (card: Card) => void;
  onShare: (card: Card) => void;
  onOpenTheme?: (theme: string) => void;
  onEndReached?: () => void;
  /** The item now filling the screen. */
  onVisible?: (index: number, item: FeedItem) => void;
  /** Where to show: jumps to `index` when the list appears and whenever `token` changes. */
  anchor?: { index: number; token: number };
  /** Ignore keyboard paging (another sheet is on top). */
  paused?: boolean;
  listRef?: RefObject<FlatList<FeedItem> | null>;
}

/** A full-screen, one-card-at-a-time vertical pager. */
export function CardPager({
  items,
  savedIds,
  onToggleLike,
  onShare,
  onOpenTheme,
  onEndReached,
  onVisible,
  anchor = { index: 0, token: 0 },
  paused = false,
  listRef,
}: Props) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const ownRef = useRef<FlatList<FeedItem>>(null);
  const list = listRef ?? ownRef;
  const visible = useRef(onVisible);
  visible.current = onVisible;
  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const first = viewableItems[0];
    if (first && first.index != null) visible.current?.(first.index, first.item as FeedItem);
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;
  const ready = !!size && items.length > 0;

  useWebPaging(list, size?.height, ready, paused);

  // `initialScrollIndex` alone renders the right cards but doesn't scroll on web, and it
  // is ignored after mount, so jump explicitly once the items are on screen.
  const height = size?.height;
  useEffect(() => {
    if (!ready || !height) return;
    const offset = Math.min(anchor.index, items.length - 1) * height;
    requestAnimationFrame(() => list.current?.scrollToOffset({ offset, animated: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor.token, ready]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size || size.width !== width || size.height !== height) setSize({ width, height });
  };

  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      {size && ready ? (
        <FlatList
          ref={list}
          data={items}
          keyExtractor={(i) => i.key}
          renderItem={({ item }) => (
            <CardView
              item={item}
              width={size.width}
              height={size.height}
              liked={item.kind === "card" && savedIds.has(item.card.id)}
              onToggleLike={onToggleLike}
              onShare={onShare}
              onOpenTheme={onOpenTheme}
            />
          )}
          extraData={savedIds}
          initialScrollIndex={Math.min(anchor.index, items.length - 1)}
          pagingEnabled
          snapToInterval={size.height}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => ({ length: size.height, offset: size.height * index, index })}
          onEndReached={onEndReached}
          onEndReachedThreshold={3}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={viewabilityConfig}
          windowSize={5}
          initialNumToRender={2}
          maxToRenderPerBatch={3}
        />
      ) : (
        <ActivityIndicator color={colors.gold} style={{ flex: 1 }} />
      )}
    </View>
  );
}
