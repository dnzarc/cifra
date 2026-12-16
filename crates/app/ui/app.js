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
    mode: "unlock",
    vaultExists: false,
    deleteArmed: false
  };

  function messageOf(error) {
    if (!error) return "unknown error";
    if (typeof error === "string") return error;
    return error.message || String(error);
  }

  // ---------- Demo mode (opened outside Tauri, e.g. in a browser for UI work) ----------

  var mockMasterPassword = "demo";
  var mockItems = [
    { id: "11111111-1111-4111-8111-111111111111", short_id: "11111111", title: "GitHub", username: "deniz", url: "https://github.com", note: "Personal account", password: "hunter2" },
    { id: "22222222-2222-4222-8222-222222222222", short_id: "22222222", title: "Google", username: "deniz@gmail.com", url: "https://accounts.google.com", note: "", password: "Shared-strong-password-2026" },
    { id: "33333333-3333-4333-8333-333333333333", short_id: "33333333", title: "Trendyol", username: "deniz@example.com", url: "https://www.trendyol.com", note: "Shopping", password: "123456" },
    { id: "44444444-4444-4444-8444-444444444444", short_id: "44444444", title: "Discord", username: "deniz", url: "https://discord.com", note: "", password: "Shared-strong-password-2026" },
    { id: "55555555-5555-4555-8555-555555555555", short_id: "55555555", title: "Amazon", username: "deniz@example.com", url: "https://www.amazon.com.tr", note: "Prime account", password: "aB3!qZ9#kLm2@xY7" }
  ];

  function mockView(item) {
    var change_page = null;
    try {
      var site = new URL(item.url);
      if (site.protocol === "https:") change_page = {kind:"standard",url:site.origin + "/.well-known/change-password"};
    } catch {}
    if (item.url === "https://github.com") change_page = {kind:"security",url:"https://github.com/settings/security"};
    if (item.url === "https://accounts.google.com") change_page = {kind:"password",url:"https://myaccount.google.com/signinoptions/password"};
    return { change_page:change_page, pending: !!item.pending, history_dates: (item.history || []).map(v => v.date), id: item.id, short_id: item.short_id, title: item.title, username: item.username, url: item.url, note: item.note };
  }

  async function mockInvoke(cmd, args) {
    args = args || {};
    await new Promise(function (resolve) { setTimeout(resolve, 50); });

    if (cmd === "desktop_activity") return true;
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
    if (cmd === "import_csv") return { added: 2, skipped: 1, total: mockItems.length + 2 };
    if (cmd === "lock") return null;
    if (cmd === "list_items") return mockItems.map(mockView);
    if (cmd === "reveal") {
      var found = mockItems.find(function (item) { return item.id === args.id; });
      if (!found) throw new Error("no item matching '" + args.id + "'");
      return found.password;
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
      if (!args.password) throw new Error("password cannot be empty");
      var newId = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : (Date.now().toString(16) + "-0000-4000-8000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0")).slice(0, 36);
      var created = {
        id: newId,
        short_id: newId.slice(0, 8),
        title: trimmedTitle,
        username: String(args.username || "").trim(),
        url: String(args.url || "").trim(),
        note: String(args.note || ""),
        password: String(args.password)
      };
      mockItems.push(created);
      return mockView(created);
    }
    if (cmd === "update_item" || cmd === "restore_password") {
      var target = mockItems.find(function (item) { return item.id === args.id; });
      if (!target) throw new Error("no item matching '" + args.id + "'");
      if (args.title !== undefined && args.title !== null) target.title = args.title;
      if (args.username !== undefined && args.username !== null) target.username = args.username;
      if (args.url !== undefined && args.url !== null) target.url = args.url;
      if (args.note !== undefined && args.note !== null) target.note = args.note;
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
    $("lock-title").textContent = "Welcome back";
    document.querySelector(".intro").textContent = "Unlock your local vault to continue.";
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
    $("lock-title").textContent = "New vault";
    document.querySelector(".intro").textContent = "Choose a file location and a strong master password.";
    state.mode = "create";
    $("create-vault-btn").hidden = true;
    $("confirm-field").hidden = false;
    $("unlock-btn").textContent = "Create vault";
    $("password-label").textContent = "New master password";
    $("master-password").placeholder = "At least 12 characters";
    $("master-password").focus();
  });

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
    } catch (error) {
      toast("Could not open file dialog: " + messageOf(error));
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
    $("search").value = "";
    for (const id of ["detail-title","detail-url","detail-username","detail-note","audit-weak-list","audit-reused-list","change-target","history-version"]) {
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
    $("stat-breached").textContent = "\u2013";
    $("audit-breach-list").innerHTML = "";
    resetLockScreen();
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
    if ($("app").hidden) return;
    if (e.ctrlKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      switchTab("vault");
      setFilter("all");
      renderList();
      $("search").select();
      $("search").focus();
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
    if (e.key === "Escape" && state.revealed) {
      state.revealed = false;
      state.revealedPassword = null;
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
  function mark(element, item) {
    var name = (item.title || item.url || "?").trim();
    element.textContent = Array.from(name.toUpperCase())[0] || "?";
    element.dataset.tone = String(Array.from(name).reduce((v,c) => v + c.codePointAt(0), 0) % 6);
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
    $("review-count").textContent = review.size;
    $("pending-count").textContent = state.items.filter(item => item.pending).length;
    var filtered = state.items.filter(function (item) {
      if (filter === "pending" && !item.pending) return false;
      if (filter === "review" && !review.has(item.short_id)) return false;
      if (!query) return true;
      return (item.title + " " + item.username + " " + item.url).toLowerCase().indexOf(query) !== -1;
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

      var sub = document.createElement("span");
      sub.className = "item-sub";
      sub.textContent = item.username || item.url || "\u2014";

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
      $("detail-empty").hidden = true;
      $("detail-body").hidden = true;
      return;
    }
    var item = currentItem();
    $("detail-empty").hidden = !!item;
    $("detail-body").hidden = !item;
    if (!item) {
      $("edit-form").hidden = true;
      $("btn-edit").hidden = false;
      return;
    }

    $("edit-form").hidden = !state.editing;
    $("btn-edit").hidden = state.editing || item.pending;
    $("btn-delete").hidden = !!item.pending;
    var page = item.change_page;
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
    $("history").hidden = !dates.length || state.editing || item.pending;
    dates.forEach(function (date, index) {
      var label = (index + 1) + ". " + new Date(date * 1000).toLocaleString();
      $("history-version").add(new Option(label, String(index)));
    });
    mark($("detail-initial"),item);
    $("detail-title").textContent = item.title;
    $("detail-url").title = item.url || "";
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

  // ---------- New entry & Master password ----------

  on("new-entry-btn", "click", function () {
    switchTab("vault");
    state.creating = true;
    state.editing = false;
    state.revealed = false;
    state.revealedPassword = null;
    $("new-form").reset();
    $("new-error").hidden = true;
    renderDetail();
    $("new-title").focus();
  });

  on("new-cancel", "click", function () {
    state.creating = false;
    $("new-form").reset();
    $("new-error").hidden = true;
    renderDetail();
  });

  on("new-form", "submit", async function (event) {
    event.preventDefault();
    $("new-error").hidden = true;
    var title = $("new-title").value.trim();
    var username = $("new-username").value.trim();
    var password = $("new-password").value;
    var url = $("new-url").value.trim();
    var note = $("new-note").value;
    if (!title) {
      $("new-error").textContent = "Enter a title.";
      $("new-error").hidden = false;
      $("new-title").focus();
      return;
    }
    if (!password) {
      $("new-error").textContent = "Enter a password.";
      $("new-error").hidden = false;
      $("new-password").focus();
      return;
    }
    var btn = $("new-submit");
    btn.disabled = true;
    try {
      var created = await invoke("add_item", {
        title: title,
        username: username,
        password: password,
        url: url,
        note: note
      });
      state.creating = false;
      $("new-form").reset();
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
      state.vaultExists = !!info.exists;
      showVaultName(info.path || "");
      $("create-vault-btn").hidden = false;
    } catch (error) {
      // leave the path empty; the user can still type one
    }
    $("master-password").focus();
  }

  boot();
})();
