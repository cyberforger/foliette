import { zh } from "../zh";
import { locale, tr } from "../locale";
const labels: Record<string, string> = {
  Details: "详情",
  Note: "说明",
  Important: "重要",
  Tip: "提示",
  Caution: "注意",
  Warning: "警告",
  "Copy code": "复制代码",
  "Wrap lines": "自动换行",
  "Don't wrap lines": "取消换行",
};
export const getInterfaceLanguage = (): string => locale;
export const t = (key: string) =>
  locale === "en" ? key : (labels[key] ?? key);

// Reader controls live outside React. Leave the document and selection in place.
export function translateReaderControls() {
  document
    .querySelectorAll<HTMLElement>(".prose .table-scroll[tabindex]")
    .forEach((wrap) =>
      wrap.setAttribute("aria-label", tr("宽表，可用左右方向键滚动")),
    );
  function label(n: HTMLElement, value: string) {
    n.title = value;
    n.setAttribute("aria-label", value);
  }
  document
    .querySelectorAll<HTMLElement>(".prose .markside-localized-label")
    .forEach((n) => {
      const text = t(n.textContent ?? "");
      n.lang = locale;
      n.setAttribute("aria-label", text);
      n.dataset.marksideLabel = text;
    });
  document
    .querySelectorAll<HTMLElement>(".prose .reader-message")
    .forEach((n) => {
      if (n.dataset.message === "chart") n.textContent = zh.chart;
      if (n.dataset.message === "vega")
        n.textContent = tr("Vega-Lite 图表无法显示，已保留源码。");
      if (n.dataset.message === "empty") n.textContent = zh.empty;
    });
  document
    .querySelectorAll<HTMLImageElement>(".prose img[data-fallback-alt]")
    .forEach((n) => (n.alt = zh.image));
  document
    .querySelectorAll<HTMLElement>(".diagram[role=button]")
    .forEach((n) => label(n, zh.viewChart));
  document
    .querySelectorAll<HTMLElement>(".prose .code-block-header")
    .forEach((n) => (n.lang = locale));
  document
    .querySelectorAll<HTMLElement>(".prose .line-toggle")
    .forEach((n) => (n.title = tr("显示行号")));
  document
    .querySelectorAll<HTMLElement>(".prose .code-block-copy")
    .forEach((n) => label(n, tr("复制代码")));
  document
    .querySelectorAll<HTMLElement>(".prose .code-block-wrap")
    .forEach((n) =>
      label(
        n,
        n.getAttribute("aria-pressed") === "true"
          ? tr("取消换行")
          : tr("自动换行"),
      ),
    );
  document
    .querySelectorAll<HTMLElement>(".prose .expand-code[data-remaining]")
    .forEach((n) => {
      n.textContent =
        n.getAttribute("aria-expanded") === "true"
          ? tr("收起代码")
          : tr("展开剩余 ") + n.dataset.remaining + tr(" 行");
    });
}
