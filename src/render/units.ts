// Keep the original text nodes' content intact for copying and review offsets.
export function bindUnits(root: DocumentFragment) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (
      !node.parentElement?.closest("pre,code,.katex,svg,math") &&
      /\d /.test(node.data)
    )
      texts.push(node);
  }
  for (const node of texts) {
    const pattern =
      /\d+(?:\.\d+)? (?:°[CF]|℃|km\/h|m\/s|km|cm|mm|kg|ms|kn|MHz|GHz|MiB|MB|GB|m|s|h|秒|分钟|小时|米)(?![a-zA-Z])/g;
    const parts = document.createDocumentFragment();
    let start = 0;
    for (const match of node.data.matchAll(pattern)) {
      const unit = document.createElement("span");
      unit.className = "quantity";
      unit.textContent = match[0];
      parts.append(node.data.slice(start, match.index), unit);
      start = match.index + match[0].length;
    }
    if (start) {
      parts.append(node.data.slice(start));
      node.replaceWith(parts);
    }
  }
}
