import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Archive, Clock, DatabaseBackup, FileText, FolderOpen, HardDrive, Image as ImageIcon, KeyRound, Library, Lock, RefreshCw, RotateCcw, ShieldCheck, Trash2, Video, Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, errMsg } from "../lib/api";
import type { Item, ScanResult, Settings, TrashInfo } from "../lib/api";
import { cx, displayName, formatBytes, formatDate, relTime } from "../lib/util";
import { Composer } from "./Capture";
import type { Draft } from "./Capture";
import { KIND_TONE, KindIcon } from "./icons";
import { Button, Empty, Input, Label, Modal, Select, Toggle } from "./ui";
import type { Route } from "./Workspace";

type Toast = (m: string, kind?: "ok" | "err") => void;

// ───────── dashboard ─────────

export function Dashboard({ data, rootName, status, settings, go, open, onSaved, onSettings, toast, listenSave }: {
  data: ScanResult; rootName: string; status: "ok" | "err"; settings: Settings; go: (r: Route) => void; open: (i: Item) => void;
  onSaved: () => void; onSettings: (p: Settings) => void; toast: Toast; listenSave: boolean;
}) {
  const items = data.items;
  const count = (f: (i: Item) => boolean) => items.filter(f).length;
  const recent = items.slice().sort((a, b) => b.added - a.added).slice(0, 6);
  const favs = items.filter((i) => i.favorite).slice(0, 6);
  const hour = new Date().getHours();
  const stats: [string, number, ReactNode, string][] = [
    ["Items", items.length, <Library size={16} />, "bg-lav text-lav-d"],
    ["Credentials", count((i) => i.kind === "credential"), <KeyRound size={16} />, "bg-sky text-sky-d"],
    ["Documents", count((i) => i.kind === "document" || i.kind === "pdf"), <FileText size={16} />, "bg-sage text-sage-d"],
    ["Images", count((i) => i.kind === "image"), <ImageIcon size={16} />, "bg-rose text-rose-d"],
    ["Videos", count((i) => i.kind === "video"), <Video size={16} />, "bg-lav text-lav-d"],
  ];
  const List = ({ list, empty }: { list: Item[]; empty: string }) => list.length === 0 ? <div className="py-6 text-center text-mute">{empty}</div> : (
    <div className="-mx-1">{list.map((it) => (
      <button key={it.rel} onClick={() => open(it)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-lav/40">
        <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-lg", KIND_TONE[it.kind])}><KindIcon kind={it.kind} size={16} /></span>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{displayName(it)}</span><span className="block truncate text-xs text-mute">{it.rel.includes("/") ? it.rel.slice(0, it.rel.lastIndexOf("/")) : "Vault"}</span></span>
        <span className="text-xs text-mute">{relTime(it.added)}</span>
      </button>))}
    </div>
  );
  const initial: Draft = { text: "", files: [] };
  return (
    <div className="h-full overflow-auto px-8 pb-10 pt-6">
      <div className="drag-region mb-5">
        <h1 className="font-serif text-[28px] leading-tight">{hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}</h1>
        <p className="text-mute">Capture anything. Organize easily. Find everything.</p>
      </div>
      <Composer folders={data.folders} settings={settings} initial={initial} onSaved={onSaved} onSettings={onSettings} toast={toast} listenSave={listenSave} />
      <div className="mt-5 grid grid-cols-5 gap-3">
        {stats.map(([label, n, icon, tone]) => (
          <div key={label} className="rounded-2xl border border-line bg-panel p-3.5">
            <div className={cx("mb-2 grid h-8 w-8 place-items-center rounded-xl", tone)}>{icon}</div>
            <div className="font-serif text-2xl leading-none">{n}</div>
            <div className="mt-1 text-xs text-mute">{label}</div>
          </div>
        ))}
      </div>
      <div className="mt-5 grid grid-cols-[1fr_1fr_280px] gap-4">
        <section className="rounded-2xl border border-line bg-panel p-4">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-serif text-base">Recent additions</h2><Button size="sm" variant="ghost" onClick={() => go({ t: "recent" })}>See all</Button></div>
          <List list={recent} empty="Nothing saved yet." />
        </section>
        <section className="rounded-2xl border border-line bg-panel p-4">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-serif text-base">Favorites</h2><Button size="sm" variant="ghost" onClick={() => go({ t: "favorites" })}>See all</Button></div>
          <List list={favs} empty="Star an item to pin it here." />
        </section>
        <div className="space-y-4">
          <section className="rounded-2xl border border-line bg-panel p-4">
            <h2 className="mb-2 font-serif text-base">Storage</h2>
            <div className="flex items-center gap-2"><span className={cx("h-2 w-2 rounded-full", status === "ok" ? "bg-sage-d" : "bg-rose-d")} /><span className="font-medium">{status === "ok" ? "Connected" : "Unavailable"}</span></div>
            <div className="mt-1 truncate text-xs text-mute" title={rootName}>{rootName}</div>
            <div className="mt-3 flex items-center gap-2 text-xs"><HardDrive size={14} className="text-mute" /> {formatBytes(data.totalBytes)} used by {items.length} item{items.length === 1 ? "" : "s"}</div>
          </section>
          <section className="rounded-2xl border border-line bg-panel p-4">
            <h2 className="mb-2 flex items-center gap-1.5 font-serif text-base"><Clock size={14} className="text-mute" /> Recent folders</h2>
            {(settings.recentFolders ?? []).length === 0 ? <div className="text-xs text-mute">Folders you open will show up here.</div> : (
              <div className="flex flex-wrap gap-1.5">{(settings.recentFolders ?? []).filter((f) => data.folders.includes(f)).slice(0, 5).map((f) => (
                <button key={f} onClick={() => go({ t: "folder", rel: f })} className="flex items-center gap-1 rounded-full bg-sky px-2.5 py-1 text-xs text-sky-d hover:brightness-95"><FolderOpen size={12} />{f.split("/").pop()}</button>))}</div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

// ───────── trash ─────────

export function TrashView({ toast, onChanged }: { toast: Toast; onChanged: () => void }) {
  const [list, setList] = useState<TrashInfo[]>([]);
  const [confirm, setConfirm] = useState<TrashInfo | null>(null);
  const load = () => api.listTrash().then(setList).catch((e) => toast(errMsg(e), "err"));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="h-full overflow-auto px-8 pb-10 pt-6">
      <h1 className="drag-region font-serif text-2xl">Trash</h1>
      <p className="mb-4 text-mute">Deleted items wait here until you remove them permanently. They are stored in <span className="selectable">.vault/trash</span>.</p>
      {list.length === 0 ? <Empty icon={<Trash2 size={22} />} title="Trash is empty" /> : (
        <div className="overflow-hidden rounded-2xl border border-line bg-panel">
          {list.map((t, i) => (
            <div key={t.id} className={cx("flex items-center gap-3 px-4 py-2.5", i > 0 && "border-t border-line/70")}>
              <div className="min-w-0 flex-1"><div className="truncate font-medium">{t.name}{t.isDir ? " (folder)" : ""}</div><div className="truncate text-xs text-mute">From {t.rel.includes("/") ? t.rel.slice(0, t.rel.lastIndexOf("/")) : "Vault"} · deleted {relTime(t.deletedAt)}</div></div>
              <Button size="sm" variant="outline" onClick={async () => { try { await api.restoreTrash(t.id); toast("Restored"); await load(); onChanged(); } catch (e) { toast(errMsg(e), "err"); } }}><RotateCcw size={13} /> Restore</Button>
              <Button size="sm" variant="danger" onClick={() => setConfirm(t)}><Trash2 size={13} /> Delete forever</Button>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Delete permanently?"
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" onClick={async () => { if (!confirm) return; try { await api.purgeTrash(confirm.id); toast("Deleted permanently"); setConfirm(null); await load(); } catch (e) { toast(errMsg(e), "err"); } }}>Delete forever</Button></>}>
        <p>“{confirm?.name}” will be removed from your disk and cannot be restored.</p>
      </Modal>
    </div>
  );
}

// ───────── settings ─────────

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mb-4 rounded-2xl border border-line bg-panel p-5">
      <h2 className="font-serif text-base">{title}</h2>{hint && <p className="mb-3 text-xs text-mute">{hint}</p>}
      <div className={hint ? "" : "mt-3"}>{children}</div>
    </section>
  );
}
const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <div className="flex items-center justify-between gap-4 border-t border-line/60 py-3 first:border-0 first:pt-0">
    <div><div className="font-medium">{label}</div>{hint && <div className="text-xs text-mute">{hint}</div>}</div><div className="shrink-0">{children}</div>
  </div>
);

export function SettingsView({ root, data, settings, onSettings, changeRoot, refresh, rebuild, onPassword, lock, toast, lastScan }: {
  root: string; data: ScanResult; settings: Settings; onSettings: (p: Settings) => void; changeRoot: (p: string) => void;
  refresh: () => void; rebuild: () => void; onPassword: () => void; lock: () => void; toast: Toast; lastScan: number;
}) {
  const [busy, setBusy] = useState(false);
  const pickRoot = async () => {
    try { const r = await openDialog({ directory: true, multiple: false, title: "Choose your Personal Vault folder" }); if (typeof r === "string") changeRoot(r); } catch (e) { toast(errMsg(e), "err"); }
  };
  const exportMeta = async () => {
    try {
      const dest = await saveDialog({ defaultPath: "vault-metadata.json", filters: [{ name: "JSON", extensions: ["json"] }] });
      if (dest) { await api.exportMetadata(dest); toast("Metadata exported"); }
    } catch (e) { toast(errMsg(e), "err"); }
  };
  const folders = data.folders.filter((f) => !f.includes("/"));
  return (
    <div className="h-full overflow-auto px-8 pb-10 pt-6">
      <h1 className="drag-region mb-4 font-serif text-2xl">Settings</h1>

      <Section title="Storage" hint="Your files live in a normal folder you chose. The app never moves or deletes them when you change settings.">
        <Row label="Connected folder" hint={root}><Button size="sm" variant="outline" onClick={pickRoot}><FolderOpen size={13} /> Change folder…</Button></Row>
        <Row label="Storage health" hint={`${data.items.length} items · ${formatBytes(data.totalBytes)} · last checked ${relTime(lastScan) || "just now"}${data.recovered ? " · index was repaired" : ""}`}>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={refresh}><RefreshCw size={13} /> Refresh filesystem</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); await rebuild(); setBusy(false); }}><Wrench size={13} /> Rebuild index</Button>
          </div>
        </Row>
        <Row label="Export metadata" hint="Saves tags, descriptions and favorites as a JSON file."><Button size="sm" variant="outline" onClick={exportMeta}><DatabaseBackup size={13} /> Export…</Button></Row>
      </Section>

      <Section title="Security" hint="The master password only guards access through this app. It does not encrypt your files — anyone with access to the folder can read them in Finder.">
        <Row label="Master password" hint={settings.hasPassword ? "Set. Required at launch and after auto-lock." : "Not set. Anyone opening the app can see everything."}>
          <div className="flex gap-2"><Button size="sm" variant="outline" onClick={onPassword}><ShieldCheck size={13} /> {settings.hasPassword ? "Change or remove…" : "Set password…"}</Button>{settings.hasPassword && <Button size="sm" variant="soft" onClick={lock}><Lock size={13} /> Lock now</Button>}</div>
        </Row>
        <Row label="Auto-lock" hint="Locks after this much inactivity (needs a master password).">
          <Select value={String(settings.autoLockMinutes ?? 10)} onChange={(e) => onSettings({ autoLockMinutes: Number(e.target.value) })} className="w-36" disabled={!settings.hasPassword}>
            <option value="0">Never</option><option value="1">1 minute</option><option value="5">5 minutes</option><option value="10">10 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option>
          </Select>
        </Row>
      </Section>

      <Section title="Appearance & capture">
        <Row label="Theme">
          <div className="flex gap-1.5">
            {([["ivory", "#fbf8f2"], ["lavender", "#e6dff6"], ["sage", "#dce8d8"], ["night", "#26252f"]] as const).map(([t, c]) => (
              <button key={t} onClick={() => onSettings({ theme: t })} aria-label={`${t} theme`} title={t}
                className={cx("h-8 w-8 rounded-full border-2 transition", (settings.theme ?? "ivory") === t ? "border-lav-d" : "border-line")} style={{ background: c }} />
            ))}
          </div>
        </Row>
        <Row label="Default view">
          <Select value={settings.view ?? "grid"} onChange={(e) => onSettings({ view: e.target.value as Settings["view"] })} className="w-36"><option value="grid">Grid</option><option value="list">List</option><option value="activity">Activity</option></Select>
        </Row>
        <Row label="Default capture category" hint="Used for plain text that isn’t detected as a credential or code.">
          <Select value={settings.defaultCategory ?? "auto"} onChange={(e) => onSettings({ defaultCategory: e.target.value as Settings["defaultCategory"] })} className="w-36"><option value="auto">Note (auto)</option><option value="credential">Credential</option><option value="code">Code</option></Select>
        </Row>
        <Row label="Default destination" hint="Where captures go. Your last manual choice in Quick Capture is remembered and used first.">
          <Select value={settings.defaultDestination ?? "auto"} onChange={(e) => onSettings({ defaultDestination: e.target.value, lastDestination: e.target.value })} className="w-48">
            <option value="auto">Auto (by type)</option>{data.folders.filter((f) => f !== "Favorites").map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </Row>
      </Section>

      <Section title="About">
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-lav-d text-white"><Archive size={18} /></span>
          <div><div className="font-serif text-base">Personal Vault 1.0.0</div><div className="text-xs text-mute">Offline-first. No accounts, no cloud, no telemetry — the app makes no network requests. Built with Tauri 2, React and Rust.</div></div></div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-mute">{folders.slice(0, 9).map((f) => <div key={f} className="truncate rounded-lg bg-bg px-2 py-1">{f}/</div>)}</div>
        <div className="mt-2 text-xs text-mute">Last file change on disk: {formatDate(Math.max(0, ...data.items.map((i) => i.modified)))}</div>
      </Section>
    </div>
  );
}

// ───────── password dialog ─────────

export function PasswordModal({ open, hasPassword, onClose, onDone, toast }: { open: boolean; hasPassword: boolean; onClose: () => void; onDone: () => void; toast: Toast }) {
  const [oldPw, setOld] = useState(""); const [nw, setNw] = useState(""); const [again, setAgain] = useState(""); const [err, setErr] = useState("");
  useEffect(() => { if (open) { setOld(""); setNw(""); setAgain(""); setErr(""); } }, [open]);
  const submit = async (remove: boolean) => {
    if (!remove && nw !== again) { setErr("The new passwords don’t match."); return; }
    try { await api.setPassword(remove ? "" : nw, oldPw); toast(remove ? "Master password removed" : "Master password saved"); onDone(); onClose(); } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <Modal open={open} onClose={onClose} title={hasPassword ? "Change master password" : "Set a master password"} width={420}
      footer={<>{hasPassword && <Button variant="danger" className="mr-auto" onClick={() => submit(true)} disabled={!oldPw}>Remove password</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => submit(false)} disabled={!nw || (hasPassword && !oldPw)}>Save</Button></>}>
      <div className="space-y-3">
        {hasPassword && <div><Label>Current password</Label><Input type="password" value={oldPw} onChange={(e) => setOld(e.target.value)} autoFocus /></div>}
        <div><Label>New password</Label><Input type="password" value={nw} onChange={(e) => setNw(e.target.value)} autoFocus={!hasPassword} /></div>
        <div><Label>Repeat new password</Label><Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit(false)} /></div>
        {err && <div className="rounded-xl bg-rose px-3 py-2 text-rose-d">{err}</div>}
        <p className="text-xs text-mute">Stored only as a salted Argon2 hash. This protects the app, not the files on disk. If you forget it, delete the <span className="selectable">passwordHash</span> line from <span className="selectable">.vault/settings.json</span> to reset.</p>
      </div>
    </Modal>
  );
}

// ───────── lock & setup ─────────

export function LockScreen({ rootName, onUnlock }: { rootName: string; onUnlock: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { if (await api.verifyPassword(pw)) onUnlock(); else { setErr("That password isn’t right."); setPw(""); } } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };
  return (
    <div className="drag-region fixed inset-0 z-[100] grid place-items-center bg-bg">
      <div className="no-drag w-[340px] text-center">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-3xl bg-lav text-lav-d"><Lock size={24} /></div>
        <h1 className="font-serif text-2xl">Vault locked</h1>
        <p className="mb-4 truncate text-mute">{rootName}</p>
        <Input type="password" autoFocus value={pw} onChange={(e) => { setPw(e.target.value); setErr(""); }} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="Master password" className="text-center" />
        {err && <div className="mt-2 text-rose-d">{err}</div>}
        <Button variant="primary" className="mt-3 w-full" onClick={submit} disabled={!pw || busy}>Unlock</Button>
      </div>
    </div>
  );
}

export function SetupScreen({ missing, bootErr, onPick }: { missing: string; bootErr: string; onPick: (p: string) => void }) {
  const [err, setErr] = useState("");
  const pick = async () => {
    try { const r = await openDialog({ directory: true, multiple: false, title: "Choose your Personal Vault folder" }); if (typeof r === "string") onPick(r); } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <div className="drag-region fixed inset-0 z-[100] grid place-items-center bg-bg p-8">
      <div className="no-drag w-full max-w-[520px] rounded-3xl bg-panel p-8 shadow-soft">
        <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-lav-d text-white"><Archive size={22} /></div>
        <h1 className="font-serif text-[28px] leading-tight">Welcome to Personal Vault</h1>
        <p className="mt-2 text-mute">Choose a folder to keep everything in — for example <span className="selectable">Documents/My Personal Data</span>. Your files stay in this folder as ordinary files, and they remain yours even if you uninstall the app.</p>
        {missing && <div className="mt-3 rounded-xl bg-rose px-3 py-2 text-rose-d">Your previous folder “{missing}” can’t be found. Reconnect the drive, or choose another folder.</div>}
        {(bootErr || err) && <div className="mt-3 rounded-xl bg-rose px-3 py-2 text-rose-d">{bootErr || err}</div>}
        <div className="mt-4 rounded-2xl bg-bg p-3 text-xs text-mute">
          Inside it the app creates: Credentials, Documents, Images, Videos, Audio, Notes, Code Snippets, Attachments, Favorites, Custom Collections and a hidden <span className="selectable">.vault</span> folder for its index and settings. Nothing is sent anywhere.
        </div>
        <Button variant="primary" className="mt-5 w-full" onClick={pick}><FolderOpen size={15} /> Choose folder…</Button>
      </div>
    </div>
  );
}
