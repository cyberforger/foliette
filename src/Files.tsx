import { tr } from "./locale";
import { fileStep, groupFiles, visibleFiles, leaf, parent, type Entry } from "./file-navigation";
import { composing } from "./keyboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  File,
  Folder,
  FolderOpen,
  Search,
  LocateFixed,
  Ellipsis,
  Check,
  RefreshCw,
} from "lucide-react";
import "./styles/files.css";

const markdown = (s: string) => /\.(md|mdx|markdown)$/i.test(s);
export function Files({
  folder,
  folderRevision,
  path,
  preview,
  choose,
  keep,
  open,
  feedback,
  width,
  resize,
}: {
  folder: string;
  folderRevision: number;
  path: string;
  preview: boolean;
  choose: () => void;
  keep: (path: string) => void;
  open: (s: string) => void;
  feedback: (s: string) => void;
  width: number;
  resize: (n: number) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [all, setAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const filter = useRef<HTMLInputElement>(null);
  const focusCurrent = useRef(false);
  const [query, search] = useState("");
  const [expanded, expand] = useState<Set<string>>(new Set());
  const [revision, refresh] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; link?: string }>();
  const [focus, locate] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const prefix = folder.replace(/\\?$/, "\\");
  const current = path.toLowerCase().startsWith(prefix.toLowerCase())
    ? path.slice(prefix.length)
    : "";
  useEffect(() => {
    if (!folder) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    setMenu(undefined);
    invoke<Entry[]>("list_folder", { all })
      .then(
        (result) => {
          if (alive) setEntries(result);
        },
        () => {
          if (!alive) return;
          setEntries([]);
          setFailed(true);
        },
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [folder, folderRevision, all, revision]);
  useEffect(() => {
    if (!menu) return;
    function close() {
      setMenu(undefined);
    }
    function key(e: KeyboardEvent) {
      if (!composing(e) && e.key === "Escape") close();
    }
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);
  useEffect(() => {
    if (!current) return;
    expand((prev) => {
      const next = new Set(prev);
      for (let dir = parent(current); dir; dir = parent(dir)) next.add(dir);
      return next;
    });
  }, [current, focus]);
  const groups = useMemo(() => groupFiles(entries), [entries]);
  const term = query.trim().toLowerCase();
  const rows = useMemo(
    () => visibleFiles(groups, expanded, term),
    [groups, expanded, term],
  );
  useEffect(() => {
    if (!current || term) return;
    const id = requestAnimationFrame(() => {
      const active = list.current?.querySelector<HTMLButtonElement>(".active");
      if (focusCurrent.current) active?.focus({ preventScroll: true });
      focusCurrent.current = false;
      active?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(id);
  }, [current, focus, entries, term]);
  function focusRow(index: number) {
    const row = list.current?.children[index];
    if (!(row instanceof HTMLButtonElement)) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function navigate(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (composing(e.nativeEvent) || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || menu) return;
    if (e.key === "Escape" && query) {
      e.preventDefault();
      e.stopPropagation();
      search("");
      filter.current?.focus();
      return;
    }
    const step = fileStep(rows, index, expanded, e.key);
    if (step === undefined) return;
    e.preventDefault();
    if (step === "filter") filter.current?.focus();
    else if (step === "toggle") toggle(rows[index][0]);
    else focusRow(step);
  }
  const reveal = (link: string) =>
    invoke("reveal", { link }).catch(() =>
      feedback(tr("无法在资源管理器中显示")),
    );
  function toggle(link: string) {
    const next = new Set(expanded);
    if (!next.delete(link)) next.add(link);
    expand(next);
  }
  return (
    <nav className="files" aria-label={tr("文件树")}>
      <div className="files-title">
        <button title={folder || tr("打开文件夹")} onClick={choose}>
          <FolderOpen />
          <span>{folder ? leaf(folder) || folder : tr("打开文件夹")}</span>
        </button>
        {folder && (
          <>
            <button
              title={tr("定位当前文件")}
              disabled={!current}
              onClick={() => {
                focusCurrent.current = true;
                search("");
                locate((n) => n + 1);
              }}
            >
              <LocateFixed />
            </button>
            <button
              title={tr("文件栏选项")}
              onClick={(e) => {
                e.stopPropagation();
                setMenu({
                  x: e.currentTarget.getBoundingClientRect().left,
                  y: 74,
                });
              }}
            >
              <Ellipsis />
            </button>
          </>
        )}
      </div>
      {folder && (
        <>
          <label>
            <Search />
            <input
              ref={filter}
              type="search"
              aria-label={tr("筛选文件")}
              onKeyDown={(e) => {
                if (composing(e.nativeEvent) || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  search("");
                } else if (rows.length && e.key === "ArrowDown") {
                  e.preventDefault();
                  focusRow(0);
                } else if (term && rows.length && e.key === "Enter") {
                  e.preventDefault();
                  focusRow(0);
                  if (!e.repeat && markdown(rows[0][0])) open(rows[0][0]);
                }
              }}
              placeholder={tr("筛选文件")}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div
            className="files-list"
            ref={list}
            aria-busy={loading}
            onScroll={() => setMenu(undefined)}
          >
            {failed && (
              <div className="file-read-error" role="status">
                <p>{tr("无法读取文件夹")}</p>
                <button onClick={() => refresh((n) => n + 1)}>
                  <RefreshCw /> {tr("刷新文件树")}
                </button>
              </div>
            )}
            {!failed && !rows.length && (
              <p>
                {loading
                  ? tr("正在读取…")
                  : term
                    ? tr("没有匹配的文件")
                    : all
                      ? tr("文件夹为空")
                      : tr("未找到 Markdown 文档")}
              </p>
            )}
            {rows.map(([link, dir, depth], index) => {
              const opened = expanded.has(link);
              const Icon = dir
                ? opened
                  ? FolderOpen
                  : Folder
                : markdown(link)
                  ? FileText
                  : File;
              return (
                <button
                  key={link}
                  onKeyDown={(e) => navigate(e, index)}
                  title={prefix + link}
                  className={link === current ? "active" : ""}
                  aria-expanded={dir ? opened : undefined}
                  aria-current={link === current ? "page" : undefined}
                  data-preview={(link === current && preview) || undefined}
                  data-ancestor={
                    (dir && current.startsWith(link + "\\")) || undefined
                  }
                  onDoubleClick={() => {
                    if (!dir && markdown(link)) keep(prefix + link);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({
                      x: e.clientX,
                      y: Math.min(e.clientY, innerHeight - 134),
                      link,
                    });
                  }}
                  onClick={() =>
                    dir
                      ? toggle(link)
                      : markdown(link)
                        ? open(link)
                        : void reveal(link)
                  }
                  style={{
                    paddingLeft:
                      4 + Math.min(depth * 14, Math.floor(width * 0.36)),
                  }}
                >
                  {dir ? opened ? <ChevronDown /> : <ChevronRight /> : <i />}
                  <Icon />
                  <span>
                    {leaf(link)}
                    {term && parent(link) && <small>{parent(link)}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {menu && (
        <div role="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.link === undefined ? (
            <>
              <button onClick={() => setAll(!all)}>
                {all ? <Check /> : <i />}
                {tr("显示所有文件")}
              </button>
              <button onClick={() => refresh((n) => n + 1)}>
                <RefreshCw />
                {tr("刷新文件树")}
              </button>
              <button onClick={choose}>
                <FolderOpen />
                {tr("打开其他文件夹")}
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() =>
                  navigator.clipboard.writeText(prefix + menu.link!).then(
                    () => feedback(tr("已复制路径")),
                    () => feedback(tr("复制失败")),
                  )
                }
              >
                {tr("复制路径")}
              </button>
              {markdown(menu.link) && (
                <button
                  onClick={() =>
                    void invoke("edit_source", {
                      link: menu.link,
                      line: null,
                    }).catch(() => feedback(tr("请检查外部编辑器设置")))
                  }
                >
                  {tr("用外部编辑器打开")}
                </button>
              )}
              <button onClick={() => reveal(menu.link!)}>
                {tr("在资源管理器中显示")}
              </button>
            </>
          )}
        </div>
      )}
      <div
        className="splitter"
        role="separator"
        aria-orientation="vertical"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            resize(Math.max(180, Math.min(380, e.clientX)));
        }}
        onDoubleClick={() => resize(230)}
        title={tr("文件栏宽度 ") + width}
      />
    </nav>
  );
}
