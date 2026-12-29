export type Entry = [string, boolean];
const collator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});
export const leaf = (s: string) => s.slice(s.lastIndexOf("\\") + 1);
export const parent = (s: string) => s.substring(0, s.lastIndexOf("\\"));

export type FileRow = [link: string, directory: boolean, depth: number];

export function groupFiles(entries: Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = parent(entry[0]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }
  for (const rows of groups.values())
    rows.sort(
      ([a, d], [b, e]) =>
        Number(e) - Number(d) || collator.compare(leaf(a), leaf(b)),
    );
  return groups;
}

export function visibleFiles(
  groups: Map<string, Entry[]>,
  expanded: ReadonlySet<string>,
  term: string,
) {
  const rows: FileRow[] = [];
  function visit(folder: string, depth: number) {
    for (const [link, dir] of groups.get(folder) ?? []) {
      rows.push([link, dir, depth]);
      if (dir && expanded.has(link)) visit(link, depth + 1);
    }
  }
  if (term) {
    for (const group of groups.values())
      for (const [link, dir] of group)
        if (!dir && leaf(link).toLowerCase().includes(term))
          rows.push([link, false, 0]);
    rows.sort(
      (a, b) => collator.compare(leaf(a[0]), leaf(b[0])) || collator.compare(a[0], b[0]),
    );
  } else visit("", 0);
  return rows;
}

export function fileStep(
  rows: FileRow[],
  index: number,
  expanded: ReadonlySet<string>,
  key: string,
): number | "toggle" | "filter" | undefined {
  if (index < 0 || index >= rows.length) return;
  const [link, directory, depth] = rows[index];
  switch (key) {
    case "Home": return 0;
    case "End": return rows.length - 1;
    case "ArrowDown": return Math.min(index + 1, rows.length - 1);
    case "ArrowUp": return index === 0 ? "filter" : index - 1;
    case "ArrowRight":
      if (directory && !expanded.has(link)) return "toggle";
      return directory && rows[index + 1]?.[2] > depth ? index + 1 : index;
    case "ArrowLeft":
      if (directory && expanded.has(link)) return "toggle";
      for (let i = index - 1; i >= 0; i--)
        if (rows[i][2] < depth) return i;
      return index;
  }
}
