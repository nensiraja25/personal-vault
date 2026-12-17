//! Core vault logic. Pure std + serde + argon2, so it can be unit tested without a GUI.
//! The filesystem is the source of truth; `.vault/index.json` only stores metadata.

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_FOLDERS: [&str; 10] = [
    "Credentials",
    "Documents",
    "Images",
    "Videos",
    "Audio",
    "Notes",
    "Code Snippets",
    "Attachments",
    "Favorites",
    "Custom Collections",
];

pub type Res<T> = Result<T, String>;

// ───────────────────────── helpers ─────────────────────────

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
fn now_nanos() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
}

pub fn io_msg(e: &std::io::Error, ctx: &str) -> String {
    use std::io::ErrorKind::*;
    match e.kind() {
        PermissionDenied => format!(
            "{ctx}: permission denied. Allow Personal Vault to access this folder in System Settings → Privacy & Security → Files and Folders (or Full Disk Access)."
        ),
        StorageFull => format!("{ctx}: the disk is full. Free some space and try again."),
        NotFound => format!("{ctx}: file or folder not found. It may have been moved or deleted outside the app."),
        _ => format!("{ctx}: {e}"),
    }
}

fn vault_dir(root: &Path) -> PathBuf {
    root.join(".vault")
}
fn index_path(root: &Path) -> PathBuf {
    vault_dir(root).join("index.json")
}
fn settings_path(root: &Path) -> PathBuf {
    vault_dir(root).join("settings.json")
}
fn trash_dir(root: &Path) -> PathBuf {
    vault_dir(root).join("trash")
}

/// Join a user-supplied relative path onto the root. Rejects absolute paths, `..`,
/// hidden components (so `.vault` can't be touched) and symlink escapes.
pub fn safe_join(root: &Path, rel: &str) -> Res<PathBuf> {
    let mut out = root.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(s) => {
                if s.to_string_lossy().starts_with('.') {
                    return Err("Hidden or internal paths cannot be used.".into());
                }
                out.push(s);
            }
            Component::CurDir => {}
            _ => return Err("Invalid path.".into()),
        }
    }
    let croot = root.canonicalize().map_err(|e| io_msg(&e, "Storage folder unavailable"))?;
    let mut anc = out.clone();
    while !anc.exists() {
        if !anc.pop() {
            return Err("Invalid path.".into());
        }
    }
    let canc = anc.canonicalize().map_err(|e| io_msg(&e, "Invalid path"))?;
    if !canc.starts_with(&croot) {
        return Err("Path escapes the storage folder.".into());
    }
    Ok(out)
}

pub fn rel_of(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .map(|r| {
            r.components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

pub fn sanitize_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c })
        .collect();
    let mut s = cleaned.trim().trim_start_matches('.').trim().to_string();
    if s.chars().count() > 120 {
        s = s.chars().take(120).collect();
    }
    if s.is_empty() {
        "Untitled".into()
    } else {
        s
    }
}

fn split_name(name: &str) -> (String, String) {
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

/// Atomically reserve a new, unused file name in `dir` (never overwrites).
fn reserve_file(dir: &Path, name: &str) -> Res<PathBuf> {
    let name = sanitize_name(name);
    let (stem, ext) = split_name(&name);
    for n in 1..10_000u32 {
        let cand = if n == 1 { name.clone() } else { format!("{stem} ({n}){ext}") };
        let p = dir.join(&cand);
        match fs::OpenOptions::new().write(true).create_new(true).open(&p) {
            Ok(_) => return Ok(p),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(io_msg(&e, "Could not create file")),
        }
    }
    Err("Could not find a free file name.".into())
}

fn reserve_dir(dir: &Path, name: &str) -> Res<PathBuf> {
    let name = sanitize_name(name);
    for n in 1..10_000u32 {
        let cand = if n == 1 { name.clone() } else { format!("{name} ({n})") };
        let p = dir.join(&cand);
        match fs::create_dir(&p) {
            Ok(_) => return Ok(p),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(io_msg(&e, "Could not create folder")),
        }
    }
    Err("Could not find a free folder name.".into())
}

/// Write via a temp file in the same directory, fsync, then rename over the target.
pub fn atomic_write(target: &Path, bytes: &[u8]) -> Res<()> {
    let dir = target.parent().ok_or("Invalid path.")?;
    let fname = target.file_name().ok_or("Invalid path.")?.to_string_lossy().to_string();
    let tmp = dir.join(format!(".{fname}.{}.tmp", now_nanos()));
    let r = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, target)
    })();
    if let Err(e) = r {
        let _ = fs::remove_file(&tmp);
        return Err(io_msg(&e, "Could not save file"));
    }
    Ok(())
}

fn atomic_copy(src: &Path, target: &Path) -> Res<()> {
    let dir = target.parent().ok_or("Invalid path.")?;
    let fname = target.file_name().ok_or("Invalid path.")?.to_string_lossy().to_string();
    let tmp = dir.join(format!(".{fname}.{}.tmp", now_nanos()));
    let r = (|| -> std::io::Result<()> {
        fs::copy(src, &tmp)?;
        fs::File::open(&tmp)?.sync_all()?;
        fs::rename(&tmp, target)
    })();
    if let Err(e) = r {
        let _ = fs::remove_file(&tmp);
        return Err(io_msg(&e, "Could not copy file"));
    }
    Ok(())
}

