import mark from "../src-tauri/icons/foliette.svg";
import { captureReadingPoint, sourceLineAtViewport } from "./reading-point";
import { tr } from "./locale";
import { composing, typing } from "./keyboard";
import {
  Preferences,
  usePreferences,
  preferences,
  change,
} from "./Preferences";
import { Outline, LinkPreview, partsOf, target } from "./Navigation";
import { showMedia } from "./render/viewer";
import { loadImage } from "./desktop";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Workspace, Tabs, Home, type Tab, type Place } from "./Tabs";
import { Find, jumpLine, type Scope } from "./Find";
import { Files } from "./Files";
import { invoke } from "@tauri-apps/api/core";
import { Review } from "./review/Review";
import {
  useLayoutEffect,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  PanelLeft,
  ListTree,
  FolderPlus,
  FileText,
  FolderOpen,
  Minus,
  Square,
  X,
  ChevronRight,
} from "lucide-react";
import {
  desktop,
  onChange,
  watchDoc,
  refreshDoc,
  onDrop,
  openDoc,
  external,
} from "./desktop";
import { observeTables } from "./render/tables";
import { rememberScrollers, restoreScrollers } from "./render/horizontal";
import { renderDocument, enrich } from "./render/document";
import { zh } from "./zh";
import "katex/dist/katex.min.css";
import "./styles/theme.css";
import "./styles/window.css";
import "./styles/reading.css";
import "./styles/frame31.css";
import "./styles/controls.css";
import "./styles/document-strip.css";
import "./styles/rails.css";

function readingPosition(
  area: HTMLElement,
  old: HTMLElement,
  next: HTMLElement,
) {
  const scroll = area.scrollTop;
  const top = area.getBoundingClientRect().top;
  const blocks = (root: HTMLElement) =>
    Array.from(
      root.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,pre,figure,tr,summary"),
    );
  const targets = new Map<string, Element | null>();
  const key = (n: Element) => n.tagName + n.textContent;
  for (const n of blocks(next))
    targets.set(key(n), targets.has(key(n)) ? null : n);
  if (scroll > 0)
    for (const n of blocks(old)) {
      const rect = n.getBoundingClientRect();
      if (rect.top >= top + area.clientHeight) break;
      if (rect.bottom <= top || !rect.height) continue;
      const match = targets.get(key(n));
      if (match)
        return () => {
          if (match.getClientRects().length)
            area.scrollTop += match.getBoundingClientRect().top - rect.top;
        };
    }
  return () => {
    area.scrollTop = scroll;
  };
}

