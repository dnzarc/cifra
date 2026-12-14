(function () {
  "use strict";

  var hasTauri = typeof window.__TAURI__ !== "undefined";
  var invoke = hasTauri ? window.__TAURI__.core.invoke : mockInvoke;

  function $(id) { return document.getElementById(id); }
  function on(id, event, handler) { $(id).addEventListener(event, handler); }

  var state = {
    items: [],
    selectedId: null,
    revealed: false,
    revealedPassword: null,
    editing: false,
    generated: null,
    audit: null,
    breaches: null,
    mode: "unlock",
    deleteArmed: false
  };

  function messageOf(error) {
    if (!error) return "unknown error";
    if (typeof error === "string") return error;
    return error.message || String(error);
  }

  // ---------- Demo mode (opened outside Tauri, e.g. in a browser for UI work) ----------

  var mockItems = [
    { id: "11111111-1111-4111-8111-111111111111", short_id: "11111111", title: "GitHub", username: "deniz", url: "https://github.com", note: "Personal account", password: "hunter2" },
    { id: "22222222-2222-4222-8222-222222222222", short_id: "22222222", title: "Google", username: "deniz@gmail.com", url: "https://accounts.google.com", note: "", password: "Shared-strong-password-2026" },
    { id: "33333333-3333-4333-8333-333333333333", short_id: "33333333", title: "Trendyol", username: "deniz@example.com", url: "https://www.trendyol.com", note: "Shopping", password: "123456" },
    { id: "44444444-4444-4444-8444-444444444444", short_id: "44444444", title: "Discord", username: "deniz", url: "https://discord.com", note: "", password: "Shared-strong-password-2026" },
    { id: "55555555-5555-4555-8555-555555555555", short_id: "55555555", title: "Amazon", username: "deniz@example.com", url: "https://www.amazon.com.tr", note: "Prime account", password: "aB3!qZ9#kLm2@xY7" }
  ];

  function mockView(item) {
    return { id: item.id, short_id: item.short_id, title: item.title, username: item.username, url: item.url, note: item.note };
  }

  async function mockInvoke(cmd, args) {
    args = args || {};
    await new Promise(function (resolve) { setTimeout(resolve, 50); });

    if (cmd === "vault_info") {
      return { path: "C:\\Users\\you\\Documents\\vaults\\my.vault", exists: true, unlocked: false };
    }
    if (cmd === "unlock") {
      if (args.password !== "demo") throw new Error("wrong master password or corrupted vault");
      return { path: "C:\\Users\\you\\Documents\\vaults\\my.vault", exists: true, unlocked: true };
    }
    if (cmd === "create_vault") return { path: args.path || "", exists: true, unlocked: true };
    if (cmd === "lock") return null;
    if (cmd === "list_items") return mockItems.map(mockView);
    if (cmd === "reveal") {
      var found = mockItems.find(function (item) { return item.id === args.id; });
      if (!found) throw new Error("no item matching '" + args.id + "'");
      return found.password;
    }
    if (cmd === "update_item") {
      var target = mockItems.find(function (item) { return item.id === args.id; });
      if (!target) throw new Error("no item matching '" + args.id + "'");
      if (args.title !== undefined && args.title !== null) target.title = args.title;
      if (args.username !== undefined && args.username !== null) target.username = args.username;
      if (args.url !== undefined && args.url !== null) target.url = args.url;
      if (args.note !== undefined && args.note !== null) target.note = args.note;
      if (args.password !== undefined && args.password !== null && args.password !== "") target.password = args.password;
      return mockView(target);
    }
    if (cmd === "delete_item") {
      mockItems = mockItems.filter(function (item) { return item.id !== args.id; });
      return null;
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
      mockItems.forEach(function (item) {
        if (item.password.length < 12) weak.push({ id: item.short_id, title: item.title, reason: "short" });
        if (!groups[item.password]) groups[item.password] = [];
        groups[item.password].push({ id: item.short_id, title: item.title });
      });
      var reused = Object.keys(groups).filter(function (key) { return groups[key].length > 1; }).map(function (key) { return { items: groups[key] }; });
      return { total: mockItems.length, weak: weak, reused: reused };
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

  // ---------- Lock screen ----------

  function showLockError(message) {
    var el = $("lock-error");
    el.textContent = message;
    el.hidden = false;
  }

  function resetLockScreen() {
    state.mode = "unlock";
    $("create-vault-btn").hidden = false;
    $("confirm-field").hidden = true;
    $("unlock-btn").textContent = "Unlock vault";
    $("password-label").textContent = "Master password";
    $("master-password").placeholder = "Enter your master password";
    $("master-password").value = "";
    $("confirm-password").value = "";
    $("lock-error").hidden = true;
  }

  on("create-vault-btn", "click", function () {
    state.mode = "create";
    $("create-vault-btn").hidden = true;
    $("confirm-field").hidden = false;
    $("unlock-btn").textContent = "Create vault";
    $("password-label").textContent = "New master password";
    $("master-password").placeholder = "At least 12 characters";
    $("master-password").focus();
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
      if (info && info.path) { $("vault-name").textContent = info.path; }
      await enterApp();
    } catch (error) {
      showLockError(messageOf(error));
    } finally {
      button.disabled = false;
    }
  });

  // ---------- App shell ----------

  async function enterApp() {
    $("lock").hidden = true;
    $("app").hidden = false;
    $("master-password").value = "";
    $("confirm-password").value = "";
    state.selectedId = null;
    $("search").value = "";
    await refreshAll();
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
    renderAudit();
  }

  function switchTab(name) {
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.classList.toggle("active", tab.getAttribute("data-tab") === name);
    });
    $("tab-vault").hidden = name !== "vault";
    $("tab-audit").hidden = name !== "audit";
  }

  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () { switchTab(tab.getAttribute("data-tab")); });
  });

  on("lock-btn", "click", async function () {
    try { await invoke("lock"); } catch (error) {}
    state.items = [];
    state.selectedId = null;
    state.audit = null;
    state.breaches = null;
    state.revealed = false;
    state.revealedPassword = null;
    state.editing = false;
    state.generated = null;
    state.deleteArmed = false;
    $("app").hidden = true;
    $("lock").hidden = false;
    $("stat-breached").textContent = "\u2013";
    $("audit-breach-list").innerHTML = "";
    resetLockScreen();
    $("master-password").focus();
  });

  // ---------- Entry list ----------

  on("search", "input", renderList);

  function renderList() {
    var list = $("item-list");
    var query = $("search").value.trim().toLowerCase();
    var filtered = state.items.filter(function (item) {
      if (!query) return true;
      return (item.title + " " + item.username + " " + item.url).toLowerCase().indexOf(query) !== -1;
    });

    $("item-count").textContent = filtered.length === state.items.length
      ? state.items.length + " entries"
      : filtered.length + " of " + state.items.length + " entries";

    list.innerHTML = "";
    if (!filtered.length) {
      var empty = document.createElement("li");
      empty.className = "item-empty";
      empty.textContent = state.items.length ? "No entries match your search." : "This vault is empty.";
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

      var sub = document.createElement("span");
      sub.className = "item-sub";
      sub.textContent = item.username || item.url || "\u2014";

      li.appendChild(title);
      li.appendChild(sub);
      li.addEventListener("click", function () { selectItem(item.id); });
      li.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectItem(item.id); }
      });
      list.appendChild(li);
    });
  }

  function selectItem(id) {
    state.selectedId = id;
    state.revealed = false;
    state.revealedPassword = null;
    state.editing = false;
    state.generated = null;
    state.deleteArmed = false;
    $("generated-row").hidden = true;
    renderList();
    renderDetail();
  }

  // ---------- Detail pane ----------

  function renderDetail() {
    var item = currentItem();
    $("detail-empty").hidden = !!item;
    $("detail-body").hidden = !item;
    if (!item) {
      $("edit-form").hidden = true;
      $("btn-edit").hidden = false;
      return;
    }

    $("edit-form").hidden = !state.editing;
    $("btn-edit").hidden = state.editing;
    $("btn-delete").textContent = state.deleteArmed ? "Confirm delete" : "Delete";

    $("detail-title").textContent = item.title;
    $("detail-url").textContent = item.url || "";
    $("detail-url").hidden = !item.url;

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

    $("detail-note-wrap").hidden = !item.note;
    $("detail-note").textContent = item.note || "";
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

  // ---------- Edit ----------

  on("btn-edit", "click", function () {
    var item = currentItem();
    if (!item) return;
    state.editing = true;
    $("edit-title").value = item.title;
    $("edit-username").value = item.username;
    $("edit-url").value = item.url;
    $("edit-note").value = item.note;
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
    try {
      var updated = await invoke("update_item", {
        id: item.id,
        title: $("edit-title").value.trim(),
        username: $("edit-username").value.trim(),
        url: $("edit-url").value.trim(),
        note: $("edit-note").value
      });
      replaceItem(updated);
      state.editing = false;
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
    selectItem(match.id);
  }

  function renderAudit() {
    var audit = state.audit;
    if (!audit) return;

    $("stat-weak").textContent = String(audit.weak.length);
    $("stat-reused").textContent = String(audit.reused.length);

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
        reusedList.appendChild(li);
      });
    }

    if (state.breaches) {
      $("stat-breached").textContent = String(state.breaches.length);
    }
    renderBreaches();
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
    var original = button.textContent;
    button.disabled = true;
    button.textContent = "Checking\u2026";
    try {
      state.breaches = await invoke("check_breaches");
      $("stat-breached").textContent = String(state.breaches.length);
      renderBreaches();
      toast("Breach check finished");
    } catch (error) {
      toast("Online check failed: " + messageOf(error));
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  });

  // ---------- Boot ----------

  async function boot() {
    resetLockScreen();
    try {
      var info = await invoke("vault_info");
      $("vault-path").value = info.path || "";
      $("vault-name").textContent = info.path || "";
      if (info.exists) {
        $("create-vault-btn").hidden = true;
      }
    } catch (error) {
      // leave the path empty; the user can still type one
    }
    $("master-password").focus();
  }

  boot();
})();
