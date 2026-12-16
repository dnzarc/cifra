use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use cifra_core::analyze::{self, Audit};
use cifra_core::breach;
use cifra_core::generate;
use cifra_core::import;
use cifra_core::model::{CardDetails, Item, ItemKind};
use cifra_core::totp;
use cifra_core::{store, Error, Result, Zeroizing};
use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(
    name = "cifra",
    version,
    about = "Local-first encrypted password vault"
)]
struct Cli {
    /// Path to the vault file
    #[arg(short, long, global = true, env = "CIFRA_VAULT", value_name = "FILE")]
    vault: Option<PathBuf>,

    #[command(subcommand)]
    command: Command,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
enum ItemKindArg {
    Login,
    Note,
    Card,
}

impl From<ItemKindArg> for ItemKind {
    fn from(kind: ItemKindArg) -> Self {
        match kind {
            ItemKindArg::Login => ItemKind::Login,
            ItemKindArg::Note => ItemKind::Note,
            ItemKindArg::Card => ItemKind::Card,
        }
    }
}

#[derive(Subcommand)]
enum Command {
    /// Create a new empty vault
    Init,

    /// Import a browser CSV export
    Import {
        /// Path to the CSV file
        csv: PathBuf,

        /// Overwrite and delete the CSV after a successful import
        #[arg(long)]
        shred_source: bool,
    },

    /// Audit the vault for weak and reused passwords
    Audit {
        /// Also check Have I Been Pwned (requires network)
        #[arg(long)]
        online: bool,

        /// Limit weak and reused findings to the top N entries
        #[arg(long, value_name = "N")]
        top: Option<usize>,
    },

    /// Export entries to a plaintext CSV file
    Export {
        /// Output CSV path
        out: PathBuf,
    },

    /// List entries
    List {
        /// Filter by title, username or url
        #[arg(long)]
        search: Option<String>,

        /// Show only favorite entries
        #[arg(long)]
        favorites: bool,

        /// Filter by entry kind
        #[arg(long, value_enum)]
        kind: Option<ItemKindArg>,
    },

    /// Copy a password to the clipboard
    Get {
        /// Entry id or id prefix
        id: String,

        /// Print the password instead of using the clipboard
        #[arg(long)]
        show: bool,

        /// Seconds before the clipboard is cleared (0 disables)
        #[arg(long, default_value_t = 20)]
        clear_after: u64,
    },

    /// Generate a 6-digit TOTP code for an entry
    Totp {
        /// Entry id or id prefix
        id: String,
    },

    /// Add an entry
    Add {
        #[arg(long)]
        title: String,

        /// Entry kind
        #[arg(long, value_enum, default_value_t = ItemKindArg::Login)]
        kind: ItemKindArg,

        #[arg(long, default_value = "")]
        username: String,

        #[arg(long, default_value = "")]
        url: String,

        #[arg(long, default_value = "")]
        note: String,

        /// Cardholder name (for --kind card)
        #[arg(long, default_value = "")]
        cardholder: String,

        /// Card number (for --kind card)
        #[arg(long)]
        card_number: Option<String>,

        /// Card expiration date as MM/YY or MM/YYYY (for --kind card)
        #[arg(long, value_name = "MM/YY")]
        card_exp: Option<String>,

        /// Card CVV (for --kind card)
        #[arg(long)]
        card_cvv: Option<String>,
    },

    /// Update an entry
    Update {
        /// Entry id or id prefix
        id: String,

        #[arg(long)]
        title: Option<String>,

        #[arg(long)]
        username: Option<String>,

        #[arg(long)]
        url: Option<String>,

        #[arg(long)]
        note: Option<String>,

        /// Prompt for a new password (paste the generated one)
        #[arg(long, conflicts_with = "from_clipboard")]
        password: bool,

        /// Read the new password from the clipboard
        #[arg(long)]
        from_clipboard: bool,

        /// Mark entry as favorite
        #[arg(long, conflicts_with = "unfavorite")]
        favorite: bool,

        /// Remove favorite mark from entry
        #[arg(long, conflicts_with = "favorite")]
        unfavorite: bool,

        /// Set or replace the Base32 TOTP secret
        #[arg(long, value_name = "SECRET", conflicts_with = "clear_totp")]
        totp: Option<String>,

        /// Remove the TOTP secret from this entry
        #[arg(long, conflicts_with = "totp")]
        clear_totp: bool,
    },

