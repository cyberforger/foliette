import { revealHorizontalRange } from "../render/horizontal";
import { createPortal } from "react-dom";
import { usePins, useGroups, useDock } from "./margin";
import { tr, locale } from "../locale";
import { composing, typing } from "../keyboard";
import { preferences } from "../Preferences";
import { useMarginCards, useCommentPreview } from "./cards";
import { paint, hitTest } from "./overlap";
import { historyFor, logAction, replay } from "./history";
import { ChevronUp, ChevronDown } from "lucide-react";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  Check,
  Undo2,
  MessageSquareText,
  Copy,
  X,
  Ellipsis,
  Pencil,
  LocateFixed,
  Trash2,
} from "lucide-react";
import {
  anchorFromSelection,
  buildRenderedTextIndex,
  resolve,
  type ReviewAnchor,
} from "./anchors";
import {
  colors,
  commit,
  sameItem,
  parse,
  sidecar,
  type Color,
  type Item,
  type FileData,
} from "./store";
import { zh } from "../zh";
import "../styles/review.css";
import "../styles/margin.css";

const preference = "foliette.highlightColor";
let sessionColor: Color = "yellow";
function lastColor(): Color {
  try {
    const saved = localStorage.getItem(preference);
    return colors.find((c) => c === saved) ?? sessionColor;
  } catch {
    return sessionColor;
  }
}

