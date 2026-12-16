# Cifra

A local-first, encrypted password vault with honest auditing.

Cifra keeps your passwords in a single encrypted file on your own disk. Nothing
leaves the machine except an optional, anonymous breach check — and even then,
only the first five characters of a SHA-1 hash.

> **Status:** early alpha (`v0.2.2`). Phase 1 (vault + audit + CLI),
> Phase 2 (desktop UI), and Phase 3 (experimental Brave/Chrome autofill) are
> built, along with Windows Hello DPAPI unlock, offline TOTP, secure notes,
> payment cards, favorites, system tray + `Ctrl+Alt+C` shortcut, inline field
> picker, save/update login prompts, password history/restore, assisted change
> forms, and encrypted local backups.
> Pre-built release binaries are unsigned unless `WINDOWS_SIGNING_CERT_B64` /
> `WINDOWS_SIGNING_CERT_PASSWORD` secrets are configured — test with a
> disposable vault and back up your vault first.

## Why

Most password managers are cloud services. The good local ones (KeePassXC) don't
audit, and the ones that audit mostly want your data on their servers. Cifra is
the small, opinionated middle: **one file, one key, meaningful audit, zero
servers.**

## What it does

- **Store logins, secure notes, payment cards & TOTP** — manage passwords, standalone encrypted notes, masked payment cards (with explicit reveal), and offline RFC 6238 6-digit TOTP codes
- **Unlock with Windows Hello or master password** — optional device-bound DPAPI key wrapping (`hello.bin`) with master password fallback
- **Import & Export** Chrome / Edge / Brave / Opera / Firefox CSV exports, and export to plaintext CSV
- **Detect** weak passwords, reused passwords, and breached passwords in the Security Center
- **Encrypt** the whole vault with Argon2id + AES-256-GCM, with automatic `.bak` backup and in-app restore
- **Copy** secrets to the clipboard and clear them automatically
- **Shred** the plaintext CSV you imported from

## Build

Requires Rust (stable) and the Visual Studio C++ build tools on Windows.

```sh
cargo build --release --workspace
```

The binaries land in `target/release/cifra.exe` (CLI),
`target/release/cifra-app.exe` (desktop UI) and
`target/release/cifra-host.exe` (native messaging host for the experimental
browser extension).

If the LTO link stalls on Windows, a non-LTO release build works as a fallback:

```powershell
cmd /c "set CARGO_PROFILE_RELEASE_LTO=false&& set CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16&& cargo build --release --workspace"
```

### Windows installer

Build the workspace first (see above), then run the Tauri bundler from `crates/app`:

```powershell
cd crates\app
npx --yes @tauri-apps/cli@2 build --bundles nsis
```

The per-user NSIS installer is written to
`target\release\bundle\nsis\Cifra_<version>_x64-setup.exe`. It installs to
`%LOCALAPPDATA%\Cifra`, adds Start Menu and desktop shortcuts, includes
`cifra.exe`, `cifra-host.exe` and `extension/`, and registers the native
messaging host for the current user (`cifra-host.exe --register` on install,
`--unregister` on uninstall). It does not touch vault files or the config file.
The installer is unsigned, so SmartScreen may warn.

Vault location resolution: an explicit `--vault` argument wins, then the
`CIFRA_VAULT` environment variable, then the last path saved in
`%APPDATA%\Cifra\config.json`, then `Documents\Cifra\cifra.vault`. The desktop
app saves the path after a successful unlock or create, and its `Browse…`
button uses the native file dialog.

### Pre-release package

The earlier `v0.2.0-alpha.1` GitHub pre-release shipped a Windows x64 zip with:

- `cifra.exe`, `cifra-app.exe`, `cifra-host.exe`
- `register-chrome.ps1` and `extension/` (experimental autofill)
- `README.md`, `LICENSE`, `INSTALL.txt`, `SHA256SUMS.txt`

These binaries are unsigned, so Windows SmartScreen may warn. Verify the zip
against `SHA256SUMS.txt` before use. Keep the folder in one place: the
desktop shortcut and native host registration point at the extracted
executables. For autofill, load `extension/` unpacked in Brave/Chrome
Developer mode, then run `.\register-chrome.ps1` from the extracted folder and
restart the browser.

## Usage

Without `--vault` or `CIFRA_VAULT`, Cifra uses the path saved by the desktop
app in `%APPDATA%\Cifra\config.json`, falling back to
`Documents\Cifra\cifra.vault`. Override it for the current session with:

```sh
setx CIFRA_VAULT "C:\Users\you\my.vault"
```

