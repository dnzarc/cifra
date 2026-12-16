// Only the native process holds the unlocked vault. One outstanding call at a time.
const SESSION_MS = 300000;
const HEARTBEAT_MS = 20000;
let session;
function lock(reason = true) {
  const old = session;
  session = null;
  if (!old) return;
  clearTimeout(old.timer);
  clearTimeout(old.heartbeat);
  old.port.disconnect();
  old.reply?.({error:reason});
}

function scheduleHeartbeat(current) {
  current.heartbeat = setTimeout(() => {
    if (session !== current || Date.now() >= current.until) {
      if (session === current) lock("session_expired");
      return;
    }
    chrome.runtime.getPlatformInfo?.(() => {
      void chrome.runtime.lastError;
    });
    scheduleHeartbeat(current);
  }, HEARTBEAT_MS);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === "inline-pick") {
    if (!session || Date.now() >= session.until) {
      if (session) lock("session_expired");
      reply({error:"session_expired"});
      return;
    }
    let senderOrigin;
    try { senderOrigin = new URL(sender.url).origin; } catch {}
    if (
      !session.inline ||
      !sender.tab ||
      !sender.documentId ||
      sender.documentId !== session.inline.documentId ||
      senderOrigin !== session.inline.origin ||
      msg.origin !== session.inline.origin ||
      session.reply
    ) {
      reply({error:true});
      return;
    }
    session.inline = null;
    session.owner = null;
    session.reply = reply;
    try {
      session.port.postMessage(msg.index);
    } catch { lock(); }
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("popup.html") || !sender.documentId) return;
  if (session && Date.now() >= session.until) lock("session_expired");
  if (msg.type === "lock") lock();
  if (msg.type === "status" || msg.type === "lock") {
    reply({until:session?.until || 0});
    return;
  }
  if (session?.reply) { reply({error:true}); return; }
  if (msg.type === "inline") {
    if (!session || session.owner !== sender.documentId || typeof msg.origin !== "string" || !msg.documentId) {
      reply({error:true});
      return;
    }
    session.inline = {origin:msg.origin, documentId:msg.documentId};
    reply({until:session.until});
    return;
  }
  if (msg.type === "open") {
    lock();
    const port = chrome.runtime.connectNative("dev.cifra.host");
    const current = {port, until:Date.now()+SESSION_MS, timer:setTimeout(() => lock("session_expired"), SESSION_MS)};
    session = current;
    scheduleHeartbeat(current);
    port.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message || "";
      if (session === current) lock(/not found/i.test(message) ? "host_not_found" : true);
    });
    port.onMessage.addListener(data => {
      if (session !== current) return;
      if (Date.now() >= current.until || !current.reply) return lock("session_expired");
      const respond = current.reply;
      current.reply = null;
      if (data && typeof data === "object" && !Array.isArray(data) && typeof data.error === "string") {
        respond({error:data.error});
        lock(data.error);
        return;
      }
      respond({data, until:current.until});
    });
  }
  if (!session || !["open","lookup","pick","save"].includes(msg.type)) {
    reply({error:true});
    return;
  }
  if (msg.type === "pick" && session.owner !== sender.documentId) {
    reply({error:true});
    return;
  }
  if (msg.type === "save" && (!msg.save || typeof msg.save.password !== "string" || !msg.save.password)) {
    reply({error:true});
    return;
  }
  if (msg.type === "open" || msg.type === "lookup") session.inline = null;
  session.owner = msg.type === "pick" ? null : sender.documentId;
  session.reply = reply;
  try {
    session.port.postMessage(msg.type === "open"
      ? (msg.hello ? {origin:msg.origin, hello:true, keep:true} : {origin:msg.origin, password:msg.password, keep:true})
      : msg.type === "lookup" ? msg.origin
      : msg.type === "save" ? {save:msg.save}
      : msg.index);
  } catch { lock(); }
  return true;
});
