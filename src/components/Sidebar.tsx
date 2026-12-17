import {
  Archive, ChevronDown, ChevronRight, Clock, Code, FileText, Film, Folder, FolderPlus, Image as ImageIcon, KeyRound, Layers,
  LayoutDashboard, Library, Lock, Music, Paperclip, Pencil, Settings as SettingsIcon, Star, StickyNote, Trash2, Zap,
} from "lucide-react";
import { useState } from "react";
import type { ReactElement } from "react";
import { baseName, cx, TOP_FOLDERS } from "../lib/util";
import { ContextMenu, IconBtn } from "./ui";
import type { MenuItem } from "./ui";
import { DND_MIME } from "./Workspace";
import type { Route } from "./Workspace";

const FOLDER_ICON: Record<string, ReactElement> = {
  Credentials: <KeyRound size={15} />, Documents: <FileText size={15} />, Images: <ImageIcon size={15} />, Videos: <Film size={15} />,
  Audio: <Music size={15} />, Notes: <StickyNote size={15} />, "Code Snippets": <Code size={15} />, Attachments: <Paperclip size={15} />,
  "Custom Collections": <Layers size={15} />,
};
const ORDER = ["Credentials", "Documents", "Images", "Videos", "Audio", "Notes", "Code Snippets", "Attachments", "Custom Collections"];

interface Props {
  route: Route;
  go: (r: Route) => void;
  folders: string[];
  rootName: string;
  status: "ok" | "err";
  hasPassword: boolean;
  onCapture: () => void;
  onLock: () => void;
  act: {
    newFolder: (parent: string) => void;
    renameFolder: (rel: string) => void;
    deleteFolder: (rel: string) => void;
    dropMove: (rels: string[], dest: string) => void;
  };
}

export function Sidebar({ route, go, folders, rootName, status, hasPassword, onCapture, onLock, act }: Props) {
  const [open, setOpen] = useState<Set<string>>(new Set(["Custom Collections"]));
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const toggle = (rel: string) => setOpen((s) => { const n = new Set(s); n.has(rel) ? n.delete(rel) : n.add(rel); return n; });
  const kids = (rel: string) => folders.filter((f) => f.startsWith(rel + "/") && !f.slice(rel.length + 1).includes("/"));
  const topExtra = folders.filter((f) => !f.includes("/") && !TOP_FOLDERS.includes(f));
  const isActive = (t: Route["t"]) => route.t === t;

  const NavBtn = ({ t, label, icon, onClick }: { t?: Route["t"]; label: string; icon: ReactElement; onClick: () => void }) => (
    <button onClick={onClick} className={cx("no-drag flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition", t && isActive(t) ? "bg-lav text-ink font-medium" : "text-ink/80 hover:bg-lav/50")}>
      <span className={cx(t && isActive(t) ? "text-lav-d" : "text-mute")}>{icon}</span>{label}
    </button>
  );

  const folderRow = (rel: string, depth: number): ReactElement => {
    const children = kids(rel);
    const active = route.t === "folder" && route.rel === rel;
    const isOpen = open.has(rel);
    const builtIn = !rel.includes("/") && TOP_FOLDERS.includes(rel);
    return (
      <div key={rel}>
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, items: [
              { label: "New folder inside…", icon: <FolderPlus size={14} />, onClick: () => act.newFolder(rel) },
              { label: "Rename…", icon: <Pencil size={14} />, onClick: () => act.renameFolder(rel), disabled: builtIn },
              { label: "Delete…", icon: <Trash2 size={14} />, danger: true, onClick: () => act.deleteFolder(rel), disabled: builtIn },
            ] });
          }}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_MIME)) { e.preventDefault(); setOver(rel); } }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => { e.preventDefault(); setOver(null); const raw = e.dataTransfer.getData(DND_MIME); if (raw) act.dropMove(JSON.parse(raw), rel); }}
          style={{ paddingLeft: 6 + depth * 14 }}
          className={cx("no-drag group flex items-center rounded-xl pr-1 transition", active ? "bg-lav font-medium" : "hover:bg-lav/50", over === rel && "ring-2 ring-lav-d")}>
          <button className="grid h-6 w-5 place-items-center text-mute" aria-label={isOpen ? "Collapse" : "Expand"} onClick={() => toggle(rel)}>
            {children.length ? (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : null}
          </button>
          <button onClick={() => go({ t: "folder", rel })} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left">
            <span className={active ? "text-lav-d" : "text-mute"}>{depth === 0 && FOLDER_ICON[rel] ? FOLDER_ICON[rel] : <Folder size={15} />}</span>
            <span className="truncate">{baseName(rel)}</span>
          </button>
          {rel === "Custom Collections" && (
            <IconBtn label="New folder" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => act.newFolder(rel)}><FolderPlus size={13} /></IconBtn>
          )}
        </div>
        {isOpen && children.map((c) => folderRow(c, depth + 1))}
      </div>
    );
  };

  return (
    <aside className="flex h-full w-[250px] shrink-0 flex-col bg-side">
      <div className="drag-region flex h-14 items-end px-4 pb-2 pl-[84px]">
        <div className="flex items-center gap-2 font-serif text-[17px]">
          <span className="grid h-6 w-6 place-items-center rounded-lg bg-lav-d text-white"><Archive size={13} /></span> Personal Vault
        </div>
      </div>
      <nav className="min-h-0 flex-1 space-y-0.5 overflow-auto px-3 py-2" aria-label="Sidebar">
        <NavBtn t="dashboard" label="Dashboard" icon={<LayoutDashboard size={15} />} onClick={() => go({ t: "dashboard" })} />
        <NavBtn t="all" label="All Items" icon={<Library size={15} />} onClick={() => go({ t: "all" })} />
        <button onClick={onCapture} className="no-drag flex w-full items-center gap-2.5 rounded-xl bg-lav-d/90 px-2.5 py-1.5 text-left font-medium text-white shadow-soft hover:brightness-105">
          <Zap size={15} /> Quick Capture <span className="ml-auto text-[11px] opacity-70">⌘N</span>
        </button>
        <NavBtn t="recent" label="Recent" icon={<Clock size={15} />} onClick={() => go({ t: "recent" })} />
        <NavBtn t="favorites" label="Favorites" icon={<Star size={15} />} onClick={() => go({ t: "favorites" })} />
        <div className="px-2.5 pb-1 pt-4 text-xs font-medium text-mute">Folders</div>
        {ORDER.filter((f) => folders.includes(f)).map((f) => folderRow(f, 0))}
        {topExtra.map((f) => folderRow(f, 0))}
      </nav>
      <div className="space-y-0.5 border-t border-line/70 px-3 pt-2">
        <NavBtn t="trash" label="Trash" icon={<Trash2 size={15} />} onClick={() => go({ t: "trash" })} />
        <NavBtn t="settings" label="Settings" icon={<SettingsIcon size={15} />} onClick={() => go({ t: "settings" })} />
        {hasPassword && <NavBtn label="Lock vault" icon={<Lock size={15} />} onClick={onLock} />}
      </div>
      <div className="m-3 rounded-xl bg-panel p-2.5 text-xs shadow-soft">
        <div className="flex items-center gap-2">
          <span className={cx("h-2 w-2 rounded-full", status === "ok" ? "bg-sage-d" : "bg-rose-d")} />
          <span className="font-medium">{status === "ok" ? "Connected" : "Folder unavailable"}</span>
        </div>
        <div className="mt-0.5 truncate text-mute" title={rootName}>{rootName}</div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  );
}
