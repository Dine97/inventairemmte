// ---- 1.6 : poste synchroniseur ----
// Chargé par background.js. Lectures programmées (5 h complète, 14 h rapide, dimanche : contrôles des parcs), file d'attente
// traitée en continu, connexion automatique à MMTE et au GUCE. Lecture seule : rien n'est écrit dans MMTE ni dans le GUCE.
// Les identifiants restent dans chrome.storage.local de ce poste ; seul le résultat des lectures est envoyé à l'application.
const SYNC_API = "https://hrxldrhfqyxyzsetlamc.supabase.co/functions/v1/stock-api";
const SYNC_DEF = { enabled: true, h1: "05:00", h2: "14:00", backfill: 300, fond: "nuit", fondDebut: "19:00", fondFin: "07:00" };
let syncRunning = null; // { kind, step, done, total, started }

async function syncCfg() {
  const o = await chrome.storage.local.get(["synccfg", "synckey", "syncstate"]);
  return { cfg: { ...SYNC_DEF, ...(o.synccfg || {}) }, key: o.synckey || "", state: o.syncstate || {} };
}
async function syncSaveState(patch) {
  const { state } = await syncCfg();
  await chrome.storage.local.set({ syncstate: { ...state, ...patch } });
}
async function syncApi(action, params, key) {
  const k = key || (await syncCfg()).key;
  if (!k) throw new Error("Poste non désigné comme poste synchroniseur.");
  const r = await withTimeout(fetch(SYNC_API, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ action, sync_key: k, params: params || {} }) }), 200000);
  const j = await r.json().catch(() => ({}));
  if (!j.ok) {
    if (j.error === "CLE_POSTE_INVALIDE") alerteCle().catch(() => {});
    throw new Error(j.error || "Erreur du serveur (" + r.status + ")");
  }
  return j.data;
}
async function off(fn, args, t) { return offJob(fn, args, t); }
// 1.9.9 : clé du poste refusée par le serveur → une seule notification Windows par jour
async function alerteCle() {
  const today = new Date().toISOString().slice(0, 10), { state } = await syncCfg();
  if (state.alerteCle === today) return;
  await syncSaveState({ alerteCle: today });
  if (chrome.notifications) chrome.notifications.create("bc-cle", { type: "basic", iconUrl: "icone128.png", title: "Synchronisation arrêtée", message: "Ce poste n'est plus reconnu comme poste synchroniseur. Ouvrez l'outil (Synchronisation › Poste synchroniseur) pour le désigner à nouveau.", priority: 2 });
}
// session ouverte, sinon connexion automatique avec les identifiants des réglages
async function syncSession(site, cfg) {
  const st = await off(site === "mmte" ? "mmteStatus" : "guceStatus", [], 40000).catch((e) => ({ etat: "erreur", message: String(e.message || e) }));
  if (st.etat === "connecte") return { ok: true, msg: "session déjà ouverte" };
  if (!cfg[site + "User"] || !cfg[site + "Pass"]) return { ok: false, msg: st.etat === "page_indisponible" ? (st.message || "inaccessible") : "non connecté et identifiants non renseignés" };
  const r = await off("siteLogin", [site, cfg[site + "User"], cfg[site + "Pass"]], 60000).catch((e) => ({ etat: "erreur", message: String(e.message || e) }));
  return r.etat === "connecte" ? { ok: true, msg: "connexion automatique réussie" } : { ok: false, msg: r.message || r.etat };
}
const ddmmIso = (s) => { const m = String(s || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const isoDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// CVQ des PTU (même logique que l'écran PTU de l'application)
// 1.9.3 : lecture d'un manifeste en trois passes, pour voir vite les châssis :
//  A) page Châssis de MMTE recherchée par n° de manifeste (50 par page) : vus à quai (CVQ Oui) et écart (CVQ Non) ;
//  B) demandes soumises et enlèvements directs (sorties du PTU) ;
//  C) détail du CVQ (description, date et poids) — 10 par page, le plus long, fait en dernier.
// Drapeaux dans mmte_totaux : partiel (A ou B pas faits), rapide (A fait), sans_detail (C pas fait).
const frIso = (x) => { const m = String(x || "").toLowerCase().match(/^(\d{1,2})\s+([a-zéû]+)\s+(\d{4})/); const M = { janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12 }; return m && M[m[2]] ? `${m[3]}-${String(M[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
const cvqTot = (m) => ({ nb: m.nb, vq: m.vq, ecart: m.ecart, besc: m.besc, demandes: m.demandes, enleves: m.enleves });
const cvqNeeds = (m, prev) => {
  const t = (prev && prev.mmte_totaux) || {}, part = !prev || !!t.partiel, chg = t.nb !== m.nb || t.vq !== m.vq || t.ecart !== m.ecart;
  return { m, prev, part,
    needA: (m.vq > 0 || m.ecart > 0) && ((part && !t.rapide) || chg || (m.ecart > 0 && !Array.isArray(prev && prev.ecarts))),
    needB: (m.demandes > 0 || m.enleves > 0) && (part || t.demandes !== m.demandes || t.enleves !== m.enleves),
    needC: m.vq > 0 && (part || !!t.sans_detail || t.vq !== m.vq),
    needTot: part || chg || t.demandes !== m.demandes || t.enleves !== m.enleves };
};
async function syncCvq(start, log, sum, opts = {}) {
  const state = (await syncApi("ptu_cvq_state")) || [];
  sum.cvq = { manifestes: 0, entrees: 0, demandes: 0, enleves: 0, erreurs: 0 };
  const travail = [];
  const save = async (p, m, extra) => {
    const res = await syncApi("ptu_cvq_save", { items: [{ ptu_id: p.id, numero: m.numero, navire: m.navire, date: m.date, mmte_id: m.mmte_id, cvq: [], demandes: [], enleves: [], ...extra }] });
    const r0 = (res || [])[0] || {}; if (r0.erreur) throw new Error(r0.erreur);
    sum.cvq.entrees += r0.entrees || 0; sum.cvq.demandes += r0.demandes || 0; sum.cvq.enleves += r0.enleves || 0;
  };
  // 0) pour chaque PTU : liste complète du CVQ (pas triée dans MMTE), 10 derniers manifestes, en-têtes enregistrés tout de suite
  for (const p of start.ptus || []) {
    const ag = /RORO|RTB/i.test(p.name) ? "RORO" : /MANUTENTION|SOBEMAP/i.test(p.name) ? "SOBEMAP" : p.name;
    syncRunning.step = `CVQ ${p.name} · liste des manifestes`;
    const r = await off("mmteCvqManifestes", [ag, 400], 1200000);
    if (r.etat !== "ok" && !(r.manifestes && r.manifestes.length)) { log(`CVQ ${p.name} : ${r.message || r.etat}`); continue; }
    if (r.etat !== "ok") log(`CVQ ${p.name} : liste incomplète (${r.message || r.etat})`);
    const derniers = (r.manifestes || []).filter((m) => m.mmte_id).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.numero).localeCompare(String(a.numero))).slice(0, 10);
    log(`CVQ ${p.name} : ${(r.manifestes || []).length} manifeste(s) lus sur ${r.total}, 10 derniers : ${derniers.map((m) => m.numero + " (" + m.date + ")").join(", ")}`);
    for (const m of derniers) {
      let prev = state.find((s) => s.ptu_id === p.id && s.numero === m.numero);
      if (!prev) { try { await save(p, m, { initial: true, totaux: { ...cvqTot(m), partiel: true } }); } catch (e) { log(`CVQ ${m.numero} : ${e.message || e}`); } prev = { mmte_totaux: { partiel: true } }; }
      const x = cvqNeeds(m, prev); x.p = p; x.t = prev.mmte_totaux || {};
      if (x.needA || x.needB || x.needC || x.needTot) travail.push(x);
    }
  }
  travail.sort((a, b) => String(b.m.date).localeCompare(String(a.m.date)));
  const step = async (x, nom, f) => { syncRunning.step = `CVQ ${x.p.name} · ${x.m.numero} · ${nom}`; try { await f(); return true; } catch (e) { sum.cvq.erreurs++; log(`CVQ ${x.p.name} · ${x.m.numero} (${nom}) : ${e.message || e}`); return false; } };
  // A) châssis vus à quai et en écart (page Châssis, rapide)
  for (const x of travail.filter((x) => x.needA)) {
    await step(x, "châssis", async () => {
      const e = await off("mmteManifesteChassis", [x.m.numero], 900000);
      if (e.etat !== "ok") throw new Error(e.message || e.etat);
      const oui = e.rows.filter((r) => r.cvq === "Oui"), non = e.rows.filter((r) => r.cvq === "Non");
      const cvq = oui.map((r) => ({ chassis: r.chassis, besc: r.besc || "", description: "", poids: "", date: frIso(r.enreg) }));
      const ecarts = non.map((r) => ({ chassis: r.chassis, bl: r.bl, besc: r.besc, enreg: r.enreg, depot: r.depot }));
      const parts = []; for (let i = 0; i < cvq.length; i += 400) parts.push(cvq.slice(i, i + 400)); if (!parts.length) parts.push([]);
      for (let i = 0; i < parts.length; i++) { const last = i === parts.length - 1; await save(x.p, x.m, { initial: x.part, cvq: parts[i], totaux: last ? { ...cvqTot(x.m), partiel: x.needB || (x.part && !!(x.m.demandes || x.m.enleves)), rapide: true, sans_detail: true } : null, ...(last ? { ecarts } : {}) }); }
      x.t = { ...x.t, rapide: true };
    });
  }
  // B) sorties du PTU : demandes soumises et enlèvements directs
  for (const x of travail.filter((x) => x.needB)) {
    await step(x, "demandes", async () => {
      const L = async (t) => { const d = await off("mmteCvqListe", [x.m.mmte_id, t], 1500000); if (d.etat !== "ok") throw new Error(`${t} : ${d.message || d.etat}`); return d.rows.map((r) => r.CHASSIS); };
      const dem = x.m.demandes > 0 ? await L("demandes") : [], enl = x.m.enleves > 0 ? await L("removed") : [];
      await save(x.p, x.m, { initial: x.part, demandes: dem, enleves: enl, totaux: { ...cvqTot(x.m), sans_detail: x.m.vq > 0 } });
    });
  }
  // totaux seuls (rien à lire)
  for (const x of travail.filter((x) => !x.needA && !x.needB && !x.needC && x.needTot)) await step(x, "totaux", () => save(x.p, x.m, { totaux: cvqTot(x.m) }));
  // C) détail du CVQ (description, date, poids), en dernier — 1.9.6 : seulement à la complète, 30 minutes au plus (le reste à la suivante)
  const tC = Date.now();
  for (const x of travail.filter((x) => x.needC && opts.detail)) {
    if (Date.now() - tC > (opts.budgetC || 30 * 60e3) || (syncRunning && syncRunning.interrompre)) { log("Détail du CVQ : la suite à la prochaine synchronisation complète"); break; }
    const ok = await step(x, "détail CVQ", async () => {
      const d = await off("mmteCvqListe", [x.m.mmte_id, "cvq"], 1800000);
      if (d.etat !== "ok") throw new Error(d.message || d.etat);
      const cvq = d.rows.map((r) => ({ chassis: r.CHASSIS, besc: r.BESC || "", description: r.DESCRIPTION || "", poids: r.POIDS || "", date: ddmmIso(r["Date opération CVQ"]) }));
      for (let i = 0; i < Math.max(1, cvq.length); i += 400) await save(x.p, x.m, { cvq: cvq.slice(i, i + 400), totaux: i + 400 >= cvq.length ? cvqTot(x.m) : null });
    });
    if (ok) sum.cvq.manifestes++;
  }
  log(`CVQ : ${travail.length} manifeste(s) à mettre à jour, ${sum.cvq.entrees} entrée(s) au PTU, ${sum.cvq.demandes} départ(s) avec demande, ${sum.cvq.enleves} enlèvement(s) direct(s)${sum.cvq.erreurs ? `, ${sum.cvq.erreurs} étape(s) en erreur` : ""}`);
}
// Registres : liste relue chaque semaine, totaux des registres reliés à un parc
async function syncRegistres(start, log, sum) {
  const regs = start.registres || [];
  const old = !regs.length || Date.now() - Math.max(...regs.map((r) => Date.parse(r.vu_at) || 0)) > 7 * 864e5;
  if (old) {
    const d = await off("mmteRegistres", [], 200000);
    if (d.etat === "ok") { await syncApi("mmte_registres_save", { registres: d.registres.map((r) => ({ ...r, parc_id: null })) }); log(`Registres : liste relue (${d.registres.length})`); }
  }
  let n = 0, buf = [];
  for (const [ix, r] of regs.entries()) {
    syncRunning.step = `Totaux du registre ${r.company_name} (${ix + 1}/${regs.length})`;
    const t = await off("mmteRegistreTotaux", [r, ["entrees", "attente_entree", "attente_sortie", "sorties", "transferees", "a_regulariser"]], 120000).catch(() => null);
    if (t && t.etat === "ok") { buf.push({ company_id: r.company_id, totaux: t.totaux }); n++; }
    if (buf.length >= 5) { await syncApi("mmte_totaux_save", { items: buf }); buf = []; }
  }
  if (buf.length) await syncApi("mmte_totaux_save", { items: buf });
  sum.registres = n;
  log(`Registres : totaux de ${n} registre(s) sur ${regs.length}`);
}
// 1.7 : chiffres du tableau de bord MMTE (à chaque synchronisation) et liste des manifestes MMTE (chaque semaine)
async function syncMmteInfos(state, log, sum) {
  const d = await off("mmteDashboard", [], 60000);
  if (d.etat === "ok" && d.kpis.length) { await syncApi("mmte_kpis_save", { items: d.kpis }); log(`Tableau de bord MMTE : ${d.kpis.map((k) => `${k.label} ${k.valeur}`).join(" · ")}`); sum.kpis = d.kpis.length; }
  else log("Tableau de bord MMTE : " + (d.message || d.etat || "aucun chiffre lu"));
  const days = state.days || {};
  if (days.manifestes && Date.now() - Date.parse(days.manifestes) < 6 * 864e5) return;
  syncRunning.step = "Liste des manifestes MMTE";
  const m = await off("mmteManifestes", [150], 900000);
  if (m.etat !== "ok") { log("Manifestes MMTE : " + (m.message || m.etat)); return; }
  for (let i = 0; i < m.manifestes.length; i += 500) await syncApi("mmte_manifestes_save", { items: m.manifestes.slice(i, i + 500).map((x) => ({ numero: x.numero, navire: x.navire, date: x.date, consignataire: x.consignataire })) });
  sum.manifestes = m.manifestes.length;
  log(`Manifestes MMTE : ${m.manifestes.length} lus sur ${m.total}`);
  await syncSaveState({ days: { ...days, manifestes: new Date().toISOString() } });
}

// File d'attente : châssis recherchés, imports, CVQ, puis rattrapage (fiches MMTE manquantes)
async function syncQueue(ses, log, sum, opt) {
  const t0 = Date.now();
  sum.fiches = sum.fiches || { mmte: 0, guce: 0, completes: 0 };
  let backfillLeft = opt.backfill || 0;
  let lastTry = Date.now(), vide = false;
  for (;;) {
    if (!ses.mmte && Date.now() - lastTry > 5 * 60e3) { lastTry = Date.now(); const r = await syncSession("mmte", opt.cfg); if (r.ok) { ses.mmte = true; log("MMTE de nouveau accessible : " + r.msg); } }
    if (Date.now() - t0 > opt.budget) { if (!opt.quiet) log("File d'attente : temps imparti atteint, la suite au prochain passage"); break; }
    if (syncRunning && syncRunning.interrompre) break;
    const items = await syncApi("sync_next", { limit: 20, backfill: backfillLeft > 0, mmte: ses.mmte, guce: ses.guce });
    if (!items || !items.length) { vide = true; break; }
    const results = [];
    for (const it of items) {
      syncRunning.step = `Fiche ${it.chassis}`;
      const r = { chassis: it.chassis, want_mmte: it.want_mmte, want_guce: it.want_guce };
      if (it.want_mmte) r.mmte = await off("mmteSearch", [it.chassis], 60000).catch((e) => ({ etat: "erreur", message: String(e.message || e) }));
      if (it.want_guce) r.guce = await off("guceSearch", [it.chassis], 60000).catch((e) => ({ etat: "erreur", message: String(e.message || e) }));
      if (r.mmte && r.mmte.etat === "non_connecte") ses.mmte = (await syncSession("mmte", opt.cfg)).ok;
      if (r.guce && r.guce.etat === "non_connecte") ses.guce = (await syncSession("guce", opt.cfg)).ok;
      results.push(r);
      if (it.reason === "rattrapage") backfillLeft--;
      syncRunning.done++;
    }
    const rep = await syncApi("sync_report", { results });
    sum.fiches.mmte += rep.mmte || 0; sum.fiches.guce += rep.guce || 0; sum.fiches.completes += rep.completes || 0;
    if (!ses.mmte && !ses.guce) { log("File d'attente : plus aucune session ouverte"); break; }
  }
  if (!opt.quiet && (sum.fiches.mmte || sum.fiches.guce)) log(`Fiches : ${sum.fiches.mmte} MMTE, ${sum.fiches.guce} GUCE, ${sum.fiches.completes} champ(s) complété(s)`);
  return { vide };
}
// 1.9 : copie de la page Châssis de MMTE — d'abord la copie complète (reprise là où elle s'est arrêtée), ensuite chaque fois
// les premières pages jusqu'à ne plus trouver de châssis nouveau. Lecture seule de MMTE.
async function syncChassisCopie(log, sum, budget, opt = {}) {
  const t0 = Date.now();
  let prog = ((await syncApi("sync_progress_get", { key: "chassis" })) || {}).value || {};
  if (prog.v !== 2) prog = { v: 2 }; // 1.9.4 : la passe des versions 1.9.0–1.9.3 s'arrêtait à tort à la page 1 (« terminée » sans rien copier) : on recommence
  sum.copie = sum.copie || { lignes: 0, nouveaux: 0, pages: 0 };
  const send = async (rows) => { for (let i = 0; i < rows.length; i += 500) { const r = await syncApi("mmte_chassis_save", { rows: rows.slice(i, i + 500) }); sum.copie.lignes += r.lignes || 0; sum.copie.nouveaux += r.nouveaux || 0; } };
  // 1) nouveautés : premières pages, 4 par 4, tant qu'on trouve des châssis nouveaux (copie complète déjà faite)
  if (prog.complete_at && !opt.sansNouveautes) {
    for (let a = 1; a <= 40 && Date.now() - t0 < budget; a += 4) {
      syncRunning.step = `Copie châssis · nouveautés page ${a}`;
      const d = await off("mmteChassisPages", [a, a + 3], 200000);
      if (d.etat !== "ok") { log("Copie châssis : " + (d.message || d.etat)); return { complete: false, erreur: true }; }
      const before = sum.copie.nouveaux; await send(d.rows); sum.copie.pages += d.rows.length ? (d.to - d.from + 1) : 0;
      if (sum.copie.nouveaux === before || d.fin) break;
    }
  }
  // 2) copie complète (ou nouvelle passe tous les 30 jours) : 20 pages à la fois
  let erreur = false;
  const stale = !prog.complete_at || Date.now() - Date.parse(prog.complete_at) > 30 * 864e5;
  if (stale) {
    let next = Number(prog.next) || 1; const passe = prog.passe || new Date().toISOString();
    while (Date.now() - t0 < budget && !(syncRunning && syncRunning.interrompre)) {
      syncRunning.step = `Copie châssis · page ${next}${prog.pages ? " / " + prog.pages : ""}`;
      const d = await off("mmteChassisPages", [next, next + 19], 300000);
      if (d.etat !== "ok" && !(d.rows && d.rows.length)) { log("Copie châssis : " + (d.message || d.etat)); erreur = true; break; }
      await send(d.rows); sum.copie.pages += d.to - d.from + 1;
      next = d.to + 1;
      Object.assign(prog, { v: 2, next, total: d.total || prog.total, pages: d.pages || prog.pages, passe });
      if (d.fin) { Object.assign(prog, { v: 2, next: 1, complete_at: new Date().toISOString(), passe: null }); await syncApi("sync_progress_set", { key: "chassis", value: prog }); log(`Copie châssis : copie complète terminée (${prog.total || "?"} lignes dans MMTE)`); break; }
      await syncApi("sync_progress_set", { key: "chassis", value: prog });
      if (d.etat !== "ok") { erreur = true; break; }
    }
  }
  if (sum.copie.lignes && !opt.quiet) log(`Copie châssis : ${sum.copie.lignes} ligne(s) lue(s), ${sum.copie.nouveaux} nouvelle(s)${stale ? `, page ${prog.next || 1}/${prog.pages || "?"}` : ""}`);
  return true;
  return { complete: !!prog.complete_at && Date.now() - Date.parse(prog.complete_at) < 30 * 864e5, erreur };
}
// 1.9 : copie complète des registres reliés à un parc (onglet Entrées), refaite si le total a changé ou tous les 7 jours
const regChassis = (v) => String(v || "").toUpperCase().replace(/^NON-D[ÉE]BARQU[ÉE]-/, "").replace(/[^A-Z0-9]/g, "");
async function syncRegistresCopie(start, log, sum, budget) {
  const t0 = Date.now(); sum.registresCopies = 0;
  for (const co of (start.registres || []).filter((r) => r.parc_id)) {
    if (Date.now() - t0 > budget) { log("Copie des registres : temps imparti atteint, la suite au prochain passage"); break; }
    const key = "reg:" + co.company_id;
    const prog = ((await syncApi("sync_progress_get", { key })) || {}).value || {};
    syncRunning.step = `Copie registre ${co.company_name}`;
    const first = await off("mmteRegistrePages", [co, "entrees", 1, 1, ""], 90000);
    if (first.etat !== "ok") { log(`Copie registre ${co.company_name} : ${first.message || first.etat}`); continue; }
    if (prog.at && prog.total === first.total && Date.now() - Date.parse(prog.at) < 7 * 864e5) continue;
    const token = new Date().toISOString();
    const map = (rows) => rows.map((r) => ({ chassis: regChassis(r["N° CHÂSSIS"]), bl: r["N° NUMÉRO BL"] || r["N° BL"] || "", enreg: r["DATE D'ENREGISTREMENT"] || "", depot: r["DATE DÉPÔT"] || "", jours: String(r["NOMBRE DE JOURS"] || r["JOURS"] || "").replace(/\D/g, ""), prorogation: "", besc: r["BESC"] || "", statut: r["STATUT"] || "" })).filter((r) => r.chassis.length >= 6);
    let ok = true;
    await syncApi("mmte_registre_copie_save", { company_id: co.company_id, token, rows: map(first.rows), fin: first.pages <= 1 });
    for (let a = 2; a <= first.pages; a += 15) {
      syncRunning.step = `Copie registre ${co.company_name} · page ${a}/${first.pages}`;
      const b = Math.min(first.pages, a + 14);
      const d = await off("mmteRegistrePages", [co, "entrees", a, b, ""], 170000);
      if (d.etat !== "ok") { ok = false; log(`Copie registre ${co.company_name} : ${d.message || d.etat} (page ${a})`); break; }
      await syncApi("mmte_registre_copie_save", { company_id: co.company_id, token, rows: map(d.rows), fin: b >= first.pages });
    }
    if (ok) { await syncApi("sync_progress_set", { key, value: { at: token, total: first.total } }); sum.registresCopies++; }
  }
  if (sum.registresCopies) log(`Copie des registres : ${sum.registresCopies} registre(s) recopié(s) en entier`);
}
// Dimanche : contrôle complet de chaque parc avec son registre (onglet Entrées), enregistré dans l'historique des contrôles
async function syncControles(start, log, sum) {
  const parcs = {}; (start.parcs || []).forEach((p) => (parcs[p.id] = p.name));
  const byParc = {}; (start.registres || []).forEach((r) => { if (r.parc_id) (byParc[r.parc_id] = byParc[r.parc_id] || []).push(r); });
  sum.controles = 0;
  for (const [pid, regs] of Object.entries(byParc)) {
    const name = parcs[pid]; if (!name || regs.length !== 1) continue;
    const co = regs[0]; const all = new Map();
    syncRunning.step = `Contrôle ${name}`;
    const cp = await syncApi("mmte_registre_copie", { company_id: co.company_id }).catch(() => null);
    if (cp && cp.rows && cp.rows.length && cp.vu_at && Date.now() - Date.parse(cp.vu_at) < 2 * 864e5) {
      cp.rows.forEach((r) => all.set(r.chassis, { "N° CHÂSSIS": r.chassis, "DATE DÉPÔT": r.depot, "DATE D'ENREGISTREMENT": r.enreg, "N° NUMÉRO BL": r.bl, BESC: r.besc }));
    } else {
    const first = await off("mmteRegistrePages", [co, "entrees", 1, 1, ""], 90000);
    if (first.etat !== "ok") { log(`Contrôle ${name} : ${first.message || first.etat}`); continue; }
    const add = (rows) => rows.forEach((r) => { const c = String(r["N° CHÂSSIS"] || "").toUpperCase().replace(/^NON-D[ÉE]BARQU[ÉE]-/, "").replace(/[^A-Z0-9]/g, ""); if (c.length >= 6) all.set(c, r); });
    add(first.rows);
    for (let a = 2; a <= first.pages; a += 15) { const d = await off("mmteRegistrePages", [co, "entrees", a, Math.min(first.pages, a + 14), ""], 170000); if (d.etat !== "ok") break; add(d.rows); }
    }
    const frd = (x) => { const m = String(x || "").toLowerCase().match(/^(\d{1,2})\s+([a-zéû]+)\s+(\d{4})/); const M = { janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12 }; return m && M[m[2]] ? `${m[3]}-${String(M[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
    const rows = [...all.entries()].map(([c, r]) => ({ chassis: c, depot: frd(r["DATE DÉPÔT"]), entry: null, registred: frd(r["DATE D'ENREGISTREMENT"]), data: { bl: r["N° NUMÉRO BL"] || "", besc: r["BESC"] || "", navire: "", manifeste: "", description: "" } }));
    await syncApi("mmte_sync", { rows, parc_names: [name], tous: false, source: `Registre MMTE « ${co.company_name} » — synchronisation du ${new Date().toLocaleString("fr-FR")}` });
    sum.controles++;
  }
  log(`Contrôles complets : ${sum.controles} parc(s)`);
}

let syncKeep = null;
// 1.9.5 : lecture de fond — file d'attente (avec tous les véhicules jamais lus) et copie de la page Châssis, par tranches de
// 5 minutes en alternance (une recherche faite entre-temps passe vite). Durée choisie : un temps donné, « jusqu'à ce que tout soit
// lu », « sans fin » (jusqu'à l'arrêt), ou la plage de lecture de fond (la nuit par défaut). Elle laisse la place aux
// synchronisations de 05:00 et 14:00, puis reprend (le temps restant est gardé).
const hmNow = () => new Date().toTimeString().slice(0, 5);
const dansPlage = (a, b, hm = hmNow()) => (a <= b ? hm >= a && hm < b : hm >= a || hm < b);
async function syncPlanifieeDue(kind) {
  const { cfg, state } = await syncCfg();
  const hm = hmNow(), today = isoDay(new Date()), d = state.days || {};
  if (!cfg.enabled) return null;
  if (kind !== "complete" && hm >= cfg.h1 && d.complete !== today) return "complete";
  if (kind !== "rapide" && hm >= cfg.h2 && d.rapide !== today && (kind !== "complete" || d.complete === today)) return "rapide";
  return null;
}
const MODE_TXT = { duree: "durée choisie", tout: "jusqu'à ce que tout soit lu", sansfin: "sans fin, jusqu'à l'arrêt", fenetre: "lecture de fond" };
async function syncJusquauBout(kind, ses, log, sum, cfg, mode, quoi = { fiches: true, copie: true }) {
  let nouveautesFaites = false, tours = 0, raison = "", attente = 0;
  sum.fiches = sum.fiches || { mmte: 0, guce: 0, completes: 0 };
  syncRunning.mode = mode;
  for (;;) {
    const it = syncRunning.interrompre;
    if (it === "stop") { raison = "arrêtée à votre demande"; break; }
    if (it) { raison = "synchronisation demandée"; break; }
    if (mode.type === "duree" && Date.now() >= mode.fin) { raison = "durée choisie écoulée"; break; }
    if (mode.type === "fenetre" && !dansPlage(cfg.fondDebut, cfg.fondFin)) { raison = "fin de la plage de lecture de fond"; break; }
    const due = await syncPlanifieeDue(kind);
    if (due) { raison = `synchronisation de ${due === "complete" ? cfg.h1 : cfg.h2}`; syncRunning.interrompre = due; syncRunning.reprise = mode; break; }
    if (!ses.mmte || !ses.guce) { const m = !ses.mmte ? await syncSession("mmte", cfg) : { ok: true }, g = !ses.guce ? await syncSession("guce", cfg) : { ok: true }; if (!ses.mmte && m.ok) ses.mmte = true; if (!ses.guce && g.ok) ses.guce = true; }
    if (!ses.mmte && !ses.guce) { if (mode.type === "sansfin" || mode.type === "duree") { syncRunning.step = "MMTE et GUCE inaccessibles · nouvel essai dans 5 min"; await new Promise((r) => setTimeout(r, 5 * 60e3)); continue; } raison = "MMTE et GUCE inaccessibles"; break; }
    tours++;
    // 1.9.8 : seulement les catégories demandées (fiches véhicules, copie de la page Châssis)
    const q = quoi.fiches ? await syncQueue(ses, log, sum, { cfg, backfill: 1e9, budget: 5 * 60e3, quiet: true }) : { vide: true };
    let c = { complete: !ses.mmte || !quoi.copie, erreur: false };
    // 1.9.9 : le jour, tout le temps va aux fiches ; la copie de la page Châssis se fait la nuit (22 h – 6 h) ou quand la file est vide
    const hNow = new Date().getHours(), nuit = hNow >= 22 || hNow < 6;
    const copieMaintenant = !quoi.fiches || nuit || q.vide;
    if (quoi.copie && ses.mmte && !copieMaintenant) c = { complete: false, erreur: false, differee: true };
    if (quoi.copie && ses.mmte && copieMaintenant && !syncRunning.interrompre) { try { c = await syncChassisCopie(log, sum, 5 * 60e3, { sansNouveautes: nouveautesFaites, quiet: true }); nouveautesFaites = true; } catch (e) { c = { complete: false, erreur: true }; } }
    syncRunning.reste = { file: !q.vide, copie: !c.complete };
    if (q.vide && c.complete) {
      if (mode.type === "sansfin" || mode.type === "duree") { // tout est lu : on attend les nouveautés (recherches, imports, nouveaux châssis)
        syncRunning.step = "Tout est lu · en attente de nouveaux châssis"; attente++;
        for (let k = 0; k < 30 && !syncRunning.interrompre && !(mode.type === "duree" && Date.now() >= mode.fin); k++) await new Promise((r) => setTimeout(r, 10e3));
        if (attente % 6 === 0) nouveautesFaites = false; // relire les premières pages de la page Châssis toutes les 30 min
        continue;
      }
      raison = "tout est lu"; break;
    }
    if (q.vide && c.erreur) { syncRunning.step = "MMTE ne répond pas pour la copie · nouvel essai dans 5 min"; await new Promise((r) => setTimeout(r, 5 * 60e3)); ses.mmte = (await syncSession("mmte", cfg)).ok; }
  }
  const f = sum.fiches, cp = sum.copie || { lignes: 0, nouveaux: 0 };
  if (tours) log(`Lecture (${MODE_TXT[mode.type]}) : ${f.mmte} fiche(s) MMTE, ${f.guce} GUCE, copie ${cp.lignes} ligne(s) (${cp.nouveaux} nouvelle(s)) — arrêt : ${raison}`);
  return raison;
}
async function syncRun(kind, opts = {}) {
  if (syncRunning) return { ok: false, message: "Une synchronisation est déjà en cours." };
  const { cfg, key } = await syncCfg();
  if (!key) return { ok: false, message: "Poste non désigné comme poste synchroniseur." };
  // 1.9.8 : catégories choisies (cvq, registres, mmte, copie, fiches) ; sans choix : tout
  const P = Array.isArray(opts.parts) && opts.parts.length ? new Set(opts.parts) : null, has = (k) => !P || P.has(k);
  syncRunning = { kind, step: "démarrage", done: 0, started: new Date().toISOString(), phase: "connexion", parts: P ? [...P] : null };
  // mode de la lecture de fond : choisi au clic, repris après une synchronisation planifiée, ou plage de nuit
  const st0 = (await syncCfg()).state;
  let mode = opts.mode || null;
  if (!mode && st0.reprise && (st0.reprise.type !== "duree" || st0.reprise.fin > Date.now())) mode = st0.reprise;
  if (!mode && cfg.fond === "toujours") mode = { type: "tout" };
  if (!mode && cfg.fond === "nuit" && dansPlage(cfg.fondDebut, cfg.fondFin)) mode = { type: "fenetre" };
  if (st0.reprise) await syncSaveState({ reprise: null });
  clearInterval(syncKeep); syncKeep = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}); }, 20000);
  const lines = []; const log = (t) => { lines.push(`${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} ${t}`); };
  const sum = {}; let status = "ok"; let start = null; let mmteLu = false; let raisonFond = "";
  syncRunning.sum = sum; syncRunning.vuAt = Date.now(); syncRunning.sig = "";
  // 1.9.7 : journal et résumé envoyés pendant la synchronisation (toutes les 30 s), pas seulement à la fin
  let progT = null;
  const progress = () => { if (start && start.run_id) syncApi("sync_run_progress", { run_id: start.run_id, summary: sum, log: lines }).catch(() => {}); };
  if (kind !== "continu") progT = setInterval(progress, 30000);
  try {
    start = await syncApi("sync_run_start", { kind, version: chrome.runtime.getManifest().version });
    const m = await syncSession("mmte", cfg); log(`MMTE : ${m.msg}`);
    const g = await syncSession("guce", cfg); log(`GUCE : ${g.msg}`);
    const ses = { mmte: m.ok, guce: g.ok };
    syncRunning.ses = { mmte: m.ok, guce: g.ok, mmteMsg: m.ok ? "" : m.msg, guceMsg: g.ok ? "" : g.msg };
    progress();
    // MMTE refusé (mot de passe changé ou expiré ?) : message Windows tout de suite
    if (!m.ok && kind !== "continu" && /refus|identifiant|mot de passe/i.test(m.msg || "")) { try { chrome.notifications.create("bc-mmte-" + Date.now(), { type: "basic", iconUrl: "icone128.png", title: "MMTE refuse la connexion", message: "Vérifiez votre identifiant et votre mot de passe MMTE (ouvrez MMTE dans Chrome), puis corrigez-les dans les réglages de l'extension. La synchronisation continue avec le GUCE seulement.", priority: 2 }); } catch (e) {} }
    if (!m.ok && !g.ok) throw new Error("Ni MMTE ni le GUCE ne sont accessibles (VPN non connecté ?).");
    if (!m.ok || !g.ok) status = "partielle";
    if (m.ok && kind !== "continu" && kind !== "fond") {
      syncRunning.phase = "cvq";
      // 2.0.0 : le jour, les étapes longues (détail du CVQ, copie des registres, contrôles) cèdent la place aux fiches :
      // détail du CVQ limité à 8 min, copie des registres et contrôles la nuit (22 h – 6 h, dont la complète de 05:00)
      const hN = new Date().getHours(), nuitN = hN >= 22 || hN < 6;
      if (has("cvq")) try { await syncCvq(start, log, sum, { detail: kind === "complete", budgetC: nuitN ? 30 * 60e3 : 8 * 60e3 }); } catch (e) { status = "partielle"; log("CVQ interrompu : " + (e.message || e)); }
      syncRunning.phase = "registres";
      if (has("registres")) try { await syncRegistres(start, log, sum); } catch (e) { status = "partielle"; log("Registres interrompus : " + (e.message || e)); }
      if (kind === "complete" && has("registres") && !nuitN) log("Copie des registres : la nuit (22 h – 6 h), les fiches d'abord");
      if (kind === "complete" && has("registres") && nuitN) { try { await syncRegistresCopie(start, log, sum, 60 * 60e3); } catch (e) { status = "partielle"; log("Copie des registres interrompue : " + (e.message || e)); } }
      syncRunning.phase = "mmte";
      if (has("mmte")) try { await syncMmteInfos((await syncCfg()).state, log, sum); } catch (e) { log("Tableau de bord / manifestes MMTE : " + (e.message || e)); }
    }
    mmteLu = m.ok;
    // contrôles du dimanche avant la longue lecture
    const hC = new Date().getHours();
    if (m.ok && (kind === "dimanche" || (kind === "complete" && new Date().getDay() === 0)) && (hC >= 22 || hC < 6 || kind === "dimanche")) {
      try { await syncControles(start, log, sum); } catch (e) { status = "partielle"; log("Contrôles interrompus : " + (e.message || e)); }
    }
    // la complète / rapide du jour est comptée faite dès maintenant (la suite est la lecture de fond) ;
    // 1.9.6 : une manuelle (CVQ, registres, tableau de bord faits) vaut aussi pour les heures déjà passées : pas de complète relancée juste après
    if (mmteLu && kind !== "continu" && kind !== "fond" && !P) {
      const st = (await syncCfg()).state, dd = { ...(st.days || {}) }, today = isoDay(new Date()), hm = hmNow();
      if (kind === "complete" || kind === "rapide") dd[kind] = today;
      if (kind === "manuel" || kind === "dimanche") { if (hm >= cfg.h1) dd.complete = today; if (hm >= cfg.h2) dd.rapide = today; }
      await syncSaveState({ days: dd });
    }
    syncRunning.phase = "lecture";
    if (P && !has("fiches") && !has("copie")) log("Fiches et copie : non demandées");
    else if (mode) raisonFond = await syncJusquauBout(kind, ses, log, sum, cfg, mode, { fiches: has("fiches"), copie: has("copie") });
    else if (has("fiches")) await syncQueue(ses, log, sum, { cfg, backfill: kind === "manuel" ? 200 : 0, budget: kind === "continu" ? 4 * 60e3 : 45 * 60e3 }); // hors lecture de fond : châssis demandés seulement
  } catch (e) { status = "erreur"; log("Erreur : " + (e.message || e)); }
  const ended = new Date().toISOString();
  clearInterval(progT);
  if (start && start.run_id && (kind !== "continu" || lines.length > 2 || status !== "ok")) await syncApi("sync_run_end", { run_id: start.run_id, status, summary: sum, log: lines }).catch(() => {});
  const last = { kind, status, started: syncRunning.started, ended, summary: sum, log: lines.slice(-12), raison: raisonFond || "" };
  const suite = syncRunning && syncRunning.interrompre && syncRunning.interrompre !== "stop" ? { kind: syncRunning.interrompre, mode: syncRunning.suiteMode, parts: syncRunning.suiteParts } : null;
  if (syncRunning && syncRunning.reprise) await syncSaveState({ reprise: syncRunning.reprise });
  syncRunning = null; clearInterval(syncKeep); syncKeep = null;
  const { state } = await syncCfg();
  const days = { ...(state.days || {}) };
  // la synchronisation du jour n'est comptée faite que si MMTE a pu être lu (sinon elle est retentée au prochain tour, quand le VPN revient)
  if ((kind === "complete" || kind === "rapide") && mmteLu) days[kind] = isoDay(new Date());
  // (state relu ici : days.manifestes a pu être mis à jour pendant la synchronisation)
  const extra = {};
  if (raisonFond === "tout est lu") { extra.toutLu = isoDay(new Date()); if (mode && mode.type === "fenetre") { const hm = hmNow(); extra.fondNuit = isoDay(new Date()) + (hm < cfg.fondFin ? "m" : "s"); } }
  else if (raisonFond) extra.toutLu = null;
  await syncSaveState({ last, days, ...extra, [kind === "continu" ? "lastContinu" : "lastRun"]: last });
  // 1.9.6 : message Windows à chaque fin ou arrêt (sauf la file d'attente des 5 minutes), même si l'application est fermée
  if (kind !== "continu") {
    const f = sum.fiches || {}, cp = sum.copie || {}, cv = sum.cvq || {};
    const arret = raisonFond === "arrêtée à votre demande" ? "arrêtée" : status === "erreur" ? "interrompue" : suite ? "mise en pause" : "terminée";
    const KL = { complete: "complète", rapide: "rapide", manuel: "manuelle", dimanche: "du dimanche", fond: "de fond" };
    const detail = [`${f.mmte || 0} fiche(s) MMTE, ${f.guce || 0} GUCE`, cp.lignes ? `copie ${cp.lignes} ligne(s)` : "", cv.entrees ? `CVQ ${cv.entrees} entrée(s)` : ""].filter(Boolean).join(" · ");
    const pourquoi = status === "erreur" ? (lines.find((l) => /Erreur/.test(l)) || "").replace(/^\d\d:\d\d /, "") : suite ? `la synchronisation ${KL[suite.kind] || suite.kind} passe en priorité, la lecture reprend ensuite` : raisonFond;
    try { chrome.notifications.create("bc-sync-" + Date.now(), { type: "basic", iconUrl: "icone128.png", title: `Synchronisation ${KL[kind] || kind} ${arret}`, message: [detail, pourquoi].filter(Boolean).join("\n"), priority: 1 }); } catch (e) {}
  }
  if (suite) setTimeout(() => syncRun(suite.kind, { ...(suite.mode ? { mode: suite.mode } : {}), ...(suite.parts ? { parts: suite.parts } : {}) }).catch(() => {}), 1000);
  return { ok: status !== "erreur", status, summary: sum, log: lines };
}

