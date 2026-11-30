// Fonctions de lecture MMTE et GUCE (lecture seule), partagées par la page offscreen de l'extension
// et, en repli, par un onglet MMTE / GUCE déjà ouvert par l'utilisateur (même site : sa connexion s'applique).
(() => {
if (self.BCL) return;
const MMTE = "https://mmte.benincontrol.com";
const GUCE = "https://guce.gouv.bj/emovement/gen/genHandlingUnit";
const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const NC = { etat: "non_connecte" };
const KO = (m) => ({ etat: "page_indisponible", message: m });
async function get(url, opt) {
  try { return await fetch(url, { credentials: "include", redirect: "follow", ...(opt || {}) }); }
  catch (e) { return null; }
}

// ---------------- MMTE ----------------
let mmteCtx = null; // page de recherche chargée une fois (jeton et composant Livewire), renouvelée toutes les 15 min
async function mmteContext(force) {
  if (!force && mmteCtx && Date.now() - mmteCtx.at < 15 * 60000) return mmteCtx;
  mmteCtx = null;
  const r = await get(MMTE + "/roulant/chassis");
  if (!r) return KO("MMTE inaccessible (réseau).");
  if (!r.ok) return KO("MMTE a renvoyé l'erreur " + r.status + ".");
  if (!/\/roulant\/chassis/.test(r.url)) return { ...NC, detail: "redirigé vers " + new URL(r.url).pathname };
  const doc = parse(await r.text());
  if (doc.querySelector("input[type=password]")) return { ...NC, detail: "page de connexion" };
  const csrf = (doc.querySelector("meta[name=csrf-token]") || {}).content;
  const comp = [...doc.querySelectorAll("[wire\\:initial-data]")].map((e) => { try { return JSON.parse(e.getAttribute("wire:initial-data")); } catch (x) { return null; } })
    .find((x) => x && x.fingerprint && x.fingerprint.name === "chassis-table");
  if (!csrf || !comp) return KO("Page de recherche MMTE non reconnue.");
  mmteCtx = { at: Date.now(), csrf, comp };
  return mmteCtx;
}
// icône CVQ de MMTE : coche verte = vu à quai, croix rouge = non vu à quai
function svgOuiNon(c) {
  const g = c.querySelector("svg"); if (!g) return "";
  const h = g.innerHTML;
  if (/B91C1C|FECDD3|M8 8l8 8/i.test(h)) return "Non";
  return "Oui";
}
async function mmteSearch(ch, retried) {
  const ctx = await mmteContext(retried);
  if (ctx.etat) return ctx;
  const r = await get(MMTE + "/livewire/message/chassis-table", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": ctx.csrf, "X-Livewire": "true" },
    body: JSON.stringify({ fingerprint: ctx.comp.fingerprint, serverMemo: ctx.comp.serverMemo, updates: [{ type: "syncInput", payload: { id: Math.random().toString(36).slice(2, 6), name: "numeroAtp", value: ch } }] }),
  });
  if (!r) return KO("MMTE inaccessible (réseau).");
  if (!/\/livewire\/message/.test(r.url) || r.status === 401 || r.status === 419) {
    if (!retried) return mmteSearch(ch, true);
    return { ...NC, detail: "recherche refusée (" + r.status + " " + new URL(r.url).pathname + ")" };
  }
  if (!r.ok || !/json/.test(r.headers.get("content-type") || "")) {
    if (!retried) return mmteSearch(ch, true); // jeton expiré : on recharge la page de recherche une fois
    return r.status === 401 || r.status === 419 ? NC : KO("MMTE n'a pas répondu à la recherche (" + r.status + ").");
  }
  const j = await r.json();
  const d = parse((j.effects && j.effects.html) || "");
  const trs = [...d.querySelectorAll("table tr")];
  const headRow = trs.find((tr) => /CH[ÂA]SSIS/i.test(tr.textContent) && /MANIFESTE/i.test(tr.textContent));
  const hdr = headRow ? [...headRow.cells].map((c) => clean(c.textContent)) : [];
  const row = trs.filter((tr) => tr !== headRow && tr.cells.length > 3).find((tr) => [...tr.cells].some((c) => norm(c.textContent) === norm(ch)));
  if (!row) return { etat: "non_trouve" };
  const liste = {};
  [...row.cells].forEach((c, i) => {
    const k = hdr[i] || "";
    if (!k || /ACTIONS/i.test(k)) return;
    liste[k] = clean(c.textContent) || svgOuiNon(c);
  });
  const f = row.querySelector("form");
  if (!f) return { etat: "trouve", liste, info: {}, historique: [], message: "Fiche détaillée non disponible." };
  const fd = new FormData();
  f.querySelectorAll("input").forEach((i) => i.name && fd.append(i.name, i.value));
  const s = await get(new URL(f.getAttribute("action"), MMTE).href, { method: "POST", body: fd });
  if (!s) return { etat: "page_indisponible", liste, message: "Fiche détaillée inaccessible." };
  if (!/\/marchandise\/show/.test(s.url)) return { ...NC, detail: "fiche refusée (" + new URL(s.url).pathname + ")" };
  if (!s.ok) return { etat: "erreur", liste, message: "MMTE a renvoyé l'erreur " + s.status + " sur la fiche." };
  return { etat: "trouve", liste, ...mmteFiche(parse(await s.text())) };
}
function mmteFiche(doc) {
  const info = {};
  const t = doc.querySelector("table");
  if (t) {
    const th = [...t.querySelectorAll("th")].map((x) => clean(x.textContent));
    const td = [...t.querySelectorAll("td")].map((x) => clean(x.textContent));
    th.forEach((k, i) => { if (k) info[k] = td[i] || ""; });
  }
  const historique = [];
  const h = [...doc.querySelectorAll("h3")].find((e) => /Historique/i.test(e.textContent));
  if (h) {
    const box = h.closest(".rounded-md") || doc.body;
    box.querySelectorAll("p.font-bold").forEach((p) => {
      const c = p.parentElement;
      let lines = [...c.querySelectorAll("p,li")].filter((x) => x !== p && !x.querySelector("p,li")).map((x) => clean(x.textContent)).filter(Boolean);
      if (!lines.length) lines = [clean(c.textContent.replace(p.textContent, ""))].filter(Boolean);
      lines = lines.flatMap((l) => l.split(/(?<=\.)\s+(?=[A-ZÉÈ])|(?<=\d{1,2}h\d{2}:\d{2})\s+(?=(?:La|Le|L'|Ce|Cette)\b)/)).map(clean).filter(Boolean);
      historique.push({ etape: clean(p.textContent), details: lines, existe: !lines.every((l) => /^Inexistant/i.test(l)) });
    });
  }
  return { info, historique };
}

// ---------------- GUCE ----------------
let guceCtx = null; // champs du formulaire de recherche, relus toutes les 15 min
function formFields(f) {
  const out = [];
  f.querySelectorAll("input,select,textarea").forEach((e) => {
    if (!e.name || e.disabled) return;
    if ((e.type === "checkbox" || e.type === "radio") && !e.checked) return;
    if (e.type === "submit" || e.type === "button") { if (e.name === "search") out.push([e.name, e.value || ""]); return; }
    out.push([e.name, e.tagName === "SELECT" ? (e.selectedOptions[0] ? e.selectedOptions[0].value : "") : e.value]);
  });
  return out;
}
async function guceContext(force) {
  if (!force && guceCtx && Date.now() - guceCtx.at < 15 * 60000) return guceCtx;
  guceCtx = null;
  const r = await get(GUCE + "/list");
  if (!r) return KO("GUCE inaccessible (réseau).");
  if (!r.ok) return KO("Le GUCE a renvoyé l'erreur " + r.status + ".");
  if (!/genHandlingUnit/.test(r.url)) return { ...NC, detail: "redirigé vers " + new URL(r.url).host + new URL(r.url).pathname };
  const doc = parse(await r.text());
  if (doc.querySelector("input[type=password]")) return { ...NC, detail: "page de connexion" };
  const f = [...doc.forms].find((x) => /genHandlingUnit\/search/.test(x.getAttribute("action") || ""));
  if (!f) return { ...NC, detail: "formulaire absent" };
  guceCtx = { at: Date.now(), action: new URL(f.getAttribute("action"), GUCE + "/list").href, fields: formFields(f) };
  return guceCtx;
}
function guceFields(root) {
  const o = {};
  if (!root) return o;
  root.querySelectorAll(".form-group").forEach((g) => {
    const l = g.querySelector("label.control-label");
    if (!l) return;
    const k = clean(l.textContent);
    if (!k || k in o) return;
    const vals = [];
    g.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea").forEach((e) => {
      const v = e.tagName === "SELECT" ? clean((e.selectedOptions[0] || {}).textContent) : clean(e.value || e.getAttribute("value"));
      if (v && !vals.includes(v)) vals.push(v);
    });
    o[k] = vals.join(" — ");
  });
  return o;
}
async function guceSearch(ch, retried) {
  const ctx = await guceContext(retried);
  if (ctx.etat) return ctx;
  const fd = new FormData();
  ctx.fields.forEach(([k, v]) => fd.append(k, k === "handlingUnitReference" ? ch : k === "max" ? "50" : v));
  const r = await get(ctx.action, { method: "POST", body: fd });
  if (!r) return KO("GUCE inaccessible (réseau).");
  if (!r.ok) return retried ? { etat: "erreur", message: "Le GUCE a renvoyé l'erreur " + r.status + "." } : guceSearch(ch, true);
  if (!/genHandlingUnit/.test(r.url)) return retried ? NC : guceSearch(ch, true);
  const doc = parse(await r.text());
  if (doc.querySelector("input[type=password]")) return retried ? NC : guceSearch(ch, true);
  const t = [...doc.querySelectorAll("table")].find((x) => /Référence unité de manutention/i.test(x.textContent));
  if (!t) {
    const normal = [...doc.forms].some((x) => /genHandlingUnit\/search/.test(x.getAttribute("action") || ""));
    return normal ? { etat: "non_trouve" } : retried ? KO("Réponse inattendue du GUCE.") : guceSearch(ch, true);
  }
  const heads = [...t.querySelectorAll("thead th")].map((x) => clean(x.textContent));
  const rows = [...t.querySelectorAll("tbody tr")].filter((tr) => tr.cells.length > 3).map((tr) => {
    const o = {};
    [...tr.cells].forEach((c, i) => { if (heads[i]) o[heads[i]] = clean(c.textContent); });
    const a = tr.querySelector('a[href*="/show/"]');
    return { liste: o, lien: a ? new URL(a.getAttribute("href"), ctx.action).href : null };
  });
  const hits = rows.filter((x) => norm(x.liste["Référence unité de manutention"]) === norm(ch));
  if (!hits.length) return { etat: "non_trouve" };
  const unites = [];
  for (const hit of hits.slice(0, 5)) {
    const u = { liste: hit.liste, lien: hit.lien, entete: {}, unite: {}, historique: [] };
    if (hit.lien) {
      const s = await get(hit.lien);
      if (s && s.ok) {
        const d = parse(await s.text());
        u.entete = guceFields(d.getElementById("header"));
        u.unite = guceFields(d.getElementById("handlingUnit"));
        const body = d.getElementById("historyOperationsBody");
        const ht = d.querySelector("#history table") || (body && body.closest("table"));
        if (ht) {
          const hh = [...ht.querySelectorAll("thead th")].map((x) => clean(x.textContent));
          u.historique = [...ht.querySelectorAll("tbody tr")].filter((tr) => tr.cells.length > 3).map((tr) => {
            const o = {};
            [...tr.cells].forEach((c, i) => { if (hh[i]) o[hh[i]] = clean(c.textContent); });
            return { operation: o["Opération"] || "", type: o["Type"] || "", date: o["Date"] || "", heure: o["Heure"] || "" };
          });
        }
      } else u.message = s ? "Fiche GUCE : erreur " + s.status : "Fiche GUCE inaccessible.";
    }
    unites.push(u);
  }
  return { etat: "trouve", unites, plus: hits.length > 5 ? hits.length - 5 : 0 };
}


// ---------------- Registres MMTE (1.4) : liste des agréments, totaux par onglet, pages de lignes ----------------
// MMTE utilise Livewire 2 : on rejoue ses échanges (composant, mémoire serveur fusionnée à chaque réponse).
async function lwOpen(url, name, opt) {
  const r = await get(url, opt);
  if (!r) return KO("MMTE inaccessible (réseau).");
  if (!r.ok) return KO("MMTE a renvoyé l'erreur " + r.status + ".");
  if (/\/login/.test(new URL(r.url).pathname)) return { ...NC, detail: "redirigé vers /login" };
  const doc = parse(await r.text());
  if (doc.querySelector("input[type=password]")) return { ...NC, detail: "page de connexion" };
  const csrf = (doc.querySelector("meta[name=csrf-token]") || {}).content;
  const comp = [...doc.querySelectorAll("[wire\\:initial-data]")].map((e) => { try { return JSON.parse(e.getAttribute("wire:initial-data")); } catch (x) { return null; } })
    .find((x) => x && x.fingerprint && x.fingerprint.name === name);
  if (!csrf || !comp) return KO("Page MMTE non reconnue (" + name + ").");
  return { csrf, comp, doc, at: Date.now() };
}
async function lwCall(ctx, method, params) {
  const r = await get(MMTE + "/livewire/message/" + ctx.comp.fingerprint.name, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": ctx.csrf, "X-Livewire": "true" },
    body: JSON.stringify({ fingerprint: ctx.comp.fingerprint, serverMemo: ctx.comp.serverMemo, updates: [{ type: "callMethod", payload: { id: Math.random().toString(36).slice(2, 6), method, params: params || [] } }] }),
  });
  if (!r || !r.ok || !/json/.test(r.headers.get("content-type") || "")) return null;
  const j = await r.json();
  const sm = j.serverMemo || {};
  ctx.comp.serverMemo = { ...ctx.comp.serverMemo, ...sm, data: { ...ctx.comp.serverMemo.data, ...(sm.data || {}) } };
  if (j.effects && j.effects.html) ctx.doc = parse(j.effects.html);
  return ctx.doc;
}
function lwTotal(doc) {
  const t = clean(((doc.querySelector("nav[role=navigation]") || {}).textContent) || "");
  const m = t.match(/de\s+([\d\s  ]+)\s+r[ée]sultats/);
  if (m) return Number(m[1].replace(/\D/g, ""));
  return lwRows(doc).length;
}
function lwRows(doc) {
  const tb = doc.querySelector("table");
  if (!tb) return [];
  const trs = [...tb.querySelectorAll("tr")];
  const headTr = tb.querySelector("thead tr") || trs.find((tr) => tr.querySelector("th"));
  const hdr = headTr ? [...headTr.cells].map((c) => clean(c.textContent)) : [];
  return trs.filter((tr) => tr !== headTr && tr.cells.length > 2 && !tr.querySelector("th")).map((tr) => {
    const o = {};
    [...tr.cells].forEach((c, i) => { const k = hdr[i]; if (k && !/^ACTION/i.test(k)) o[k] = clean(c.textContent); });
    return o;
  }).filter((o) => Object.values(o).some(Boolean) && !/Pas de donn/i.test(Object.values(o).join(" ")));
}
// Liste des registres (agréments) avec les champs nécessaires pour les ouvrir
async function mmteRegistres() {
  const ctx = await lwOpen(MMTE + "/roulant/companies", "roulant-inventories-companies");
  if (ctx.etat) return ctx;
  const out = {};
  const grab = (doc) => doc.querySelectorAll("table tbody tr form").forEach((f) => {
    const o = {};
    f.querySelectorAll("input").forEach((i) => { if (i.name && i.name !== "_token") o[i.name] = i.value; });
    if (o.company_id) out[o.company_id] = o;
  });
  grab(ctx.doc);
  const pages = Math.ceil(lwTotal(ctx.doc) / 10) || 1;
  for (let p = 2; p <= Math.min(pages, 30); p++) {
    const d = await lwCall(ctx, "gotoPage", [p, "page"]);
    if (!d) return KO("MMTE n'a pas répondu (liste des registres, page " + p + ").");
    grab(d);
  }
  return { etat: "ok", registres: Object.values(out) };
}
const REG_TABS = { entrees: "enter", attente_entree: "waitingToEnter", attente_sortie: "waitingToGoOut", sorties: "goOut", transferees: "send", a_regulariser: "anomaly" };
const regCtx = {};
async function registreOpen(co, force) {
  const key = String(co.company_id);
  const c = regCtx[key];
  if (!force && c && Date.now() - c.at < 10 * 60000) return c;
  const home = await lwOpen(MMTE + "/roulant/companies", "roulant-inventories-companies");
  if (home.etat) return home;
  const fd = new FormData();
  fd.append("_token", home.csrf);
  ["company_id", "company_number", "company_type", "company_name", "company_stmtcode", "company_wbfont"].forEach((k) => fd.append(k, co[k] == null ? "" : co[k]));
  const ctx = await lwOpen(MMTE + "/roulant/inventories", "roulant-inventories-table", { method: "POST", body: fd });
  if (ctx.etat) return ctx;
  const d = await lwCall(ctx, "init");
  if (!d) return KO("MMTE n'a pas répondu (ouverture du registre).");
  ctx.tab = "entrees";
  ctx.at = Date.now();
  regCtx[key] = ctx;
  return ctx;
}
// Totaux des onglets demandés (par défaut : Entrées = stock MMTE du parc)
async function mmteRegistreTotaux(co, tabs) {
  const ctx = await registreOpen(co, true);
  if (ctx.etat) return ctx;
  const res = { entrees: lwTotal(ctx.doc) };
  for (const t of (tabs || []).filter((x) => x !== "entrees" && REG_TABS[x])) {
    const d = await lwCall(ctx, REG_TABS[t]);
    if (!d) return { etat: "page_indisponible", message: "MMTE n'a pas répondu (" + t + ").", totaux: res };
    res[t] = lwTotal(d);
    ctx.tab = t;
  }
  return { etat: "ok", totaux: res, at: new Date().toISOString() };
}
// Lignes d'un onglet du registre : pages from..to (10 lignes par page), recherche facultative
async function mmteRegistrePages(co, tab, from, to, search) {
  let ctx = await registreOpen(co, false);
  if (ctx.etat) return ctx;
  const want = REG_TABS[tab] ? tab : "entrees";
  if (ctx.tab !== want) { if (!(await lwCall(ctx, REG_TABS[want]))) return KO("MMTE n'a pas répondu (onglet)."); ctx.tab = want; ctx.search = ""; }
  const s = String(search || "");
  if ((ctx.search || "") !== s) {
    const r = await get(MMTE + "/livewire/message/" + ctx.comp.fingerprint.name, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": ctx.csrf, "X-Livewire": "true" },
      body: JSON.stringify({ fingerprint: ctx.comp.fingerprint, serverMemo: ctx.comp.serverMemo, updates: [{ type: "syncInput", payload: { id: "s1", name: "numeroAtp", value: s } }] }),
    });
    if (!r || !r.ok) return KO("MMTE n'a pas répondu (recherche).");
    const j = await r.json(); const sm = j.serverMemo || {};
    ctx.comp.serverMemo = { ...ctx.comp.serverMemo, ...sm, data: { ...ctx.comp.serverMemo.data, ...(sm.data || {}) } };
    if (j.effects && j.effects.html) ctx.doc = parse(j.effects.html);
    ctx.search = s;
  }
  const rows = [];
  let total = lwTotal(ctx.doc);
  const last = Math.max(1, Math.ceil(total / 10));
  const a = Math.max(1, Number(from) || 1), b = Math.min(last, Number(to) || a);
  for (let p = a; p <= b; p++) {
    const d = await lwCall(ctx, "gotoPage", [p, "page"]);
    if (!d) return { etat: "page_indisponible", message: "MMTE n'a pas répondu (page " + p + ").", rows, total, pages: last, jusqua: p - 1 };
    total = lwTotal(d);
    rows.push(...lwRows(d));
  }
  return { etat: "ok", tab: want, total, pages: last, from: a, to: b, rows };
}

// ---- 1.5 : CVQ (vus à quai) des PTU — lecture seule ----
async function lwSet(ctx, name, value) {
  const r = await get(MMTE + "/livewire/message/" + ctx.comp.fingerprint.name, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": ctx.csrf, "X-Livewire": "true" },
    body: JSON.stringify({ fingerprint: ctx.comp.fingerprint, serverMemo: ctx.comp.serverMemo, updates: [{ type: "syncInput", payload: { id: Math.random().toString(36).slice(2, 6), name, value } }] }),
  });
  if (!r || !r.ok || !/json/.test(r.headers.get("content-type") || "")) return null;
  const j = await r.json();
  const sm = j.serverMemo || {};
  ctx.comp.serverMemo = { ...ctx.comp.serverMemo, ...sm, data: { ...ctx.comp.serverMemo.data, ...(sm.data || {}) } };
  if (j.effects && j.effects.html) ctx.doc = parse(j.effects.html);
  return ctx.doc;
}
const docTotal = (doc) => { const m = clean((doc.body || doc.documentElement || {}).textContent || "").match(/de\s+([\d\s  ]+)\s+r[ée]sultats/); return m ? Number(m[1].replace(/\D/g, "")) : null; };
// Manifestes du CVQ d'un agrément (« RORO TERMINAL », « SOBEMAP »…), au plus `pages` pages de 10
async function mmteCvqManifestes(agrement, pages) {
  const ctx = await lwOpen(MMTE + "/roulant/vuaquai", "roulant-vuaquais-table");
  if (ctx.etat) return ctx;
  const opts = [...ctx.doc.querySelectorAll("select option")].map((o) => ({ value: o.value, label: clean(o.textContent) })).filter((o) => o.value);
  const want = String(agrement || "").toUpperCase();
  const ag = (opts.find((o) => o.value.toUpperCase() === want) || opts.find((o) => o.value.toUpperCase().includes(want) || o.label.toUpperCase().includes(want)) || {}).value;
  if (!ag) return { etat: "ok", agrements: opts, manifestes: [], total: 0 };
  if (!(await lwSet(ctx, "companySelected", ag))) return KO("MMTE n'a pas répondu (choix de l'agrément).");
  // 1.9.1 : la liste n'est pas triée par date ; si le composant le permet, 100 lignes par page et tri par date (sinon tout est lu puis trié ici)
  const keys = Object.keys((ctx.comp.serverMemo && ctx.comp.serverMemo.data) || {});
  const kPer = keys.find((k) => /^per_?page$/i.test(k));
  if (kPer) { const saved = JSON.stringify(ctx.comp.serverMemo); if (!(await lwSet(ctx, kPer, 100))) ctx.comp.serverMemo = JSON.parse(saved); }
  const out = [];
  const grab = (doc) => [...doc.querySelectorAll("table tbody tr")].forEach((tr) => {
    const c = [...tr.cells].map((x) => clean(x.textContent));
    if (c.length < 10 || !/^M\d/.test(c[0])) return;
    const a = tr.querySelector("a[href*='/vuaquai/']");
    const id = a ? (a.getAttribute("href").match(/vuaquai\/(\d+)/) || [])[1] : null;
    out.push({ numero: c[0], navire: c[1], date: c[2].slice(0, 10), consignataire: c[3], nb: Number(c[4]) || 0, vq: Number(c[5]) || 0, ecart: Number(c[6]) || 0, besc: Number(c[7]) || 0, demandes: Number(c[8]) || 0, enleves: Number(c[9]) || 0, mmte_id: id ? Number(id) : null });
  });
  grab(ctx.doc);
  const total = docTotal(ctx.doc) || out.length;
  const per = Math.max(10, out.length);
  const last = Math.min(Math.max(1, Math.ceil(total / per)), Number(pages) || 12);
  for (let p = 2; p <= last; p++) { const d = await lwCall(ctx, "gotoPage", [p, "page"]); if (!d) return { etat: "page_indisponible", message: "MMTE n'a pas répondu (page " + p + ").", agrement: ag, manifestes: out, total }; grab(d); }
  // du plus récent au plus ancien (date d'enregistrement, puis numéro)
  out.sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(y.numero).localeCompare(String(x.numero)));
  return { etat: "ok", agrement: ag, agrements: opts, total, lus: out.length, manifestes: out };
}
// Toutes les lignes d'une liste d'un manifeste : type = cvq (vus à quai), besc, demandes, removed (enlèvements directs)
async function mmteCvqListe(id, type) {
  const t = ["cvq", "besc", "demandes", "removed"].includes(type) ? type : "cvq";
  const ctx = await lwOpen(MMTE + "/roulant/vuaquai/" + Number(id) + "/" + t, "show-vuaquai-tables");
  if (ctx.etat) return ctx;
  const rows = lwRows(ctx.doc).filter((r) => r.CHASSIS);
  const total = docTotal(ctx.doc) || rows.length;
  const last = Math.max(1, Math.ceil(total / 10));
  for (let p = 2; p <= last; p++) { const d = await lwCall(ctx, "gotoPage", [p, "page"]); if (!d) return { etat: "page_indisponible", message: "MMTE n'a pas répondu (page " + p + ").", rows, total }; rows.push(...lwRows(d).filter((r) => r.CHASSIS)); }
  return { etat: "ok", type: t, total, rows };
}

