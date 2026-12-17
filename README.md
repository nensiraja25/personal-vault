# Personal Vault

Private, offline desktop app (Tauri 2 + React + TypeScript + Rust) that replaces your WhatsApp self-chat for
credentials, notes, code, images, videos, PDFs and files. Everything is saved as normal files in a folder you choose.

## Build on your Mac (once)
1. Install Xcode command line tools: `xcode-select --install`
2. Install Rust: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` (then restart Terminal)
3. Install Node.js 20+ (https://nodejs.org)
4. In this folder:
   ```
   npm install
   npm run tauri dev      # try it live
   npm run tauri build    # makes the .app and .dmg
   ```
   Output: `src-tauri/target/release/bundle/macos/Personal Vault.app` and `.../bundle/dmg/*.dmg`
5. Drag **Personal Vault.app** to Applications. Because it is not signed by Apple, the first time: right-click → Open → Open.

No Rust on your Mac? Push this folder to a GitHub repo and run the "Build macOS app" workflow (Actions tab); download the .dmg from the run.

## Permissions
If you pick a folder inside Documents/Desktop/iCloud, macOS asks to allow access: click Allow. If saving fails with
"permission denied": System Settings → Privacy & Security → Files and Folders (or Full Disk Access) → enable Personal Vault.

## Storage layout (inside the folder you choose)
```
Credentials/  Documents/  Images/  Videos/  Audio/  Notes/  Code Snippets/  Attachments/  Favorites/  Custom Collections/
.vault/  index.json (+ .bak)   settings.json   trash/
```
- Files are the source of truth. `index.json` only holds title, description, tags, favorites. Delete it any time: Settings → Rebuild index (or the app does it automatically if it is damaged).
- Files you add/rename/delete in Finder are detected on app focus and every 20 s; tags/favorites follow renamed files.
- Delete moves to `.vault/trash` (restorable). Only "Delete forever" erases.
- Credentials are readable `.md` files. The master password (Argon2 salted hash) only locks the app; it does NOT encrypt files.
- The `Favorites/` folder is created as requested, but starring an item is a flag (no duplicate copy).
- Uninstalling the app never touches your folder.

## Shortcuts
Cmd+K / Cmd+F search · Cmd+N quick capture · Cmd+Shift+N new folder · Cmd+S / Cmd+Enter save capture · Cmd+V paste anywhere to capture · Esc close.

## First-run checklist (please verify on your Mac)
Paste a screenshot (Cmd+V) · drag a PDF and a video from Finder · open PDF/video previews · create nested folders and drag items between them ·
set master password and Lock · add a file in Finder and switch back to the app.