// ───────────────────────── data model ─────────────────────────

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub added: i64,
    pub last_opened: i64,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub struct Index {
    pub version: u32,
    pub updated: i64,
    pub items: HashMap<String, Meta>,
}

#[derive(Serialize, Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct MetaIn {
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub favorite: bool,
}

#[derive(Serialize, Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct MetaPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub tags: Option<Vec<String>>,
    pub favorite: Option<bool>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ItemOut {
    pub rel: String,
    pub name: String,
    pub ext: String,
    pub kind: String,
    pub size: u64,
    pub modified: i64,
    pub created: i64,
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub added: i64,
    pub last_opened: i64,
    pub snippet: String,
}

#[derive(Serialize, Debug, Default, Clone)]
pub struct Changes {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub renamed: Vec<(String, String)>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub items: Vec<ItemOut>,
    pub folders: Vec<String>,
    pub changes: Changes,
    pub recovered: Option<String>,
    pub total_bytes: u64,
}

// ───────────────────────── init & index ─────────────────────────

pub fn init(root: &Path) -> Res<()> {
    if !root.is_dir() {
        return Err("The selected storage folder does not exist.".into());
    }
    for f in DEFAULT_FOLDERS {
        fs::create_dir_all(root.join(f)).map_err(|e| io_msg(&e, "Could not create folder structure"))?;
    }
    fs::create_dir_all(vault_dir(root)).map_err(|e| io_msg(&e, "Could not create .vault"))?;
    fs::create_dir_all(trash_dir(root)).map_err(|e| io_msg(&e, "Could not create trash"))?;
    if !settings_path(root).exists() {
        atomic_write(&settings_path(root), b"{}")?;
    }
    if !index_path(root).exists() {
        let idx = Index { version: 1, updated: now_ms(), items: HashMap::new() };
        atomic_write(&index_path(root), serde_json::to_string_pretty(&idx).unwrap().as_bytes())?;
    }
    Ok(())
}

/// Loads the index; if it is corrupt, tries the backup, otherwise quarantines it and starts fresh.
pub fn load_index(root: &Path) -> (Index, Option<String>) {
    let p = index_path(root);
    match fs::read_to_string(&p) {
        Ok(s) => match serde_json::from_str::<Index>(&s) {
            Ok(i) => return (i, None),
            Err(_) => {
                let bak = p.with_extension("json.bak");
                let quarantine = vault_dir(root).join(format!("index.json.corrupt-{}", now_ms()));
                let _ = fs::rename(&p, &quarantine);
                if let Ok(b) = fs::read_to_string(&bak) {
                    if let Ok(i) = serde_json::from_str::<Index>(&b) {
                        return (i, Some("The index was damaged and was restored from its backup.".into()));
                    }
                }
                return (
                    Index { version: 1, ..Default::default() },
                    Some("The index was damaged and has been rebuilt from your files. Tags, descriptions and favorites could not be recovered.".into()),
                );
            }
        },
        Err(_) => (Index { version: 1, ..Default::default() }, None),
    }
}

pub fn save_index(root: &Path, idx: &mut Index) -> Res<()> {
    idx.version = 1;
    idx.updated = now_ms();
    let p = index_path(root);
    if p.exists() {
        let _ = fs::copy(&p, p.with_extension("json.bak"));
    }
    atomic_write(&p, serde_json::to_string_pretty(idx).map_err(|e| e.to_string())?.as_bytes())
}

fn with_index<T>(root: &Path, f: impl FnOnce(&mut Index) -> Res<T>) -> Res<T> {
    let (mut idx, _) = load_index(root);
    let out = f(&mut idx)?;
    save_index(root, &mut idx)?;
    Ok(out)
}

fn migrate_prefix(idx: &mut Index, from: &str, to: &str) {
    let keys: Vec<String> = idx
        .items
        .keys()
        .filter(|k| k.as_str() == from || k.starts_with(&format!("{from}/")))
        .cloned()
        .collect();
    for k in keys {
        if let Some(m) = idx.items.remove(&k) {
            let nk = format!("{to}{}", &k[from.len()..]);
            idx.items.insert(nk, m);
        }
    }
}

// ───────────────────────── scanning ─────────────────────────

const IMG: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg", "avif"];
const VID: &[&str] = &["mp4", "mov", "m4v", "webm", "mkv", "avi"];
const AUD: &[&str] = &["mp3", "m4a", "wav", "aac", "flac", "ogg", "aiff", "aif"];
const TXT: &[&str] = &["txt", "md", "markdown"];
const CODE: &[&str] = &[
    "js", "ts", "tsx", "jsx", "py", "rs", "go", "java", "c", "h", "cpp", "cs", "rb", "php", "sh", "zsh", "sql", "html",
    "css", "json", "yml", "yaml", "toml", "swift", "kt", "xml",
];
const DOC: &[&str] = &[
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "rtf", "odt", "ods", "csv",
];