// ---- 1.8 : tous les véhicules d'un manifeste (recherche par numéro dans la page Châssis), avec leur état CVQ ----
async function mmteManifesteChassis(numero, retried) {
  const ctx = await mmteContext(retried);
  if (ctx.etat) return ctx;
  const memo = JSON.parse(JSON.stringify(ctx.comp.serverMemo));
  const c = { csrf: ctx.csrf, comp: { fingerprint: ctx.comp.fingerprint, serverMemo: memo } };
  const post = async (upd) => {
    const r = await get(MMTE + "/livewire/message/chassis-table", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": c.csrf, "X-Livewire": "true" },
      body: JSON.stringify({ fingerprint: c.comp.fingerprint, serverMemo: c.comp.serverMemo, updates: upd }) });
    if (!r || !r.ok || !/json/.test(r.headers.get("content-type") || "")) return null;
    const j = await r.json(); const sm = j.serverMemo || {};
    c.comp.serverMemo = { ...c.comp.serverMemo, ...sm, data: { ...c.comp.serverMemo.data, ...(sm.data || {}) } };
    return parse((j.effects && j.effects.html) || "");
  };
  let d = await post([{ type: "syncInput", payload: { id: "m1", name: "numeroAtp", value: numero } }]);
  if (!d) { if (!retried) return mmteManifesteChassis(numero, true); return KO("MMTE n'a pas répondu à la recherche du manifeste."); }
  const rows = [];
  const grab = (x) => {
    const trs = [...x.querySelectorAll("table tr")];
    const head = trs.find((tr) => /CH[ÂA]SSIS/i.test(tr.textContent) && /MANIFESTE/i.test(tr.textContent));
    const hdr = head ? [...head.cells].map((td) => clean(td.textContent).toUpperCase()) : [];
    const ix = (re) => hdr.findIndex((h) => re.test(h));
    const iM = ix(/MANIFESTE/), iB = ix(/BL/), iC = ix(/CH[ÂA]SSIS/), iE = ix(/ENREGISTREMENT/), iD = ix(/D[ÉE]P[ÔO]T/), iQ = ix(/CVQ/), iS = ix(/BESC/);
    trs.filter((tr) => tr !== head && tr.cells.length > 5).forEach((tr) => {
      const t = (i) => (i >= 0 && tr.cells[i] ? clean(tr.cells[i].textContent) : "");
      if (t(iM) !== numero) return;
      rows.push({ chassis: t(iC), bl: t(iB), enreg: t(iE), depot: t(iD), besc: t(iS), cvq: iQ >= 0 && tr.cells[iQ] ? (clean(tr.cells[iQ].textContent) || svgOuiNon(tr.cells[iQ])) : "" });
    });
  };
  grab(d);
  const total = docTotal(d) || rows.length;
  const pages = Math.min(Math.ceil(total / 50), 80);
  for (let p = 2; p <= pages; p++) { const x = await post([{ type: "callMethod", payload: { id: "p" + p, method: "gotoPage", params: [p, "page"] } }]); if (!x) break; grab(x); }
  return { etat: "ok", numero, total, rows };
}

