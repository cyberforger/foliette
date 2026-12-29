import { tr } from "../locale";
import { invoke } from "@tauri-apps/api/core";
import { zh } from "../zh";

type Media = SVGSVGElement | HTMLImageElement;

function enableViewer(trigger: HTMLElement, media: Media, label: string) {
  trigger.tabIndex = 0;
  trigger.setAttribute("role", "button");
  trigger.setAttribute("aria-label", label);
  trigger.setAttribute("aria-haspopup", "dialog");
  if (!trigger.title) trigger.title = label;
  trigger.addEventListener("keydown", (event) => {
    if (event.target !== trigger || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!event.repeat) trigger.click();
  });
  trigger.addEventListener("click", () => showMedia(media, trigger));
}

export function enableDiagramView(figure: HTMLElement, svg: SVGSVGElement) {
  enableViewer(figure, svg, zh.viewChart);
}

export function enableImageView(img: HTMLImageElement) {
  if (img.closest("a,button") || img.classList.contains("zoomable")) return;
  if (!img.naturalWidth || !img.naturalHeight) return;
  img.classList.add("zoomable");
  const label = tr("查看图片");
  enableViewer(img, img, img.alt ? label + " · " + img.alt : label);
}

export function showMedia(svg: Media, trigger?: HTMLElement) {
  if (document.querySelector("dialog.chart-view[open]")) return;
  const isImage = svg instanceof HTMLImageElement;
  const { width, height } = isImage
    ? { width: svg.naturalWidth, height: svg.naturalHeight }
    : svg.viewBox.baseVal;
  if (!width || !height) return;
  const dialog = document.createElement("dialog");
  dialog.className = "chart-view";
  dialog.setAttribute("aria-label", isImage ? tr("查看图片") : zh.viewChart);
  const stage = document.createElement("div");
  const copy = svg.cloneNode(true) as Media;
  copy.removeAttribute("tabindex");
  copy.removeAttribute("role");
  copy.removeAttribute("aria-haspopup");
  copy.classList.remove("zoomable");
  const bar = document.createElement("div");
  const percent = document.createElement("span");
  const button = (title: string, label: string, action: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.textContent = label;
    b.onclick = action;
    return b;
  };
  stage.className = "chart-stage";
  bar.className = "chart-controls";
  stage.append(copy);
  dialog.append(stage, bar);
  document.body.append(dialog);
  let zoom = 1,
    x = 0,
    y = 0,
    fit = isImage;
  const fitRatio = () => Math.min(
    1,
    Math.max(1, stage.clientWidth - 36) / width,
    Math.max(1, stage.clientHeight - 36) / height,
  );
  // Even a very large image must be able to zoom back out to its fitted size.
  const minimum = () => Math.min(0.1, fitRatio());
  const limit = (p: number, size: number, space: number) => {
    if (size <= space) return 0;
    const edge = (size - space) / 2 + 18;
    return Math.max(-edge, Math.min(edge, p));
  };
  const zoomOut = button(zh.zoomOut, "−", () => scale(0.8));
  const zoomIn = button(zh.zoomIn, "+", () => scale(1.25));
  const adapt = button(zh.fit, zh.fit, () => reset(true));
  const actual = button(zh.actual, zh.actual, () => reset(false));
  function draw() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    if (!w || !h) return;
    if (fit) zoom = fitRatio();
    x = limit(x, width * zoom, w);
    y = limit(y, height * zoom, h);
    Object.assign(copy.style, {
      maxWidth: "none",
      width: width * zoom + "px",
      height: height * zoom + "px",
      left: (w - width * zoom) / 2 + x + "px",
      top: (h - height * zoom) / 2 + y + "px",
    });
    percent.textContent = zoom < 0.005 ? "<1%" : Math.round(zoom * 100) + "%";
    zoomOut.disabled = zoom <= minimum();
    zoomIn.disabled = zoom >= 8;
    adapt.setAttribute("aria-pressed", String(fit));
    actual.setAttribute("aria-pressed", String(!fit && zoom === 1));
  }
  function scale(factor: number, px = 0, py = 0) {
    const floor = Math.min(zoom, minimum());
    const target = zoom * factor;
    const next = Math.abs(target - 1) <= Number.EPSILON
      ? 1
      : target <= floor + Number.EPSILON
        ? floor
        : Math.min(8, target);
    if (next === zoom) return;
    fit = next === fitRatio();
    x = px - ((px - x) * next) / zoom;
    y = py - ((py - y) * next) / zoom;
    zoom = next;
    draw();
  }
  function reset(toFit: boolean) {
    fit = toFit;
    zoom = 1;
    x = y = 0;
    draw();
  }
  function canvasToPng(canvas: HTMLCanvasElement) {
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error("empty"))),
        "image/png",
      ),
    );
  }
  async function png(onCorsBlocked?: () => void) {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(
      isImage ? 1 : 2,
      8192 / Math.max(width, height),
      Math.sqrt(24000000 / (width * height)),
    );
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const ctx = canvas.getContext("2d")!;
    if (isImage) {
      ctx.drawImage(svg, 0, 0, canvas.width, canvas.height);
      try {
        return await canvasToPng(canvas);
      } catch (err) {
        const src = svg.currentSrc || svg.src;
        if (!/^https?:/i.test(src)) throw err;
        const loadCors = async (url: string) => {
          const remote = new Image();
          remote.crossOrigin = "anonymous";
          if (svg.referrerPolicy) remote.referrerPolicy = svg.referrerPolicy;
          remote.src = url;
          await remote.decode();
          const clean = document.createElement("canvas");
          clean.width = canvas.width;
          clean.height = canvas.height;
          clean.getContext("2d")!.drawImage(remote, 0, 0, clean.width, clean.height);
          return canvasToPng(clean);
        };
        try {
          return await loadCors(src);
        } catch {
          try {
            const bust = new URL(src);
            bust.searchParams.set("_cors", String(Date.now()));
            return await loadCors(bust.toString());
          } catch {
            onCorsBlocked?.();
            throw err;
          }
        }
      }
    } else {
      const image = new Image();
      const clone = svg.cloneNode(true) as SVGSVGElement;
      const theme = getComputedStyle(svg);
      if (svg.classList.contains("pele")) {
        for (const name of [
          "bg",
          "fg",
          "muted",
          "line",
          "surface",
          "surface-alt",
          "border",
          "accent",
          "radius",
          "decision",
          ...Array.from({ length: 8 }, (_, i) => "series-" + (i + 1)),
        ]) {
          const key = "--pele-" + name;
          clone.style.setProperty(key, theme.getPropertyValue(key));
        }
      }
      clone.setAttribute("width", String(width));
      clone.setAttribute("height", String(height));
      image.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
      await image.decode();
      ctx.fillStyle = theme.getPropertyValue("--pele-bg").trim() || "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvasToPng(canvas);
    }
  }
  function report(text: string) {
    const status = document.createElement("output");
    status.textContent = text;
    status.style.bottom = "62px";
    dialog.append(status);
    setTimeout(() => status.remove(), 2200);
  }
  async function exportImage(copy: boolean) {
    let corsBlocked = false;
    const markCors = () => {
      corsBlocked = true;
    };
    try {
      if (copy) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": png(markCors) }),
        ]);
        report(tr("图片已复制"));
      } else {
        const blob = await png(markCors);
        const data = await new Promise<string>((ok, bad) => {
          const reader = new FileReader();
          reader.onerror = bad;
          reader.onload = () => ok(String(reader.result).split(",")[1]);
          reader.readAsDataURL(blob);
        });
        if (await invoke("save_png", { data })) report(tr("图片已保存"));
      }
    } catch {
      report(
        corsBlocked
          ? tr("该远程图片受源站跨域限制，无法直接导出。")
          : tr("无法导出图片，请检查图片来源与权限。"),
      );
    }
  }
  for (const [control, key] of [
    [zoomOut, "-"], [zoomIn, "+"], [adapt, "0"], [actual, "1"],
  ] as const) {
    control.title += " (" + key + ")";
    control.setAttribute("aria-keyshortcuts", key === "+" ? "Shift+=" : key);
  }
  bar.append(
    zoomOut,
    percent,
    zoomIn,
    adapt,
    actual,
    button(tr("复制图片"), tr("复制"), () => void exportImage(true)),
    button(tr("另存为 PNG"), tr("另存为"), () => void exportImage(false)),
    button(zh.close, "×", () => dialog.close()),
  );
  // Panning stays available when keyboard focus is on a toolbar button.
  dialog.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    switch (event.key) {
      case "ArrowLeft":
        x += 60;
        break;
      case "ArrowRight":
        x -= 60;
        break;
      case "ArrowUp":
        y += 60;
        break;
      case "ArrowDown":
        y -= 60;
        break;
      case "+":
      case "=":
        scale(1.25);
        break;
      case "-":
        scale(0.8);
        break;
      case "1":
        reset(false);
        break;
      case "0":
        reset(true);
        break;
      default:
        return;
    }
    event.preventDefault();
    draw();
  });
  stage.ondblclick = (event) => {
    if (!fit || zoom === 1) return reset(!fit);
    const r = stage.getBoundingClientRect();
    scale(
      1 / zoom,
      event.clientX - r.left - r.width / 2,
      event.clientY - r.top - r.height / 2,
    );
  };
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      scale(
        Math.exp(-Math.max(-250, Math.min(250, e.deltaY * unit)) * 0.002),
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      );
    },
    { passive: false },
  );
  let startX = 0,
    startY = 0;
  stage.onpointerdown = (e) => {
    if (e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    startX = e.clientX - x;
    startY = e.clientY - y;
  };
  stage.onpointermove = (e) => {
    if (!stage.hasPointerCapture(e.pointerId)) return;
    x = e.clientX - startX;
    y = e.clientY - startY;
    draw();
  };
  const observer = new ResizeObserver(draw);
  dialog.onclose = () => {
    observer.disconnect();
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  };
  dialog.showModal();
  observer.observe(stage);
  draw();
}
