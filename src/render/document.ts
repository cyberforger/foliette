import { tr } from "../locale";
import { enableImageView, enableDiagramView } from "./viewer";
import { wrapTable } from "./tables";
import { bindUnits } from "./units";
import { parseFrontmatter, renderFrontmatterHTML } from "./frontmatter";
import {
  md,
  sanitizeRenderedMarkdown,
  addDefaultDetailsSummaries,
} from "./markdown";
import { loadImage } from "../desktop";
import { zh } from "../zh";
import DOMPurify from "dompurify";

function readerMessage(key: "empty" | "chart" | "vega") {
  const span = document.createElement("span");
  span.className = "reader-message";
  span.dataset.message = key;
  span.textContent =
    key === "vega" ? tr("Vega-Lite 图表无法显示，已保留源码。") : zh[key];
  return span;
}

export function renderDocument(el: HTMLElement, raw: string) {
  if (!raw.trim()) {
    el.replaceChildren(readerMessage("empty"));
    return [];
  }
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const { data, body } = parseFrontmatter(text);
  const offset =
    text.slice(0, text.length - body.length).split("\n").length - 1;
  const html =
    renderFrontmatterHTML(data) + md.render(body, { sourceLineOffset: offset });
  const tpl = document.createElement("template");
  tpl.innerHTML = sanitizeRenderedMarkdown(html);
  const root = tpl.content;
  // Keep document CSS local. KaTeX needs its inline dimensions.
  root.querySelectorAll<HTMLElement>("[style]").forEach((n) => {
    const style = n.style;
    for (const prop of Array.from(style)) {
      if (
        !/^(color|background-color|font-weight|font-style|text-align|text-decoration)$/.test(
          prop,
        ) &&
        !(
          n.closest(".katex") &&
          /^(height|width|min-width|top|left|right|vertical-align|margin-.*|padding-.*|border-.*|position|font-size)$/.test(
            prop,
          ) &&
          !/fixed|sticky|url/i.test(style.getPropertyValue(prop))
        )
      )
        style.removeProperty(prop);
    }
  });
  root.querySelectorAll("input").forEach((n) => (n.disabled = true));
  root.querySelectorAll("a").forEach((a) => {
    a.removeAttribute("target");
    a.removeAttribute("download");
  });
  root.querySelectorAll("img").forEach(async (img) => {
    // A broken image keeps its alt text without becoming a dead keyboard stop.
    img.addEventListener("load", () => enableImageView(img), { once: true });
    img.onerror = () => {
      if (!img.alt) {
        img.dataset.fallbackAlt = "";
        img.alt = zh.image;
      }
    };
    const src = img.getAttribute("src") || "";
    if (/^(https?:\/\/|data:image\/)/i.test(src)) {
      if (img.complete) enableImageView(img);
      return;
    }
    img.removeAttribute("src");
    try {
      img.src = await loadImage(decodeURIComponent(src.split(/[?#]/)[0]));
    } catch {
      if (!img.alt) {
        img.dataset.fallbackAlt = "";
        img.alt = zh.image;
      }
    }
  });
  root.querySelectorAll("table").forEach(wrapTable);
  bindUnits(root);
  el.replaceChildren(root);
  addDefaultDetailsSummaries(el);
  return Array.from(el.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
}

export async function enrich(
  el: HTMLElement,
  fontFamily = getComputedStyle(el).fontFamily,
) {
  const charts = Array.from(el.querySelectorAll("pre > code.language-mermaid"));
  const diagrams = async () => {
    if (!charts.length) return;
    let worker: Worker | undefined;
    try {
      for (const [i, node] of charts.entries()) {
        try {
          worker ??= new Worker(
            new URL("./mermaid.worker.ts", import.meta.url),
            { type: "module" },
          );
          const runner = worker;
          const svg = await new Promise<string>((ok, fail) => {
            const timer = setTimeout(() => fail(Error("layout timeout")), 7000);
            runner.onmessage = (e) => {
              clearTimeout(timer);
              if (typeof e.data === "string") ok(e.data);
              else fail(Error("invalid diagram"));
            };
            runner.onerror = (e) => {
              e.preventDefault();
              clearTimeout(timer);
              fail(Error("worker"));
            };
            runner.postMessage({
              source: node.textContent!.trim(),
              idPrefix: "diagram-" + i + "-",
              fontFamily,
            });
          });
          const box = document.createElement("figure");
          box.className = "diagram";
          box.dataset.sourceLine = node.parentElement!.dataset.sourceLine ?? "";
          box.innerHTML = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ["style", "foreignObject", "animate", "set"],
          });
          const graphic = box.querySelector("svg");
          if (!graphic) throw Error();
          const { width, height } = graphic.viewBox.baseVal;
          if (!(width > 0 && height > 0)) throw Error();
          // Replace only Pele defaults. Inline classDef/style declarations retain priority.
          for (const shape of graphic.querySelectorAll(
            ".pele-shape-diam > polygon",
          )) {
            if (shape.getAttribute("fill") === "var(--_s)")
              shape.setAttribute("fill", "var(--pele-decision)");
            if (shape.getAttribute("stroke") === "var(--_b)")
              shape.setAttribute("stroke", "var(--pele-accent)");
          }
          box.classList.add("mermaid-chart");
          box.style.setProperty("--chart-min", width * 0.875 + "px");
          enableDiagramView(box, graphic);
          node.parentElement!.replaceWith(box);
        } catch {
          worker?.terminate();
          worker = undefined;
          node.parentElement!.before(readerMessage("chart"));
        }
      }
    } finally {
      worker?.terminate();
    }
  };
  async function vega() {
    for (const node of el.querySelectorAll("code.language-vega-lite")) {
      const pre = node.parentElement!;
      const worker = new Worker(new URL("./vega.worker.ts", import.meta.url), {
        type: "module",
      });
      try {
        const svg = await new Promise<string>((ok, bad) => {
          const timer = setTimeout(() => bad(Error()), 7000);
          worker.onmessage = (e) => {
            clearTimeout(timer);
            if (e.data) ok(e.data);
            else bad(Error());
          };
          worker.onerror = () => {
            clearTimeout(timer);
            bad(Error());
          };
          worker.postMessage(node.textContent);
        });
        const box = document.createElement("figure");
        box.className = "diagram vega";
        box.dataset.sourceLine = pre.dataset.sourceLine ?? "";
        box.innerHTML = DOMPurify.sanitize(svg, {
          USE_PROFILES: { svg: true },
          FORBID_TAGS: [
            "style",
            "script",
            "foreignObject",
            "image",
            "a",
            "animate",
            "set",
          ],
        });
        const graphic = box.querySelector("svg");
        if (!graphic) throw Error();
        enableDiagramView(box, graphic);
        pre.replaceWith(box);
      } catch {
        pre.before(readerMessage("vega"));
      } finally {
        worker.terminate();
      }
    }
  }
  await Promise.all([
    vega(),
    diagrams(),
    import("./shiki").then((m) => m.highlightCodeBlocks(el)),
  ]);
}
