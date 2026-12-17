import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimatePresence, motion } from "framer-motion";
import { Upload, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, copyText, errMsg } from "./lib/api";
import type { Item, ScanResult, Settings } from "./lib/api";
import { baseName, cx, folderOf } from "./lib/util";
import { Composer, fileFromBlob, fileFromPath } from "./components/Capture";
import type { Draft } from "./components/Capture";
import { ItemModal } from "./components/Preview";
import { Dashboard, LockScreen, PasswordModal, SettingsView, SetupScreen, TrashView } from "./components/Screens";
import { Sidebar } from "./components/Sidebar";
import { Button, Input, Modal } from "./components/ui";
import { Workspace } from "./components/Workspace";
import type { Route } from "./components/Workspace";

type Phase = "boot" | "setup" | "locked" | "ready";
interface ToastMsg { id: number; text: string; kind: "ok" | "err" }
const EMPTY: ScanResult = { items: [], folders: [], changes: { added: [], removed: [], renamed: [] }, recovered: null, totalBytes: 0 };

export default function App() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [root, setRoot] = useState("");
  const [missing, setMissing] = useState("");
  const [bootErr, setBootErr] = useState("");
  const [settings, setSettings] = useState<Settings>({});
  const [data, setData] = useState<ScanResult>(EMPTY);
  const [status, setStatus] = useState<"ok" | "err">("ok");
  const [lastScan, setLastScan] = useState(Date.now());
  const [route, setRoute] = useState<Route>({ t: "dashboard" });
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [previewRel, setPreviewRel] = useState<string | null>(null);
  const [capture, setCapture] = useState<{ draft: Draft; mode: "any" | "credential"; dest?: string } | null>(null);
  const [toasts, setToasts] = useState<ToastMsg[]>([]);
  const [dragging, setDragging] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [prompt, setPrompt] = useState<{ title: string; label: string; initial: string; cta: string; run: (v: string) => Promise<void> } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; cta: string; run: () => Promise<void> } | null>(null);
  const [mover, setMover] = useState<{ rels: string[]; mode: "move" | "copy" } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastActive = useRef(Date.now());
  const firstScan = useRef(true);
  const phaseRef = useRef<Phase>("boot");
  phaseRef.current = phase;
  const routeRef = useRef(route); routeRef.current = route;

  // ───────── toasts ─────────
  const toast = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "err" ? 7000 : 3200);
  }, []);

  // ───────── data ─────────
  const refresh = useCallback(async (): Promise<void> => {
    try {
      const r = await api.scan();
      setData(r); setStatus("ok"); setLastScan(Date.now());
      const c = r.changes;
      const n = c.added.length + c.removed.length + c.renamed.length;
      if (!firstScan.current && n > 0) {
        const parts = [c.added.length && `${c.added.length} added`, c.renamed.length && `${c.renamed.length} renamed`, c.removed.length && `${c.removed.length} removed`].filter(Boolean);
        toast(`Changes made outside the app were picked up: ${parts.join(", ")}.`);
      }
      if (r.recovered) toast(r.recovered, "err");
      firstScan.current = false;
    } catch (e) { setStatus("err"); toast(errMsg(e), "err"); }
  }, [toast]);

  const updateSettings = useCallback((patch: Settings) => {
    setSettings((s) => ({ ...s, ...patch }));
    api.saveSettings(patch).catch((e) => toast(errMsg(e), "err"));
  }, [toast]);

  const enter = useCallback(async (r: string) => {
    setRoot(r);
    const s = await api.getSettings();
    setSettings(s);
    firstScan.current = true;
    await refresh();
    setPhase(s.hasPassword ? "locked" : "ready");
  }, [refresh]);

  useEffect(() => {
    (async () => {
      try {
        const r = await api.getRoot();
        if (!r) return setPhase("setup");
        if (r.startsWith("!missing:")) { setMissing(r.slice(9)); return setPhase("setup"); }
        await enter(r);
      } catch (e) { setBootErr(errMsg(e)); setPhase("setup"); }
    })();
  }, [enter]);

  const chooseRoot = async (path: string) => {
    try { await api.setRoot(path); setMissing(""); setBootErr(""); setRoute({ t: "dashboard" }); setQuery(""); await enter(path); toast("Connected to your folder"); } catch (e) { setBootErr(errMsg(e)); toast(errMsg(e), "err"); setPhase("setup"); }
  };

  // theme
  useEffect(() => {
    const t = settings.theme ?? "ivory";
    if (t === "ivory") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t);
  }, [settings.theme]);

  // detect external changes: on focus and every 20 s
  useEffect(() => {
    if (phase !== "ready") return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const iv = setInterval(() => { if (document.hasFocus()) void refresh(); }, 20000);
    return () => { window.removeEventListener("focus", onFocus); clearInterval(iv); };
  }, [phase, refresh]);

  // ───────── lock ─────────
  const lock = useCallback(() => {
    if (!settings.hasPassword) return;
    setPreviewRel(null); setCapture(null); setPrompt(null); setConfirm(null); setMover(null); setQuery("");
    setPhase("locked");
  }, [settings.hasPassword]);

  useEffect(() => {
    if (phase !== "ready" || !settings.hasPassword) return;
    const mins = settings.autoLockMinutes ?? 10;
    if (!mins) return;
    const bump = () => { lastActive.current = Date.now(); };
    ["mousemove", "mousedown", "keydown", "wheel"].forEach((e) => window.addEventListener(e, bump));
    bump();
    const iv = setInterval(() => { if (Date.now() - lastActive.current > mins * 60000) lock(); }, 5000);
    return () => { ["mousemove", "mousedown", "keydown", "wheel"].forEach((e) => window.removeEventListener(e, bump)); clearInterval(iv); };
  }, [phase, settings.hasPassword, settings.autoLockMinutes, lock]);

  // ───────── navigation ─────────
  const go = useCallback((r: Route) => {
    setRoute(r); setSelection(new Set()); setQuery("");
    if (r.t === "folder") {
      const rec = [r.rel, ...(settings.recentFolders ?? []).filter((f) => f !== r.rel)].slice(0, 6);
      updateSettings({ recentFolders: rec });
    }
  }, [settings.recentFolders, updateSettings]);

  const openCapture = useCallback((draft?: Draft, mode: "any" | "credential" = "any") => {
    if (phaseRef.current !== "ready") return;
    const r = routeRef.current;
    setCapture({ draft: draft ?? { text: "", files: [] }, mode, dest: r.t === "folder" ? r.rel : undefined });
  }, []);

  const previewItem = useMemo(() => data.items.find((i) => i.rel === previewRel) ?? null, [data.items, previewRel]);
  const openItem = useCallback((i: Item) => setPreviewRel(i.rel), []);

  // ───────── actions ─────────
  const run = useCallback(async (f: () => Promise<unknown>, ok?: string) => {
    try { await f(); if (ok) toast(ok); await refresh(); } catch (e) { toast(errMsg(e), "err"); await refresh(); }
  }, [toast, refresh]);

  const act = useMemo(() => ({
    newFolder: (parent: string) => setPrompt({ title: "New folder", label: parent ? `Inside ${parent}` : "Name", initial: "", cta: "Create",
      run: async (v) => { const rel = await api.createFolder(parent, v); await refresh(); toast("Folder created"); go({ t: "folder", rel }); } }),
    renameFolder: (rel: string) => setPrompt({ title: "Rename folder", label: "New name", initial: baseName(rel), cta: "Rename",
      run: async (v) => {
        const nr = await api.renamePath(rel, v); await refresh();
        const r = routeRef.current; if (r.t === "folder" && (r.rel === rel || r.rel.startsWith(rel + "/"))) setRoute({ t: "folder", rel: nr + r.rel.slice(rel.length) });
        toast("Folder renamed");
      } }),
    deleteFolder: (rel: string) => {
      const n = data.items.filter((i) => i.rel.startsWith(rel + "/")).length;
      setConfirm({ title: `Delete “${baseName(rel)}”?`, cta: "Move to Trash",
        body: `This folder${n ? ` and its ${n} item${n === 1 ? "" : "s"}` : ""} will be moved to the Trash. You can restore it from there.`,
        run: async () => { await api.trash(rel); const r = routeRef.current; if (r.t === "folder" && (r.rel === rel || r.rel.startsWith(rel + "/"))) setRoute({ t: "folder", rel: folderOf(rel) || "Custom Collections" }); await refresh(); toast("Moved to Trash"); } });
    },
    renameItem: (i: Item) => setPrompt({ title: "Rename", label: "File name", initial: i.name, cta: "Rename",
      run: async (v) => { const nv = !v.includes(".") && i.ext ? `${v}.${i.ext}` : v; await api.renamePath(i.rel, nv); await refresh(); toast("Renamed"); } }),
    deleteItems: (rels: string[]) => setConfirm({ title: rels.length === 1 ? `Delete “${baseName(rels[0])}”?` : `Delete ${rels.length} items?`, cta: "Move to Trash",
      body: "Items are moved to the Trash first, so you can restore them. Nothing is erased from your disk until you empty it there.",
      run: async () => { for (const r of rels) await api.trash(r); setSelection(new Set()); setPreviewRel(null); await refresh(); toast(`Moved ${rels.length} to Trash`); } }),
    moveItems: (rels: string[], mode: "move" | "copy") => setMover({ rels, mode }),
    dropMove: (rels: string[], dest: string) => {
      const todo = rels.filter((r) => folderOf(r) !== dest && r !== dest && !dest.startsWith(r + "/"));
      if (!todo.length) return;
      void run(async () => { for (const r of todo) await api.movePath(r, dest); setSelection(new Set()); }, `Moved ${todo.length} item${todo.length === 1 ? "" : "s"} to ${baseName(dest)}`);
    },
    favorite: (rels: string[], v: boolean) => void run(async () => { for (const r of rels) await api.setMeta(r, { favorite: v }); }),
    reveal: (rel: string) => void api.reveal(rel).catch((e) => toast(errMsg(e), "err")),
    openExternal: (rel: string) => void api.open(rel).then(() => api.touchOpened(rel)).catch((e) => toast(errMsg(e), "err")),
    copyPath: (rel: string) => void copyText(`${root}/${rel}`).then(() => toast("Path copied")).catch((e) => toast(errMsg(e), "err")),
  }), [data.items, refresh, toast, go, run, root]);

  // ───────── global shortcuts & paste & drop ─────────
  useEffect(() => {
    if (phase !== "ready") return;
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && (k === "k" || k === "f")) {
        e.preventDefault();
        if (["dashboard", "settings", "trash"].includes(routeRef.current.t)) setRoute({ t: "all" });
        setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 30);
      } else if (mod && k === "n" && e.shiftKey) { e.preventDefault(); const r = routeRef.current; act.newFolder(r.t === "folder" ? r.rel : "Custom Collections"); }
      else if (mod && k === "n") { e.preventDefault(); openCapture(); }
      else if (mod && k === "s") { e.preventDefault(); window.dispatchEvent(new Event("vault:save")); }
      else if (e.key === "Escape" && !document.querySelector("[role=dialog]")) {
        if (document.activeElement === searchRef.current) { setQuery(""); searchRef.current?.blur(); } else setSelection(new Set());
      }
    };
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable)) return; // never break normal typing
      if (document.querySelector("[role=dialog]")) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!files.length && !text.trim()) return;
      e.preventDefault();
      openCapture({ text, files: files.map(fileFromBlob) });
    };
    window.addEventListener("keydown", key);
    document.addEventListener("paste", paste);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("paste", paste); };
  }, [phase, act, openCapture]);

  useEffect(() => {
    let un: (() => void) | undefined;
    getCurrentWebview().onDragDropEvent((ev) => {
      if (phaseRef.current !== "ready") return;
      const t = ev.payload.type;
      if (t === "enter" || t === "over") setDragging(true);
      else if (t === "leave") setDragging(false);
      else if (t === "drop") { setDragging(false); if (ev.payload.paths.length) openCapture({ text: "", files: ev.payload.paths.map(fileFromPath) }); }
    }).then((f) => { un = f; }).catch(() => {});
    return () => un?.();
  }, [openCapture]);

  // ───────── render ─────────
  const rootName = root ? root.split(/[\\/]/).filter(Boolean).pop() ?? root : "";
  const onSaved = useCallback(() => { void refresh(); }, [refresh]);

  if (phase === "boot") return <div className="grid h-full place-items-center text-mute">Opening your vault…</div>;
  if (phase === "setup") return <SetupScreen missing={missing} bootErr={bootErr} onPick={chooseRoot} />;

  const main = (() => {
    if (!query && route.t === "dashboard") return (
      <Dashboard data={data} rootName={root} status={status} settings={settings} go={go} open={openItem} onSaved={onSaved} onSettings={updateSettings} toast={toast} listenSave={!capture} />
    );
    if (!query && route.t === "trash") return <TrashView toast={toast} onChanged={refresh} />;
    if (!query && route.t === "settings") return (
      <SettingsView root={root} data={data} settings={settings} onSettings={updateSettings} lastScan={lastScan} toast={toast}
        changeRoot={(p) => setConfirm({ title: "Switch storage folder?", cta: "Switch folder",
          body: `Personal Vault will start using “${p}”. Nothing is moved, copied or deleted in either folder — your current folder simply stays where it is.`,
          run: async () => { await chooseRoot(p); } })}
        refresh={() => void refresh().then(() => toast("Filesystem refreshed"))}
        rebuild={async () => { try { const r = await api.rebuildIndex(); setData(r); setLastScan(Date.now()); toast(`Index rebuilt from ${r.items.length} files`); } catch (e) { toast(errMsg(e), "err"); } }}
        onPassword={() => setPwOpen(true)} lock={lock} />
    );
    return (
      <Workspace route={route} items={data.items} folders={data.folders} root={root} query={query} onQuery={setQuery}
        view={settings.view ?? "grid"} onView={(v) => updateSettings({ view: v })} go={go} open={openItem}
        selection={selection} setSelection={setSelection} searchRef={searchRef} act={act} />
    );
  })();

  return (
    <div className="flex h-full" onContextMenu={(e) => { if (!(e.target as HTMLElement).closest("input,textarea")) e.preventDefault(); }}>
      <Sidebar route={route} go={go} folders={data.folders} rootName={rootName} status={status} hasPassword={!!settings.hasPassword}
        onCapture={() => openCapture()} onLock={lock} act={act} />
      <main className="relative min-w-0 flex-1 bg-bg">
        {main}
        {route.t !== "dashboard" && route.t !== "settings" && route.t !== "trash" && (
          <Button variant="primary" className="absolute bottom-5 right-6 rounded-full px-4 shadow-lg" onClick={() => openCapture()}><Zap size={14} /> Quick capture</Button>
        )}
      </main>

      <ItemModal item={previewItem} root={root} onClose={() => setPreviewRel(null)} onChanged={refresh} toast={toast} onDelete={(i) => act.deleteItems([i.rel])} />

      <Modal open={!!capture} onClose={() => setCapture(null)} title="Quick capture" width={720}>
        {capture && <Composer folders={data.folders} settings={settings} initial={capture.draft} mode={capture.mode} destOverride={capture.dest} autoFocus listenSave
          onSaved={() => { setCapture(null); void refresh(); }} onSettings={updateSettings} onCancel={() => setCapture(null)} toast={toast} />}
      </Modal>

      <PasswordModal open={pwOpen} hasPassword={!!settings.hasPassword} onClose={() => setPwOpen(false)} toast={toast}
        onDone={() => { void api.getSettings().then(setSettings); }} />

      <PromptModal p={prompt} onClose={() => setPrompt(null)} toast={toast} />
      <ConfirmModal c={confirm} onClose={() => setConfirm(null)} toast={toast} />
      <MoveModal m={mover} folders={data.folders} onClose={() => setMover(null)} toast={toast}
        onDone={async (rels, dest, mode) => {
          await run(async () => { for (const r of rels) await (mode === "move" ? api.movePath(r, dest) : api.copyPath(r, dest)); setSelection(new Set()); }, `${mode === "move" ? "Moved" : "Copied"} ${rels.length} item${rels.length === 1 ? "" : "s"}`);
        }} />

      <AnimatePresence>
        {dragging && (
          <motion.div className="pointer-events-none fixed inset-3 z-[70] grid place-items-center rounded-3xl border-2 border-dashed border-lav-d bg-lav/70 backdrop-blur-[2px]"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="text-center"><Upload className="mx-auto mb-2 text-lav-d" /><div className="font-serif text-lg">Drop to add to your vault</div><div className="text-mute">You’ll choose where it goes next</div></div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[90] flex -translate-x-1/2 flex-col items-center gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div key={t.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className={cx("pointer-events-auto max-w-xl rounded-xl px-4 py-2.5 shadow-lg", t.kind === "err" ? "bg-rose text-rose-d" : "bg-ink text-bg")}>{t.text}</motion.div>
          ))}
        </AnimatePresence>
      </div>

      {phase === "locked" && <LockScreen rootName={rootName} onUnlock={() => { setPhase("ready"); lastActive.current = Date.now(); }} />}
    </div>
  );
}

