import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PackSource } from "../content";
import { byNewest, Mixer } from "../mix";
import { loadSaved, loadSeen, localDate, storeSaved, storeSeen, touchStreak, type SeenMap } from "../storage";
import { colors, sans, serif } from "../theme";
import type { Card, Pack } from "../types";
import { CardPager } from "./CardPager";
import { cardItems, type FeedItem } from "./CardView";
import { cardSnippet, SavedSheet } from "./SavedSheet";
import { ThemeSheet } from "./ThemeSheet";
import { TopicsSheet } from "./TopicsSheet";

function shareText(card: Card): string {
  const ref = "ref" in card && card.ref ? `\n— ${card.ref}` : "";
  return `${cardSnippet(card)}${card.type === "verse" ? ref : ""}\n\nvia Manna`;
}

/** How many groups to add to the feed at a time. */
const MIX_BATCH = 8;
/** Keep at least this many unread groups on hand before reaching for older packs. */
const FRESH_RESERVE = 12;

/**
 * The main feed: one endless scroll with no day headers. It opens on the first unread card;
 * new passage runs come first, then older unread ones, with quotes and single verses as
 * breaks, and repeats once everything is read (see Mixer).
 */
export function Feed() {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [anchor, setAnchor] = useState({ index: 0, token: 0 });
  /** Newer material is ready but the reader is mid-scroll: offer it instead of jumping. */
  const [pending, setPending] = useState<Pack[] | null>(null);
  const [saved, setSaved] = useState<Card[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [openTheme, setOpenTheme] = useState<string | null>(null);
  const [showTopics, setShowTopics] = useState(false);
  const [streak, setStreak] = useState(0);
  const source = useRef(new PackSource()).current;
  const list = useRef<FlatList<FeedItem>>(null);
  const seen = useRef<SeenMap>({});
  const packs = useRef<Pack[]>([]);
  const mixer = useRef<Mixer | null>(null);
  /** The mixer a fill is running for, so a rebuild can start its own. */
  const filling = useRef<Mixer | null>(null);
  const archiveDone = useRef(false);
  const endShown = useRef(false);
  const seq = useRef(0);
  const moved = useRef(false);
  /** The local date the feed was laid out for, to notice a new day's release. */
  const builtFor = useRef("");
  const seenWrite = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** The next few groups from the mixer, as feed items. */
  const mixItems = useCallback((count: number): FeedItem[] => {
    const m = mixer.current;
    const out: FeedItem[] = [];
    for (let i = 0; m && i < count; i++) {
      const pick = m.next();
      if (!pick) break;
      // "All caught up" once nothing unread is left anywhere, before the first repeat.
      if (!pick.fresh && archiveDone.current && !endShown.current) {
        endShown.current = true;
        out.push({ kind: "end", key: `end-${++seq.current}` });
      }
      for (const card of pick.group.cards) {
        out.push(...cardItems(card, `${card.id}#${++seq.current}`, pick.group.theme, pick.tag));
      }
    }
    return out;
  }, []);

  /** Lay the feed out again from the top, with every pack as released today. */
  const rebuild = useCallback(
    (all: Pack[]) => {
      const unique = [...new Map(all.map((p) => [p.date, source.current(p)])).values()].sort(byNewest);
      if (!unique.length) return;
      packs.current = unique;
      builtFor.current = localDate();
      const m = new Mixer(seen.current, builtFor.current);
      m.add(unique);
      mixer.current = m;
      archiveDone.current = false;
      endShown.current = false;
      moved.current = false;

      // A brand-new reader gets a welcome screen; everyone else opens on the first unread card.
      const head: FeedItem[] = Object.keys(seen.current).length ? [] : [{ kind: "welcome", key: "welcome" }];
      setItems(head);
      setAnchor((a) => ({ index: 0, token: a.token + 1 }));
      void fillRef.current();
    },
    [source],
  );

  /** Top up the mixed feed, pulling in older packs while unread material runs low. */
  const fill = useCallback(async () => {
    const m = mixer.current;
    if (!m || filling.current === m) return;
    filling.current = m;
    try {
      while (!archiveDone.current && m.freshLeft() < FRESH_RESERVE) {
        const pack = await source.older();
        if (!pack) {
          archiveDone.current = true;
          break;
        }
        if (!packs.current.some((p) => p.date === pack.date)) packs.current.push(pack);
        m.add([pack]);
      }
      if (m !== mixer.current) return; // the feed was rebuilt meanwhile
      const more = mixItems(MIX_BATCH);
      if (more.length) setItems((prev) => [...prev, ...more]);
    } finally {
      if (filling.current === m) filling.current = null;
    }
  }, [mixItems, source]);
  const fillRef = useRef(fill);
  fillRef.current = fill;

  /** Looks for newer packs, or a new day releasing more of the ones on hand. */
  const checkForNew = useCallback(async () => {
    const newDay = builtFor.current !== localDate();
    const newer = await source.refresh();
    if (!newer.length && !newDay) return;
    if (!moved.current) rebuild([...newer, ...packs.current]);
    else setPending((prev) => [...(prev ?? []), ...newer]);
  }, [rebuild, source]);

  useEffect(() => {
    (async () => {
      setStreak(await touchStreak());
      setSaved(await loadSaved());
      seen.current = await loadSeen();
      rebuild(await source.initial());
      await checkForNew();
    })();
    // Coming back to the app on a later day (or after a while) picks up what's new.
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void touchStreak().then(setStreak);
        void checkForNew();
      }
    });
    return () => sub.remove();
  }, [rebuild, source, checkForNew]);

  const onVisible = useCallback((index: number, item: FeedItem) => {
    if (index !== 0) moved.current = true;
    // A card spread over several screens counts as seen on its last one.
    if (item.kind !== "card" || item.partial) return;
    seen.current[item.card.id] = Date.now();
    if (seenWrite.current) clearTimeout(seenWrite.current);
    seenWrite.current = setTimeout(() => storeSeen(seen.current), 1500);
  }, []);

  const toggleLike = useCallback((card: Card) => {
    setSaved((prev) => {
      const next = prev.some((c) => c.id === card.id) ? prev.filter((c) => c.id !== card.id) : [card, ...prev];
      storeSaved(next);
      return next;
    });
  }, []);

  const share = useCallback((card: Card) => {
    Share.share({ message: shareText(card) }).catch(() => {});
  }, []);

  const savedIds = useMemo(() => new Set(saved.map((c) => c.id)), [saved]);

  return (
    <View style={styles.root}>
      <CardPager
        items={items}
        savedIds={savedIds}
        onToggleLike={toggleLike}
        onShare={share}
        onOpenTheme={setOpenTheme}
        onEndReached={fill}
        onVisible={onVisible}
        anchor={anchor}
        paused={showSaved || showTopics || !!openTheme}
        listRef={list}
      />

      <View style={[styles.topBar, { top: insets.top + 10 }]} pointerEvents="box-none">
        <Text style={styles.wordmark}>manna</Text>
        <View style={styles.topRight}>
          {streak > 0 ? (
            <View style={styles.streak} accessibilityLabel={`${streak} day streak`}>
              <Ionicons name="flame" size={16} color="#FF9F43" />
              <Text style={styles.streakText}>{streak}</Text>
            </View>
          ) : null}
          <Pressable onPress={() => setShowTopics(true)} hitSlop={10} accessibilityLabel="Topics">
            <Ionicons name="albums-outline" size={23} color={colors.text} />
          </Pressable>
          <Pressable onPress={() => setShowSaved(true)} hitSlop={10} accessibilityLabel="Saved cards">
            <Ionicons name="bookmark-outline" size={24} color={colors.text} />
          </Pressable>
        </View>
      </View>

      {pending ? (
        <Pressable
          style={[styles.pill, { top: insets.top + 54 }]}
          onPress={() => {
            rebuild([...pending, ...packs.current]);
            setPending(null);
          }}
        >
          <Ionicons name="arrow-up" size={14} color="#1A1408" />
          <Text style={styles.pillText}>New cards</Text>
        </Pressable>
      ) : null}

      <SavedSheet visible={showSaved} saved={saved} onClose={() => setShowSaved(false)} onRemove={toggleLike} />
      <TopicsSheet
        visible={showTopics}
        source={source}
        loaded={packs.current}
        seen={seen.current}
        refreshKey={openTheme}
        onOpen={setOpenTheme}
        onClose={() => setShowTopics(false)}
      />
      <ThemeSheet
        theme={openTheme}
        source={source}
        loaded={packs.current}
        savedIds={savedIds}
        seen={seen.current}
        onToggleLike={toggleLike}
        onShare={share}
        onVisible={onVisible}
        onClose={() => setOpenTheme(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B0B0F" },
  topBar: { position: "absolute", left: 20, right: 20, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  wordmark: { color: colors.text, fontFamily: serif, fontSize: 24, letterSpacing: 0.5 },
  topRight: { flexDirection: "row", alignItems: "center", gap: 18 },
  streak: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.chip, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  streakText: { color: colors.text, fontFamily: sans, fontWeight: "700", fontSize: 14 },
  pill: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.gold,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  pillText: { color: "#1A1408", fontFamily: sans, fontWeight: "700", fontSize: 13 },
});