// ---- 1.9 : copie de la page Châssis (toutes les lignes, 50 par page), pages from..to — lecture seule ----
function chassisRows(x) {
  const trs = [...x.querySelectorAll("table tr")];
  const head = trs.find((tr) => /CH[ÂA]SSIS/i.test(tr.textContent) && /MANIFESTE/i.test(tr.textContent));
  const hdr = head ? [...head.cells].map((td) => clean(td.textContent).toUpperCase()) : [];
  const ix = (re) => hdr.findIndex((h) => re.test(h));
  const iM = ix(/MANIFESTE/), iB = ix(/BL/), iC = ix(/CH[ÂA]SSIS/), iE = ix(/ENREGISTREMENT/), iD = ix(/D[ÉE]P[ÔO]T/), iQ = ix(/CVQ/), iS = ix(/BESC/);
  const out = [];
  trs.filter((tr) => tr !== head && tr.cells.length > 5).forEach((tr) => {
    const t = (i) => (i >= 0 && tr.cells[i] ? clean(tr.cells[i].textContent) : "");
    const ch = t(iC);
    if (!ch || ch.length < 5) return;
    out.push({ chassis: ch, manifeste: t(iM), bl: t(iB), enreg: t(iE), depot: t(iD), besc: t(iS), cvq: iQ >= 0 && tr.cells[iQ] ? (clean(tr.cells[iQ].textContent) || svgOuiNon(tr.cells[iQ])) : "" });
  });
  return out;
}
async function mmteChassisPages(from, to, retried) {
  const ctx = await mmteContext(retried);
  if (ctx.etat) return ctx;
  const c = { csrf: ctx.csrf, comp: { fingerprint: ctx.comp.fingerprint, serverMemo: JSON.parse(JSON.stringify(ctx.comp.serverMemo)) } };
  // Livewire n'envoie pas le HTML quand il n'a pas changé (même page) : on le distingue d'une page vide
  const post = async (upd) => {
    const r = await get(MMTE + "/livewire/message/chassis-table", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/html, application/xhtml+xml", "X-CSRF-TOKEN": c.csrf, "X-Livewire": "true" },
      body: JSON.stringify({ fingerprint: c.comp.fingerprint, serverMemo: c.comp.serverMemo, updates: upd }) });
    if (!r || !r.ok || !/json/.test(r.headers.get("content-type") || "")) return null;
    const j = await r.json(); const sm = j.serverMemo || {};
    c.comp.serverMemo = { ...c.comp.serverMemo, ...sm, data: { ...c.comp.serverMemo.data, ...(sm.data || {}) } };
    const html = j.effects && j.effects.html;
    return html ? parse(html) : "meme";
  };
  if (c.comp.serverMemo.data && c.comp.serverMemo.data.numeroAtp) { const d0 = await post([{ type: "syncInput", payload: { id: "v0", name: "numeroAtp", value: "" } }]); if (!d0) { if (!retried) return mmteChassisPages(from, to, true); return KO("MMTE n'a pas répondu (liste des châssis)."); } }
  const a = Math.max(1, Number(from) || 1), b = Math.max(a, Math.min(Number(to) || a, a + 59));
  const rows = []; let total = null;
  for (let p = a; p <= b; p++) {
    let d = await post([{ type: "callMethod", payload: { id: "p" + p, method: "gotoPage", params: [p, "page"] } }]);
    if (d === "meme") { // page déjà affichée : on relit la page elle-même
      if (p === 1) { const r = await get(MMTE + "/roulant/chassis"); d = r && r.ok ? parse(await r.text()) : null; }
      else { const d2 = await post([{ type: "callMethod", payload: { id: "q" + p, method: "gotoPage", params: [p + 1, "page"] } }]); d = d2 && d2 !== "meme" ? await post([{ type: "callMethod", payload: { id: "r" + p, method: "gotoPage", params: [p, "page"] } }]) : null; if (d === "meme") d = null; }
    }
    if (!d) { if (p === a && !retried) return mmteChassisPages(from, to, true); return { etat: rows.length ? "ok" : "page_indisponible", message: "MMTE n'a pas répondu (page " + p + ").", rows, total, from: a, to: p - 1 }; }
    const t = docTotal(d); if (t) total = t;
    const got = chassisRows(d);
    rows.push(...got);
    if (!got.length) {
      const pages = total ? Math.ceil(total / 50) : null;
      if (pages != null && p > pages) return { etat: "ok", rows, total, pages, from: a, to: p, fin: true };
      return { etat: rows.length ? "ok" : "page_vide", message: `Page ${p} de la liste des châssis vide ou illisible.`, rows, total, from: a, to: p - 1 };
    }
  }
  const pages = total ? Math.ceil(total / 50) : null;
  return { etat: "ok", rows, total, pages, from: a, to: b, fin: pages != null && b >= pages };
}

