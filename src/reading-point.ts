// Follow the first visible mapped block, descending through lists and quotes.
// Only a code fence owns its .line rows; never count rows in a later nested block.
function readingBlock(area: HTMLElement, top: number) {
  const bottom = area.getBoundingClientRect().bottom;
  let block: HTMLElement | undefined;
  for (const n of area.querySelectorAll<HTMLElement>(
    ".prose [data-source-line]",
  )) {
    if (block && !block.contains(n)) break;
    const rect = n.getBoundingClientRect();
    if (!rect.height || rect.bottom <= top || rect.top >= bottom) continue;
    if (
      block &&
      rect.top > top &&
      !block.matches("ul,ol,blockquote,table,thead,tbody")
    )
      break;
    block = n;
  }
  return block;
}

export function sourceLineAtViewport(area: HTMLElement) {
  const top = area.getBoundingClientRect().top + 14;
  const block = readingBlock(area, top);
  const line = Number(block?.dataset.sourceLine);
  if (!block || !Number.isSafeInteger(line) || line < 1) return null;
  if (block.classList.contains("code-block")) {
    const rows = block.querySelectorAll<HTMLElement>("pre.shiki code > .line");
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (
        r.height &&
        r.bottom > top &&
        r.top < area.getBoundingClientRect().bottom
      )
        return line + i + 1;
    }
  }
  return line;
}

// Retain a live text position across reflow without changing the user's selection.
export function captureReadingPoint(
  area: HTMLElement,
  rounding?: { top: number; remainder: number },
) {
  if (!area.scrollTop) return () => {};
  const top = area.getBoundingClientRect().top;
  const block = readingBlock(area, top + 2);
  if (!block) return () => {};
  const rect = block.getBoundingClientRect();
  let anchor: Range | HTMLElement = block;
  if (rect.top < top && block.matches(".code-block")) {
    for (const line of block.querySelectorAll<HTMLElement>(
      "pre.shiki code > .line",
    )) {
      const box = line.getBoundingClientRect();
      if (box.height && box.bottom > top + 2) {
        anchor = line;
        break;
      }
    }
  } else if (rect.top < top && !block.matches("figure")) {
    const caret = document.caretRangeFromPoint(rect.left + 2, top + 8);
    if (
      caret &&
      block.contains(caret.startContainer) &&
      caret.getBoundingClientRect().height
    )
      anchor = caret;
  }
  const offset = anchor.getBoundingClientRect().top - top;
  return () => {
    if (!area.contains(block) || !block.getClientRects().length) return;
    const delta =
      anchor.getBoundingClientRect().top -
      area.getBoundingClientRect().top -
      offset;
    // Keep subpixel error across successive font steps only until the reader scrolls.
    const requested =
      area.scrollTop +
      delta +
      (rounding?.top === area.scrollTop ? rounding.remainder : 0);
    if (Math.abs(requested - area.scrollTop) > 0.5) area.scrollTop = requested;
    if (rounding) {
      rounding.top = area.scrollTop;
      const residual = requested - area.scrollTop;
      rounding.remainder = Math.abs(residual) <= 0.5 ? residual : 0;
    }
  };
}
