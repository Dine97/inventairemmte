// Pont entre l'application Inventaire MMTE et l'extension (messages de la page uniquement)
// Réinjecté à l'installation ou à la mise à jour : seul le pont le plus récent répond (« génération »).
(() => {
  const V = chrome.runtime.getManifest().version;
  const GEN = Math.random().toString(36).slice(2);
  document.documentElement.setAttribute("data-bc-recherche", V);
  document.documentElement.setAttribute("data-bc-gen", GEN);
  const OPS = new Set(["ping", "search", "open", "close", "retry_direct", "status", "mmte", "sync_config", "sync_state", "sync_now", "sync_test", "options"]);
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.bcr !== "req" || !OPS.has(e.data.op)) return;
    if (document.documentElement.getAttribute("data-bc-gen") !== GEN) return; // un pont plus récent a pris le relais
    const { id, op, args } = e.data;
    try {
      chrome.runtime.sendMessage({ op, args }, (res) => {
        const err = chrome.runtime.lastError;
        window.postMessage({ bcr: "res", id, ok: !err && !!res && res.ok, data: res && res.data, error: err ? err.message : res && res.error }, "*");
      });
    } catch (x) {
      window.postMessage({ bcr: "res", id, ok: false, error: "EXTENSION_RECHARGEE" }, "*");
    }
  });
  window.postMessage({ bcr: "ready", version: V }, "*");
})();
