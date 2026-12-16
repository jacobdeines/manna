import { useEffect, useRef, type RefObject } from "react";
import { Platform, type FlatList } from "react-native";

/**
 * Desktop browsers have no swipe, and a mouse wheel notch is too small to carry a
 * scroll-snapped page to the next card. On web, page the feed one card at a time with
 * the wheel, a mouse drag, or the keyboard. Touch scrolling stays native (the list
 * already uses CSS scroll snapping there).
 */
export function useWebPaging<T>(list: RefObject<FlatList<T> | null>, pageHeight: number | undefined, ready: boolean, paused: boolean) {
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (Platform.OS !== "web" || !pageHeight || !ready) return;
    const node = list.current?.getScrollableNode?.() as HTMLElement | undefined;
    if (!node || typeof node.addEventListener !== "function") return;

    let target = 0;
    let animatingUntil = 0;
    let frame = 0;
    const savedSnap = node.style.scrollSnapType;
    const now = () => performance.now();
    const clamp = (i: number) => Math.max(0, Math.min(Math.round(node.scrollHeight / pageHeight) - 1, i));
    // Animate by hand: `scrollTo({behavior: "smooth"})` fights mandatory scroll snapping
    // in Chromium and can end up back where it started.
    const scrollToPage = (i: number) => {
      target = clamp(i);
      const from = node.scrollTop;
      const to = target * pageHeight;
      const duration = Math.min(420, 180 + Math.abs(to - from) * 0.3);
      const start = now();
      animatingUntil = start + duration;
      cancelAnimationFrame(frame);
      node.style.scrollSnapType = "none";
      const tick = () => {
        const p = Math.min(1, (now() - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        node.scrollTop = from + (to - from) * eased;
        if (p < 1) frame = requestAnimationFrame(tick);
        else node.style.scrollSnapType = savedSnap;
      };
      frame = requestAnimationFrame(tick);
    };
    const step = (dir: number) => {
      const base = now() < animatingUntil ? target : Math.round(node.scrollTop / pageHeight);
      scrollToPage(base + dir);
    };

    // Let an inner scroll area (a long devotional page, say) use the wheel first.
    const innerCanScroll = (t: EventTarget | null, dy: number) => {
      for (let el = t as HTMLElement | null; el && el !== node; el = el.parentElement) {
        const oy = getComputedStyle(el).overflowY;
        if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) {
          if (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
        }
      }
      return false;
    };

    // One page per wheel gesture: a trackpad flick or a quick spin of the wheel fires a
    // burst of events, so stay locked until the events pause.
    let wheelAcc = 0;
    let lastWheel = 0;
    let wheelLocked = false;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (innerCanScroll(e.target, e.deltaY)) return;
      e.preventDefault();
      const t = now();
      if (t - lastWheel > 200) {
        wheelLocked = false;
        wheelAcc = 0;
      }
      lastWheel = t;
      if (wheelLocked) return;
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) >= 30) {
        step(wheelAcc > 0 ? 1 : -1);
        wheelLocked = true;
        wheelAcc = 0;
      }
    };

    // Click and drag with the mouse, like a swipe: the feed follows the pointer, then
    // settles on the next or previous card.
    let drag: { x: number; y: number; top: number; t: number; moved: boolean } | null = null;
    let swallowClickUntil = 0;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      cancelAnimationFrame(frame);
      drag = { x: e.clientX, y: e.clientY, top: node.scrollTop, t: now(), moved: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          drag = null; // sideways: not a feed drag
          return;
        }
        drag.moved = true;
        node.style.scrollSnapType = "none";
      }
      node.scrollTop = drag.top - dy;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.moved) return;
      const dy = e.clientY - d.y;
      const speed = dy / Math.max(1, now() - d.t);
      const start = Math.round(d.top / pageHeight);
      const dir = dy < -pageHeight * 0.15 || speed < -0.5 ? 1 : dy > pageHeight * 0.15 || speed > 0.5 ? -1 : 0;
      scrollToPage(start + dir);
      swallowClickUntil = now() + 100;
    };
    // A drag that ends over a button must not also press it.
    const onClick = (e: MouseEvent) => {
      if (now() < swallowClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (pausedRef.current || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const down = ["ArrowDown", "PageDown", "j"].includes(e.key) || (e.key === " " && !e.shiftKey);
      const up = ["ArrowUp", "PageUp", "k"].includes(e.key) || (e.key === " " && e.shiftKey);
      if (!down && !up) return;
      e.preventDefault();
      step(down ? 1 : -1);
    };

    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey);
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(frame);
      node.style.scrollSnapType = savedSnap;
    };
  }, [list, pageHeight, ready]);
}