// ───────── small dialogs ─────────

function PromptModal({ p, onClose, toast }: { p: { title: string; label: string; initial: string; cta: string; run: (v: string) => Promise<void> } | null; onClose: () => void; toast: (m: string, k?: "ok" | "err") => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setV(p?.initial ?? ""); }, [p]);
  const submit = async () => {
    if (!p || !v.trim() || busy) return;
    setBusy(true);
    try { await p.run(v.trim()); onClose(); } catch (e) { toast(errMsg(e), "err"); }
    setBusy(false);
  };
  return (
    <Modal open={!!p} onClose={onClose} title={p?.title} width={420}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} disabled={!v.trim() || busy}>{p?.cta}</Button></>}>
      <div className="mb-1 text-xs text-mute">{p?.label}</div>
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} onFocus={(e) => e.currentTarget.select()} />
    </Modal>
  );
}

function ConfirmModal({ c, onClose, toast }: { c: { title: string; body: string; cta: string; run: () => Promise<void> } | null; onClose: () => void; toast: (m: string, k?: "ok" | "err") => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={!!c} onClose={onClose} title={c?.title} width={440}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="danger" disabled={busy} onClick={async () => { if (!c) return; setBusy(true); try { await c.run(); onClose(); } catch (e) { toast(errMsg(e), "err"); } setBusy(false); }}>{c?.cta}</Button></>}>
      <p>{c?.body}</p>
    </Modal>
  );
}

