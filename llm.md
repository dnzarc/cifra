# Cifra — LLM handoff / project contract

> Read this first. This file is the single source of truth for an AI or developer
> picking up the repo. Last updated: 2026-12-15.

## 1. What Cifra is

Local-first, encrypted password vault for Windows: one encrypted file on disk,
no server, no account. Rust core + CLI + Tauri v2 desktop UI. Tagline:
"Local-first encrypted password vault with honest auditing."

- Repo: `C:\Users\you\Desktop\Cifra` (git, branch `main`, repo owner)
- Workspace version 0.1.0, Rust 2021, cargo 1.100, MSVC toolchain
- Non-goals: cloud sync, telemetry, anything that sends vault data off the machine

## 2. Current status (2026-12-15)

Built and working:
- Phase 1 — encrypted vault, CSV import, offline/online audit, CLI
- Phase 2 — Tauri v2 desktop UI (vanilla HTML/CSS/JS, no frontend build step)

Planned, not built: Phase 3 (browser extension + native messaging autofill),
Phase 4 (automated password rotation recipes).

Recent commits, newest first:
- `818a150` Replace placeholder icon with glass keyhole squircle
- `142487a` Ignore Tauri generated schemas
- `ecae6c3` Add Tauri desktop UI (Phase 2)
- `9737609` Add generate and update commands for password rotation
- `8012867` Allow vault path via CIFRA_VAULT environment variable
- `ed2f14b` Phase 1: encrypted vault, CSV import and password audit CLI

Verification baseline: clippy clean, test 12/12 pass (`crates/core/tests/core.rs`).

## 3. Repo map

~~~
Cifra/
  Cargo.toml                  workspace: core, cli, app; shared deps; release profile
  README.md                   user-facing docs (English)
  crates/core/                cifra-core library (UI-agnostic)
    src/lib.rs                module list + re-exports
    src/crypto.rs             KdfParams, CipherParams, derive_key, encrypt, decrypt
    src/store.rs              vault file envelope, init/open/save/change_password, shred_file
    src/model.rs              Item, Vault, find/find_mut/remove, set_password, Drop zeroize
    src/analyze.rs            weakness(), audit() -> weak + reused
    src/breach.rs             HIBP k-anonymity check (SHA-1 first 5 hex chars only)
    src/generate.rs           password(length, symbols); ambiguous glyphs excluded
    src/import.rs             Chrome-family + Firefox CSV parser
    src/error.rs              Error enum, Result alias
    tests/core.rs             12 integration tests
  crates/cli/                 cifra-cli -> binary "cifra"
    src/main.rs               clap command surface
  crates/app/                 cifra-app -> Tauri v2 window
    src/main.rs               AppState + 13 tauri commands
    tauri.conf.json           productName Cifra, identifier dev.cifra.app
    build.rs                  tauri_build::build()
    icons/icon.ico, icon.png  multi-size ICO (16..256) + 1024 source
    ui/index.html|styles.css|app.js   vanilla UI, no build step, mock mode
~~~

## 4. Vault format and crypto (exact)

Encrypted file = JSON envelope:

~~~json
{
  "version": 1,
  "kdf": { "algo": "argon2id", "m_cost": 65536, "t_cost": 3, "p_cost": 1, "salt": "<b64 16 bytes>" },
  "cipher": { "algo": "aes-256-gcm", "nonce": "<b64 12 bytes>" },
  "data": "<b64 ciphertext>"
}
~~~

- KDF: Argon2id (v0x13), 32-byte key, m_cost in KiB (65536 = 64 MiB). Limits in
  `KdfParams::validate`: m <= 1 GiB, t <= 10, p <= 8 (DoS guard). Fresh random
  salt on init and on every passwd.
- Cipher: AES-256-GCM with a fresh random 12-byte nonce on every save.
- Plaintext = JSON of `Vault { items: [Item] }`. Item fields: id (uuid v4), title,
  username, password, url, note, created_at (unix seconds).
