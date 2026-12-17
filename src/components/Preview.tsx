import { Copy, Eye, EyeOff, ExternalLink, FolderSearch, Pencil, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, assetUrl, copyText, errMsg } from "../lib/api";
import type { Item } from "../lib/api";
import { buildCred, displayName, formatBytes, formatDate, hostOf, KIND_LABEL, parseCred, parseTags, cx, type Cred } from "../lib/util";
import { CredFields } from "./Capture";
import { KIND_TONE, KindIcon } from "./icons";
import { Button, IconBtn, Input, Label, Modal, Textarea } from "./ui";

interface Props {
  item: Item | null;
  root: string;
  onClose: () => void;
  onChanged: () => void;
  onDelete: (i: Item) => void;
  toast: (m: string, kind?: "ok" | "err") => void;
}

export function ItemModal(p: Props) {
  const it = p.item;
  return (
    <Modal open={!!it} onClose={p.onClose} width={it?.kind === "credential" ? 560 : 980}>
      {it && (it.kind === "credential" ? <CredentialView key={it.rel} {...p} item={it} /> : <GenericView key={it.rel} {...p} item={it} />)}
    </Modal>
  );
}

function Actions({ item, onChanged, onDelete, toast, root }: Props & { item: Item }) {
  const run = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { toast(errMsg(e), "err"); } };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant="outline" onClick={() => run(async () => { await api.open(item.rel); await api.touchOpened(item.rel); onChanged(); })}><ExternalLink size={13} /> Open original</Button>
      <Button size="sm" variant="outline" onClick={() => run(() => api.reveal(item.rel))}><FolderSearch size={13} /> Reveal in Finder</Button>
      <Button size="sm" variant="outline" onClick={() => run(async () => { await copyText(`${root}/${item.rel}`); toast("Path copied"); })}><Copy size={13} /> Copy path</Button>
      <Button size="sm" variant={item.favorite ? "soft" : "outline"} onClick={() => run(async () => { await api.setMeta(item.rel, { favorite: !item.favorite }); onChanged(); })}>
        <Star size={13} fill={item.favorite ? "currentColor" : "none"} /> {item.favorite ? "Favorited" : "Favorite"}
      </Button>
      <Button size="sm" variant="danger" className="ml-auto" onClick={() => onDelete(item)}><Trash2 size={13} /> Delete</Button>
    </div>
  );
}

// ───────── credential ─────────

function CopyRow({ label, value, secret, toast }: { label: string; value: string; secret?: boolean; toast: Props["toast"] }) {
  const [show, setShow] = useState(false);
  if (!value) return null;
  return (
    <div className="flex items-center gap-2 rounded-xl bg-bg px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-mute">{label}</div>
        <div className={cx("selectable truncate", secret && "font-mono")}>{secret && !show ? "••••••••••••" : value}</div>
      </div>
      {secret && <IconBtn label={show ? "Hide password" : "Reveal password"} onClick={() => setShow(!show)}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</IconBtn>}
      <IconBtn label={`Copy ${label.toLowerCase()}`} onClick={async () => { await copyText(value, secret ? 30000 : 0); toast(secret ? "Password copied — clipboard clears in 30 s" : `${label} copied`); }}><Copy size={15} /></IconBtn>
    </div>
  );
}

function CredentialView({ item, root, onChanged, onClose, onDelete, toast }: Props & { item: Item }) {
  const [cred, setCred] = useState<Cred | null>(null);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<Cred | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.readText(item.rel).then((t) => { const c = parseCred(t); if (!c.service) c.service = item.title || item.name.replace(/\.\w+$/, ""); setCred(c); }).catch((e) => setErr(errMsg(e)));
    void api.touchOpened(item.rel).catch(() => {});
  }, [item.rel, item.title, item.name]);

  const save = async () => {
    if (!draft) return;
    try {
      await api.writeText(item.rel, buildCred(draft));
      await api.setMeta(item.rel, { title: draft.service });
      setCred(draft); setEdit(false); toast("Credential updated"); onChanged();
    } catch (e) { toast(errMsg(e), "err"); }
  };

  if (err) return <div className="p-4 text-rose-d">{err}</div>;
  if (!cred) return <div className="p-8 text-center text-mute">Loading…</div>;
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <div className={cx("grid h-11 w-11 place-items-center rounded-2xl", KIND_TONE.credential)}><KindIcon kind="credential" size={20} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-serif text-xl">{cred.service}</h2>
          {cred.url && <div className="truncate text-mute">{hostOf(cred.url)}</div>}
        </div>
        {!edit && <Button size="sm" variant="outline" onClick={() => { setDraft(cred); setEdit(true); }}><Pencil size={13} /> Edit</Button>}
        <IconBtn label="Close" onClick={onClose}>✕</IconBtn>
      </div>
      {edit && draft ? (
        <>
          <CredFields value={draft} onChange={setDraft} />
          <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setEdit(false)}>Cancel</Button><Button variant="primary" onClick={save} disabled={!draft.service.trim()}>Save changes</Button></div>
        </>
      ) : (
        <div className="space-y-2">
          <CopyRow label="Username" value={cred.username} toast={toast} />
          <CopyRow label="Email" value={cred.email} toast={toast} />
          <CopyRow label="Password" value={cred.password} secret toast={toast} />
          <CopyRow label="Website" value={cred.url} toast={toast} />
          <CopyRow label="Recovery" value={cred.recovery} toast={toast} />
          {cred.notes && <div className="rounded-xl bg-bg px-3 py-2"><div className="text-[11px] text-mute">Notes</div><div className="selectable whitespace-pre-wrap">{cred.notes}</div></div>}
          <div className="pt-2"><Actions item={item} root={root} onChanged={onChanged} onClose={onClose} onDelete={onDelete} toast={toast} /></div>
          <p className="text-[11px] text-mute">Stored as a readable file: <span className="selectable">{item.rel}</span></p>
        </div>
      )}
    </div>
  );
}