pub fn kind_for(rel: &str, ext: &str) -> String {
    let top = rel.split('/').next().unwrap_or("");
    let e = ext.to_lowercase();
    let e = e.as_str();
    if top == "Credentials" && (TXT.contains(&e) || e.is_empty()) {
        return "credential".into();
    }
    if top == "Code Snippets" && (CODE.contains(&e) || TXT.contains(&e)) {
        return "code".into();
    }
    if IMG.contains(&e) {
        "image"
    } else if VID.contains(&e) {
        "video"
    } else if AUD.contains(&e) {
        "audio"
    } else if e == "pdf" {
        "pdf"
    } else if TXT.contains(&e) {
        "note"
    } else if CODE.contains(&e) {
        "code"
    } else if DOC.contains(&e) {
        "document"
    } else {
        "other"
    }
    .into()
}

fn ms(t: std::io::Result<SystemTime>) -> i64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn snippet_for(path: &Path, kind: &str, size: u64) -> String {
    let texty = matches!(kind, "credential" | "note" | "code");
    if !texty || size > 2_000_000 {
        return String::new();
    }
    let mut buf = vec![0u8; 4000];
    let n = fs::File::open(path).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    let s = String::from_utf8_lossy(&buf[..n]).to_string();
    if kind == "credential" {
        // Never ship secrets into the search/preview cache.
        return s
            .lines()
            .filter(|l| {
                let l = l.to_lowercase();
                !(l.contains("password") || l.contains("passwd") || l.contains("pwd") || l.contains("secret") || l.contains("recovery"))
            })
            .collect::<Vec<_>>()
            .join("\n");
    }
    s
}

struct Found {
    rel: String,
    size: u64,
    modified: i64,
    created: i64,
}

fn walk(root: &Path, dir: &Path, files: &mut Vec<Found>, folders: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let p = e.path();
        if ft.is_dir() {
            folders.push(rel_of(root, &p));
            walk(root, &p, files, folders);
        } else if ft.is_file() {
            if let Ok(m) = e.metadata() {
                files.push(Found { rel: rel_of(root, &p), size: m.len(), modified: ms(m.modified()), created: ms(m.created()) });
            }
        }
    }
}

/// Walk the filesystem, reconcile with the index (detect added / removed / renamed), return everything.
pub fn scan(root: &Path) -> Res<ScanResult> {
    if !root.is_dir() {
        return Err("The storage folder is not available. Is the drive connected?".into());
    }
    init(root)?;
    let (mut idx, recovered) = load_index(root);
    let mut files = Vec::new();
    let mut folders = Vec::new();
    walk(root, root, &mut files, &mut folders);
    folders.sort();

    let found: HashSet<&str> = files.iter().map(|f| f.rel.as_str()).collect();
    let mut changes = Changes::default();
    let mut dirty = recovered.is_some();

    let missing: Vec<String> = idx.items.keys().filter(|k| !found.contains(k.as_str())).cloned().collect();
    let new_rels: Vec<&Found> = files.iter().filter(|f| !idx.items.contains_key(&f.rel)).collect();
    let mut consumed_new: HashSet<String> = HashSet::new();

    // Rename/move detection made outside the app: same size + same unique candidate.
    let mut handled_missing: HashSet<String> = HashSet::new();
    for m in &missing {
        let msize = idx.items.get(m).map(|x| x.size).unwrap_or(0);
        if msize == 0 {
            continue;
        }
        let same_name = Path::new(m).file_name();
        let cands: Vec<&&Found> = new_rels
            .iter()
            .filter(|n| n.size == msize && !consumed_new.contains(&n.rel))
            .collect();
        let pick = cands
            .iter()
            .find(|n| Path::new(&n.rel).file_name() == same_name)
            .copied()
            .or_else(|| {
                let other_missing_same = missing.iter().filter(|o| idx.items.get(*o).map(|x| x.size) == Some(msize)).count();
                if cands.len() == 1 && other_missing_same == 1 { Some(cands[0]) } else { None }
            });
        if let Some(n) = pick {
            if let Some(meta) = idx.items.remove(m) {
                idx.items.insert(n.rel.clone(), meta);
            }
            consumed_new.insert(n.rel.clone());
            handled_missing.insert(m.clone());
            changes.renamed.push((m.clone(), n.rel.clone()));
            dirty = true;
        }
    }
    for m in &missing {
        if !handled_missing.contains(m) {
            idx.items.remove(m);
            changes.removed.push(m.clone());
            dirty = true;
        }
    }
    for f in &files {
        if !idx.items.contains_key(&f.rel) {
            let added = if f.created > 0 { f.created } else { f.modified };
            idx.items.insert(f.rel.clone(), Meta { added, size: f.size, ..Default::default() });
            changes.added.push(f.rel.clone());
            dirty = true;
        } else if let Some(m) = idx.items.get_mut(&f.rel) {
            if m.size != f.size {
                m.size = f.size;
                dirty = true;
            }
        }
    }
    if dirty {
        save_index(root, &mut idx)?;
    }

    let mut total = 0u64;
    let mut items = Vec::with_capacity(files.len());
    for f in &files {
        total += f.size;
        let name = Path::new(&f.rel).file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let ext = Path::new(&name).extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let kind = kind_for(&f.rel, &ext);
        let m = idx.items.get(&f.rel).cloned().unwrap_or_default();
        let snippet = snippet_for(&root.join(&f.rel), &kind, f.size);
        items.push(ItemOut {
            rel: f.rel.clone(),
            name,
            ext,
            kind,
            size: f.size,
            modified: f.modified,
            created: f.created,
            title: m.title,
            description: m.description,
            tags: m.tags,
            favorite: m.favorite,
            added: m.added,
            last_opened: m.last_opened,
            snippet,
        });
    }
    Ok(ScanResult { items, folders, changes, recovered, total_bytes: total })
}

