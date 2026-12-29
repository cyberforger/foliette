import { useLayoutEffect, type RefObject } from "react";
import { blockOf } from "./margin";
import { hitTest, type Mark } from "./overlap";

// Leave cards in document flow. Insert only spare space between them so that
// overflow remains scrollable even when all annotations cover the same word.
export function useMarginCards(
  root: HTMLElement,
  ref: RefObject<HTMLDivElement>,
  marks: Mark[],
  active: string,
  enabled: boolean,
  draftRange: Range | null | undefined,
) {
  useLayoutEffect(() => {
    const list = ref.current,
      article = root.parentElement;
    if (!enabled || !list || !article) return;
    const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-card]"));
    const ranges = marks.map((m) => m.range);
    const composer = list.querySelector<HTMLElement>(".composer");
    let selected = marks.findIndex((m) => m.item.id === active);
    if (composer) {
      const after = draftRange
        ? ranges.findIndex(
            (r) =>
              !r ||
              draftRange.compareBoundaryPoints(Range.START_TO_START, r) <= 0,
          )
        : 0;
      selected = after < 0 ? cards.length : after;
      cards.splice(selected, 0, composer);
      ranges.splice(selected, 0, draftRange ?? null);
      cards.forEach((c, i) => (c.style.order = String(i)));
    }
    if (!cards.length) return;
    let frame = 0;

    function layout() {
      if (list!.closest(".docked")) {
        cards.forEach((c) => {
          c.style.marginTop = "";
          c.style.marginBottom = "";
        });

        return;
      }
      const bounds = list!.getBoundingClientRect();
      const articleBox = article!.getBoundingClientRect();
      const heights = cards.map((c) => c.getBoundingClientRect().height);
      const targets = ranges.map((r) => r?.getClientRects()[0]?.top);
      const inView = (i: number) =>
        targets[i] !== undefined &&
        targets[i]! >= articleBox.top - 8 &&
        targets[i]! < bounds.bottom;
      const pivot = inView(selected)
        ? selected
        : targets.reduce<number>(
            (best, t, i) =>
              !inView(i)
                ? best
                : best < 0 ||
                    Math.abs(t! - bounds.top - bounds.height * 0.4) <
                      Math.abs(
                        targets[best]! - bounds.top - bounds.height * 0.4,
                      )
                  ? i
                  : best,
            -1,
          );
      if (pivot < 0) {
        cards.forEach((c) => {
          c.style.marginTop = "";
          c.style.marginBottom = "";
        });
        if (selected >= 0)
          cards[selected]?.scrollIntoView({ block: "nearest" });

        return;
      }
      const positions = heights.map(() => 0);

      const positionsRaw = cards.map((card, i) => {
        const meta = card.querySelector("small");
        const inset = meta
          ? meta.getBoundingClientRect().top - card.getBoundingClientRect().top
          : 11;
        return targets[i] === undefined ? 0 : targets[i]! - bounds.top - inset;
      });
      const gap = 9;
      if (inView(selected)) {
        positions[pivot] = Math.max(
          0,
          Math.min(positionsRaw[pivot], bounds.height - heights[pivot] - 6),
        );
        for (let i = pivot - 1; i >= 0; i--)
          positions[i] = Math.min(
            positionsRaw[i],
            positions[i + 1] - heights[i] - gap,
          );
        for (let i = pivot + 1; i < cards.length; i++)
          positions[i] = Math.max(
            positionsRaw[i],
            positions[i - 1] + heights[i - 1] + gap,
          );
      } else {
        // Pack a paragraph as one unit, centering the group on its sources.
        const blocks: {
          start: number;
          end: number;
          top: number;
          height: number;
        }[] = [];
        for (let i = 0; i < cards.length;) {
          const block = blockOf(ranges[i]);
          let j = i + 1;
          while (block && j < cards.length && blockOf(ranges[j]) === block) j++;
          const height = heights
            .slice(i, j)
            .reduce((n, h) => n + h + gap, -gap);
          const top =
            j === i + 1
              ? positionsRaw[i]
              : positionsRaw.slice(i, j).reduce((a, b) => a + b, 0) / (j - i) -
                height / 2 +
                18;
          blocks.push({ start: i, end: j, top, height });
          i = j;
        }
        const mid = blocks.findIndex((b) => pivot >= b.start && pivot < b.end);
        for (let i = mid - 1; i >= 0; i--)
          blocks[i].top = Math.min(
            blocks[i].top,
            blocks[i + 1].top - blocks[i].height - gap,
          );
        for (let i = mid + 1; i < blocks.length; i++)
          blocks[i].top = Math.max(
            blocks[i].top,
            blocks[i - 1].top + blocks[i - 1].height + gap,
          );
        for (const block of blocks) {
          let top = block.top;
          for (let i = block.start; i < block.end; i++) {
            positions[i] = top;
            top += heights[i] + gap;
          }
        }
      }
      const shift = Math.max(0, -positions[0]);
      cards.forEach((c, i) => {
        const gap = i
          ? positions[i] - positions[i - 1] - heights[i - 1]
          : positions[i] + shift;
        c.style.marginTop = gap + "px";
      });
      cards.at(-1)!.style.marginBottom =
        Math.max(12, bounds.height - positions.at(-1)! - heights.at(-1)! + 1) +
        "px";
      list!.scrollTop = shift;
    }
    function update() {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          layout();
        });
    }
    const observer = new ResizeObserver(update);
    for (const n of [root, list, article, ...cards]) observer.observe(n);
    article.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    layout();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      article.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      cards.forEach((c) => {
        c.style.marginTop = "";
        c.style.order = "";
        c.style.marginBottom = "";
      });
    };
  }, [root, ref, marks, active, enabled, draftRange]);
}