    /// Generate a strong password and copy it to the clipboard
    Generate {
        /// Password length
        #[arg(long, default_value_t = 24)]
        length: usize,

        /// Exclude symbols
        #[arg(long)]
        no_symbols: bool,

        /// Print the password instead of using the clipboard
        #[arg(long)]
        show: bool,
    },

    /// Change the master password
    Passwd,
    /// Delete an entry
    Delete {
        /// Entry id or id prefix
        id: String,

        /// Skip the confirmation prompt
        #[arg(long)]
        yes: bool,
    },
}

struct AddFields {
    title: String,
    kind: ItemKind,
    username: String,
    url: String,
    note: String,
    cardholder: String,
    card_number: Option<String>,
    card_exp: Option<String>,
    card_cvv: Option<String>,
}

struct UpdateFields {
    title: Option<String>,
    username: Option<String>,
    url: Option<String>,
    note: Option<String>,
    password: bool,
    from_clipboard: bool,
    favorite: Option<bool>,
    totp: Option<String>,
    clear_totp: bool,
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<()> {
    let vault = cifra_core::config::resolve_vault_path(cli.vault.as_deref());
    match cli.command {
        Command::Init => cmd_init(&vault),
        Command::Import { csv, shred_source } => cmd_import(&vault, &csv, shred_source),
        Command::Audit { online, top } => cmd_audit(&vault, online, top),
        Command::Export { out } => cmd_export(&vault, &out),
        Command::List {
            search,
            favorites,
            kind,
        } => cmd_list(&vault, search, favorites, kind.map(ItemKind::from)),
        Command::Get {
            id,
            show,
            clear_after,
        } => cmd_get(&vault, &id, show, clear_after),
        Command::Totp { id } => cmd_totp(&vault, &id),
        Command::Add {
            title,
            kind,
            username,
            url,
            note,
            cardholder,
            card_number,
            card_exp,
            card_cvv,
        } => cmd_add(
            &vault,
            AddFields {
                title,
                kind: kind.into(),
                username,
                url,
                note,
                cardholder,
                card_number,
                card_exp,
                card_cvv,
            },
        ),
        Command::Update {
            id,
            title,
            username,
            url,
            note,
            password,
            from_clipboard,
            favorite,
            unfavorite,
            totp,
            clear_totp,
        } => cmd_update(
            &vault,
            &id,
            UpdateFields {
                title,
                username,
                url,
                note,
                password,
                from_clipboard,
                favorite: if favorite {
                    Some(true)
                } else if unfavorite {
                    Some(false)
                } else {
                    None
                },
                totp,
                clear_totp,
            },
        ),
        Command::Generate {
            length,
            no_symbols,
            show,
        } => cmd_generate(length, !no_symbols, show),
        Command::Passwd => cmd_passwd(&vault),
        Command::Delete { id, yes } => cmd_delete(&vault, &id, yes),
    }
}

fn cmd_init(path: &Path) -> Result<()> {
    if path.exists() {
        return Err(Error::VaultExists(path.to_path_buf()));
    }
    let password = new_master_password()?;
    store::init(path, &password)?;
    println!("vault created: {}", path.display());
    println!("reminder: without the master password this file cannot be opened");
    Ok(())
}

fn cmd_import(path: &Path, csv: &Path, shred_source: bool) -> Result<()> {
    let password = master_password("Master password: ")?;
    let mut unlocked = store::open(path, &password)?;

    let bytes = std::fs::read(csv)?;
    let rows = import::parse_csv(&bytes)?;
    if rows.is_empty() {
        return Err(Error::Invalid("the CSV contained no entries".into()));
    }

    let mut seen: HashSet<(String, String)> = unlocked
        .vault
        .items
        .iter()
        .map(|item| (item.username.to_lowercase(), item.url.to_lowercase()))
        .collect();

    let mut added = 0;
    let mut skipped = 0;
    for row in rows {
        let key = (row.username.to_lowercase(), row.url.to_lowercase());
        if !seen.insert(key) {
            skipped += 1;
            continue;
        }
        unlocked.vault.items.push(Item::new(
            row.title,
            row.username,
            row.password,
            row.url,
            row.note,
        ));
        added += 1;
    }
    unlocked.save(path)?;
    println!("imported {added}, skipped {skipped} duplicate(s)");

    if shred_source {
        store::shred_file(csv)?;
        println!("shredded {}", csv.display());
        println!("note: shredding is best effort; on SSDs old blocks may survive");
    }

    print_audit(&analyze::audit(&unlocked.vault), None);
    Ok(())
}

fn cmd_export(path: &Path, out: &Path) -> Result<()> {
    let password = master_password("Master password: ")?;
    let unlocked = store::open(path, &password)?;

    eprintln!(
        "warning: exporting passwords to plaintext CSV ({}); protect or shred this file after use",
        out.display()
    );
    let csv_data = Zeroizing::new(import::export_csv(&unlocked.vault.items)?);
    std::fs::write(out, csv_data.as_bytes())?;
    println!(
        "exported {} item(s) to {}",
        unlocked.vault.items.len(),
        out.display()
    );
    Ok(())
}

fn cmd_audit(path: &Path, online: bool, top: Option<usize>) -> Result<()> {
    let password = master_password("Master password: ")?;
    let unlocked = store::open(path, &password)?;
    print_audit(&analyze::audit(&unlocked.vault), top);

    if online {
        let unique: HashSet<&str> = unlocked
            .vault
            .items
            .iter()
            .map(|item| item.password.as_str())
            .filter(|password| !password.is_empty())
            .collect();
        println!(
            "\nchecking {} unique password(s) against Have I Been Pwned...",
            unique.len()
        );
        match breach::check(&unlocked.vault) {
            Ok(breaches) => print_breaches(&breaches),
            Err(error) => eprintln!("online check failed: {error}"),
        }
    }

    Ok(())
}

fn cmd_list(
    path: &Path,
    search: Option<String>,
    favorites: bool,
    kind: Option<ItemKind>,
) -> Result<()> {
    let password = master_password("Master password: ")?;
    let unlocked = store::open(path, &password)?;
    let needle = search.map(|value| value.to_lowercase());

    println!("  {:<10}{:<28}{:<28}URL", "ID", "TITLE", "USERNAME");

    let mut shown = 0;
    for item in &unlocked.vault.items {
        if favorites && !item.favorite {
            continue;
        }
        if let Some(kind) = kind {
            if item.kind != kind {
                continue;
            }
        }
        if let Some(needle) = &needle {
            let haystack = format!("{} {} {}", item.title, item.username, item.url).to_lowercase();
            if !haystack.contains(needle) {
                continue;
            }
        }
        let marker = if item.favorite { "★" } else { " " };
        println!(
            "{marker} {:<10}{:<28}{:<28}{}",
            item.short_id(),
            truncate(&item.title, 26),
            truncate(&item.username, 26),
            item.url
        );
        shown += 1;
    }

    println!("\n{shown} item(s)");
    Ok(())
}

fn cmd_get(path: &Path, id: &str, show: bool, clear_after: u64) -> Result<()> {
    let password = master_password("Master password: ")?;
    let unlocked = store::open(path, &password)?;
    let item = unlocked.vault.find(id)?;

    if show {
        println!("{}\t{}\t{}", item.title, item.username, item.password);
        return Ok(());
    }

    let mut clipboard =
        arboard::Clipboard::new().map_err(|error| Error::Invalid(format!("clipboard: {error}")))?;
    clipboard
        .set_text(item.password.clone())
        .map_err(|error| Error::Invalid(format!("clipboard: {error}")))?;
    println!("copied {} ({}) to clipboard", item.title, item.username);

    if clear_after == 0 {
        println!("clipboard will not be cleared automatically");
        return Ok(());
    }

    println!("clipboard clears in {clear_after}s");
    std::thread::sleep(Duration::from_secs(clear_after));

    let current = clipboard.get_text().unwrap_or_default();
    if current == item.password {
        let _ = clipboard.set_text(String::new());
        println!("clipboard cleared");
    } else {
        println!("clipboard changed; left untouched");
    }
    Ok(())
}

fn cmd_totp(path: &Path, id: &str) -> Result<()> {
    let password = master_password("Master password: ")?;
    let unlocked = store::open(path, &password)?;
    let item = unlocked.vault.find(id)?;
    let secret = item
        .totp_secret
        .as_deref()
        .ok_or_else(|| Error::Invalid("no TOTP secret configured for this entry".into()))?;
    let unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (code, remaining) = totp::generate_totp(secret, unix_secs)?;
    println!("{code} ({remaining}s remaining)");
    Ok(())
}

fn cmd_add(path: &Path, fields: AddFields) -> Result<()> {
    let password = master_password("Master password: ")?;
    let mut unlocked = store::open(path, &password)?;

    let item = match fields.kind {
        ItemKind::Login => {
            let secret = rpassword::prompt_password("Entry password: ")?;
            if secret.is_empty() {
                return Err(Error::Invalid("entry password cannot be empty".into()));
            }
            Item::new(
                fields.title,
                fields.username,
                secret,
                fields.url,
                fields.note,
            )
        }
        ItemKind::Note => Item::new_note(fields.title, fields.note),
        ItemKind::Card => {
            let (exp_month, exp_year) = match fields.card_exp.as_deref() {
                Some(exp) => parse_card_exp(exp)?,
                None => (String::new(), String::new()),
            };
            let number = match fields.card_number {
                Some(number) => number,
                None => rpassword::prompt_password("Card number: ")?,
            };
            let cvv = match fields.card_cvv {
                Some(cvv) => cvv,
                None => rpassword::prompt_password("Card CVV: ")?,
            };
            Item::new_card(
                fields.title,
                CardDetails {
                    cardholder: fields.cardholder,
                    number,
                    exp_month,
                    exp_year,
                    cvv,
                },
                fields.note,
            )
        }
    };

    unlocked.vault.items.push(item);
    unlocked.save(path)?;
    println!("entry added");
    Ok(())
}

fn parse_card_exp(raw: &str) -> Result<(String, String)> {
    let trimmed = raw.trim();
    let Some((month, year)) = trimmed.split_once('/').or_else(|| trimmed.split_once('-')) else {
        return Err(Error::Invalid(
            "card expiration must be MM/YY or MM/YYYY".into(),
        ));
    };
    let month = month.trim();
    let year = year.trim();
    let month_num: u8 = month
        .parse()
        .map_err(|_| Error::Invalid("card expiration month must be 01-12".into()))?;
    if !(1..=12).contains(&month_num) {
        return Err(Error::Invalid(
            "card expiration month must be 01-12".into(),
        ));
    }
    if !(year.len() == 2 || year.len() == 4) || !year.chars().all(|c| c.is_ascii_digit()) {
        return Err(Error::Invalid(
            "card expiration year must be YY or YYYY".into(),
        ));
    }
    Ok((format!("{month_num:02}"), year.to_string()))
}

fn cmd_update(path: &Path, id: &str, fields: UpdateFields) -> Result<()> {
    let UpdateFields {
        title,
        username,
        url,
        note,
        password: change_password,
        from_clipboard,
        favorite,
        totp,
        clear_totp,
    } = fields;

    if let Some(secret) = totp.as_deref() {
        totp::decode_base32(secret)?;
    }

    let master = master_password("Master password: ")?;
    let mut unlocked = store::open(path, &master)?;

    let new_password = if from_clipboard {
        let text = read_clipboard()?;
        if text.is_empty() {
            return Err(Error::Invalid("the clipboard is empty".into()));
        }
        Some(text)
    } else if change_password {
        let secret = rpassword::prompt_password("New entry password (paste from clipboard): ")?;
        if secret.is_empty() {
            return Err(Error::Invalid("entry password cannot be empty".into()));
        }
        Some(secret)
    } else {
        None
    };

    let short_id;
    {
        let item = unlocked.vault.find_mut(id)?;
        if item.pending_password().is_some() {
            return Err(Error::Invalid(
                "Resolve the pending change in Cifra first".into(),
            ));
        }
        let mut changed = false;

        if let Some(value) = title {
            item.title = value;
            changed = true;
        }
        if let Some(value) = username {
            item.username = value;
            changed = true;
        }
        if let Some(value) = url {
            item.url = value;
            changed = true;
        }
        if let Some(value) = note {
            item.note = value;
            changed = true;
        }
        if let Some(secret) = new_password {
            item.set_password(secret);
            changed = true;
        }
        if let Some(fav) = favorite {
            item.favorite = fav;
            changed = true;
        }
        if let Some(secret) = totp {
            let _ = Zeroizing::new(item.totp_secret.take());
            item.totp_secret = Some(secret);
            changed = true;
        } else if clear_totp {
            let _ = Zeroizing::new(item.totp_secret.take());
            changed = true;
        }

        if !changed {
            return Err(Error::Invalid(
                "nothing to update; pass at least one option".into(),
            ));
        }
        short_id = item.short_id().to_string();
    }

    unlocked.save(path)?;
    println!("updated {short_id}");
    Ok(())
}

fn cmd_generate(length: usize, symbols: bool, show: bool) -> Result<()> {
    if !(8..=128).contains(&length) {
        return Err(Error::Invalid("length must be between 8 and 128".into()));
    }

    let password = generate::password(length, symbols);
    if show {
        println!("{password}");
        return Ok(());
    }

    let mut clipboard =
        arboard::Clipboard::new().map_err(|error| Error::Invalid(format!("clipboard: {error}")))?;
    clipboard
        .set_text(password)
        .map_err(|error| Error::Invalid(format!("clipboard: {error}")))?;

    println!("generated a {length} character password and copied it to the clipboard");
    println!("paste it into the site, then run: cifra update <id> --from-clipboard");
    Ok(())
}

fn cmd_passwd(path: &Path) -> Result<()> {
    let current = master_password("Current master password: ")?;

    let new = Zeroizing::new(rpassword::prompt_password("New master password: ")?);
    ensure_strong(&new)?;
    let again = Zeroizing::new(rpassword::prompt_password("Repeat new master password: ")?);
    if new != again {
        return Err(Error::Invalid("passwords do not match".into()));
    }

    store::change_password(path, &current, &new)?;
    println!("master password changed");
    Ok(())
}

fn cmd_delete(path: &Path, id: &str, yes: bool) -> Result<()> {
    let password = master_password("Master password: ")?;
    let mut unlocked = store::open(path, &password)?;

    if !yes {
        let item = unlocked.vault.find(id)?;
        let question = format!("Delete '{}' ({})?", item.title, item.username);
        if !confirm(&question)? {
            println!("cancelled");
            return Ok(());
        }
    }

    let removed = unlocked.vault.remove(id)?;
    unlocked.save(path)?;
    println!("deleted {}", removed.title);
    Ok(())
}

fn print_audit(report: &Audit, top: Option<usize>) {
    println!("\n{} entries", report.total);

    if report.weak.is_empty() {
        println!("weak: none");
    } else {
        println!("weak ({}):", report.weak.len());
        let limit = top.unwrap_or(report.weak.len());
        for finding in report.weak.iter().take(limit) {
            println!(
                "  {}  {:<28} {}",
                finding.id,
                truncate(&finding.title, 26),
                finding.reason
            );
        }
        if limit < report.weak.len() {
            println!("  ... ({} more)", report.weak.len() - limit);
        }
    }

    if report.reused.is_empty() {
        println!("reused: none");
    } else {
        println!("reused ({} group(s)):", report.reused.len());
        let limit = top.unwrap_or(report.reused.len());
        for group in report.reused.iter().take(limit) {
            let names: Vec<String> = group
                .items
                .iter()
                .map(|(id, title)| format!("{title} ({id})"))
                .collect();
            println!("  {}", names.join(", "));
        }
        if limit < report.reused.len() {
            println!("  ... ({} more group(s))", report.reused.len() - limit);
        }
    }
}

fn print_breaches(breaches: &[breach::Breach]) {
    if breaches.is_empty() {
        println!("breached: none");
        return;
    }

    println!("breached ({}):", breaches.len());
    for breach in breaches {
        println!(
            "  {}  {:<28} seen {} time(s)",
            breach.id,
            truncate(&breach.title, 26),
            breach.count
        );
    }
}

fn read_clipboard() -> Result<String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|error| Error::Invalid(format!("clipboard: {error}")))?;
    clipboard
        .get_text()
        .map_err(|error| Error::Invalid(format!("clipboard: {error}")))
}