/// Rebuild the index from the filesystem. Metadata for files that still exist is kept.
pub fn rebuild_index(root: &Path) -> Res<ScanResult> {
    scan(root)
}

// ───────────────────────── writing items ─────────────────────────

fn folder_path(root: &Path, folder: &str) -> Res<PathBuf> {
    let p = safe_join(root, folder)?;
    fs::create_dir_all(&p).map_err(|e| io_msg(&e, "Could not create destination folder"))?;
    Ok(p)
}

fn register(root: &Path, rel: String, size: u64, m: &MetaIn) -> Res<()> {
    with_index(root, |idx| {
        idx.items.insert(
            rel,
            Meta {
                title: m.title.clone(),
                description: m.description.clone(),
                tags: m.tags.clone(),
                favorite: m.favorite,
                added: now_ms(),
                last_opened: 0,
                size,
            },
        );
        Ok(())
    })
}

pub fn save_bytes(root: &Path, folder: &str, filename: &str, bytes: &[u8], m: &MetaIn) -> Res<String> {
    let dir = folder_path(root, folder)?;
    let target = reserve_file(&dir, filename)?;
    if let Err(e) = atomic_write(&target, bytes) {
        let _ = fs::remove_file(&target);
        return Err(e);
    }
    let rel = rel_of(root, &target);
    register(root, rel.clone(), bytes.len() as u64, m)?;
    Ok(rel)
}

pub fn save_text(root: &Path, folder: &str, filename: &str, content: &str, m: &MetaIn) -> Res<String> {
    save_bytes(root, folder, filename, content.as_bytes(), m)
}

/// Copy an external file into the vault, preserving the original bytes (no conversion).
pub fn import_file(root: &Path, src: &Path, folder: &str, m: &MetaIn) -> Res<String> {
    let md = fs::metadata(src).map_err(|e| io_msg(&e, "Could not read the file to import"))?;
    if !md.is_file() {
        return Err("Only files can be imported (not folders).".into());
    }
    let dir = folder_path(root, folder)?;
    let name = src.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    let target = reserve_file(&dir, &name)?;
    if let Err(e) = atomic_copy(src, &target) {
        let _ = fs::remove_file(&target);
        return Err(e);
    }
    let rel = rel_of(root, &target);
    register(root, rel.clone(), md.len(), m)?;
    Ok(rel)
}

pub fn read_text(root: &Path, rel: &str) -> Res<String> {
    let p = safe_join(root, rel)?;
    let md = fs::metadata(&p).map_err(|e| io_msg(&e, "Could not read file"))?;
    if md.len() > 5_000_000 {
        return Err("This file is too large to open as text.".into());
    }
    let b = fs::read(&p).map_err(|e| io_msg(&e, "Could not read file"))?;
    Ok(String::from_utf8_lossy(&b).to_string())
}

pub fn write_text(root: &Path, rel: &str, content: &str) -> Res<()> {
    let p = safe_join(root, rel)?;
    if !p.is_file() {
        return Err("That file no longer exists.".into());
    }
    atomic_write(&p, content.as_bytes())?;
    let size = content.len() as u64;
    with_index(root, |idx| {
        if let Some(m) = idx.items.get_mut(rel) {
            m.size = size;
        }
        Ok(())
    })
}

pub fn set_meta(root: &Path, rel: &str, patch: &MetaPatch) -> Res<()> {
    safe_join(root, rel)?;
    with_index(root, |idx| {
        let m = idx.items.entry(rel.to_string()).or_insert_with(|| Meta { added: now_ms(), ..Default::default() });
        if let Some(v) = &patch.title { m.title = v.clone(); }
        if let Some(v) = &patch.description { m.description = v.clone(); }
        if let Some(v) = &patch.tags { m.tags = v.clone(); }
        if let Some(v) = patch.favorite { m.favorite = v; }
        Ok(())
    })
}

pub fn touch_opened(root: &Path, rel: &str) -> Res<()> {
    with_index(root, |idx| {
        if let Some(m) = idx.items.get_mut(rel) {
            m.last_opened = now_ms();
        }
        Ok(())
    })
}

// ───────────────────────── folders & moves ─────────────────────────

fn is_protected(rel: &str) -> bool {
    !rel.contains('/') && DEFAULT_FOLDERS.contains(&rel)
}

pub fn create_folder(root: &Path, parent: &str, name: &str) -> Res<String> {
    let pdir = safe_join(root, parent)?;
    if !pdir.is_dir() {
        return Err("The parent folder does not exist.".into());
    }
    let clean = sanitize_name(name);
    if pdir.join(&clean).exists() {
        return Err(format!("A folder or file named “{clean}” already exists here."));
    }
    let p = reserve_dir(&pdir, &clean)?;
    Ok(rel_of(root, &p))
}

