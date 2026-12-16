(function () {
  "use strict";

  var hasTauri = typeof window.__TAURI__ !== "undefined";
  var dispatch = hasTauri ? window.__TAURI__.core.invoke : mockInvoke;
  async function invoke(command, args) {
    const epoch = generation;
    const result = await dispatch(command, args);
    if (epoch !== generation) throw new Error("Session ended");
    return result;
  }

  function $(id) { return document.getElementById(id); }
  function on(id, event, handler) { $(id).addEventListener(event, handler); }

  var state = {
    items: [],
    selectedId: null,
    revealed: false,
    revealedPassword: null,
    editing: false,
    creating: false,
    generated: null,
    audit: null,
    breaches: null,
    breachChecking: false,
    mode: "unlock",
    vaultExists: false,
    deleteArmed: false,
    helloStatus: { supported: false, enabled: false },
    cardRevealed: false,
    revealedCard: null,
    totpTimer: null,
    totpCode: null
  };

  // ---------- Theme & Localization ----------

  var I18N = {
    en: {
      theme_system: "System",
      theme_light: "Light",
      theme_dark: "Dark",
      lock_welcome: "Welcome back",
      lock_intro: "Unlock your local vault to continue.",
      lock_new_title: "New vault",
      lock_new_intro: "Choose a file location and a strong master password.",
      vault_file: "Vault file",
      browse: "Browse\u2026",
      master_password: "Master password",
      new_master_password: "New master password",
      repeat_master_password: "Repeat master password",
      unlock_vault: "Unlock vault",
      create_vault: "Create vault",
      create_new_vault: "Create a new vault",
      restore_from_backup: "Restore from backup",
      lock_foot: "Stored on this device \u00b7 AES-256-GCM",
      tab_vault: "My vault",
      tab_security: "Security",
      auto_lock: "Auto-lock",
      backup_btn: "Backup",
      password_btn: "Password",
      lock_vault: "Lock vault",
      logins: "Logins",
      import_csv: "Import CSV",
      export_csv: "Export CSV",
      new_entry: "+ New",
      search_placeholder: "Search vault",
      master_pw_placeholder: "Enter your master password",
      new_pw_placeholder: "At least 12 characters",
      audit_title: "Security check",
      audit_subtitle: "Weak, reused and breached passwords across your vault.",
      check_breaches: "Check breaches online",
      checking_breaches: "Checking\u2026",
      breach_unchecked: "Not checked yet",
      breach_last_check: "Last check: ",
      stat_distinct: "Distinct / Total",
      stat_weak: "Weak",
      stat_reused: "Reused groups",
      stat_breached: "Breached",
      risk_queue: "Prioritized risk queue",
      risk_queue_hint: "Ordered by severity: Breached \u2192 Reused \u2192 Weak.",
      risk_empty: "No security risks detected.",
      change_action: "Change",
      weak_passwords: "Weak passwords",
      reused_passwords: "Reused passwords",
      breached_passwords: "Breached passwords",
      breach_privacy_hint: "Only the first five characters of each SHA-1 hash leave this machine.",
      recent_changes: "Recent password changes",
      recent_empty: "No recent password changes.",
      cp_title: "Change master password",
      cp_hint: "Re-encrypts your vault with a fresh salt. Minimum 12 characters.",
      cp_current: "Current master password",
      cp_new: "New master password",
      cp_confirm: "Repeat new master password",
      cp_submit: "Update password",
      backup_title: "Restore from backup",
      backup_hint: "Verify the .bak file with your master password and replace the current vault.",
      backup_file_label: "Backup file",
      backup_modified_label: "Modified",
      backup_size_label: "Size",
      backup_missing: "No .bak backup file found for this vault.",
      backup_confirm_text: "I understand this will overwrite the current vault with the backup.",
      backup_submit: "Restore backup",
      export_title: "Export passwords to CSV",
      export_warning: "Warning: The exported CSV file contains all your passwords in unencrypted plaintext. Anyone with access to this file can read them. Delete the file after use.",
      export_confirm: "Choose file & export",
      cancel: "Cancel",
      filter_favorites: "Favorites",
      favorite_action: "Add to favorites",
      unfavorite_action: "Remove from favorites",
      favorite_label: "Favorite",
      empty_favorites: "No favorite entries.",
      unlock_hello: "Unlock with Windows Hello",
      hello_btn: "Windows Hello",
      hello_enabled_btn: "Hello: On",
      hello_modal_title: "Enable Windows Hello",
      hello_modal_hint: "Enter your master password to bind Windows Hello unlock to this device.",
      hello_enable_submit: "Enable",
      hello_enabled_toast: "Windows Hello enabled",
      hello_disabled_toast: "Windows Hello disabled",
      filter_all: "All",
      filter_notes: "Notes",
      filter_cards: "Cards",
      filter_review: "Review",
      filter_pending: "Pending",
      empty_notes: "No secure notes.",
      empty_cards: "No payment cards.",
      new_entry_title: "New entry",
      new_entry_sub: "Add an item to your encrypted vault.",
      entry_kind: "Type",
      kind_login: "Login",
      kind_note: "Note",
      kind_card: "Card",
      totp_label: "2FA code",
      totp_secret_label: "2FA Secret (Base32)",
      copy_btn: "Copy",
      cardholder_label: "Cardholder",
      card_number_label: "Card number",
      card_exp_month_label: "Exp. month",
      card_exp_year_label: "Exp. year",
      card_expiry_label: "Expires",
      card_cvv_label: "CVV"
    },
    tr: {
      theme_system: "Sistem",
      theme_light: "A\u00e7\u0131k",
      theme_dark: "Koyu",
      lock_welcome: "Tekrar ho\u015f geldiniz",
      lock_intro: "Devam etmek i\u00e7in yerel kasan\u0131z\u0131 a\u00e7\u0131n.",
      lock_new_title: "Yeni kasa",
      lock_new_intro: "Bir dosya konumu ve g\u00fc\u00e7l\u00fc bir ana parola se\u00e7in.",
      vault_file: "Kasa dosyas\u0131",
      browse: "G\u00f6zat\u2026",
      master_password: "Ana parola",
      new_master_password: "Yeni ana parola",
      repeat_master_password: "Ana parolay\u0131 tekrarlay\u0131n",
      unlock_vault: "Kasay\u0131 a\u00e7",
      create_vault: "Kasa olu\u015ftur",
      create_new_vault: "Yeni kasa olu\u015ftur",
      restore_from_backup: "Yedekten geri y\u00fckle",
      lock_foot: "Bu cihazda saklan\u0131r \u00b7 AES-256-GCM",
      tab_vault: "Kasam",
      tab_security: "G\u00fcvenlik",
      auto_lock: "Oto-kilit",
      backup_btn: "Yedek",
      password_btn: "Parola",
      lock_vault: "Kasay\u0131 kilitle",
      logins: "Giri\u015fler",
      import_csv: "CSV \u0130\u00e7e Aktar",
      export_csv: "CSV D\u0131\u015fa Aktar",
      new_entry: "+ Yeni",
      search_placeholder: "Kasada ara",
      master_pw_placeholder: "Ana parolan\u0131z\u0131 girin",
      new_pw_placeholder: "En az 12 karakter",
      audit_title: "G\u00fcvenlik kontrol\u00fc",
      audit_subtitle: "Kasan\u0131zdaki zay\u0131f, tekrarlanan ve s\u0131zd\u0131r\u0131lm\u0131\u015f parolalar.",
      check_breaches: "\u00c7evrimi\u00e7i ihlal kontrol\u00fc",
      checking_breaches: "Kontrol ediliyor\u2026",
      breach_unchecked: "Hen\u00fcz kontrol edilmedi",
      breach_last_check: "Son kontrol: ",
      stat_distinct: "Benzersiz / Toplam",
      stat_weak: "Zay\u0131f",
      stat_reused: "Tekrarlanan grup",
      stat_breached: "\u0130hlal",
      risk_queue: "\u00d6ncelikli risk kuyru\u011fu",
      risk_queue_hint: "\u00d6nem s\u0131ras\u0131: \u0130hlal \u2192 Tekrarlanan \u2192 Zay\u0131f.",
      risk_empty: "G\u00fcvenlik riski bulunamad\u0131.",
      change_action: "De\u011fi\u015ftir",
      weak_passwords: "Zay\u0131f parolalar",
      reused_passwords: "Tekrarlanan parolalar",
      breached_passwords: "\u0130hlal edilen parolalar",
      breach_privacy_hint: "Yaln\u0131zca her SHA-1 \u00f6zetinin ilk be\u015f karakteri bu cihazdan \u00e7\u0131kar.",
      recent_changes: "Son parola de\u011fi\u015fiklikleri",
      recent_empty: "Yak\u0131n zamanda parola de\u011fi\u015fikli\u011fi yok.",
      cp_title: "Ana parolay\u0131 de\u011fi\u015ftir",
      cp_hint: "Kasan\u0131z\u0131 yeni bir tuzla yeniden \u015fifrelenir. En az 12 karakter.",
      cp_current: "Mevcut ana parola",
      cp_new: "Yeni ana parola",
      cp_confirm: "Yeni ana parolay\u0131 tekrarlay\u0131n",
      cp_submit: "Parolay\u0131 g\u00fcncelle",
      backup_title: "Yedekten geri y\u00fckle",
      backup_hint: ".bak dosyas\u0131n\u0131 ana parolan\u0131zla do\u011frulay\u0131p mevcut kasan\u0131n \u00fczerine yaz\u0131n.",
      backup_file_label: "Yedek dosyas\u0131",
      backup_modified_label: "De\u011fi\u015ftirilme",
      backup_size_label: "Boyut",
      backup_missing: "Bu kasa i\u00e7in .bak yedek dosyas\u0131 bulunamad\u0131.",
      backup_confirm_text: "Bunun mevcut kasan\u0131n \u00fczerine yede\u011fi yazaca\u011f\u0131n\u0131 anl\u0131yorum.",
      backup_submit: "Yede\u011fi geri y\u00fckle",
      export_title: "Parolalar\u0131 CSV olarak d\u0131\u015fa aktar",
      export_warning: "Uyar\u0131: D\u0131\u015fa aktar\u0131lan CSV dosyas\u0131 t\u00fcm parolalar\u0131n\u0131z\u0131 \u015fifresiz d\u00fcz metin olarak i\u00e7erir. Dosyaya eri\u015fen herkes bunlar\u0131 okuyabilir. Kulland\u0131ktan sonra dosyay\u0131 silin.",
      export_confirm: "Dosya se\u00e7 ve d\u0131\u015fa aktar",
      cancel: "\u0130ptal",
      filter_favorites: "Favoriler",
      favorite_action: "Favorilere ekle",
      unfavorite_action: "Favorilerden \u00e7\u0131kar",
      favorite_label: "Favori",
      empty_favorites: "Favori kay\u0131t yok.",
      unlock_hello: "Windows Hello ile a\u00e7",
      hello_btn: "Windows Hello",
      hello_enabled_btn: "Hello: A\u00e7\u0131k",
      hello_modal_title: "Windows Hello'yu etkinle\u015ftir",
      hello_modal_hint: "Bu cihazda Windows Hello ile kilit a\u00e7may\u0131 ba\u011flamak i\u00e7in ana parolan\u0131z\u0131 girin.",
      hello_enable_submit: "Etkinle\u015ftir",
      hello_enabled_toast: "Windows Hello etkinle\u015ftirildi",
      hello_disabled_toast: "Windows Hello devre d\u0131\u015f\u0131 b\u0131rak\u0131ld\u0131",
      filter_all: "T\u00fcm\u00fc",
      filter_notes: "Notlar",
      filter_cards: "Kartlar",
      filter_review: "\u0130ncele",
      filter_pending: "Bekleyen",
      empty_notes: "G\u00fcvenli not yok.",
      empty_cards: "\u00d6deme kart\u0131 yok.",
      new_entry_title: "Yeni kay\u0131t",
      new_entry_sub: "\u015eifreli kasan\u0131za yeni bir \u00f6\u011fe ekleyin.",
      entry_kind: "T\u00fcr",
      kind_login: "Giri\u015f",
      kind_note: "Not",
      kind_card: "Kart",
      totp_label: "2FA kodu",
      totp_secret_label: "2FA Gizli Anahtar\u0131 (Base32)",
      copy_btn: "Kopyala",
      cardholder_label: "Kart sahibi",
      card_number_label: "Kart numaras\u0131",
      card_exp_month_label: "Son kul. ay",
      card_exp_year_label: "Son kul. y\u0131l",
      card_expiry_label: "Son kullanma",
      card_cvv_label: "CVV"
    }
  };

  var currentLang = "en";
  try {
    var savedLang = localStorage.getItem("cifra.lang");
    if (savedLang === "en" || savedLang === "tr") currentLang = savedLang;
  } catch {}

  function t(key) {
    return (I18N[currentLang] && I18N[currentLang][key]) || I18N.en[key] || key;
  }

  function applyLang(lang) {
    currentLang = lang === "tr" ? "tr" : "en";
    try { localStorage.setItem("cifra.lang", currentLang); } catch {}
    document.documentElement.lang = currentLang;
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });
    $("search").placeholder = t("search_placeholder");
    var label = currentLang.toUpperCase();
    $("lang-btn").textContent = label;
    $("lock-lang-btn").textContent = label;
    if (!$("lock").hidden) {
      if (state.mode === "create") {
        $("lock-title").textContent = t("lock_new_title");
        document.querySelector(".intro").textContent = t("lock_new_intro");
        $("unlock-btn").textContent = t("create_vault");
        $("password-label").textContent = t("new_master_password");
        $("master-password").placeholder = t("new_pw_placeholder");
      } else {
        $("lock-title").textContent = t("lock_welcome");
        document.querySelector(".intro").textContent = t("lock_intro");
        $("unlock-btn").textContent = t("unlock_vault");
        $("password-label").textContent = t("master_password");
        $("master-password").placeholder = t("master_pw_placeholder");
      }
    }
    if (state.audit) renderAudit();
    if (!$("app").hidden) {
      renderList();
      updateHelloUi();
      var favItem = currentItem();
      if (favItem) {
        $("btn-favorite").title = t(favItem.favorite ? "unfavorite_action" : "favorite_action");
        $("btn-favorite").setAttribute("aria-label", t(favItem.favorite ? "unfavorite_action" : "favorite_action"));
      }
    }
  }

  var currentTheme = "system";
  try {
    var savedTheme = localStorage.getItem("cifra.theme");
    if (["system", "light", "dark"].includes(savedTheme)) currentTheme = savedTheme;
  } catch {}

  function applyTheme(theme) {
    currentTheme = ["system", "light", "dark"].includes(theme) ? theme : "system";
    try { localStorage.setItem("cifra.theme", currentTheme); } catch {}
    document.documentElement.setAttribute("data-theme", currentTheme);
    $("theme-select").value = currentTheme;
    $("lock-theme-select").value = currentTheme;
  }

  function messageOf(error) {
    if (!error) return "unknown error";
    if (typeof error === "string") return error;
    return error.message || String(error);
  }

  // ---------- Demo mode (opened outside Tauri, e.g. in a browser for UI work) ----------

  var mockMasterPassword = "demo";
  var mockHelloEnabled = true;
  var mockItems = [
    { id: "11111111-1111-4111-8111-111111111111", short_id: "11111111", kind: "login", title: "GitHub", username: "deniz", url: "https://github.com", note: "Personal account", password: "hunter2", totp_secret: "JBSWY3DPEHPK3PXP" },
    { id: "22222222-2222-4222-8222-222222222222", short_id: "22222222", kind: "login", title: "Google", username: "deniz@gmail.com", url: "https://accounts.google.com", note: "", password: "Shared-strong-password-2026" },
    { id: "33333333-3333-4333-8333-333333333333", short_id: "33333333", kind: "login", title: "Trendyol", username: "deniz@example.com", url: "https://www.trendyol.com", note: "Shopping", password: "123456" },
    { id: "44444444-4444-4444-8444-444444444444", short_id: "44444444", kind: "login", title: "Discord", username: "deniz", url: "https://discord.com", note: "", password: "Shared-strong-password-2026" },
    { id: "55555555-5555-4555-8555-555555555555", short_id: "55555555", kind: "login", title: "Amazon", username: "deniz@example.com", url: "https://www.amazon.com.tr", note: "Prime account", password: "aB3!qZ9#kLm2@xY7" }
  ];

  function mockMaskCard(number) {
    var digits = String(number || "").replace(/\D/g, "");
    if (digits.length >= 4) return "\u2022\u2022\u2022\u2022 \u2022\u2022\u2022\u2022 \u2022\u2022\u2022\u2022 " + digits.slice(-4);
    return "\u2022\u2022\u2022\u2022";
  }

  function mockView(item) {
    var change_page = null;
    try {
      var site = new URL(item.url);
      if (site.protocol === "https:") change_page = {kind:"standard",url:site.origin + "/.well-known/change-password"};
    } catch {}
    if (item.url === "https://github.com") change_page = {kind:"security",url:"https://github.com/settings/security"};
    if (item.url === "https://accounts.google.com") change_page = {kind:"password",url:"https://myaccount.google.com/signinoptions/password"};
    return {
      change_page: change_page,
      pending: !!item.pending,
      favorite: !!item.favorite,
      has_totp: Boolean(item.totp_secret && item.totp_secret.trim()),
      kind: item.kind || "login",
      card: item.card ? {
        cardholder: item.card.cardholder || "",
        masked_number: mockMaskCard(item.card.number),
        exp_month: item.card.exp_month || "",
        exp_year: item.card.exp_year || "",
        has_cvv: Boolean(item.card.cvv && item.card.cvv.trim())
      } : null,
      history_dates: (item.history || []).map(v => v.date),
      id: item.id,
      short_id: item.short_id,
      title: item.title,
      username: item.username || "",
      url: item.url || "",
      note: item.note || ""
    };
  }

  async function mockInvoke(cmd, args) {
    args = args || {};
    await new Promise(function (resolve) { setTimeout(resolve, 50); });

    if (cmd === "desktop_activity") return true;
    if (cmd === "hello_status") {
      return { supported: true, enabled: mockHelloEnabled };
    }
    if (cmd === "enable_hello") {
      if (args.password !== mockMasterPassword) throw new Error("wrong master password or corrupted vault");
      mockHelloEnabled = true;
      return { supported: true, enabled: true };
    }
    if (cmd === "disable_hello") {
      mockHelloEnabled = false;
      return { supported: true, enabled: false };
    }
    if (cmd === "unlock_with_hello") {
      if (!mockHelloEnabled) throw new Error("Windows Hello is not enabled for this vault");
      return { path: args.vaultPath || "C:\\Vaults\\Personal.vault", exists: true, unlocked: true };
    }
    if (cmd === "vault_info") {
      return { path: "C:\\Vaults\\Personal.vault", exists: true, unlocked: false };
    }
    if (cmd === "unlock") {
      if (args.password !== mockMasterPassword) throw new Error("wrong master password or corrupted vault");
      return { path: "C:\\Vaults\\Personal.vault", exists: true, unlocked: true };
    }
    if (cmd === "change_password") {
      if (args.currentPassword !== mockMasterPassword) throw new Error("wrong master password or corrupted vault");
      if (!args.newPassword || args.newPassword.length < 12) throw new Error("master password must be at least 12 characters");
      mockMasterPassword = args.newPassword;
      return null;
    }
    if (cmd === "create_vault") return { path: args.path || "", exists: true, unlocked: true };
    if (cmd === "plugin:dialog|save") return "C:\\Users\\you\\Documents\\Cifra\\demo.vault";
    if (cmd === "plugin:dialog|open") return "C:\\Vaults\\Personal.vault";
    if (cmd === "backup_info") {
      var basePath = args.path || "C:\\Vaults\\Personal.vault";
      return {
        exists: true,
        path: basePath + ".bak",
        version: 1,
        size_bytes: 4096,
        modified_unix: Math.floor(Date.now() / 1000) - 3600
      };
    }
    if (cmd === "restore_backup") {
      if (args.password !== mockMasterPassword) throw new Error("wrong master password or corrupted vault");
      return {
        path: args.path || "C:\\Vaults\\Personal.vault",
        exists: true,
        unlocked: !$("app").hidden
      };
    }
    if (cmd === "import_csv") return { added: 2, skipped: 1, total: mockItems.length + 2 };
    if (cmd === "export_csv") return mockItems.length;
    if (cmd === "lock") return null;
    if (cmd === "list_items") return mockItems.map(mockView);
    if (cmd === "reveal") {
      var found = mockItems.find(function (item) { return item.id === args.id; });
      if (!found) throw new Error("no item matching '" + args.id + "'");
      return found.password || "";
    }
    if (cmd === "reveal_card") {
      var cardItem = mockItems.find(function (item) { return item.id === args.id; });
      if (!cardItem || !cardItem.card) throw new Error("entry is not a payment card");
      return {
        cardholder: cardItem.card.cardholder || "",
        number: cardItem.card.number || "",
        exp_month: cardItem.card.exp_month || "",
        exp_year: cardItem.card.exp_year || "",
        cvv: cardItem.card.cvv || ""
      };
    }
    if (cmd === "get_totp") {
      var totpItem = mockItems.find(function (item) { return item.id === args.id; });
      if (!totpItem || !totpItem.totp_secret) throw new Error("no TOTP secret configured");
      var nowSec = Math.floor(Date.now() / 1000);
      var step = Math.floor(nowSec / 30);
      var remaining = 30 - (nowSec % 30);
      var hash = step * 2654435761;
      for (var ti = 0; ti < totpItem.totp_secret.length; ti++) {
        hash = ((hash * 31) + totpItem.totp_secret.charCodeAt(ti)) >>> 0;
      }
      var code = String(hash % 1000000).padStart(6, "0");
      return { code: code, remaining: remaining };
    }
    if (cmd === "open_change_page") {
      toast("Demo only. No website opened.");
      return;
    }
    if (cmd === "password_change") {
      var entry = mockItems.find(i => i.id === args.id);
      if (args.action === "prepare") entry.pending = await mockInvoke("generate_password", args);
      if (args.action === "copy") await mockInvoke("copy_text", {text:entry.pending});
      if (args.action === "discard") entry.pending = null;
      if (args.action === "confirm") {
        var next = entry.pending;
        entry.pending = null;
        return mockInvoke("update_item", {id:args.id,password:next});
      }
      return mockView(entry);
    }
    if (cmd === "add_item") {
      var trimmedTitle = String(args.title || "").trim();
      if (!trimmedTitle) throw new Error("title cannot be empty");
      var kind = args.kind || "login";
      if (kind === "login" && !args.password) throw new Error("password cannot be empty");
      if (kind === "card" && (!args.card || !String(args.card.number || "").trim())) throw new Error("card number cannot be empty");
      var newId = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : (Date.now().toString(16) + "-0000-4000-8000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0")).slice(0, 36);
      var totpSecret = args.totpSecret || args.totp_secret || null;
      var created = {
        id: newId,
        short_id: newId.slice(0, 8),
        kind: kind,
        title: trimmedTitle,
        username: kind === "login" ? String(args.username || "").trim() : "",
        url: kind === "login" ? String(args.url || "").trim() : "",
        note: String(args.note || ""),
        password: kind === "login" ? String(args.password || "") : "",
        totp_secret: kind === "login" && totpSecret ? String(totpSecret).trim() : null,
        card: kind === "card" ? {
          cardholder: String(args.card.cardholder || "").trim(),
          number: String(args.card.number || "").trim(),
          exp_month: String(args.card.exp_month || "").trim(),
          exp_year: String(args.card.exp_year || "").trim(),
          cvv: String(args.card.cvv || "").trim()
        } : null,
        favorite: false
      };
      mockItems.push(created);
      return mockView(created);
    }
    if (cmd === "update_item" || cmd === "restore_password") {
      var target = mockItems.find(function (item) { return item.id === args.id; });
      if (!target) throw new Error("no item matching '" + args.id + "'");
      if (args.kind) target.kind = args.kind;
      if (args.title !== undefined && args.title !== null) target.title = args.title;
      if (args.username !== undefined && args.username !== null) target.username = args.username;
      if (args.url !== undefined && args.url !== null) target.url = args.url;
      if (args.note !== undefined && args.note !== null) target.note = args.note;
      var nextTotp = args.totpSecret !== undefined ? args.totpSecret : args.totp_secret;
      if (nextTotp !== undefined && nextTotp !== null) {
        target.totp_secret = String(nextTotp).trim() || null;
      }
      if (args.card) {
        target.card = {
          cardholder: String(args.card.cardholder || "").trim(),
          number: String(args.card.number || "").trim(),
          exp_month: String(args.card.exp_month || "").trim(),
          exp_year: String(args.card.exp_year || "").trim(),
          cvv: String(args.card.cvv || "").trim()
        };
      }
      target.history = target.history || [];
      if (cmd === "restore_password") {
        if (!target.history[args.index]) throw new Error("Unknown password version");
        args.password = target.history.splice(args.index, 1)[0].password;
      }
      if (args.password && args.password !== target.password) {
        target.history.unshift({ date: Math.floor(Date.now() / 1000), password: target.password });
        target.history.length = Math.min(5, target.history.length);
        target.password = args.password;
      }
      return mockView(target);
    }
    if (cmd === "delete_item") {
      mockItems = mockItems.filter(function (item) { return item.id !== args.id; });
      return null;
    }
    if (cmd === "toggle_favorite") {
      var favTarget = mockItems.find(function (item) { return item.id === args.id; });
      if (!favTarget) throw new Error("no item matching '" + args.id + "'");
      favTarget.favorite = !favTarget.favorite;
      return mockView(favTarget);
    }
    if (cmd === "copy_password") {
      var pwItem = mockItems.find(function (item) { return item.id === args.id; });
      if (pwItem && navigator.clipboard) { try { await navigator.clipboard.writeText(pwItem.password); } catch (error) {} }
      return null;
    }
    if (cmd === "copy_text") {
      if (navigator.clipboard) { try { await navigator.clipboard.writeText(args.text); } catch (error) {} }
      return null;
    }
    if (cmd === "generate_password") {
      var lower = "abcdefghijkmnopqrstuvwxyz", upper = "ABCDEFGHJKLMNPQRSTUVWXYZ", digits = "23456789", sym = "!@#$%^&*()-_=+[]{};:,.?";
      var set = lower + upper + digits + (args.symbols ? sym : "");
      var out = "";
      for (var i = 0; i < args.length; i++) out += set.charAt(Math.floor(Math.random() * set.length));
      return out;
    }
    if (cmd === "audit_report") {
      var weak = [];
      var groups = {};
      var distinctSet = new Set();
      var recent = [];
      mockItems.forEach(function (item) {
        if (item.kind && item.kind !== "login") return;
        distinctSet.add(item.password);
        if (item.password.length < 12) weak.push({ id: item.short_id, title: item.title, reason: "short" });
        if (!groups[item.password]) groups[item.password] = [];
        groups[item.password].push({ id: item.short_id, title: item.title });
        if (item.history && item.history.length) {
          var maxDate = item.history.reduce(function (m, h) { return h.date > m ? h.date : m; }, 0);
          recent.push({ id: item.short_id, title: item.title, changed_at: maxDate });
        }
      });
      recent.sort(function (a, b) { return b.changed_at - a.changed_at; });
      var reused = Object.keys(groups).filter(function (key) { return groups[key].length > 1; }).map(function (key) { return { items: groups[key] }; });
      return {
        total: mockItems.length,
        total_items: mockItems.length,
        distinct_passwords: distinctSet.size,
        weak: weak,
        reused: reused,
        recent_changes: recent
      };
    }
    if (cmd === "check_breaches") {
      await new Promise(function (resolve) { setTimeout(resolve, 700); });
      return [
        { id: "33333333", title: "Trendyol", count: 210463629 },
        { id: "11111111", title: "GitHub", count: 65763 }
      ];
    }
    throw new Error("mock: unknown command " + cmd);
  }

  // ---------- Shared UI helpers ----------

  function toast(message) {
    var el = $("toast");
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  function currentItem() {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === state.selectedId) return state.items[i];
    }
    return null;
  }

  function replaceItem(updated) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === updated.id) { state.items[i] = updated; return; }
    }
  }

  function formatCount(value) {
    if (value >= 1000000) return (value / 1000000).toFixed(1).replace(".0", "") + "M";
    if (value >= 1000) return (value / 1000).toFixed(1).replace(".0", "") + "k";
    return String(value);
  }

  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined) return "\u2014";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1).replace(".0", "") + " KB";
    return (bytes / 1048576).toFixed(1).replace(".0", "") + " MB";
  }

  // ---------- Lock screen ----------

  async function refreshLockBackupButton() {
    try {
      var path = $("vault-path").value.trim() || null;
      var info = await invoke("backup_info", { path: path });
      $("lock-restore-btn").hidden = !(info && info.exists);
    } catch {
      $("lock-restore-btn").hidden = true;
    }
  }

  function showLockError(message) {
    var el = $("lock-error");
    el.textContent = message;
    el.hidden = false;
  }

  function updateHelloUi() {
    var hs = state.helloStatus || { supported: false, enabled: false };
    $("hello-unlock-btn").hidden = !(hs.enabled && state.mode === "unlock");
    var toggle = $("hello-toggle-btn");
    toggle.hidden = !hs.supported;
    toggle.textContent = hs.enabled ? t("hello_enabled_btn") : t("hello_btn");
    toggle.classList.toggle("active", !!hs.enabled);
    toggle.setAttribute("aria-pressed", hs.enabled ? "true" : "false");
  }

  async function refreshHelloStatus() {
    try {
      var path = $("app").hidden ? ($("vault-path").value.trim() || null) : null;
      state.helloStatus = await invoke("hello_status", { path: path });
    } catch {
      state.helloStatus = { supported: false, enabled: false };
    }
    updateHelloUi();
  }

  function resetLockScreen() {
    $("lock-title").textContent = t("lock_welcome");
    document.querySelector(".intro").textContent = t("lock_intro");
    state.mode = "unlock";
    $("create-vault-btn").hidden = false;
    $("confirm-field").hidden = true;
    $("unlock-btn").textContent = t("unlock_vault");
    $("password-label").textContent = t("master_password");
    $("master-password").placeholder = t("master_pw_placeholder");
    $("master-password").value = "";
    $("confirm-password").value = "";
    $("lock-error").hidden = true;
    updateHelloUi();
  }

  on("create-vault-btn", "click", function () {
    $("lock-title").textContent = t("lock_new_title");
    document.querySelector(".intro").textContent = t("lock_new_intro");
    state.mode = "create";
    $("create-vault-btn").hidden = true;
    $("confirm-field").hidden = false;
    $("unlock-btn").textContent = t("create_vault");
    $("password-label").textContent = t("new_master_password");
    $("master-password").placeholder = t("new_pw_placeholder");
    updateHelloUi();
    $("master-password").focus();
  });

  on("vault-path", "change", function () {
    refreshLockBackupButton();
    refreshHelloStatus();
  });
  on("theme-select", "change", function () { applyTheme(this.value); });
  on("lock-theme-select", "change", function () { applyTheme(this.value); });
  on("lang-btn", "click", function () { applyLang(currentLang === "en" ? "tr" : "en"); });
  on("lock-lang-btn", "click", function () { applyLang(currentLang === "en" ? "tr" : "en"); });

  on("browse-vault-btn", "click", async function () {
    var current = $("vault-path").value.trim();
    var creating = state.mode === "create" || !state.vaultExists;
    var options = {
      title: creating ? "Save new vault file" : "Open vault file",
      defaultPath: current || undefined,
      filters: [{ name: "Cifra vault", extensions: ["vault"] }]
    };
    try {
      var chosen;
      if (creating) {
        chosen = await dispatch("plugin:dialog|save", { options: options });
      } else {
        options.multiple = false;
        options.directory = false;
        chosen = await dispatch("plugin:dialog|open", { options: options });
      }
      if (typeof chosen !== "string" || !chosen) return;
      if (creating && !/\.vault$/i.test(chosen)) chosen += ".vault";
      $("vault-path").value = chosen;
      showVaultName(chosen);
      refreshLockBackupButton();
    } catch (error) {
      toast("Could not open file dialog: " + messageOf(error));
    }
  });

  on("hello-unlock-btn", "click", async function () {
    $("lock-error").hidden = true;
    var path = $("vault-path").value.trim();
    var button = $("hello-unlock-btn");
    button.disabled = true;
    try {
      var info = await invoke("unlock_with_hello", {
        vaultPath: path || null,
        idleMinutes: Number(idleChoice.value)
      });
      if (info && info.path) { showVaultName(info.path); }
      if (info) state.vaultExists = !!info.exists;
      await enterApp();
    } catch (error) {
      showLockError(messageOf(error));
    } finally {
      button.disabled = false;
    }
  });

  on("hello-toggle-btn", "click", async function () {
    if (state.helloStatus && state.helloStatus.enabled) {
      var btn = $("hello-toggle-btn");
      btn.disabled = true;
      try {
        state.helloStatus = await invoke("disable_hello");
        updateHelloUi();
        toast(t("hello_disabled_toast"));
      } catch (error) {
        toast(messageOf(error));
      } finally {
        btn.disabled = false;
      }
      return;
    }
    $("hello-form").reset();
    $("hello-error").hidden = true;
    $("hello-modal").hidden = false;
    $("hello-password").focus();
  });

  on("hello-cancel", "click", function () {
    $("hello-modal").hidden = true;
    $("hello-form").reset();
    $("hello-error").hidden = true;
  });

  on("hello-form", "submit", async function (event) {
    event.preventDefault();
    $("hello-error").hidden = true;
    var password = $("hello-password").value;
    if (!password) {
      $("hello-error").textContent = "Enter your master password.";
      $("hello-error").hidden = false;
      $("hello-password").focus();
      return;
    }
    var btn = $("hello-submit");
    btn.disabled = true;
    try {
      state.helloStatus = await invoke("enable_hello", { password: password });
      $("hello-modal").hidden = true;
      $("hello-form").reset();
      updateHelloUi();
      toast(t("hello_enabled_toast"));
    } catch (error) {
      $("hello-error").textContent = messageOf(error);
      $("hello-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  on("lock-form", "submit", async function (event) {
    event.preventDefault();
    $("lock-error").hidden = true;

    var path = $("vault-path").value.trim();
    var password = $("master-password").value;
    if (!password) { showLockError("Enter your master password."); return; }

    var button = $("unlock-btn");
    button.disabled = true;
    try {
      var info;
      if (state.mode === "create") {
        if (password !== $("confirm-password").value) throw new Error("Passwords do not match.");
        if (password.length < 12) throw new Error("Master password must be at least 12 characters.");
        info = await invoke("create_vault", { password: password, path: path || null });
        toast("Vault created and unlocked");
      } else {
        info = await invoke("unlock", { password: password, path: path || null });
      }
      if (info && info.path) { showVaultName(info.path); }
      if (info) state.vaultExists = !!info.exists;
      await enterApp();
    } catch (error) {
      showLockError(messageOf(error));
    } finally {
      button.disabled = false;
    }
  });

  // ---------- App shell ----------

  let lastInput = 0, lastSync = 0, generation = 0;
  const idleChoice = $("idle-minutes");
  try {
    const saved = localStorage.getItem("cifra.idleMinutes");
    if (["1","5","15"].includes(saved)) idleChoice.value = saved;
  } catch {}
  function checkExpiry() {
    if ($("app").hidden) return true;
    if (Date.now() - lastInput < Number(idleChoice.value)*60000) return false;
    $("lock-btn").click();
    return true;
  }
  function syncActivity() {
    const token = generation;
    lastSync = Date.now();
    invoke("desktop_activity",{minutes:Number(idleChoice.value)}).catch(()=>false).then(ok=>{
      if (!ok && generation === token && !$("app").hidden) $("lock-btn").click();
    });
  }
  function activity(event) {
    if (!event.isTrusted || checkExpiry()) return;
    lastInput = Date.now();
    if (lastInput - lastSync >= 1000) syncActivity();
  }
  for (const name of ["keydown","pointerdown","pointermove","wheel"]) {
    document.addEventListener(name,activity,{capture:true,passive:true});
  }
  idleChoice.onchange = () => {
    try { localStorage.setItem("cifra.idleMinutes",idleChoice.value); } catch {}
    if (!$("app").hidden) syncActivity();
  };
  setInterval(checkExpiry,1000);
  window.addEventListener("focus",checkExpiry);
  document.addEventListener("visibilitychange",checkExpiry);

  async function enterApp() {
    generation++;
    lastInput = Date.now();
    syncActivity();
    $("lock").hidden = true;
    $("app").hidden = false;
    switchTab("vault");
    $("master-password").value = "";
    $("confirm-password").value = "";
    state.selectedId = null;
    $("search").value = "";
    setFilter("all");
    await Promise.all([refreshAll(), refreshHelloStatus()]);
    if (state.items.length) selectItem(state.items[0].id);
    else renderDetail();
  }

  async function refreshAll() {
    var results = await Promise.all([invoke("list_items"), invoke("audit_report")]);
    state.items = results[0];
    state.audit = results[1];
    renderList();
    renderAudit();
  }

  async function refreshAudit() {
    state.audit = await invoke("audit_report");
    renderList();
    renderAudit();
  }

  on("import-csv", "click", async function () {
    var button = $("import-csv");
    button.disabled = true;
    try {
      var chosen = await dispatch("plugin:dialog|open", { options: {
        title: "Import passwords CSV",
        multiple: false,
        directory: false,
        filters: [{ name: "CSV export", extensions: ["csv"] }]
      }});
      if (typeof chosen !== "string" || !chosen) return;
      var result = await invoke("import_csv", { csvPath: chosen });
      await refreshAll();
      if (!state.selectedId && state.items.length) selectItem(state.items[0].id);
      if (result && result.added) {
        toast("Imported " + result.added + " entries" + (result.skipped ? ", skipped " + result.skipped + " duplicate(s)" : "") + ". Delete the CSV when done.");
      } else {
        toast("No new entries imported" + (result && result.skipped ? " (" + result.skipped + " duplicate(s))" : ""));
      }
    } catch (error) {
      toast("Import failed: " + messageOf(error));
    } finally {
      button.disabled = false;
    }
  });

  on("export-csv", "click", function () {
    $("export-modal").hidden = false;
    $("export-confirm").focus();
  });

  on("export-cancel", "click", function () {
    $("export-modal").hidden = true;
  });

  on("export-confirm", "click", async function () {
    $("export-modal").hidden = true;
    var button = $("export-csv");
    button.disabled = true;
    try {
      var chosen = await dispatch("plugin:dialog|save", { options: {
        title: "Export passwords CSV",
        defaultPath: "cifra-export.csv",
        filters: [{ name: "CSV export", extensions: ["csv"] }]
      }});
      if (typeof chosen !== "string" || !chosen) return;
      if (!/\.csv$/i.test(chosen)) chosen += ".csv";
      var count = await invoke("export_csv", { csvPath: chosen });
      toast("Exported " + count + " entries. Delete the plaintext CSV when done.");
    } catch (error) {
      toast("Export failed: " + messageOf(error));
    } finally {
      button.disabled = false;
    }
  });

  async function openBackupModal() {
    $("backup-form").reset();
    $("backup-error").hidden = true;
    $("backup-meta").hidden = true;
    $("backup-missing").hidden = true;
    $("backup-submit").disabled = true;
    $("backup-modal").hidden = false;
    try {
      var path = $("app").hidden ? ($("vault-path").value.trim() || null) : null;
      var info = await invoke("backup_info", { path: path });
      if (info && info.exists) {
        $("backup-path").textContent = info.path || "";
        $("backup-modified").textContent = info.modified_unix ? new Date(info.modified_unix * 1000).toLocaleString() : "\u2014";
        $("backup-size").textContent = formatBytes(info.size_bytes) + (info.version ? " (v" + info.version + ")" : "");
        $("backup-meta").hidden = false;
        $("backup-submit").disabled = false;
      } else {
        $("backup-missing").hidden = false;
      }
    } catch (error) {
      $("backup-error").textContent = messageOf(error);
      $("backup-error").hidden = false;
    }
    $("backup-password").focus();
  }

  on("lock-restore-btn", "click", openBackupModal);
  on("backup-restore-btn", "click", openBackupModal);
  on("backup-cancel", "click", function () {
    $("backup-modal").hidden = true;
    $("backup-form").reset();
    $("backup-error").hidden = true;
  });

  on("backup-form", "submit", async function (event) {
    event.preventDefault();
    $("backup-error").hidden = true;
    var password = $("backup-password").value;
    if (!password) {
      $("backup-error").textContent = "Enter your master password.";
      $("backup-error").hidden = false;
      $("backup-password").focus();
      return;
    }
    if (!$("backup-confirm").checked) {
      $("backup-error").textContent = "Confirm that you want to overwrite the current vault.";
      $("backup-error").hidden = false;
      $("backup-confirm").focus();
      return;
    }
    var btn = $("backup-submit");
    btn.disabled = true;
    try {
      var path = $("app").hidden ? ($("vault-path").value.trim() || null) : null;
      await invoke("restore_backup", { password: password, path: path });
      $("backup-modal").hidden = true;
      $("backup-form").reset();
      if (!$("app").hidden) {
        await refreshAll();
        if (state.items.length) selectItem(state.items[0].id);
        else renderDetail();
      } else {
        await refreshLockBackupButton();
        $("master-password").focus();
      }
      toast("Vault restored from backup");
    } catch (error) {
      $("backup-error").textContent = messageOf(error);
      $("backup-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  function showVaultName(path) {
    $("vault-name").textContent = path.replaceAll(String.fromCharCode(92), "/").split("/").pop();
    $("vault-name").title = path;
  }

  function switchTab(name) {
    $("toast").hidden = true;
    document.querySelectorAll(".tab").forEach(function (tab) {
      var selected = tab.getAttribute("data-tab") === name;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
    $("tab-vault").hidden = name !== "vault";
    $("tab-audit").hidden = name !== "audit";
  }

  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () { switchTab(tab.getAttribute("data-tab")); });
  });

  on("lock-btn", "click", async function () {
    if ($("app").hidden) return;
    generation++;
    const locking = invoke("lock");
    $("unlock-btn").disabled = true;
    $("edit-form").reset();
    $("new-form").reset();
    $("cp-form").reset();
    $("new-error").hidden = true;
    $("cp-error").hidden = true;
    $("new-entry-panel").hidden = true;
    $("master-pw-modal").hidden = true;
    $("hello-modal").hidden = true;
    $("backup-modal").hidden = true;
    $("export-modal").hidden = true;
    $("hello-form").reset();
    $("hello-error").hidden = true;
    $("search").value = "";
    for (const id of ["detail-title","detail-url","detail-username","detail-note","audit-risk-queue","audit-weak-list","audit-reused-list","audit-recent-list","change-target","history-version"]) {
      $(id).replaceChildren();
    }
    $("detail-url").removeAttribute("title");
    $("detail-body").hidden = true;
    state.items = [];
    state.selectedId = null;
    state.audit = null;
    state.breaches = null;
    state.revealed = false;
    state.revealedPassword = null;
    state.cardRevealed = false;
    state.revealedCard = null;
    stopTotpTimer();
    state.totpCode = null;
    state.editing = false;
    state.creating = false;
    state.generated = null;
    state.deleteArmed = false;
    $("generated-value").textContent = "";
    $("detail-password").textContent = "";
    $("item-list").replaceChildren();
    $("toast").hidden = true;
    $("app").hidden = true;
    $("lock").hidden = false;
    $("stat-distinct").textContent = "0 / 0";
    $("stat-breached").textContent = "\u2013";
    $("audit-breach-list").innerHTML = "";
    resetLockScreen();
    refreshLockBackupButton();
    refreshHelloStatus();
    try {
      await locking;
      $("unlock-btn").disabled = false;
    } catch {
      showLockError("Lock could not be confirmed. Close Cifra and reopen it.");
    }
    $("master-password").focus();
  });

  // ---------- Entry list ----------

  on("search", "input", renderList);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("backup-modal").hidden) {
      $("backup-modal").hidden = true;
      $("backup-form").reset();
      $("backup-error").hidden = true;
      return;
    }
    if (e.key === "Escape" && !$("export-modal").hidden) {
      $("export-modal").hidden = true;
      return;
    }
    if ($("app").hidden) return;
    if (e.ctrlKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      switchTab("vault");
      setFilter("all");
      renderList();
      $("search").select();
      $("search").focus();
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      $("lock-btn").click();
      return;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
      var active = document.activeElement;
      var tag = active ? active.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || (active && active.isContentEditable)) return;
      e.preventDefault();
      $("new-entry-btn").click();
      return;
    }
    if (e.key === "Escape" && document.activeElement === $("search")) {
      $("search").value = "";
      renderList();
    }
    if (e.key === "Escape" && !$("master-pw-modal").hidden) {
      $("master-pw-modal").hidden = true;
      $("cp-form").reset();
      $("cp-error").hidden = true;
      return;
    }
    if (e.key === "Escape" && !$("hello-modal").hidden) {
      $("hello-modal").hidden = true;
      $("hello-form").reset();
      $("hello-error").hidden = true;
      return;
    }
    if (e.key === "Escape" && (state.revealed || state.cardRevealed)) {
      state.revealed = false;
      state.revealedPassword = null;
      state.cardRevealed = false;
      state.revealedCard = null;
      renderDetail();
    }
  });
  on("search", "keydown", function (event) {
    if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault();
      const first = document.querySelector(".item");
      if (first) event.key === "Enter" ? first.click() : first.focus();
    }
  });
  function localSiteHost(rawUrl) {
    var trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "";
    try {
      var parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : "https://" + trimmed);
      return (parsed.hostname || "").replace(/^www\./i, "");
    } catch {
      return "";
    }
  }

  function siteMonogram(item) {
    var host = localSiteHost(item.url);
    if (host) {
      var parts = host.split(".").filter(Boolean);
      var label = parts.length >= 2 && parts[0].length <= 2 ? parts[1] : parts[0];
      var chars = Array.from(label.toUpperCase()).filter(function (c) { return /[A-Z0-9]/.test(c); });
      if (chars.length >= 2) return chars[0] + chars[1];
      if (chars.length === 1) return chars[0];
    }
    var title = (item.title || "?").trim();
    var words = title.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return (Array.from(words[0].toUpperCase())[0] || "") + (Array.from(words[1].toUpperCase())[0] || "");
    }
    var tchars = Array.from(title.toUpperCase());
    return tchars.slice(0, 2).join("") || "?";
  }

  function mark(element, item) {
    var host = localSiteHost(item.url);
    var seed = host || (item.title || item.url || "?").trim();
    element.textContent = siteMonogram(item);
    element.title = host || item.title || "";
    element.dataset.tone = String(Array.from(seed).reduce((v,c) => v + c.codePointAt(0), 0) % 6);
  }

  let filter = "all";
  function setFilter(value) {
    filter = value;
    document.querySelectorAll("[data-filter]").forEach(button =>
      button.setAttribute("aria-pressed", String(button.dataset.filter === filter)));
  }
  document.querySelectorAll("[data-filter]").forEach(button => {
    button.addEventListener("click", () => {
      setFilter(button.dataset.filter);
      renderList();
      if (!document.querySelector(".item.selected")) {
        const first = document.querySelector(".item");
        if (first) first.click();
        else { state.selectedId = null; renderDetail(); }
      }
    });
  });
  on("sort-logins", "click", function () {
    this.setAttribute("aria-pressed", String(this.getAttribute("aria-pressed") !== "true"));
    renderList();
  });

  function renderList() {
    var list = $("item-list");
    var query = $("search").value.trim().toLowerCase();
    const review = new Set((state.audit?.weak || []).map(row => row.id));
    for (const group of state.audit?.reused || []) {
      for (const row of group.items) review.add(row.id);
    }
    $("favorites-count").textContent = state.items.filter(item => item.favorite).length;
    $("notes-count").textContent = state.items.filter(item => item.kind === "note").length;
    $("cards-count").textContent = state.items.filter(item => item.kind === "card").length;
    $("review-count").textContent = review.size;
    $("pending-count").textContent = state.items.filter(item => item.pending).length;
    var filtered = state.items.filter(function (item) {
      if (filter === "favorites" && !item.favorite) return false;
      if (filter === "notes" && item.kind !== "note") return false;
      if (filter === "cards" && item.kind !== "card") return false;
      if (filter === "pending" && !item.pending) return false;
      if (filter === "review" && !review.has(item.short_id)) return false;
      if (!query) return true;
      var cardHolder = item.card ? item.card.cardholder : "";
      return (item.title + " " + item.username + " " + item.url + " " + cardHolder).toLowerCase().indexOf(query) !== -1;
    });

    if ($("sort-logins").getAttribute("aria-pressed") === "true") {
      filtered.sort((a,b) => a.title.localeCompare(b.title, undefined, {sensitivity:"base",numeric:true}));
    }
    $("item-count").textContent = filtered.length === state.items.length
      ? state.items.length + " entries"
      : filtered.length + " of " + state.items.length + " entries";

    list.innerHTML = "";
    if (!filtered.length) {
      var empty = document.createElement("li");
      empty.className = "item-empty";
      empty.textContent = !state.items.length ? "This vault is empty." : query ? "No matching logins." :
        filter === "favorites" ? t("empty_favorites") :
        filter === "notes" ? t("empty_notes") :
        filter === "cards" ? t("empty_cards") :
        filter === "pending" ? "No pending password changes." : "No weak or reused passwords.";
      list.appendChild(empty);
      return;
    }

    filtered.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "item" + (item.id === state.selectedId ? " selected" : "");
      li.setAttribute("role", "option");
      li.tabIndex = 0;
      li.setAttribute("aria-selected", item.id === state.selectedId ? "true" : "false");

      var title = document.createElement("span");
      title.className = "item-title";
      title.textContent = item.title;
      if (item.pending) {
        var flag = document.createElement("span");
        flag.textContent = "Pending";
        flag.className = "pending-flag";
        title.prepend(flag);
      }
      if (item.favorite) {
        var star = document.createElement("span");
        star.className = "fav-indicator";
        star.textContent = "\u2605";
        star.title = t("favorite_label");
        star.setAttribute("aria-label", t("favorite_label"));
        title.appendChild(star);
      }

      if (item.kind === "note" || item.kind === "card") {
        var kbadge = document.createElement("span");
        kbadge.className = "kind-badge";
        kbadge.textContent = t(item.kind === "note" ? "kind_note" : "kind_card");
        title.appendChild(kbadge);
      }

      var sub = document.createElement("span");
      sub.className = "item-sub";
      sub.textContent = item.kind === "card"
        ? ((item.card && item.card.masked_number) || t("kind_card"))
        : item.kind === "note"
          ? ((item.note || "").slice(0, 48) || t("kind_note"))
          : (item.username || item.url || "\u2014");

      const initial = document.createElement("span");
      initial.className = "initial";
      initial.setAttribute("aria-hidden","true");
      mark(initial,item);
      li.appendChild(initial);
      li.appendChild(title);
      li.appendChild(sub);
      li.addEventListener("click", function () { selectItem(item.id); });
      li.addEventListener("keydown", function (event) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          (event.key === "ArrowDown" ? li.nextElementSibling : li.previousElementSibling)?.focus();
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectItem(item.id);
          document.querySelector(".item.selected")?.focus();
        }
      });
      list.appendChild(li);
    });
  }

  function selectItem(id) {
    state.selectedId = id;
    state.revealed = false;
    state.revealedPassword = null;
    state.cardRevealed = false;
    state.revealedCard = null;
    stopTotpTimer();
    state.totpCode = null;
    state.editing = false;
    state.creating = false;
    state.generated = null;
    state.deleteArmed = false;
    $("generated-row").hidden = true;
    $("generated-value").textContent = "";
    renderList();
    renderDetail();
  }

  // ---------- Detail pane ----------

  function stopTotpTimer() {
    if (state.totpTimer) {
      clearInterval(state.totpTimer);
      state.totpTimer = null;
    }
  }

  function formatTotpCode(code) {
    var s = String(code || "");
    return s.length === 6 ? (s.slice(0, 3) + " " + s.slice(3)) : s;
  }

  async function refreshTotp(item) {
    if (!item || !item.has_totp || $("app").hidden || state.creating) return;
    try {
      var res = await invoke("get_totp", { id: item.id });
      if (state.selectedId !== item.id || $("app").hidden) return;
      state.totpCode = res.code;
      $("detail-totp-code").textContent = formatTotpCode(res.code);
      $("detail-totp-remaining").textContent = res.remaining + "s";
    } catch {
      $("detail-totp-code").textContent = "------";
      $("detail-totp-remaining").textContent = "";
    }
  }

  function resetRestore() {
    $("btn-restore").textContent = "Restore";
    $("btn-restore").dataset.armed = "";
  }

  on("history-version", "change", resetRestore);
  on("history", "toggle", resetRestore);
  on("btn-restore", "click", async function () {
    var item = currentItem();
    var button = $("btn-restore");
    if (!item || !item.history_dates.length) return;
    if (!button.dataset.armed) {
      button.dataset.armed = "yes";
      button.textContent = "Confirm restore";
      return;
    }
    button.disabled = true;
    try {
      var updated = await invoke("restore_password", {
        id: item.id, index: $("history-version").selectedIndex
      });
      replaceItem(updated);
      if (state.selectedId === item.id) {
        $("generated-value").textContent = "";
        selectItem(item.id);
      }
      toast("Password restored in this vault only");
      await refreshAudit();
    } catch (error) {
      toast(messageOf(error));
    } finally {
      button.disabled = false;
      resetRestore();
    }
  });

  function renderDetail() {
    resetRestore();
    $("history").open = false;
    $("history-version").replaceChildren();
    $("new-entry-panel").hidden = !state.creating;
    if (state.creating) {
      stopTotpTimer();
      $("detail-empty").hidden = true;
      $("detail-body").hidden = true;
      return;
    }
    var item = currentItem();
    $("detail-empty").hidden = !!item;
    $("detail-body").hidden = !item;
    if (!item) {
      stopTotpTimer();
      $("edit-form").hidden = true;
      $("btn-edit").hidden = false;
      return;
    }

    var kind = item.kind || "login";
    var isLogin = kind === "login";
    var isNote = kind === "note";
    var isCard = kind === "card";

    $("edit-form").hidden = !state.editing;
    $("btn-edit").hidden = state.editing || item.pending;
    $("btn-delete").hidden = !!item.pending;
    var page = isLogin ? item.change_page : null;
    $("open-change").hidden = !page;
    $("open-change").textContent = page && ({
      password:"Open password settings", security:"Open account security",
      account:"Open account settings", standard:"Try standard link"
    })[page.kind];
    $("change-target").textContent = page ? page.url + (page.kind === "standard" ?
      " · Not supported by every site" : "") : "Add a valid website URL to enable navigation.";
    $("prepare-change").textContent = page ? "Prepare & open in Brave" : "Prepare change";
    $("pending-actions").hidden = !item.pending;
    $("prepare-controls").hidden = !!item.pending;
    $("discard-change").textContent = "Discard";
    $("confirm-change").textContent = "Site accepted";
    $("btn-delete").textContent = state.deleteArmed ? "Confirm delete" : "Delete";

    var dates = item.history_dates || [];
    $("history").hidden = !isLogin || !dates.length || state.editing || item.pending;
    $("rotate-card").hidden = !isLogin;
    dates.forEach(function (date, index) {
      var label = (index + 1) + ". " + new Date(date * 1000).toLocaleString();
      $("history-version").add(new Option(label, String(index)));
    });
    mark($("detail-initial"),item);
    var favBtn = $("btn-favorite");
    favBtn.textContent = item.favorite ? "\u2605" : "\u2606";
    favBtn.setAttribute("aria-pressed", item.favorite ? "true" : "false");
    favBtn.classList.toggle("active", !!item.favorite);
    favBtn.title = t(item.favorite ? "unfavorite_action" : "favorite_action");
    favBtn.setAttribute("aria-label", t(item.favorite ? "unfavorite_action" : "favorite_action"));
    $("detail-title").textContent = item.title;
    $("detail-url").title = item.url || "";
    $("detail-url").textContent = item.url || "";
    $("detail-url").hidden = !isLogin || !item.url;

    $("detail-username-wrap").hidden = !isLogin;
    $("detail-password-wrap").hidden = !isLogin;
    $("detail-username").textContent = item.username || "\u2014";
    $("btn-copy-username").disabled = !item.username;

    var pw = $("detail-password");
    if (state.revealed && state.revealedPassword !== null) {
      pw.textContent = state.revealedPassword;
      pw.classList.remove("masked");
      $("btn-reveal").textContent = "Hide";
    } else {
      pw.textContent = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
      pw.classList.add("masked");
      $("btn-reveal").textContent = "Show";
    }

    stopTotpTimer();
    $("detail-totp-wrap").hidden = !(isLogin && item.has_totp);
    if (isLogin && item.has_totp) {
      refreshTotp(item);
      state.totpTimer = setInterval(function () { refreshTotp(item); }, 1000);
    }

    $("detail-card-wrap").hidden = !isCard;
    if (isCard && item.card) {
      var c = item.card;
      var rc = state.cardRevealed ? state.revealedCard : null;
      $("detail-cardholder").textContent = (rc ? rc.cardholder : c.cardholder) || "\u2014";
      var numEl = $("detail-card-number");
      if (rc) {
        numEl.textContent = rc.number;
        numEl.classList.remove("masked");
        $("btn-reveal-card").textContent = "Hide";
      } else {
        numEl.textContent = c.masked_number || "\u2022\u2022\u2022\u2022";
        numEl.classList.add("masked");
        $("btn-reveal-card").textContent = "Show";
      }
      var expMonth = (rc ? rc.exp_month : c.exp_month) || "";
      var expYear = (rc ? rc.exp_year : c.exp_year) || "";
      $("detail-card-expiry").textContent = (expMonth || expYear) ? (expMonth + "/" + expYear) : "\u2014";
      var cvvEl = $("detail-card-cvv");
      if (rc) {
        cvvEl.textContent = rc.cvv || "\u2014";
        cvvEl.classList.remove("masked");
      } else {
        cvvEl.textContent = c.has_cvv ? "\u2022\u2022\u2022" : "\u2014";
        cvvEl.classList.add("masked");
      }
      $("btn-copy-card-cvv").disabled = !c.has_cvv;
    }

    $("detail-note-wrap").hidden = !item.note && !isNote;
    $("detail-note").textContent = item.note || (isNote ? "\u2014" : "");
    $("btn-copy-note").hidden = !isNote || !item.note;
  }

  on("btn-reveal", "click", async function () {
    if (state.revealed) {
      state.revealed = false;
      state.revealedPassword = null;
      renderDetail();
      return;
    }
    var item = currentItem();
    if (!item) return;
    try {
      state.revealedPassword = await invoke("reveal", { id: item.id });
      state.revealed = true;
      renderDetail();
    } catch (error) {
      toast("Could not reveal: " + messageOf(error));
    }
  });

  on("btn-copy", "click", async function () {
    var item = currentItem();
    if (!item) return;
    try {
      await invoke("copy_password", { id: item.id, clearAfter: 20 });
      toast("Password copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-copy-username", "click", async function () {
    var item = currentItem();
    if (!item || !item.username) return;
    try {
      await invoke("copy_text", { text: item.username, clearAfter: 20 });
      toast("Username copied");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-copy-totp", "click", async function () {
    if (!state.totpCode) return;
    try {
      await invoke("copy_text", { text: state.totpCode, clearAfter: 20 });
      toast("2FA code copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-reveal-card", "click", async function () {
    if (state.cardRevealed) {
      state.cardRevealed = false;
      state.revealedCard = null;
      renderDetail();
      return;
    }
    var item = currentItem();
    if (!item) return;
    try {
      state.revealedCard = await invoke("reveal_card", { id: item.id });
      state.cardRevealed = true;
      renderDetail();
    } catch (error) {
      toast("Could not reveal card: " + messageOf(error));
    }
  });

  on("btn-copy-card-number", "click", async function () {
    var item = currentItem();
    if (!item) return;
    try {
      var card = state.revealedCard || await invoke("reveal_card", { id: item.id });
      await invoke("copy_text", { text: card.number, clearAfter: 20 });
      toast("Card number copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-copy-card-cvv", "click", async function () {
    var item = currentItem();
    if (!item) return;
    try {
      var card = state.revealedCard || await invoke("reveal_card", { id: item.id });
      await invoke("copy_text", { text: card.cvv, clearAfter: 20 });
      toast("CVV copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-copy-note", "click", async function () {
    var item = currentItem();
    if (!item || !item.note) return;
    try {
      await invoke("copy_text", { text: item.note, clearAfter: 20 });
      toast("Note copied");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  // ---------- New entry & Master password ----------

  function syncNewFormKind() {
    var kind = $("new-kind").value || "login";
    document.querySelectorAll(".new-login-field").forEach(function (el) { el.hidden = kind !== "login"; });
    document.querySelectorAll(".new-card-field").forEach(function (el) { el.hidden = kind !== "card"; });
  }

  on("new-kind", "change", syncNewFormKind);

  on("new-entry-btn", "click", function () {
    switchTab("vault");
    state.creating = true;
    state.editing = false;
    state.revealed = false;
    state.revealedPassword = null;
    $("new-form").reset();
    $("new-kind").value = "login";
    syncNewFormKind();
    $("new-error").hidden = true;
    renderDetail();
    $("new-title").focus();
  });

  on("new-cancel", "click", function () {
    state.creating = false;
    $("new-form").reset();
    syncNewFormKind();
    $("new-error").hidden = true;
    renderDetail();
  });

  on("new-form", "submit", async function (event) {
    event.preventDefault();
    $("new-error").hidden = true;
    var kind = $("new-kind").value || "login";
    var title = $("new-title").value.trim();
    var username = $("new-username").value.trim();
    var password = $("new-password").value;
    var url = $("new-url").value.trim();
    var totpSecret = $("new-totp").value.trim();
    var note = $("new-note").value;
    if (!title) {
      $("new-error").textContent = "Enter a title.";
      $("new-error").hidden = false;
      $("new-title").focus();
      return;
    }
    var payload = {
      kind: kind,
      title: title,
      username: username,
      password: kind === "login" ? password : null,
      url: url,
      note: note,
      totpSecret: kind === "login" && totpSecret ? totpSecret : null,
      card: null
    };
    if (kind === "login" && !password) {
      $("new-error").textContent = "Enter a password.";
      $("new-error").hidden = false;
      $("new-password").focus();
      return;
    }
    if (kind === "card") {
      var cardNumber = $("new-card-number").value.trim();
      if (!cardNumber) {
        $("new-error").textContent = "Enter a card number.";
        $("new-error").hidden = false;
        $("new-card-number").focus();
        return;
      }
      payload.card = {
        cardholder: $("new-cardholder").value.trim(),
        number: cardNumber,
        exp_month: $("new-card-exp-month").value.trim(),
        exp_year: $("new-card-exp-year").value.trim(),
        cvv: $("new-card-cvv").value.trim()
      };
    }
    var btn = $("new-submit");
    btn.disabled = true;
    try {
      var created = await invoke("add_item", payload);
      state.creating = false;
      $("new-form").reset();
      syncNewFormKind();
      state.items.push(created);
      selectItem(created.id);
      await refreshAudit();
      toast("Entry added");
    } catch (error) {
      $("new-error").textContent = messageOf(error);
      $("new-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  on("change-master-btn", "click", function () {
    $("cp-form").reset();
    $("cp-error").hidden = true;
    $("master-pw-modal").hidden = false;
    $("cp-current").focus();
  });

  on("cp-cancel", "click", function () {
    $("master-pw-modal").hidden = true;
    $("cp-form").reset();
    $("cp-error").hidden = true;
  });

  on("cp-form", "submit", async function (event) {
    event.preventDefault();
    $("cp-error").hidden = true;
    var currentPassword = $("cp-current").value;
    var newPassword = $("cp-new").value;
    var confirmPassword = $("cp-confirm").value;
    if (!currentPassword) {
      $("cp-error").textContent = "Enter your current master password.";
      $("cp-error").hidden = false;
      $("cp-current").focus();
      return;
    }
    if (newPassword.length < 12) {
      $("cp-error").textContent = "New master password must be at least 12 characters.";
      $("cp-error").hidden = false;
      $("cp-new").focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      $("cp-error").textContent = "New passwords do not match.";
      $("cp-error").hidden = false;
      $("cp-confirm").focus();
      return;
    }
    var btn = $("cp-submit");
    btn.disabled = true;
    try {
      await invoke("change_password", {
        currentPassword: currentPassword,
        newPassword: newPassword
      });
      $("master-pw-modal").hidden = true;
      $("cp-form").reset();
      toast("Master password updated");
    } catch (error) {
      $("cp-error").textContent = messageOf(error);
      $("cp-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Favorite ----------

  on("btn-favorite", "click", async function () {
    var item = currentItem();
    if (!item) return;
    var favBtn = $("btn-favorite");
    favBtn.disabled = true;
    try {
      var updated = await invoke("toggle_favorite", { id: item.id });
      replaceItem(updated);
      renderList();
      renderDetail();
    } catch (error) {
      toast(messageOf(error));
    } finally {
      favBtn.disabled = false;
    }
  });

  // ---------- Edit ----------

  on("btn-edit", "click", async function () {
    var item = currentItem();
    if (!item) return;
    var kind = item.kind || "login";
    document.querySelectorAll(".edit-login-field").forEach(function (el) { el.hidden = kind !== "login"; });
    document.querySelectorAll(".edit-card-field").forEach(function (el) { el.hidden = kind !== "card"; });
    state.editing = true;
    $("edit-title").value = item.title;
    $("edit-username").value = item.username || "";
    $("edit-url").value = item.url || "";
    $("edit-totp").value = "";
    $("edit-totp").placeholder = item.has_totp ? "Leave blank to keep existing" : "Optional Base32 secret";
    $("edit-note").value = item.note || "";
    if (kind === "card") {
      try {
        var rc = state.revealedCard || await invoke("reveal_card", { id: item.id });
        $("edit-cardholder").value = rc.cardholder || "";
        $("edit-card-number").value = rc.number || "";
        $("edit-card-exp-month").value = rc.exp_month || "";
        $("edit-card-exp-year").value = rc.exp_year || "";
        $("edit-card-cvv").value = rc.cvv || "";
      } catch {}
    }
    renderDetail();
    $("edit-title").focus();
  });

  on("edit-cancel", "click", function () {
    state.editing = false;
    renderDetail();
  });

  on("edit-form", "submit", async function (event) {
    event.preventDefault();
    var item = currentItem();
    if (!item) return;
    var kind = item.kind || "login";
    var payload = {
      id: item.id,
      title: $("edit-title").value.trim(),
      username: kind === "login" ? $("edit-username").value.trim() : null,
      url: kind === "login" ? $("edit-url").value.trim() : null,
      note: $("edit-note").value
    };
    if (kind === "login") {
      var totpVal = $("edit-totp").value.trim();
      if (totpVal) payload.totpSecret = totpVal;
    }
    if (kind === "card") {
      payload.card = {
        cardholder: $("edit-cardholder").value.trim(),
        number: $("edit-card-number").value.trim(),
        exp_month: $("edit-card-exp-month").value.trim(),
        exp_year: $("edit-card-exp-year").value.trim(),
        cvv: $("edit-card-cvv").value.trim()
      };
    }
    try {
      var updated = await invoke("update_item", payload);
      replaceItem(updated);
      state.editing = false;
      state.cardRevealed = false;
      state.revealedCard = null;
      renderList();
      renderDetail();
      await refreshAudit();
      toast("Changes saved");
    } catch (error) {
      toast("Could not save: " + messageOf(error));
    }
  });

  // ---------- Delete ----------

  on("btn-delete", "click", async function () {
    var item = currentItem();
    if (!item) return;

    if (!state.deleteArmed) {
      state.deleteArmed = true;
      renderDetail();
      setTimeout(function () {
        if (state.deleteArmed) { state.deleteArmed = false; renderDetail(); }
      }, 3500);
      return;
    }

    try {
      await invoke("delete_item", { id: item.id });
      state.deleteArmed = false;
      state.selectedId = null;
      await refreshAll();
      if (state.items.length) selectItem(state.items[0].id);
      else renderDetail();
      toast("Entry deleted");
    } catch (error) {
      toast("Could not delete: " + messageOf(error));
    }
  });

  // ---------- Password rotation ----------

  async function openChangePage(item) {
    if (!item || !item.change_page) return;
    try { await invoke("open_change_page", {id:item.id}); }
    catch (error) { toast(messageOf(error)); }
  }
  on("open-change","click",function () { openChangePage(currentItem()); });

  var changeBusy = false;
  async function changePassword(action) {
    var item = currentItem();
    if (!item || changeBusy) return;
    changeBusy = true;
    try {
      var updated = await invoke("password_change", {
        id:item.id, action:action, length:Number($("gen-length").value), symbols:$("gen-symbols").checked
      });
      replaceItem(updated);
      if (state.selectedId === item.id) {
        $("generated-value").textContent = "";
        selectItem(item.id);
      }
      toast({prepare:"New password saved as pending", copy:"Copied for 20 seconds",
        confirm:"Current password updated", discard:"Pending change discarded"}[action]);
      if (action === "prepare" && state.selectedId === item.id) await openChangePage(updated);
      if (action === "confirm") await refreshAudit();
    } catch (error) { toast(messageOf(error)); }
    finally { changeBusy = false; }
  }
  on("prepare-change","click",function () { changePassword("prepare"); });
  on("copy-pending","click",function () { changePassword("copy"); });
  on("confirm-change","click",function () {
    if (this.textContent === "Confirm update") return changePassword("confirm");
    $("discard-change").textContent = "Discard";
    this.textContent = "Confirm update";
  });
  on("discard-change","click",function () {
    if (this.textContent === "Confirm discard") return changePassword("discard");
    $("confirm-change").textContent = "Site accepted";
    this.textContent = "Confirm discard";
  });

  on("btn-generate", "click", async function () {
    var length = parseInt($("gen-length").value, 10);
    var symbols = $("gen-symbols").checked;
    try {
      var value = await invoke("generate_password", { length: length, symbols: symbols });
      state.generated = value;
      $("generated-value").textContent = value;
      $("generated-row").hidden = false;
      await invoke("copy_text", { text: value, clearAfter: 20 });
      toast("Generated and copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Could not generate: " + messageOf(error));
    }
  });

  on("btn-copy-generated", "click", async function () {
    if (!state.generated) return;
    try {
      await invoke("copy_text", { text: state.generated, clearAfter: 20 });
      toast("Password copied \u2014 clipboard clears in 20s");
    } catch (error) {
      toast("Clipboard error: " + messageOf(error));
    }
  });

  on("btn-save-generated", "click", async function () {
    var item = currentItem();
    if (!item || !state.generated) return;
    try {
      var updated = await invoke("update_item", { id: item.id, password: state.generated });
      replaceItem(updated);
      state.generated = null;
      state.revealed = false;
      state.revealedPassword = null;
      $("generated-row").hidden = true;
      renderDetail();
      renderList();
      await refreshAudit();
      toast("Entry password updated");
    } catch (error) {
      toast("Could not save: " + messageOf(error));
    }
  });

  // ---------- Audit ----------

  function emptyRow(message) {
    var li = document.createElement("li");
    li.className = "audit-empty";
    li.textContent = message;
    return li;
  }

  function auditRow(titleText, metaText, chipClass, shortId, chipText) {
    var li = document.createElement("li");
    li.className = "audit-item";
    li.tabIndex = 0;

    var title = document.createElement("span");
    title.className = "audit-item-title";
    title.textContent = titleText;

    var chip = document.createElement("span");
    chip.className = "chip " + chipClass;
    chip.textContent = chipText;

    var meta = document.createElement("span");
    meta.className = "audit-item-meta";
    meta.textContent = metaText || "";

    li.appendChild(title);
    li.appendChild(chip);
    li.appendChild(meta);
    li.addEventListener("click", function () { selectByShortId(shortId); });
    li.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectByShortId(shortId); }
    });
    return li;
  }

  function selectByShortId(shortId) {
    var match = null;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].short_id === shortId) { match = state.items[i]; break; }
    }
    if (!match) {
      toast("Entry is not in the current list");
      return;
    }
    switchTab("vault");
    $("search").value = "";
    setFilter("all");
    selectItem(match.id);
    document.querySelector(".item.selected")?.scrollIntoView({block:"nearest"});
  }

  function openChangeForShortId(shortId) {
    selectByShortId(shortId);
    var rotateCard = document.querySelector("#detail-body .rotate-card:not(#history)");
    if (rotateCard && typeof rotateCard.scrollIntoView === "function") {
      rotateCard.scrollIntoView({ block: "nearest" });
    }
    var targetBtn = !$("pending-actions").hidden ? $("copy-pending") : $("prepare-change");
    if (targetBtn && !targetBtn.hidden) targetBtn.focus();
  }

  function updateBreachStatus() {
    var el = $("breach-status");
    if (!el) return;
    if (state.breachChecking) {
      el.textContent = t("checking_breaches");
      return;
    }
    var lastCheck = null;
    try { lastCheck = localStorage.getItem("cifra.lastBreachCheck"); } catch {}
    if (lastCheck) {
      var ts = Number(lastCheck);
      el.textContent = t("breach_last_check") + (Number.isFinite(ts) ? new Date(ts).toLocaleString() : lastCheck);
    } else {
      el.textContent = t("breach_unchecked");
    }
  }

  function renderRiskQueue() {
    var list = $("audit-risk-queue");
    if (!list) return;
    list.innerHTML = "";
    var audit = state.audit;
    if (!audit) return;

    var rows = [];
    (state.breaches || []).forEach(function (finding) {
      rows.push({
        id: finding.id,
        title: finding.title,
        chipClass: "breach",
        chipText: "breached",
        meta: "seen " + formatCount(finding.count) + " times"
      });
    });
    (audit.reused || []).forEach(function (group) {
      var count = group.items.length;
      group.items.forEach(function (entry) {
        rows.push({
          id: entry.id,
          title: entry.title,
          chipClass: "reused",
          chipText: "reused",
          meta: count + " accounts"
        });
      });
    });
    (audit.weak || []).forEach(function (finding) {
      rows.push({
        id: finding.id,
        title: finding.title,
        chipClass: "weak",
        chipText: "weak",
        meta: finding.reason
      });
    });

    if (!rows.length) {
      list.appendChild(emptyRow(t("risk_empty")));
      return;
    }

    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.className = "audit-item audit-risk-item";

      var title = document.createElement("span");
      title.className = "audit-item-title";
      title.textContent = row.title;

      var chip = document.createElement("span");
      chip.className = "chip " + row.chipClass;
      chip.textContent = row.chipText;

      var meta = document.createElement("span");
      meta.className = "audit-item-meta";
      meta.textContent = row.meta;

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn primary small audit-change-btn";
      btn.textContent = t("change_action");
      btn.addEventListener("click", function () { openChangeForShortId(row.id); });

      li.appendChild(title);
      li.appendChild(chip);
      li.appendChild(meta);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function renderRecentChanges() {
    var list = $("audit-recent-list");
    if (!list) return;
    list.innerHTML = "";
    var recent = (state.audit && state.audit.recent_changes) || [];
    if (!recent.length) {
      list.appendChild(emptyRow(t("recent_empty")));
      return;
    }
    recent.forEach(function (entry) {
      var dateText = entry.changed_at ? new Date(entry.changed_at * 1000).toLocaleString() : "";
      list.appendChild(auditRow(entry.title, dateText, "reused", entry.id, "updated"));
    });
  }

  function renderAudit() {
    var audit = state.audit;
    if (!audit) return;

    var totalItems = audit.total_items !== undefined ? audit.total_items : audit.total;
    var distinctPasswords = audit.distinct_passwords !== undefined ? audit.distinct_passwords : totalItems;
    $("stat-distinct").textContent = distinctPasswords + " / " + totalItems;
    $("stat-weak").textContent = String(audit.weak.length);
    $("stat-reused").textContent = String(audit.reused.length);
    updateBreachStatus();

    var badge = $("audit-badge");
    var issues = audit.weak.length + audit.reused.length;
    badge.hidden = issues === 0;
    badge.textContent = String(issues);

    var weakList = $("audit-weak-list");
    weakList.innerHTML = "";
    if (!audit.weak.length) {
      weakList.appendChild(emptyRow("No weak passwords."));
    } else {
      audit.weak.forEach(function (finding) {
        weakList.appendChild(auditRow(finding.title, finding.reason, "weak", finding.id, "weak"));
      });
    }

    var reusedList = $("audit-reused-list");
    reusedList.innerHTML = "";
    if (!audit.reused.length) {
      reusedList.appendChild(emptyRow("No reused passwords."));
    } else {
      audit.reused.forEach(function (group) {
        var li = document.createElement("li");
        li.className = "audit-item";
        li.tabIndex = 0;

        var title = document.createElement("span");
        title.className = "audit-item-title";
        title.textContent = group.items.map(function (entry) { return entry.title; }).join(", ");

        var chip = document.createElement("span");
        chip.className = "chip reused";
        chip.textContent = group.items.length + " accounts";

        li.appendChild(title);
        li.appendChild(chip);
        li.addEventListener("click", function () { selectByShortId(group.items[0].id); });
        li.addEventListener("keydown", function (event) {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectByShortId(group.items[0].id);
          }
        });
        reusedList.appendChild(li);
      });
    }

    if (state.breaches) {
      $("stat-breached").textContent = String(state.breaches.length);
    }
    renderRiskQueue();
    renderBreaches();
    renderRecentChanges();
  }

  function renderBreaches() {
    var list = $("audit-breach-list");
    list.innerHTML = "";
    if (!state.breaches) {
      list.appendChild(emptyRow("Run the online check to see breached passwords."));
      return;
    }
    if (!state.breaches.length) {
      list.appendChild(emptyRow("No breached passwords found."));
      return;
    }
    state.breaches.forEach(function (finding) {
      list.appendChild(auditRow(finding.title, "seen " + formatCount(finding.count) + " times", "breach", finding.id, "breached"));
    });
  }

  on("btn-check-breaches", "click", async function () {
    var button = $("btn-check-breaches");
    button.disabled = true;
    state.breachChecking = true;
    button.textContent = t("checking_breaches");
    updateBreachStatus();
    try {
      state.breaches = await invoke("check_breaches");
      try { localStorage.setItem("cifra.lastBreachCheck", String(Date.now())); } catch {}
      $("stat-breached").textContent = String(state.breaches.length);
      renderRiskQueue();
      renderBreaches();
      toast("Breach check finished");
    } catch (error) {
      toast("Online check failed: " + messageOf(error));
    } finally {
      state.breachChecking = false;
      button.disabled = false;
      button.textContent = t("check_breaches");
      updateBreachStatus();
    }
  });

  // ---------- Boot ----------

  async function boot() {
    applyTheme(currentTheme);
    applyLang(currentLang);
    resetLockScreen();
    try {
      var info = await invoke("vault_info");
      $("vault-path").value = info.path || "";
      state.vaultExists = !!info.exists;
      showVaultName(info.path || "");
      $("create-vault-btn").hidden = false;
    } catch (error) {
      // leave the path empty; the user can still type one
    }
    await Promise.all([refreshLockBackupButton(), refreshHelloStatus()]);
    if (hasTauri && window.__TAURI__.event && window.__TAURI__.event.listen) {
      window.__TAURI__.event.listen("cifra://lock", function () {
        if (!$("app").hidden) $("lock-btn").click();
      });
    }
    $("master-password").focus();
  }

  boot();
})();
