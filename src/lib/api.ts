import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { writeText, readText } from "@tauri-apps/plugin-clipboard-manager";

export type Kind = "credential" | "note" | "code" | "image" | "video" | "audio" | "pdf" | "document" | "other";

export interface Item {
  rel: string; name: string; ext: string; kind: Kind; size: number; modified: number; created: number;
  title: string; description: string; tags: string[]; favorite: boolean; added: number; lastOpened: number; snippet: string;
}
export interface Changes { added: string[]; removed: string[]; renamed: [string, string][] }
export interface ScanResult { items: Item[]; folders: string[]; changes: Changes; recovered: string | null; totalBytes: number }
export interface MetaIn { title: string; description: string; tags: string[]; favorite: boolean }
export interface TrashInfo { id: string; rel: string; name: string; isDir: boolean; deletedAt: number }
export interface Settings {
  hasPassword?: boolean; theme?: "ivory" | "lavender" | "sage" | "night"; autoLockMinutes?: number;
  view?: "grid" | "list" | "activity"; defaultDestination?: string; lastDestination?: string;
  defaultCategory?: "auto" | "text" | "credential" | "code"; recentFolders?: string[];
}

export const api = {
  getRoot: () => invoke<string | null>("get_root"),
  setRoot: (path: string) => invoke<string>("set_root", { path }),
  scan: () => invoke<ScanResult>("scan"),
  rebuildIndex: () => invoke<ScanResult>("rebuild_index"),
  createFolder: (parent: string, name: string) => invoke<string>("create_folder", { parent, name }),
  renamePath: (rel: string, newName: string) => invoke<string>("rename_path", { rel, newName }),
  movePath: (rel: string, dest: string) => invoke<string>("move_path", { rel, dest }),
  copyPath: (rel: string, dest: string) => invoke<string>("copy_path", { rel, dest }),
  trash: (rel: string) => invoke<string>("trash_path", { rel }),
  listTrash: () => invoke<TrashInfo[]>("list_trash"),
  restoreTrash: (id: string) => invoke<string>("restore_trash", { id }),
  purgeTrash: (id: string) => invoke<void>("purge_trash", { id }),
  saveText: (folder: string, filename: string, content: string, meta: MetaIn) =>
    invoke<string>("save_text", { folder, filename, content, meta }),
  saveBytes: (folder: string, filename: string, bytes: Uint8Array, meta: MetaIn) =>
    invoke<string>("save_bytes", bytes, {
      headers: {
        "x-folder": encodeURIComponent(folder),
        "x-filename": encodeURIComponent(filename),
        "x-meta": encodeURIComponent(JSON.stringify(meta)),
      },
    }),
  importFile: (src: string, folder: string, meta: MetaIn) => invoke<string>("import_file", { src, folder, meta }),
  readText: (rel: string) => invoke<string>("read_text", { rel }),
  writeText: (rel: string, content: string) => invoke<void>("write_text", { rel, content }),
  setMeta: (rel: string, patch: Partial<Pick<MetaIn, "title" | "description" | "tags" | "favorite">>) =>
    invoke<void>("set_meta", { rel, patch }),
  touchOpened: (rel: string) => invoke<void>("touch_opened", { rel }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (patch: Settings) => invoke<Settings>("save_settings", { patch }),
  setPassword: (nw: string, old: string) => invoke<void>("set_password", { new: nw, old }),
  verifyPassword: (password: string) => invoke<boolean>("verify_password", { password }),
  exportMetadata: (dest: string) => invoke<void>("export_metadata", { dest }),
  open: (rel: string) => invoke<void>("open_path", { rel }),
  reveal: (rel: string) => invoke<void>("reveal_path", { rel }),
};

export const assetUrl = (root: string, rel: string) => convertFileSrc(`${root}/${rel}`);

export async function copyText(text: string, clearAfterMs = 0) {
  try {
    await writeText(text);
  } catch {
    await navigator.clipboard.writeText(text);
  }
  if (clearAfterMs > 0) {
    setTimeout(async () => {
      try {
        if ((await readText()) === text) await writeText("");
      } catch { /* clipboard unavailable: nothing to clear */ }
    }, clearAfterMs);
  }
}

export const errMsg = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
