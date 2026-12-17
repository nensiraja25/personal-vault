import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Check, Eye, EyeOff, FilePlus2, KeyRound, Paperclip, RefreshCw, Star, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errMsg } from "../lib/api";
import type { Kind, Settings } from "../lib/api";
import {
  KIND_FOLDER, KIND_LABEL, buildCred, cx, detectTextType, formatBytes, guessCodeExt, kindOfFile, parseCred, parseTags,
  titleFromText, type Cred, type TextType,
} from "../lib/util";
import { Button, IconBtn, Input, Label, Select, Textarea } from "./ui";
import { KindIcon } from "./icons";

export interface DraftFile { id: string; name: string; size: number; path?: string; blob?: Blob; preview?: string; kind: Kind }
export interface Draft { text: string; files: DraftFile[] }

let seq = 0;
export function fileFromPath(path: string): DraftFile {
  const name = path.split(/[\\/]/).pop() || "file";
  return { id: `f${++seq}`, name, size: 0, path, kind: kindOfFile(name) };
}
const MIME_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/heic": "heic", "image/tiff": "tiff", "image/bmp": "bmp", "image/svg+xml": "svg", "application/pdf": "pdf", "video/mp4": "mp4", "video/quicktime": "mov", "audio/mpeg": "mp3" };
export function fileFromBlob(f: File): DraftFile {
  let name = f.name;
  if (!name || /^image\.(png|jpe?g)$/i.test(name)) {
    const ts = new Date().toISOString().slice(0, 19).replace("T", " ").replace(/:/g, ".");
    name = `Pasted ${f.type.startsWith("image/") ? "image" : "file"} ${ts}.${MIME_EXT[f.type] || "bin"}`;
  }
  const kind = kindOfFile(name);
  return { id: `f${++seq}`, name, size: f.size, blob: f, kind, preview: kind === "image" ? URL.createObjectURL(f) : undefined };
}

// ───────── credential fields ─────────

function genPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_";
  const a = new Uint32Array(20); crypto.getRandomValues(a);
  return Array.from(a, (n) => chars[n % chars.length]).join("");
}

export function CredFields({ value, onChange }: { value: Cred; onChange: (c: Cred) => void }) {
  const [show, setShow] = useState(false);
  const set = (k: keyof Cred) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid grid-cols-2 gap-3">
      <div><Label>Service name</Label><Input value={value.service} onChange={set("service")} placeholder="Netflix" autoFocus /></div>
      <div><Label>Website URL</Label><Input value={value.url} onChange={set("url")} placeholder="https://netflix.com" /></div>
      <div><Label>Username</Label><Input value={value.username} onChange={set("username")} autoCapitalize="off" /></div>
      <div><Label>Email</Label><Input value={value.email} onChange={set("email")} type="text" autoCapitalize="off" /></div>
      <div className="col-span-2">
        <Label>Password</Label>
        <div className="flex gap-2">
          <Input value={value.password} onChange={set("password")} type={show ? "text" : "password"} className="font-mono" autoComplete="off" />
          <IconBtn label={show ? "Hide password" : "Reveal password"} onClick={() => setShow(!show)} className="border border-line">{show ? <EyeOff size={15} /> : <Eye size={15} />}</IconBtn>
          <IconBtn label="Generate a strong password" onClick={() => { onChange({ ...value, password: genPassword() }); setShow(true); }} className="border border-line"><RefreshCw size={15} /></IconBtn>
        </div>
      </div>
      <div className="col-span-2"><Label>Recovery information</Label><Input value={value.recovery} onChange={set("recovery")} placeholder="Backup email, security answers, codes…" /></div>
      <div className="col-span-2"><Label>Additional notes</Label><Textarea rows={3} value={value.notes} onChange={set("notes")} /></div>
    </div>
  );
}

// ───────── composer ─────────

interface Props {
  folders: string[];
  settings: Settings;
  initial?: Draft;
  mode?: "any" | "credential";
  compact?: boolean;
  listenSave?: boolean;
  autoFocus?: boolean;
  destOverride?: string;
  onSaved: (rels: string[]) => void;
  onSettings: (p: Settings) => void;
  onCancel?: () => void;
  toast: (m: string, kind?: "ok" | "err") => void;
}

