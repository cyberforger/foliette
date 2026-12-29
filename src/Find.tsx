import { revealHorizontalRange } from "./render/horizontal";
import { tr } from "./locale";
import { composing } from "./keyboard";
import { useEffect, useMemo, useState, useRef } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { buildRenderedTextIndex, rangeFromOffsets } from "./review/anchors";

export type Scope = "text" | "quick" | "folder";
type Hit = [string, number, string];
function highlightMatch(text: string, term: string) {
  const q = term.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "giu"));
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="find-hit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
export function revealText(el: HTMLElement) {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    if (n instanceof HTMLDetailsElement) n.open = true;
    if (n.classList.contains("code-short"))
      n.querySelector<HTMLButtonElement>(".expand-code")?.click();
  }
}
export function jumpLine(root: HTMLElement, line: number) {
  const entries = Array.from(
    root.querySelectorAll<HTMLElement>("[data-source-line]"),
  );
  const node =
    entries.filter((n) => Number(n.dataset.sourceLine) <= line).at(-1) ??
    entries[0];
  if (!node) return;
  revealText(node);
  const row =
    node.querySelectorAll<HTMLElement>(".line")[
      line - Number(node.dataset.sourceLine) - 1
    ] ?? node;
  row.scrollIntoView({ block: "center" });
  row.classList.add("search-target");
  setTimeout(() => row.classList.remove("search-target"), 2000);
}

