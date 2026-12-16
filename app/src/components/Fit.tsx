import { Ionicons } from "@expo/vector-icons";
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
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
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  const [scale, setScale] = useState(1);
  const [shown, setShown] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const lastBox = useRef(0);

  const overflow = box > 0 && content > box + 1;
  const scroll = overflow && scale <= MIN_SCALE;

  useEffect(() => {
    if (!box || !content) return;
    if (overflow && scale > MIN_SCALE) {
      // Text height shrinks roughly with the square of the font size.
      const next = Math.min(
        scale - 0.02,
        scale * Math.sqrt(box / content) * 0.98,
      );
      setScale(Math.max(MIN_SCALE, next));
    } else {
      setShown(true);
    }
  }, [box, content, overflow, scale]);

  return (
    <View style={styles.fill}>
      <ScrollView
        style={[styles.fill, scroll && { marginBottom: 20 }]}
        contentContainerStyle={[styles.grow, center && styles.center]}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          // The space grew (e.g. the footer turned out shorter): start over at full size.
          if (h > lastBox.current + 1 && lastBox.current > 0) setScale(1);
          lastBox.current = h;
          setBox(h);
        }}
        scrollEnabled={scroll}
        nestedScrollEnabled
        showsVerticalScrollIndicator={scroll}
        scrollEventThrottle={100}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } =
            e.nativeEvent;
          setAtEnd(
            contentOffset.y + layoutMeasurement.height >=
              contentSize.height - 8,
          );
        }}
      >
        <View
          onLayout={(e) => setContent(e.nativeEvent.layout.height)}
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
  fill: { flex: 1 },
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
