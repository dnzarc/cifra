const form = document.querySelector("form");
const field = document.querySelector("input");
const helloButton = document.querySelector("#hello");
const choices = document.querySelector("#choices");
const statusLine = document.querySelector("[role=status]");
const actions = document.querySelector("#actions");
const submitChangeButton = document.querySelector("#submit-change");
const cancelChangeButton = document.querySelector("#cancel-change");
const inlinePickerButton = document.querySelector("#inline-picker");
const savePrompt = document.querySelector("#save-prompt");
const savePromptText = document.querySelector("#save-prompt-text");
const saveLoginButton = document.querySelector("#save-login");
const dismissSaveButton = document.querySelector("#dismiss-save");
let target, originUrl, port, timer;
let filledChange = false;
let currentLabels = [];
let pendingSave = null;

function finish(message) {
  clearTimeout(timer);
  port?.disconnect();
  port = null;
  filledChange = false;
  currentLabels = [];
  pendingSave = null;
  actions.hidden = true;
  inlinePickerButton.hidden = true;
  savePrompt.hidden = true;
  choices.replaceChildren();
  field.value = "";
  form.hidden = true;
  statusLine.textContent = message;
}

async function start() {
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  const [page] = await chrome.scripting.executeScript({
    target:{tabId:tab.id}, func:() => location.origin
  });
  const url = new URL(tab.url);
  if (url.protocol !== "https:" || page.result !== url.origin || !page.documentId) throw Error();
  target = {tabId:tab.id, documentIds:[page.documentId]};
  originUrl = url.origin;
  document.querySelector("#site").textContent = originUrl;
  setupNavigation(target, originUrl).catch(() => {});
  const status = await chrome.runtime.sendMessage({type:"status"}).catch(() => null);
  if (status?.until > Date.now()) return lookup(true);
  form.hidden = false;
  field.focus();
}

function fill(site, username, password) {
  if (window !== window.top || location.origin !== site || location.protocol !== "https:") return false;
  const visible = el => !el.disabled && !el.readOnly && el.getClientRects().length &&
    getComputedStyle(el).visibility === "visible";
  const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible);
  const [pass] = passwords;
  if (passwords.length !== 1 || !pass.form || pass.autocomplete.includes("new-password")) return false;
  const form = pass.form;
  if (new URL(form.action).origin !== site || form.method !== "post" ||
      form.querySelector("[formaction],[formmethod]")) return false;
  const users = [...form.querySelectorAll("input")].filter(el =>
    el.form === form && ["email","text"].includes(el.type) && visible(el));
  if (users.length > 1) return false;
  if (users.length) users[0].value = username;
  pass.value = password;
  for (const el of [...users, pass]) {
    el.dispatchEvent(new Event("input", {bubbles:true}));
    el.dispatchEvent(new Event("change", {bubbles:true}));
  }
  return pass.value === password;
}

// Runs in the top document twice: inspect, then revalidate before filling.
function changeForm(site, current, next) {
  if (window !== window.top || location.protocol !== "https:" || location.origin !== site) return false;
  const fields = [...document.querySelectorAll('input[type=password]')];
  if (fields.length < 2 || fields.length > 3) return false;
  const form = fields[0].form;
  if (!form || form.method !== "post" || new URL(form.action).origin !== site ||
      [...form.elements].some(el => el.hasAttribute("formaction") || el.hasAttribute("formmethod"))) return false;
  if (!fields.every(el => el.form === form && !el.matches(":disabled") && !el.readOnly &&
      el.getClientRects().length && getComputedStyle(el).visibility === "visible" &&
      !el.closest("[hidden],[inert],[aria-hidden=true]"))) return false;
  const old = fields.filter(el => el.autocomplete === "current-password");
  const fresh = fields.filter(el => el.autocomplete === "new-password");
  if (old.length !== 1 || fresh.length !== fields.length - 1) return false;
  if (next === undefined) return true;
  const values = fields.map(el => el === old[0] ? current : next);
  if (fields.some((el,i) => (el.value && el.value !== values[i]) || (el.maxLength >= 0 && values[i].length > el.maxLength) ||
      values[i].length < el.minLength)) return false;
  fields.forEach((el,i) => { el.value = values[i]; });
  if (fields.some(el => !el.validity.valid)) {
    fields.forEach(el => { el.value = ""; });
    return false;
  }
  for (const el of fields) {
    el.dispatchEvent(new Event("input",{bubbles:true}));
    el.dispatchEvent(new Event("change",{bubbles:true}));
  }
  return fields.every((el,i) => el.isConnected && el.value === values[i]);
}

