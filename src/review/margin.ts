import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildRenderedTextIndex, type RenderedTextIndex } from "./anchors";
import type { Mark } from "./overlap";
import { tr, locale } from "../locale";

export function useDock(root: HTMLElement) {
  const [dock, setDock] = useState(false);
  useLayoutEffect(() => {
    const main = root.closest("main")!;
    const update = () => setDock(main.clientWidth < 890);
    const observer = new ResizeObserver(update);
    observer.observe(main);
    update();
    return () => observer.disconnect();
  }, [root]);
  return dock;
}

export function blockOf(range: Range | null) {
  return (
    range?.startContainer.parentElement?.closest(
      "p,li,td,th,blockquote,pre,h1,h2,h3,h4,h5,h6",
    ) ?? null
  );
}
export function useGroups(root: HTMLElement, marks: Mark[]) {
  return useMemo(() => {
    const headings = Array.from(root.querySelectorAll("h1,h2,h3,h4,h5,h6"));
    const groups = new Map<Element, number[]>();
    marks.forEach(({ range }, i) => {
      const block = blockOf(range);
      if (!block) return;
      if (!groups.has(block)) groups.set(block, []);
      groups.get(block)!.push(i);
    });
    const info = new Map<
      number,
      { name: string; count: number; first: boolean; block: Element }
    >();
    for (const [block, ids] of groups) {
      if (ids.length < 2) continue;
      const heading = headings
        .filter(
          (h) =>
            h === block ||
            !!(
              h.compareDocumentPosition(block) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ),
        )
        .at(-1);
      const name = heading?.textContent?.trim() || tr("同段批注");
      ids.forEach((i) =>
        info.set(i, { name, count: ids.length, first: i === ids[0], block }),
      );
    }
    return info;
  }, [root, marks, locale]);
}

// Empty buttons keep textContent, clipboard and stored offsets free of UI numbers.
// Split only inside a text node; never merge nodes with live selection ranges.
export function usePins(
  root: HTMLElement,
  index: RenderedTextIndex,
  marks: Mark[],
  enabled: boolean,
  active: string,
  open: (m: Mark) => void,
) {
  const handler = useRef(open);
  handler.current = open;
  useLayoutEffect(() => {
    if (!enabled) return;
    const inserted: HTMLElement[] = [];
    const counts = new Map<Element, { first: Mark; total: number }>();
    // The visible marks are ordered by range start. Walk the headings once,
    // so a section includes subsequent paragraphs and nested content.
    const headings = root.querySelectorAll("h1,h2,h3,h4,h5,h6");
    let next = 0;
    for (const m of marks) {
      const start = m.range?.startContainer;
      if (!start || !root.contains(start)) continue;
      while (
        next < headings.length &&
        (headings[next] === start ||
          headings[next].compareDocumentPosition(start) &
            Node.DOCUMENT_POSITION_FOLLOWING)
      )
        next++;
      if (!next) continue;
      const heading = headings[next - 1];
      const group = counts.get(heading);
      if (group) group.total++;
      else counts.set(heading, { first: m, total: 1 });
    }
    counts.forEach(({ first, total }, heading) => {
      if (total < 2) return;
      const entry = document.createElement("button");
      entry.type = "button";
      entry.dataset.readabilityUi = "";
      const label = locale.startsWith("zh")
        ? total + " 条批注"
        : total + " comments";
      entry.dataset.noteCount = label;
      entry.setAttribute("aria-label", label);
      entry.onclick = (e) => {
        e.stopPropagation();
        handler.current(first);
      };
      heading.append(entry);
      inserted.push(entry);
    });
    const ends = new Map<Text, Map<number, number[]>>();
    marks.forEach(({ range }, i) => {
      const n = range?.endContainer;
      if (
        !range ||
        !(n instanceof Text) ||
        n.parentElement?.closest("pre,a,button,.katex,svg,math,summary,code")
      )
        return;
      let offsets = ends.get(n);
      if (!offsets) {
        offsets = new Map();
        ends.set(n, offsets);
      }
      const ids = offsets.get(range.endOffset) ?? [];
      ids.push(i);
      offsets.set(range.endOffset, ids);
    });
    let split = false;
    for (const [node, offsets] of ends) {
      for (const [offset, ids] of [...offsets].sort(([a], [b]) => b - a)) {
        const group = document.createElement("span");
        group.className = "anchor-pins";
        group.dataset.readabilityUi = "";
        for (const i of ids) {
          const pin = document.createElement("button");
          pin.type = "button";
          pin.dataset.pin = String(i + 1);
          pin.setAttribute(
            "aria-label",
            tr("批注") +
              " " +
              (i + 1) +
              " · " +
              marks[i].item.anchor.exact.slice(0, 90),
          );
          pin.onclick = (e) => {
            e.stopPropagation();
            handler.current(marks[i]);
          };
          group.append(pin);
        }
        if (offset < node.length) {
          node.splitText(offset);
          split = true;
        }
        node.after(group);
        inserted.push(group);
      }
    }
    if (split) {
      index.entries = buildRenderedTextIndex(root).entries;
      root.dispatchEvent(new Event("review-text-split"));
    }
    return () => {
      inserted.forEach((n) => n.remove());
    };
  }, [root, index, marks, enabled, locale]);
  useLayoutEffect(() => {
    root
      .querySelectorAll<HTMLElement>(".anchor-pins button")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(marks[Number(b.dataset.pin) - 1]?.item.id === active),
        ),
      );
  }, [active, marks, enabled, root, locale]);
}
