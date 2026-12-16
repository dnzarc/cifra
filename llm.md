# Cifra — LLM handoff / project contract

> Read this first. This file is the single source of truth for an AI or developer
> picking up the repo. Last updated: 2026-12-16.

## 1. What Cifra is

Local-first, encrypted password vault for Windows: one encrypted file on disk,
no server, no account. Rust core + CLI + Tauri v2 desktop UI. Tagline:
"Local-first encrypted password vault with honest auditing."

- Repo: local git checkout, branch `main`
- Workspace version 0.2.2, Rust 2021, cargo 1.100, MSVC toolchain
- Non-goals: cloud sync, telemetry, anything that sends vault data off the machine

## 2. Current status (2026-12-16)

Built and working:
- Phase 1 — encrypted vault, CSV import, offline/online audit, CLI
- Phase 2 — Tauri v2 desktop UI (vanilla HTML/CSS/JS, no frontend build step)

Phase 3: MV3 extension and native host. Manual autofill verified in Brave on Windows.
Phase 4 is in progress. Local password history and restore are implemented. Assisted change forms are implemented. The extension popup can explicitly submit a filled change form (Submit now) with captcha/2FA guards; desktop confirmation remains manual.

Public repo: https://github.com/dnzarc/cifra (branch `main`). Current workspace version is `v0.2.2` (NSIS installer). Earlier pre-release `v0.2.0-alpha.1` shipped a Windows x64 zip: cifra.exe, cifra-app.exe, cifra-host.exe, register-chrome.ps1, extension/, README.md, LICENSE, INSTALL.txt, SHA256SUMS.txt. Unsigned binaries; alpha only. Personal paths and the author email in git history were scrubbed for public release.

Milestone commits (subjects only; hashes change on history rewrites):
- Add explicit Submit now flow for browser password changes
- Add Windows installer, saved vault path and desktop CSV import
- Prepare v0.2.0-alpha.1 pre-release package
- Sanitize llm.md milestone list for public history
- Add browser autofill, password history, idle lock and encrypted backups
- Add llm.md handoff document for incoming AI or developer
- Replace placeholder icon with glass keyhole squircle (superseded)
- Ignore Tauri generated schemas
- Add Tauri desktop UI (Phase 2)
- Add generate and update commands for password rotation
- Allow vault path via CIFRA_VAULT environment variable
- Phase 1: encrypted vault, CSV import and password audit CLI

Verification baseline: clippy clean, test 25/25 across core, host and app.

## 3. Repo map