// ───────── generic ─────────

function GenericView({ item, root, onChanged, onClose, onDelete, toast }: Props & { item: Item }) {
  const [text, setText] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [title, setTitle] = useState(item.title);
  const [desc, setDesc] = useState(item.description);
  const [tags, setTags] = useState(item.tags.join(", "));
  const [dur, setDur] = useState<number | null>(null);
  const [mediaErr, setMediaErr] = useState(false);
  const url = assetUrl(root, item.rel);
  const isText = item.kind === "note" || item.kind === "code";
  const dirty = title !== item.title || desc !== item.description || tags !== item.tags.join(", ");
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    void api.touchOpened(item.rel).catch(() => {});
    if (isText) api.readText(item.rel).then(setText).catch((e) => setText(`⚠ ${errMsg(e)}`));
  }, [item.rel, isText]);

  const saveMeta = async () => {
    try { await api.setMeta(item.rel, { title, description: desc, tags: parseTags(tags) }); toast("Details saved"); onChanged(); } catch (e) { toast(errMsg(e), "err"); }
  };
  const saveText = async () => {
    try { await api.writeText(item.rel, draft); setText(draft); setEditing(false); toast("Saved"); onChanged(); } catch (e) { toast(errMsg(e), "err"); }
  };

  return (
    <div className="grid grid-cols-[1fr_280px] gap-5">
      <div className="min-w-0">
        <div className="mb-3 flex items-center gap-2">
          <div className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-xl", KIND_TONE[item.kind])}><KindIcon kind={item.kind} /></div>
          <h2 className="truncate font-serif text-lg">{displayName(item)}</h2>
          <div className="ml-auto flex gap-1">
            {isText && !editing && <Button size="sm" variant="outline" onClick={() => { setDraft(text ?? ""); setEditing(true); }}><Pencil size={13} /> Edit</Button>}
            <IconBtn label="Close" onClick={onClose}>✕</IconBtn>
          </div>
        </div>
        <div className="grid min-h-[320px] place-items-center overflow-hidden rounded-2xl bg-bg">
          {item.kind === "image" && <img src={url} alt={displayName(item)} className="max-h-[60vh] max-w-full object-contain" onError={() => setMediaErr(true)} />}
          {item.kind === "video" && <video ref={media} src={url} controls preload="metadata" className="max-h-[60vh] w-full" onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onError={() => setMediaErr(true)} />}
          {item.kind === "audio" && <audio ref={media} src={url} controls preload="metadata" className="w-[90%]" onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onError={() => setMediaErr(true)} />}
          {item.kind === "pdf" && <iframe src={url} title={item.name} className="h-[62vh] w-full border-0 bg-white" />}
          {isText && (editing ? (
            <div className="w-full self-stretch p-2">
              <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} className="h-[52vh] font-mono text-[12.5px]" autoFocus
                onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saveText(); } }} />
              <div className="mt-2 flex justify-end gap-2"><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button variant="primary" onClick={saveText}>Save changes</Button></div>
            </div>
          ) : (
            <pre className="selectable max-h-[62vh] w-full self-stretch overflow-auto whitespace-pre-wrap p-4 font-mono text-[12.5px] leading-relaxed">{text ?? "Loading…"}</pre>
          ))}
          {(item.kind === "document" || item.kind === "other") && (
            <div className="p-10 text-center">
              <div className={cx("mx-auto mb-3 grid h-16 w-16 place-items-center rounded-3xl", KIND_TONE[item.kind])}><KindIcon kind={item.kind} size={28} /></div>
              <div className="mb-3 text-mute">No in-app preview for .{item.ext || "this"} files.</div>
              <Button variant="primary" onClick={() => api.open(item.rel).catch((e) => toast(errMsg(e), "err"))}><ExternalLink size={14} /> Open with default app</Button>
            </div>
          )}
          {mediaErr && <div className="p-6 text-center text-mute">This format can’t be previewed here. Use “Open original”.</div>}
        </div>
        <div className="mt-3"><Actions item={item} root={root} onChanged={onChanged} onClose={onClose} onDelete={onDelete} toast={toast} /></div>
      </div>

      <aside className="space-y-3 border-l border-line pl-5">
        <div><Label>Title</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={item.name} /></div>
        <div><Label>Description</Label><Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
        <div><Label hint="comma separated">Tags</Label><Input value={tags} onChange={(e) => setTags(e.target.value)} /></div>
        {dirty && <Button variant="primary" size="sm" onClick={saveMeta}>Save details</Button>}
        <dl className="space-y-1.5 pt-2 text-xs">
          {([
            ["Type", `${KIND_LABEL[item.kind]}${item.ext ? ` · .${item.ext}` : ""}`],
            ["Size", formatBytes(item.size)],
            ...(dur ? [["Duration", fmtDur(dur)]] : []),
            ["Added", formatDate(item.added)],
            ["Created", formatDate(item.created)],
            ["Modified", formatDate(item.modified)],
            ["Location", item.rel.includes("/") ? item.rel.slice(0, item.rel.lastIndexOf("/")) : "Vault"],
          ] as [string, string][]).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3"><dt className="text-mute">{k}</dt><dd className="selectable text-right">{v}</dd></div>
          ))}
        </dl>
      </aside>
    </div>
  );
}

const fmtDur = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};
