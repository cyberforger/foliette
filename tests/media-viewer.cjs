// Component test with a minimal DOM. No application window, file picker or clipboard.
const assert = require("node:assert/strict");
const ts = require("typescript");
require.extensions[".ts"] = (mod, file) => {
  mod._compile(ts.transpileModule(require("node:fs").readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, file);
};
let dialog, resize;
class Element {
  children = [];
  style = {};
  attributes = {};
  events = {};
  classList = new Set();
  clientWidth = 500;
  clientHeight = 340;
  isConnected = true;
  constructor() {
    this.classList.contains = this.classList.has;
    this.classList.remove = this.classList.delete;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setAttribute(k, v) { this.attributes[k] = v; }
  removeAttribute(k) { delete this.attributes[k]; }
  append(...children) { this.children.push(...children); }
  addEventListener(k, fn) { this.events[k] = fn; }
  key(key, extra = {}) {
    let used = false;
    this.events.keydown({ key, target: this, preventDefault() { used = true; }, ...extra });
    return used;
  }
  click() { (this.onclick || this.events.click)(); }
  cloneNode() { return new Element(); }
  closest() { return this.link; }
  showModal() { dialog = this; }
  close() { this.onclose(); }
  remove() { dialog = null; }
  focus(options) { this.focused = options; }
  setPointerCapture(id) { this.id = id; }
  hasPointerCapture(id) { return id === this.id; }
}
global.document = { documentElement: {}, body: new Element(),
  createElement: () => new Element(), querySelector: () => dialog };
global.localStorage = { getItem: () => "zh-CN" };
global.HTMLImageElement = class extends Element {
  naturalWidth = 12000;
  naturalHeight = 6000;
  alt = "夜航";
};
global.ResizeObserver = class {
  constructor(fn) { resize = fn; }
  observe() {}
  disconnect() { resize = null; }
};
const { enableImageView, enableDiagramView } = require("../src/render/viewer.ts");
for (const skip of [{ link: true }, { naturalWidth: 0 }]) {
  const node = Object.assign(new HTMLImageElement(), skip);
  enableImageView(node);
  assert.equal(node.tabIndex, undefined);
}
const num = parseFloat;
for (const image of [false, true]) {
  const trigger = image ? new HTMLImageElement() : new Element();
  if (image) enableImageView(trigger);
  else enableDiagramView(trigger, Object.assign(new Element(), {
    viewBox: { baseVal: { width: 12000, height: 6000 } },
  }));
  assert.equal(trigger.tabIndex, 0);
  assert.equal(trigger.attributes["aria-haspopup"], "dialog");
  assert(!trigger.key("Enter", { ctrlKey: true }));
  assert(trigger.key(image ? " " : "Enter"));
  const [stage, bar] = dialog.children;
  const style = stage.children[0].style;
  assert.equal(num(style.width), image ? 464 : 12000);
  assert(!dialog.key("+", { ctrlKey: true }));
  assert(!dialog.key("0", { isComposing: true }));
  dialog.key("0");
  assert.equal(num(style.width), 464);
  dialog.key("+");
  dialog.key("-");
  assert(Math.abs(num(style.width) - 464) < 0.01);
  assert(bar.children[0].disabled);
  stage.clientWidth = 740;
  dialog.key("0");
  stage.clientWidth = 500;
  resize();
  assert.equal(num(style.width), 464);
  stage.ondblclick({clientX:250,clientY:170});
  assert.equal(num(style.width), 12000);
  const left = num(style.left);
  dialog.key("ArrowRight");
  assert.equal(num(style.left), left - 60);
  stage.onpointerdown({ button:0, pointerId:1, clientX:100, clientY:80 });
  stage.onpointermove({ pointerId:1, clientX:160, clientY:80 });
  assert.equal(num(style.left), left);
  stage.events.wheel({preventDefault(){},clientX:350,clientY:170,deltaY:-3,deltaMode:1});
  assert(num(style.width) > 12000);
  assert(Math.abs((350-num(style.left))/num(style.width)-(350-left)/12000)<1e-8);
  dialog.key("1");
  assert.equal(num(style.width),12000);
  assert.equal(num(style.left),left);
  bar.children.at(-1).click();
  assert.equal(resize,null);
  assert.deepEqual(trigger.focused,{preventScroll:true});
}
const icon = Object.assign(new HTMLImageElement(), { naturalWidth:20, naturalHeight:10 });
enableImageView(icon);
icon.click();
assert.equal(dialog.children[0].children[0].style.width,"20px");
dialog.close();
console.log("PASS image and SVG interactions, focus, resize, zoom, pointer anchor, exclusions");