function MoveModal({ m, folders, onClose, onDone, toast }: { m: { rels: string[]; mode: "move" | "copy" } | null; folders: string[]; onClose: () => void; onDone: (rels: string[], dest: string, mode: "move" | "copy") => Promise<void>; toast: (m: string, k?: "ok" | "err") => void }) {
  const [dest, setDest] = useState("");
  useEffect(() => { setDest(""); }, [m]);
  const list = folders.filter((f) => f !== "Favorites" && !m?.rels.some((r) => f === r || f.startsWith(r + "/")));
  return (
    <Modal open={!!m} onClose={onClose} title={m?.mode === "copy" ? "Copy to…" : "Move to…"} width={440}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!dest} onClick={async () => { if (!m) return; try { await onDone(m.rels, dest, m.mode); onClose(); } catch (e) { toast(errMsg(e), "err"); } }}>{m?.mode === "copy" ? "Copy here" : "Move here"}</Button></>}>
      <div className="max-h-72 overflow-auto rounded-xl border border-line">
        {list.map((f) => (
          <button key={f} onClick={() => setDest(f)} style={{ paddingLeft: 12 + (f.split("/").length - 1) * 16 }}
            className={cx("block w-full truncate py-1.5 pr-3 text-left", dest === f ? "bg-lav font-medium" : "hover:bg-lav/40")}>{baseName(f)}</button>
        ))}
      </div>
    </Modal>
  );
}