pub fn rename_path(root: &Path, rel: &str, new_name: &str) -> Res<String> {
    if is_protected(rel) {
        return Err("The built-in folders cannot be renamed.".into());
    }
    let from = safe_join(root, rel)?;
    if !from.exists() {
        return Err("That item no longer exists.".into());
    }
    let clean = sanitize_name(new_name);
    let to = from.parent().ok_or("Invalid path.")?.join(&clean);
    if to == from {
        return Ok(rel.to_string());
    }
    if to.exists() {
        return Err(format!("“{clean}” already exists in this folder."));
    }
    fs::rename(&from, &to).map_err(|e| io_msg(&e, "Could not rename"))?;
    let new_rel = rel_of(root, &to);
    with_index(root, |idx| {
        migrate_prefix(idx, rel, &new_rel);
        Ok(())
    })?;
    Ok(new_rel)
}

pub fn move_path(root: &Path, rel: &str, dest_folder: &str) -> Res<String> {
    if is_protected(rel) {
        return Err("The built-in folders cannot be moved.".into());
    }
    let from = safe_join(root, rel)?;
    let dest = folder_path(root, dest_folder)?;
    if !from.exists() {
        return Err("That item no longer exists.".into());
    }
    if from.is_dir() && (dest == from || dest.starts_with(&from)) {
        return Err("A folder cannot be moved into itself.".into());
    }
    if from.parent() == Some(dest.as_path()) {
        return Ok(rel.to_string());
    }
    let name = from.file_name().unwrap().to_string_lossy().to_string();
    let to = if from.is_dir() {
        let p = reserve_dir(&dest, &name)?;
        let _ = fs::remove_dir(&p); // reserved only to find a free name; rename below replaces the empty dir
        p
    } else {
        let p = reserve_file(&dest, &name)?;
        let _ = fs::remove_file(&p);
        p
    };
    fs::rename(&from, &to).map_err(|e| io_msg(&e, "Could not move"))?;
    let new_rel = rel_of(root, &to);
    with_index(root, |idx| {
        migrate_prefix(idx, rel, &new_rel);
        Ok(())
    })?;
    Ok(new_rel)
}

fn copy_dir_all(src: &Path, dst: &Path) -> Res<()> {
    for e in fs::read_dir(src).map_err(|e| io_msg(&e, "Could not read folder"))?.flatten() {
        let ft = e.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() {
            continue;
        }
        let to = dst.join(e.file_name());
        if ft.is_dir() {
            fs::create_dir_all(&to).map_err(|e| io_msg(&e, "Could not copy folder"))?;
            copy_dir_all(&e.path(), &to)?;
        } else {
            atomic_copy(&e.path(), &to)?;
        }
    }
    Ok(())
}

pub fn copy_path(root: &Path, rel: &str, dest_folder: &str) -> Res<String> {
    let from = safe_join(root, rel)?;
    let dest = folder_path(root, dest_folder)?;
    if !from.exists() {
        return Err("That item no longer exists.".into());
    }
    let name = from.file_name().unwrap().to_string_lossy().to_string();
    if from.is_dir() {
        if dest.starts_with(&from) {
            return Err("A folder cannot be copied into itself.".into());
        }
        let to = reserve_dir(&dest, &name)?;
        copy_dir_all(&from, &to)?;
        Ok(rel_of(root, &to))
    } else {
        let to = reserve_file(&dest, &name)?;
        if let Err(e) = atomic_copy(&from, &to) {
            let _ = fs::remove_file(&to);
            return Err(e);
        }
        let new_rel = rel_of(root, &to);
        let size = fs::metadata(&to).map(|m| m.len()).unwrap_or(0);
        with_index(root, |idx| {
            let mut m = idx.items.get(rel).cloned().unwrap_or_default();
            m.added = now_ms();
            m.size = size;
            idx.items.insert(new_rel.clone(), m);
            Ok(())
        })?;
        Ok(new_rel)
    }
}

// ───────────────────────── trash ─────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TrashInfo {
    pub id: String,
    pub rel: String,
    pub name: String,
    pub is_dir: bool,
    pub deleted_at: i64,
    pub metas: HashMap<String, Meta>,
}

pub fn trash(root: &Path, rel: &str) -> Res<String> {
    if is_protected(rel) {
        return Err("The built-in folders cannot be deleted.".into());
    }
    let from = safe_join(root, rel)?;
    if !from.exists() {
        return Err("That item no longer exists.".into());
    }
    let id = format!("{}", now_nanos());
    let holder = trash_dir(root).join(&id);
    fs::create_dir_all(&holder).map_err(|e| io_msg(&e, "Could not prepare trash"))?;
    let name = from.file_name().unwrap().to_string_lossy().to_string();
    let mut idx_snapshot = HashMap::new();
    let (idx, _) = load_index(root);
    for (k, v) in &idx.items {
        if k == rel || k.starts_with(&format!("{rel}/")) {
            idx_snapshot.insert(k.clone(), v.clone());
        }
    }
    let info = TrashInfo { id: id.clone(), rel: rel.to_string(), name: name.clone(), is_dir: from.is_dir(), deleted_at: now_ms(), metas: idx_snapshot };
    atomic_write(&holder.join("info.json"), serde_json::to_string_pretty(&info).unwrap().as_bytes())?;
    fs::rename(&from, holder.join(&name)).map_err(|e| {
        let _ = fs::remove_dir_all(&holder);
        io_msg(&e, "Could not move to trash")
    })?;
    with_index(root, |idx| {
        idx.items.retain(|k, _| !(k == rel || k.starts_with(&format!("{rel}/"))));
        Ok(())
    })?;
    Ok(id)
}