- Atomic write: write to path.with_extension("tmp"), sync_all, then rename over target.
- Wrong password and tampered ciphertext both surface as `Error::BadPassword`.
- No migration code yet. Any new Item/Vault field must use `#[serde(default)]` so old
  vaults still open. Never change existing ids. Bump FORMAT_VERSION only for breaking
  envelope changes and add a migration branch in `store::open`.

## 5. Core API (crate cifra-core)

- crypto: KdfParams::new/validate, CipherParams, derive_key(&str, &KdfParams) -> Key,
  encrypt(&key, plaintext), decrypt(&key, &CipherParams, ciphertext), random_bytes::<N>()
- store: Unlocked { pub vault, pub fn save(&Path) }, init(&Path, password),
  open(&Path, password) -> Unlocked, change_password(&Path, old, new), shred_file(&Path).
  `Unlocked.kdf` and `.key` are private — persist only via save().
- model: Item::new(title, username, password, url, note), short_id() (first 8 hex),
  set_password() (zeroizes previous, use it instead of direct assignment);
  Vault::find(prefix)/find_mut(prefix)/remove(prefix) — prefix match, empty rejected,
  ambiguous is an error, a full uuid works too.
  Item implements Drop (zeroizes password + note), so it is not Copy; Clone/Serialize fine.
- analyze: weakness(&str) -> Option<&'static str>; audit(&Vault) -> Audit { total, weak, reused }.
- breach: check(&Vault) -> Vec<Breach> — synchronous ureq calls to
  api.pwnedpasswords.com/range/{first5}; the match is local. Only 5 hex chars leave.
- generate: password(length, symbols) — guarantees one char per class, shuffles,
  excludes ambiguous glyphs l I O 0 1.
- import: parse_csv(&[u8]) -> Vec<Row> — Chrome family (name,url,username,password,note)
  and Firefox headers; strips UTF-8 BOM; detects , or ; delimiter; skips rows without password.

## 6. CLI (cifra-cli -> cifra.exe)