~~~
Cifra/
  Cargo.toml                  workspace: core, cli, app, host; shared deps; release profile
  README.md                   user-facing docs (English)
  register-chrome.ps1         registers dev.cifra.host native messaging host for Chrome/Brave
  Update-Cifra.cmd            updates desktop shortcut to target/debug/cifra-app.exe
  crates/core/                cifra-core library (UI-agnostic)
    src/lib.rs                module list + re-exports
    src/config.rs             vault path resolution (explicit > CIFRA_VAULT > config.json > Documents), 1 test
    src/crypto.rs             KdfParams, CipherParams, derive_key, encrypt, decrypt
    src/hello.rs              Windows Hello (UserConsentVerifier) + DPAPI device-bound key wrapping (hello.bin)
    src/store.rs              vault file envelope, init/open/save/change_password, shred_file
    src/model.rs              Item (Login/Note/Card, CardDetails, totp_secret, favorite), Vault, Drop zeroize
    src/totp.rs               offline RFC 6238 TOTP (6-digit, 30s, HMAC-SHA1) + RFC 4648 Base32
    src/analyze.rs            weakness(), audit() -> weak + reused (Login items)
    src/breach.rs             HIBP k-anonymity check (SHA-1 first 5 hex chars only)
    src/generate.rs           password(length, symbols); ambiguous glyphs excluded
    src/import.rs             Chrome-family + Firefox CSV parser
    src/error.rs              Error enum, Result alias
    tests/core.rs             integration tests
  crates/cli/                 cifra-cli -> binary "cifra"
    src/main.rs               clap command surface (incl. export, audit --top, totp, add/list --kind)
  crates/app/                 cifra-app -> Tauri v2 window
    src/main.rs               AppState + tauri commands (incl. Hello, TOTP, Notes/Cards, favorites, backup)
    src/idle.rs               IdleVault inactivity lock (1/5/15 min), 1 test
    src/navigation.rs         open_change_page command + sanitized HTTPS route resolver, 2 tests
    src/tray.rs               Windows system tray icon/menu (Shell_NotifyIconW) + Ctrl+Alt+C global hotkey (RegisterHotKey)
    tauri.conf.json           productName Cifra, identifier dev.cifra.app
    build.rs                  tauri_build::build()
    installer-hooks.nsh       NSIS post-install --register / pre-uninstall --unregister
    capabilities/default.json Tauri dialog + core permissions
    icons/icon.ico, icon.png  multi-size ICO (16..256) + 1024 source
    ui/index.html|styles.css|app.js   vanilla UI, no build step, mock mode
  crates/host/                cifra-host -> Chrome/Brave native messaging host
    src/main.rs               stdio native messaging loop (autofill, hello unlock, save/update) + --register/--unregister
    examples/fixture.rs       disposable vault generator for browser tests
  extension/                  MV3 browser extension (experimental Brave/Chrome autofill)
    manifest.json             MV3 manifest (activeTab, scripting, nativeMessaging, fixed ID)
    popup.html|popup.css|popup.js   unlock (password/Hello), account picker, login/change-form fill, Submit now, save/update prompt
    inline.js                 on-demand shadow-DOM inline field icon & account picker
    session.js                MV3 service worker for optional 5-minute native session
    navigation.js             change-password page discovery + routes.json lookup
    routes.json               exact-host password settings directory (15 services)
    icon16/32/48/128.png      extension toolbar icons
  scripts/
    build-icons.cjs           generates app/extension icons from mark.svg
    update-desktop.ps1        updates desktop shortcut to target/debug/cifra-app.exe
    verify-installer.ps1      verifies NSIS hooks, release binaries, extension layout, and HKCU host registration (-DryRun)
  .github/workflows/
    ci.yml                    Windows CI: cargo test --workspace, Node unit tests, Playwright browser tests
    release.yml               Tag-triggered (v*) Windows build, optional signtool.exe signing, NSIS installer, SHA256SUMS.txt
  tests/
    autofill.cjs              DOM/form fill, changeForm, submitChangeForm unit tests (10 tests)
    session.cjs               service worker 5-minute session unit test (1 test)
    browser.cjs               Playwright Chromium + cifra-host regression (--native optional)
    history.cjs               desktop demo password history/restore check
    layout.cjs                desktop demo layout & keyboard navigation check
    navigation.cjs            popup navigation & routes.json check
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
- Atomic writes use a unique sibling tempfile, sync_all and persist. See section 13 for backups.
- Wrong password and tampered ciphertext both surface as `Error::BadPassword`.
- No migration code yet. Any new Item/Vault field must use `#[serde(default)]` so old
  vaults still open. Never change existing ids. Bump FORMAT_VERSION only for breaking
  envelope changes and add a migration branch in `store::open`.

## 5. Core API (crate cifra-core)

- crypto: KdfParams::new/validate, CipherParams, derive_key(&str, &KdfParams) -> Key,
  encrypt(&key, plaintext), decrypt(&key, &CipherParams, ciphertext), random_bytes::<N>()
- store: Unlocked { pub vault, pub fn save(&mut self, &Path) }, init(&Path, password),
  open(&Path, password) -> Unlocked, change_password(&Path, old, new), shred_file(&Path).
  `Unlocked.kdf` and `.key` are private — persist only via save().
- model: Item::new(title, username, password, url, note), short_id() (first 8 hex),
  set_password() moves the previous secret into bounded encrypted history;
  Vault::find(prefix)/find_mut(prefix)/remove(prefix) — prefix match, empty rejected,
  ambiguous is an error, a full uuid works too.
  Item implements Drop (zeroizes password, note and history), so it is not Copy; Clone/Serialize fine.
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
  frontendDist "ui", withGlobalTauri true, window 1040x690 (min 940x600),
  bundle.active true, targets ["nsis"], installMode currentUser,
  installerHooks "./installer-hooks.nsh", resources map to
  ../../target/release/{cifra-host.exe,cifra.exe} plus ../../extension -> extension/.
  icons: icons/icon.ico. Capability `capabilities/default.json` grants
  core:default, dialog:allow-open, dialog:allow-save; `tauri-plugin-dialog` init
  in main.rs (UI calls `plugin:dialog|save` / `plugin:dialog|open` directly).