pub fn list_trash(root: &Path) -> Vec<TrashInfo> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(trash_dir(root)) {
        for e in rd.flatten() {
            if let Ok(s) = fs::read_to_string(e.path().join("info.json")) {
                if let Ok(i) = serde_json::from_str::<TrashInfo>(&s) {
                    out.push(i);
                }
            }
        }
    }
    out.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
    out
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_digit())
}

pub fn restore_trash(root: &Path, id: &str) -> Res<String> {
    if !valid_id(id) {
        return Err("Invalid trash id.".into());
    }
    let holder = trash_dir(root).join(id);
    let info: TrashInfo = serde_json::from_str(&fs::read_to_string(holder.join("info.json")).map_err(|e| io_msg(&e, "Trash entry missing"))?)
        .map_err(|e| e.to_string())?;
    let parent_rel = Path::new(&info.rel).parent().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
    let parent = folder_path(root, &parent_rel)?;
    let src = holder.join(&info.name);
    let to = if info.is_dir {
        let p = reserve_dir(&parent, &info.name)?;
        let _ = fs::remove_dir(&p);
        p
    } else {
        let p = reserve_file(&parent, &info.name)?;
        let _ = fs::remove_file(&p);
        p
    };
    fs::rename(&src, &to).map_err(|e| io_msg(&e, "Could not restore"))?;
    let new_rel = rel_of(root, &to);
    with_index(root, |idx| {
        for (k, v) in &info.metas {
            let nk = format!("{new_rel}{}", &k[info.rel.len()..]);
            idx.items.insert(nk, v.clone());
        }
        Ok(())
    })?;
    let _ = fs::remove_dir_all(&holder);
    Ok(new_rel)
}

pub fn purge_trash(root: &Path, id: &str) -> Res<()> {
    if !valid_id(id) {
        return Err("Invalid trash id.".into());
    }
    fs::remove_dir_all(trash_dir(root).join(id)).map_err(|e| io_msg(&e, "Could not delete permanently"))
}

// ───────────────────────── settings & password ─────────────────────────