export function Composer({ folders, settings, initial, mode = "any", compact, listenSave, autoFocus, destOverride, onSaved, onSettings, onCancel, toast }: Props) {
  const [text, setText] = useState(initial?.text ?? "");
  const [files, setFiles] = useState<DraftFile[]>(initial?.files ?? []);
  const [type, setType] = useState<"auto" | TextType>(mode === "credential" ? "credential" : "auto");
  const [credOv, setCredOv] = useState<Cred | null>(null);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [tags, setTags] = useState("");
  const [fav, setFav] = useState(false);
  const [more, setMore] = useState(false);
  const [dest, setDest] = useState(destOverride || settings.lastDestination || settings.defaultDestination || "auto");
  const [saving, setSaving] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);

  const detected = useMemo<TextType>(() => {
    const d = detectTextType(text);
    if (d === "text" && settings.defaultCategory && settings.defaultCategory !== "auto") return settings.defaultCategory;
    return d;
  }, [text, settings.defaultCategory]);
  const eff: TextType = type === "auto" ? detected : type;
  const cred = credOv ?? parseCred(text);
  const hasText = text.trim().length > 0;
  const credFilled = !!(cred.service || cred.username || cred.email || cred.password);
  const canSave = !saving && (mode === "credential" ? credFilled : (eff === "credential" && hasText ? credFilled : hasText) || files.length > 0);

  useEffect(() => { if (autoFocus) ta.current?.focus(); }, [autoFocus]);
  useEffect(() => () => files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const addBlobs = (list: File[]) => {
    const ok: DraftFile[] = [];
    for (const f of list) {
      if (f.size > 300 * 1024 * 1024) { toast(`“${f.name || "file"}” is large. Use Add files or drag it in instead of pasting.`, "err"); continue; }
      ok.push(fileFromBlob(f));
    }
    if (ok.length) setFiles((p) => [...p, ...ok]);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const fl = Array.from(e.clipboardData.files);
    if (fl.length) { e.preventDefault(); addBlobs(fl); }
  };

  const pick = async () => {
    try {
      const r = await openDialog({ multiple: true, directory: false, title: "Add files to Personal Vault" });
      if (!r) return;
      const paths = Array.isArray(r) ? r : [r];
      setFiles((p) => [...p, ...paths.map(fileFromPath)]);
    } catch (e) { toast(errMsg(e), "err"); }
  };

  const removeFile = (id: string) => setFiles((p) => {
    p.filter((f) => f.id === id).forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
    return p.filter((f) => f.id !== id);
  });

  const save = useCallback(async () => {
    if (!canSave) return;
    setSaving(true);
    const tagList = parseTags(tags);
    const base = { description: desc.trim(), tags: tagList, favorite: fav };
    const out: string[] = [];
    const where = (k: Kind) => (dest === "auto" ? KIND_FOLDER[k] : dest);
    try {
      if (mode === "credential" || (eff === "credential" && hasText)) {
        const svc = cred.service.trim() || title.trim() || "Credential";
        out.push(await api.saveText(where("credential"), `${svc}.md`, buildCred({ ...cred, service: svc }), { ...base, title: svc }));
      } else if (hasText) {
        if (eff === "code") {
          const name = title.trim() || titleFromText(text, "Snippet");
          out.push(await api.saveText(where("code"), `${name}.${guessCodeExt(text)}`, text, { ...base, title: title.trim() }));
        } else {
          const name = title.trim() || titleFromText(text);
          out.push(await api.saveText(where("note"), `${name}.md`, text, { ...base, title: title.trim() }));
        }
      }
      for (const f of files) {
        const meta = { ...base, title: files.length === 1 && !hasText ? title.trim() : "" };
        if (f.path) out.push(await api.importFile(f.path, where(f.kind), meta));
        else if (f.blob) out.push(await api.saveBytes(where(f.kind), f.name, new Uint8Array(await f.blob.arrayBuffer()), meta));
      }
      files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
      setText(""); setFiles([]); setCredOv(null); setTitle(""); setDesc(""); setTags(""); setFav(false);
      toast(out.length === 1 ? `Saved to ${out[0].split("/").slice(0, -1).join("/") || "vault"}` : `Saved ${out.length} items`);
      onSaved(out);
    } catch (e) {
      toast(errMsg(e), "err");
      if (out.length) onSaved(out);
    } finally { setSaving(false); }
  }, [canSave, tags, desc, fav, dest, mode, eff, hasText, cred, title, text, files, onSaved, toast]);

  useEffect(() => {
    if (!listenSave) return;
    const h = () => { void save(); };
    window.addEventListener("vault:save", h);
    return () => window.removeEventListener("vault:save", h);
  }, [listenSave, save]);

  const folderOptions = useMemo(() => folders.filter((f) => f !== "Favorites"), [folders]);
  const changeDest = (v: string) => { setDest(v); onSettings({ lastDestination: v }); };

  return (
    <div className={cx("rounded-2xl border border-line bg-panel shadow-soft", compact ? "p-3" : "p-4")} onPaste={onPaste}>
      {mode !== "credential" && (
        <Textarea
          ref={ta} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(10, Math.max(compact ? 2 : 3, text.split("\n").length))}
          placeholder="Type, paste or drop anything — passwords, notes, code, screenshots, files…"
          className="border-0 bg-transparent px-1 text-[14px] leading-relaxed focus:border-0"
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void save(); } }}
        />
      )}

      {files.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {files.map((f) => (
            <div key={f.id} className="group relative flex items-center gap-2 rounded-xl border border-line bg-bg p-1.5 pr-8">
              {f.preview ? <img src={f.preview} alt="" className="h-10 w-10 rounded-lg object-cover" /> : (
                <div className="grid h-10 w-10 place-items-center rounded-lg bg-lav text-lav-d"><KindIcon kind={f.kind} size={18} /></div>
              )}
              <div className="max-w-[180px]">
                <div className="truncate text-xs font-medium">{f.name}</div>
                <div className="text-[11px] text-mute">{KIND_LABEL[f.kind]}{f.size ? ` · ${formatBytes(f.size)}` : ""}</div>
              </div>
              <button onClick={() => removeFile(f.id)} aria-label={`Remove ${f.name}`} className="absolute right-1.5 top-1.5 rounded-md p-0.5 text-mute hover:bg-rose hover:text-rose-d"><X size={13} /></button>
            </div>
          ))}
        </div>
      )}

      {(mode === "credential" || (eff === "credential" && hasText)) && (
        <div className="mt-3 rounded-xl bg-bg p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-mute"><KeyRound size={13} /> Credential details {mode !== "credential" && "— detected from your text, edit if needed"}</div>
          <CredFields value={cred} onChange={setCredOv} />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {mode !== "credential" && hasText && (
          <div className="flex rounded-xl bg-bg p-0.5 text-xs" role="radiogroup" aria-label="Content type">
            {(["auto", "text", "credential", "code"] as const).map((t) => (
              <button key={t} role="radio" aria-checked={type === t} onClick={() => setType(t)}
                className={cx("rounded-[10px] px-2.5 py-1 capitalize transition", type === t ? "bg-panel shadow-sm text-ink" : "text-mute hover:text-ink")}>
                {t === "auto" ? `Auto · ${detected === "text" ? "note" : detected}` : t === "text" ? "note" : t}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" className="h-8 w-40 text-xs" />
          <Select value={dest} onChange={(e) => changeDest(e.target.value)} className="h-8 w-44 text-xs" aria-label="Destination folder">
            <option value="auto">Auto (by type)</option>
            {folderOptions.map((f) => <option key={f} value={f}>{"  ".repeat(f.split("/").length - 1)}{f.split("/").pop()}{f.includes("/") ? ` — ${f.split("/")[0]}` : ""}</option>)}
          </Select>
          <IconBtn label={fav ? "Remove from favorites" : "Add to favorites"} active={fav} onClick={() => setFav(!fav)}><Star size={15} fill={fav ? "currentColor" : "none"} /></IconBtn>
        </div>
      </div>

      {more && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div><Label>Description</Label><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What is this?" /></div>
          <div><Label hint="comma separated">Tags</Label><Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="bank, personal" /></div>
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        {mode !== "credential" && <Button variant="ghost" size="sm" onClick={pick}><Paperclip size={14} /> Add files</Button>}
        <Button variant="ghost" size="sm" onClick={() => setMore(!more)}><FilePlus2 size={14} /> {more ? "Less" : "Description & tags"}</Button>
        <div className="ml-auto flex items-center gap-2">
          {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
          <Button variant="primary" onClick={() => void save()} disabled={!canSave}>
            {saving ? "Saving…" : <><Check size={15} /> Save <span className="opacity-70">⌘↵</span></>}
          </Button>
        </div>
      </div>
    </div>
  );
}
