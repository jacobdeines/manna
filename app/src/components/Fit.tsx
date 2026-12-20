import { Ionicons } from "@expo/vector-icons";
import React, { createContext, useContext, useEffect, useState } from "react";
import {
  Text as RNText,
  ScrollView,
  StyleSheet,
  TextProps,
  TextStyle,
  View,
} from "react-native";
import { colors } from "../theme";

/**
 * Keeps a card's content inside its box, whatever the text length or the phone's font size.
 *
 * Fit measures its content. If it is taller than the space, it shrinks every Text inside
 * (down to MIN_SCALE). If it still doesn't fit, it scrolls instead of spilling over the footer.
 */

const MIN_SCALE = 0.72;
const Scale = createContext(1);

/** Drop-in replacement for Text that follows the nearest Fit's scale. */
export function Text({ style, ...rest }: TextProps) {
  const scale = useContext(Scale);
  if (scale === 1) return <RNText style={style} {...rest} />;
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  const scaled: TextStyle = {
    ...(typeof flat.fontSize === "number"
      ? { fontSize: flat.fontSize * scale }
      : {}),
    ...(typeof flat.lineHeight === "number"
      ? { lineHeight: flat.lineHeight * scale }
      : {}),
  };
  return <RNText style={[style, scaled]} {...rest} />;
}

export function Fit({
  children,
  center = true,
}: {
  children: React.ReactNode;
  center?: boolean;
}) {
  // The space Fit was given. Measured on the outer view, so it never depends on what Fit
  // does inside (like making room for the scroll arrow), which would feed back into itself.
  const [avail, setAvail] = useState(0);
  // Content height, and the scale it was measured at: a measurement from before the last
  // scale change must not trigger another shrink step.
  const [content, setContent] = useState({ h: 0, scale: 1 });
  const [scale, setScale] = useState(1);
  const [shown, setShown] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  const measured = avail > 0 && content.h > 0 && content.scale === scale;
  const overflow = avail > 0 && content.h > avail + 1;
  // Scroll whenever the content doesn't fit; while still shrinking that's only momentary.
  const scroll = overflow;

  useEffect(() => {
    if (!measured) return;
    if (overflow && scale > MIN_SCALE) {
      // Text height shrinks roughly with the square of the font size.
      const next = Math.min(scale - 0.02, scale * Math.sqrt(avail / content.h) * 0.98);
      setScale(Math.max(MIN_SCALE, next));
    } else {
      setShown(true);
    }
  }, [measured, overflow, scale, avail, content.h]);

  // Never leave a card blank if a measurement doesn't arrive.
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 600);
    return () => clearTimeout(t);
  }, []);

  return (
    <View
      style={styles.fill}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h === avail) return;
        // More room than before (e.g. the footer turned out shorter): start over at full size.
        if (avail > 0 && h > avail) setScale(1);
        setAvail(h);
      }}
    >
      <ScrollView
        // Room below for the arrow. Fit measures the outer view, so this can't feed back.
        style={[styles.fill, scroll && { marginBottom: 20 }]}
        contentContainerStyle={[
          styles.grow,
          center && styles.center,
        ]}
        scrollEnabled={scroll}
        nestedScrollEnabled
        showsVerticalScrollIndicator={scroll}
        scrollEventThrottle={100}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          setAtEnd(contentOffset.y + layoutMeasurement.height >= contentSize.height - 8);
        }}
      >
        <View
          onLayout={(e) => setContent({ h: Math.round(e.nativeEvent.layout.height), scale })}
          style={{ opacity: shown ? 1 : 0 }}
        >
          <Scale.Provider value={scale}>{children}</Scale.Provider>
        </View>
      </ScrollView>
      {scroll && shown && !atEnd ? (
        <View pointerEvents="none" style={styles.more}>
          <Ionicons name="chevron-down" size={18} color={colors.muted} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // minHeight 0: on web a flex child otherwise grows to fit its content instead of scrolling.
  fill: { flex: 1, minHeight: 0 },
  grow: { flexGrow: 1 },
  center: { justifyContent: "center" },
  more: {
    position: "absolute",
    bottom: 0,
    height: 20,
    justifyContent: "center",
    left: 0,
    right: 0,
    alignItems: "center",
  },
});
