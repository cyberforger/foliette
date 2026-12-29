import { tr } from "./locale";
import { composing } from "./keyboard";
import { useMemo, useEffect, useRef, useState } from "react";
import { X, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { slug } from "github-slugger";
import { md } from "./render/markdown";
import { parseFrontmatter } from "./render/frontmatter";
import "./styles/navigation.css";

export function Outline({
  headings,
  visible,
  active,
  go,
  dismiss,
}: {
  headings: HTMLElement[];
  visible: boolean;
  active: number;
  dismiss?: () => void;
  go: (el: HTMLElement) => void;
}) {
  const [folded, set] = useState(new Set<number>());
  const box = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const titles = useMemo(
    () =>
      headings.map((h) => {
        const copy = h.cloneNode(true) as HTMLElement;
        copy
          .querySelectorAll("[data-readability-ui]")
          .forEach((n) => n.remove());
        return copy.textContent?.trim() || "";
      }),
    [headings],
  );
  const branch = new Set<number>();
  const level = (i: number) => Number(headings[i]?.tagName[1] ?? 0);
  const parents = headings.flatMap((_, i) =>
    level(i + 1) > level(i) ? [i] : [],
  );
  const all = parents.every((i) => folded.has(i));
  const rows = [];
  let hiddenBelow = 7,
    selected = active,
    ancestor = 0;
  for (let i = 0; i < headings.length; i++) {
    if (level(i) > hiddenBelow) {
      if (i === active) selected = ancestor;
      continue;
    }
    const closed = folded.has(i);
    hiddenBelow = closed ? level(i) : 7;
    if (closed) ancestor = i;
    rows.push(i);
  }
  let depth = level(selected);
  for (let i = selected - 1; i >= 0 && depth > 1; i--) {
    if (level(i) < depth) {
      branch.add(i);
      depth = level(i);
    }
  }
  useEffect(() => {
    if (!visible) {
      paused.current = false;
      return;
    }
    const el = box.current?.querySelector(".outline-row.active"),
      area = box.current?.closest("aside");
    if (!area || !el) return;
    const follow = () => {
      if (paused.current) return;
      const row = el.getBoundingClientRect();
      const top = area.querySelector("h6")!.getBoundingClientRect().bottom + 3;
      const bottom = area.getBoundingClientRect().bottom - 4;
      if (row.top < top || row.bottom > bottom) {
        let start = el;
        while (
          start.previousElementSibling?.classList.contains("outline-row") &&
          row.bottom -
            start.previousElementSibling.getBoundingClientRect().top <=
            bottom - top
        )
          start = start.previousElementSibling;
        area.scrollTop += start.getBoundingClientRect().top - top;
      }
    };
    const resume = () => {
      paused.current = false;
      follow();
    };
    area.addEventListener("pointerleave", resume);
    const resize = new ResizeObserver(follow);
    resize.observe(area);
    follow();
    return () => {
      area.removeEventListener("pointerleave", resume);
      resize.disconnect();
    };
  }, [visible, selected, headings, folded]);
  return (
    <div
      ref={box}
      className="outline"
      onWheel={() => (paused.current = true)}
      onPointerDown={() => (paused.current = true)}
    >
      <h6>
        <span>{tr("大纲")}</span>
        {parents.length > 0 && (
          <button
            title={all ? tr("全部展开") : tr("全部折叠")}
            onClick={() => set(new Set(all ? [] : parents))}
          >
            {all ? <ChevronsUpDown /> : <ChevronsDownUp />}
          </button>
        )}
        {dismiss && (
          <button title={tr("关闭")} onClick={dismiss}>
            <X />
          </button>
        )}
      </h6>
      {!headings.length && <small>{tr("暂无标题")}</small>}
      {rows.map((i) => {
        const h = headings[i],
          text = titles[i];
        return (
          <div
            key={i}
            className={"outline-row" + (selected === i ? " active" : "")}
            data-level={level(i)}
            data-parent={branch.has(i) || undefined}
            style={{ paddingLeft: (level(i) - 1) * 11 }}
          >
            {level(i + 1) > level(i) ? (
              <button
                title={(folded.has(i) ? tr("展开 ") : tr("折叠 ")) + text}
                aria-expanded={!folded.has(i)}
                onClick={() => {
                  const next = new Set(folded);
                  if (!next.delete(i)) next.add(i);
                  set(next);
                }}
              >
                <ChevronRight />
              </button>
            ) : (
              <i />
            )}
            <button
              aria-current={selected === i ? "location" : undefined}
              title={text}
              onClick={() => go(h)}
            >
              <span>{text}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function partsOf(a: Element) {
  const wiki = a.getAttribute("data-wikilink");
  const href = wiki ?? a.getAttribute("href") ?? "";
  const [name, fragment = ""] = href.split("#");
  let file = decodeURIComponent(name);
  if (wiki && file && !/\.(md|markdown|mdx)$/i.test(file)) file += ".md";
  return { file, id: decodeURIComponent(fragment) };
}
export function target(root: Element, id: string) {
  if (!id) return null;
  const exact = CSS.escape(id);
  const normalized = CSS.escape(slug(id) || id);
  return (
    root.querySelector<HTMLElement>("#" + exact) ??
    root.querySelector<HTMLElement>(`[data-anchor="${exact}"]`) ??
    root.querySelector<HTMLElement>("#" + normalized) ??
    root.querySelector<HTMLElement>(`[data-anchor="${normalized}"]`)
  );
}
function excerpt(root: HTMLElement, id: string) {
  const n = id ? target(root, id) : root.querySelector("h1,h2,p");
  if (!n) return;
  const label = n.closest("li.footnote-item") ?? n;
  const title = label.matches("h1,h2,h3,h4,h5,h6") ? label.textContent : "";
  let body = title ? "" : (label.textContent ?? "");
  if (title)
    for (
      let p = label.nextElementSibling;
      p && body.length < 210 && !p.matches("h1,h2,h3,h4,h5,h6");
      p = p.nextElementSibling
    )
      body += " " + p.textContent;
  return { title, body: body.trim().replace(/\s+/g, " ").slice(0, 220) };
}

export function LinkPreview({ root }: { root: HTMLElement }) {
  const [tip, set] = useState<{
    title: string | null;
    body: string;
    left: number;
    top: number;
    above: boolean;
  }>();
  useEffect(() => {
    let timer = 0,
      seq = 0;
    function clear() {
      clearTimeout(timer);
      seq++;
      set(undefined);
    }
    function scroll() {
      const a = root.querySelector("a:hover");
      if (a) arm(a);
      else clear();
    }
    function hover(e: PointerEvent) {
      const a = (e.target as Element).closest("a");
      if (!a || a.contains(e.relatedTarget as Node | null)) return;
      arm(a);
    }
    function arm(a: Element) {
      clear();
      const token = seq;
      timer = window.setTimeout(async () => {
        try {
          const { file, id } = partsOf(a);
          if (
            (file && !/\.(md|mdx|markdown)$/i.test(file)) ||
            /^(?:[a-z]+:|[\\/])/i.test(file)
          )
            return;
          let content;
          if (file) {
            const raw = await invoke<string>("local_link", {
              link: file,
              preview: true,
            });
            if (token !== seq) return;
            const { body } = parseFrontmatter(raw);
            const tokens = md.parse(body, {});
            const normalized = slug(id) || id;
            const start = id
              ? tokens.findIndex(
                  (t) =>
                    t.type === "heading_open" &&
                    (t.attrGet("id") === id ||
                      t.attrGet("id") === normalized),
                )
              : 0;
            if (start < 0) return;
            const lines = tokens
              .slice(start)
              .filter((t) => t.type === "inline")
              .slice(0, 6)
              .map(
                (t) =>
                  t.children
                    ?.map((n) => (n.type === "html_inline" ? "" : n.content))
                    .join("") || "",
              );
            const title =
              tokens[start]?.type === "heading_open"
                ? lines.shift()
                : undefined;
            content = {
              title: title || file,
              body: lines.join(" ").slice(0, 220),
            };
          } else if (id) content = excerpt(root, id);
          if (!content || !a.isConnected || token !== seq) return;
          const r = a.getBoundingClientRect(),
            above = r.bottom > innerHeight - 196;
          set({
            ...content,
            left: Math.max(10, Math.min(innerWidth - 334, r.left)),
            top: above ? r.top - 8 : r.bottom + 8,
            above,
          });
        } catch {
          /* A broken link is reported only on click. */
        }
      }, 500);
    }
    function leave(e: PointerEvent) {
      const a = (e.target as Element).closest("a");
      if (a && !a.contains(e.relatedTarget as Node | null)) clear();
    }
    function escape(e: KeyboardEvent) {
      if (!composing(e) && e.key === "Escape") clear();
    }
    root.addEventListener("pointerover", hover);
    root.addEventListener("pointerout", leave);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("pointerdown", clear, true);
    window.addEventListener("keydown", escape);
    return () => {
      clearTimeout(timer);
      seq++;
      root.removeEventListener("pointerover", hover);
      root.removeEventListener("pointerout", leave);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("pointerdown", clear, true);
      window.removeEventListener("keydown", escape);
    };
  }, [root]);
  return tip ? (
    <div
      role="tooltip"
      className="link-preview"
      style={{
        left: tip.left,
        top: tip.top,
        transform: tip.above ? "translateY(-100%)" : undefined,
      }}
    >
      {tip.title && <b>{tip.title}</b>}
      <div>{tip.body}</div>
    </div>
  ) : null;
}