Global: `-v, --vault <FILE>` (default `cifra.vault`, env `CIFRA_VAULT` via clap's env feature).
`CIFRA_PASSWORD` env bypasses the master password prompt (scripting/tests only; passwd still
prompts for the new password twice and enforces 12+ chars).

| command | notes |
| --- | --- |
| init | new vault; refuses to overwrite; master password 12+ chars, typed twice |
| import <csv> [--shred-source] | imports rows, skips duplicates by (username,url), prints audit; shred overwrites then deletes the CSV |
| audit [--online] | weak/reused offline; --online adds HIBP list via breach::check |
| list [--search <q>] | table of id/title/username/url |
| get <id> [--show] [--clear-after 20] | copies password to clipboard, clears it after N seconds (0 disables); --show prints instead |
| add --title .. [--username --url --note] | prompts for the entry password |
| update <id> [--title --username --url --note] [--password | --from-clipboard] | --password prompts; --from-clipboard reads the clipboard (generate -> paste -> update workflow) |
| generate [--length 24] [--no-symbols] [--show] | strong password; copies to clipboard unless --show |
| passwd | asks current + new twice, re-encrypts with a fresh salt |
| delete <id> [--yes] | two-step confirm unless --yes |

## 7. Desktop app (cifra-app)

- Tauri v2. `tauri.conf.json`: productName "Cifra", identifier dev.cifra.app,
  frontendDist "ui", withGlobalTauri true, window 1180x780 (min 940x600),
  bundle.active false, bundle.icon ["icons/icon.ico"].
- `src/main.rs` state: `AppState { path: Mutex<PathBuf>, unlocked: Mutex<Option<Unlocked>> }`.
  Commands (registered in invoke_handler): vault_info, unlock(password, path?),
  create_vault(password, path?), lock, list_items, reveal(id), update_item(id, title?,
  username?, url?, note?, password?), delete_item(id), copy_password(id, clear_after),
  copy_text(text, clear_after), generate_password(length, symbols), audit_report,
  check_breaches (async, wraps the HTTP in tauri::async_runtime::spawn_blocking).
  In JS the arguments are camelCase (clearAfter). vault path defaults from `CIFRA_VAULT`.
- UI: index.html + styles.css + app.js, no build step. If `window.__TAURI__` is absent
  (file opened in a normal browser), app.js falls back to `mockInvoke`: demo mode,
  master password `demo`, five fake items. Any new Tauri command must get a mock
  implementation too or demo mode breaks.
- Icons: icons/icon.ico is a multi-size ICO (16/24/32/48/64/128/256, PNG-embedded) and is
  REQUIRED by tauri-build ("icon.ico not found; required for generating a Windows Resource
  file"). icons/icon.png is the 1024 source.
- crates/app/gen/ is generated by Tauri and git-ignored.

## 8. Dev commands

~~~powershell
cd C:\Users\you\Desktop\Cifra
cargo fmt --all
cargo clippy --workspace --all-targets
cargo test --workspace
cargo run -p cifra-app
cargo run -p cifra-cli -- --vault <file> <command>
~~~

Release build:

~~~powershell
cargo build --release -p cifra-app
~~~

The workspace release profile is lto = true, codegen-units = 1, strip = true.
On this machine that LTO link hung once (rustc at ~0% CPU, no progress). The
workaround that worked was an env override with a single fast profile:

~~~powershell
cmd /c "set CARGO_PROFILE_RELEASE_LTO=false&& set CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16&& cargo build --release -p cifra-app --offline 2>&1"
~~~

Output is ~1 MB larger, same behaviour. Also note: cargo stdout/stderr is silent
while it is blocked, so check process CPU (rustc should be busy) if a build
"takes forever". First release compile of the Tauri tree (278 crates) takes
several minutes on this machine — run it as a background session and wait.

Deployment on this machine:
- copy target/release/cifra.exe -> C:\Users\you\bin\cifra.exe (bin is on user PATH)
- copy target/release/cifra-app.exe -> C:\Users\you\bin\cifra-app.exe
- desktop shortcut "Cifra Vault.lnk" points to cifra-app.exe
- user env `CIFRA_VAULT=C:\Users\you\Documents\vaults\my.vault`
- After changing the exe icon, Explorer may keep the old one: restart explorer
  (Stop-Process -Name explorer -Force; it auto-restarts) and run ie4uinit.exe -show.

## 9. Rules for an incoming AI

### Security (non-negotiable)

1. Never read, modify or run commands against the real user vault
   `C:\Users\you\Documents\vaults\my.vault` unless the user explicitly asks. Tests must use
   tempfile/temp dirs. Never ask the user for their master password; never write
   any password into files, logs or chat.
2. Never log, print or echo secrets. A password may only appear via `cifra get --show`
   or the UI reveal button — both explicit user actions.
3. Do not add network calls that transmit vault data. The only allowed network use
   is the HIBP range API in breach.rs (SHA-1 prefix of 5 hex chars, nothing else).
4. Keep crypto invariants: random salt per init/passwd, fresh 12-byte nonce per
   save, KdfParams::validate limits, atomic write, zeroize on drop / set_password.
5. If you add a secret-bearing field, zeroize it and cover it in Item::Drop.
6. Destructive operations (shred, deleting a vault or CSV) need explicit user
   confirmation in the same turn. Shredding is best-effort on SSDs — never claim
   otherwise; say so in docs/UI text.

### Code conventions

- Rust 2021; workspace deps live in the root Cargo.toml. Keep fmt + clippy clean.
- Errors: cifra_core::Error / Result<T>; messages in English.
- Code, comments, commit messages, README, UI strings: English. User
  conversation: Turkish.
- Avoid unwrap()/expect() on user-controlled data (tests are fine).
- No new dependency without a reason; prefer std or existing crates (ureq for
  HTTP, arboard for clipboard, clap with env feature).
- Every new core behaviour gets a test in crates/core/tests/core.rs.
- UI is vanilla JS, no build step. Use the existing $() / on() helpers and
  textContent; never inject user data through innerHTML. Wire a new command in
  three places: invoke_handler list, app.js, and mockInvoke.
- Schema change on Item/Vault: add `#[serde(default)]`. Never change existing ids.
- Commit after each coherent change, short imperative English message.
- Update this file (llm.md) when you add commands, modules, conventions or gotchas.

### Gotchas / lessons learned

- analyze::audit and breach::check return short_id (first 8 hex of the uuid); the UI
  maps back via short_id. reveal/update/delete take full uuids.
- Unlocked can only be persisted via Unlocked::save; password change goes through
  store::change_password (opens with old password, fresh salt).
- store::open cannot tell a wrong password from a tampered file — both BadPassword.
- UI: after saving a generated password, clear state.revealed / state.revealedPassword
  (a stale reveal bug was fixed in the btn-save-generated handler).
- Tauri args are camelCase in JS (clearAfter <-> clear_after). No capability file
  is needed for app commands; withGlobalTauri exposes window.__TAURI__.core.invoke.
- icons/icon.ico must exist or tauri-build fails.
- .ps1 files with non-ASCII need UTF-8 BOM on PowerShell 5.1; paths with Turkish
  characters (e.g. Ş) need the same care when passed through scripts.
- Prefer running scripts via powershell -NoProfile -ExecutionPolicy Bypass -File
  <file>.ps1 instead of long -Command one-liners when they contain $ or quotes.
- Cargo can be silent while blocked; check rustc CPU before assuming progress.
- Tauri first compile is slow (~5-8 min, 278 crates) on this machine.

## 10. Verify playbook

1. `cargo fmt --all && cargo clippy --workspace --all-targets && cargo test --workspace`
   Expect: no warnings, 12 passing tests.
2. UI without Tauri: open crates/app/ui/index.html in a browser, master password
   "demo" -> list/detail/reveal/generate/save/edit/delete/lock, Audit tab ->
   "Check breaches online" (mock). Console must stay error-free.
3. CLI end-to-end in a temp dir:

~~~powershell
$d = Join-Path $env:TEMP 'cifra-smoke'
Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $d | Out-Null
$env:CIFRA_PASSWORD = 'test-master-password-1'
cifra --vault "$d/t.vault" init
"name,url,username,password,note`nGitHub,https://github.com,deniz,hunter2,dev" | Set-Content "$d/c.csv" -Encoding ascii
cifra --vault "$d/t.vault" import "$d/c.csv"
cifra --vault "$d/t.vault" list
cifra --vault "$d/t.vault" audit
cifra --vault "$d/t.vault" generate --show
~~~

4. Desktop: `cargo run -p cifra-app` (or the built exe) -> lock screen with the
   vault path prefilled -> the USER types their master password -> entries list.
   A smoke check is enough for CI-less work: process must stay alive ~5 s with
   no stderr output.

## 11. Roadmap and next steps

Phase 3 — browser extension + native messaging (autofill)
- Chrome 136+ no longer allows --remote-debugging-port on the default user-data-dir,
  so CDP-driven control of the user's real profile is not viable. Use a
  WebExtension (MV3) content script + a native messaging host backed by the same
  core (or a localhost bridge). Minimal permissions, optional_host_permissions
  per site; recipe format must not allow arbitrary network access.

Phase 4 — automated rotation recipes
- The manual loop already exists: generate -> copy -> paste into site -> update
  from clipboard (CLI) / "Save to entry" (UI). Before automating: add a password
  history/rollback field on Item (#[serde(default)]), start with ONE API-backed
  site, sandbox the recipe format.

Backlog ideas (not committed)
- CLI export (CSV/JSON) and audit --top N / summary.
- UI: "priority accounts" (breached + reused + weak) as the first screen; breach
  progress; non-secret password hint field.
- Windows Hello / DPAPI key wrapping for the master key.
- GitHub Actions CI (fmt, clippy, test) + release workflow; code signing for
  SmartScreen (unsigned exe currently triggers a warning).
- SQLCipher only if ever needed, behind FORMAT_VERSION 2 with migration.

## 12. Where to start reading

1. crates/core/src/lib.rs -> store.rs -> crypto.rs -> model.rs -> analyze.rs /
   breach.rs / generate.rs / import.rs
2. crates/cli/src/main.rs (command surface)
3. crates/app/src/main.rs (Tauri commands) -> tauri.conf.json -> ui/app.js,
   ui/index.html, ui/styles.css
4. crates/core/tests/core.rs
