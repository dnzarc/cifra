// Only the native process holds the unlocked vault. One outstanding call at a time.
let session;
function lock() {
  const old = session;
  session = null;
  if (!old) return;
  clearTimeout(old.timer);
  old.port.disconnect();
  old.reply?.({error:true});
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !sender.documentId) return;
  if (session && Date.now() >= session.until) lock();
  if (msg.type === "lock") lock();
  if (msg.type === "status" || msg.type === "lock") {
    reply({until:session?.until || 0});
    return;
  }
  if (session?.reply) { reply({error:true}); return; }
  if (msg.type === "open") {
    lock();
    const port = chrome.runtime.connectNative("dev.cifra.host");
    const current = {port, until:Date.now()+300000, timer:setTimeout(lock,300000)};
    session = current;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (session === current) lock();
    });
    port.onMessage.addListener(data => {
      if (session !== current) return;
      if (Date.now() >= current.until || !current.reply) return lock();
      const respond = current.reply;
      current.reply = null;
      respond({data, until:current.until});
    });
  }
  if (!session || !["open","lookup","pick"].includes(msg.type)) {
    reply({error:true});
    return;
  }
  if (msg.type === "pick" && session.owner !== sender.documentId) {
    reply({error:true});
    return;
  }
  session.owner = msg.type === "pick" ? null : sender.documentId;
  session.reply = reply;
  try {
    session.port.postMessage(msg.type === "open"
      ? {origin:msg.origin, password:msg.password, keep:true}
      : msg.type === "lookup" ? msg.origin : msg.index);
  } catch { lock(); }
  return true;
});