// A preview may reveal a card within the rail. It never moves the article or changes selection.
export function useCommentPreview(
  root: HTMLElement,
  ref: RefObject<HTMLDivElement>,
  marks: Mark[],
  active: string,
  enabled: boolean,
) {
  useLayoutEffect(() => {
    const list = ref.current;
    if (!enabled || !list || !marks.length) return;
    const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-card]"));
    const article = root.parentElement!;
    let frame = 0,
      current = -1,
      keyboard = -1;
    const pins = marks.map((_, i) =>
      root.querySelector<HTMLElement>(
        '.anchor-pins [data-pin="' + (i + 1) + '"]',
      ),
    );
    function preview(i: number) {
      if (i < 0) i = keyboard;
      pins[current]?.classList.remove("linked");
      pins[i]?.classList.add("linked");
      if (current === i) return;
      cards[current]?.classList.remove("linked");
      current = i;
      CSS.highlights.delete("linked-comment");
      const range = marks[i]?.range;
      if (!range || !cards[i]) return;
      cards[i].classList.add("linked");
      const layer = new Highlight();
      layer.add(range);
      layer.priority = 2;
      CSS.highlights.set("linked-comment", layer);
    }
    function clear() {
      cancelAnimationFrame(frame);
      preview(-1);
    }
    function text(e: PointerEvent) {
      cancelAnimationFrame(frame);
      if (e.buttons) return clear();
      frame = requestAnimationFrame(() => {
        const pin = (e.target as Element).closest<HTMLElement>("[data-pin]");
        if (pin) {
          const i = Number(pin.dataset.pin) - 1;
          preview(i);
          if (cards[i] && !list!.closest(".docked")) {
            const box = cards[i].getBoundingClientRect(),
              area = list!.getBoundingClientRect();
            if (box.top < area.top || box.bottom > area.bottom)
              list!.scrollTop += box.top - area.top - 12;
          }
          return;
        }
        const hits = hitTest(marks, e.clientX, e.clientY);
        const hit = hits.find((m) => m.item.id === active) ?? hits[0];
        preview(hit ? marks.indexOf(hit) : -1);
      });
    }
    function card(e: PointerEvent) {
      cancelAnimationFrame(frame);
      preview(
        cards.indexOf(
          (e.target as Element).closest("[data-card]") as HTMLElement,
        ),
      );
    }
    function focus(e: FocusEvent) {
      const el = e.target as HTMLElement;
      if (!el.matches(":focus-visible")) return;
      keyboard = el.dataset.pin
        ? Number(el.dataset.pin) - 1
        : cards.indexOf(el.closest("[data-card]") as HTMLElement);
      preview(keyboard);
      if (el.dataset.pin && cards[keyboard] && !list!.closest(".docked")) {
        const box = cards[keyboard].getBoundingClientRect(),
          area = list!.getBoundingClientRect();
        if (box.top < area.top || box.bottom > area.bottom)
          list!.scrollTop += box.top - area.top - 12;
      }
    }
    function blur() {
      keyboard = -1;
      clear();
    }
    for (const node of [root, list]) {
      node.addEventListener("focusin", focus);
      node.addEventListener("focusout", blur);
    }
    root.addEventListener("pointermove", text);
    list.addEventListener("pointerover", card);
    root.addEventListener("pointerleave", clear);
    list.addEventListener("pointerleave", clear);
    article.addEventListener("scroll", clear, true);

    return () => {
      blur();
      for (const node of [root, list]) {
        node.removeEventListener("focusin", focus);
        node.removeEventListener("focusout", blur);
      }
      root.removeEventListener("pointermove", text);
      list.removeEventListener("pointerover", card);
      root.removeEventListener("pointerleave", clear);
      list.removeEventListener("pointerleave", clear);
      article.removeEventListener("scroll", clear, true);
    };
  }, [root, ref, marks, active, enabled]);
}
