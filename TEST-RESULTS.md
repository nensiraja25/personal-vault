# Test results (run on Linux build machine, 2026-12-16)

## Rust core (cargo test) — filesystem, index, trash, password, change detection
```
test vault::tests::copy_and_edit_are_safe ... ok
test vault::tests::export_metadata_writes_json ... ok
test vault::tests::path_traversal_is_rejected ... ok
test vault::tests::t03_directory_structure_initializes ... ok
test vault::tests::t05_text_entry_creates_real_file_and_collisions_are_safe ... ok
test vault::tests::t06_credentials_roundtrip_and_secrets_not_in_snippet ... ok
test vault::tests::t07_t08_t09_binary_files_preserved_byte_for_byte ... ok
test vault::tests::t10_t11_nested_folders_move_rename_keep_metadata ... ok
test vault::tests::t12_t13_search_data_and_favorites_present_in_scan ... ok
test vault::tests::t15_master_password_is_salted_hash_and_verifies ... ok
test vault::tests::t16_reopen_persists ... ok
test vault::tests::t17_external_changes_detected ... ok
test vault::tests::t18_index_rebuild_and_corruption_recovery ... ok
test vault::tests::trash_restore_and_purge ... ok
test result: ok. 14 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.76s
```

## Frontend
- `tsc --noEmit`: 0 errors
- `vite build`: OK
- `cargo check` of the full Tauri app (config, capabilities, all commands): OK

## NOT tested here (needs a Mac with a screen)
Launching the window, Finder/"Open" integration, pasting a screenshot with Cmd+V, drag-and-drop from Finder,
PDF/video preview in WKWebView, and the .dmg itself. See README "First-run checklist".