- `src/main.rs` state: `AppState { path: Mutex<PathBuf>, unlocked: idle::IdleVault<Unlocked> }`.
  Commands (registered in invoke_handler): vault_info, desktop_activity(minutes), unlock(password, path?),
  create_vault(password, path?), lock, list_items, reveal(id), update_item(id, title?,
  username?, url?, note?, password?), open_change_page(id), password_change(id, action, length?, symbols?), restore_password(id, index), delete_item(id), copy_password(id, clear_after),
  copy_text(text, clear_after), generate_password(length, symbols), audit_report,
  import_csv(csv_path) -> {added, skipped, total} (dedupes by username+url, saves,
  truncates on save failure), check_breaches (async, wraps the HTTP in
  tauri::async_runtime::spawn_blocking). UI "Import CSV" button opens plugin:dialog|open
  with csv/cvs filters then calls import_csv; mockInvoke covers it.
  In JS the arguments are camelCase (clearAfter). vault path: explicit path arg >
  `CIFRA_VAULT` > saved config `%APPDATA%\Cifra\config.json` > Documents\Cifra\cifra.vault
  (see core::config; `CIFRA_CONFIG` overrides the config file path). unlock/create
  persist the path after success. UI Browse button uses native dialogs.
- Installer: `npx --yes @tauri-apps/cli@2 build --bundles nsis` from crates/app
  (use the LTO=false env workaround; build workspace release first so the
  resource exes exist). Output target/release/bundle/nsis/Cifra_0.2.2_x64-setup.exe.
  NSIS installs per-user to %LOCALAPPDATA%\Cifra, creates shortcuts, copies
  cifra.exe/cifra-host.exe/extension. `installer-hooks.nsh` runs
  `cifra-host.exe --register` post-install and `--unregister` pre-uninstall.
- Host flags: `cifra-host.exe --register` writes sibling dev.cifra.host.json and
  HKCU\Software\Google\Chrome\NativeMessagingHosts\dev.cifra.host via reg.exe;
  `--unregister` removes both when the key points to dev.cifra.host.json. Without
  flags the host runs the native messaging loop and resolves the vault with
  core::config (env > config > Documents) requiring an absolute path.
  current_exe strips the Windows \\?\ verbatim prefix before writing the manifest.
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
cd <repo-root>
cargo fmt --all
cargo clippy --workspace --all-targets
cargo test --workspace
cargo run -p cifra-app
cargo run -p cifra-cli -- --vault <file> <command>
~~~

Release build:

~~~powershell
cargo build --release --workspace
~~~

The workspace release profile is lto = true, codegen-units = 1, strip = true.
On this machine that LTO link hung once (rustc at ~0% CPU, no progress). The
workaround that worked was an env override with a single fast profile:

~~~powershell
cmd /c "set CARGO_PROFILE_RELEASE_LTO=false&& set CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16&& cargo build --release --workspace --offline 2>&1"
~~~

Build the installer (run inside crates\app):

~~~powershell
npx --yes @tauri-apps/cli@2 build --bundles nsis
~~~

Output: target/release/bundle/nsis/Cifra_0.2.2_x64-setup.exe. Silent install test:
`Cifra_0.2.2_x64-setup.exe /S`, uninstall via
`%LOCALAPPDATA%\Cifra\uninstall.exe /S` (wait for the relaunched uninstaller).
The installer registers the native host in HKCU and must leave vaults/config alone.

Output is ~1 MB larger, same behaviour. Also note: cargo stdout/stderr is silent
while it is blocked, so check process CPU (rustc should be busy) if a build
"takes forever". First release compile of the Tauri tree (278 crates) takes
several minutes on this machine — run it as a background session and wait.

Deployment on this machine:
- copy target/release/cifra.exe -> %USERPROFILE%\bin\cifra.exe (bin is on user PATH)
- copy target/release/cifra-app.exe -> %USERPROFILE%\bin\cifra-app.exe
- desktop shortcut "Cifra Vault.lnk" points to cifra-app.exe
- user env `CIFRA_VAULT=<absolute path to your vault>`
- After changing the exe icon, Explorer may keep the old one: restart explorer
  (Stop-Process -Name explorer -Force; it auto-restarts) and run ie4uinit.exe -show.

## 9. Rules for an incoming AI

### Security (non-negotiable)

1. Never read, modify or run commands against the real user vault
   (the path in `CIFRA_VAULT`) unless the user explicitly asks. Tests must use
   tempfile/temp dirs. Never ask the user for their master password; never write
   any password into files, logs or chat.
2. Never log, print or echo secrets. A password may only appear via `cifra get --show`
   or the UI reveal button — both explicit user actions.
3. Do not add network calls that transmit vault data. The only allowed network use
   is the HIBP range API in breach.rs (SHA-1 prefix of 5 hex chars, nothing else).
