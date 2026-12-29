import type { Item } from "./store";
import { type RenderedTextIndex, rangeFromOffsets } from "./anchors";
export type Mark = { item: Item; range: Range | null };

// Compute visible runs from the resolved DOM offsets. Saved anchors may predate a source edit.
export function paint(index: RenderedTextIndex, marks: Mark[]) {
  const offsets = new Map<Node, number>(
    index.entries.map((e) => [e.node, e.start]),
  );
  type Edge = { pos: number; mark: Mark; add: boolean; order: number };
  const edges: Edge[] = [];
  marks.forEach((mark, order) => {
    const { item, range } = mark;
    if (!range || item.kind !== "highlight") return;
    const a = offsets.get(range.startContainer),
      b = offsets.get(range.endContainer);
    if (a === undefined || b === undefined) return;
    edges.push(
      { pos: a + range.startOffset, mark, add: true, order },
      { pos: b + range.endOffset, mark, add: false, order },
    );
  });
  edges.sort((a, b) => a.pos - b.pos);
  const open = new Map<string, Edge>();
  const runs: { start: number; end: number; mark: Mark }[] = [];
  let prev = 0;
  for (const e of edges) {
    if (prev < e.pos && open.size) {
      let top: Edge | undefined;
      for (const entry of open.values()) {
        const diff = top
          ? Date.parse(entry.mark.item.updatedAt) -
            Date.parse(top.mark.item.updatedAt)
          : 1;
        if (!top || diff > 0 || (diff === 0 && entry.order < top.order))
          top = entry;
      }
      const last = runs.at(-1);
      if (last && last.mark === top!.mark && last.end === prev)
        last.end = e.pos;
      else runs.push({ start: prev, end: e.pos, mark: top!.mark });
    }
    if (e.add) open.set(e.mark.item.id, e);
    else open.delete(e.mark.item.id);
    prev = e.pos;
  }
  return runs.map(({ start, end, mark }) => ({
    item: mark.item,
    range: rangeFromOffsets(index, start, end),
  }));
}

export function hitTest(marks: Mark[], x: number, y: number) {
  return marks
    .filter(
      ({ item, range }) =>
        range &&
        !(item.kind === "comment" && item.resolved) &&
        Array.from(range.getClientRects()).some(
          (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
        ),
    )
    .sort(
      (a, b) =>
        a.item.anchor.exact.length - b.item.anchor.exact.length ||
        Number(a.item.kind === "highlight") -
          Number(b.item.kind === "highlight") ||
        Date.parse(b.item.updatedAt) - Date.parse(a.item.updatedAt),
    );
}
