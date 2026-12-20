import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React, { memo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Fit, Text } from "./Fit";
import { colors, gradientFor, sans, serif, typeLabel } from "../theme";
import type {
  Card,
  ContextCard,
  DevotionalCard,
  ExplainerCard,
  QuizCard,
  ReflectCard,
  VerseCard,
  VoiceCard,
  WalkCard,
  WordStudyCard,
} from "../types";

export type FeedItem =
  | { kind: "card"; key: string; card: Card; theme?: string }
  | { kind: "day"; key: string; date: string; theme: string; count: number; isToday: boolean }
  /** Between today's pack and the mixed feed. */
  | { kind: "mix"; key: string; isToday: boolean }
  /** Top of a single theme's feed. */
  | { kind: "theme"; key: string; theme: string; count: number; days: number; deeper: number }
  /** Introduces a run of cards inside a topic's feed. */
  | { kind: "section"; key: string; icon: keyof typeof Ionicons.glyphMap; title: string; body: string }
  | { kind: "end"; key: string };

interface Props {
  item: FeedItem;
  width: number;
  height: number;
  liked: boolean;
  onToggleLike: (card: Card) => void;
  onShare: (card: Card) => void;
  /** Shows the card's theme as a chip that opens that theme's feed. */
  onOpenTheme?: (theme: string) => void;
}

/** Font size that shrinks as text gets longer, so short verses feel big and bold. */
function fit(text: string, steps: [number, number][], min: number): number {
  for (const [maxLen, size] of steps) if (text.length <= maxLen) return size;
  return min;
}

function CardViewInner({ item, width, height, liked, onToggleLike, onShare, onOpenTheme }: Props) {
  const insets = useSafeAreaInsets();
  const heart = useRef(new Animated.Value(0)).current;
  const lastTap = useRef(0);
  const card = item.kind === "card" ? item.card : null;

  const burst = () => {
    heart.setValue(0);
    Animated.sequence([
      Animated.spring(heart, { toValue: 1, useNativeDriver: true, friction: 4 }),
      Animated.timing(heart, { toValue: 0, duration: 250, delay: 300, useNativeDriver: true }),
    ]).start();
  };

  const onPress = () => {
    if (!card) return;
    const now = Date.now();
    if (now - lastTap.current < 280) {
      if (!liked) onToggleLike(card);
      burst();
      lastTap.current = 0;
    } else {
      lastTap.current = now;
    }
  };

  const gradient = gradientFor(item.kind === "card" ? item.card : { type: item.kind, id: item.key });
  const theme = item.kind === "card" && onOpenTheme ? item.theme : undefined;
  const contentWidth = width - 48 - 56; // side padding plus the action rail
  // The footer's height varies (theme chip, long refs that wrap), so measure it and keep text clear of it.
  const [footerH, setFooterH] = useState(0);
  const footerSpace = footerH || (theme ? 92 : 60);
  const paged = card?.type === "explainer" || card?.type === "devotional";

  return (
    <View style={{ width, height }}>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Pressable
        onPress={onPress}
        style={[
          styles.inner,
          {
            paddingTop: insets.top + 64,
            paddingBottom: insets.bottom + (card ? 24 + footerSpace + 16 : 84),
            // Only cards have the save/share rail on the right; headers use the full width.
            paddingRight: card ? 80 : 24,
          },
        ]}
      >
        {paged && card ? (
          <Body card={card} width={width} contentWidth={contentWidth} />
        ) : (
          <Fit>
            {item.kind === "day" && (
              <DayBody date={item.date} theme={item.theme} count={item.count} isToday={item.isToday} />
            )}
            {item.kind === "mix" && <MixBody isToday={item.isToday} />}
            {item.kind === "theme" && (
              <ThemeBody theme={item.theme} count={item.count} days={item.days} deeper={item.deeper} />
            )}
            {item.kind === "section" && <SectionBody icon={item.icon} title={item.title} body={item.body} />}
            {item.kind === "end" && <EndBody />}
            {card && <Body card={card} width={width} contentWidth={contentWidth} />}
          </Fit>
        )}
      </Pressable>

      {card && (
        <>
          <View style={[styles.rail, { bottom: insets.bottom + 96 }]}>
            <RailButton
              icon={liked ? "heart" : "heart-outline"}
              color={liked ? "#FF5A6E" : colors.text}
              label={liked ? "Saved" : "Save"}
              onPress={() => onToggleLike(card)}
            />
            <RailButton icon="paper-plane-outline" label="Share" onPress={() => onShare(card)} />
          </View>
          <Footer
            card={card}
            bottom={insets.bottom + 24}
            theme={theme}
            onOpenTheme={theme && onOpenTheme ? () => onOpenTheme(theme) : undefined}
            onHeight={setFooterH}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.burst,
              { opacity: heart, transform: [{ scale: heart.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.2] }) }] },
            ]}
          >
            <Ionicons name="heart" size={110} color="#FF5A6E" />
          </Animated.View>
        </>
      )}
    </View>
  );
}