```sh
# Create a vault (you will be asked for a master password, 12+ chars)
cifra --vault my.vault init

# Export passwords from your browser to CSV, then:
cifra --vault my.vault import passwords.csv
cifra --vault my.vault import passwords.csv --shred-source   # delete the CSV afterwards

# Audit: weak, reused, optionally breached
cifra --vault my.vault audit
cifra --vault my.vault audit --online
cifra --vault my.vault audit --top 10

# Export entries to plaintext CSV
cifra --vault my.vault export backup.csv

# Work with entries
cifra --vault my.vault list --search github
cifra --vault my.vault list --favorites
cifra --vault my.vault list --kind card
cifra --vault my.vault get 57e10099              # clipboard, clears after 20s
cifra --vault my.vault get 57e10099 --show       # print instead
cifra --vault my.vault totp 57e10099             # 6-digit offline TOTP code + remaining seconds
cifra --vault my.vault add --title GitHub --username deniz --url https://github.com
cifra --vault my.vault add --kind note --title "Recovery codes" --note "code-1"
cifra --vault my.vault add --kind card --title "Personal Visa" --cardholder "Deniz" --card-exp 09/28
cifra --vault my.vault update 57e10099 --totp JBSWY3DPEHPK3PXP
cifra --vault my.vault update 57e10099 --favorite
cifra --vault my.vault update 57e10099 --unfavorite
cifra --vault my.vault delete 57e10099
cifra --vault my.vault passwd

# Rotate a password: generate, paste into the site, then update the vault
cifra generate                       # 24 chars, copied to clipboard
cifra generate --length 32 --no-symbols
cifra update 57e10099 --password     # paste the generated secret
cifra update 57e10099 --from-clipboard  # take the generated secret from the clipboard
cifra update 57e10099 --title "GitHub Work" --username deniz@work
```

## Desktop app

The Tauri window wraps the same core. It reads the vault path from the
resolver above and offers:

- **Vault management**: **+ New** entry creation (`Login`, `Note`, or `Card`), detail view with password rotation, local history, live 6-digit TOTP codes + countdown, masked card number/CVV reveal, **Import CSV** (Brave, Chrome or Firefox export, duplicates skipped by username+URL; the source CSV is left on disk), and **Export CSV** (plaintext CSV export).
- **Favorites & Shortcuts**: star entries and filter by **Favorites**, `Notes`, or `Cards` in the sidebar; keyboard shortcuts `Ctrl+K` (search), `Ctrl+N` (new entry), `Ctrl+L` (lock), and global `Ctrl+Alt+C` (show/focus Cifra).
- **Windows Hello & System Tray**: optional Windows Hello unlock on the lock screen (with master password fallback) and a Windows system tray menu (**Show/Hide**, **Lock vault**, **Quit**).
- **Local site icons**: deterministic domain/title initials fallback with zero remote favicon requests.
- **Security Center** (`Security` tab): distinct vs. total password counts, prioritized at-risk account queue linked directly to the password change flow, online breach check status with timestamp and progress, and recent password changes.
- **Backup & Master Password**: in-app `.bak` inspection and confirmed restore (**Backup** in the toolbar or **Restore from backup** on the lock screen), plus **Password** to change the master password.
- **Themes & Languages**: Light / Dark / System theme selector and Turkish / English (`TR` / `EN`) toggle, persisted locally.
- **Auto-lock & Windows session lock**: configurable idle timeout (1, 5, or 15 minutes) and immediate lock when Windows locks the session.

```sh
cargo run -p cifra-app
```

The UI is plain HTML/CSS/JS with no build step. Opened outside Tauri it runs in
demo mode (master password `demo`) for fast UI iteration.

## Security design

| Decision | Why |
| --- | --- |
| Argon2id (64 MiB, 3 iterations) | Costly for attackers, once per unlock for you |
| AES-256-GCM | Authenticated encryption: tampering is detected, not ignored |
| One encrypted file | No server, no sync daemon, no account |
| Atomic writes | A crash mid-save cannot corrupt the vault |
| `zeroize` on drop | Passwords are scrubbed from memory when no longer needed |
| k-anonymity breach check | Full hash never leaves the machine; the match is local |
| Strict KDF parameter limits | A hostile vault file cannot trigger a memory DoS |

### Honest limits

- **No recovery.** Lose the master password and the vault is gone. There is no
  backdoor, no reset link. That is the point.
- **Shredding is best effort.** Overwriting a file then deleting it helps on
  HDDs, but SSDs and copy-on-write filesystems may keep old blocks. True
  destruction requires full-disk encryption and trusting the OS.
- **Clipboard is shared.** Any process can read it while the secret sits there.
  Cifra clears it after 20 seconds by default, but that's a mitigation, not a
  guarantee.