export function Find({
  scope,
  folder,
  root,
  close,
  open,
}: {
  scope: Scope;
  folder: string;
  root?: HTMLElement;
  close: () => void;
  open: (file: string, line: number) => void;
}) {
  const [query, set] = useState(() =>
    scope === "text" ? (getSelection()?.toString() ?? "").slice(0, 150) : "",
  );
  // Single-line inputs strip LF from their displayed value. Keep the same
  // control while editing so replacing a multiline selection preserves focus.
  const Field = useRef<"textarea" | "input">(
    query.includes("\n") ? "textarea" : "input",
  ).current;
  const [sensitive, match] = useState(false),
    [whole, word] = useState(false);
  const [pos, move] = useState(0),
    [hits, results] = useState<Hit[]>([]);
  const [status, message] = useState("");
  const [avoidTop, setAvoidTop] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [splits, refresh] = useState(0);
  useEffect(() => {
    if (!root) return;
    const update = () => refresh((n) => n + 1);
    root.addEventListener("review-text-split", update);
    return () => root.removeEventListener("review-text-split", update);
  }, [root]);
  const index = useMemo(
    () => (root && scope === "text" ? buildRenderedTextIndex(root) : undefined),
    [root, scope, splits],
  );
  const ranges = useMemo(() => {
    const found: Range[] = [];
    if (!index || !query) return found;
    const pattern = query.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
    const regex = new RegExp(
      whole
        ? "(?<![\\p{L}\\p{N}_])" + pattern + "(?![\\p{L}\\p{N}_])"
        : pattern,
      sensitive ? "gu" : "giu",
    );
    for (const m of index.text.matchAll(regex)) {
      const r = rangeFromOffsets(index, m.index!, m.index! + m[0].length);
      if (r) found.push(r);
    }
    return found;
  }, [query, index, sensitive, whole]);
  useEffect(() => {
    if (!ranges.length) return;
    const h = new Highlight();
    ranges.forEach((r) => h.add(r));
    CSS.highlights.set("matches", h);
    return () => {
      CSS.highlights.delete("matches");
    };
  }, [ranges]);
  useEffect(() => {
    const r = ranges[pos];
    if (!r) {
      setAvoidTop(false);
      return;
    }
    revealText(r.startContainer.parentElement!);
    revealHorizontalRange(r);
    CSS.highlights.set("match-current", new Highlight(r));
    const area = root!.parentElement!;
    area.scrollTop +=
      r.getBoundingClientRect().top -
      area.getBoundingClientRect().top -
      area.clientHeight * 0.38;
    const checkOverlap = () => {
      if (scope !== "text" || !box.current) return;
      const rect = r.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const boxRect = box.current.getBoundingClientRect();
      const barW = boxRect.width || Math.min(410, innerWidth * 0.9);
      const barH = boxRect.height || 48;
      const barTop = 56;
      const barLeft = boxRect.width ? boxRect.left : innerWidth - 16 - barW;
      const barRight = barLeft + barW;
      const barBottom = barTop + barH;
      const hitsTopBar =
        rect.right > barLeft - 8 &&
        rect.left < barRight + 8 &&
        rect.bottom > barTop - 8 &&
        rect.top < barBottom + 8;
      setAvoidTop(hitsTopBar);
    };
    checkOverlap();
    window.addEventListener("resize", checkOverlap);
    return () => {
      window.removeEventListener("resize", checkOverlap);
      CSS.highlights.delete("match-current");
    };
  }, [pos, ranges, scope]);
  useEffect(() => {
    if (scope === "text") return;
    results([]);
    move(0);
    if (!folder) {
      message(tr("先打开文件夹"));
      return;
    }
    if (scope === "folder" && !query.trim()) {
      message(tr("输入关键字搜索当前文件夹"));
      return;
    }
    message(tr("搜索中…"));
    let alive = true;
    const timer = setTimeout(
      () =>
        invoke<Hit[]>("search_folder", {
          query: query.trim(),
          names: scope === "quick",
        }).then(
          (list) => {
            if (!alive) return;
            results(list.slice(0, 500));
            message(
              !list.length
                ? tr("未找到结果")
                : list.length > 500
                  ? tr("仅显示前 500 条")
                  : list.length + tr(" 条结果"),
            );
          },
          () => {
            if (alive) message(tr("无法读取文件夹"));
          },
        ),
      170,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [folder, scope, query]);
  useEffect(() => {
    const hide = (e: PointerEvent) => {
      if (scope !== "text" && !box.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", hide);
    return () => document.removeEventListener("pointerdown", hide);
  }, [scope]);
  useEffect(() => {
    box.current
      ?.querySelector(".hit.active")
      ?.scrollIntoView({ block: "nearest" });
  }, [pos]);
  const count = scope === "text" ? ranges.length : hits.length;
  const prompt =
    scope === "text"
      ? tr("在文档中查找")
      : scope === "quick"
        ? tr("按文件名打开")
        : tr("搜索文件夹内容");
  const next = (by: number) => {
    if (count) move((pos + by + count) % count);
  };
  const pick = (h: Hit) => {
    open(h[0], h[1]);
    close();
  };
  return (
    <div
      ref={box}
      className={"finder " + scope}
      data-bottom={scope === "text" && avoidTop ? "true" : undefined}
      onKeyDown={(e) => {
        if (composing(e.nativeEvent)) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if (e.key === "Enter" && scope !== "text" && hits[pos]) pick(hits[pos]);
        else if (["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          next(e.shiftKey || e.key === "ArrowUp" ? -1 : 1);
        }
      }}
    >
      <div className={"find-bar" + (scope === "text" && query && !count ? " no-hits" : "")}>
        <Search size={15} />
        <Field
          {...(Field === "textarea"
            ? { rows: Math.min(4, query.split("\n").length), wrap: "off" }
            : {})}
          autoFocus
          aria-label={prompt}
          placeholder={prompt}
          value={query}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            set(e.target.value);
            move(0);
          }}
        />
        {scope === "text" && (
          <>
            <small>
              {count ? pos + 1 : 0} / {count}
            </small>
            <button
              title={tr("区分大小写")}
              aria-pressed={sensitive}
              onClick={() => {
                match(!sensitive);
                move(0);
              }}
            >
              Aa
            </button>
            <button
              className="match-word"
              title={tr("全字匹配")}
              aria-pressed={whole}
              onClick={() => {
                word(!whole);
                move(0);
              }}
            >
              ab
            </button>
            <button
              title={tr("上一个")}
              disabled={!count}
              onClick={() => next(-1)}
            >
              <ArrowUp />
            </button>
            <button
              title={tr("下一个")}
              disabled={!count}
              onClick={() => next(1)}
            >
              <ArrowDown />
            </button>
          </>
        )}
        <button title={tr("关闭查找")} onClick={close}>
          <X />
        </button>
      </div>
      {scope !== "text" && (
        <div className="hit-list">
          {hits.map(([file, line, context], i) => (
            <div key={i}>
              {line > 0 && file !== hits[i - 1]?.[0] && <strong>{file}</strong>}
              <button
                className={"hit" + (pos === i ? " active" : "")}
                onClick={() => pick(hits[i])}
              >
                {line > 0 ? (
                  <>
                    <small>{line}</small>
                    <span>{highlightMatch(context, query)}</span>
                  </>
                ) : (
                  <span>{highlightMatch(file, query)}</span>
                )}
              </button>
            </div>
          ))}
          {status && <p>{status}</p>}
        </div>
      )}
    </div>
  );
}
