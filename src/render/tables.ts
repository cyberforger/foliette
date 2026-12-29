import { tr } from "../locale";

// Keep the source table intact, including alignment, row/column spans and
// text nodes used by search and annotations. Only size simple cells.
export function wrapTable(table: HTMLTableElement) {
  const wrap = document.createElement("div");
  wrap.className = "table-scroll";
  table.replaceWith(wrap);
  wrap.append(table);
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.querySelector("p, ul, ol, pre, table, img, svg, br, .katex"))
        continue;
      const length = cell.textContent?.trim().length ?? 0;
      if (length > 0)
        cell.classList.add(length > 16 ? "table-long" : "table-compact");
    }
  }
}

export function observeTables(root: HTMLElement) {
  const tables = root.querySelectorAll<HTMLTableElement>(
    ".table-scroll > table",
  );
  if (!tables.length) return;
  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const wrap = target.closest<HTMLElement>(".table-scroll");
      if (!wrap) continue;
      const overflow = wrap.scrollWidth > wrap.clientWidth;
      // Overlay scrollbars may disappear entirely. In that case the bottom
      // rule also shows the portion currently in view.
      if (overflow && wrap.offsetHeight === wrap.clientHeight) {
        wrap.style.setProperty(
          "--table-view",
          (100 * wrap.clientWidth) / wrap.scrollWidth + "%",
        );
      } else {
        wrap.style.removeProperty("--table-view");
      }
      if (overflow) {
        wrap.tabIndex = 0;
        wrap.setAttribute("role", "region");
        wrap.setAttribute("aria-label", tr("宽表，可用左右方向键滚动"));
      } else {
        wrap.removeAttribute("tabindex");
        wrap.removeAttribute("role");
        wrap.removeAttribute("aria-label");
      }
    }
  });
  for (const table of tables) {
    observer.observe(table);
    observer.observe(table.parentElement!);
  }
  return () => observer.disconnect();
}
