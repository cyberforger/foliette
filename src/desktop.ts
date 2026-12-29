import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
export const desktop = isTauri() ? getCurrentWindow() : null;
export const onChange = (fn: (body: boolean) => void) =>
  listen<boolean>("document-change", (e) => fn(e.payload));
export const watchDoc = () => invoke<void>("watch_doc");
export const refreshDoc = () => invoke<string>("refresh_doc");
export const onDrop = (fn: () => void) => listen("document-drop", fn);
export const openDoc = (mode: string, link: string) =>
  invoke<[string, string] | null>("open_doc", { mode, link });
export const loadImage = (link: string) =>
  invoke<string>("image_data", { link });
export const external = (link: string) => invoke("external", { link });