export type Draft = {
  anchor: ReviewAnchor;
  text: string;
  id?: string;
  original?: Item;
  deciding?: string;
};
type Pick = { anchor: ReviewAnchor; x: number; y: number };
export function Review({
  path,
  root,
  guard,
  revision,
  beforeLocate,
  reflectSource,
  focused,
  suspended,
  resume,
  tab,
  onEdited,
}: {
  path: string;
  root: HTMLElement;
  revision: number;
  beforeLocate: () => void;
  reflectSource: (range: Range | null) => void;
  focused: boolean;
  suspended: boolean;
  resume: () => void;
  tab: import("../Tabs").Tab;
  onEdited: () => void;
  guard: { current: false | "draft" | "saving" };
}) {
  const raw = useRef<string | null>(null);
  const [file, setFile] = useState<FileData>();
  const [notice, notify] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 1800);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(zh.copied);
      setPick(undefined);
    } catch {
      notify(zh.copyFailed);
    }
  }
  function positionSource(range: Range) {
    const viewport = root.parentElement!;
    const box = viewport.getBoundingClientRect();
    const paragraph =
      range.startContainer.parentElement?.closest("p,li,blockquote");
    if (!paragraph) return false;
    // Keep the last section together when it fits, without changing reading padding.
    const rect = paragraph.getBoundingClientRect();
    let start = rect.top;
    for (
      let sibling = paragraph.previousElementSibling;
      sibling;
      sibling = sibling.previousElementSibling
    ) {
      const bounds = sibling.getBoundingClientRect();
      if (!bounds.height) continue;
      if (rect.bottom - bounds.top > box.height - 26) break;
      if (sibling.matches("h1,h2,h3,h4,h5,h6")) {
        start = bounds.top;
        break;
      }
      if (paragraph.nextElementSibling) break;
      start = bounds.top;
    }
    if (range.getBoundingClientRect().bottom - start > box.height - 24)
      return false;
    viewport.scrollTop += start - box.top - 14;
    return true;
  }
  function locate(id: string, range: Range | null) {
    if (!range) return;
    beforeLocate();
    range.startContainer.parentElement
      ?.closest(".code-short")
      ?.querySelector<HTMLButtonElement>(".expand-code")
      ?.click();
    activate(id);
    if (excerpts) setFlash({ id, range });
    setFloatTop(false);
    for (
      let n = range.startContainer.parentElement;
      n && n !== root;
      n = n.parentElement
    ) {
      if (n instanceof HTMLDetailsElement) n.open = true;
    }
    revealHorizontalRange(range);
    const article = root.parentElement!;
    const target = range.getBoundingClientRect(),
      box = article.getBoundingClientRect();
    const floating = focused;
    if (floating) avoid(range);
    if (docked && !folded && positionSource(range)) {
      reflectSource(range);
      return;
    }
    const offset = target.top - box.top;
    if (offset < 36 || target.bottom > box.bottom - 36) {
      const top =
        offset < 0 || offset > box.height || target.height > box.height - 72
          ? offset - box.height * 0.32
          : offset < 36
            ? offset - 36
            : target.bottom - box.bottom + 36;
      article.scrollBy({ top });
      if (floating) avoid(range);
    }
    reflectSource(range);
  }
  const [error, setError] = useState<"" | "invalid" | "changed" | "failed">("");
  const [pick, setPick] = useState<Pick>();
  const [draft, setDraft] = useState<Draft | undefined>(tab.draft);
  const [active, activate] = useState("");
  const dock = useDock(root);
  const follow = useRef("");
  const tracking = useRef(false);
  const lastOpen = useRef("");
  const [fold, setFold] = useState(false);
  const [nearest, setNearest] = useState(0);
  const foldControl = useRef<HTMLButtonElement>(null);

  const [excerpts, setExcerpts] = useState(false);
  const [shade, setShade] = useState<Color | "all">("all");
  const excerptScroll = useRef(0);
  function switchView(next: boolean) {
    setFold(false);
    if (next === excerpts) return;
    if (excerpts && !folded)
      excerptScroll.current = list.current?.scrollTop ?? 0;
    setExcerpts(next);
  }
  const [filter, setFilter] = useState<"unresolved" | "done" | "all">(
    "unresolved",
  );
  const [undo, setUndo] = useState<{
    item: Item;
    deleted: boolean;
    index: number;
  }>();
  const [discardedDraft, setDiscardedDraft] = useState<Draft>();
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(undefined), 5000);
    return () => clearTimeout(timer);
  }, [undo]);
  useEffect(() => {
    if (!discardedDraft) return;
    const timer = setTimeout(() => setDiscardedDraft(undefined), 5000);
    return () => clearTimeout(timer);
  }, [discardedDraft]);
  function abandonDraft() {
    if (draft?.text.trim()) setDiscardedDraft(draft);
    setDraft(undefined);
  }
  const savedPanel = useRef(false);
  const focusPrev = useRef(false);
  useLayoutEffect(() => {
    if (focused === focusPrev.current) return;
    focusPrev.current = focused;
    if (focused) {
      savedPanel.current = requested;
      if (!draft) panel(false);
    } else if (!draft) panel(savedPanel.current);
  }, [focused]);
  const [floatTop, setFloatTop] = useState(false);
  function avoid(range: Range | null) {
    if (!range) return;
    const rect = range.getBoundingClientRect();
    const area = root.parentElement!.getBoundingClientRect();
    setFloatTop(rect.top - area.top > area.bottom - rect.bottom);
  }
  const [requested, panel] = useState(
    !!tab.draft ||
      (tab.panel ?? localStorage.getItem("foliette.panel") === "1"),
  );
  useLayoutEffect(() => {
    const changed = !!tab.draft?.text.trim() !== !!draft?.text.trim();
    tab.draft = draft;
    tab.panel = requested;
    if (changed) onEdited();
  }, [draft, requested, tab]);
  const show = requested && !suspended;
  const [busy, setBusy] = useState(false);
  const [color, choose] = useState<Color>(lastColor);
  function remember(c: Color) {
    sessionColor = c;
    choose(c);
    try {
      localStorage.setItem(preference, c);
    } catch {
      /* Session-only when storage is unavailable. */
    }
  }
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if (e.key === preference) choose(lastColor());
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const toolbar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pick || !toolbar.current) return;
    const w = toolbar.current.offsetWidth;
    toolbar.current.style.left =
      Math.max(8, Math.min(innerWidth - w - 8, pick.x - w / 2)) + "px";
  }, [pick]);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const index = useMemo(() => buildRenderedTextIndex(root), [root]);
  const marks = useMemo(
    () =>
      file?.items.map((item) => ({
        item,
        range: resolve(index, item.anchor),
      })) ?? [],
    [file, index],
  );
  const highlights = useMemo(() => paint(index, marks), [index, marks]);
  const cycle = useRef({ signature: "", index: 0 });
  const draftRange = useMemo(
    () => (draft ? resolve(index, draft.anchor) : undefined),
    [index, draft?.anchor],
  );
  // Keep the inline pins mounted across list switches so text never reflows.
  const ordered = useMemo(
    () =>
      [...marks].sort((a, b) =>
        a.range && b.range
          ? a.range.compareBoundaryPoints(Range.START_TO_START, b.range)
          : Number(!!b.range) - Number(!!a.range),
      ),
    [marks],
  );
  const pins = useMemo(
    () =>
      ordered.filter(
        ({ item }) =>
          item.kind === "comment" &&
          item.id !== draft?.id &&
          (filter === "all" || (filter === "done") === !!item.resolved),
      ),
    [ordered, filter, draft?.id],
  );
  const visible = useMemo(
    () =>
      excerpts
        ? ordered.filter(
            ({ item }) =>
              item.kind === "highlight" &&
              (shade === "all" || item.color === shade),
          )
        : pins,
    [ordered, excerpts, shade, pins],
  );
  const margin = show && !focused && !excerpts;
  const docked = show && !focused && dock;
  const folded = docked && fold && !draft && !!visible.length && !error;
  const groups = useGroups(root, visible);
  const position = visible.findIndex((m) => m.item.id === active);
  const current =
    position >= 0 ? position : Math.min(nearest, visible.length - 1);
  const currentMark = visible[current];
  function reveal(m: (typeof visible)[number]) {
    if (m.item.kind === "comment") setExcerpts(false);
    setFold(false);
    panel(true);
    resume();
    activate(m.item.id);
    requestAnimationFrame(() => {
      if (root.isConnected && m.range) locate(m.item.id, m.range);
    });
  }
  function toggleFold() {
    if (!currentMark) return;
    if (excerpts) {
      // Folding the list is not a request to jump to its first highlight.
      if (!folded) excerptScroll.current = list.current?.scrollTop ?? 0;
      setFold(!folded);
    } else if (folded) reveal(currentMark);
    else {
      activate(currentMark.item.id);
      setFold(true);
    }
    foldControl.current?.focus({ preventScroll: true });
  }
  usePins(root, index, pins, !focused && !draft, active, reveal);
  useLayoutEffect(() => {
    if (show && excerpts && !folded && list.current)
      list.current.scrollTop = excerptScroll.current;
  }, [show, excerpts, folded]);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const view = list.current;
    if (!docked || !view || draft || folded) return;
    if (excerpts) return;
    const card = view.querySelector<HTMLElement>("[data-current]");
    const measure = () =>
      setMore(view.scrollHeight - view.scrollTop - view.clientHeight > 2);
    const align = () => {
      if (card)
        view.scrollTop +=
          card.getBoundingClientRect().top -
          view.getBoundingClientRect().top -
          2;
      measure();
    };
    align();
    const size = new ResizeObserver(align);
    size.observe(view);
    view.addEventListener("scroll", measure);
    return () => {
      size.disconnect();
      view.removeEventListener("scroll", measure);
    };
  }, [docked, excerpts, currentMark, folded, !!draft]);

  useLayoutEffect(() => {
    if (excerpts || !docked || draft || folded || position >= 0) return;
    const article = root.parentElement!;
    function chooseNearest() {
      const y =
        article.getBoundingClientRect().top + article.clientHeight * 0.38;
      let best = 0,
        dist = Infinity;
      visible.forEach(({ range }, i) => {
        const r = range?.getClientRects()[0];
        if (r && Math.abs(r.top - y) < dist) {
          dist = Math.abs(r.top - y);
          best = i;
        }
      });
      setNearest(best);
    }
    chooseNearest();
    article.addEventListener("scroll", chooseNearest);
    return () => article.removeEventListener("scroll", chooseNearest);
  }, [root, docked, draft, folded, position, visible, excerpts]);
  useLayoutEffect(() => {
    if (!margin || folded || draft || position < 0) {
      reflectSource(null);
      return;
    }

    const article = root.parentElement!;
    const range = visible[position]?.range;
    if (!range) return;
    function keepVisible() {
      const r = range!.getClientRects()[0];
      if (!r) return;
      const b = article.getBoundingClientRect();
      const card = list.current?.querySelector<HTMLElement>(".selected");
      const meta = card?.querySelector("small");
      const top = docked
        ? b.top + 8
        : (list.current?.getBoundingClientRect().top ?? b.top) +
          (card && meta
            ? meta.getBoundingClientRect().top -
              card.getBoundingClientRect().top
            : 14);
      const bottom =
        b.bottom -
        (docked ? 24 : Math.min(card?.offsetHeight ?? 100, b.height * 0.48));
      if (r.top < top || r.top > bottom)
        article.scrollTop += r.top - b.top - b.height * 0.38;
    }
    const changed = follow.current !== active;
    follow.current = active;
    if (changed) {
      keepVisible();
      tracking.current = true;
    }
    // WebView2 can report an intermediate size with the old side rail before
    // React switches it to the bottom dock. Do not treat that reflow as reading.
    let frame = 0;
    let width = 0;
    let height = 0;
    const rememberVisibility = () => {
      if (
        frame ||
        width !== article.clientWidth ||
        height !== article.clientHeight
      )
        return;
      const rect = range.getBoundingClientRect(),
        box = article.getBoundingClientRect();
      tracking.current = rect.bottom >= box.top && rect.top < box.bottom;
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (docked !== article.parentElement!.clientWidth < 890) return;
          width = article.clientWidth;
          height = article.clientHeight;
          if (tracking.current) {
            if (!docked || !positionSource(range)) keepVisible();
            reflectSource(range);
          }
        });
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(article);
    article.addEventListener("scroll", rememberVisibility);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      article.removeEventListener("scroll", rememberVisibility);
    };
  }, [
    root,
    margin,
    folded,
    draft,
    position,
    visible,
    docked,
    active,
    reflectSource,
  ]);
  useMarginCards(root, list, visible, active, margin && !docked, draftRange);
  useCommentPreview(root, list, visible, active, show && !draft && !excerpts);
  const [flash, setFlash] = useState<{ id: string; range: Range }>();
  useEffect(() => {
    if (!flash || !excerpts || !show || flash.id !== active) return;
    const item = visible.find((m) => m.item.id === flash.id)?.item;
    if (!item?.color) return;
    const key = "jump-" + item.color;
    const h = new Highlight();
    h.add(flash.range);
    h.priority = 5;
    CSS.highlights.set(key, h);
    const timer = setTimeout(() => setFlash(undefined), 1100);
    return () => {
      clearTimeout(timer);
      CSS.highlights.delete(key);
    };
  }, [flash, show, excerpts, active, visible]);
  useLayoutEffect(() => {
    if (active && show && !draft && (!margin || !visible[position]?.range))
      list.current
        ?.querySelector("[data-card].selected")
        ?.scrollIntoView({ block: "nearest" });
  }, [active, show, draft, file]);
  const comments = visible.filter((m) => m.item.kind === "comment");
  const navIndex = docked ? current : position;
  function step(by: number) {
    if (!comments.length || busy || draft) return;
    const i =
      navIndex < 0 ? (by === 1 ? 0 : comments.length - 1) : navIndex + by;
    if (!comments[i]) return;
    const mark = comments[i];
    panel(true);
    activate(mark.item.id);
    if (mark.range)
      requestAnimationFrame(() => {
        if (root.isConnected) locate(mark.item.id, mark.range);
      });
  }
  const resolvedCount = marks.filter(
    ({ item }) => item.kind === "comment" && item.resolved,
  ).length;
  guard.current = busy ? "saving" : draft?.text.trim() ? "draft" : false;
  useLayoutEffect(() => setPick(undefined), [root]);
  const editing = draft?.id;
  const external = editing
    ? file?.items.find((i) => i.id === editing)
    : undefined;
  const conflict = !!file && !!editing && !sameItem(draft?.original, external);
  const snapshot = JSON.stringify(external ?? null);
  const deciding = conflict && draft?.deciding === snapshot;
  useEffect(() => {
    if (busy) return;
    let ignore = false;
    sidecar(path)
      .then((value) => {
        if (!ignore) {
          if (file && raw.current === value) {
            setError((old) => (old === "invalid" ? "" : old));
            return;
          }
          const updated = parse(value);
          raw.current = value;
          setUndo(undefined);
          setFile(updated);
          setError("");
        }
      })
      .catch(() => {
        if (!ignore) {
          setError("invalid");
          panel(true);
        }
      });
    return () => {
      ignore = true;
    };
  }, [path, revision, busy, editing]);
  useLayoutEffect(() => {
    const selected =
      draftRange !== undefined
        ? draftRange
        : pins.find((m) => m.item.id === active)?.range;
    root.classList.toggle("review-pinned", !!selected);
    for (const key of ["comment", "focus", ...colors]) {
      const ranges =
        key === "focus"
          ? selected
            ? [selected]
            : []
          : (key === "comment" ? marks : highlights)
              .filter(({ item }) =>
                key === "comment"
                  ? item.kind === "comment" &&
                    !item.resolved &&
                    item.id !== draft?.id &&
                    item.id !== active
                  : item.kind === "highlight" && item.color === key,
              )
              .flatMap((m) => (m.range ? [m.range] : []));
      const h = new Highlight();
      ranges.forEach((r) => h.add(r));
      h.priority = key === "focus" ? 3 : key === "comment" ? 1 : 0;
      CSS.highlights.set(key, h);
    }
    return () => {
      root.classList.remove("review-pinned");
      for (const key of ["comment", "focus", ...colors])
        CSS.highlights.delete(key);
    };
  }, [root, marks, active, pins, highlights, draftRange, draft?.id]);
  useLayoutEffect(() => {
    if (!draft) return;
    const article = root.parentElement!;
    const first = draftRange?.getClientRects()[0];
    if (first) {
      // Opening the margin can rewrap text and push the selection off screen.
      const area = article.getBoundingClientRect();
      if (first.top < area.top || first.bottom > area.bottom)
        article.scrollBy({
          top: first.top - area.top - article.clientHeight * 0.4,
        });
      avoid(draftRange ?? null);
    }
    input.current?.focus({ preventScroll: true });
  }, [draftRange, draft?.anchor]);
  useEffect(() => {
    const targets = highlights;
    if (!targets.length) return;
    let frame = 0;
    let last: Range | null = null;
    function clear() {
      cancelAnimationFrame(frame);
      last = null;
      root.classList.remove("over-highlight");
      for (const c of colors) CSS.highlights.delete("hover-" + c);
    }
    function move(e: PointerEvent) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const hit = targets.find((m) =>
          Array.from(m.range!.getClientRects()).some(
            (r) =>
              e.clientX >= r.left &&
              e.clientX <= r.right &&
              e.clientY >= r.top &&
              e.clientY <= r.bottom,
          ),
        );
        if ((hit?.range ?? null) === last) return;
        clear();
        if (!hit?.range) return;
        last = hit.range;
        root.classList.add("over-highlight");
        const layer = new Highlight();
        targets.forEach((t) => {
          if (t.item.id === hit.item.id && t.range) layer.add(t.range);
        });
        layer.priority = 2;
        CSS.highlights.set("hover-" + hit.item.color, layer);
      });
    }
    const article = root.parentElement!;
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", clear);
    article.addEventListener("scroll", clear, true);
    return () => {
      clear();
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", clear);
      article.removeEventListener("scroll", clear, true);
    };
  }, [root, marks]);
  async function changeStatus(id: string, resolved: boolean) {
    if (!file || draft || busy) return;
    const items = file.items.map((t) =>
      t.id === id ? { ...t, resolved, updatedAt: new Date().toISOString() } : t,
    );
    if (await save(items)) {
      activate("");
      setUndo(
        resolved
          ? {
              item: file.items.find((m) => m.id === id)!,
              deleted: false,
              index: 0,
            }
          : undefined,
      );
      if (!resolved && filter === "done") setFilter("unresolved");
    }
  }
  async function remove(item: Item) {
    if (!file) return;
    if (await save(file.items.filter((t) => t !== item))) {
      activate("");
      setUndo({ item, deleted: true, index: file.items.indexOf(item) });
    }
  }
  async function restore(redo = false) {
    if (!file || draft || busy || guard.current === "saving") return;
    const history = historyFor(tab);
    const from = redo ? history.redo : history.undo;
    const action = from.at(-1);
    if (!action) return;
    const items = replay(file.items, action, redo);
    if (!items) {
      setUndo(undefined);
      notify(tr("此标注已在外部更改，无法继续撤销或重做。"));
      return;
    }
    if (await save(items, true, true)) {
      from.pop();
      (redo ? history.undo : history.redo).push(action);
      const target = redo ? action.after : action.before;
      const filtered =
        target && filter !== "all" && (filter === "done") !== !!target.resolved;
      activate(filtered ? "" : (target?.id ?? ""));
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        composing(e) ||
        document.querySelector("dialog[open]") ||
        (e.target as Element)?.closest?.(
          "input,textarea,[contenteditable=true]",
        )
      )
        return;
      if (
        e.altKey &&
        !e.ctrlKey &&
        (e.key === "ArrowUp" || e.key === "ArrowDown")
      ) {
        e.preventDefault();
        step(e.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (!e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      void restore(key === "y" || e.shiftKey);
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  async function save(items: Item[], strict = false, replaying = false) {
    if (!file || busy || error === "invalid") return;
    setBusy(true);
    guard.current = "saving";
    try {
      const { value, raw: written } = await commit(
        path,
        raw.current,
        file,
        items,
        strict,
      );
      if (!replaying) logAction(tab, file.items, items);
      onEdited();
      raw.current = written;
      setFile(value);
      setUndo(undefined);
      setDraft(undefined);
      setError("");
      setPick(undefined);
      return true;
    } catch (e) {
      setError(
        e === "changed" ? "changed" : e === "invalid" ? "invalid" : "failed",
      );
      panel(true);
    } finally {
      setBusy(false);
    }
  }
  function submit(force = false) {
    if (!file || !draft?.text.trim() || busy || error === "invalid") return;
    if (conflict && (!force || !deciding)) {
      setDraft({ ...draft, deciding: snapshot });
      return;
    }
    const now = new Date().toISOString();
    const item: Item = {
      kind: "comment",
      author: preferences().name.trim() || undefined,
      id: crypto.randomUUID(),
      anchor: draft.anchor,
      createdAt: now,
      updatedAt: now,
      body: draft.text,
      resolved: false,
    };
    if (editing && external?.kind !== "comment") {
      // An external deletion must never silently resurrect the previous ID.
      activate(item.id);
      void save([item, ...file.items], true);
      return;
    }
    activate(draft.id ?? item.id);

    void save(
      draft.id
        ? file.items.map((m) =>
            m.id === draft.id ? { ...m, updatedAt: now, body: draft.text } : m,
          )
        : [item, ...file.items],
    );
  }
  function start(anchor: ReviewAnchor) {
    switchView(false);
    activate("");
    setFilter("unresolved");
    avoid(resolve(index, anchor));
    setDiscardedDraft(undefined);
    setDraft({ anchor, text: "" });
    setPick(undefined);
    panel(true);
    getSelection()?.removeAllRanges();
  }
  function highlight(anchor: ReviewAnchor, c: Color) {
    if (!file) return;
    remember(c);
    getSelection()?.removeAllRanges();
    const now = new Date().toISOString();
    void save([
      {
        kind: "highlight",
        author: preferences().name.trim() || undefined,
        color: c,
        id: crypto.randomUUID(),
        createdAt: now,
        updatedAt: now,
        anchor,
      },
      ...file.items,
    ]);
  }
  useEffect(() => {
    if (!file || busy) return;
    const article = root.parentElement!;
    function selection() {
      const s = getSelection();
      return s && anchorFromSelection(root, s);
    }
    function showSelection(info: NonNullable<ReturnType<typeof selection>>) {
      const r = info.range.getBoundingClientRect();
      const above = r.top - 48,
        below = r.bottom + 6;
      setPick({
        anchor: info.anchor,
        x: r.left + r.width / 2,
        y: above >= 6 ? above : below + 46 <= innerHeight ? below : 42,
      });
    }
    function context(e: MouseEvent) {
      if (draft) return;
      const info = selection();
      if (
        !info ||
        !Array.from(info.range.getClientRects()).some(
          (r) =>
            e.clientX >= r.left &&
            e.clientX <= r.right &&
            e.clientY >= r.top &&
            e.clientY <= r.bottom,
        )
      )
        return;
      e.preventDefault();
      showSelection(info);
    }
    function selectionChanged() {
      const s = getSelection();
      if (!s || s.isCollapsed || !root.contains(s.anchorNode)) clear();
    }
    let previous: Range | undefined;
    function up(e: PointerEvent) {
      const before = previous;
      previous = undefined;
      if (
        draft ||
        e.button !== 0 ||
        (e.target as Element).closest("a,button,.diagram")
      )
        return;
      // Chromium collapses a clicked selection after pointerup. Don't reopen
      // the toolbar for the unchanged range while that click is pending.
      const current = getSelection();
      if (before && current?.rangeCount === 1) {
        const after = current.getRangeAt(0);
        if (
          before.startContainer === after.startContainer &&
          before.startOffset === after.startOffset &&
          before.endContainer === after.endContainer &&
          before.endOffset === after.endOffset
        )
          return;
      }
      const info = selection();
      if (!info) {
        setPick(undefined);
        const candidates = hitTest(marks, e.clientX, e.clientY);
        const signature = JSON.stringify(candidates.map((c) => c.item.id));
        const cursor =
          cycle.current.signature === signature &&
          candidates[cycle.current.index]?.item.id === active
            ? (cycle.current.index + 1) % candidates.length
            : 0;
        cycle.current = { signature, index: cursor };
        const hit = candidates[cursor];
        if (hit) {
          setFold(false);
          setExcerpts(hit.item.kind === "highlight");
          if (hit.item.kind === "highlight" && shade !== hit.item.color)
            setShade("all");
          if (filter === "done") setFilter("unresolved");
          avoid(hit.range);
          activate(hit.item.id);
          if (candidates.length > 1)
            notify(
              tr("重叠标注 ") +
                (cursor + 1) +
                " / " +
                candidates.length +
                tr(" · 再次点击切换"),
            );
          panel(true);
        } else if (!folded) activate("");
        return;
      }
      if (preferences().tools) showSelection(info);
    }
    function key(e: KeyboardEvent) {
      if (
        draft ||
        composing(e) ||
        typing(e) ||
        e.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key === "Escape" && document.querySelector(".review-tools")) {
        e.preventDefault();
        setPick(undefined);
        return;
      }
      if (!e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (!(k === "h" || (k === "m" && e.altKey))) return;
      const info = selection();
      if (!info) return;
      e.preventDefault();
      if (k === "h") highlight(info.anchor, color);
      else start(info.anchor);
    }
    function clear() {
      setPick(undefined);
    }
    function outside(e: PointerEvent) {
      if ((e.target as Element).closest(".review-tools")) return;
      if (e.target === article && !draft && !folded && e.button === 0)
        activate("");
      const selected = getSelection();
      previous =
        e.button === 0 &&
        selected?.rangeCount === 1 &&
        !selected.isCollapsed &&
        root.contains(selected.anchorNode)
          ? selected.getRangeAt(0).cloneRange()
          : undefined;
      clear();
    }
    document.addEventListener("pointerdown", outside);
    root.addEventListener("contextmenu", context);
    document.addEventListener("selectionchange", selectionChanged);
    root.addEventListener("pointerup", up);
    document.addEventListener("keydown", key);
    article.addEventListener("scroll", clear);
    return () => {
      document.removeEventListener("pointerdown", outside);
      root.removeEventListener("contextmenu", context);
      document.removeEventListener("selectionchange", selectionChanged);
      root.removeEventListener("pointerup", up);
      document.removeEventListener("keydown", key);
      article.removeEventListener("scroll", clear);
    };
  }, [
    file,
    busy,
    draft,
    marks,
    color,
    filter,
    active,
    shade,
    excerpts,
    folded,
  ]);
  const toggle = () => {
    if (suspended) {
      resume();
      if (requested) return;
    }
    if (draft) return;
    if (show) {
      lastOpen.current = pins.some((m) => m.item.id === active) ? active : "";
      activate("");
      switchView(false);
    } else {
      setFloatTop(false);
      const previous = visible.find((m) => m.item.id === lastOpen.current);
      if (previous) reveal(previous);
      else setFilter("unresolved");
    }
    if (!focused) localStorage.setItem("foliette.panel", show ? "0" : "1");
    panel(!show);
  };
  const mount = document.getElementById("frame-review");
  return (
    <>
      {mount &&
        createPortal(
          <button
            className="review-switch"
            title={zh.comments}
            aria-expanded={show}
            disabled={!!draft && !suspended}
            onClick={toggle}
          >
            <MessageSquareText />
            {
              marks.filter((m) => m.item.kind === "comment" && !m.item.resolved)
                .length
            }
          </button>,
          mount,
        )}
      {pick && (
        <div
          className="review-tools"
          ref={toolbar}
          style={{ top: pick.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button title={zh.comment} onClick={() => start(pick.anchor)}>
            <MessageSquareText />
            {zh.comment}
          </button>
          <div className="swatches" role="group" aria-label={zh.highlight}>
            {colors.map((c) => {
              const tip =
                zh.highlight +
                " · " +
                zh[c] +
                (color === c ? " (Ctrl + H)" : "");
              return (
                <button
                  key={c}
                  aria-pressed={color === c}
                  aria-label={tip}
                  className={"dot " + c}
                  title={tip}
                  onClick={() => highlight(pick.anchor, c)}
                />
              );
            })}
          </div>
          <button
            title={zh.copy}
            onClick={() => {
              void copyText(pick.anchor.exact);
            }}
          >
            <Copy />
          </button>
        </div>
      )}
      {notice && <output role="status">{notice}</output>}
      {undo && !draft && !notice && (
        <output className="status-undo" role="status">
          {undo.deleted ? zh.deletedNotice : zh.resolvedNotice}
          <button disabled={busy} onClick={() => void restore()}>
            {zh.undo}
          </button>
        </output>
      )}
      {discardedDraft && !draft && !notice && !undo && (
        <output className="status-undo" role="status">
          {tr("已放弃草稿")}
          <button
            disabled={busy}
            onClick={() => {
              switchView(false);
              setDraft(discardedDraft);
              setDiscardedDraft(undefined);
              panel(true);
            }}
          >
            {tr("恢复")}
          </button>
        </output>
      )}
      {show && (
        <div
          className={
            "review-panel" +
            (!focused ? " margin-view" : "") +
            (docked ? " docked" : "") +
            (folded ? " folded" : "")
          }
          data-top={floatTop}
        >
          {docked && !draft && currentMark && (
            <div className="dock-row">
              <button
                ref={foldControl}
                aria-expanded={!folded}
                aria-controls="review-list"
                aria-label={folded ? tr("恢复批注") : tr("收合批注")}
                onClick={toggleFold}
              >
                {folded ? <ChevronUp /> : <ChevronDown />}
                {folded ? tr("展开") : tr("收起")}
              </button>
              {folded && (!excerpts || position >= 0) && (
                <button
                  className="back-source"
                  disabled={!currentMark.range}
                  onClick={() => locate(currentMark.item.id, currentMark.range)}
                >
                  <b>
                    {current + 1} / {visible.length}
                  </b>
                  <span>{currentMark.item.anchor.exact}</span>
                  {currentMark.range ? tr("回原文") : zh.lost}
                </button>
              )}
            </div>
          )}
          <div className="review-title">
            <div
              className="review-modes"
              role="group"
              aria-label={tr("侧栏内容")}
            >
              <button
                disabled={!!draft || busy}
                aria-pressed={!excerpts}
                onClick={() => switchView(false)}
              >
                {tr("批注")}
              </button>
              <button
                disabled={!!draft || busy}
                aria-pressed={excerpts}
                onClick={() => switchView(true)}
              >
                {tr("高亮")}
              </button>
            </div>
            {docked && !excerpts && !draft && more && (
              <span className="scroll-cue">
                {locale.startsWith("zh") ? "下滚查看更多" : "Scroll for more"}
              </span>
            )}
            <div className="review-controls">
              {!draft && !!comments.length && (
                <div className="comment-nav">
                  <button
                    title={tr("上一条批注 (Alt + ↑)")}
                    disabled={busy}
                    aria-disabled={navIndex === 0}
                    onClick={() => step(-1)}
                  >
                    <ChevronUp />
                    {docked && tr("上一条")}
                  </button>
                  <span aria-live="polite" aria-atomic="true">
                    {navIndex < 0
                      ? comments.length + tr(" 条")
                      : navIndex + 1 + " / " + comments.length}
                  </span>
                  <button
                    title={tr("下一条批注 (Alt + ↓)")}
                    disabled={busy}
                    aria-disabled={navIndex === comments.length - 1}
                    onClick={() => step(1)}
                  >
                    {docked && tr("下一条")}
                    <ChevronDown />
                  </button>
                </div>
              )}
              <button disabled={!!draft} title={zh.close} onClick={toggle}>
                <X />
              </button>
            </div>
          </div>
          {excerpts ? (
            <div
              className="excerpt-filter"
              role="group"
              aria-label={tr("按颜色筛选")}
            >
              <button
                aria-pressed={shade === "all"}
                onClick={() => {
                  setShade("all");
                  excerptScroll.current = 0;
                  list.current?.scrollTo(0, 0);
                }}
              >
                {tr("全部")}
              </button>
              {colors.map((c) => (
                <button
                  key={c}
                  title={tr("筛选高亮") + " · " + zh[c]}
                  aria-label={tr("筛选高亮") + " · " + zh[c]}
                  aria-pressed={shade === c}
                  className={"dot " + c}
                  onClick={() => {
                    setShade(shade === c ? "all" : c);
                    excerptScroll.current = 0;
                    list.current?.scrollTo(0, 0);
                  }}
                />
              ))}
              <span>
                {visible.length}
                {tr("条")}
              </span>
            </div>
          ) : (
            <div className="review-filter" role="group" aria-label={zh.filter}>
              {(["unresolved", "done", "all"] as const).map((key) => (
                <button
                  key={key}
                  disabled={!!draft || busy}
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    activate("");
                    list.current?.scrollTo(0, 0);
                  }}
                >
                  {zh[key]}
                </button>
              ))}
            </div>
          )}
          {error && <p role="alert">{zh[error]}</p>}
          <div
            id="review-list"
            ref={list}
            className={excerpts ? "review-list excerpts" : "review-list"}
          >
            {draft && (
              <div className="composer">
                <blockquote>{draft.anchor.exact}</blockquote>
                {conflict && (
                  <div className="review-conflict" role="status">
                    {external?.kind === "comment"
                      ? tr("这条批注已在外部修改")
                      : tr("原批注已被删除或替换")}
                    {deciding && external?.kind === "comment" && (
                      <div>{external.body}</div>
                    )}
                  </div>
                )}
                <textarea
                  ref={input}
                  onBlur={(e) => {
                    if (
                      !busy &&
                      !draft.text.trim() &&
                      !conflict &&
                      !e.currentTarget.parentElement?.contains(e.relatedTarget)
                    )
                      setDraft(undefined);
                  }}
                  aria-label={zh.comment}
                  placeholder={zh.hintComment}
                  disabled={busy}
                  value={draft.text}
                  onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (composing(e.nativeEvent)) return;
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      abandonDraft();
                    }
                    if (e.ctrlKey && e.key === "Enter") {
                      e.preventDefault();
                      submit();
                    }
                  }}
                />
                {deciding ? (
                  <div className="actions conflict-actions">
                    <button
                      disabled={busy}
                      onClick={() =>
                        setDraft({ ...draft, deciding: undefined })
                      }
                    >
                      {tr("稍后")}
                    </button>
                    <button disabled={busy} onClick={() => setDraft(undefined)}>
                      {tr("使用外部版本")}
                    </button>
                    <button
                      className="submit"
                      disabled={
                        busy || !draft.text.trim() || error === "invalid"
                      }
                      onClick={() => submit(true)}
                    >
                      {external?.kind === "comment"
                        ? tr("保存我的修改")
                        : tr("另存为新批注")}
                    </button>
                  </div>
                ) : (
                  <div className="actions">
                    <button disabled={busy} onClick={abandonDraft}>
                      {zh.cancel}
                    </button>
                    <button
                      className="submit"
                      disabled={
                        busy || !draft.text.trim() || error === "invalid"
                      }
                      onClick={() => submit()}
                    >
                      {zh.submit}
                    </button>
                  </div>
                )}
              </div>
            )}
            {!visible.length && file && !draft && !error && (
              <p className="empty-reviews">
                {excerpts
                  ? shade === "all"
                    ? tr("选中文字并选择颜色，即可收藏摘录。")
                    : tr("没有这个颜色的高亮。")
                  : filter === "done"
                    ? zh.noDone
                    : resolvedCount
                      ? zh.allDone
                      : zh.none}
              </p>
            )}
            {visible.map(({ item: m, range }, i) => (
              <div
                data-card={m.id}
                data-current={i === current || undefined}
                data-group={(margin && groups.has(i)) || undefined}
                data-color={m.color}
                data-lost={!range || undefined}
                onClick={(e) => {
                  if (
                    !draft &&
                    range &&
                    getSelection()?.isCollapsed &&
                    !(e.target as Element).closest("button,.actions")
                  )
                    locate(m.id, range);
                }}
                key={m.id}
                className={!draft && active === m.id ? "selected" : ""}
              >
                {margin && groups.get(i)?.first && !docked && !draft && (
                  <div className="source-group">
                    <MessageSquareText />
                    <b>{groups.get(i)!.name}</b>
                    <span>
                      {tr("同段")} {groups.get(i)!.count}
                      {tr("条")}
                    </span>
                  </div>
                )}
                {(!excerpts || !range) && (
                  <small title={new Date(m.createdAt).toLocaleString(locale)}>
                    {margin && <b className="review-number">{i + 1}</b>}
                    {m.author && <strong>{m.author}</strong>}{" "}
                    {m.kind === "highlight"
                      ? zh[m.color!]
                      : m.resolved
                        ? zh.done
                        : ""}{" "}
                    {margin && groups.has(i) && range && (
                      <span className="short-source">{m.anchor.exact}</span>
                    )}
                    <time>
                      {new Date(m.createdAt).toLocaleString(locale, {
                        month: margin && range ? undefined : "short",
                        day: margin && range ? undefined : "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                    </time>{" "}
                    {!range && zh.lost}
                  </small>
                )}
                {margin && range && (
                  <div className="source-quote">{m.anchor.exact}</div>
                )}
                {(excerpts || !range) && (
                  <button
                    className="quote"
                    disabled={!range}
                    onClick={() => locate(m.id, range)}
                  >
                    {m.anchor.exact}
                  </button>
                )}
                {m.kind === "comment" && m.body && (
                  <div
                    className="comment-body"
                    role={range ? "button" : undefined}
                    tabIndex={range && !draft ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (
                        range &&
                        !draft &&
                        (e.key === "Enter" || e.key === " ")
                      ) {
                        e.preventDefault();
                        locate(m.id, range);
                      }
                    }}
                  >
                    {m.body}
                  </div>
                )}
                {!draft && !busy && (
                  <div className="actions">
                    {m.kind === "comment" ? (
                      <>
                        <button
                          title={m.resolved ? zh.reopen : zh.resolve}
                          aria-label={m.resolved ? zh.reopen : zh.resolve}
                          onClick={() => changeStatus(m.id, !m.resolved)}
                        >
                          {m.resolved ? <Undo2 /> : <Check />}
                        </button>
                        <MoreActions
                          onEdit={() => {
                            avoid(range);
                            setDraft({
                              anchor: m.anchor,
                              text: m.body!,
                              id: m.id,
                              original: m,
                            });
                          }}
                          onCopy={() => void copyText(m.body!)}
                          onLocate={
                            range ? () => locate(m.id, range) : undefined
                          }
                          onDelete={() => {
                            void remove(m);
                          }}
                        />
                      </>
                    ) : (
                      colors.map((c) => (
                        <button
                          key={c}
                          aria-pressed={m.color === c}
                          className={"dot " + c}
                          title={zh[c]}
                          onClick={() => {
                            remember(c);
                            void save(
                              file!.items.map((t) =>
                                t === m
                                  ? {
                                      ...m,
                                      color: c,
                                      updatedAt: new Date().toISOString(),
                                    }
                                  : t,
                              ),
                            );
                          }}
                        />
                      ))
                    )}
                    {m.kind === "highlight" && (
                      <button
                        onClick={() => {
                          void remove(m);
                        }}
                      >
                        {zh.remove}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function MoreActions({
  onEdit,
  onCopy,
  onLocate,
  onDelete,
}: {
  onEdit: () => void;
  onCopy: () => void;
  onLocate?: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current!.popover = "auto";
    const close = () => ref.current?.hidePopover();
    const list = trigger.current?.closest(".review-list");
    list?.addEventListener("scroll", close);
    window.addEventListener("resize", close);
    return () => {
      list?.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, []);
  function toggle() {
    const menu = ref.current!,
      b = trigger.current!.getBoundingClientRect();
    if (menu.matches(":popover-open")) {
      menu.hidePopover();
      return;
    }
    menu.showPopover();
    menu.style.left = Math.max(8, b.right - menu.offsetWidth) + "px";
    menu.style.top =
      (b.bottom + menu.offsetHeight + 12 < innerHeight
        ? b.bottom + 4
        : b.top - menu.offsetHeight - 4) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
  }
  return (
    <>
      <button ref={trigger} title={zh.more} onClick={toggle}>
        <Ellipsis />
      </button>
      <div
        ref={ref}
        className="comment-menu"

        onClick={() => ref.current?.hidePopover()}
      >
        <button onClick={onEdit}>
          <Pencil />
          {zh.edit}
        </button>
        <button onClick={onCopy}>
          <Copy />
          {zh.copyComment}
        </button>
        <button disabled={!onLocate} onClick={onLocate}>
          <LocateFixed />
          {zh.locate}
        </button>
        <button onClick={onDelete}>
          <Trash2 />
          {zh.remove}
        </button>
      </div>
    </>
  );
}