fn master_password(prompt: &str) -> Result<Zeroizing<String>> {
    if let Some(password) = password_from_env() {
        return Ok(password);
    }
    Ok(Zeroizing::new(rpassword::prompt_password(prompt)?))
}

fn new_master_password() -> Result<Zeroizing<String>> {
    if let Some(password) = password_from_env() {
        ensure_strong(&password)?;
        return Ok(password);
    }
    let first = Zeroizing::new(rpassword::prompt_password("New master password: ")?);
    ensure_strong(&first)?;
    let second = Zeroizing::new(rpassword::prompt_password("Repeat master password: ")?);
    if first != second {
        return Err(Error::Invalid("passwords do not match".into()));
    }
    Ok(first)
}

/// `CIFRA_PASSWORD` exists for scripting and tests. It is deliberately
/// undocumented on the command line so it does not become an easy habit.
fn password_from_env() -> Option<Zeroizing<String>> {
    std::env::var("CIFRA_PASSWORD")
        .ok()
        .filter(|password| !password.is_empty())
        .map(Zeroizing::new)
}

fn ensure_strong(password: &str) -> Result<()> {
    if password.chars().count() < 12 {
        return Err(Error::Invalid(
            "master password must be at least 12 characters".into(),
        ));
    }
    Ok(())
}