export const CardView = memo(CardViewInner);

function RailButton({ icon, label, color = colors.text, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color?: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={styles.railButton} accessibilityLabel={label}>
      <Ionicons name={icon} size={30} color={color} />
      <Text style={styles.railLabel}>{label}</Text>
    </Pressable>
  );
}

function Footer({ card, bottom, theme, onOpenTheme, onHeight }: {
  card: Card;
  bottom: number;
  theme?: string;
  onOpenTheme?: () => void;
  onHeight: (h: number) => void;
}) {
  const ref = "ref" in card ? card.ref : undefined;
  return (
    <View
      style={[styles.footer, { bottom }]}
      pointerEvents="box-none"
      onLayout={(e) => onHeight(Math.ceil(e.nativeEvent.layout.height))}
    >
      {theme && onOpenTheme ? (
        <Pressable
          onPress={onOpenTheme}
          hitSlop={8}
          style={styles.themeChip}
          accessibilityRole="button"
          accessibilityLabel={`More on ${theme}`}
        >
          <Ionicons name="layers-outline" size={13} color={colors.gold} />
          <Text style={styles.themeChipText} numberOfLines={1}>
            {theme}
          </Text>
          <Ionicons name="chevron-forward" size={13} color={colors.gold} />
        </Pressable>
      ) : null}
      <Text style={styles.footerType}>{(card.label ?? typeLabel[card.type]).toUpperCase()}</Text>
      <View style={styles.footerRow}>
        {ref ? <Text style={styles.footerRef}>{ref}</Text> : null}
        {card.ai ? (
          <Pressable
            onPress={() =>
              Alert.alert(
                "AI-assisted",
                "This card was written with AI help, based on the Scripture shown. Scripture text and historic quotes are never AI-written. Weigh everything against the Bible itself.",
              )
            }
            style={styles.aiPill}
          >
            <Text style={styles.aiPillText}>AI-assisted</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function Body({ card, width, contentWidth }: { card: Card; width: number; contentWidth: number }) {
  switch (card.type) {
    case "verse":
      return <VerseBody card={card} />;
    case "explainer":
      return <ExplainerBody card={card} width={width} contentWidth={contentWidth} />;
    case "context":
      return <ContextBody card={card} />;
    case "devotional":
      return <DevotionalBody card={card} width={width} contentWidth={contentWidth} />;
    case "voice":
      return <VoiceBody card={card} />;
    case "wordstudy":
      return <WordStudyBody card={card} />;
    case "quiz":
      return <QuizBody card={card} />;
    case "reflect":
      return <ReflectBody card={card} />;
    case "walk":
      return <WalkBody card={card} />;
  }
}

// --- Card bodies --------------------------------------------------------------------------

function VerseBody({ card }: { card: VerseCard }) {
  const size = fit(card.text, [[80, 36], [150, 30], [240, 25], [340, 22]], 19);
  return (
    <View style={styles.center}>
      {card.kicker ? <Text style={styles.kicker}>{card.kicker}</Text> : null}
      <Text style={[styles.verse, { fontSize: size, lineHeight: size * 1.35 }]}>{card.text}</Text>
      <Text style={styles.verseRef}>
        {card.ref} · {card.translation}
      </Text>
    </View>
  );
}

/** Horizontally swipeable pages inside one card, like a carousel post. */
function Pages({ width, labels, children }: { width: number; labels: string[]; children: React.ReactNode }) {
  const [page, setPage] = useState(0);
  // Pages must know their height, or long text grows past the card instead of fitting or scrolling.
  const [pageH, setPageH] = useState(0);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const pages = React.Children.toArray(children);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setPage(Math.round(e.nativeEvent.contentOffset.x / width));
  const goTo = (i: number) => {
    setPage(i);
    scroller.current?.scrollTo({ x: i * width, animated: true });
  };
  return (
    <View style={{ flex: 1, marginHorizontal: -24 }}>
      <View style={styles.tabs}>
        {labels.map((l, i) => (
          <Pressable key={l} onPress={() => goTo(i)} hitSlop={8} accessibilityRole="tab" accessibilityState={{ selected: i === page }}>
            <Text style={[styles.tab, i === page && styles.tabActive]}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
        onScroll={Platform.OS === "web" ? onScroll : undefined}
        scrollEventThrottle={64}
        style={{ flex: 1 }}
        onLayout={(e) => setPageH(Math.floor(e.nativeEvent.layout.height))}
      >
        {pages.map((child, i) => (
          <View key={i} style={{ width, height: pageH || undefined, paddingHorizontal: 24, paddingRight: 80, paddingBottom: 12 }}>
            {pageH ? <Fit>{child}</Fit> : null}
          </View>
        ))}
      </ScrollView>
      {labels.length > 1 ? (
        // Always laid out (hidden after page 1) so the pages' height doesn't change when you switch.
        <Pressable
          onPress={() => goTo(1)}
          disabled={page !== 0}
          style={[styles.swipeHintWrap, page !== 0 && { opacity: 0 }]}
          hitSlop={8}
        >
          <Text style={styles.swipeHint}>Swipe for {labels[1].toLowerCase()} →</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ExplainerBody({ card, width }: { card: ExplainerCard; width: number; contentWidth: number }) {
  const passageSize = fit(card.passageText, [[500, 19], [900, 17], [1400, 15]], 14);
  return (
    <Pages width={width} labels={["Explained", "Read it"]}>
      <View>
        <Text style={styles.title}>{card.title}</Text>
        <Text style={styles.body}>{card.body}</Text>
      </View>
      <View>
        <Text style={styles.passageRef}>
          {card.ref} · {card.translation}
        </Text>
        <Text style={[styles.passage, { fontSize: passageSize, lineHeight: passageSize * 1.55 }]}>
          {renderVerseNumbers(card.passageText)}
        </Text>
      </View>
    </Pages>
  );
}

/** Turns "16 For God... 17 For God didn't..." into text with small raised verse numbers. */
function renderVerseNumbers(text: string) {
  const parts = text.split(/(?:^|\s)(\d{1,3})\s(?=\S)/);
  const out: React.ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) out.push(<Text key={i} style={styles.verseNum}>{` ${parts[i]} `}</Text>);
    else if (parts[i]) out.push(parts[i]);
  }
  return out;
}

function ContextBody({ card }: { card: ContextCard }) {
  return (
    <View style={styles.center}>
      <Ionicons name="bulb-outline" size={34} color={colors.gold} style={{ marginBottom: 14 }} />
      <Text style={styles.title}>{card.title}</Text>
      <Text style={styles.body}>{card.body}</Text>
    </View>
  );
}

/** Groups paragraphs into screen-sized chunks so long text pages sideways instead of overflowing. */
function chunkParagraphs(text: string, maxChars: number): string[] {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  for (const p of paragraphs) {
    const last = chunks[chunks.length - 1];
    if (last && last.length + p.length + 2 <= maxChars) chunks[chunks.length - 1] = `${last}\n\n${p}`;
    else chunks.push(p);
  }
  return chunks.length ? chunks : [text];
}

function DevotionalBody({ card, width }: { card: DevotionalCard; width: number; contentWidth: number }) {
  const chunks = chunkParagraphs(card.body, 560);
  const labels = [...chunks.map((_, i) => (i === 0 ? "Read" : "More")), "Today", "Pray"];
  return (
    <Pages width={width} labels={labels}>
      {chunks.map((chunk, i) => (
        <View key={i}>
          {i === 0 ? <Text style={styles.title}>{card.title}</Text> : null}
          <Text style={[styles.body, { fontSize: 17, lineHeight: 27 }]}>{chunk}</Text>
        </View>
      ))}
      <View>
        <Ionicons name="footsteps-outline" size={30} color={colors.gold} style={{ marginBottom: 14 }} />
        <Text style={styles.smallCaps}>One thing for today</Text>
        <Text style={[styles.reflect, { fontSize: 24, lineHeight: 34 }]}>{card.application}</Text>
      </View>
      <View>
        <Ionicons name="hand-left-outline" size={30} color={colors.gold} style={{ marginBottom: 14 }} />
        <Text style={styles.smallCaps}>Pray</Text>
        <Text style={[styles.prayer]}>{card.prayer}</Text>
      </View>
    </Pages>
  );
}

function VoiceBody({ card }: { card: VoiceCard }) {
  const size = fit(card.quote, [[90, 28], [160, 24], [260, 21]], 18);
  return (
    <View style={styles.center}>
      <Text style={styles.bigQuote}>“</Text>
      <Text style={[styles.quote, { fontSize: size, lineHeight: size * 1.4 }]}>{card.quote}</Text>
      <Text style={styles.author}>{card.author}</Text>
      <Text style={styles.work}>
        {card.work}
        {card.year ? ` · ${card.year}` : ""}
      </Text>
      {card.note ? (
        <>
          <View style={styles.rule} />
          <Text style={styles.note}>{card.note}</Text>
        </>
      ) : null}
    </View>
  );
}

function WordStudyBody({ card }: { card: WordStudyCard }) {
  return (
    <View style={styles.center}>
      <Text style={styles.original}>{card.original}</Text>
      <Text style={styles.translit}>{card.transliteration}</Text>
      <View style={styles.chips}>
        <Text style={styles.chip}>{card.language}</Text>
        {card.strongs ? <Text style={styles.chip}>Strong's {card.strongs}</Text> : null}
        <Text style={styles.chip}>“{card.englishWord}”</Text>
      </View>
      <Text style={styles.meaning}>{card.meaning}</Text>
      <Text style={styles.body}>{card.body}</Text>
    </View>
  );
}

function QuizBody({ card }: { card: QuizCard }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const answered = chosen !== null;
  return (
    <View style={styles.center}>
      <Text style={styles.smallCaps}>Test yourself</Text>
      <Text style={[styles.title, { fontSize: 24, lineHeight: 32 }]}>{card.question}</Text>
      <View style={{ gap: 10, marginTop: 8 }}>
        {card.choices.map((choice, i) => {
          const correct = i === card.answerIndex;
          const bg = !answered
            ? "rgba(255,255,255,0.08)"
            : correct
              ? "rgba(76, 175, 120, 0.45)"
              : i === chosen
                ? "rgba(220, 80, 80, 0.45)"
                : "rgba(255,255,255,0.04)";
          return (
            <Pressable
              key={i}
              disabled={answered}
              onPress={() => setChosen(i)}
              style={[styles.choice, { backgroundColor: bg }]}
            >
              <Text style={styles.choiceLetter}>{String.fromCharCode(65 + i)}</Text>
              <Text style={styles.choiceText}>{choice}</Text>
              {answered && correct ? <Ionicons name="checkmark-circle" size={22} color="#7BE0A3" /> : null}
            </Pressable>
          );
        })}
      </View>
      {answered ? (
        <Text style={[styles.note, { marginTop: 18 }]}>
          {chosen === card.answerIndex ? "Nice! " : "Not quite. "}
          {card.explanation}
        </Text>
      ) : null}
    </View>
  );
}

function ReflectBody({ card }: { card: ReflectCard }) {
  return (
    <View style={styles.center}>
      <Text style={styles.smallCaps}>Pause</Text>
      <Text style={styles.reflect}>{card.prompt}</Text>
      <Text style={[styles.work, { marginTop: 28 }]}>Take a breath before you scroll.</Text>
    </View>
  );
}

function WalkBody({ card }: { card: WalkCard }) {
  return (
    <View style={styles.center}>
      <Text style={styles.smallCaps}>{card.progress}</Text>
      <Text style={styles.title}>{card.title}</Text>
      <Text style={styles.body}>{card.summary}</Text>
      <View style={styles.keyVerse}>
        <Text style={[styles.quote, { fontSize: 18, lineHeight: 27 }]}>“{card.keyVerse.text}”</Text>
        <Text style={styles.work}>{card.keyVerse.ref}</Text>
      </View>
      <Text style={styles.note}>{card.takeaway}</Text>
    </View>
  );
}

function DayBody({ date, theme, count, isToday }: { date: string; theme: string; count: number; isToday: boolean }) {
  const label =
    date === "seed"
      ? "Welcome to Manna"
      : isToday
        ? "Today"
        : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <View style={styles.center}>
      <Text style={styles.smallCaps}>{label}</Text>
      <Text style={[styles.verse, { fontSize: 40, lineHeight: 50 }]}>{theme}</Text>
      <Text style={[styles.work, { marginTop: 16 }]}>
        {count} cards of Scripture, insight and prayer
      </Text>
      <Ionicons name="chevron-up" size={28} color={colors.faint} style={{ marginTop: 48 }} />
      <Text style={styles.work}>{Platform.OS === "web" ? "Swipe up, scroll, or press ↓" : "Swipe up"}</Text>
    </View>
  );
}

function MixBody({ isToday }: { isToday: boolean }) {
  return (
    <View style={styles.center}>
      <Ionicons name="checkmark-circle-outline" size={44} color={colors.gold} />
      <Text style={[styles.title, { marginTop: 16 }]}>
        {isToday ? "That's today's manna" : "That's the latest pack"}
      </Text>
      <Text style={styles.body}>
        Keep scrolling for a mix from earlier days. Tap the topic on any card to go deeper into it.
      </Text>
    </View>
  );
}

function ThemeBody({ theme, count, days, deeper }: { theme: string; count: number; days: number; deeper: number }) {
  const daily = `${count} cards${days > 1 ? ` from ${days} days` : ""}`;
  return (
    <View style={styles.center}>
      <Text style={styles.smallCaps}>Topic</Text>
      <Text style={[styles.verse, { fontSize: 40, lineHeight: 50 }]}>{theme}</Text>
      <Text style={[styles.work, { marginTop: 16 }]}>
        {deeper ? `${deeper} go-deeper cards · ${daily} in the daily feed` : daily}
      </Text>
      <Ionicons name="chevron-up" size={28} color={colors.faint} style={{ marginTop: 48 }} />
      <Text style={styles.work}>{Platform.OS === "web" ? "Swipe up, scroll, or press ↓" : "Swipe up"}</Text>
    </View>
  );
}

function SectionBody({ icon, title, body }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string }) {
  return (
    <View style={styles.center}>
      <Ionicons name={icon} size={40} color={colors.gold} />
      <Text style={[styles.title, { marginTop: 16 }]}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
    </View>
  );
}

function EndBody() {
  return (
    <View style={styles.center}>
      <Ionicons name="sunny-outline" size={44} color={colors.gold} />
      <Text style={[styles.title, { marginTop: 16 }]}>You're all caught up</Text>
      <Text style={styles.body}>
        Fresh manna arrives every morning. Keep scrolling to revisit earlier cards, or put the phone down and carry one
        thought with you.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  inner: { flex: 1, paddingHorizontal: 24, paddingRight: 80, userSelect: "none" },
  center: {},
  kicker: { color: colors.gold, fontFamily: sans, fontSize: 14, letterSpacing: 1.2, marginBottom: 22, textTransform: "uppercase" },
  verse: { color: colors.text, fontFamily: serif, fontWeight: Platform.OS === "android" ? "400" : "500" },
  verseRef: { color: colors.muted, fontFamily: sans, fontSize: 15, marginTop: 24, letterSpacing: 0.4 },
  title: { color: colors.text, fontFamily: serif, fontSize: 28, lineHeight: 36, marginBottom: 14 },
  body: { color: colors.text, opacity: 0.92, fontFamily: sans, fontSize: 18, lineHeight: 28 },
  passageRef: { color: colors.gold, fontFamily: sans, fontSize: 13, letterSpacing: 1, marginBottom: 12, textTransform: "uppercase" },
  passage: { color: colors.text, fontFamily: serif },
  verseNum: { color: colors.gold, fontSize: 11, fontFamily: sans },
  smallCaps: { color: colors.gold, fontFamily: sans, fontSize: 13, letterSpacing: 1.6, marginBottom: 14, textTransform: "uppercase" },
  reflect: { color: colors.text, fontFamily: serif, fontSize: 30, lineHeight: 40 },
  prayer: { color: colors.text, fontFamily: serif, fontStyle: "italic", fontSize: 21, lineHeight: 32 },
  bigQuote: { color: colors.gold, fontFamily: serif, fontSize: 80, lineHeight: 80, marginBottom: -18 },
  quote: { color: colors.text, fontFamily: serif, fontStyle: "italic" },
  author: { color: colors.text, fontFamily: sans, fontWeight: "700", fontSize: 16, marginTop: 22 },
  work: { color: colors.muted, fontFamily: sans, fontSize: 14, marginTop: 4 },
  rule: { height: 1, backgroundColor: colors.line, marginVertical: 20, width: 60 },
  note: { color: colors.muted, fontFamily: sans, fontSize: 16, lineHeight: 24 },
  original: { color: colors.text, fontFamily: serif, fontSize: 64, lineHeight: 84 },
  translit: { color: colors.gold, fontFamily: serif, fontStyle: "italic", fontSize: 22, marginBottom: 14 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  chip: {
    color: colors.text,
    fontFamily: sans,
    fontSize: 12,
    backgroundColor: colors.chip,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: "hidden",
  },
  meaning: { color: colors.text, fontFamily: serif, fontSize: 22, lineHeight: 30, marginBottom: 12 },
  choice: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14 },
  choiceLetter: { color: colors.gold, fontFamily: sans, fontWeight: "700", fontSize: 15, width: 18 },
  choiceText: { color: colors.text, fontFamily: sans, fontSize: 16, flex: 1 },
  keyVerse: { borderLeftWidth: 2, borderLeftColor: colors.gold, paddingLeft: 14, marginVertical: 18 },
  tabs: { flexDirection: "row", gap: 18, paddingHorizontal: 24, marginBottom: 8 },
  tab: { color: colors.faint, fontFamily: sans, fontSize: 13, letterSpacing: 1.2, textTransform: "uppercase" },
  tabActive: { color: colors.gold },
  swipeHintWrap: { alignSelf: "flex-start" },
  swipeHint: { color: colors.faint, fontFamily: sans, fontSize: 13, paddingHorizontal: 24, marginTop: 6 },
  rail: { position: "absolute", right: 12, alignItems: "center", gap: 22 },
  railButton: { alignItems: "center" },
  railLabel: { color: colors.text, fontFamily: sans, fontSize: 11, marginTop: 3 },
  footer: { position: "absolute", left: 24, right: 90 },
  footerType: { color: colors.gold, fontFamily: sans, fontSize: 11, letterSpacing: 1.6, marginBottom: 4 },
  footerRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  footerRef: { color: colors.text, fontFamily: sans, fontWeight: "600", fontSize: 15 },
  themeChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
    borderWidth: 1,
    borderColor: "rgba(233,196,106,0.45)",
    backgroundColor: colors.chip,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
    maxWidth: "100%",
  },
  themeChipText: { color: colors.gold, fontFamily: sans, fontSize: 12, fontWeight: "600", flexShrink: 1 },
  aiPill: { borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  aiPillText: { color: colors.muted, fontFamily: sans, fontSize: 11 },
  burst: { position: "absolute", top: "40%", alignSelf: "center" },
});
