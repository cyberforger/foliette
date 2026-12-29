import type { Tab } from "../Tabs";

// Keep offsets local to live tabs, outside persisted history and review data.
const positions = new WeakMap<Tab, Map<string, number>>();
function eachScroller(
  root: HTMLElement,
  visit: (box: HTMLElement, key: string) => void,
) {
  root
    .querySelectorAll<HTMLElement>(".table-scroll, .code-block pre.shiki")
    .forEach((box, i) => {
      visit(
        box,
        i +
          ":" +
          (box.closest(".code-block")?.getAttribute("data-source-line") ??
            box.firstElementChild?.getAttribute("data-source-line") ??
            ""),
      );
    });
}

export function rememberScrollers(tab: Tab, root: HTMLElement) {
  const saved = new Map<string, number>();
  eachScroller(root, (box, key) => {
    if (!box.scrollLeft) return;
    const atEnd =
      Math.abs(box.scrollLeft) >= box.scrollWidth - box.clientWidth - 1;
    saved.set(
      key,
      atEnd ? Math.sign(box.scrollLeft) * Infinity : box.scrollLeft,
    );
  });
  positions.set(tab, saved);
}

export function restoreScrollers(tab: Tab, root: HTMLElement) {
  const saved = positions.get(tab);
  if (!saved?.size) return;
  eachScroller(root, (box, key) => {
    const left = saved.get(key);
    if (left !== undefined)
      box.scrollLeft = Number.isFinite(left)
        ? left
        : Math.sign(left) * box.scrollWidth;
  });
}

// Scroll only the containing table or code block. The reader owns the vertical position.
export function revealHorizontalRange(range: Range) {
  const wrap = range.startContainer.parentElement?.closest<HTMLElement>(
    ".table-scroll, .code-block pre.shiki",
  );
  if (!wrap || wrap.scrollWidth <= wrap.clientWidth) return;
  const box = wrap.getBoundingClientRect();
  const padding = 12;
  // Include the annotation pin when the entire cell fits. For columns
  // wider than the viewport keep the matched text itself in view.
  const cell = range.startContainer.parentElement
    ?.closest("td, th")
    ?.getBoundingClientRect();
  const target =
    wrap.matches(".table-scroll") &&
    cell &&
    cell.width <= box.width - 2 * padding
      ? cell
      : range.getBoundingClientRect();
  if (
    target.left < box.left + padding ||
    target.width > box.width - 2 * padding
  ) {
    wrap.scrollLeft += target.left - box.left - padding;
  } else if (target.right > box.right - padding) {
    wrap.scrollLeft += target.right - box.right + padding;
  }
}
