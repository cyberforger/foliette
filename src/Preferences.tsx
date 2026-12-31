import { captureReadingPoint } from "./reading-point";
import { ManualUpdate } from "./ManualUpdate";
import { translateReaderControls } from "./render/i18n";
import { RecentList } from "./Tabs";
import { tr, languageKey, languageChoice, refreshLanguage } from "./locale";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BookOpen,
  SlidersHorizontal,
  Sun,
  MessageSquare,
  Info,
  X,
} from "lucide-react";
import { version as appVersion } from "../package.json";
import { desktop } from "./desktop";
import { colors } from "./review/store";
import { zh, refreshMessages } from "./zh";
import { setCodeBlockWrapPreference } from "./render/code-block";
import "./styles/preferences.css";

const key = "foliette.preferences";
const readingDefaults = {
  size: 16,
  height: 1.8,
  spacing: 0,
  gap: 0.95,
  measure: "42em",
  justify: false,
  latin: "Inter",
  cjk: "Microsoft YaHei",
  mono: "JetBrains Mono",
};
const appearanceDefaults = { theme: "system", css: "" };
const annotationDefaults = {
  name: "",
  tools: true,
};
const defaults = {
  ...readingDefaults,
  ...appearanceDefaults,
  ...annotationDefaults,
};
type Pref = typeof defaults;
function read(): Pref {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return defaults;
  }
}
export function preferences() {
  return read();
}
export function change(p: Partial<Pref>) {
  localStorage.setItem(key, JSON.stringify({ ...read(), ...p }));
  window.dispatchEvent(new Event("prefs"));
}
export function usePreferences(article: {
  readonly current: HTMLElement | null;
}) {
  const [prefs, set] = useState(read);
  const rounding = useRef({ top: 0, remainder: 0 });
  const [cssError, warn] = useState("");
  useEffect(() => {
    function update() {
      set(read());
    }
    function storage(e: StorageEvent) {
      if (e.key === languageKey) {
        refreshLanguage();
        refreshMessages();
        translateReaderControls();
      }
      if (
        [
          key,
          languageKey,
          "foliette.lines",
          "foliette.wrap",
          "foliette.highlightColor",
          "foliette.restore",
        ].includes(e.key ?? "")
      )
        update();
      if (e.key === "foliette.wrap" || e.key === "foliette.lines") applyCodes();
    }
    const systemLanguage = () => {
      if (languageChoice() === "system")
        storage(new StorageEvent("storage", { key: languageKey }));
    };
    window.addEventListener("languagechange", systemLanguage);
    window.addEventListener("prefs", update);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("languagechange", systemLanguage);
      window.removeEventListener("prefs", update);
      window.removeEventListener("storage", storage);
    };
  }, []);
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const root = document.documentElement;
    const area = article.current;
    const block = area?.querySelector(".prose :is(.table-scroll, .code-block)");
    const restore =
      area &&
      block &&
      root.style.getPropertyValue("--reading-size") !== prefs.size + "px" &&
      block.getBoundingClientRect().top < area.getBoundingClientRect().bottom
        ? captureReadingPoint(area, rounding.current)
        : undefined;
    const apply = () =>
      (root.dataset.theme =
        prefs.theme === "system"
          ? media.matches
            ? "dark"
            : "light"
          : prefs.theme);
    apply();
    media.addEventListener("change", apply);
    const font = (s: string) => JSON.stringify(s.trim());
    const cjk =
      prefs.cjk.trim() === "Microsoft YaHei"
        ? "var(--cjk-reading)"
        : font(prefs.cjk);
    root.style.setProperty(
      "--reading",
      font(prefs.latin) + "," + cjk + ",sans-serif",
    );
    root.style.setProperty(
      "--mono",
      font(prefs.mono) + ',"Cascadia Mono",Consolas,monospace',
    );
    root.style.setProperty("--reading-size", prefs.size + "px");
    root.style.setProperty("--line-height", String(prefs.height));
    root.style.setProperty("--tracking", prefs.spacing + "em");
    root.style.setProperty("--paragraph", prefs.gap + "em");
    root.style.setProperty("--align", prefs.justify ? "justify" : "left");
    root.style.setProperty("--measure", prefs.measure);
    root.style.setProperty(
      "--margin-measure",
      prefs.measure === "100%"
        ? "100%"
        : prefs.measure === "52em"
          ? "calc(52 * var(--reading-size))"
          : "calc(42 * var(--reading-size))",
    );
    if (restore) restore();
    else rounding.current.remainder = 0;
    return () => media.removeEventListener("change", apply);
  }, [prefs, article]);
  useEffect(() => {
    if (!desktop) return;
    const link = prefs.css;
    warn("");
    const style = document.createElement("style");
    document.head.appendChild(style);
    let disposed = false,
      timer = 0,
      seq = 0;
    async function reload() {
      const id = ++seq;
      try {
        const css = await invoke<string>("read_css", { link });
        if (!disposed && id === seq) {
          style.textContent = css;
          warn("");
        }
      } catch {
        if (!disposed) warn(tr("样式表暂时不可读"));
      }
    }
    if (!link) {
      void invoke("watch_css", { link }).catch(() => {});
      style.remove();
      return;
    }
    const stop = listen("style-change", () => {
      clearTimeout(timer);
      timer = window.setTimeout(reload, 180);
    });
    void stop
      .then(async () => {
        if (disposed) return;
        await invoke("watch_css", { link });
        if (!disposed) void reload();
      })
      .catch(() => {
        if (!disposed) warn(tr("无法监听样式表"));
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
      style.remove();
      void stop.then((fn) => fn());
    };
  }, [prefs.css]);
  return { prefs, cssError };
}

