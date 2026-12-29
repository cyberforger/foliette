// Run with node tests/file-navigation.cjs.
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const file = require.resolve("../src/file-navigation.ts");
const moduleText = ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const api = {};
new Function("exports", moduleText)(api);
const { groupFiles, visibleFiles, fileStep } = api;
const dirs = Array.from({length: 6}, (_, i) => Array(i + 1).fill("D").join("\\"));
const deep = dirs[5] + "\\Last.md";
const groups = groupFiles([
  ["10.md",false],["2.md",false],["B\\Same.md",false],["A\\Same.md",false],
  ["B",true],["A",true], ...dirs.map(d => [d,true]), [deep,false],
]);
const expanded = new Set();
const rows = (term = "") => visibleFiles(groups, expanded, term);
const step = (i, k) => fileStep(rows(), i, expanded, k);
assert.deepEqual(rows().map(r=>r[0]), ["A","B","D","2.md","10.md"]);
assert.equal(step(0,"ArrowUp"), "filter");
assert.equal(step(4,"ArrowDown"), 4);
assert.equal(step(4,"Home"), 0);
assert.equal(step(1,"End"), 4);
assert.equal(step(1,"ArrowLeft"), 1);
assert.equal(step(1,"ArrowDown"), 2);
assert.equal(step(1,"ArrowUp"), 0);
for (const [i,d] of dirs.entries()) {
  assert.equal(step(i+2,"ArrowRight"), "toggle");
  expanded.add(d);
  assert.equal(step(i+2,"ArrowRight"), i+3);
  assert.equal(step(i+2,"ArrowLeft"), "toggle");
}
assert.deepEqual(rows()[8], [deep,false,6]);
assert.equal(step(8,"ArrowLeft"),7);
assert.equal(step(8,"ArrowRight"),8);
assert.equal(step(8,"Enter"),undefined);
assert.equal(step(8,"Tab"),undefined);
const matches = rows("same");
assert.deepEqual(matches, [["A\\Same.md",false,0],["B\\Same.md",false,0]]);
assert.equal(fileStep(matches,1,expanded,"ArrowLeft"),1);
assert.deepEqual(rows("no-match"),[]);
assert.equal(rows()[8][0],deep);
expanded.delete(dirs[0]);
assert.equal(rows().length,5);
assert.equal(step(8,"ArrowUp"),undefined);
console.log("PASS: folder order, visible navigation, six levels, filter, duplicate paths, boundaries");
