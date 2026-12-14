# Cifra

A local-first, encrypted password vault with honest auditing.

Cifra keeps your passwords in a single encrypted file on your own disk. Nothing
leaves the machine except an optional, anonymous breach check — and even then,
only the first five characters of a SHA-1 hash.

> **Status:** early. Phase 1 (vault + audit + CLI) and Phase 2 (desktop UI) are
> built. Browser autofill and automatic password rotation are planned, not built.

## Why

Most password managers are cloud services. The good local ones (KeePassXC) don't
audit, and the ones that audit mostly want your data on their servers. Cifra is
the small, opinionated middle: **one file, one key, meaningful audit, zero
servers.**

## What it does

- **Import** Chrome / Edge / Brave / Opera / Firefox CSV exports
- **Detect** weak passwords, reused passwords, and breached passwords
- **Encrypt** the whole vault with Argon2id + AES-256-GCM
- **Copy** secrets to the clipboard and clear them automatically
- **Shred** the plaintext CSV you imported from

## Build

Requires Rust (stable) and the Visual Studio C++ build tools on Windows.

```sh
cargo build --release
```

The binaries land in `target/release/cifra.exe` (CLI) and
`target/release/cifra-app.exe` (desktop UI).

## Usage

Set `CIFRA_VAULT` once to skip typing `--vault` every time:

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

# Work with entries
cifra --vault my.vault list --search github
cifra --vault my.vault get 57e10099              # clipboard, clears after 20s
cifra --vault my.vault get 57e10099 --show       # print instead
cifra --vault my.vault add --title GitHub --username deniz --url https://github.com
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

The Tauri window wraps the same core. It reads `CIFRA_VAULT` for the vault path
and offers the vault list, detail view, password rotation (generate, copy, save)
and the audit panel.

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
3. **Phase 3 — browser extension + native messaging** (autofill without CDP hacks)
4. **Phase 4 — rotation engine** (start with one API-backed site, not twenty)

## Development

```sh
cargo test --workspace
cargo clippy --workspace --all-targets
cargo fmt --all
```

The core crate is intentionally UI-agnostic so the CLI, a desktop app and a
browser bridge can all share the same tested vault format.

## License

MIT
