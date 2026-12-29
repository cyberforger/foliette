// Run with node tests/find-selection.cjs. Render the real Find component against
// a one-text-node document without starting a browser or using the clipboard.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

for (const ext of [".ts", ".tsx"]) {
  require.extensions[ext] = (mod, file) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    });
    mod._compile(outputText, file);
  };
}
global.localStorage = { getItem: () => "zh-CN" };
global.NodeFilter = { SHOW_TEXT: 4 };
global.document = {
  documentElement: {},
  createTreeWalker(root) {
    let node = { data: root.text };
    return { nextNode: () => { const n = node; node = null; return n; } };
  },
  createRange: () => ({ setStart() {}, setEnd() {} }),
};
const { Find } = require("../src/Find.tsx");
function render(selection, text, scope = "text") {
  global.getSelection = () => selection;
  return renderToStaticMarkup(React.createElement(Find, {
    scope, root: { text, querySelectorAll: () => [] }, folder: "",
  }));
}
const pair = "FIRST_TWO\nLAST_TWO";
const joined = "FIRST_TWOLAST_TWO";
const view = render(pair, pair + "\n" + joined);
assert.match(view, /<textarea[^>]*rows="2"[^>]*>FIRST_TWO\nLAST_TWO<\/textarea>/);
assert.match(view, /<small>1 \/ 1<\/small>/);
assert.match(render(pair, joined), /<small>0 \/ 0<\/small>/);
const blanks = "甲\n\n\n\n乙";
assert.match(render(blanks, blanks), /rows="4"[^>]*>甲\n\n\n\n乙<\/textarea>/);
assert.match(render(joined, joined), /<input[^>]*value="FIRST_TWOLAST_TWO"/);
for (const scope of ["quick", "folder"]) {
  assert.match(render(pair, pair, scope), /<input[^>]*value=""/);
}
console.log("PASS multiline, exact count, joined negative, blank lines, single-line, quick and folder");
