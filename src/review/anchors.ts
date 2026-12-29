// Adapted from MarkSide 39488a5, see third-party/MarkSide-LICENSE.
interface ReviewHeadingSpan {
  path: string[];
  start: number;
  end: number;
}
interface ReviewDocument {
  text: string;
  sourceHash: string;
  headings: ReviewHeadingSpan[];
}
export interface ReviewAnchor {
  exact: string;
  start: number;
  end: number;
  prefix: string;
  suffix: string;
  headingPath: string[];
  line?: number;
}
interface TextEntry {
  node: Text;
  start: number;
  end: number;
}

export interface BlockSpan {
  element: Element;
  start: number;
  end: number;
}

export interface RenderedTextIndex extends ReviewDocument {
  entries: TextEntry[];
  blocks: BlockSpan[];
}

const BLOCK_SELECTOR = "p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,td,th,figcaption";

function blockFor(node: Text, root: HTMLElement) {
  const parent = node.parentElement?.closest(BLOCK_SELECTOR);
  return parent && root.contains(parent) ? parent : root;
}

export function buildRenderedTextIndex(
  root: HTMLElement,
  sourceHash = "",
): RenderedTextIndex {
  const entries: TextEntry[] = [];
  const blocks: BlockSpan[] = [];
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let length = 0;
  let previousBlock: Element | null = null;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const excluded = node.parentElement?.closest(
      "script,style,[aria-hidden=true],[data-reload-removed],[data-readability-ui],.diagram,.code-block-header,.header-anchor,.pdf-export-title",
    );
    // Modal dialogs hide the preview's ancestors from assistive technology,
    // but do not remove its document text from Review anchoring.
    if (
      node.data &&
      !(excluded && excluded !== root && root.contains(excluded))
    ) {
      const block = blockFor(node, root);
      if (previousBlock && block !== previousBlock) {
        parts.push("\n");
        length += 1;
      }
      const start = length;
      parts.push(node.data);
      length += node.data.length;
      entries.push({ node, start, end: length });
      const current = blocks[blocks.length - 1];
      if (current && block === previousBlock) current.end = length;
      else blocks.push({ element: block, start, end: length });
      previousBlock = block;
    }
    node = walker.nextNode() as Text | null;
  }

  const text = parts.join("");
  return {
    sourceHash,
    text,
    entries,
    blocks,
    headings: buildHeadingSpans(root, entries, text.length),
  };
}

function buildHeadingSpans(
  root: HTMLElement,
  entries: TextEntry[],
  textLength: number,
): ReviewHeadingSpan[] {
  const headings = Array.from(
    root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
  ).filter((heading) => !heading.closest("[data-reload-removed]"));
  const stack: Array<{ level: number; title: string }> = [];
  const starts = headings.map((heading) => {
    const level = Number(heading.tagName.slice(1));
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const title =
      entries
        .filter(({ node }) => heading.contains(node))
        .map(({ node }) => node.data)
        .join("")
        .replace(/\s+/g, " ")
        .trim() || "Untitled";
    stack.push({ level, title });
    const entry = entries.find((candidate) => heading.contains(candidate.node));
    return {
      level,
      path: stack.map((item) => item.title),
      start: entry?.start ?? 0,
    };
  });
  return starts.map((heading, index) => {
    const next = starts
      .slice(index + 1)
      .find((candidate) => candidate.level <= heading.level);
    return {
      path: heading.path,
      start: heading.start,
      end: next?.start ?? textLength,
    };
  });
}

function boundaryOffset(index: RenderedTextIndex, node: Node, offset: number) {
  if (node.nodeType === Node.TEXT_NODE) {
    const entry = index.entries.find((candidate) => candidate.node === node);
    return entry
      ? entry.start + Math.min(offset, entry.node.data.length)
      : null;
  }
  const element = node as Element;
  const child = element.childNodes[offset] ?? null;
  if (child) {
    const entry = index.entries.find(
      (candidate) => child === candidate.node || child.contains(candidate.node),
    );
    if (entry) return entry.start;
  }
  const contained = index.entries.filter((candidate) =>
    element.contains(candidate.node),
  );
  return contained.length ? contained[contained.length - 1].end : null;
}

export function anchorFromSelection(
  root: HTMLElement,
  selection: Selection,
  sourceHash = "",
): { anchor: ReviewAnchor; range: Range; index: RenderedTextIndex } | null {
  if (selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const index = buildRenderedTextIndex(root, sourceHash);
  let start = boundaryOffset(index, range.startContainer, range.startOffset);
  let end = boundaryOffset(index, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;
  // Triple-click and drag selections often include the line breaks after a block.
  while (start < end && /\s/.test(index.text[start])) start++;
  while (end > start && /\s/.test(index.text[end - 1])) end--;
  const exact = index.text.slice(start, end);
  const normalizedLength = exact.replace(/\s+/g, " ").trim().length;
  if (normalizedLength === 0) return null;
  const headingPath =
    index.headings
      .filter((heading) => start >= heading.start && start < heading.end)
      .sort((left, right) => right.path.length - left.path.length)[0]?.path ??
    [];
  return {
    anchor: {
      exact,
      line:
        Number(
          index.entries
            .find((e) => e.start <= start && start < e.end)
            ?.node.parentElement?.closest<HTMLElement>("[data-source-line]")
            ?.dataset.sourceLine,
        ) || undefined,
      prefix: index.text
        .slice(Math.max(0, start - 80), start)
        .replace(/\s+/g, " "),
      suffix: index.text.slice(end, end + 80).replace(/\s+/g, " "),
      start,
      end,
      headingPath,
    },
    range: range.cloneRange(),
    index,
  };
}

export function rangeFromOffsets(
  index: RenderedTextIndex,
  start: number,
  end: number,
) {
  function entryAt(pos: number) {
    let lo = 0,
      hi = index.entries.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (index.entries[m].end <= pos) lo = m + 1;
      else hi = m;
    }
    const entry = index.entries[lo];
    return entry && entry.start <= pos ? entry : undefined;
  }
  const startEntry = entryAt(start),
    endEntry = entryAt(end - 1);
  if (!startEntry || !endEntry) return null;
  const range = document.createRange();
  range.setStart(startEntry.node, Math.max(0, start - startEntry.start));
  range.setEnd(
    endEntry.node,
    Math.min(endEntry.node.data.length, end - endEntry.start),
  );
  return range;
}

export function resolve(index: RenderedTextIndex, a: ReviewAnchor) {
  const { text } = index;
  const candidates: number[] = [];
  for (
    let pos = text.indexOf(a.exact);
    pos >= 0;
    pos = text.indexOf(a.exact, pos + 1)
  ) {
    candidates.push(pos);
  }
  const contextual = candidates.filter((pos) => {
    const end = pos + a.exact.length;
    return (
      text.slice(Math.max(0, pos - 80), pos).replace(/\s+/g, " ") ===
        a.prefix && text.slice(end, end + 80).replace(/\s+/g, " ") === a.suffix
    );
  });
  const pos =
    candidates.length === 1
      ? candidates[0]
      : contextual.length === 1
        ? contextual[0]
        : undefined;
  return pos === undefined
    ? null
    : rangeFromOffsets(index, pos, pos + a.exact.length);
}