function App() {
  const [, redraw] = useState(0);
  const [ws] = useState(() => new Workspace(() => redraw((n) => n + 1)));
  const [finder, find] = useState<Scope>();
  const article = useRef<HTMLElement>(null);
  const pref = usePreferences(article);
  const [settings, configure] = useState(false);
  const [focused, focus] = useState(false);
  const [peek, showTop] = useState(false);
  const focusRef = useRef(false);
  focusRef.current = focused;
  const focusPosition = useRef<(() => void) | null>(null);
  const toggleFocus = useCallback(() => {
    if (!current.current) return;
    focusPosition.current = captureReadingPoint(article.current!);
    setOverlay(undefined);
    showTop(false);
    focus((v) => !v);
  }, []);
  useLayoutEffect(() => {
    const restore = focusPosition.current;
    focusPosition.current = null;
    if (!restore) return;
    restore();
    // The review panel can change the reading width in its own layout effect.
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  async function fullscreen(exitOnly = false) {
    if (!desktop) return;
    try {
      const on = await desktop.isFullscreen();
      if (exitOnly && !on) return;
      const area = article.current!;
      // WebView2 can resize once for the frame and again for the final client area.
      const restore = captureReadingPoint(area);
      const observer = new ResizeObserver(restore);
      const stop = () => {
        observer.disconnect();
        clearTimeout(timer);
        for (const key of inputs) window.removeEventListener(key, stop, true);
      };
      const inputs = ["pointerdown", "wheel", "keydown"];
      const timer = window.setTimeout(stop, 1000);
      for (const key of inputs) window.addEventListener(key, stop, true);
      observer.observe(area);
      await desktop.setFullscreen(!on);
    } catch {
      setError(tr("无法切换全屏"));
    }
  }
  const [path, setPath] = useState("");
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [active, setActive] = useState(0);
  const [folder, setFolder] = useState("");
  const [files, setFiles] = useState(true);
  const [outline, setOutline] = useState(true);
  const [width, resizeFiles] = useState(230);
  const [narrow, setNarrow] = useState(innerWidth < 1150);
  const [drawer, setDrawer] = useState(innerWidth < 890);
  const [overlay, setOverlay] = useState<"files" | "outline">();
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const dismissRail = useCallback(() => setOverlay(undefined), []);
  const showFiles = !!folder && (narrow ? overlay === "files" : files);
  const showOutline = !!path && (narrow ? overlay === "outline" : outline);
  ws.layout = { folder, files, outline, width };
  const [folderRevision, rescanFolder] = useState(0);
  const showFolder = useCallback((dir: string) => {
    setFolder(dir);
    ws.rememberFolder(dir);
    rescanFolder((n) => n + 1);
    setFiles(true);
    setOverlay(innerWidth < 1150 ? "files" : undefined);
  }, []);
  const chooseFolder = useCallback(async () => {
    try {
      const dir = await invoke<string | null>("pick_folder");
      if (dir) showFolder(dir);
    } catch (reason) {
      setError(reason === "missing" ? zh.errors.missing : zh.errors.picker);
    }
  }, []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const win = desktop;
    if (!win) return;
    let alive = true;
    const sync = () => {
      void win
        .isMaximized()
        .then((v) => {
          if (alive) setMaximized(v);
        })
        .catch(() => {});
    };
    sync();
    const stop = win.onResized(sync);
    return () => {
      alive = false;
      void stop.then((fn) => fn());
    };
  }, []);
  const guard = useRef<false | "draft" | "saving">(false);
  const [review, setReview] = useState<{
    root: HTMLElement;
    path: string;
    id: number;
  }>();
  const [revision, revise] = useState(0);
  const source = useRef("");
  const reading = useRef(false);
  const treeRequest = useRef<{ path: string; keep: boolean }>();
  const scrollTimer = useRef(0);
  const parts = path.split(/[\\/]/);
  const name = parts.pop();
  const fail = (reason: unknown) =>
    setError(zh.errors[String(reason)] || zh.errors.render);
  const current = useRef("");
  const trail = useRef<{ back: Place[]; forward: Place[] }>({
    back: [],
    forward: [],
  });
  const snapshot = useCallback(() => {
    const area = article.current!;
    const pos: Place = { path: current.current, top: area.scrollTop };
    const top = area.getBoundingClientRect().top;
    for (const n of area.querySelectorAll<HTMLElement>(
      ".prose :is(h1,h2,h3,h4,h5,h6)[id]",
    )) {
      const r = n.getBoundingClientRect();
      if (r.top > top + 3) break;
      if (r.height) {
        pos.id = n.id;
        pos.delta = r.top - top;
      }
    }
    return pos;
  }, []);
  // A deliberate comment jump owns the outline only at its settled scroll offset.
  const locatedSection = useRef<{ top: number; index: number }>();
  const skipRestore = useRef(false);
  const reflectSource = useCallback(
    (range: Range | null) => {
      const viewport = article.current;
      locatedSection.current = undefined;
      if (!viewport || !range || !viewport.contains(range.startContainer))
        return;
      const box = viewport.getBoundingClientRect();
      const mark = range.getBoundingClientRect();
      if (!mark.height || mark.bottom <= box.top || mark.top >= box.bottom)
        return;
      let index = 0;
      for (const [i, heading] of headings.entries()) {
        if (heading.contains(range.startContainer)) {
          index = i;
          break;
        }
        if (
          !(
            heading.compareDocumentPosition(range.startContainer) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
        )
          break;
        index = i;
      }
      locatedSection.current = { top: viewport.scrollTop, index };
      setActive(index);
    },
    [headings],
  );
  useLayoutEffect(() => {
    if (review) return observeTables(review.root);
  }, [review?.root]);

  useLayoutEffect(() => {
    const viewport = article.current;
    if (!viewport || !review) return;
    let restore = captureReadingPoint(viewport);
    let oldWidth = viewport.clientWidth;
    let frame = 0;
    function track() {
      // A queued scroll event can arrive before the new rail width settles.
      // Keep the previous reading point until the resize observer has restored it.
      if (viewport!.clientWidth !== oldWidth) return;
      const edge = viewport!.getBoundingClientRect().top + 52;
      let currentIndex = 0;
      for (const [i, el] of headings.entries()) {
        const rect = el.getBoundingClientRect();
        if (!rect.height) continue;
        if (rect.top > edge) break;
        currentIndex = i;
      }
      const located = locatedSection.current;
      if (located && Math.abs(located.top - viewport!.scrollTop) > 0.5)
        locatedSection.current = undefined;
      setActive(locatedSection.current?.index ?? currentIndex);
      restore = captureReadingPoint(viewport!);
    }
    const resize = new ResizeObserver(() => {
      // Skip the transient frame where the old review rail consumes the new viewport.
      const main = viewport.parentElement!;
      if (innerWidth < 890 && main.getBoundingClientRect().left > 0) return;
      const rail = main.querySelector(".margin-view");
      if (rail && rail.classList.contains("docked") !== main.clientWidth < 890)
        return;
      if (viewport.clientWidth !== oldWidth) {
        oldWidth = viewport.clientWidth;
        if (skipRestore.current) skipRestore.current = false;
        else restore();
      }
      track();
    });
    const scroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(track);
    };
    viewport.addEventListener("scroll", scroll);
    resize.observe(viewport);
    resize.observe(review.root);
    track();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      viewport.removeEventListener("scroll", scroll);
    };
  }, [headings, review?.root]);
  const record = useCallback((place: Place, direction?: "back" | "forward") => {
    if (!place.path) return;
    const history = trail.current;
    if (direction) history[direction].pop();
    else history.forward = [];
    const stack = direction === "back" ? history.forward : history.back;
    stack.push(place);
    if (stack.length > 200) stack.shift();
    redraw((n) => n + 1);
  }, []);
  const restore = useCallback((place: Place) => {
    const area = article.current!;
    const h = place.id && target(area, place.id);
    area.scrollTop = h
      ? area.scrollTop +
        h.getBoundingClientRect().top -
        area.getBoundingClientRect().top -
        (place.delta ?? 0)
      : place.top;
  }, []);
  const go = useCallback((el: HTMLElement, remember = true) => {
    if (remember) record(snapshot());
    for (let n: HTMLElement | null = el; n; n = n.parentElement)
      if (n instanceof HTMLDetailsElement) n.open = true;
    if (overlayRef.current) {
      const before = article.current?.clientWidth;
      flushSync(dismissRail);
      if (article.current && article.current.clientWidth !== before)
        skipRestore.current = true;
    }
    el.scrollIntoView({
      behavior:
        remember && !matchMedia("(prefers-reduced-motion:reduce)").matches
          ? "smooth"
          : "instant",
    });
    setOverlay(undefined);
  }, []);
  const open = useCallback(
    async (
      mode = "pick",
      link = "",
      anchor = "",
      direction?: "back" | "forward",
      line = 0,
      incoming?: Tab & { slot?: number },
    ) => {
      if (reading.current) return;
      if (guard.current === "saving") {
        setError(zh.pending);
        return;
      }
      document.querySelector<HTMLDialogElement>("dialog.chart-view")?.close();
      reading.current = true;
      setBusy(true);
      setError("");
      try {
        const result = await openDoc(mode === "result" ? "tree" : mode, link);
        if (!result) return;
        const [next, raw] = result;
        if (!next) {
          showFolder(raw);
          return;
        }
        setOverlay(undefined);
        find(undefined);
        const body = document.createElement("div");
        body.className = "prose";
        const items = renderDocument(body, raw);
        const destination = direction
          ? trail.current[direction].at(-1)
          : undefined;
        const previous = snapshot();
        if (ws.active?.path) rememberScrollers(ws.active, article.current!);
        ws.position(previous);
        record(previous, direction);
        const tab = ws.select(
          next,
          mode === "tree",
          mode === "history" || mode === "resume",
        );
        if (mode !== "tree" && mode !== "history" && mode !== "resume")
          ws.keep(tab);

        if (incoming) {
          if (incoming.draft) {
            tab.draft = incoming.draft;
            tab.panel = true;
          }
          if (incoming.place) tab.place = incoming.place;
          if (incoming.slot !== undefined) {
            tab.pinned = incoming.pinned;
            ws.restoreSlot(tab, incoming.slot);
          } else if (incoming.pinned && !tab.pinned) ws.pin(tab);
        }
        guard.current = false;
        current.current = next;
        source.current = raw;
        setReview(undefined);
        article.current!.replaceChildren(body);
        article.current!.scrollTop = 0;
        setPath(next);
        setHeadings(items);
        setActive(0);
        await enrich(body);
        setReview({ root: body, path: next, id: performance.now() });
        if (body.isConnected) {
          restoreScrollers(tab, body);
          if (line) jumpLine(body, line);
          else if (destination) restore(destination);
          else if (anchor) {
            const el = target(body, anchor);
            if (el) go(el, false);
            else fail("missing");
          } else if (tab.place) restore(tab.place);
        }
        return true;
      } catch (e) {
        fail(e);
      } finally {
        reading.current = false;
        setBusy(false);
      }
    },
    [],
  );
  const travel = useCallback(
    (direction: "back" | "forward") => {
      const to = trail.current[direction].at(-1);
      if (!to || reading.current || document.querySelector("dialog[open]"))
        return;
      if (to.path !== current.current) {
        void open("history", to.path, "", direction);
        return;
      }
      record(snapshot(), direction);
      restore(to);
    },
    [open],
  );
  function home() {
    if (reading.current || guard.current === "saving") return;
    if (current.current) {
      const p = snapshot();
      if (ws.active?.path) rememberScrollers(ws.active, article.current!);
      ws.position(p);
      record(p);
    }
    focus(false);
    ws.blank();
    guard.current = false;
    current.current = "";
    setPath("");
    setReview(undefined);
    setHeadings([]);
    find(undefined);
    setError("");
    article.current?.replaceChildren();
    void invoke("reset_doc");
  }
  async function select(tab: Tab) {
    if (tab.path === ws.selected) return true;
    if (!tab.path) {
      home();
      return true;
    }
    return open("resume", tab.path);
  }
  async function closeTab(tab: Tab, moved = false) {
    if (reading.current || guard.current === "saving" || !ws.tabs.includes(tab))
      return;
    if (
      !moved &&
      tab.draft?.text.trim() &&
      !confirm(tr("批注尚未提交，放弃草稿并关闭标签页？"))
    )
      return;
    const returnFocus = !!document.activeElement?.closest(".tabs,.tab-menu");
    if (tab === ws.active) {
      const i = ws.tabs.indexOf(tab),
        next = ws.tabs[i + 1] ?? ws.tabs[i - 1];
      if (!tab.path && !next) return;
      if (next) {
        if (!(await select(next))) return;
      } else home();
    }
    ws.remove(tab, !moved);
    if (returnFocus && !moved)
      requestAnimationFrame(() => {
        if (
          document.activeElement === document.body ||
          document.activeElement?.closest(".tabs")
        )
          document
            .querySelector<HTMLElement>(".doc-tab[aria-selected=true]")
            ?.focus({ preventScroll: true });
      });
  }
  async function reopen() {
    const tab = ws.closed[0];
    if (!tab || reading.current || guard.current === "saving") return;
    // A manually reopened document owns its newer position, order and pin state.
    const existing = ws.tabs.find((t) => t.path === tab.path);
    const opened = existing
      ? await select(existing)
      : await open("resume", tab.path, "", undefined, 0, tab);
    if (opened && ws.closed[0] === tab) {
      ws.closed.shift();
      ws.keep();
    }
  }
  async function loadFolder(link: string) {
    try {
      const dir = await invoke<string>("resume_folder", { link });
      showFolder(dir);
    } catch {
      fail("missing");
    }
  }
  async function resumeSession() {
    if (ws.hasDraft || guard.current === "saving") {
      setError(zh.pending);
      return;
    }
    const session = ws.pendingRestore;
    if (!session) return;
    ws.pendingRestore = undefined;
    if (session.folder) await loadFolder(session.folder);
    setFiles(session.files);
    setOutline(session.outline);
    resizeFiles(session.width);
    if (ws.tabs.some((t) => t.path)) {
      ws.tabs = [
        ...ws.tabs.filter((t) => t.path),
        ...session.tabs.filter(
          (t) => !ws.tabs.some((old) => old.path === t.path),
        ),
      ];
    } else ws.tabs = session.tabs.length ? session.tabs : [{ path: "" }];
    ws.selected = session.current;
    if (!ws.active) ws.blank();
    if (session.current && !(await open("resume", session.current))) ws.blank();
    ws.refresh();
  }
  const transfers = useRef(
    new Map<string, { tab: Tab; to?: string; original?: Tab["draft"] }>(),
  );
  async function detach(tab: Tab, drag: boolean) {
    if (!tab.path || reading.current || guard.current === "saving") return;
    if (tab === ws.active) ws.position(snapshot());
    const token = crypto.randomUUID();
    const to = drag ? await invoke<string>("window_under_cursor") : "";
    transfers.current.set(token, { tab });
    if (to && to !== ws.id)
      ws.channel.postMessage({ type: "ask", token, to, from: ws.id });
    const launch = () =>
      invoke("new_window", { token }).catch(() =>
        setError(tr("无法打开新窗口")),
      );
    if (!to || to === ws.id) void launch();
    else
      setTimeout(() => {
        const t = transfers.current.get(token);
        if (t && !t.to) void launch();
      }, 400);
    setTimeout(() => {
      if (transfers.current.delete(token))
        setError(tr("移动未完成，已保留原标签页。"));
    }, 10000);
  }
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      const { type, to, token, from, link, incoming } = e.data;
      if (to && to !== ws.id) return;
      const send = (type: string, extra = {}) =>
        ws.channel.postMessage({
          type,
          token,
          to: from,
          from: ws.id,
          ...extra,
        });
      if (type === "ask") {
        send("ready");
        return;
      }
      if (type === "receive") {
        if (ws.tabs.some((t) => t.path === link && t.draft?.text.trim())) {
          send("blocked");
          return;
        }
        if (await open("resume", link, "", undefined, 0, incoming)) {
          ws.keep();
          send("received");
        } else send("blocked");
        return;
      }
      const t = transfers.current.get(token);
      if (!t) return;
      if (type === "ready" && !t.to) {
        t.to = from;
        if (!ws.tabs.includes(t.tab) || guard.current === "saving") {
          transfers.current.delete(token);
          return;
        }
        t.original = t.tab.draft;
        send("receive", { link: t.tab.path, incoming: t.tab });
      } else if (type === "blocked" && t.to === from) {
        transfers.current.delete(token);
        setError(tr("目标窗口无法接收，已保留原标签页。"));
      } else if (type === "received" && t.to === from) {
        transfers.current.delete(token);
        if (t.original === t.tab.draft) void closeTab(t.tab, true);
        else setError(tr("移动期间草稿发生变化，已保留原标签页。"));
      }
    };
    ws.channel.addEventListener("message", onMessage);
    return () => ws.channel.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => ws.save(), 450);
    return () => clearTimeout(timer);
  });
  useEffect(() => {
    if (!desktop) return;
    const resize = () => {
      setNarrow(innerWidth < 1150);
      setDrawer(innerWidth < 890);
      if (innerWidth >= 1150) dismissRail();
    };
    window.addEventListener("resize", resize);
    const unclose = desktop.onCloseRequested((e) => {
      if (guard.current === "saving") {
        e.preventDefault();
        setError(tr("正在保存批注，请稍后再关闭。"));
      } else if (
        ws.hasDraft &&
        !confirm(tr("批注尚未提交，放弃草稿并关闭窗口？"))
      ) {
        e.preventDefault();
      } else {
        ws.position(snapshot());
        ws.save(true);
      }
    });
    const unsub = onDrop(() => void open("pending"));
    void (async () => {
      const meta = await invoke<[string, boolean, string, string]>(
        "window_id",
      ).catch(() => null);
      const [id, explicit, token, anchor] = Array.isArray(meta)
        ? meta
        : ["", true, ""];
      ws.id = id;
      const previous = ws.previous();
      if (explicit) await open("pending", "", anchor ?? "");
      else if (previous && (previous.tabs.length || previous.folder)) {
        ws.pendingRestore = previous;
        if (previous.clean && ws.auto()) await resumeSession();
        else ws.refresh();
      }
      ws.ready = true;
      if (token) ws.channel.postMessage({ type: "ready", token, from: id });
    })();
    function key(e: KeyboardEvent) {
      if (composing(e) || document.querySelector("dialog[open]")) return;
      if (e.key === "F8" || e.key === "F11") {
        e.preventDefault();
        if (!e.repeat) {
          if (e.key === "F8") toggleFocus();
          else void fullscreen();
        }
        return;
      }
      if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        configure(true);
        return;
      }
      if (e.ctrlKey && e.key === "0") {
        e.preventDefault();
        change({ size: 16 });
        return;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>(".review-switch")?.click();
        return;
      }
      if (e.key === "Escape") {
        if (
          e.defaultPrevented ||
          e.repeat ||
          document.querySelector(
            ".tab-menu,.files [role=menu],.review-tools,.composer,.link-preview,[popover]:popover-open",
          )
        )
          return;
        if (document.querySelector(".finder")) find(undefined);
        else if (overlayRef.current) setOverlay(undefined);
        else if (focusRef.current && document.querySelector(".review-panel"))
          document.querySelector<HTMLButtonElement>(".review-switch")?.click();
        else if (focusRef.current) toggleFocus();
        else void fullscreen(true);
        return;
      }
      if (e.ctrlKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "a" && !e.shiftKey && !typing(e)) {
          const prose = article.current?.querySelector<HTMLElement>(".prose");
          if (prose && !article.current?.hidden) {
            e.preventDefault();
            const range = document.createRange();
            range.selectNodeContents(prose);
            const sel = getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          }
          return;
        }
        if (["t", "w", "n", "tab", "f", "p"].includes(k)) {
          e.preventDefault();
          if (k === "t") {
            if (e.shiftKey) void reopen();
            else home();
          }
          if (k === "w") void closeTab(ws.active);
          if (k === "n") void invoke("new_window");
          if (k === "tab")
            void select(
              ws.tabs[
                (ws.tabs.indexOf(ws.active) +
                  (e.shiftKey ? -1 : 1) +
                  ws.tabs.length) %
                  ws.tabs.length
              ],
            );
          if (k === "f" || k === "p") {
            const scope = k === "p" ? "quick" : e.shiftKey ? "folder" : "text";
            find(scope);
            document
              .querySelector<HTMLInputElement | HTMLTextAreaElement>(
                ".finder :is(input, textarea)",
              )
              ?.select();
          }
          return;
        }
      }
      if (
        e.altKey &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        !typing(e)
      ) {
        e.preventDefault();
        travel(e.key === "ArrowLeft" ? "back" : "forward");
      }
      if (e.ctrlKey && e.key.toLowerCase() === "b" && !typing(e)) {
        e.preventDefault();
        document
          .querySelector<HTMLButtonElement>(
            e.shiftKey ? "header .toggle-outline" : "header .toggle-files",
          )
          ?.click();
      }
      if (e.ctrlKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (e.shiftKey) void chooseFolder();
        else void open();
      }
    }
    function side(e: MouseEvent) {
      if (
        (e.button !== 3 && e.button !== 4) ||
        document.querySelector("dialog[open]")
      )
        return;
      e.preventDefault();
      if (e.type === "mouseup") travel(e.button === 3 ? "back" : "forward");
    }
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      change({
        size: Math.min(
          30,
          Math.max(12, preferences().size - Math.sign(e.deltaY)),
        ),
      });
    }
    function contextMenu(e: MouseEvent) {
      if (e.defaultPrevented) return;
      const el = e.target as Element | null;
      if (el?.closest("input,textarea,[contenteditable=true]")) return;
      e.preventDefault();
    }
    window.addEventListener("contextmenu", contextMenu);
    window.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("mousedown", side);
    window.addEventListener("mouseup", side);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("contextmenu", contextMenu);
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("mousedown", side);
      window.removeEventListener("mouseup", side);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", resize);
      void unclose.then((fn) => fn());
      void unsub.then((fn) => fn());
    };
  }, [open]);
  useEffect(() => {
    if (!review || !desktop || busy) return;
    let disposed = false,
      generation = 0,
      timer = 0,
      sideTimer = 0;
    const missing = tr("正文暂时无法读取，已保留当前内容。");
    const id = review.id;
    async function reload(version: number) {
      const stale = () => disposed || version !== generation || reading.current;
      try {
        const text = await refreshDoc();
        if (stale()) return;
        setError((old) => (old === missing ? "" : old));
        if (text === source.current) return;
        const area = article.current!;
        const old = area.firstElementChild as HTMLElement;
        const body = document.createElement("div");
        body.className = "prose";
        const items = renderDocument(body, text);
        await enrich(body, getComputedStyle(old).fontFamily);
        if (stale() || !old.isConnected) return;
        const restore = readingPosition(area, old, body);
        old.replaceWith(body);
        restore();
        source.current = text;
        setHeadings(items);
        setReview((current) =>
          current?.id === id ? { ...current, root: body } : current,
        );
        const top = area.getBoundingClientRect().top + 52;
        let i = 0;
        while (
          i + 1 < items.length &&
          items[i + 1].getBoundingClientRect().top <= top
        )
          i++;
        setActive(i);
      } catch {
        if (!stale()) setError(missing);
      }
    }
    function schedule(body: boolean) {
      if (disposed) return;
      if (body) {
        clearTimeout(timer);
        const version = ++generation;
        timer = window.setTimeout(() => void reload(version), 200);
      } else {
        clearTimeout(sideTimer);
        sideTimer = window.setTimeout(() => revise((v) => v + 1), 200);
      }
    }
    const listener = onChange(schedule);
    listener
      .then(async () => {
        if (disposed) return;
        await watchDoc();
        schedule(true);
        schedule(false);
      })
      .catch(() => {
        if (!disposed) setError(tr("无法监听文件变化，请重新打开文档。"));
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(sideTimer);
      void listener.then(
        (stop) => stop(),
        () => {},
      );
    };
  }, [review?.id, busy]);
  function follow(e: React.MouseEvent) {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    if (!e.isTrusted) return;
    try {
      const wiki = a.getAttribute("data-wikilink");
      const href = wiki ?? a.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        void external(href).catch(fail);
        return;
      }
      const { file, id } = partsOf(a);
      if (!file) {
        const el = target(article.current!, id);
        if (el) go(el);
        else fail("missing");
        return;
      }
      if (/\.(md|markdown|mdx)$/i.test(file)) {
        void open("link", file, id);
        return;
      }
      const original = article.current!.firstElementChild;
      void invoke<string>("local_link", { link: file, preview: false })
        .then(async (kind) => {
          if (!original?.isConnected) return;
          if (kind === "markdown") void open("link", file, id);
          if (kind === "image") {
            const img = new Image();
            img.src = await loadImage(file);
            await img.decode();
            if (original.isConnected) showMedia(img);
          }
        })
        .catch(fail);
    } catch {
      fail("missing");
    }
  }
  return (
    <div
      className={"app" + (focused ? " focus" : "") + (peek ? " peek" : "")}
      onPointerMove={(e) => {
        if (focused) showTop(e.clientY < 9 || (peek && e.clientY <= 42));
      }}
      onPointerLeave={() => showTop(false)}
      data-files={showFiles}
      data-drawer={drawer && showOutline}
      data-rail={!narrow && (showOutline || showFiles)}
      data-desktop={Boolean(desktop)}
      data-maximized={maximized}
      style={
        {
          "--file-width": width + "px",
          "--tree": showFiles && !narrow ? width + "px" : "0px",
          "--outline":
            showOutline && !drawer ? "clamp(212px,16vw,286px)" : "0px",
        } as React.CSSProperties
      }
    >
      {settings && (
        <Preferences
          {...pref}
          prepare={() => {
            if (
              ws.hasDraft ||
              guard.current ||
              reading.current ||
              transfers.current.size
            )
              return false;
            ws.position(snapshot());
            ws.save(true);
            return true;
          }}
          close={() => configure(false)}
        />
      )}
      <header
        onMouseDown={(e) => {
          if (
            e.button ||
            (e.target as Element).closest("button,.tabs,.tab-menu")
          )
            return;
          if (e.detail === 2) void desktop?.toggleMaximize();
          else void desktop?.startDragging();
        }}
      >
        <div className="frame-start">
          <strong>
            <img width="20" height="20" alt="" src={mark} />
            Foliette
          </strong>
          <button
            title={folder ? tr("文件栏") : tr("打开文件夹")}
            className="toggle-files"
            aria-pressed={showFiles}
            onClick={() =>
              !folder
                ? void chooseFolder()
                : narrow
                  ? setOverlay(showFiles ? undefined : "files")
                  : setFiles(!files)
            }
          >
            <PanelLeft />
          </button>
          <button
            title={zh.outline}
            className="toggle-outline"
            aria-pressed={showOutline}
            onClick={() =>
              narrow
                ? setOverlay(showOutline ? undefined : "outline")
                : setOutline(!outline)
            }
          >
            <ListTree />
          </button>
        </div>
        <button
          title={tr("后退 (Alt + ←)")}
          disabled={busy || !trail.current.back.length}
          onClick={() => travel("back")}
        >
          <ArrowLeft />
        </button>
        <button
          title={tr("前进 (Alt + →)")}
          disabled={busy || !trail.current.forward.length}
          onClick={() => travel("forward")}
        >
          <ArrowRight />
        </button>
        <button title={zh.open} onClick={() => open()}>
          <FolderOpen />
        </button>
        <Tabs
          settings={() => configure(true)}
          focus={toggleFocus}
          fullscreen={() => void fullscreen()}
          editSource={() => {
            const line = sourceLineAtViewport(article.current!);
            void invoke("edit_source", { link: null, line }).catch(() =>
              setError(tr("无法打开文档，请检查外部编辑器设置。")),
            );
          }}
          ws={ws}
          select={select}
          close={closeTab}
          blank={home}
          detach={detach}
          find={find}
          folder={folder}
          chooseFolder={chooseFolder}
        />
        <i />
        <div id="frame-review" />
        <button title={zh.minimize} onClick={() => desktop?.minimize()}>
          <Minus />
        </button>
        <button title={zh.maximize} onClick={() => desktop?.toggleMaximize()}>
          <Square />
        </button>
        <button
          className="close"
          title={zh.close}
          onClick={() => desktop?.close()}
        >
          <X />
        </button>
      </header>
      {folder && (
        <div
          className="file-slot"
          style={{ display: showFiles ? "contents" : "none" }}
        >
          <Files
            key={folder}
            folder={folder}
            folderRevision={folderRevision}
            path={path}
            width={width}
            preview={!!ws.active?.preview}
            resize={resizeFiles}
            keep={(p) => {
              const tab = ws.tabs.find((t) => t.path === p);
              if (tab) ws.keep(tab);
              else if (treeRequest.current?.path === p)
                treeRequest.current.keep = true;
            }}
            choose={chooseFolder}
            feedback={setError}
            open={(link) => {
              if (path === folder.replace(/\\?$/, "\\") + link)
                setOverlay(undefined);
              else if (!reading.current) {
                // A double click can arrive before Tauri finishes opening the file.
                const request = {
                  path: folder.replace(/\\?$/, "\\") + link,
                  keep: false,
                };
                treeRequest.current = request;
                void open("tree", link).then((opened) => {
                  if (opened && request.keep && ws.selected === request.path)
                    ws.keep();
                  if (treeRequest.current === request)
                    treeRequest.current = undefined;
                });
              }
            }}
          />
        </div>
      )}
      {path && (
        <aside hidden={!showOutline}>
          <Outline
            key={path}
            headings={headings}
            visible={showOutline && !focused}
            active={active}
            go={go}
            dismiss={narrow ? dismissRail : undefined}
          />
        </aside>
      )}
      <main
        onPointerDown={(e) => {
          if (e.currentTarget.contains(e.target as Node)) dismissRail();
        }}
      >
        {path && (
          <section hidden title={path}>
            <FolderOpen />
            <span>{parts.at(-1)}</span>
            <ChevronRight />
            <b>{name}</b>
          </section>
        )}
        {!path && (
          <Home
            ws={ws}
            pick={() => void open()}
            choose={chooseFolder}
            open={(r) =>
              r.folder ? void loadFolder(r.path) : void open("recent", r.path)
            }
            restore={resumeSession}
          />
        )}
        {finder && (
          <Find
            key={finder}
            scope={finder}
            root={review?.root}
            folder={folder}
            close={() => find(undefined)}
            open={(file, line) =>
              void open("result", file, "", undefined, line)
            }
          />
        )}
        {review && (
          <Review
            key={review.id}
            focused={focused}
            suspended={narrow && !!overlay}
            resume={dismissRail}
            tab={ws.active}
            onEdited={() => {
              ws.keep();
              ws.refresh();
            }}
            reflectSource={reflectSource}
            beforeLocate={() => record(snapshot())}
            revision={revision}
            root={review.root}
            path={review.path}
            guard={guard}
          />
        )}
        {review && (
          <LinkPreview key={"preview-" + review.id} root={review.root} />
        )}
        <article
          hidden={!path}
          ref={article}
          onClick={follow}
          onAuxClick={(e) => e.preventDefault()}
          onScroll={(e) => {
            clearTimeout(scrollTimer.current);
            scrollTimer.current = window.setTimeout(() => {
              if (!reading.current && current.current) {
                ws.position(snapshot());
                ws.save();
              }
            }, 450);
          }}
        />
        {(error || busy) && (
          <output>
            {error || zh.loading}
            {error && (
              <button title={zh.dismiss} onClick={() => setError("")}>
                <X />
              </button>
            )}
          </output>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
