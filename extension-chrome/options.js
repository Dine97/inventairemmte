// Page de réglages du poste synchroniseur (identifiants gardés dans chrome.storage.local de ce poste)
const $ = (id) => document.getElementById(id);
const F = ["mmteUser", "mmtePass", "guceUser", "gucePass", "h1", "h2", "fond", "fondDebut", "fondFin"];
const send = (op, args) => new Promise((ok) => chrome.runtime.sendMessage({ from: "options", op, args }, (r) => ok(r || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message })));
const msg = (t, c) => { const m = $("msg"); m.textContent = t; m.className = "m " + c; };
async function load() {
  const o = await chrome.storage.local.get(["synccfg"]);
  const c = { enabled: true, h1: "05:00", h2: "14:00", fond: "nuit", fondDebut: "19:00", fondFin: "07:00", ...(o.synccfg || {}) };
  F.forEach((k) => ($(k).value = c[k] || ""));
  $("enabled").checked = c.enabled !== false;
  refresh();
}
async function refresh() {
  const r = await send("sync_state");
  const s = (r && r.data) || {};
  $("etat").innerHTML = (s.designated ? '<span class="pill" style="background:#ECFDF5;color:#065F46">Poste synchroniseur désigné</span>' : '<span class="pill" style="background:#FFF1F2;color:#9F1239">Pas encore désigné : dans l\'application, écran « Synchronisation MMTE et GUCE », bouton « Faire de ce poste le poste synchroniseur »</span>')
    + (s.running ? ` · <b>en cours</b> : ${s.running.step} (${s.running.done} fiche(s))` : "")
    + `<br>Complète faite le : ${(s.days && s.days.complete) || "—"} · rapide faite le : ${(s.days && s.days.rapide) || "—"}`;
  const l = s.last;
  $("last").innerHTML = l ? `<b>${l.kind}</b> · ${new Date(l.started).toLocaleString("fr-FR")} → ${new Date(l.ended).toLocaleTimeString("fr-FR")} · ${l.status}<pre>${(l.log || []).join("\n").replace(/</g, "&lt;")}</pre>` : "Aucune.";
}
$("save").onclick = async () => {
  const o = await chrome.storage.local.get(["synccfg"]);
  const c = { ...(o.synccfg || {}) }; F.forEach((k) => (c[k] = $(k).value.trim())); c.enabled = $("enabled").checked;
  if (!/^\d{2}:\d{2}$/.test(c.fondDebut)) c.fondDebut = "19:00"; if (!/^\d{2}:\d{2}$/.test(c.fondFin)) c.fondFin = "07:00";
  if (!/^\d{2}:\d{2}$/.test(c.h1)) c.h1 = "05:00"; if (!/^\d{2}:\d{2}$/.test(c.h2)) c.h2 = "14:00";
  await chrome.storage.local.set({ synccfg: c });
  msg("Réglages enregistrés sur ce poste.", "ok");
};
$("test").onclick = async () => {
  msg("Test des connexions…", "in");
  const r = await send("sync_test");
  if (!r.ok) return msg(r.error || "Échec du test.", "ko");
  const d = r.data;
  msg(`MMTE : ${d.mmte.ok ? "OK" : "échec"} (${d.mmte.msg}) · GUCE : ${d.guce.ok ? "OK" : "échec"} (${d.guce.msg})`, d.mmte.ok && d.guce.ok ? "ok" : "ko");
};
$("now").onclick = async () => { const r = await send("sync_now", { kind: "manuel", duree: "60" }); msg(r.ok ? "Synchronisation lancée : suivez l'avancement ci-dessus." : r.error || "Impossible de lancer.", r.ok ? "in" : "ko"); setTimeout(refresh, 1500); };
setInterval(refresh, 5000);
load();