// Runs in the top document. Clears a previously filled, still valid change form.
function clearChangeForm(site) {
  if (window !== window.top || location.protocol !== "https:" || location.origin !== site) return false;
  const fields = [...document.querySelectorAll('input[type=password]')];
  if (fields.length < 2 || fields.length > 3) return false;
  const form = fields[0].form;
  if (!form || fields.some(el => el.form !== form)) return false;
  fields.forEach(el => {
    el.value = "";
    el.dispatchEvent(new Event("input", {bubbles:true}));
    el.dispatchEvent(new Event("change", {bubbles:true}));
  });
  return fields.every(el => !el.value);
}

// Runs in the top document only after the user clicks Submit now in the popup.
function submitChangeForm(site) {
  if (window !== window.top || location.protocol !== "https:" || location.origin !== site) return "invalid";
  const fields = [...document.querySelectorAll('input[type=password]')];
  if (fields.length < 2 || fields.length > 3) return "invalid";
  const form = fields[0].form;
  if (!form || form.method !== "post" || new URL(form.action).origin !== site ||
      (form.target && form.target !== "_self") ||
      [...form.elements].some(el => el.hasAttribute("formaction") || el.hasAttribute("formmethod"))) return "invalid";
  if (!fields.every(el => el.form === form && el.value && !el.matches(":disabled") && !el.readOnly &&
      el.getClientRects().length && getComputedStyle(el).visibility === "visible" &&
      !el.closest("[hidden],[inert],[aria-hidden=true]"))) return "invalid";
  const old = fields.filter(el => el.autocomplete === "current-password");
  const fresh = fields.filter(el => el.autocomplete === "new-password");
  if (old.length !== 1 || fresh.length !== fields.length - 1) return "invalid";
  if (fields.some(el => !el.validity.valid)) return "invalid";
  if (typeof form.checkValidity === "function" && !form.checkValidity()) return "invalid";
  if (document.querySelector('input[autocomplete="one-time-code"]')) return "2fa";
  const captcha = document.querySelector('iframe[src*="captcha" i],iframe[src*="recaptcha" i],[class*="captcha" i],[id*="captcha" i],[name*="captcha" i]');
  if (captcha && captcha.getClientRects && captcha.getClientRects().length && getComputedStyle(captcha).visibility === "visible") {
    return "captcha";
  }
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.submit();
  return "submitted";
}

// Runs in the top document (read-only) to detect a user-typed password on an HTTPS login form.
function inspectLoginForm(site) {
  if (window !== window.top || location.protocol !== "https:" || location.origin !== site) return null;
  const visible = el => !el.disabled && !el.readOnly && el.getClientRects().length &&
    getComputedStyle(el).visibility === "visible";
  const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible);
  const [pass] = passwords;
  if (passwords.length !== 1 || !pass.form || pass.autocomplete.includes("new-password")) return null;
  const form = pass.form;
  if (new URL(form.action).origin !== site || form.method !== "post" ||
      form.querySelector("[formaction],[formmethod]")) return null;
  if (!pass.value) return null;
  const users = [...form.querySelectorAll("input")].filter(el =>
    el.form === form && ["email","text"].includes(el.type) && visible(el));
  if (users.length > 1) return null;
  const username = users.length ? users[0].value.trim() : "";
  return {
    title: (document.title || "").trim() || location.hostname,
    host: location.hostname,
    username,
    password: pass.value
  };
}

function classifyLoginCapture(captured, labels) {
  if (!captured || !captured.password) return null;
  const match = (labels || []).find(([, user]) =>
    typeof user === "string" && user.toLowerCase() === (captured.username || "").toLowerCase()
  );
  if (match) {
    const displayUser = match[1] || captured.username;
    return {
      mode: "update",
      message: "Update password for " + (displayUser || captured.host) + "?"
    };
  }
  return {
    mode: "create",
    message: "Save new login for " + captured.host + "?"
  };
}

function stopSession() {
  clearTimeout(timer);
  port?.disconnect();
  port = null;
}

