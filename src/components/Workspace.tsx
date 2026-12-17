import {
  ArrowDownAZ, ArrowUpAZ, ChevronRight, Copy, CopyPlus, ExternalLink, Eye, FolderInput, FolderOpen, FolderPlus, FolderSearch,
  LayoutGrid, List as ListIcon, Pencil, Search as SearchIcon, SlidersHorizontal, Star, Trash2, History,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { assetUrl } from "../lib/api";
import type { Item, Kind, Settings } from "../lib/api";
import {
  KIND_LABEL, TOP_FOLDERS, baseName, cx, dayLabel, displayName, folderOf, formatBytes, formatDate, relTime, searchItems,
} from "../lib/util";
import { KIND_TONE, KindIcon } from "./icons";
import { Button, ContextMenu, Empty, IconBtn, Select } from "./ui";
import type { MenuItem } from "./ui";

export type Route =
  | { t: "dashboard" } | { t: "all" } | { t: "recent" } | { t: "favorites" } | { t: "trash" } | { t: "settings" }
  | { t: "folder"; rel: string };

export const DND_MIME = "application/x-vault-items";
type Sort = "name" | "added" | "modified" | "size" | "kind";
type View = NonNullable<Settings["view"]>;

interface Props {
  route: Route;
  items: Item[];
  folders: string[];
  root: string;
  query: string;
  onQuery: (q: string) => void;
  view: View;
  onView: (v: View) => void;
  go: (r: Route) => void;
  open: (i: Item) => void;
  selection: Set<string>;
  setSelection: (s: Set<string>) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  act: {
    newFolder: (parent: string) => void;
    renameFolder: (rel: string) => void;
    deleteFolder: (rel: string) => void;
    renameItem: (i: Item) => void;
    deleteItems: (rels: string[]) => void;
    moveItems: (rels: string[], mode: "move" | "copy") => void;
    dropMove: (rels: string[], dest: string) => void;
    favorite: (rels: string[], v: boolean) => void;
    reveal: (rel: string) => void;
    openExternal: (rel: string) => void;
    copyPath: (rel: string) => void;
  };
}

const sinceMs = (k: string) => ({ today: 864e5, week: 7 * 864e5, month: 30 * 864e5 } as Record<string, number>)[k] ?? 0;

export function Workspace(p: Props) {
  const { route, items, folders, query } = p;
  const [sort, setSort] = useState<Sort>("modified");
  const [asc, setAsc] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [fKind, setFKind] = useState<"" | Kind>("");
  const [fFolder, setFFolder] = useState("");
  const [fFav, setFFav] = useState(false);
  const [fAdded, setFAdded] = useState("");
  const [fMod, setFMod] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const lastClicked = useRef<string | null>(null);

  const searching = query.trim().length > 0;
  const folderRel = route.t === "folder" ? route.rel : "";
  const filtersActive = !!(fKind || fFolder || fFav || fAdded || fMod);

  const scoped = useMemo(() => {
    let list = items;
    if (searching) list = searchItems(list, query);
    else if (route.t === "favorites") list = list.filter((i) => i.favorite);
    else if (route.t === "folder") list = list.filter((i) => folderOf(i.rel) === folderRel);
    else if (route.t === "recent") list = list.slice().sort((a, b) => b.added - a.added).slice(0, 200);
    if (fKind) list = list.filter((i) => i.kind === fKind);
    if (fFolder) list = list.filter((i) => i.rel.split("/")[0] === fFolder);
    if (fFav) list = list.filter((i) => i.favorite);
    if (fAdded) list = list.filter((i) => Date.now() - i.added < sinceMs(fAdded));
    if (fMod) list = list.filter((i) => Date.now() - i.modified < sinceMs(fMod));
    return list;
  }, [items, searching, query, route, folderRel, fKind, fFolder, fFav, fAdded, fMod]);

  const sorted = useMemo(() => {
    if (searching && sort === "modified" && !asc) return scoped; // keep relevance order
    const d = asc ? 1 : -1;
    const by: Record<Sort, (a: Item, b: Item) => number> = {
      name: (a, b) => displayName(a).localeCompare(displayName(b), undefined, { numeric: true }) * d,
      added: (a, b) => (a.added - b.added) * d,
      modified: (a, b) => (a.modified - b.modified) * d,
      size: (a, b) => (a.size - b.size) * d,
      kind: (a, b) => a.kind.localeCompare(b.kind) * d,
    };
    return scoped.slice().sort(by[sort]);
  }, [scoped, sort, asc, searching]);

  const subfolders = useMemo(() => {
    if (searching || route.t !== "folder") return [];
    const prefix = folderRel + "/";
    return folders.filter((f) => f.startsWith(prefix) && !f.slice(prefix.length).includes("/"));
  }, [folders, folderRel, route, searching]);

  const rootFolders = route.t === "all" && !searching ? folders.filter((f) => !f.includes("/")) : [];

  const title = searching ? `Results for “${query.trim()}”` : route.t === "all" ? "All items" : route.t === "recent" ? "Recent activity" : route.t === "favorites" ? "Favorites" : route.t === "folder" ? baseName(route.rel) : "";
  const view: View = route.t === "recent" && !searching ? "activity" : p.view;

  // ───── selection ─────
  const select = (e: React.MouseEvent, it: Item) => {
    const s = new Set(p.selection);
    if (e.shiftKey && lastClicked.current) {
      const a = sorted.findIndex((x) => x.rel === lastClicked.current), b = sorted.findIndex((x) => x.rel === it.rel);
      if (a >= 0 && b >= 0) { s.clear(); for (let i = Math.min(a, b); i <= Math.max(a, b); i++) s.add(sorted[i].rel); }
    } else if (e.metaKey || e.ctrlKey) {
      s.has(it.rel) ? s.delete(it.rel) : s.add(it.rel);
    } else { s.clear(); s.add(it.rel); }
    lastClicked.current = it.rel;
    p.setSelection(s);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") { e.preventDefault(); p.setSelection(new Set(sorted.map((i) => i.rel))); }
      if ((e.key === "Backspace" || e.key === "Delete") && p.selection.size) { e.preventDefault(); p.act.deleteItems([...p.selection]); }
      if (e.key === "Enter" && p.selection.size === 1) { const it = items.find((i) => i.rel === [...p.selection][0]); if (it) p.open(it); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [sorted, items, p]);

  const dragStart = (e: React.DragEvent, it: Item) => {
    const rels = p.selection.has(it.rel) ? [...p.selection] : [it.rel];
    e.dataTransfer.setData(DND_MIME, JSON.stringify(rels));
    e.dataTransfer.effectAllowed = "move";
  };
  const dropOn = useCallback((e: React.DragEvent, dest: string) => {
    e.preventDefault(); setDropTarget(null);
    const raw = e.dataTransfer.getData(DND_MIME);
    if (raw) p.act.dropMove(JSON.parse(raw) as string[], dest);
  }, [p.act]);

  const itemMenu = (e: React.MouseEvent, it: Item) => {
    e.preventDefault();
    const rels = p.selection.has(it.rel) ? [...p.selection] : [it.rel];
    if (!p.selection.has(it.rel)) p.setSelection(new Set([it.rel]));
    const multi = rels.length > 1;
    setMenu({
      x: e.clientX, y: e.clientY,
      items: [
        { label: "Open", icon: <Eye size={14} />, onClick: () => p.open(it), disabled: multi },
        { label: "Open with default app", icon: <ExternalLink size={14} />, onClick: () => p.act.openExternal(it.rel), disabled: multi },
        { label: "Reveal in Finder", icon: <FolderSearch size={14} />, onClick: () => p.act.reveal(it.rel), disabled: multi },
        { label: "Copy file path", icon: <Copy size={14} />, onClick: () => p.act.copyPath(it.rel), disabled: multi },
        { sep: true, label: "", onClick: () => {} },
        { label: it.favorite ? "Remove from favorites" : "Add to favorites", icon: <Star size={14} />, onClick: () => p.act.favorite(rels, !it.favorite) },
        { label: "Rename…", icon: <Pencil size={14} />, onClick: () => p.act.renameItem(it), disabled: multi },
        { label: "Move to…", icon: <FolderInput size={14} />, onClick: () => p.act.moveItems(rels, "move") },
        { label: "Copy to…", icon: <CopyPlus size={14} />, onClick: () => p.act.moveItems(rels, "copy") },
        { sep: true, label: "", onClick: () => {} },
        { label: multi ? `Delete ${rels.length} items` : "Delete", icon: <Trash2 size={14} />, danger: true, onClick: () => p.act.deleteItems(rels) },
      ],
    });
  };

  const folderMenu = (e: React.MouseEvent, rel: string) => {
    e.preventDefault();
    const protectedF = !rel.includes("/") && TOP_FOLDERS.includes(rel);
    setMenu({
      x: e.clientX, y: e.clientY,
      items: [
        { label: "Open", icon: <FolderOpen size={14} />, onClick: () => p.go({ t: "folder", rel }) },
        { label: "New subfolder…", icon: <FolderPlus size={14} />, onClick: () => p.act.newFolder(rel) },
        { label: "Reveal in Finder", icon: <FolderSearch size={14} />, onClick: () => p.act.reveal(rel) },
        { sep: true, label: "", onClick: () => {} },
        { label: "Rename…", icon: <Pencil size={14} />, onClick: () => p.act.renameFolder(rel), disabled: protectedF },
        { label: "Delete folder…", icon: <Trash2 size={14} />, danger: true, onClick: () => p.act.deleteFolder(rel), disabled: protectedF },
      ],
    });
  };

  const crumbs = useMemo(() => {
    if (route.t !== "folder" || searching) return [];
    const parts = route.rel.split("/");
    return parts.map((name, i) => ({ name, rel: parts.slice(0, i + 1).join("/") }));
  }, [route, searching]);

  const folderCard = (rel: string) => {
    const count = items.filter((i) => i.rel.startsWith(rel + "/")).length;
    return (
      <div key={rel}
        onDoubleClick={() => p.go({ t: "folder", rel })} onClick={() => p.go({ t: "folder", rel })} onContextMenu={(e) => folderMenu(e, rel)}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_MIME)) { e.preventDefault(); setDropTarget(rel); } }}
        onDragLeave={() => setDropTarget(null)} onDrop={(e) => dropOn(e, rel)}
        className={cx("flex cursor-pointer items-center gap-3 rounded-2xl border bg-panel p-3 transition hover:shadow-soft", dropTarget === rel ? "border-lav-d bg-lav/50" : "border-line")}>
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-sky text-sky-d"><FolderOpen size={18} /></div>
        <div className="min-w-0"><div className="truncate font-medium">{baseName(rel)}</div><div className="text-xs text-mute">{count} item{count === 1 ? "" : "s"}</div></div>
      </div>
    );
  };

  const thumb = (it: Item, big?: boolean) => {
    const url = assetUrl(p.root, it.rel);
    if (it.kind === "image" && it.ext.toLowerCase() !== "heic") return <img src={url} loading="lazy" alt="" draggable={false} className="h-full w-full object-cover" />;
    if (it.kind === "video") return <video src={`${url}#t=0.4`} preload="metadata" muted playsInline draggable={false} className="pointer-events-none h-full w-full object-cover" />;
    if (big && (it.kind === "note" || it.kind === "code") && it.snippet) return <div className="h-full w-full overflow-hidden whitespace-pre-wrap break-words p-3 text-[11px] leading-snug text-mute">{it.snippet.slice(0, 220)}</div>;
    if (big && it.kind === "credential") return <div className="grid h-full w-full place-items-center bg-lav/50 text-lav-d"><KindIcon kind="credential" size={30} /></div>;
    return <div className={cx("grid h-full w-full place-items-center", KIND_TONE[it.kind])}><KindIcon kind={it.kind} size={big ? 30 : 18} /></div>;
  };

  const sel = (it: Item) => p.selection.has(it.rel);
  const cardProps = (it: Item) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => dragStart(e, it),
    onClick: (e: React.MouseEvent) => select(e, it),
    onDoubleClick: () => p.open(it),
    onContextMenu: (e: React.MouseEvent) => itemMenu(e, it),
  });

  const Grid = ({ list }: { list: Item[] }) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3">
      {list.map((it) => (
        <div key={it.rel} {...cardProps(it)}
          className={cx("group cursor-default overflow-hidden rounded-2xl border bg-panel transition hover:shadow-soft", sel(it) ? "border-lav-d ring-2 ring-lav" : "border-line")}>
          <div className="relative h-28 overflow-hidden bg-bg">{thumb(it, true)}
            {it.favorite && <Star size={14} className="absolute right-2 top-2 text-lav-d drop-shadow" fill="currentColor" />}
          </div>
          <div className="p-2.5">
            <div className="truncate text-[13px] font-medium">{displayName(it)}</div>
            <div className="mt-0.5 flex items-center justify-between text-[11px] text-mute"><span>{KIND_LABEL[it.kind]}</span><span>{formatBytes(it.size)}</span></div>
          </div>
        </div>
      ))}
    </div>
  );

  const Rows = ({ list, showDate }: { list: Item[]; showDate?: boolean }) => (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      {list.map((it, i) => (
        <div key={it.rel} {...cardProps(it)}
          className={cx("flex cursor-default items-center gap-3 px-3 py-2", i > 0 && "border-t border-line/70", sel(it) ? "bg-lav/60" : "hover:bg-lav/25")}>
          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg">{thumb(it)}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{displayName(it)}</div>
            <div className="truncate text-xs text-mute">{it.description || (searching || route.t !== "folder" ? folderOf(it.rel) || "Vault" : it.name)}</div>
          </div>
          {it.tags.slice(0, 2).map((t) => <span key={t} className="hidden rounded-full bg-sage px-2 py-0.5 text-[11px] text-sage-d lg:inline">{t}</span>)}
          <span className="w-20 text-right text-xs text-mute">{KIND_LABEL[it.kind]}</span>
          <span className="w-16 text-right text-xs text-mute">{formatBytes(it.size)}</span>
          <span className="w-36 text-right text-xs text-mute">{showDate ? new Date(it.added).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : formatDate(it.modified, false)}</span>
          {it.favorite ? <Star size={14} className="text-lav-d" fill="currentColor" /> : <span className="w-3.5" />}
        </div>
      ))}
    </div>
  );

  const Activity = ({ list }: { list: Item[] }) => {
    const groups: [string, Item[]][] = [];
    for (const it of list.slice().sort((a, b) => b.added - a.added)) {
      const l = dayLabel(it.added);
      const g = groups[groups.length - 1];
      if (g && g[0] === l) g[1].push(it); else groups.push([l, [it]]);
    }
    return (
      <div className="space-y-5">
        {groups.map(([label, list]) => (
          <section key={label}>
            <div className="mb-2 flex items-center gap-2 font-serif text-[15px]"><History size={14} className="text-mute" /> {label}<span className="text-xs text-mute font-sans">{list.length}</span></div>
            {Rows({ list, showDate: true })}
          </section>
        ))}
      </div>
    );
  };

  const selected = [...p.selection];
  return (
    <div className="flex h-full min-h-0 flex-col" onClick={(e) => { if (e.target === e.currentTarget) p.setSelection(new Set()); }}>
      {/* toolbar */}
      <div className="drag-region flex items-center gap-3 px-6 pb-3 pt-5">
        <div className="min-w-0 flex-1">
          {crumbs.length > 0 ? (
            <nav className="flex flex-wrap items-center gap-1 font-serif text-xl" aria-label="Breadcrumb">
              <button className="no-drag text-mute hover:text-ink" onClick={() => p.go({ t: "all" })}>Vault</button>
              {crumbs.map((c, i) => (
                <span key={c.rel} className="flex items-center gap-1">
                  <ChevronRight size={16} className="text-mute" />
                  <button className={cx("no-drag rounded-md px-1 hover:bg-lav/60", i === crumbs.length - 1 ? "" : "text-mute", dropTarget === "c" + c.rel && "bg-lav")}
                    onClick={() => p.go({ t: "folder", rel: c.rel })}
                    onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_MIME)) { e.preventDefault(); setDropTarget("c" + c.rel); } }}
                    onDragLeave={() => setDropTarget(null)} onDrop={(e) => dropOn(e, c.rel)}>{c.name}</button>
                </span>
              ))}
            </nav>
          ) : <h1 className="truncate font-serif text-2xl">{title}</h1>}
          <div className="mt-0.5 text-xs text-mute">{sorted.length} item{sorted.length === 1 ? "" : "s"}{subfolders.length ? ` · ${subfolders.length} folder${subfolders.length === 1 ? "" : "s"}` : ""}</div>
        </div>
        <div className="no-drag relative w-64">
          <SearchIcon size={14} className="pointer-events-none absolute left-3 top-2.5 text-mute" />
          <input ref={p.searchRef} value={query} onChange={(e) => p.onQuery(e.target.value)} placeholder="Search everything   ⌘K"
            className="h-9 w-full rounded-xl border border-line bg-panel pl-8 pr-3 text-[13px] placeholder:text-mute/70 focus:border-lav-d focus:outline-none" />
        </div>
        <IconBtn label="Filters" active={showFilters || filtersActive} onClick={() => setShowFilters(!showFilters)}><SlidersHorizontal size={16} /></IconBtn>
        <div className="no-drag flex rounded-xl bg-side p-0.5">
          <IconBtn label="Grid view" active={view === "grid"} onClick={() => p.onView("grid")}><LayoutGrid size={15} /></IconBtn>
          <IconBtn label="List view" active={view === "list"} onClick={() => p.onView("list")}><ListIcon size={15} /></IconBtn>
          <IconBtn label="Activity view" active={view === "activity"} onClick={() => p.onView("activity")}><History size={15} /></IconBtn>
        </div>
        {route.t === "folder" && <Button variant="soft" size="sm" onClick={() => p.act.newFolder(route.rel)}><FolderPlus size={14} /> New folder</Button>}
      </div>

      {showFilters && (
        <div className="mx-6 mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-side p-2.5 text-xs">
          <Select value={fKind} onChange={(e) => setFKind(e.target.value as "" | Kind)} className="h-8 w-36 text-xs" aria-label="Content type">
            <option value="">Any type</option>{(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </Select>
          <Select value={fFolder} onChange={(e) => setFFolder(e.target.value)} className="h-8 w-40 text-xs" aria-label="Folder">
            <option value="">Any folder</option>{TOP_FOLDERS.filter((f) => f !== "Favorites").map((f) => <option key={f}>{f}</option>)}
          </Select>
          <Select value={fAdded} onChange={(e) => setFAdded(e.target.value)} className="h-8 w-40 text-xs" aria-label="Date added">
            <option value="">Added: any time</option><option value="today">Added: today</option><option value="week">Added: last 7 days</option><option value="month">Added: last 30 days</option>
          </Select>
          <Select value={fMod} onChange={(e) => setFMod(e.target.value)} className="h-8 w-44 text-xs" aria-label="Last modified">
            <option value="">Modified: any time</option><option value="today">Modified: today</option><option value="week">Modified: last 7 days</option><option value="month">Modified: last 30 days</option>
          </Select>
          <label className="flex items-center gap-1.5 px-1"><input type="checkbox" checked={fFav} onChange={(e) => setFFav(e.target.checked)} /> Favorites only</label>
          <span className="mx-1 h-5 w-px bg-line" />
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-8 w-36 text-xs" aria-label="Sort by">
            <option value="modified">Sort: modified</option><option value="added">Sort: date added</option><option value="name">Sort: name</option><option value="size">Sort: size</option><option value="kind">Sort: type</option>
          </Select>
          <IconBtn label={asc ? "Ascending" : "Descending"} onClick={() => setAsc(!asc)}>{asc ? <ArrowUpAZ size={15} /> : <ArrowDownAZ size={15} />}</IconBtn>
          {filtersActive && <Button size="sm" variant="ghost" onClick={() => { setFKind(""); setFFolder(""); setFFav(false); setFAdded(""); setFMod(""); }}>Clear</Button>}
        </div>
      )}

      {selected.length > 1 && (
        <div className="mx-6 mb-3 flex items-center gap-2 rounded-2xl bg-lav px-3 py-2 text-xs">
          <b>{selected.length} selected</b>
          <Button size="sm" variant="outline" onClick={() => p.act.moveItems(selected, "move")}><FolderInput size={13} /> Move</Button>
          <Button size="sm" variant="outline" onClick={() => p.act.moveItems(selected, "copy")}><CopyPlus size={13} /> Copy</Button>
          <Button size="sm" variant="outline" onClick={() => p.act.favorite(selected, true)}><Star size={13} /> Favorite</Button>
          <Button size="sm" variant="danger" onClick={() => p.act.deleteItems(selected)}><Trash2 size={13} /> Delete</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => p.setSelection(new Set())}>Clear</Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto px-6 pb-8"
        onClick={(e) => { if (e.target === e.currentTarget) p.setSelection(new Set()); }}
        onDragOver={(e) => { if (route.t === "folder" && e.dataTransfer.types.includes(DND_MIME)) e.preventDefault(); }}
        onDrop={(e) => { if (route.t === "folder") dropOn(e, route.rel); }}>
        {(subfolders.length > 0 || rootFolders.length > 0) && (
          <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
            {[...subfolders, ...rootFolders].map((f) => folderCard(f))}
          </div>
        )}
        {sorted.length === 0 ? (
          searching || filtersActive
            ? <Empty icon={<SearchIcon size={22} />} title="Nothing matches" hint="Try fewer words, or clear the filters." />
            : <Empty icon={<FolderOpen size={22} />} title={route.t === "favorites" ? "No favorites yet" : "Nothing here yet"} hint={route.t === "favorites" ? "Tap the star on any item to keep it close." : "Paste, drop or capture something to get started."} />
        ) : view === "grid" ? Grid({ list: sorted }) : view === "list" ? Rows({ list: sorted }) : Activity({ list: sorted })}
        {route.t === "recent" && !searching && sorted.length > 0 && <div className="mt-4 text-center text-xs text-mute">Last added {relTime(Math.max(...sorted.map((i) => i.added)))}</div>}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
