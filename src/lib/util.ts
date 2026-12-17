import type { Item, Kind } from "./api";

export const TOP_FOLDERS = [
  "Credentials", "Documents", "Images", "Videos", "Audio", "Notes", "Code Snippets", "Attachments", "Favorites", "Custom Collections",
];

export const KIND_LABEL: Record<Kind, string> = {
  credential: "Credential", note: "Note", code: "Code", image: "Image", video: "Video",
  audio: "Audio", pdf: "PDF", document: "Document", other: "File",
};

export const KIND_FOLDER: Record<Kind, string> = {
  credential: "Credentials", note: "Notes", code: "Code Snippets", image: "Images", video: "Videos",
  audio: "Audio", pdf: "Documents", document: "Documents", other: "Attachments",
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

export function formatDate(ms: number, withTime = true): string {
  if (!ms) return "—";
  const d = new Date(ms);
  return d.toLocaleString(undefined, withTime
    ? { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }
    : { day: "numeric", month: "short", year: "numeric" });
}

export function relTime(ms: number): string {
  if (!ms) return "";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return formatDate(ms, false);
}

export function dayLabel(ms: number): string {
  const d = new Date(ms); const t = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (same(d, t)) return "Today";
  if (same(d, y)) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}

export const displayName = (i: Item) => i.title || i.name;
export const folderOf = (rel: string) => rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
export const baseName = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
export const stripExt = (n: string) => (n.lastIndexOf(".") > 0 ? n.slice(0, n.lastIndexOf(".")) : n);

export function kindOfFile(name: string): Kind {
  const e = (name.split(".").pop() || "").toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg", "avif"].includes(e)) return "image";
  if (["mp4", "mov", "m4v", "webm", "mkv", "avi"].includes(e)) return "video";
  if (["mp3", "m4a", "wav", "aac", "flac", "ogg", "aiff", "aif"].includes(e)) return "audio";
  if (e === "pdf") return "pdf";
  if (["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "rtf", "odt", "ods", "csv"].includes(e)) return "document";
  if (["txt", "md", "markdown"].includes(e)) return "note";
  return "other";
}

// ───────── content detection ─────────

export type TextType = "text" | "credential" | "code";

const FIELD_RE = /^\s*[-*]?\s*\**\s*(username|user name|user id|userid|user|login|email|e-mail|mail|password|passcode|passwd|pass|pwd|url|website|site|link|service|recovery|recovery info|recovery email|backup code|backup codes)\s*\**\s*[:=]\s*\**\s*(.+?)\s*$/i;

export function detectTextType(text: string): TextType {
  const t = text.trim();
  if (!t) return "text";
  const fields = t.split("\n").map((l) => l.match(FIELD_RE)?.[1]?.toLowerCase()).filter(Boolean) as string[];
  const hasPw = fields.some((f) => ["password", "passcode", "passwd", "pass", "pwd"].includes(f));
  if (hasPw && fields.length >= 2) return "credential";
  if (hasPw && t.split("\n").length <= 4) return "credential";
  let score = 0;
  if (/```/.test(t)) score += 3;
  if (/^\s*(import|from|export|const|let|var|function|def|class|public|private|package|#include|using)\b/m.test(t)) score += 2;
  if (/=>|\bfunction\s*\(|\breturn\b|\bdef\s+\w+\(|console\.log|System\.out|println!|fmt\.Println/.test(t)) score += 2;
  if ((t.match(/[{};]\s*$/gm) || []).length >= 3) score += 2;
  if (/^\s*<[a-z][^>]*>.*<\/[a-z]+>\s*$/im.test(t) || /<!doctype html|<html/i.test(t)) score += 3;
  if (/\bSELECT\b[\s\S]+\bFROM\b/i.test(t)) score += 3;
  if (/^#!\/(usr\/)?bin\//.test(t)) score += 3;
  return score >= 3 ? "code" : "text";
}

export function guessCodeExt(code: string): string {
  const fence = code.match(/^```(\w+)/m)?.[1]?.toLowerCase();
  const map: Record<string, string> = { javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx", python: "py", py: "py", rust: "rs", rs: "rs", go: "go", java: "java", sql: "sql", bash: "sh", sh: "sh", zsh: "sh", html: "html", css: "css", json: "json", yaml: "yml", yml: "yml", swift: "swift", php: "php", ruby: "rb", c: "c", cpp: "cpp" };
  if (fence && map[fence]) return map[fence];
  if (/^#!\/.*(ba)?sh/.test(code) || /^\s*(echo|sudo|cd|ls|brew|npm|git)\s/m.test(code)) return "sh";
  if (/<!doctype html|<html|<div|<\/\w+>/i.test(code)) return "html";
  if (/\bSELECT\b[\s\S]+\bFROM\b/i.test(code)) return "sql";
  if (/^\s*def\s+\w+\(.*\):|^\s*import\s+\w+$|^\s*from\s+\w+\s+import/m.test(code)) return "py";
  if (/\bfn\s+\w+\(|let\s+mut\b|println!/.test(code)) return "rs";
  if (/^package\s+main|fmt\.Println/m.test(code)) return "go";
  if (/\b(const|let|var)\s+\w+\s*=|=>|console\.log/.test(code)) return "js";
  try { JSON.parse(code); return "json"; } catch { /* not json */ }
  return "txt";
}

export function titleFromText(text: string, fallback = "Note"): string {
  const first = text.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) || "";
  const t = first.length > 60 ? first.slice(0, 60).trim() : first;
  return t || `${fallback} ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}`;
}

// ───────── credentials ─────────

export interface Cred {
  service: string; url: string; username: string; email: string; password: string; recovery: string; notes: string;
}
export const emptyCred = (): Cred => ({ service: "", url: "", username: "", email: "", password: "", recovery: "", notes: "" });

const KEYMAP: Record<string, keyof Cred> = {
  service: "service", website: "url", url: "url", site: "url", link: "url",
  username: "username", "user name": "username", "user id": "username", userid: "username", user: "username", login: "username",
  email: "email", "e-mail": "email", mail: "email",
  password: "password", passcode: "password", passwd: "password", pass: "password", pwd: "password",
  recovery: "recovery", "recovery info": "recovery", "recovery email": "recovery", "backup code": "recovery", "backup codes": "recovery",
};

export function parseCred(text: string): Cred {
  const c = emptyCred();
  const lines = text.split("\n");
  const rest: string[] = [];
  let inNotes = false;
  const notes: string[] = [];
  let heading = "";
  for (const raw of lines) {
    if (/^##\s*notes\s*$/i.test(raw.trim())) { inNotes = true; continue; }
    if (inNotes) { notes.push(raw); continue; }
    const m = raw.match(FIELD_RE);
    if (m) {
      const key = KEYMAP[m[1].toLowerCase()];
      if (key && !c[key]) { c[key] = m[2].replace(/\*\*$/, "").trim(); continue; }
    }
    const h = raw.match(/^#\s+(.+)$/);
    if (h && !heading) { heading = h[1].trim(); continue; }
    if (raw.trim()) rest.push(raw);
  }
  c.notes = (inNotes ? notes.join("\n").trim() : rest.join("\n").trim());
  if (!c.service) {
    c.service = heading || (c.url ? hostOf(c.url) : "");
  }
  return c;
}

export function hostOf(u: string): string {
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u; }
}

export function buildCred(c: Cred): string {
  const row = (k: string, v: string) => `- **${k}:** ${v}`;
  return [
    `# ${c.service || "Untitled credential"}`, "",
    row("Service", c.service), row("Website", c.url), row("Username", c.username), row("Email", c.email),
    row("Password", c.password), row("Recovery", c.recovery), "",
    "## Notes", "", c.notes, "",
  ].join("\n");
}

// ───────── search ─────────

export function searchItems(items: Item[], query: string): Item[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return items;
  const scored: [Item, number][] = [];
  for (const it of items) {
    const title = `${it.title} ${it.name}`.toLowerCase();
    const meta = `${it.description} ${it.tags.join(" ")} ${it.rel.slice(0, it.rel.lastIndexOf("/") + 1)} ${it.kind}`.toLowerCase();
    const body = it.snippet.toLowerCase();
    let score = 0, ok = true;
    for (const t of tokens) {
      if (title.includes(t)) score += title.startsWith(t) ? 6 : 4;
      else if (meta.includes(t)) score += 2;
      else if (body.includes(t)) score += 1;
      else { ok = false; break; }
    }
    if (ok) scored.push([it, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || b[0].modified - a[0].modified).map((s) => s[0]);
}

export function parseTags(s: string): string[] {
  return Array.from(new Set(s.split(/[,\n]/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean)));
}

export function folderTree(folders: string[]): string[] {
  return folders.filter((f) => !!f);
}

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");