const lockButton = document.querySelector("#lock");
let sessionTimer;
function showLock(until) {
  lockButton.hidden = false;
  lockButton.textContent = "Lock now (until " + new Date(until).toLocaleTimeString() + ")";
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    lockButton.hidden = true;
    finish("Session expired.");
  }, Math.max(0, until - Date.now()));
}

lockButton.onclick = async () => {
  await chrome.runtime.sendMessage({type:"lock"});
  clearTimeout(sessionTimer);
  lockButton.hidden = true;
  finish("Locked.");
};

form.onsubmit = event => {
  event.preventDefault();
  lookup(false);
};

helloButton.onclick = () => lookup(false, true);

const FAILURE_MESSAGE = "Check the host, vault path and master password. Reopen to retry.";
function errorMessage(code) {
  switch (code) {
    case "bad_password":
      return "Wrong master password. Check the host or password and reopen to retry.";
    case "vault_not_found":
      return "Vault not found. Check your vault path and reopen to retry.";
    case "session_expired":
      return "Session expired. Reopen Cifra to unlock again.";
    case "vault_changed":
      return "Vault changed on disk. Reopen Cifra to unlock again.";
    case "invalid_origin":
      return "Unsupported page origin.";
    case "host_not_found":
      return "Native host not installed. Register cifra-host and reopen to retry.";
    case "hello_failed":
      return "Windows Hello verification failed. Use your master password or reopen to retry.";
    case "hello_unavailable":
      return "Windows Hello is not enabled or unavailable for this vault. Use your master password.";
    default:
      return FAILURE_MESSAGE;
  }
}

async function lookup(resume, useHello = false) {
  form.hidden = true;
  statusLine.textContent = useHello ? "Waiting for Windows Hello..." : "Opening local vault...";
  const keep = resume || document.querySelector("#keep").checked;
  const send = async msg => {
    try {
      const response = await chrome.runtime.sendMessage(msg);
      if (response?.error) {
        finish(errorMessage(response.error));
        return null;
      }
      if (!response?.data || response.until <= Date.now()) throw Error();
      showLock(response.until);
      return response.data;
    } catch {
      finish(FAILURE_MESSAGE);
      return null;
    }
  };
  try {
    let selected = false, received = false, changing = false;
    timer = setTimeout(() => finish("Selection expired. Reopen Cifra."), 60000);
    async function receive(data) {
      if (!data) return;
      if (!Array.isArray(data) && data.error) {
        received = true;
        finish(errorMessage(data.error));
        return;
      }
      if (selected) {
        received = true;
        clearTimeout(timer);
        inlinePickerButton.hidden = true;
        savePrompt.hidden = true;
        pendingSave = null;
        try {
          const [result] = await chrome.scripting.executeScript({target, func:changing ? changeForm : fill, args:[originUrl,...data]});
          if (changing) {
            if (result.result) {
              filledChange = true;
              stopSession();
              statusLine.textContent = "Change form filled. Review the page, then click Submit now. Nothing is sent until you confirm.";
              actions.hidden = false;
            } else {
              finish("Check the password rules and clear the password fields. Your change is still pending.");
            }
          } else finish(result.result ? "Filled. Review before signing in." : "No supported login form found.");
        } catch { finish("Page changed. Reopen Cifra."); }
        return;
      }
      currentLabels = data;
      if (keep) {
        try {
          const [inspected] = await chrome.scripting.executeScript({target, func:inspectLoginForm, args:[originUrl]});
          const captured = inspected?.result;
          const classified = classifyLoginCapture(captured, data);
          if (classified) {
            pendingSave = {title:captured.title, username:captured.username, password:captured.password};
            savePromptText.textContent = classified.message;
            savePrompt.hidden = false;
          }
        } catch {}
      }
      if (!data.length) {
        if (pendingSave) {
          clearTimeout(timer);
          statusLine.textContent = "No matching logins.";
          return;
        }
        return finish("No matching logins.");
      }
      statusLine.textContent = "Choose a login to fill.";
      if (data.some(row => row[2])) {
        try {
          const [check] = await chrome.scripting.executeScript({target,func:changeForm,args:[originUrl]});
          changing = check.result === true;
        } catch { return finish("Page changed. Reopen Cifra."); }
        if (changing) statusLine.textContent = "Choose the signed-in account. Cifra fills the current and prepared passwords.";
      }
      inlinePickerButton.hidden = !keep || changing;
      data.forEach(([title, user, pending], index) => {
        if (changing && !pending) return;
        const button = document.createElement("button");
        button.textContent = [title, user].filter(Boolean).join(" \u00b7 ") || "Login " + (index+1);
        if (changing) button.textContent = "Fill change form · " + button.textContent;
        button.onclick = async () => {
          selected = true;
          choices.replaceChildren();
          const pick = changing ? {change:index} : index;
          if (keep) await receive(await send({type:"pick",index:pick}));
          else port.postMessage(pick);
        };
        choices.append(button);
      });
    }
    if (keep) {
      const msg = resume
        ? {type:"lookup", origin:originUrl, password:field.value}
        : useHello
          ? {type:"open", origin:originUrl, hello:true}
          : {type:"open", origin:originUrl, password:field.value};
      const result = send(msg);
      field.value = "";
      await receive(await result);
    } else {
      port = chrome.runtime.connectNative("dev.cifra.host");
      port.onDisconnect.addListener(() => {
        const message = chrome.runtime.lastError?.message || "";
        if (!received && port) {
          finish(/not found/i.test(message) ? errorMessage("host_not_found") : FAILURE_MESSAGE);
        }
      });
      port.onMessage.addListener(receive);
      port.postMessage(useHello ? {origin:originUrl, hello:true} : {origin:originUrl, password:field.value});
    }
  } catch { finish("Native host unavailable."); }
  finally { field.value = ""; }
}
submitChangeButton.onclick = async () => {
  if (!filledChange || !target || !originUrl) return;
  actions.hidden = true;
  statusLine.textContent = "Submitting\u2026";
  try {
    const [result] = await chrome.scripting.executeScript({ target, func: submitChangeForm, args: [originUrl] });
    const outcome = result?.result;
    if (outcome === "captcha" || outcome === "2fa") {
      filledChange = true;
      actions.hidden = false;
      statusLine.textContent = outcome === "captcha"
        ? "Captcha detected. Solve it and submit on the site yourself."
        : "Verification code required. Enter it and submit on the site yourself.";
    } else if (outcome === "invalid") {
      finish("The form changed or is incomplete. Review the site and submit manually; your change is still pending.");
    } else {
      finish("Submitted. Wait for the site to confirm the change, then confirm in Cifra desktop.");
    }
  } catch {
    finish("Submitted. Wait for the site to confirm the change, then confirm in Cifra desktop.");
  }
};