// Toutes les 5 minutes : heure prévue atteinte et pas encore faite aujourd'hui → complète / rapide (rattrapage compris) ; sinon file d'attente
async function syncTick() {
  const { cfg, key, state } = await syncCfg();
  if (!key || !cfg.enabled || syncRunning) return;
  const now = new Date(), hm = now.toTimeString().slice(0, 5), today = isoDay(now), days = state.days || {};
  if (hm >= cfg.h1 && days.complete !== today) return syncRun("complete");
  if (hm >= cfg.h2 && days.rapide !== today) return syncRun("rapide");
  if (state.reprise && (state.reprise.type !== "duree" || state.reprise.fin > Date.now())) return syncRun("fond", { mode: state.reprise });
  if (cfg.fond === "toujours" && state.toutLu !== today) return syncRun("fond", { mode: { type: "tout" } });
  if (cfg.fond === "nuit" && dansPlage(cfg.fondDebut, cfg.fondFin) && state.fondNuit !== today + (hm < cfg.fondFin ? "m" : "s")) return syncRun("fond", { mode: { type: "fenetre" } });
  return syncRun("continu");
}
chrome.alarms.create("bc-sync", { periodInMinutes: 5 });
// 1.9.9 : garde — si rien n'avance depuis 30 min (ni fiche, ni copie, ni étape) hors attente normale, l'extension redémarre ;
// la lecture de fond repart d'elle-même au réveil suivant (la synchronisation bloquée est close côté serveur au redémarrage)
function syncGarde() {
  if (!syncRunning) return;
  const sig = JSON.stringify(syncRunning.sum || {}) + "|" + syncRunning.step + "|" + syncRunning.done;
  if (sig !== syncRunning.sig) { syncRunning.sig = sig; syncRunning.vuAt = Date.now(); return; }
  if (/attente|nouvel essai|inaccessible/i.test(String(syncRunning.step || ""))) { syncRunning.vuAt = Date.now(); return; }
  if (Date.now() - (syncRunning.vuAt || Date.now()) > 30 * 60e3) {
    syncSaveState({ relance: new Date().toISOString() }).finally(() => chrome.runtime.reload());
  }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "bc-sync") { syncGarde(); syncTick().catch(() => {}); } });
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create("bc-sync", { periodInMinutes: 5 }); setTimeout(() => syncTick().catch(() => {}), 60000); });