function setLanguage(value: string) {
  localStorage.setItem(languageKey, value);
  window.dispatchEvent(new StorageEvent("storage", { key: languageKey }));
}
function setColor(value: string) {
  localStorage.setItem("foliette.highlightColor", value);
  window.dispatchEvent(
    new StorageEvent("storage", { key: "foliette.highlightColor" }),
  );
}
function applyCodes() {
  const lines = localStorage.getItem("foliette.lines") === "1";
  const wrap = localStorage.getItem("foliette.wrap") === "1";
  setCodeBlockWrapPreference(wrap);
  document.querySelectorAll(".code-block").forEach((block) => {
    block.classList.toggle("numbered", lines);
    block.classList.toggle("code-block-wrapped", wrap);
    block
      .querySelector(".line-toggle")
      ?.setAttribute("aria-pressed", String(lines));
    const btn = block.querySelector(".code-block-wrap");
    btn?.setAttribute("aria-pressed", String(wrap));
    for (const k of ["title", "aria-label"])
      btn?.setAttribute(k, wrap ? tr("取消换行") : tr("自动换行"));
  });
}
export function Preferences({
  prefs: p,
  cssError,
  prepare,
  close,
}: {
  prefs: Pref;
  prepare: () => boolean;
  cssError: string;
  close: () => void;
}) {
  const sections = [tr("通用"), tr("外观"), tr("阅读"), tr("批注"), tr("关于")];
  const icons = [SlidersHorizontal, Sun, BookOpen, MessageSquare, Info];
  const shortcuts = [
    [tr("打开文件 / 文件夹"), "Ctrl O / Ctrl ⇧ O"],
    [tr("新窗口 / 标签页"), "Ctrl N / Ctrl T"],
    [tr("关闭 / 恢复标签页"), "Ctrl W / Ctrl ⇧ T"],
    [tr("下一个 / 上一个标签页"), "Ctrl Tab / Ctrl ⇧ Tab"],
    [tr("文件栏 / 大纲"), "Ctrl B / Ctrl ⇧ B"],
    [tr("文档 / 文件夹搜索"), "Ctrl F / Ctrl ⇧ F"],
    [tr("快速打开"), "Ctrl P"],
    [tr("后退 / 前进"), tr("Alt ← / → 或鼠标侧键")],
    [tr("专注 / 全屏"), "F8 / F11"],
    [tr("调整 / 重置字号"), tr("Ctrl 滚轮 / Ctrl 0")],
    [tr("添加批注 / 高亮"), "Ctrl Alt M / Ctrl H"],
    [tr("批注栏"), "Ctrl ⇧ M"],
    [tr("上一条批注 / 下一条"), "Alt ↑ / ↓"],
    [tr("批注换行 / 提交"), "Enter / Ctrl Enter"],
    [tr("撤销 / 重做"), "Ctrl Z / Ctrl Y"],
    [tr("设置"), "Ctrl ,"],
    [tr("取消输入或逐层退出"), "Esc"],
  ];
  const [page, select] = useState(0);
  const [editor, setEditor] = useState<string | null>(null);
  const [editorError, setEditorError] = useState("");
  const [editorBusy, setEditorBusy] = useState(false);
  async function updateEditor(action: string) {
    setEditorBusy(true);
    try {
      const value = await invoke<string | null>("editor_preference", {
        action,
      });
      setEditor(value);
      setEditorError("");
      return true;
    } catch {
      setEditorError(tr("无法读取或保存外部编辑器设置"));
      return false;
    } finally {
      setEditorBusy(false);
    }
  }
  useEffect(() => {
    void updateEditor("read");
  }, []);
  const resetLabels = [
    tr("恢复通用默认设置"),
    tr("恢复默认外观"),
    tr("恢复默认阅读设置"),
    tr("恢复默认批注设置"),
  ];
  async function resetCategory() {
    switch (page) {
      case 0:
        if (!(await updateEditor("clear"))) return;
        localStorage.removeItem("foliette.restore");
        setLanguage("system");
        break;
      case 1:
        change(appearanceDefaults);
        break;
      case 2:
        localStorage.setItem("foliette.lines", "0");
        localStorage.setItem("foliette.wrap", "0");
        applyCodes();
        change(readingDefaults);
        break;
      case 3:
        setColor("yellow");
        change(annotationDefaults);
    }
  }
  const [, redraw] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function flag(label: string, k: string, defaultValue = false) {
    const name = "foliette." + k;
    const enabled =
      k === "restore"
        ? localStorage.getItem(name) !== "false"
        : (localStorage.getItem(name) ?? (defaultValue ? "1" : "0")) === "1";
    return (
      <label>
        {label}
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            localStorage.setItem(
              name,
              k === "restore"
                ? String(e.target.checked)
                : e.target.checked
                  ? "1"
                  : "0",
            );
            if (k !== "restore") applyCodes();
            redraw((n) => n + 1);
          }}
        />
      </label>
    );
  }
  function slider(
    label: string,
    k: "size" | "height" | "gap" | "spacing",
    min: number,
    max: number,
    step: number,
    unit = "",
  ) {
    return (
      <label>
        {label}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={p[k]}
          onChange={(e) => change({ [k]: Number(e.target.value) })}
        />
        <small>
          {p[k]}
          {unit}
        </small>
      </label>
    );
  }
  const field = (label: string, k: "latin" | "cjk" | "mono" | "name") => (
    <label>
      {label}
      <input
        type="text"
        value={p[k]}
        placeholder={k === "name" ? tr("留空则匿名") : defaults[k]}
        onChange={(e) => change({ [k]: e.target.value })}
      />
    </label>
  );
  return (
    <dialog
      className="settings"
      ref={dialog}
      onClose={close}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close();
      }}
      aria-label={tr("设置")}
    >
      <div className="pref-layout">
        <div className="pref-nav">
          <strong>{tr("设置")}</strong>
          {sections.map((label, i) => {
            const Icon = icons[i];
            return (
              <button
                key={i}
                aria-pressed={page === i}
                onClick={() => select(i)}
              >
                <Icon />
                {label}
              </button>
            );
          })}
        </div>
        <div className="pref-body" key={page}>
          <div className="pref-title">
            {sections[page]}
            <button
              title={tr("关闭设置")}
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          {page === 0 && (
            <>
              <label>
                {tr("界面语言")}
                <select
                  value={languageChoice()}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="system">{tr("跟随系统")}</option>
                  <option value="zh-CN">简体中文</option>
                  <option value="en">English</option>
                </select>
              </label>
              {flag(tr("启动时恢复会话"), "restore")}
              <p>{tr("外部编辑器")}</p>
              <button
                className="css-pick"
                disabled={editorBusy}
                onClick={() => updateEditor("pick")}
              >
                {editor || tr("使用系统「打开方式」 · 选择编辑器…")}
              </button>
              {editor && (
                <button
                  disabled={editorBusy}
                  onClick={() => updateEditor("clear")}
                >
                  {tr("使用系统「打开方式」")}
                </button>
              )}
              {editorError && <p role="alert">{editorError}</p>}
              <details className="recent-settings">
                <summary>{tr("最近访问")}</summary>
                <RecentList />
              </details>
            </>
          )}
          {page === 1 && (
            <>
              <div className="pref-modes" role="group" aria-label={tr("外观")}>
                {[tr("跟随系统"), tr("浅色"), tr("深色")].map((label, i) => {
                  const theme = ["system", "light", "dark"][i];
                  return (
                    <button
                      key={theme}
                      data-palette={theme}
                      aria-pressed={p.theme === theme}
                      onClick={() => change({ theme })}
                    >
                      <span className="theme-preview" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      {label}
                    </button>
                  );
                })}
              </div>
              <p>{tr("本地 CSS 样式表")}</p>
              <button
                className="css-pick"
                onClick={async () => {
                  const file = await invoke<string | null>("choose_css").catch(
                    () => null,
                  );
                  if (file) change({ css: file });
                }}
              >
                {p.css || tr("选择 CSS 文件…")}
              </button>
              {cssError && <p role="alert">{cssError}</p>}
              {p.css && (
                <button onClick={() => change({ css: "" })}>
                  {tr("移除自定义样式")}
                </button>
              )}
            </>
          )}
          {page === 2 && (
            <>
              <div className="sample">
                <strong>雾港夜航 · Foliette</strong>
                <div>雾从北堤散开，19:40 beacon clears the harbor.</div>
                <code>const distance = 42; // 42 km</code>
              </div>
              {field(tr("中文字体"), "cjk")}
              {field(tr("西文字体"), "latin")}
              {field(tr("代码字体"), "mono")}
              {slider(tr("字号"), "size", 12, 30, 1, " px")}
              {slider(tr("行高"), "height", 1.3, 2.5, 0.05)}
              {slider(tr("字间距"), "spacing", -0.02, 0.1, 0.005, " em")}
              {slider(tr("段落间距"), "gap", 0.2, 2, 0.05, " em")}
              <label>
                {tr("正文宽度")}
                <select
                  value={p.measure}
                  onChange={(e) => change({ measure: e.target.value })}
                >
                  <option value="42em">{tr("标准")}</option>
                  <option value="52em">{tr("宽松")}</option>
                  <option value="100%">{tr("全宽")}</option>
                </select>
              </label>
              <label>
                {tr("两端对齐")}
                <input
                  type="checkbox"
                  checked={p.justify}
                  onChange={(e) => change({ justify: e.target.checked })}
                />
              </label>
              {flag(tr("代码自动换行"), "wrap")}
              {flag(tr("显示代码行号"), "lines")}
            </>
          )}
          {page === 3 && (
            <>
              {field(tr("批注昵称"), "name")}
              <label>
                {tr("选中文本时显示工具栏")}
                <input
                  type="checkbox"
                  checked={p.tools}
                  onChange={(e) => change({ tools: e.target.checked })}
                />
              </label>
              <label>
                {tr("快捷高亮颜色")}
                <span>
                  {colors.map((c) => (
                    <button
                      key={c}
                      title={zh[c]}
                      className={"dot " + c}
                      aria-pressed={
                        (localStorage.getItem("foliette.highlightColor") ??
                          "yellow") === c
                      }
                      onClick={() => setColor(c)}
                    />
                  ))}
                </span>
              </label>
              <p>{tr("昵称只用于新标注。快捷键沿用最近一次选择的颜色。")}</p>
            </>
          )}
          {page === 4 && (
            <>
              <h2>Foliette</h2>
              <p>
                {appVersion} · {tr("Windows 本地试用版")}
              </p>
              <p>{tr("本地 Markdown 阅读与批注")}</p>
              <p>MIT License</p>
              <ManualUpdate prepare={prepare} />
              <p>{tr("常用快捷键")}</p>
              {shortcuts.map(([action, keys]) => (
                <div className="keys" key={action}>
                  {action}
                  <kbd>{keys}</kbd>
                </div>
              ))}
            </>
          )}
          {page < 4 && (
            <button
              className="reset"
              disabled={page === 0 && editorBusy}
              onClick={resetCategory}
            >
              {resetLabels[page]}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
