import mark from "../src-tauri/icons/foliette.svg";
import { tr, locale } from "./locale";
import { composing } from "./keyboard";
import { useMemo, useLayoutEffect, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  FileText,
  Plus,
  Pin,
  X,
  FolderOpen,
  Layers2,
  FolderPlus,
  Search,
  Ellipsis,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import type { Draft } from "./review/Review";
import "./styles/tabs.css";

export type Place = { path: string; top: number; id?: string; delta?: number };
export type Tab = {
  path: string;
  preview?: boolean;
  pinned?: boolean;
  place?: Place;
  draft?: Draft;
  panel?: boolean;
};
export type Layout = {
  folder: string;
  width: number;
  files: boolean;
  outline: boolean;
};
type Session = Layout & { tabs: Tab[]; current: string; clean: boolean };
type Recent = { path: string; folder: boolean; pinned?: boolean };
const last = "foliette.last";
const recent = "foliette.recent";
const resume = "foliette.restore";
const leaf = (p: string) => p.split(/[\\/]/).pop() || p;
function shortDir(p: string) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 1) return p;
  const dir = parts.slice(0, -1);
  return dir.length <= 2 ? dir.join("\\") : "…\\" + dir.slice(-2).join("\\");
}
function read<T>(key: string, init: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? init;
  } catch {
    return init;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (key === recent) window.dispatchEvent(new Event("recent-change"));
  } catch {
    /* storage may be disabled */
  }
}
function remember(path: string, folder = false) {
  if (!path) return;
  const items = read<Recent[]>(recent, []);
  const entry = items.find((t) => t.path === path) ?? { path, folder };
  write(
    recent,
    [entry, ...items.filter((t) => t.path !== path)]
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
      .slice(0, 60),
  );
}
const cleanTab = ({ path, pinned, place }: Tab): Tab => ({
  path,
  pinned,
  place,
});

export class Workspace {
  tabs: Tab[] = [{ path: "" }];
  closed: (Tab & { slot: number })[] = [];
  selected = "";
  id = "";
  pendingRestore?: Session;
  ready = false;
  layout: Layout = { folder: "", outline: true, files: true, width: 230 };
  channel = new BroadcastChannel("foliette.tabs.v1");
  constructor(public refresh: () => void) {}
  get active() {
    return this.tabs.find((t) => t.path === this.selected)!;
  }
  get hasDraft() {
    return this.tabs.some((t) => t.draft?.text.trim());
  }
  keep(tab = this.active) {
    if (tab?.preview) {
      tab.preview = false;
      this.refresh();
    }
  }
  position(place: Place) {
    const t = this.tabs.find((t) => t.path === place.path);
    if (t && place.path) t.place = place;
  }
  rememberFolder(p: string) {
    remember(p, true);
  }
  select(path: string, preview = false, retain = false) {
    let tab = this.tabs.find((t) => t.path === path);
    if (!tab) {
      const old = this.active;
      const slot =
        (preview ? this.tabs.find((t) => t.preview) : undefined) ??
        (!old?.path ? old : undefined);
      const positions = read<Place[]>("foliette.positions", []);
      tab = { path, preview, place: positions.find((p) => p.path === path) };
      if (slot && !slot.draft?.text.trim())
        this.tabs.splice(this.tabs.indexOf(slot), 1, tab);
      else this.tabs.push(tab);
    }
    this.selected = path;
    if (!preview && !retain) this.keep(tab);
    remember(path);
    this.refresh();
    return tab;
  }
  pin(t: Tab) {
    t.preview = false;
    t.pinned = !t.pinned;
    this.tabs.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    this.refresh();
  }
  reorder(t: Tab, over: Tab) {
    if (t === over || !!t.pinned !== !!over.pinned) return;
    const at = this.tabs.indexOf(over);
    this.tabs.splice(this.tabs.indexOf(t), 1);
    this.tabs.splice(at, 0, t);
    this.refresh();
  }
  remove(t: Tab, history = true) {
    if (!this.tabs.includes(t)) return;
    if (history && t.path) {
      // Count within the pin group so changes in the other group cannot shift it.
      const slot = this.tabs
        .slice(0, this.tabs.indexOf(t))
        .filter((other) => !!other.pinned === !!t.pinned).length;
      this.closed = [{ ...cleanTab(t), slot }, ...this.closed].slice(0, 30);
    }
    this.tabs = this.tabs.filter((x) => x !== t);
    if (!this.tabs.length) this.tabs.push({ path: "" });
    this.refresh();
  }
  restoreSlot(tab: Tab, slot: number) {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    const pins = this.tabs.filter((t) => t.pinned).length;
    const at = tab.pinned ? Math.min(slot, pins) : pins + slot;
    this.tabs.splice(at, 0, tab);
    this.refresh();
  }
  save(clean = false) {
    if (!this.ready || !this.id) return;
    const tabs = this.tabs.filter((t) => t.path).map(cleanTab);
    const session: Session = {
      ...this.layout,
      tabs,
      current: this.selected,
      clean,
    };
    const saved = read<Place[]>("foliette.positions", []);
    const places = tabs.flatMap((t) => (t.place ? [t.place] : []));
    write(
      "foliette.positions",
      [
        ...places,
        ...saved.filter((p) => !places.some((t) => t.path === p.path)),
      ].slice(0, 250),
    );
    if (!this.pendingRestore) write(last, session);
  }
  previous() {
    return read<Session | undefined>(last, undefined);
  }
  auto() {
    return read(resume, true);
  }
  blank() {
    this.selected = "";
    if (!this.tabs.some((t) => !t.path)) this.tabs.push({ path: "" });
    this.refresh();
  }
}

