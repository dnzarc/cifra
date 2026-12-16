(() => {
  const HOST_ID = "__cifra_inline_host__";

  function findLoginFields(site) {
    if (window !== window.top || location.protocol !== "https:" || location.origin !== site) return null;
    const visible = el => !el.disabled && !el.readOnly && el.getClientRects().length &&
      getComputedStyle(el).visibility === "visible";
    const passwords = [...document.querySelectorAll("input[type=password]")].filter(visible);
    const [pass] = passwords;
    if (passwords.length !== 1 || !pass.form || pass.autocomplete.includes("new-password")) return null;
    const form = pass.form;
    if (new URL(form.action).origin !== site || form.method !== "post" ||
        form.querySelector("[formaction],[formmethod]")) return null;
    const users = [...form.querySelectorAll("input")].filter(el =>
      el.form === form && ["email", "text"].includes(el.type) && visible(el));
    if (users.length > 1) return null;
    return { form, pass, users };
  }

  function mountInlinePicker(site, labels, onPick) {
    globalThis.__cifraInlineCleanup?.();
    if (!Array.isArray(labels) || !labels.length) return false;
    const fields = findLoginFields(site);
    if (!fields) return false;
    const { pass } = fields;

    const host = document.createElement("div");
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: "closed" });

    const rect = pass.getBoundingClientRect ? pass.getBoundingClientRect() : { top: 0, left: 0, width: 220, height: 32, right: 220, bottom: 32 };
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    const btnSize = Math.max(18, Math.min(24, (rect.height || 32) - 6));
    const top = Math.round(rect.top + sy + ((rect.height || 32) - btnSize) / 2);
    const left = Math.round(rect.right + sx - btnSize - 6);

    host.style.cssText = `position:absolute;top:${top}px;left:${left}px;z-index:2147483647;font:13px/1.35 "Segoe UI",sans-serif;`;

    const style = document.createElement("style");
    style.textContent = `
      .wrap{position:relative;display:inline-block}
      .trigger{width:${btnSize}px;height:${btnSize}px;padding:0;border:1px solid #27142f;border-radius:6px;background:#ffcf40;color:#27142f;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.2)}
      .trigger:hover{background:#ffdb79}
      .menu{position:absolute;top:${btnSize + 4}px;right:0;min-width:200px;max-width:280px;background:#fffcf6;color:#27142f;border:1px solid #d6cfd6;border-radius:9px;padding:4px;box-shadow:0 6px 18px rgba(39,20,47,.18)}
      .menu[hidden]{display:none}
      .item{display:block;width:100%;text-align:left;padding:8px 10px;margin:2px 0;border:0;border-radius:6px;background:#e6d9fd;color:#27142f;font:600 13px/1.3 "Segoe UI",sans-serif;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .item:hover{background:#d7c1fa}
    `;

    const wrap = document.createElement("div");
    wrap.className = "wrap";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "trigger";
    trigger.setAttribute("aria-label", "Cifra logins");
    trigger.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>';

    const menu = document.createElement("div");
    menu.className = "menu";
    menu.setAttribute("role", "listbox");
    menu.hidden = true;

    const pickFn = onPick || (index => chrome.runtime.sendMessage({ type: "inline-pick", index, origin: site }));

    function cleanup() {
      document.removeEventListener("keydown", onKeydown, true);
      host.remove();
      if (globalThis.__cifraInlineCleanup === cleanup) {
        delete globalThis.__cifraInlineCleanup;
      }
    }

    function onKeydown(event) {
      if (event.key === "Escape") cleanup();
    }

    labels.forEach(([title, user], index) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "item";
      item.setAttribute("role", "option");
      item.textContent = [title, user].filter(Boolean).join(" \u00b7 ") || "Login " + (index + 1);
      item.onclick = async event => {
        event.preventDefault();
        event.stopPropagation();
        try {
          const response = await pickFn(index);
          const creds = response?.data;
          if (!Array.isArray(creds) || creds.length < 2) {
            cleanup();
            return false;
          }
          const current = findLoginFields(site);
          if (!current) {
            cleanup();
            return false;
          }
          const [username, password] = creds;
          if (current.users.length) current.users[0].value = username;
          current.pass.value = password;
          for (const el of [...current.users, current.pass]) {
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
          cleanup();
          return current.pass.value === password;
        } catch {
          cleanup();
          return false;
        }
      };
      menu.append(item);
    });

    trigger.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      menu.hidden = !menu.hidden;
    };

    wrap.append(trigger, menu);
    shadow.append(style, wrap);
    (document.body || document.documentElement).append(host);
    document.addEventListener("keydown", onKeydown, true);
    globalThis.__cifraInlineCleanup = cleanup;
    globalThis.__cifraInlineShadow = shadow;
    return true;
  }

  globalThis.__cifraInline = mountInlinePicker;
})();