4. Keep crypto invariants: random salt per init/passwd, fresh 12-byte nonce per
   save, KdfParams::validate limits, atomic write, zeroize on drop and history eviction.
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
   Expect: no warnings, 25 passing Rust tests (17 core + 1 config + 3 app + 4 host),
   plus `node --test tests/autofill.cjs tests/session.cjs` (11 tests) and `node tests/browser.cjs`.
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
- extension/ uses MV3 activeTab, scripting and nativeMessaging. Keep its public key stable.
- register-chrome.ps1 -PrepareOnly derives the ID and writes target/host-preview.json.
- crates/host accepts an absolute CIFRA_VAULT. The popup requests exact HTTPS origin
  matches and selects one by index. See README for tests/browser.cjs and --native.
- 2026-12-15: User registered the host and verified Brave toolbar access, no-match
  handling, account selection and both fields filled on one live login form.
  Form submission was not tested. The earlier isolated Chromium --native run
  failed before registration. Bridged regression tests passed.

Phase 4 — automated rotation recipes
- The native host defaults to one selection. Opt-in keep:true enables a fixed
  300s session via extension/session.js. Subsequent origin strings refresh the
  list; numbers select from the latest origin. Check modification time and
  deadline before returning a password. The worker holds only a native port,
  not a stored master password. Locking the desktop does not lock the extension.
- Item.history is serde-defaulted and holds five previous passwords and their
  replacement times. ItemView only exposes history_dates. Unlocked::edit_item
  restores the original in-memory item on validation or disk failure. The
  restore_password command changes the local item only. Old writers discard
  history, so use the new app and CLI together.
- Run node tests/history.cjs, node --test tests/session.cjs tests/autofill.cjs
  and node tests/browser.cjs after cargo test (the fixture locks its EXE).
  Session reuse and manual lock passed via the test bridge, not yet live Brave.
- Item.pending is an optional encrypted candidate, wiped on discard/drop.
  Desktop password_change actions prepare/copy/confirm/discard use the full ID.
  Only confirm replaces the password. Normal login still uses the current value.
  Native labels optionally carry a third true flag; {change:index} requests
  current and pending values only for that origin. changeForm in popup.js
  inspects and rechecks the target document and fills it (identical values may
  be refilled). After a successful fill the popup shows #actions with
  #submit-change and #cancel-change. submitChangeForm revalidates fields, same
  origin POST, no formaction/formmethod, no non-_self target and calls
  form.requestSubmit(); it returns "captcha" or "2fa" when visible
  [class*="captcha" i]/iframe captcha or input[autocomplete="one-time-code"]
  elements are present, and never submits in those cases. clearChangeForm wipes
  the filled fields on cancel. No success detection or auto-confirm yet; the
  desktop confirm step stays manual. Keep all writers current and avoid
  concurrent edits from multiple processes.
- extension/routes.json is the shared exact-host directory. Rebuild the app
  and reload Brave after changes. crates/app/src/navigation.rs resolves the
  record server-side in Rust and starts Brave with a sanitized HTTPS URL.
  extension/navigation.js additionally discovers visible same-origin links.
  The standard fallback can return 404. Do not probe stored sites in bulk.
  For change submission, use the explicit popup Submit now flow only; do not
  auto-submit login forms or add bulk site probing. Test with node tests/navigation.cjs.
  Never broaden credential matching to the additional hosts listed for navigation.
- Future site rotation must respect the no-network rule. Explicit Submit now in
  the extension popup is the only website submission path; no automated/bulk
  rotation recipes exist yet. Never treat a local restore as a remote rollback.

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


## Interface notes

- Desktop is 1040x690 by default, minimum 940x600. The warm paper, plum and yellow
  design uses local images only. The sidebar initials are derived locally.
- Ctrl+K focuses search. Arrow keys navigate, Enter selects and Escape clears
  focused search or masks a revealed password. Pending markers are visible in the list.
- Keep crates/app/icons/icon.png and icon.ico, crates/app/ui/mark.png and the
  four extension/icon*.png files in sync. Reload the unpacked extension after edits.
- node tests/layout.cjs renders the desktop demo into target/ and checks the
  keyboard flow. node tests/navigation.cjs also captures the popup with test data.

- The icon master is crates/app/icons/mark.svg. Run node scripts/build-icons.cjs
  with the test Chromium installed, then rebuild the desktop executable.
- The sidebar supports Review (weak or reused), Pending and alphabetical sorting.
  Run tests/layout.cjs for keyboard and filter checks.
- Update-Cifra.cmd points the existing desktop shortcut to target/debug/cifra-app.exe
  via scripts/update-desktop.ps1. It does not modify the vault or bin installation.
  Rebuild after cargo clean before using the shortcut.

## 13. Product TODO — 2026-12-16