// ---- 1.7 : tableau de bord MMTE (chiffres) et liste des manifestes — lecture seule, page lue telle quelle ----
async function mmteDashboard() {
  const r = await get(MMTE + "/roulant/dashboard");
  if (!r) return KO("MMTE inaccessible (réseau ou VPN).");
  if (/\/login/.test(new URL(r.url).pathname)) return { ...NC };
  const doc = parse(await r.text());
  if (doc.querySelector("input[type=password]")) return { ...NC };
  const main = doc.querySelector("main") || doc.body;
  // textes de la page dans l'ordre ; un chiffre prend pour libellé le texte qui le précède (« Manifestes reçus 1001 Afficher »)
  const txt = [];
  const walk = (n) => { if (n.nodeType === 3) { const t = clean(n.textContent); if (t) txt.push(t); } else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|SVG)$/i.test(n.nodeName)) n.childNodes.forEach(walk); };
  walk(main);
  const kpis = [], seen = new Set();
  txt.forEach((t, i) => {
    if (!/^\d[\d\s  .]*$/.test(t)) return;
    let j = i - 1;
    while (j >= 0 && (/^(afficher|voir|détails?|details?)$/i.test(txt[j]) || /^\d[\d\s  .]*$/.test(txt[j]))) j--;
    const label = j >= 0 ? txt[j] : "";
    if (label && label.length <= 90 && /[a-zA-Zéè]/.test(label) && !/^(tableau de bo|bienvenue)/i.test(label) && !seen.has(label)) { seen.add(label); kpis.push({ label, valeur: Number(t.replace(/[^\d]/g, "")) }); }
  });
  const liens = [...doc.querySelectorAll("a[href]")].map((a) => ({ texte: clean(a.textContent), href: new URL(a.getAttribute("href"), r.url).href })).filter((l) => l.href.startsWith(MMTE + "/roulant/"));
  return { etat: "ok", kpis: kpis.slice(0, 30), liens: liens.slice(0, 60) };
}
// Liste des manifestes de MMTE (n°, navire, date…), au plus `pages` pages ; page trouvée par le menu (lien « manifeste »)
async function mmteManifestes(pages) {
  const d = await mmteDashboard();
  if (d.etat !== "ok") return d;
  const cands = [...new Set([...d.liens.filter((l) => /manifest/i.test(l.href + " " + l.texte) && !/vuaquai|cvq/i.test(l.href)).map((l) => l.href), MMTE + "/roulant/manifests", MMTE + "/roulant/manifestes"])];
  for (const url of cands) {
    const r = await get(url);
    if (!r || !r.ok) continue;
    const doc = parse(await r.text());
    const csrf = (doc.querySelector("meta[name=csrf-token]") || {}).content;
    const comp = [...doc.querySelectorAll("[wire\\:initial-data]")].map((e) => { try { return JSON.parse(e.getAttribute("wire:initial-data")); } catch (x) { return null; } })
      .find((x) => x && x.fingerprint && /manifest/i.test(x.fingerprint.name));
    if (!csrf || !comp) continue;
    const ctx = { csrf, comp, doc };
    const norm = (row) => {
      const k = (re) => { const key = Object.keys(row).find((x) => re.test(x.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase())); return key ? row[key] : ""; };
      return { numero: k(/MANIFESTE|^N°$|NUMERO/), navire: k(/NAVIRE|VESSEL/), date: k(/DATE/), consignataire: k(/CONSIGNATAIRE/), raw: row };
    };
    const out = lwRows(doc).map(norm).filter((m) => /^M?\d{6,}/.test(m.numero));
    const total = docTotal(doc) || out.length;
    const last = Math.min(Math.max(1, Math.ceil(total / Math.max(1, out.length || 10))), Number(pages) || 150);
    for (let p = 2; p <= last; p++) { const dd = await lwCall(ctx, "gotoPage", [p, "page"]); if (!dd) break; out.push(...lwRows(dd).map(norm).filter((m) => /^M?\d{6,}/.test(m.numero))); }
    return { etat: "ok", url, composant: comp.fingerprint.name, total, manifestes: out };
  }
  return KO("Page des manifestes MMTE non trouvée.");
}