pub fn load_settings(root: &Path) -> Map<String, Value> {
    fs::read_to_string(settings_path(root))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn store_settings(root: &Path, m: &Map<String, Value>) -> Res<()> {
    atomic_write(&settings_path(root), serde_json::to_string_pretty(m).unwrap().as_bytes())
}

pub fn public_settings(root: &Path) -> Value {
    let mut m = load_settings(root);
    let has = m.get("passwordHash").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    m.remove("passwordHash");
    m.insert("hasPassword".into(), json!(has));
    Value::Object(m)
}

pub fn merge_settings(root: &Path, patch: &Value) -> Res<Value> {
    let mut m = load_settings(root);
    if let Some(p) = patch.as_object() {
        for (k, v) in p {
            if k == "passwordHash" || k == "hasPassword" {
                continue;
            }
            m.insert(k.clone(), v.clone());
        }
    }
    store_settings(root, &m)?;
    Ok(public_settings(root))
}

pub fn has_password(root: &Path) -> bool {
    load_settings(root).get("passwordHash").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
}

pub fn verify_password(root: &Path, pw: &str) -> bool {
    let m = load_settings(root);
    let Some(h) = m.get("passwordHash").and_then(|v| v.as_str()) else { return true };
    let Ok(parsed) = PasswordHash::new(h) else { return false };
    Argon2::default().verify_password(pw.as_bytes(), &parsed).is_ok()
}

/// Set, change or remove (empty `new`) the master password. Changing requires the old one.
pub fn set_password(root: &Path, new: &str, old: &str) -> Res<()> {
    if has_password(root) && !verify_password(root, old) {
        return Err("The current password is incorrect.".into());
    }
    let mut m = load_settings(root);
    if new.is_empty() {
        m.remove("passwordHash");
    } else {
        if new.chars().count() < 4 {
            return Err("Use at least 4 characters.".into());
        }
        let salt = SaltString::generate(&mut OsRng);
        let hash = Argon2::default().hash_password(new.as_bytes(), &salt).map_err(|e| e.to_string())?.to_string();
        m.insert("passwordHash".into(), json!(hash));
    }
    store_settings(root, &m)
}

pub fn export_metadata(root: &Path, dest: &Path) -> Res<()> {
    let (idx, _) = load_index(root);
    atomic_write(dest, serde_json::to_string_pretty(&idx).unwrap().as_bytes())
}

// ───────────────────────── tests ─────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn setup() -> (tempfile::TempDir, PathBuf) {
        let d = tempdir().unwrap();
        let root = d.path().join("Nancy's Personal Data");
        fs::create_dir(&root).unwrap();
        init(&root).unwrap();
        (d, root)
    }
    fn m(title: &str) -> MetaIn {
        MetaIn { title: title.into(), ..Default::default() }
    }

    #[test]
    fn t03_directory_structure_initializes() {
        let (_d, root) = setup();
        for f in DEFAULT_FOLDERS {
            assert!(root.join(f).is_dir(), "{f}");
        }
        assert!(index_path(&root).is_file());
        assert!(settings_path(&root).is_file());
    }

    #[test]
    fn t05_text_entry_creates_real_file_and_collisions_are_safe() {
        let (_d, root) = setup();
        let a = save_text(&root, "Notes", "Idea.md", "hello", &m("Idea")).unwrap();
        let b = save_text(&root, "Notes", "Idea.md", "second", &m("Idea")).unwrap();
        assert_eq!(a, "Notes/Idea.md");
        assert_eq!(b, "Notes/Idea (2).md");
        assert_eq!(fs::read_to_string(root.join(&a)).unwrap(), "hello");
        assert_eq!(fs::read_to_string(root.join(&b)).unwrap(), "second");
    }

    #[test]
    fn t06_credentials_roundtrip_and_secrets_not_in_snippet() {
        let (_d, root) = setup();
        let body = "# Netflix\n\n- **Service:** Netflix\n- **Username:** nancy\n- **Password:** hunter2\n";
        let rel = save_text(&root, "Credentials", "Netflix.md", body, &m("Netflix")).unwrap();
        assert_eq!(read_text(&root, &rel).unwrap(), body);
        let s = scan(&root).unwrap();
        let it = s.items.iter().find(|i| i.rel == rel).unwrap();
        assert_eq!(it.kind, "credential");
        assert!(it.snippet.contains("nancy"));
        assert!(!it.snippet.contains("hunter2"));
    }

    #[test]
    fn t07_t08_t09_binary_files_preserved_byte_for_byte() {
        let (_d, root) = setup();
        let data: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let src = root.parent().unwrap().join("clip.mp4");
        fs::write(&src, &data).unwrap();
        let rel = import_file(&root, &src, "Videos", &m("clip")).unwrap();
        assert_eq!(fs::read(root.join(&rel)).unwrap(), data);
        let png = [0x89, b'P', b'N', b'G', 1, 2, 3];
        let r2 = save_bytes(&root, "Images", "Pasted image.png", &png, &m("")).unwrap();
        assert_eq!(fs::read(root.join(&r2)).unwrap(), png);
        let s = scan(&root).unwrap();
        assert_eq!(s.items.iter().find(|i| i.rel == rel).unwrap().kind, "video");
        assert_eq!(s.items.iter().find(|i| i.rel == r2).unwrap().kind, "image");
        // source untouched
        assert!(src.exists());
    }

    #[test]
    fn t10_t11_nested_folders_move_rename_keep_metadata() {
        let (_d, root) = setup();
        let f1 = create_folder(&root, "Custom Collections", "Trips").unwrap();
        let f2 = create_folder(&root, &f1, "Goa 2026").unwrap();
        assert_eq!(f2, "Custom Collections/Trips/Goa 2026");
        let rel = save_text(&root, "Notes", "plan.md", "x", &MetaIn { favorite: true, title: "Plan".into(), ..Default::default() }).unwrap();
        let moved = move_path(&root, &rel, &f2).unwrap();
        assert!(root.join(&moved).is_file() && !root.join(&rel).exists());
        let renamed = rename_path(&root, &moved, "itinerary.md").unwrap();
        let s = scan(&root).unwrap();
        let it = s.items.iter().find(|i| i.rel == renamed).unwrap();
        assert!(it.favorite && it.title == "Plan");
        // renaming a folder carries its children's metadata
        let nf = rename_path(&root, &f1, "Journeys").unwrap();
        let s = scan(&root).unwrap();
        assert!(s.items.iter().any(|i| i.rel.starts_with(&nf) && i.favorite));
        assert!(rename_path(&root, "Credentials", "X").is_err());
        assert!(move_path(&root, &nf, &format!("{nf}/Goa 2026")).is_err());
    }

    #[test]
    fn path_traversal_is_rejected() {
        let (_d, root) = setup();
        assert!(save_text(&root, "../evil", "a.txt", "x", &m("")).is_err());
        assert!(read_text(&root, "../../etc/passwd").is_err());
        assert!(read_text(&root, "/etc/passwd").is_err());
        assert!(read_text(&root, ".vault/settings.json").is_err());
        assert!(move_path(&root, "Notes", "/tmp").is_err());
        let rel = save_text(&root, "Notes", "../../x.txt", "x", &m("")).unwrap_or_default();
        assert!(rel.is_empty() || rel.starts_with("Notes/"));
        #[cfg(unix)]
        {
            let outside = root.parent().unwrap().join("outside");
            fs::create_dir(&outside).unwrap();
            std::os::unix::fs::symlink(&outside, root.join("Notes").join("link")).unwrap();
            assert!(save_text(&root, "Notes/link", "a.txt", "x", &m("")).is_err());
        }
    }

    #[test]
    fn t12_t13_search_data_and_favorites_present_in_scan() {
        let (_d, root) = setup();
        let r = save_text(&root, "Notes", "wifi.md", "router admin 192.168.0.1", &MetaIn { tags: vec!["home".into()], favorite: true, ..Default::default() }).unwrap();
        set_meta(&root, &r, &MetaPatch { description: Some("flat wifi".into()), ..Default::default() }).unwrap();
        let s = scan(&root).unwrap();
        let it = s.items.iter().find(|i| i.rel == r).unwrap();
        assert!(it.snippet.contains("192.168.0.1") && it.tags == vec!["home"] && it.favorite && it.description == "flat wifi");
    }

    #[test]
    fn t16_reopen_persists() {
        let (_d, root) = setup();
        let r = save_text(&root, "Notes", "a.md", "persist", &MetaIn { favorite: true, ..Default::default() }).unwrap();
        let s = scan(&root).unwrap();
        assert!(s.items.iter().any(|i| i.rel == r && i.favorite));
    }

    #[test]
    fn t17_external_changes_detected() {
        let (_d, root) = setup();
        let a = save_text(&root, "Notes", "keep.md", "keep", &MetaIn { favorite: true, title: "Keep".into(), ..Default::default() }).unwrap();
        let b = save_text(&root, "Notes", "gone.md", "gone gone", &m("Gone")).unwrap();
        // user adds a file in Finder
        fs::write(root.join("Documents").join("manual.txt"), "from finder").unwrap();
        // user renames one in Finder, deletes another
        fs::rename(root.join(&a), root.join("Notes").join("keep-renamed.md")).unwrap();
        fs::remove_file(root.join(&b)).unwrap();
        let s = scan(&root).unwrap();
        assert!(s.changes.added.contains(&"Documents/manual.txt".to_string()));
        assert_eq!(s.changes.renamed, vec![("Notes/keep.md".to_string(), "Notes/keep-renamed.md".to_string())]);
        assert_eq!(s.changes.removed, vec!["Notes/gone.md".to_string()]);
        let it = s.items.iter().find(|i| i.rel == "Notes/keep-renamed.md").unwrap();
        assert!(it.favorite && it.title == "Keep", "metadata follows the renamed file");
        assert!(root.join("Documents/manual.txt").exists(), "unrelated data untouched");
    }

    #[test]
    fn t18_index_rebuild_and_corruption_recovery() {
        let (_d, root) = setup();
        let r = save_text(&root, "Notes", "a.md", "x", &MetaIn { favorite: true, ..Default::default() }).unwrap();
        save_text(&root, "Notes", "b.md", "y", &m("")).unwrap(); // creates .bak with fav intact
        fs::write(index_path(&root), "{ this is not json").unwrap();
        let s = rebuild_index(&root).unwrap();
        assert!(s.recovered.is_some());
        assert!(s.items.iter().any(|i| i.rel == r && i.favorite), "restored from backup");
        // both backup and index destroyed -> rebuilt from files, nothing deleted
        fs::write(index_path(&root), "garbage").unwrap();
        fs::write(index_path(&root).with_extension("json.bak"), "garbage").unwrap();
        let s = rebuild_index(&root).unwrap();
        assert_eq!(s.items.len(), 2);
        assert!(root.join(&r).exists());
    }

    #[test]
    fn trash_restore_and_purge() {
        let (_d, root) = setup();
        let r = save_text(&root, "Notes", "t.md", "bye", &MetaIn { favorite: true, ..Default::default() }).unwrap();
        let id = trash(&root, &r).unwrap();
        assert!(!root.join(&r).exists());
        assert_eq!(list_trash(&root).len(), 1);
        let back = restore_trash(&root, &id).unwrap();
        assert_eq!(back, r);
        assert_eq!(fs::read_to_string(root.join(&back)).unwrap(), "bye");
        assert!(scan(&root).unwrap().items.iter().any(|i| i.rel == back && i.favorite));
        let id2 = trash(&root, &back).unwrap();
        purge_trash(&root, &id2).unwrap();
        assert!(list_trash(&root).is_empty());
        assert!(trash(&root, "Notes").is_err());
        assert!(purge_trash(&root, "../x").is_err());
    }

    #[test]
    fn t15_master_password_is_salted_hash_and_verifies() {
        let (_d, root) = setup();
        assert!(!has_password(&root));
        set_password(&root, "correct horse", "").unwrap();
        let raw = fs::read_to_string(settings_path(&root)).unwrap();
        assert!(!raw.contains("correct horse") && raw.contains("$argon2id$"));
        assert!(verify_password(&root, "correct horse"));
        assert!(!verify_password(&root, "wrong"));
        assert!(set_password(&root, "new pass", "wrong").is_err());
        set_password(&root, "new pass", "correct horse").unwrap();
        assert!(verify_password(&root, "new pass"));
        let pubs = public_settings(&root);
        assert!(pubs.get("passwordHash").is_none() && pubs["hasPassword"] == true);
        // patching settings cannot overwrite the hash
        merge_settings(&root, &json!({"passwordHash": "x", "theme": "dark"})).unwrap();
        assert!(verify_password(&root, "new pass"));
    }

    #[test]
    fn copy_and_edit_are_safe() {
        let (_d, root) = setup();
        let r = save_text(&root, "Notes", "a.md", "orig", &m("A")).unwrap();
        let c = copy_path(&root, &r, "Notes").unwrap();
        assert_eq!(c, "Notes/a (2).md");
        write_text(&root, &r, "edited").unwrap();
        assert_eq!(fs::read_to_string(root.join(&r)).unwrap(), "orig".replace("orig", "edited"));
        assert_eq!(fs::read_to_string(root.join(&c)).unwrap(), "orig");
        // no stray temp files
        let stray = fs::read_dir(root.join("Notes")).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".tmp"));
        assert!(!stray);
    }

    #[test]
    fn export_metadata_writes_json() {
        let (d, root) = setup();
        save_text(&root, "Notes", "a.md", "x", &m("A")).unwrap();
        let out = d.path().join("meta.json");
        export_metadata(&root, &out).unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(out).unwrap()).unwrap();
        assert!(v["items"]["Notes/a.md"].is_object());
    }
}