Use local storage, no account requirement, no telemetry or paid service dependency.
Keep network use within section 9. Check tasks only after implementation and tests.

### P0 — Vault protection
- [x] Lock the desktop after inactivity, clear visible secrets, and enforce expiry in Rust.
- [x] Automatic encrypted backup on save, with a tested recovery procedure.
- [x] Offer Windows Hello unlock with device-bound key protection and master password fallback. *(DPAPI wrapping & core/app/mock flow tested; live biometric consent prompt requires interactive Windows Hello hardware.)*
- [x] Add a restore screen with backup validation and explicit confirmation.
- [x] Let users choose a desktop idle timeout.
- [x] Lock immediately when Windows locks the session.

### P1 — Brave sign-in experience
- [x] Show a compact Cifra icon in supported sign-in fields with site permission. *(On-demand via toolbar "Inline picker" using `activeTab`/`scripting`.)*
- [x] Open the matching account picker from the field icon.
- [x] Authenticate with Windows Hello before filling when enabled. *(Host deserialization/error handling & popup UI tested; live biometric consent prompt requires interactive Windows Hello hardware.)*
- [x] Fill the selected login from the toolbar on supported HTTPS forms.
- [x] Offer to save a new login after sign-in or registration with explicit approval.
- [x] Offer to update an existing login without silently overwriting it.
- [ ] Test the complete field-to-fill flow in Brave using synthetic accounts. *(Unit/Playwright bridge tests cover components; live interactive Brave verification of the full field-to-fill + save/update + Hello flow remains.)*

### P1 — Security center on the home screen
- [x] Display total accounts and number of distinct passwords.
- [x] Show unique at-risk accounts and prioritize breached, reused and weak combinations.
- [x] Include breach results, last check time, progress and an explicit unchecked state.
- [x] Show recently changed passwords by account and date without exposing secrets.
- [x] Link the prioritized queue directly to the existing password change flow.

### P1 — Everyday desktop use
- [x] Add local site icons with initials as fallback and no remote favicon requests.
- [x] Add persistent favorites and a favorites filter in desktop (core, CLI `--favorites`/`--favorite`, and desktop star/filter UI done).
- [x] Add Turkish and English across desktop and user-facing messages (extension i18n pending).
- [x] Add light, dark and system themes with saved preference.
- [x] Add a tray menu with open, lock and quit.
- [x] Add a configurable global shortcut to show Cifra without bypassing unlock. *(`Ctrl+Alt+C` global hotkey via Win32 `RegisterHotKey` in `crates/app/src/tray.rs`.)*

### CLI
- [x] Add CLI CSV export (`cifra export <out>`), `cifra audit --top N`, `cifra totp`, and `add`/`list --kind login|note|card`.

### P2 — More vault types
- [x] Add an offline TOTP authenticator with protected seeds and time remaining.
- [x] Add standalone encrypted secure notes.
- [x] Add encrypted payment card records with masked display and explicit reveal.

### Distribution
- [x] Build a one-click Windows installer with desktop shortcut and native host registration.
- [ ] Test updates, rollback and uninstall without deleting user vaults. *(Static/hook/layout verification implemented in `scripts/verify-installer.ps1 -DryRun`; live NSIS install/upgrade/rollback/uninstall cycle requires running the built installer on Windows.)*
- [x] Add Windows CI (`.github/workflows/ci.yml`).
- [x] Release checks and code signing when credentials are available. *(`.github/workflows/release.yml` signs binaries and the NSIS installer with `signtool.exe` when `WINDOWS_SIGNING_CERT_B64` and `WINDOWS_SIGNING_CERT_PASSWORD` secrets are configured; otherwise builds unsigned with a notice.)*

### Implementation notes for section 13

- crates/app/src/idle.rs enforces 1, 5 (default) or 15 minutes of desktop
  inactivity. desktop_activity refreshes only an unexpired vault. A Rust
  watchdog also drops idle sessions while the webview is throttled. The UI
  stores the timeout preference only. The extension session stays independent.
- A successful save of an existing vault retains one previous encrypted revision
  at <vault>.bak. The first save after init therefore backs up an empty vault.
  On master password rotation, a fresh snapshot uses the new key. No backup
  is written just by opening. Unrecognized backup files block saving. Keep one
  writer at a time. Stale content checks are not an interprocess lock.
- Recovery: close all writers, copy the .bak to a new .vault filename, unlock
  the copy and verify entries before switching. Never overwrite the original.
  Local rollback cannot protect against loss of the disk. Keep a separate
  offline copy. For rekey errors keep both passwords until both files are checked.
