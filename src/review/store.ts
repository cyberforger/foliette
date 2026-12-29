import { invoke } from "@tauri-apps/api/core";
import type { ReviewAnchor } from "./anchors";

export const colors = ["yellow", "green", "blue", "purple"] as const;
export type Color = (typeof colors)[number];
export interface Item {
  id: string;
  anchor: ReviewAnchor;
  createdAt: string;
  updatedAt: string;
  author?: string;
  kind: "comment" | "highlight";
  body?: string;
  resolved?: boolean;
  color?: Color;
}
export type FileData = { version: 1; items: Item[] };
export function parse(raw: string | null): FileData {
  if (raw === null) return { version: 1, items: [] };
  const file = JSON.parse(raw.replace(/^\uFEFF/, ""));
  const ids = new Set();
  if (file.version !== 1 || !Array.isArray(file.items)) throw Error();
  for (const item of file.items) {
    const a = item.anchor;
    if (
      typeof item.id !== "string" ||
      !item.id ||
      ids.has(item.id) ||
      typeof a.exact !== "string" ||
      !a.exact.trim() ||
      !Number.isSafeInteger(a.start) ||
      a.start < 0 ||
      a.end !== a.start + a.exact.length ||
      typeof a.prefix !== "string" ||
      typeof a.suffix !== "string" ||
      !Array.isArray(a.headingPath) ||
      a.headingPath.some((v: unknown) => typeof v !== "string") ||
      (item.author != null && typeof item.author !== "string") ||
      !Number.isFinite(Date.parse(item.createdAt)) ||
      !Number.isFinite(Date.parse(item.updatedAt)) ||
      !(
        (item.kind === "comment" &&
          typeof item.body === "string" &&
          item.body.trim() &&
          typeof item.resolved === "boolean") ||
        (item.kind === "highlight" && colors.includes(item.color))
      )
    )
      throw Error();
    ids.add(item.id);
  }
  return file;
}
export const sidecar = (
  document: string,
  expected: string | null = null,
  next: string | null = null,
) => invoke<string | null>("reviews", { document, expected, next });

export function sameItem(a?: Item, b?: Item) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Each UI action affects exactly one ID. Retry only when that ID is untouched.
export async function commit(
  path: string,
  expected: string | null,
  base: FileData,
  items: Item[],
  strict = false,
) {
  const before = new Map(base.items.map((i) => [i.id, i]));
  const after = new Map(items.map((i) => [i.id, i]));
  const changes = [...new Set([...before.keys(), ...after.keys()])].filter(
    (id) => before.get(id) !== after.get(id),
  );
  if (changes.length !== 1) throw "changed";
  const id = changes[0];
  const replacement = after.get(id);
  let value = { ...base, items };
  for (let attempt = 0; attempt < 4; attempt++) {
    const next = JSON.stringify(value, null, 2) + "\n";
    try {
      await sidecar(path, expected, next);
      return { value, raw: value.items.length ? next : null };
    } catch (e) {
      if (e !== "changed" || strict || attempt === 3) throw e;
      expected = await sidecar(path);
      let latest: FileData;
      try {
        latest = parse(expected);
      } catch {
        throw "invalid";
      }
      if (
        !sameItem(
          before.get(id),
          latest.items.find((i) => i.id === id),
        )
      )
        throw "changed";
      value = {
        ...latest,
        items: !replacement
          ? latest.items.filter((i) => i.id !== id)
          : before.has(id)
            ? latest.items.map((i) => (i.id === id ? replacement : i))
            : [replacement, ...latest.items],
      };
    }
  }
  throw "changed";
}