// opérations demandées par l'application (pont) ou par la page de réglages
async function syncOp(op, args) {
  if (op === "sync_config") {
    const k = String((args && args.key) || "");
    if (k.length < 40) throw new Error("CLE_INVALIDE");
    await chrome.storage.local.set({ synckey: k });
    return { ok: true };
  }
  if (op === "sync_state") {
    const { cfg, key, state } = await syncCfg();
    return { designated: !!key, enabled: cfg.enabled, h1: cfg.h1, h2: cfg.h2, fond: cfg.fond, fondDebut: cfg.fondDebut, fondFin: cfg.fondFin, toutLu: state.toutLu || null, reprise: state.reprise || null, hasMmte: !!(cfg.mmteUser && cfg.mmtePass), hasGuce: !!(cfg.guceUser && cfg.gucePass), running: syncRunning, last: state.lastRun || null, lastContinu: state.lastContinu || null, days: state.days || {} };
  }
  if (op === "sync_now") {
    const kind = ["complete", "rapide", "manuel", "dimanche"].includes(args && args.kind) ? args.kind : "manuel";
    // durée : minutes, « tout » (jusqu'à ce que tout soit lu) ou « sansfin » (jusqu'à l'arrêt)
    const du = args && args.duree;
    const mode = du === "tout" ? { type: "tout" } : du === "sansfin" ? { type: "sansfin" } : Number(du) > 0 ? { type: "duree", minutes: Number(du), fin: Date.now() + Math.min(Number(du), 24 * 60) * 60e3 } : null;
    const parts = Array.isArray(args && args.parts) ? args.parts.filter((x) => ["cvq", "registres", "mmte", "copie", "fiches"].includes(x)) : null;
    await syncSaveState({ reprise: null });
    if (syncRunning) { syncRunning.interrompre = kind; syncRunning.suiteMode = mode; syncRunning.suiteParts = parts && parts.length ? parts : null; syncRunning.reprise = null; return { ok: true, started: false, message: "La lecture en cours s'arrête à la fin de la fiche en cours, puis la synchronisation demandée démarre." }; }
    syncRun(kind, { ...(mode ? { mode } : {}), ...(parts && parts.length ? { parts } : {}) }); return { ok: true, started: true };
  }
  if (op === "sync_stop") {
    await syncSaveState({ reprise: null });
    if (syncRunning) { syncRunning.interrompre = "stop"; syncRunning.reprise = null; syncRunning.step = "Arrêt demandé · fin de la fiche en cours"; }
    return { ok: true };
  }
  if (op === "sync_fond") {
    const o = await chrome.storage.local.get(["synccfg"]); const c = { ...SYNC_DEF, ...(o.synccfg || {}) };
    if (["off", "nuit", "toujours"].includes(args && args.fond)) c.fond = args.fond;
    if (/^\d{2}:\d{2}$/.test((args && args.debut) || "")) c.fondDebut = args.debut;
    if (/^\d{2}:\d{2}$/.test((args && args.fin) || "")) c.fondFin = args.fin;
    await chrome.storage.local.set({ synccfg: c });
    return { ok: true, fond: c.fond, debut: c.fondDebut, fin: c.fondFin };
  }
  if (op === "sync_test") {
    const { cfg } = await syncCfg();
    const [m, g] = [await syncSession("mmte", cfg), await syncSession("guce", cfg)];
    return { mmte: m, guce: g };
  }
  if (op === "options") { chrome.runtime.openOptionsPage(); return { ok: true }; }
  throw new Error("OPERATION_INCONNUE");
}
