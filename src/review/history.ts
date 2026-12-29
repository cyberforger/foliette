import type { Tab } from "../Tabs";
import { type Item, sameItem } from "./store";
type Action = { id: string; before?: Item; after?: Item; at: number };
type History = { undo: Action[]; redo: Action[] };
const sessions = new WeakMap<Tab, History>();
export function historyFor(tab: Tab) {
  let history = sessions.get(tab);
  if (!history) {
    history = { undo: [], redo: [] };
    sessions.set(tab, history);
  }
  return history;
}
export function logAction(tab: Tab, base: Item[], items: Item[]) {
  const previous = new Map(base.map((i) => [i.id, i]));
  const updated = new Map(items.map((i) => [i.id, i]));
  const id =
    items.find((i) => previous.get(i.id) !== i)?.id ??
    base.find((i) => !updated.has(i.id))?.id;
  if (!id) return;
  const history = historyFor(tab);
  history.undo.push({
    id,
    before: previous.get(id),
    after: updated.get(id),
    at: (updated.has(id) ? items : base).findIndex((t) => t.id === id),
  });
  if (history.undo.length > 200) history.undo.shift();
  history.redo.length = 0;
}
export function replay(items: Item[], action: Action, redo: boolean) {
  const current = items.find((i) => i.id === action.id);
  if (!sameItem(current, redo ? action.before : action.after)) return;
  const next = redo ? action.after : action.before;
  const result = items.slice();
  if (current && next) result[result.indexOf(current)] = next;
  else if (current) result.splice(result.indexOf(current), 1);
  else if (next) result.splice(action.at, 0, next);
  return result;
}