// ---- 1.6 : connexion automatique (poste synchroniseur) avec l'identifiant saisi par l'utilisateur dans les réglages ----
// Formulaire de connexion lu tel quel : champ mot de passe, premier champ texte / e-mail pour l'identifiant, champs cachés conservés.
async function siteLogin(site, user, pass) {
  if (!user || !pass) return { etat: "non_connecte", message: "Identifiant ou mot de passe non renseigné dans les réglages de l'extension." };
  const start = site === "mmte" ? MMTE + "/login" : GUCE + "/list";
  const r = await get(start);
  if (!r) return KO((site === "mmte" ? "MMTE" : "Le GUCE") + " est inaccessible (réseau" + (site === "mmte" ? " ou VPN non connecté" : "") + ").");
  const doc = parse(await r.text());
  const pw = doc.querySelector("input[type=password]");
  if (!pw) { mmteCtx = null; guceCtx = null; return site === "mmte" ? mmteStatus() : guceStatus(); }
  const form = pw.closest("form") || doc.querySelector("form");
  const fd = new URLSearchParams();
  let userSet = false;
  [...form.querySelectorAll("input, select")].forEach((i) => {
    const n = i.getAttribute("name"); if (!n) return;
    const t = (i.getAttribute("type") || "text").toLowerCase();
    if (t === "password") fd.set(n, pass);
    else if (!userSet && ["text", "email"].includes(t)) { fd.set(n, user); userSet = true; }
    else if (t === "checkbox" || t === "radio") { if (i.hasAttribute("checked") || /remember/i.test(n)) fd.set(n, i.getAttribute("value") || "on"); }
    else if (t !== "submit" && t !== "button" && t !== "image") fd.set(n, i.value || i.getAttribute("value") || "");
  });
  const action = new URL(form.getAttribute("action") || r.url, r.url).href;
  const csrf = (doc.querySelector("meta[name=csrf-token]") || {}).content;
  const res = await get(action, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(csrf ? { "X-CSRF-TOKEN": csrf } : {}) }, body: fd.toString() });
  mmteCtx = null; guceCtx = null;
  if (!res) return KO("Pas de réponse à la connexion.");
  const st = site === "mmte" ? await mmteStatus() : await guceStatus();
  return st.etat === "connecte" ? st : { etat: "non_connecte", message: "Connexion refusée : vérifiez l'identifiant et le mot de passe dans les réglages de l'extension." };
}

// Vérification de connexion (assistant d'installation) : la page de recherche s'ouvre-t-elle avec la session ?
async function mmteStatus() { const c = await mmteContext(true); return c.etat ? c : { etat: "connecte" }; }
async function guceStatus() { const c = await guceContext(true); return c.etat ? c : { etat: "connecte" }; }
self.BCL = { mmteSearch, guceSearch, mmteStatus, guceStatus, mmteRegistres, mmteRegistreTotaux, mmteRegistrePages, mmteCvqManifestes, mmteCvqListe, siteLogin, mmteDashboard, mmteManifestes, mmteManifesteChassis, mmteChassisPages };
})();