cancelChangeButton.onclick = async () => {
  if (target && originUrl) {
    try {
      await chrome.scripting.executeScript({ target, func: clearChangeForm, args: [originUrl] });
    } catch {}
  }
  finish("Canceled. The form was cleared; nothing was submitted. Your change is still pending.");
};

inlinePickerButton.onclick = async () => {
  if (!target || !originUrl || !currentLabels.length) return;
  try {
    const auth = await chrome.runtime.sendMessage({
      type: "inline",
      origin: originUrl,
      documentId: target.documentIds[0]
    });
    if (!auth || auth.error) {
      finish(errorMessage(auth?.error));
      return;
    }
    await chrome.scripting.executeScript({ target, files: ["inline.js"] });
    const [mounted] = await chrome.scripting.executeScript({
      target,
      func: (site, labels) => globalThis.__cifraInline?.(site, labels) ?? false,
      args: [originUrl, currentLabels]
    });
    statusLine.textContent = mounted?.result
      ? "Inline picker attached to the password field."
      : "No supported login form found.";
  } catch {
    finish("Page changed. Reopen Cifra.");
  }
};

saveLoginButton.onclick = async () => {
  if (!pendingSave) return;
  const payload = pendingSave;
  pendingSave = null;
  savePrompt.hidden = true;
  statusLine.textContent = "Saving\u2026";
  try {
    const response = await chrome.runtime.sendMessage({ type: "save", save: payload });
    if (response?.error) {
      finish(errorMessage(response.error));
      return;
    }
    if (response?.data?.saved && response.until > Date.now()) {
      showLock(response.until);
      finish(response.data.saved === "updated" ? "Password updated." : "Login saved.");
      return;
    }
    finish(FAILURE_MESSAGE);
  } catch {
    finish(FAILURE_MESSAGE);
  }
};

dismissSaveButton.onclick = () => {
  pendingSave = null;
  savePrompt.hidden = true;
};

start().catch(() => finish("Open a regular HTTPS page to use Cifra."));