- **Not audited.** This is a young project. Read the code before trusting it
  with anything that matters.

## Roadmap

1. **Phase 1 — vault + audit + CLI** ✅
2. **Phase 2 — Tauri desktop UI** ✅
3. **Phase 3 — browser extension + native messaging** ✅ (experimental, Brave/Chrome on Windows)
4. **Phase 4 — rotation engine** 🚧 (history, assisted change forms, explicit Submit now in the extension and local backups done; manual confirmation remains)

## Development

```sh
cargo test --workspace
cargo clippy --workspace --all-targets
cargo fmt --all
```

Windows CI (`.github/workflows/ci.yml`) runs `cargo test --workspace`, Node unit
tests (`tests/autofill.cjs`, `tests/session.cjs`), and Playwright browser tests
(`tests/layout.cjs`, `tests/history.cjs`, `tests/navigation.cjs`) on every push
and pull request. Tag pushes (`v*`) trigger `.github/workflows/release.yml`,
which builds release binaries and the NSIS installer, signs them with
`signtool.exe` when `WINDOWS_SIGNING_CERT_B64` / `WINDOWS_SIGNING_CERT_PASSWORD`
secrets are configured, and generates `SHA256SUMS.txt`. You can also validate
the installer hooks, release binaries, extension layout, and HKCU native host
registration locally with `powershell -File scripts/verify-installer.ps1 -DryRun`.

The core crate is intentionally UI-agnostic so the CLI, a desktop app and a
browser bridge can all share the same tested vault format.

## License

MIT

### Brave and Chrome autofill (experimental, Windows)

Use a disposable test vault and a separate browser profile during development.
Open brave://extensions or chrome://extensions, enable Developer mode and
load the unpacked `extension` folder (the installer puts it in
`%LOCALAPPDATA%\Cifra\extension`). The manifest public key fixes the ID at
bojdpckdddmlpgbfinpakdmcpfpeodcm. Remove an older unpacked copy if its ID
differs. The installer already registers the host; for a repository checkout
build `cargo build -p cifra-host` and either run `cifra-host.exe --register`
or `.\register-chrome.ps1`.

Native host registration lives under
HKCU\Software\Google\Chrome\NativeMessagingHosts\dev.cifra.host and points to
`cifra-host.exe` plus a sibling `dev.cifra.host.json` manifest. Uninstall
removes both. The host resolves the vault from `CIFRA_VAULT`, then the saved
config, then the default Documents path, and requires an absolute path.
Fully exit Chrome/Brave after changing the vault path or environment.

Open a trusted HTTPS login page, click Cifra, verify the origin, unlock in
the extension popup (using your master password or **Unlock with Windows Hello**
when enabled) and choose one account within 60 seconds, or click **Inline picker**
to mount an on-demand shadow-DOM icon and account picker directly inside the
password field. After submitting a new or changed login on a supported form, the
popup offers to **Save** a new entry or **Update** an existing entry without
silently overwriting it. The popup handles the master password / Hello unlock and
sends it to the local host. No desktop unlock is shared. Only the top document,
exact origin and simple same-origin POST forms are supported. Login forms are
only filled. For a pending password change the popup offers Submit now after
filling; nothing is sent until you click it, and it refuses when a visible
captcha or one-time-code field is detected. Page scripts can read filled values.
Use synthetic accounts for testing.

### Isolated browser regression (Windows, Node 24)

From the repo root in PowerShell:

~~~powershell
cargo build --offline -p cifra-host
cargo build --offline -p cifra-host --example fixture
npm.cmd install --prefix target/browser-test --no-audit --no-fund playwright@1.56.1
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\target\browsers"
.\target\browser-test\node_modules\.bin\playwright.cmd install chromium --no-shell
.\register-chrome.ps1 -PrepareOnly
node tests/browser.cjs
~~~

The test creates a disposable encrypted vault and opens an extension page in
a temporary Chromium profile. Only the test copy adds a worker shim and access to
the intercepted login.test origin. A Playwright binding replaces connectNative
and exchanges framed messages with the real Rust executable. This covers wrong
keys, account filtering, filling, navigation and simulated timeout. No registry
changes are required by this test. A separate manual check on Windows verified
Brave toolbar access, native messaging and autofill on one login form.


After registration, run `node tests/browser.cjs --native` to exercise the
browser's native transport with the temporary vault and no Playwright binding.
This requires the test browser to discover the registered Windows host.
A missing host fails the test. Both modes use a test-only site permission.
Separately verify production activeTab using the toolbar on a trusted HTTPS
test page in an isolated profile. The production extension has no persistent
site permission.

### Local password history

