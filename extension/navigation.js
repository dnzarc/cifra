// Only inspect rendered links in the active document. No crawling or requests.
function findSettingsLink(site) {
  if (location.origin !== site || location.protocol !== "https:") return null;
  let fallback = null;
  for (const anchor of document.querySelectorAll("a[href]")) {
    if (!anchor.getClientRects().length || getComputedStyle(anchor).visibility !== "visible") continue;
    const label = (anchor.innerText || anchor.getAttribute("aria-label") || "")
      .trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").replace(/\s+/g," ");
    const change = /^(change (my |your )?password|update password|sifre(mi|ni|nizi)? degistir|parola(mi|ni|nizi)? degistir)$/.test(label);
    if (!change && !/^(security|account security|password and security|guvenlik|hesap guvenligi|sifre ve guvenlik)$/.test(label)) continue;
    let url;
    try { url = new URL(anchor.href); } catch { continue; }
    if (url.origin !== site || url.protocol !== "https:" || url.username || url.password ||
        url.search || url.hash || url.pathname === "/" || url.pathname === location.pathname ||
        !/^\/[a-z0-9_/-]{1,120}$/i.test(url.pathname) || url.pathname.includes("//") ||
        !/(password|security|sifre|parola|guvenlik)/i.test(url.pathname) ||
        /(delete|remove|logout|reset|forgot|redirect|revoke|disable|confirm|token|verify)/i.test(url.pathname)) continue;
    if (change) return {url:url.href,kind:"password"};
    fallback = {url:url.href,kind:"security"};
  }
  return fallback;
}

async function setupNavigation(target, origin) {
  const site = new URL(origin);
  if (site.protocol !== "https:" || site.port || !site.hostname.includes(".") ||
      !/^[a-z0-9.-]+$/.test(site.hostname) || /^[0-9.]+$/.test(site.hostname)) return;
  const routes = await (await fetch(chrome.runtime.getURL("routes.json"))).json();
  const route = routes.find(([hosts]) => hosts.includes(site.hostname));
  let destination;
  if (route) {
    destination = {url:route[1],kind:route[2]};
  } else {
    const [page] = await chrome.scripting.executeScript({target,func:findSettingsLink,args:[origin]});
    destination = page.result || {url:origin+"/.well-known/change-password",kind:"standard"};
  }
  const button = document.querySelector("#settings");
  button.textContent = {password:"Open password settings",security:"Open account security",
    account:"Open account settings",standard:"Try standard password link"}[destination.kind];
  document.querySelector("#destination").textContent = destination.url +
    (destination.kind === "standard" ? " · May not be supported" : "");
  button.onclick = async () => {
    try { await chrome.tabs.create({url:destination.url,active:true}); }
    catch { document.querySelector("#destination").textContent = "Could not open " + destination.url; }
  };
  button.hidden = false;
}