fn confirm(question: &str) -> Result<bool> {
    print!("{question} [y/N] ");
    std::io::stdout().flush()?;
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    Ok(matches!(line.trim().to_lowercase().as_str(), "y" | "yes"))
}

fn truncate(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    let head: String = value.chars().take(max.saturating_sub(1)).collect();
    format!("{head}…")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_export_subcommand() {
        let cli = Cli::try_parse_from(["cifra", "export", "out.csv"]).unwrap();
        match cli.command {
            Command::Export { out } => assert_eq!(out, PathBuf::from("out.csv")),
            _ => panic!("expected Export command"),
        }
    }

    #[test]
    fn parses_audit_top_flag() {
        let cli = Cli::try_parse_from(["cifra", "audit", "--top", "5", "--online"]).unwrap();
        match cli.command {
            Command::Audit { online, top } => {
                assert!(online);
                assert_eq!(top, Some(5));
            }
            _ => panic!("expected Audit command"),
        }
    }

    #[test]
    fn parses_global_vault_flag_with_subcommands() {
        let cli = Cli::try_parse_from([
            "cifra",
            "--vault",
            "my.vault",
            "list",
            "--search",
            "gh",
            "--favorites",
        ])
        .unwrap();
        assert_eq!(cli.vault, Some(PathBuf::from("my.vault")));
        match cli.command {
            Command::List {
                search,
                favorites,
                kind,
            } => {
                assert_eq!(search.as_deref(), Some("gh"));
                assert!(favorites);
                assert!(kind.is_none());
            }
            _ => panic!("expected List command"),
        }
    }

    #[test]
    fn parses_update_favorite_flags() {
        let cli = Cli::try_parse_from(["cifra", "update", "abc123", "--favorite"]).unwrap();
        match cli.command {
            Command::Update {
                id,
                favorite,
                unfavorite,
                ..
            } => {
                assert_eq!(id, "abc123");
                assert!(favorite);
                assert!(!unfavorite);
            }
            _ => panic!("expected Update command"),
        }

        let cli = Cli::try_parse_from(["cifra", "update", "abc123", "--unfavorite"]).unwrap();
        match cli.command {
            Command::Update {
                id,
                favorite,
                unfavorite,
                ..
            } => {
                assert_eq!(id, "abc123");
                assert!(!favorite);
                assert!(unfavorite);
            }
            _ => panic!("expected Update command"),
        }

        assert!(
            Cli::try_parse_from(["cifra", "update", "abc123", "--favorite", "--unfavorite"])
                .is_err()
        );
    }

    #[test]
    fn parses_totp_subcommand_and_update_flags() {
        let cli = Cli::try_parse_from(["cifra", "totp", "abc123"]).unwrap();
        match cli.command {
            Command::Totp { id } => assert_eq!(id, "abc123"),
            _ => panic!("expected Totp command"),
        }

        let cli =
            Cli::try_parse_from(["cifra", "update", "abc123", "--totp", "JBSWY3DPEHPK3PXP"])
                .unwrap();
        match cli.command {
            Command::Update {
                id,
                totp,
                clear_totp,
                ..
            } => {
                assert_eq!(id, "abc123");
                assert_eq!(totp.as_deref(), Some("JBSWY3DPEHPK3PXP"));
                assert!(!clear_totp);
            }
            _ => panic!("expected Update command"),
        }

        let cli = Cli::try_parse_from(["cifra", "update", "abc123", "--clear-totp"]).unwrap();
        match cli.command {
            Command::Update {
                id,
                totp,
                clear_totp,
                ..
            } => {
                assert_eq!(id, "abc123");
                assert!(totp.is_none());
                assert!(clear_totp);
            }
            _ => panic!("expected Update command"),
        }

        assert!(Cli::try_parse_from([
            "cifra",
            "update",
            "abc123",
            "--totp",
            "JBSWY3DPEHPK3PXP",
            "--clear-totp",
        ])
        .is_err());
    }

    #[test]
    fn parses_add_and_list_kind_and_card_flags() {
        let cli = Cli::try_parse_from([
            "cifra",
            "add",
            "--kind",
            "note",
            "--title",
            "WiFi",
            "--note",
            "pass123",
        ])
        .unwrap();
        match cli.command {
            Command::Add {
                title, kind, note, ..
            } => {
                assert_eq!(title, "WiFi");
                assert_eq!(kind, ItemKindArg::Note);
                assert_eq!(note, "pass123");
            }
            _ => panic!("expected Add command"),
        }

        let cli = Cli::try_parse_from([
            "cifra",
            "add",
            "--kind",
            "card",
            "--title",
            "Visa",
            "--cardholder",
            "Deniz",
            "--card-number",
            "4111111111111111",
            "--card-exp",
            "09/28",
            "--card-cvv",
            "123",
        ])
        .unwrap();
        match cli.command {
            Command::Add {
                title,
                kind,
                cardholder,
                card_number,
                card_exp,
                card_cvv,
                ..
            } => {
                assert_eq!(title, "Visa");
                assert_eq!(kind, ItemKindArg::Card);
                assert_eq!(cardholder, "Deniz");
                assert_eq!(card_number.as_deref(), Some("4111111111111111"));
                assert_eq!(card_exp.as_deref(), Some("09/28"));
                assert_eq!(card_cvv.as_deref(), Some("123"));
            }
            _ => panic!("expected Add command"),
        }

        let cli = Cli::try_parse_from(["cifra", "list", "--kind", "card"]).unwrap();
        match cli.command {
            Command::List { kind, .. } => assert_eq!(kind, Some(ItemKindArg::Card)),
            _ => panic!("expected List command"),
        }

        assert_eq!(
            parse_card_exp("9/28").unwrap(),
            ("09".to_string(), "28".to_string())
        );
        assert_eq!(
            parse_card_exp("12/2028").unwrap(),
            ("12".to_string(), "2028".to_string())
        );
        assert!(parse_card_exp("13/28").is_err());
        assert!(parse_card_exp("invalid").is_err());
    }
}