Changing an entry password in the current CLI or desktop build keeps up to five
prior values inside the encrypted vault. Open Password history, select the
replacement date, click Restore and confirm. Restoring moves the displaced
password into history. It never changes the website. Older Cifra builds can
discard history when they save the vault. Upgrade all writers together.

### Optional five-minute session

Rebuild cifra-host and reload the unpacked extension in Brave. Leave the
checkbox off for one-shot access. With it enabled, other people using this
browser profile can select logins until the fixed five-minute deadline. Open Cifra on an HTTPS page and choose Lock now to disconnect early. Desktop lock
is independent. A changed vault timestamp invalidates the next native request.
If that happens, reopen Cifra and unlock again. A popup selection expires
after 60 seconds even during a five-minute session. The MV3 service worker
maintains a keep-alive heartbeat while a five-minute session is active, and the
native host returns structured error codes (`bad_password`, `vault_not_found`,
`session_expired`, `vault_changed`, `invalid_origin`, `host_not_found`) so the
popup can display specific recovery guidance.

After the browser test prerequisites, run node tests/history.cjs for the
desktop demo and node --test tests/session.cjs tests/autofill.cjs for the
worker deadline and form checks. Finish cargo test before running browser.cjs.

### Assisted password changes (Windows desktop and Brave)

Use the updated binaries together. Older versions can remove pending changes
and password history when saving. Use one writer at a time. Reload the unpacked
extension after an update.

1. Select the account in Cifra desktop, choose length and symbols, then click
   **Prepare & open in Brave** (or **Prepare change** without a URL). This immediately saves a generated password inside the
   encrypted vault. The current login continues to work as before.
2. Review the opened site and make sure the correct account is signed in. If a browser
   session was already open, reopen Cifra and unlock again after the vault edit.
   On a supported form, click **Fill change form** for the signed-in account.
   Verify the site and account yourself. Cifra does not identify who is signed in.
3. Review and submit. Cifra fills only an empty (or already matching) top-level
   same-origin HTTPS POST form with one current-password and one or two
   new-password inputs explicitly marked by autocomplete. After filling, the
   popup shows **Submit now** and **Clear & cancel**; clicking Submit now sends
   the form (validation runs again first). If a captcha or one-time-code field
   is visible, Cifra keeps the values filled and asks you to finish on the site
   yourself. For other forms use **Copy new password** in desktop. Clipboard
   clearing after 20 seconds is best effort.
4. Only after the site accepts the change, choose **Site accepted** and
   **Confirm update** in desktop. The former password enters local history.
   If the change failed, discard only when certain the old password still works.
   If uncertain, keep the pending change. Look for [Pending] after reopening.

The extension never submits a filled change form without your explicit Submit
now click in the popup, and it does not call account APIs or auto-confirm
success. Quick generate is the older manual path and does not create a
recoverable pending password.

### Finding password settings

In the desktop Change password card, use the destination button to open Brave
without modifying the vault. Prepare & open first saves a pending value and
then opens the page. If opening fails, the pending value remains recoverable.
Use the displayed address manually if Brave is installed in a custom directory.

The Brave popup also offers navigation before unlocking. Both clients use
extension/routes.json for 15 services. Destinations can be a password form,
a security section or account settings. For unknown sites the popup looks for
visible English or Turkish settings links on the active page. Otherwise both
clients offer /.well-known/change-password on the HTTPS origin. Unsupported
sites may return a 404. Open the site's account menu and try the popup again.
The popup never requests extra host access for navigation. No automatic
navigation step itself performs no login, form submission, CAPTCHA handling or two-factor verification.
Navigation to another domain does not grant it access to the original login.

Run node tests/navigation.cjs with the isolated browser prerequisites above.
The test verifies the requested tab address before provider redirects.

### Desktop auto-lock and local rollback

Choose **Auto-lock** in the desktop toolbar. Cifra locks after 1, 5 (default)
or 15 minutes without input in this app, and also locks immediately when
Windows locks the session. Brave has a separate session. Use **Lock vault**
before leaving the computer.

Each save of an existing vault keeps one previous encrypted revision beside
it as `<vault>.bak`. The first backup is the empty vault. A successful master
password change refreshes the backup with the new password. If the change
fails during writing, retain both passwords until both files are verified.
Opening the vault alone creates no backup. A local backup can retain a
recently deleted entry and does not protect against disk failure.

You can inspect and restore `<vault>.bak` directly in the desktop app via
**Backup** (or **Restore from backup** on the lock screen) after validating the
backup with your master password and confirming. To recover manually, close the
desktop app and CLI, copy the `.bak` file to a different unused `.vault` name
and open that copy in Cifra. Verify its contents before switching. Keep the
original intact. Do not edit one vault in multiple processes.