const stem = (path: string) =>
  leaf(path)
    .toLowerCase()
    .replace(/\.(?:md|markdown)$/i, "");
// Only disambiguate collisions. Keep the shortest unique parent suffix.
function qualifiers(tabs: Tab[]) {
  const names = new Map<string, string[][]>();
  for (const { path } of tabs) {
    const key = stem(path);
    if (!names.has(key)) names.set(key, []);
    names.get(key)!.push(path.split(/[\\/]/).slice(0, -1));
  }
  const result = new Map<string, string>();
  for (const { path } of tabs) {
    const peers = names.get(stem(path))!;
    if (peers.length === 1) continue;
    const parts = path.split(/[\\/]/).slice(0, -1);
    for (let n = 1; n <= parts.length; n++) {
      const suffix = parts.slice(-n).join("/");
      if (
        n === parts.length ||
        peers.filter((p) => p.slice(-n).join("/") === suffix).length === 1
      ) {
        result.set(
          path,
          peers.filter((p) => p.join("/") === parts.join("/")).length > 1
            ? leaf(path).split(".").pop()!
            : suffix,
        );
        break;
      }
    }
  }
  return result;
}

export function Tabs({
  ws,
  select,
  close,
  blank,
  detach,
  find,
  folder,
  chooseFolder,
  settings,
  focus,
  fullscreen,
  editSource,
}: {
  ws: Workspace;
  select: (tab: Tab) => void;
  close: (tab: Tab) => void;
  blank: () => void;
  detach: (tab: Tab, drag: boolean) => void;
  find: (kind: "quick" | "text" | "folder") => void;
  folder: string;
  chooseFolder: () => void;
  settings: () => void;
  focus: () => void;
  fullscreen: () => void;
  editSource: () => void;
}) {
  const [menu, show] = useState<{ tab?: Tab; x: number; list?: boolean }>();
  const drag = useRef<{ tab: Tab; x: number; y: number; moved: boolean }>();
  const current = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState(ws.tabs.length);
  const order = JSON.stringify(ws.tabs.map((t) => t.path));
  const overflow = slots < ws.tabs.length;
  useLayoutEffect(() => {
    const bar = current.current!.parentElement!;
    const measure = () => {
      const width = bar.clientWidth;
      const count = ws.tabs.length;
      const fit =
        width >= count * 122
          ? count
          : Math.max(1, Math.floor((width - 26) / 122));
      setSlots(fit);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [ws.tabs.length]);
  useLayoutEffect(() => {
    const bar = current.current!;
    const item = bar.querySelector<HTMLElement>("[aria-selected=true]");
    if (!item) return;
    const reveal = () => {
      const bounds = bar.getBoundingClientRect(),
        rect = item.getBoundingClientRect();
      if (rect.left < bounds.left - 0.5)
        bar.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right + 0.5)
        bar.scrollLeft += rect.right - bounds.right;
    };
    if (
      bar.contains(document.activeElement) &&
      !item.contains(document.activeElement)
    )
      item.focus({ preventScroll: true });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [ws.selected, order, slots]);
  const listLabel = locale === "en" ? "Open tabs" : "已打开的标签页";
  useEffect(() => {
    if (!menu) return;
    const hide = () => show(undefined);
    if (menu.list)
      document
        .querySelector<HTMLElement>(".open-tabs [aria-current=true]")
        ?.focus();
    const escape = (e: KeyboardEvent) => {
      if (!composing(e) && e.key === "Escape") {
        hide();
        if (menu.list)
          current.current?.parentElement
            ?.querySelector<HTMLButtonElement>(".tabs-more")
            ?.focus();
      }
    };
    window.addEventListener("click", hide);
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("click", hide);
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", escape);
    };
  }, [menu]);
  const tab = menu?.tab;
  const parents = useMemo(() => qualifiers(ws.tabs), [order]);
  return (
    <>
      <div
        className="tab-strip"
        style={{
          flexBasis: ws.tabs.length === 1 ? "auto" : ws.tabs.length * 172,
        }}
      >
        <div
          ref={current}
          style={{ "--tab-size": 100 / slots + "%" } as React.CSSProperties}
          className="tabs"
          role="tablist"
          onWheel={(e) => {
            const el = e.currentTarget;
            if (e.deltaY)
              el.scrollLeft += (Math.sign(e.deltaY) * el.clientWidth) / slots;
          }}
        >
          {ws.tabs.map((t) => (
            <div
              role="tab"
              aria-label={t.path || tr("起始页")}
              tabIndex={0}
              key={t.path}
              title={t.path || tr("起始页")}
              aria-selected={ws.selected === t.path}
              className={"doc-tab" + (t.preview ? " preview" : "")}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  select(t);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                show({ tab: t, x: e.clientX });
              }}
              onDoubleClick={() => ws.keep(t)}
              onAuxClick={(e) => {
                if (e.button === 1) close(t);
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || (e.target as Element).closest("button"))
                  return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  tab: t,
                  x: e.clientX,
                  y: e.clientY,
                  moved: false,
                };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d || !e.currentTarget.hasPointerCapture(e.pointerId))
                  return;
                if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6)
                  d.moved = true;
              }}
              onPointerCancel={() => (drag.current = undefined)}
              onPointerUp={(e) => {
                const d = drag.current;
                drag.current = undefined;
                if (!d) return;
                if (!d.moved) {
                  select(t);
                  return;
                }
                if (
                  e.clientY > 60 ||
                  e.clientY < 0 ||
                  e.clientX < 0 ||
                  e.clientX > innerWidth
                ) {
                  detach(t, true);
                  return;
                }
                const node = document
                  .elementFromPoint(e.clientX, e.clientY)
                  ?.closest("[role=tab]");
                const other = ws.tabs.find(
                  (x) =>
                    (x.path || tr("起始页")) === node?.getAttribute("title"),
                );
                if (other) ws.reorder(t, other);
              }}
            >
              {t.pinned ? <Pin /> : t.path ? <FileText /> : <Layers2 />}
              {parents.has(t.path) && (
                <small
                  className="qualifier"
                  data-parent={parents.get(t.path)}
                />
              )}
              {t.path && ws.tabs.length === 1 && (
                <small
                  aria-hidden="true"
                  data-parent={t.path.split(/[\\/]/).at(-2)}
                />
              )}
              <span>
                {leaf(t.path).replace(/\.(?:md|markdown)$/i, "") ||
                  tr("起始页")}
                <em>{leaf(t.path).match(/\.(?:md|markdown)$/i)?.[0]}</em>
              </span>
              {!t.pinned && (
                <button title={tr("关闭标签页")} onClick={() => close(t)}>
                  {t.draft?.text.trim() ? <b /> : <X />}
                </button>
              )}
            </div>
          ))}
        </div>
        {overflow && (
          <button
            className="tabs-more"
            title={listLabel}
            aria-expanded={!!menu?.list}
            onClick={(e) => {
              e.stopPropagation();
              show(
                menu?.list
                  ? undefined
                  : {
                      list: true,
                      x: e.currentTarget.getBoundingClientRect().right - 300,
                    },
              );
            }}
          >
            <ChevronDown />
          </button>
        )}
      </div>
      <button title={tr("新建标签页 (Ctrl + T)")} onClick={blank}>
        <Plus />
      </button>
      <button
        title={tr("查找 (Ctrl + F)")}
        onClick={() => find(ws.selected ? "text" : "quick")}
      >
        <Search />
      </button>
      <button
        title={tr("窗口菜单")}
        onClick={(e) => {
          e.stopPropagation();
          show({ x: e.currentTarget.getBoundingClientRect().left - 140 });
        }}
      >
        <Ellipsis />
      </button>
      {menu && (
        <div
          className={menu.list ? "tab-menu open-tabs" : "tab-menu"}
          role="menu"
          onKeyDown={(e) => {
            if (!menu.list || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
            e.preventDefault();
            const items = Array.from(
              e.currentTarget.querySelectorAll("button"),
            );
            const i = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            items[
              (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                items.length
            ]?.focus();
          }}
          style={{
            left: Math.max(
              6,
              Math.min(innerWidth - (menu.list ? 310 : 210), menu.x),
            ),
          }}
        >
          {menu.list ? (
            ws.tabs.map((t) => (
              <button
                key={t.path}
                title={t.path}
                aria-current={t.path === ws.selected}
                onClick={() => select(t)}
              >
                {t.pinned ? <Pin /> : <FileText />}
                <span>{leaf(t.path) || tr("起始页")}</span>
                {parents.has(t.path) && <small>{parents.get(t.path)}</small>}
              </button>
            ))
          ) : tab ? (
            <>
              {tab.path && (
                <>
                  {tab.preview && (
                    <button onClick={() => ws.keep(tab)}>
                      {tr("保留标签页")}
                    </button>
                  )}
                  <button onClick={() => ws.pin(tab)}>
                    {tab.pinned ? tr("取消固定") : tr("固定标签页")}
                  </button>
                  <button onClick={() => detach(tab, false)}>
                    {tr("移到新窗口")}
                  </button>
                </>
              )}
              <button onClick={() => close(tab)}>{tr("关闭标签页")}</button>
            </>
          ) : (
            <>
              <button onClick={chooseFolder}>
                {tr("打开文件夹")}
                <small>Ctrl ⇧ O</small>
              </button>
              <button onClick={() => void invoke("new_window")}>
                {tr("新建窗口")}
                <small>Ctrl N</small>
              </button>
              {ws.selected && (
                <button onClick={editSource}>{tr("用外部编辑器打开")}</button>
              )}
              <hr className="menu-sep" />
              <button disabled={!folder} onClick={() => find("quick")}>
                {tr("快速打开")}
                <small>Ctrl P</small>
              </button>
              <button disabled={!folder} onClick={() => find("folder")}>
                {tr("文件夹搜索")}
                <small>Ctrl ⇧ F</small>
              </button>
              <button onClick={focus}>
                {tr("专注模式")}
                <small>F8</small>
              </button>
              <button onClick={fullscreen}>
                {tr("全屏")}
                <small>F11</small>
              </button>
              <hr className="menu-sep" />
              <button
                onClick={() => {
                  write(resume, !ws.auto());
                  ws.refresh();
                }}
              >
                {ws.auto() ? "✓ " : ""}
                {tr("启动时恢复会话")}
              </button>
              <button onClick={settings}>
                {tr("设置")}
                <small>Ctrl ,</small>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

export function Home({
  ws,
  pick,
  choose,
  open,
  restore,
}: {
  ws: Workspace;
  pick: () => void;
  choose: () => void;
  open: (r: Recent) => void;
  restore: () => void;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (
      !document.querySelector("dialog[open]") &&
      !document.querySelector(".finder")
    )
      primary.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="home">
      <div className="brand">
        <img alt="" width="44" height="44" src={mark} />
        Foliette
      </div>
      <p className="home-caption">{tr("本地 Markdown 阅读与批注")}</p>
      <div className="home-actions">
        <button ref={primary} onClick={pick} title="Ctrl + O">
          <FolderOpen />
          {tr("打开文件")}
        </button>
        <button onClick={choose} title="Ctrl + Shift + O">
          <FolderPlus />
          {tr("打开文件夹")}
        </button>
      </div>
      {ws.pendingRestore && (
        <div className="home-actions">
          <button onClick={restore}>{tr("恢复上次会话")}</button>
          <button
            onClick={() => {
              ws.pendingRestore = undefined;
              ws.refresh();
            }}
          >
            {tr("忽略")}
          </button>
        </div>
      )}
      <RecentList open={open} />
    </div>
  );
}

export function RecentList({ open }: { open?: (r: Recent) => void }) {
  const [items, set] = useState(() => read<Recent[]>(recent, []));
  const [missing, mark] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (items.length)
      void invoke<boolean[]>("available", {
        paths: items.map((i) => i.path),
      }).then((flags) => {
        if (live) mark(items.filter((_, i) => !flags[i]).map((i) => i.path));
      });
    return () => {
      live = false;
    };
  }, [items]);
  useEffect(() => {
    const sync = () => set(read<Recent[]>(recent, []));
    const storage = (e: StorageEvent) => {
      if (e.key === recent) sync();
    };
    window.addEventListener("recent-change", sync);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("recent-change", sync);
      window.removeEventListener("storage", storage);
    };
  }, []);
  function update(next: Recent[]) {
    write(recent, next);
  }
  if (!items.length) return open ? null : <p>{tr("暂无最近访问")}</p>;
  return (
    <>
      <div className="home-head">
        {open && tr("最近访问")}
        <button onClick={() => update(items.filter((i) => i.pinned))}>
          {tr("清空未固定")}
        </button>
      </div>
      {items.map((t) => (
        <div key={t.path} className="recent">
          <button
            title={t.path}
            className={missing.includes(t.path) ? "missing" : ""}
            disabled={!open}
            onClick={() => open?.(t)}
          >
            {t.folder ? <FolderOpen /> : <FileText />}
            <span>
              {leaf(t.path)}
              <small>{shortDir(t.path)}</small>
            </span>
          </button>
          <button
            title={t.pinned ? tr("取消固定") : tr("固定")}
            aria-pressed={!!t.pinned}
            onClick={() =>
              update(
                items
                  .map((i) => (i === t ? { ...i, pinned: !i.pinned } : i))
                  .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)),
              )
            }
          >
            <Pin />
          </button>
          <button
            title={tr("从最近访问移除")}
            onClick={() => update(items.filter((i) => i !== t))}
          >
            <X />
          </button>
        </div>
      ))}
    </>
  );
}
