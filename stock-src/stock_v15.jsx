// ---------------- Recherche MMTE et GUCE (6.20) ----------------
// Recherche d'un ou plusieurs châssis dans nos stocks, dans MMTE et dans le GUCE.
// MMTE et le GUCE sont lus par l'extension Chrome « Bénin Control — Recherche MMTE et GUCE »
// (dossier extension-chrome), avec les connexions de l'utilisateur. Lecture seule : rien n'est
// modifié sur les plateformes ni dans le stock, et rien n'est enregistré dans la base.
const STK_BCR = { pending: new Map(), seq: 0, version: null };
function stkBcrVersion() { return STK_BCR.version || document.documentElement.getAttribute("data-bc-recherche") || null; }
if (typeof window !== "undefined" && !window.__stkBcr) {
  window.__stkBcr = true;
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.bcr === "ready") { STK_BCR.version = e.data.version; window.dispatchEvent(new Event("stk-bcr")); }
    if (e.data.bcr === "res" && STK_BCR.pending.has(e.data.id)) {
      const p = STK_BCR.pending.get(e.data.id);
      STK_BCR.pending.delete(e.data.id);
      const er = String(e.data.error || "EXTENSION");
      // 6.32.1 : extension mise à jour ou rechargée sans que la page soit actualisée
      e.data.ok ? p.ok(e.data.data) : p.ko(new Error(/EXTENSION_RECHARGEE|Extension context invalidated|Receiving end does not exist/i.test(er) ? "L'extension a été mise à jour ou rechargée : actualisez cette page (touche F5), puis relancez." : er));
    }
  });
}
function stkBcrCall(op, args, ms = 150000) {
  return new Promise((ok, ko) => {
    const id = "r" + ++STK_BCR.seq + "_" + Date.now();
    STK_BCR.pending.set(id, { ok, ko });
    window.postMessage({ bcr: "req", id, op, args }, "*");
    setTimeout(() => { if (STK_BCR.pending.has(id)) { STK_BCR.pending.delete(id); ko(new Error("DELAI")); } }, ms);
  });
}
const STK_PF_ETAT = {
  trouve: ["Trouvé", "bg-emerald-50 text-emerald-800 border-emerald-200"],
  non_trouve: ["Non trouvé", "bg-slate-100 text-slate-700 border-slate-300"],
  non_connecte: ["Non connecté", "bg-amber-50 text-amber-900 border-amber-300"],
  page_indisponible: ["Page indisponible", "bg-rose-50 text-rose-800 border-rose-200"],
  erreur: ["Erreur", "bg-rose-50 text-rose-800 border-rose-200"],
  attente: ["À chercher à la main", "bg-slate-50 text-slate-500 border-slate-200"],
  encours: ["Recherche…", "bg-sky-50 text-sky-800 border-sky-200"],
  file: ["En file", "bg-slate-50 text-slate-500 border-slate-200"],
  demande: ["Pas encore lu", "bg-slate-50 text-slate-500 border-slate-200"],
};
const stkPfNorm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// Résumés lisibles pour le tableau
function stkMmteLast(m) {
  if (!m || m.etat !== "trouve") return "";
  if (m.copie) { const l = m.liste || {}; return [l.MANIFESTE && `Manifeste ${l.MANIFESTE}`, l["DATE D'ENREGISTREMENT"] && `enregistré le ${l["DATE D'ENREGISTREMENT"]}`, l.CVQ && `CVQ ${l.CVQ}`].filter(Boolean).join(" · "); }
  const h = (m.historique || []).filter((x) => x.existe);
  const last = h[h.length - 1];
  return last ? `${last.etape.charAt(0) + last.etape.slice(1).toLowerCase()} — ${last.details[last.details.length - 1] || ""}` : "Historique vide";
}
function stkGuceLast(g) {
  if (!g || g.etat !== "trouve") return "";
  const u = stkGuceUnites(g)[0] || {};
  const l = u.liste || {};
  return [l["Statut"], l["Date"], l["Manutentionnaire"]].filter(Boolean).join(" · ") + ((g.unites || []).length > 1 ? ` (+${g.unites.length - 1} autre(s))` : "");
}
function StkPfBadge({ r }) {
  const e = STK_PF_ETAT[(r && r.etat) || "attente"] || STK_PF_ETAT.erreur;
  return <><StkBadge tone={e[1]}>{e[0]}</StkBadge>{r && r.lu_at && <span className="ml-1 text-[10.5px] text-slate-500 whitespace-nowrap">lu le {new Date(r.lu_at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{r.copie ? " (copie MMTE)" : ""}</span>}</>;
}

// État partagé de la recherche : elle continue quand on change d'écran, et l'écran reste utilisable
const STK_PF = { rows: [], run: false, stop: false, text: "", toast: null, subs: new Set() };
function stkPfNotify() { STK_PF.subs.forEach((f) => f()); }
function stkPfUpd(ch, patch) { STK_PF.rows = STK_PF.rows.map((r) => (r.chassis === ch ? { ...r, ...patch } : r)); stkPfNotify(); }
function useStkPf() {
  const [, force] = useState(0);
  useEffect(() => { const h = () => force((x) => x + 1); STK_PF.subs.add(h); return () => STK_PF.subs.delete(h); }, []);
  return STK_PF;
}
function stkPfLookup(list) {
  stkCall("lookup", { chassis: list }).then((res) => {
    const by = {}; (res || []).forEach((x) => (by[stkPfNorm(x.saisi)] = x));
    STK_PF.rows = STK_PF.rows.map((r) => (by[r.chassis] ? { ...r, stock: by[r.chassis] } : r)); stkPfNotify();
  }).catch(() => {});
}
// Deux files indépendantes (MMTE et GUCE) : la plus rapide n'attend pas l'autre
async function stkPfLoop(k) {
  while (!STK_PF.stop) {
    const r = STK_PF.rows.find((x) => x[k] && (x[k].etat === "file" || x[k].relire));
    if (!r) break;
    const avant = r[k];
    if (avant.relire) stkPfUpd(r.chassis, { [k]: { ...avant, relire: false, maj: true } }); else stkPfUpd(r.chassis, { [k]: { etat: "encours" } });
    try {
      const d = await stkBcrCall("search", { chassis: r.chassis, sites: [k] });
      const nv = d[k];
      if (nv && ["trouve", "non_trouve"].includes(nv.etat)) {
        stkPfUpd(r.chassis, { [k]: { ...nv, lu_at: new Date().toISOString() } });
        stkCall("sync_report", { results: [{ chassis: r.chassis, [k]: nv, want_mmte: k === "mmte", want_guce: k === "guce" }] }).catch(() => {});
      } else stkPfUpd(r.chassis, { [k]: avant.relire || avant.maj ? { ...avant, relire: false, maj: false } : nv || { etat: "erreur", message: "Réponse vide." } });
    } catch (e) {
      const m = String(e.message || e);
      stkPfUpd(r.chassis, { [k]: avant && (avant.relire || avant.lu_at) ? { ...avant, relire: false, maj: false } : { etat: "erreur", message: m === "DELAI" ? "Pas de réponse." : m } });
      if (/EXTENSION_RECHARGEE|Extension context|Receiving end/i.test(m)) { STK_PF.stop = true; STK_PF.toast && STK_PF.toast("L'extension a été rechargée : actualisez la page puis relancez."); }
    }
  }
}
async function stkPfRun() {
  if (STK_PF.run) return;
  STK_PF.run = true; STK_PF.stop = false; stkPfNotify();
  await Promise.all([stkPfLoop("mmte"), stkPfLoop("guce")]);
  const fin = (x) => (x && ["file", "encours"].includes(x.etat) ? { etat: "demande" } : x && (x.relire || x.maj) ? { ...x, relire: false, maj: false } : x);
  STK_PF.rows = STK_PF.rows.map((r) => ({ ...r, mmte: fin(r.mmte), guce: fin(r.guce) }));
  STK_PF.run = false; stkPfNotify();
  stkBcrCall("close", {}, 10000).catch(() => {}); // referme la fenêtre de travail de l'extension s'il y en a une
  stkBcrCall("ping", {}, 5000).then((d) => { STK_BCR.mode = d.mode; STK_BCR.diag = d.diag; window.dispatchEvent(new Event("stk-bcr")); }).catch(() => {});
  const n = STK_PF.rows.length;
  if (n && !STK_PF.stop && STK_PF.toast) STK_PF.toast(`Recherche MMTE / GUCE terminée : ${n} châssis.`);
}
// Ajoute des châssis (remplace la liste si aucune recherche n'est en cours) ; sans extension, seuls nos stocks
// 6.38 : les fiches déjà lues (synchronisation, autres postes, copie de MMTE) s'affichent tout de suite, sur tous les appareils ;
// avec l'extension, une fiche de plus de 12 h est relue en direct ; sans extension, un châssis jamais lu est demandé et affiché dès qu'il l'est.
const STK_PF_FRAIS = 12 * 3600e3;
// 6.46 : plusieurs lignes GUCE pour un châssis → la plus récente d'abord (dernier mouvement), les autres en option
function stkGuceCle(u) {
  const k = (d, h) => { const m = String(d || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}))?/); return m ? m[3] + m[2] + m[1] + (h || m[4] || "") : ""; };
  const hs = ((u && u.historique) || []).map((h) => k(h.date, h.heure));
  return hs.concat([k((u && u.liste || {}).Date)]).sort().pop() || "";
}
// 6.46.3 : ce qui distingue deux enregistrements GUCE : le manifeste (ID Voyage) et le statut
function stkGuceRes(u) { const l = (u && u.liste) || {}; return [l["ID Voyage"] && `Manifeste ${l["ID Voyage"]}`, l.Statut && `statut ${l.Statut}`].filter(Boolean).join(" · "); }
function stkGuceUnites(g) { return ((g && g.unites) || []).slice().sort((a, b) => stkGuceCle(b).localeCompare(stkGuceCle(a))); }
function stkPfStocke(f, cp, k) {
  const x = f && f[k], at = f && f[k + "_at"];
  if (x && ["trouve", "non_trouve"].includes(x.etat)) return { ...x, lu_at: at };
  if (k === "mmte" && cp) return { etat: "trouve", copie: true, lu_at: cp.vu_at, info: {}, historique: [], unites: [], liste: { MANIFESTE: cp.manifeste || "", "N° NUMÉRO BL": cp.bl || "", "DATE D'ENREGISTREMENT": stkFmt(cp.enreg), "DATE DÉPÔT": stkFmt(cp.depot), CVQ: cp.cvq == null ? "" : cp.cvq ? "Oui" : "Non", BESC: cp.besc || "" } };
  return null;
}
function stkPfAdd(list, ext, replace) {
  const have = new Set(replace ? [] : STK_PF.rows.map((r) => r.chassis));
  const add = list.filter((c) => !have.has(c)).slice(0, Math.max(0, 500 - (replace ? 0 : STK_PF.rows.length)));
  const fresh = add.map((c) => ({ chassis: c, stock: null, mmte: { etat: "encours" }, guce: { etat: "encours" } }));
  STK_PF.rows = replace ? fresh : STK_PF.rows.concat(fresh);
  stkPfNotify();
  if (!add.length) return 0;
  stkPfLookup(add);
  stkCall("fiches_stockees", { chassis: add }).catch(() => []).then((res) => {
    const by = {}; (res || []).forEach((x) => (by[x.chassis] = x));
    const demander = [];
    STK_PF.rows = STK_PF.rows.map((r) => {
      if (!add.includes(r.chassis)) return r;
      const s = by[r.chassis] || {}, o = { ...r };
      ["mmte", "guce"].forEach((k) => {
        const st = stkPfStocke(s.fiche, s.copie, k);
        const vieux = !st || st.copie || !st.lu_at || Date.now() - Date.parse(st.lu_at) > STK_PF_FRAIS;
        if (ext && vieux) o[k] = st ? { ...st, relire: true } : { etat: "file" };
        else o[k] = st || { etat: "demande" };
        if (!ext && vieux) demander.push(r.chassis);
      });
      return o;
    });
    stkPfNotify();
    if (demander.length) stkCall("sync_enqueue", { chassis: [...new Set(demander)], reason: "recherche" }).catch(() => {});
    if (ext) stkPfRun();
  });
  return add.length;
}
function stkPfRetry(ch) { stkPfUpd(ch, { mmte: { etat: "file" }, guce: { etat: "file" } }); stkPfRun(); }

// Mode de lecture de l'extension : sans fenêtre, depuis un onglet déjà ouvert, ou fenêtre de travail
function StkPfMode() {
  const [, force] = useState(0);
  const m = STK_BCR.mode || {}, d = STK_BCR.diag || {};
  const nom = (k) => (k === "mmte" ? "MMTE" : "GUCE");
  const lab = { direct: "sans fenêtre", onglet: "depuis votre onglet ouvert", fenetre: "fenêtre de travail", tab: "fenêtre de travail" };
  const all = Object.values(m).every((x) => x === "direct");
  const why = Object.keys(d).filter((k) => d[k]).map((k) => `${nom(k)} : ${d[k].detail || d[k].etat}`).join(" · ");
  return <span className="inline-flex items-center gap-1.5 flex-wrap" data-testid="bcr-mode">
    <StkBadge tone={all ? "bg-slate-50 text-slate-600 border-slate-200" : "bg-amber-50 text-amber-900 border-amber-300"}>{all ? "Recherche sans fenêtre" : ["mmte", "guce"].map((k) => `${nom(k)} : ${lab[m[k]] || m[k]}`).join(" · ")}</StkBadge>
    {!all && <button className="text-xs underline font-bold text-[#1B4F8C]" title={why ? "Raison : " + why : ""} onClick={() => stkBcrCall("retry_direct", {}, 5000).then((x) => { STK_BCR.mode = x.mode; STK_BCR.diag = {}; force((n) => n + 1); })}>Réessayer sans fenêtre</button>}
    {!all && why && <span className="text-[11px] text-slate-500">({why})</span>}
  </span>;
}


// ---------------- Assistant d'installation de l'extension (6.21) ----------------
const STK_EXT_LATEST = "@@EXT_VERSION@@";
const STK_EXT_ZIP = "extension/recherche-mmte-guce.zip";
const stkVerLt = (a, b) => { const x = String(a || "0").split(".").map(Number), y = String(b || "0").split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
function stkPfBrowser() {
  const ua = navigator.userAgent || "";
  const mobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const edge = /Edg\//.test(ua), opera = /OPR\//.test(ua), firefox = /Firefox\//.test(ua), chrome = /Chrome\//.test(ua) && !edge && !opera;
  const safari = /Safari\//.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
  const v = (re) => ((re.exec(ua) || [])[1] || "");
  const nom = edge ? `Microsoft Edge ${v(/Edg\/(\d+)/)}` : opera ? `Opera ${v(/OPR\/(\d+)/)}` : chrome ? `Google Chrome ${v(/Chrome\/(\d+)/)}` : firefox ? `Firefox ${v(/Firefox\/(\d+)/)}` : safari ? "Safari" : "Navigateur inconnu";
  const sys = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return { nom, sys, mobile, edge, ok: !mobile && (chrome || edge), chromium: !mobile && (chrome || edge || opera) };
}
function stkPosteId() {
  try { let id = localStorage.getItem("bc_poste_id"); if (!id) { id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem("bc_poste_id", id); } return id; } catch (e) { return null; }
}
const STK_CNX = {
  connecte: ["Connecté", "bg-emerald-50 text-emerald-800 border-emerald-200"],
  non_connecte: ["Non connecté", "bg-amber-50 text-amber-900 border-amber-300"],
  page_indisponible: ["Site indisponible", "bg-rose-50 text-rose-800 border-rose-200"],
  erreur: ["Erreur", "bg-rose-50 text-rose-800 border-rose-200"],
};
function stkPfCopy(text, toast) {
  const done = () => toast && toast(`« ${text} » copié`);
  try { navigator.clipboard.writeText(text).then(done, () => { window.prompt("Copiez ce texte :", text); }); } catch (e) { window.prompt("Copiez ce texte :", text); }
}
const STK_PF_SITE_URL = { mmte: "https://mmte.benincontrol.com/roulant/chassis", guce: "https://guce.gouv.bj/emovement/gen/genHandlingUnit/list" };

function StkPfStep({ n, ok, warn, title, sub, children, right, tid }) {
  return <div className="flex gap-3 py-3 border-t border-[#E1EAF4] first:border-t-0" data-testid={tid}>
    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-extrabold ${ok ? "bg-emerald-100 text-emerald-800" : warn ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-500"}`}>{ok ? <StkIc.Check size={15} /> : n}</div>
    <div className="flex-1 min-w-0"><div className="font-bold text-[#0B1F38] text-sm">{title}</div>{sub && <div className="text-[13px] text-slate-500">{sub}</div>}{children}</div>
    {right && <div className="shrink-0 flex items-start gap-1.5">{right}</div>}
  </div>;
}

function StkPfSetup({ ver, me, toast }) {
  const B = useMemo(stkPfBrowser, []);
  const [st, setSt] = useState(null); // état des connexions renvoyé par l'extension
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [edgeGuide, setEdgeGuide] = useState(B.edge);
  const last = useRef(0);
  const check = (force) => {
    if (!stkBcrVersion() || busy) return;
    if (!force && Date.now() - last.current < 20000) return;
    last.current = Date.now();
    setBusy(true);
    stkBcrCall("status", {}, 70000).then((d) => {
      setSt(d); STK_BCR.mode = d.mode; window.dispatchEvent(new Event("stk-bcr"));
      // déclaration du poste (liste « Postes équipés » de l'administrateur), au plus une fois par heure sauf changement
      const id = stkPosteId();
      const sig = [stkBcrVersion(), d.mmte && d.mmte.etat, d.guce && d.guce.etat, JSON.stringify(d.mode)].join("|");
      let prev = {}; try { prev = JSON.parse(localStorage.getItem("bc_poste_rep") || "{}"); } catch (e) {}
      if (id && (prev.sig !== sig || Date.now() - (prev.at || 0) > 3600e3)) {
        stkCall("poste_report", { device_id: id, ext_version: stkBcrVersion(), navigateur: B.nom, systeme: B.sys, mode: d.mode, mmte: d.mmte && d.mmte.etat, guce: d.guce && d.guce.etat, detail: { mmte: d.mmte && (d.mmte.detail || d.mmte.via), guce: d.guce && (d.guce.detail || d.guce.via) } })
          .then(() => { try { localStorage.setItem("bc_poste_rep", JSON.stringify({ sig, at: Date.now() })); } catch (e) {} }).catch(() => {});
      }
    }).catch(() => {}).finally(() => setBusy(false));
  };
  // retour sur l'onglet (après l'installation ou une connexion) : l'extension et les connexions sont revérifiées
  useEffect(() => {
    const f = () => {
      if (document.visibilityState === "hidden") return;
      stkBcrCall("ping", {}, 2500).then((d) => { STK_BCR.version = d.version; STK_BCR.mode = d.mode; window.dispatchEvent(new Event("stk-bcr")); }).catch(() => {});
      setTimeout(() => check(false), 300);
    };
    window.addEventListener("focus", f); document.addEventListener("visibilitychange", f);
    return () => { window.removeEventListener("focus", f); document.removeEventListener("visibilitychange", f); };
  }, []);
  useEffect(() => { if (ver) check(true); }, [ver]);
  const old = ver && stkVerLt(ver, STK_EXT_LATEST);
  const cnx = (k) => (st && st[k]) || null;
  const ready = B.ok && ver && !old && cnx("mmte") && cnx("mmte").etat === "connecte" && cnx("guce") && cnx("guce").etat === "connecte";
  const done = [B.ok, !!ver && !old, cnx("mmte") && cnx("mmte").etat === "connecte", cnx("guce") && cnx("guce").etat === "connecte"].filter(Boolean).length;
  const dl = <a className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#123A66] text-white text-sm font-bold hover:bg-[#0B1F38]" href={`${STK_EXT_ZIP}?v=${STK_EXT_LATEST}`} download={`recherche-mmte-guce-${STK_EXT_LATEST}.zip`} data-testid="bcr-dl">Télécharger l'extension (v{STK_EXT_LATEST})</a>;
  const addr = edgeGuide ? "edge://extensions" : "chrome://extensions";
  const siteBtn = (k) => <a className="inline-flex items-center px-2.5 py-1 rounded-lg border border-[#C9D8EA] bg-white text-xs font-bold text-[#123A66] hover:bg-[#F1F6FC]" href={STK_PF_SITE_URL[k]} target="_blank" rel="noopener">Ouvrir {k === "mmte" ? "MMTE" : "le GUCE"}</a>;
  const cnxStep = (k, n) => {
    const c = cnx(k), nom = k === "mmte" ? "MMTE" : "au GUCE";
    const e = c && STK_CNX[c.etat];
    return <StkPfStep n={n} tid={`bcr-step-${k}`} ok={c && c.etat === "connecte"} warn={c && c.etat !== "connecte"} title={`Se connecter ${k === "mmte" ? "à MMTE" : "au GUCE"}`}
      sub={!ver ? "Vérifié automatiquement une fois l'extension installée." : busy && !c ? "Vérification…" : !c ? "Pas encore vérifié." : c.etat === "connecte" ? `Connecté${c.via === "onglet" ? " (via votre onglet ouvert)" : ""} — vérifié à ${new Date(st.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : c.etat === "non_connecte" ? `Ouvrez ${k === "mmte" ? "MMTE" : "le GUCE"}, connectez-vous, puis revenez ici.` : (c.message || "Le site ne répond pas pour l'instant.")}
      right={<>{e && <StkBadge tone={e[1]}>{e[0]}</StkBadge>}{siteBtn(k)}</>} />;
  };
  if (ready && !open) return <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="bcr-ok">
    <StkBadge tone="bg-emerald-50 text-emerald-800 border-emerald-200">Poste prêt · extension v{ver}</StkBadge>
    <StkPfMode />
    <span className="flex-1" />
    <button className="text-xs underline font-bold text-[#1B4F8C]" onClick={() => check(true)}>{busy ? "Vérification…" : "Revérifier"}</button>
    <button className="text-xs underline font-bold text-[#1B4F8C]" onClick={() => setOpen(true)} data-testid="bcr-revoir">Revoir l'installation</button>
  </div>;
  return <div className="rounded-2xl border border-amber-300 bg-[#FFFBF2] p-4" data-testid={ver ? "bcr-ok" : "bcr-absente"}>
    <div className="flex items-center gap-2"><div className="font-extrabold text-[#0B1F38] flex-1">{ready ? "Poste prêt" : "Préparer ce poste pour la recherche MMTE et GUCE"}</div>
      <span className="text-xs text-slate-500">{done} étape{done > 1 ? "s" : ""} sur 4 terminée{done > 1 ? "s" : ""}</span>{ready && <button className="text-xs underline font-bold text-[#1B4F8C]" onClick={() => setOpen(false)}>Réduire</button>}</div>
    {!ver && <div className="text-[13px] text-slate-600 mt-0.5">En attendant, la recherche donne nos stocks, et chaque ligne a des boutons pour chercher à la main dans MMTE et le GUCE.</div>}
    <div className="mt-2 bg-white rounded-xl border border-[#E1EAF4] px-3">
      <StkPfStep n={1} tid="bcr-step-nav" ok={B.ok} warn={!B.ok} title="Navigateur compatible" sub={B.ok ? `${B.nom}${B.sys ? " sur " + B.sys : ""}` : B.mobile ? "Sur téléphone ou tablette, l'extension ne peut pas être installée : utilisez un ordinateur avec Google Chrome ou Microsoft Edge." : `${B.nom} : l'extension fonctionne avec Google Chrome ou Microsoft Edge. Ouvrez l'application dans l'un des deux.`} />
      <StkPfStep n={2} tid="bcr-step-ext" ok={!!ver && !old} warn={!ver || old} title={old ? "Mettre à jour l'extension" : "Installer l'extension « Recherche MMTE et GUCE »"}
        sub={ver && !old ? `Installée · v${ver}${STK_BCR.mode ? "" : ""}` : old ? `Version installée : v${ver} — version disponible : v${STK_EXT_LATEST}.` : "Une seule fois par ordinateur, environ 2 minutes."}
        right={ver && !old ? <StkPfMode /> : null}>
        {(!ver || old) && B.chromium && <div className="mt-2 space-y-2">
          <div className="flex flex-wrap items-center gap-2">{dl}
            <button className="px-3 py-1.5 rounded-xl border border-[#C9D8EA] bg-white text-sm font-bold text-[#123A66] hover:bg-[#F1F6FC]" onClick={() => stkPfCopy(addr, toast)} data-testid="bcr-copy-addr">Copier {addr}</button>
            <button className="text-xs underline text-[#1B4F8C] font-bold" onClick={() => setEdgeGuide(!edgeGuide)}>{edgeGuide ? "Guide pour Google Chrome" : "Guide pour Microsoft Edge"}</button></div>
          {old ? <ol className="list-decimal pl-5 text-[13px] text-slate-700 space-y-1" data-testid="bcr-guide">
            <li>Dézippez le fichier téléchargé <b>par-dessus</b> le dossier actuel de l'extension (mêmes fichiers, même endroit ; acceptez de remplacer).</li>
            <li>Collez <code>{addr}</code> dans la barre d'adresse, puis Entrée.</li>
            <li>Sur la carte « Bénin Control — Recherche MMTE et GUCE », cliquez sur la flèche <b>Actualiser</b>.</li>
            <li>Revenez sur cet onglet : l'étape passe au vert d'elle-même.</li></ol>
          : <ol className="list-decimal pl-5 text-[13px] text-slate-700 space-y-2" data-testid="bcr-guide">
            <li>Ouvrez le fichier téléchargé et extrayez-le dans un dossier que vous garderez, <b>hors de OneDrive</b> — par exemple <code>C:\BeninControl\extension-recherche</code>. Le dossier doit contenir directement <code>manifest.json</code>.</li>
            <li>Collez <code>{addr}</code> dans la barre d'adresse (bouton « Copier » ci-dessus), puis Entrée.</li>
            <li>Activez <b>{edgeGuide ? "« Mode développeur » (en bas à gauche)" : "« Mode développeur » (en haut à droite)"}</b>.<StkPfShot src={edgeGuide ? null : "extension/guide-1.png"} alt="Mode développeur" /></li>
            <li>Cliquez sur <b>« Charger l'extension non empaquetée »</b>{edgeGuide ? " (« Charger l'élément décompressé » dans Edge)" : ""} et choisissez le dossier extrait.<StkPfShot src={edgeGuide ? null : "extension/guide-2.png"} alt="Charger l'extension non empaquetée" /></li>
            <li>L'extension apparaît dans la liste. Revenez sur cet onglet : l'étape passe au vert d'elle-même, sans actualiser.<StkPfShot src={edgeGuide ? null : "extension/guide-3.png"} alt="Extension installée" /></li>
          </ol>}
          <div className="text-[12px] text-slate-500">Si votre ordinateur interdit le mode développeur (poste géré par la DSI), demandez à la DSI d'installer l'extension ; en attendant, utilisez les boutons « Copier », « MMTE » et « GUCE » de chaque ligne.</div>
        </div>}
      </StkPfStep>
      {cnxStep("mmte", 3)}
      {cnxStep("guce", 4)}
    </div>
    {ver && <div className="mt-2 flex items-center gap-2 text-xs"><button className="underline font-bold text-[#1B4F8C]" onClick={() => check(true)} data-testid="bcr-verifier">{busy ? "Vérification…" : "Vérifier maintenant"}</button><span className="text-slate-500">Conseil : gardez un onglet MMTE et un onglet GUCE ouverts dans ce navigateur.</span></div>}
  </div>;
}
function StkPfShot({ src, alt }) {
  const [big, setBig] = useState(false);
  if (!src) return null;
  return <img src={src} alt={alt} onClick={() => setBig(!big)} title="Cliquer pour agrandir" className={`block mt-1.5 rounded-lg border border-[#E1EAF4] cursor-zoom-in ${big ? "max-w-full" : "max-w-[520px]"}`} onError={(e) => (e.currentTarget.style.display = "none")} />;
}

// ---------------- Postes équipés (administrateur) ----------------
function StkPfPostes() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const load = () => stkCall("postes_list", {}).then(setRows, (e) => setErr(typeof stkErrText === "function" ? stkErrText(e) : String(e.message || e)));
  useEffect(() => { load(); }, []);
  const tone = (e) => (STK_CNX[e] || ["—", "bg-slate-50 text-slate-500 border-slate-200"]);
  const cols = [
    { key: "name", label: "Utilisateur", render: (r) => <b className="text-[#0B1F38]">{r.name || r.uid}</b> },
    { key: "navigateur", label: "Navigateur", render: (r) => <span>{r.navigateur}<span className="block text-[11px] text-slate-500">{r.systeme}</span></span> },
    { key: "ext_version", label: "Extension", render: (r) => <span className="whitespace-nowrap">v{r.ext_version}{stkVerLt(r.ext_version, STK_EXT_LATEST) && <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">à mettre à jour</StkBadge>}</span> },
    { key: "mode", label: "Mode", sort: (r) => JSON.stringify(r.mode || {}), render: (r) => { const m = r.mode || {}; const lab = { direct: "sans fenêtre", onglet: "onglet", fenetre: "fenêtre", tab: "fenêtre" }; return <span className="text-[12px]">MMTE : {lab[m.mmte] || "—"}<br />GUCE : {lab[m.guce] || "—"}</span>; } },
    { key: "mmte", label: "MMTE", render: (r) => <StkBadge tone={tone(r.mmte)[1]}>{tone(r.mmte)[0]}</StkBadge> },
    { key: "guce", label: "GUCE", render: (r) => <StkBadge tone={tone(r.guce)[1]}>{tone(r.guce)[0]}</StkBadge> },
    { key: "at", label: "Dernier contrôle", render: (r) => <span className="whitespace-nowrap">{new Date(r.at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span> },
  ];
  const nb = (rows || []).length, ok = (rows || []).filter((r) => !stkVerLt(r.ext_version, STK_EXT_LATEST) && r.mmte === "connecte" && r.guce === "connecte").length;
  return <StkCard className="p-4 md:p-5 space-y-3 mt-4" data-testid="bcr-postes">
    <div className="flex items-center gap-2"><div className="font-bold text-[#0B1F38] flex-1">Postes équipés de l'extension ({nb}{nb ? ` · ${ok} prêt${ok > 1 ? "s" : ""}` : ""})</div><StkBtn small onClick={load}>Actualiser</StkBtn></div>
    <div className="text-xs text-slate-500">Un poste = un navigateur sur un ordinateur. Il se déclare quand l'écran « Recherche MMTE / GUCE » y est ouvert avec l'extension. Visible par les administrateurs seulement.</div>
    {err ? <StkMsg tone="err">{err}</StkMsg> : !rows ? <div className="text-sm text-slate-500">Chargement…</div> : <StkTable columns={cols} rows={rows} rowKey={(r) => r.device_id} empty="Aucun poste équipé pour l'instant." />}
  </StkCard>;
}

function StkPlatformSearch() {
  const C = React.useContext(StkCtx);
  const { openVehicle, toast } = C;
  const S = useStkPf();
  STK_PF.toast = toast;
  const [ver, setVer] = useState(stkBcrVersion());
  const [text, setTextS] = useState(STK_PF.text);
  const setText = (v) => { STK_PF.text = v; setTextS(v); };
  const rows = S.rows, run = S.run;
  const [sel, setSel] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    const f = () => setVer(stkBcrVersion());
    window.addEventListener("stk-bcr", f);
    const t = setTimeout(() => stkBcrCall("ping", {}, 3000).then((d) => { STK_BCR.version = d.version; STK_BCR.mode = d.mode; STK_BCR.diag = d.diag; f(); }).catch(() => {}), 400);
    return () => { window.removeEventListener("stk-bcr", f); clearTimeout(t); };
  }, []);
  const list = useMemo(() => [...new Set(String(text).split(/[\s,;]+/).map(stkPfNorm).filter((c) => c.length >= 5))], [text]);
  const start = (over) => {
    const L = Array.isArray(over) ? over : list;
    if (!L.length) return;
    stkRechLog("mmte_guce", L.slice(0, 400).join(" "), L.length > 1 ? { kind: "liste", resume: `${L.length} châssis`, payload: { n: L.length, list: L.slice(0, 500) } } : { kind: "texte" });
    const n = stkPfAdd(L, !!ver, !run);
    if (!run) setSel(null);
    if (run && toast) toast(n ? `${n} châssis ajouté(s) à la recherche en cours.` : "Ces châssis sont déjà dans la recherche.");
    setText("");
  };
  const shown = q ? rows.filter((r) => r.chassis.includes(stkPfNorm(q))) : rows;
  const fini = (x) => x && !["encours", "attente", "file"].includes(x.etat);
  const done = rows.filter((r) => fini(r.mmte) && fini(r.guce)).length;
  const cnt = (k, e) => rows.filter((r) => r[k] && r[k].etat === e).length;
  const nc = rows.some((r) => (r.mmte && r.mmte.etat === "non_connecte") || (r.guce && r.guce.etat === "non_connecte"));
  const stockCell = (s) => !s ? <span className="text-slate-400">…</span> : !s.trouve ? <span className="text-slate-500">Inconnu des stocks</span> : s.parc ? <span><b>{s.parc}</b><span className="block text-[11px] text-slate-500">{[s.marque, s.modele].filter(Boolean).join(" ")}</span></span> : <span className="text-slate-600">Sorti{s.sortie && s.sortie.parc ? ` de ${s.sortie.parc}` : ""}</span>;
  const cols = [
    { key: "chassis", label: "Châssis", render: (r) => <span className="font-plex-mono font-bold text-[#0B1F38] whitespace-nowrap">{r.chassis}</span> },
    { key: "stock", label: "Nos stocks", sort: (r) => (r.stock && r.stock.parc) || "", render: (r) => stockCell(r.stock) },
    { key: "mmte", label: "MMTE", sort: (r) => (r.mmte && r.mmte.etat) || "", render: (r) => <div className="max-w-[340px]"><StkPfBadge r={r.mmte} /><div className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{stkMmteLast(r.mmte) || (r.mmte && r.mmte.message) || ""}</div></div> },
    { key: "guce", label: "GUCE", sort: (r) => (r.guce && r.guce.etat) || "", render: (r) => <div className="max-w-[300px]"><StkPfBadge r={r.guce} /><div className="text-[11px] text-slate-600 mt-0.5">{stkGuceLast(r.guce) || (r.guce && r.guce.message) || ""}</div></div> },
    { key: "act", label: "", sortable: false, render: (r) => <span className="flex items-center gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
      <button className="px-2 py-1 rounded-lg border border-[#C9D8EA] bg-white text-[11px] font-bold text-[#123A66] hover:bg-[#F1F6FC]" title="Copier le châssis" onClick={() => stkPfCopy(r.chassis, toast)} data-testid="bcr-copy">Copier</button>
      <a className="px-2 py-1 rounded-lg border border-[#C9D8EA] bg-white text-[11px] font-bold text-[#123A66] hover:bg-[#F1F6FC]" href={STK_PF_SITE_URL.mmte} target="_blank" rel="noopener" title="Ouvrir la recherche de châssis MMTE (collez le châssis)" onClick={() => stkPfCopy(r.chassis)}>MMTE ↗</a>
      <a className="px-2 py-1 rounded-lg border border-[#C9D8EA] bg-white text-[11px] font-bold text-[#123A66] hover:bg-[#F1F6FC]" href={STK_PF_SITE_URL.guce} target="_blank" rel="noopener" title="Ouvrir la recherche d'unités de manutention du GUCE (collez le châssis)" onClick={() => stkPfCopy(r.chassis)}>GUCE ↗</a>
      <StkBtn small kind={sel === r.chassis ? "primary" : undefined} onClick={() => setSel(sel === r.chassis ? null : r.chassis)}>{sel === r.chassis ? "Fermer" : "Détails"}</StkBtn></span> },
  ];
  const exportX = () => {
    const kv = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k, v]) => `${k} : ${v}`).join(" | ");
    const syn = rows.map((r) => {
      const s = r.stock || {}, m = r.mmte || {}, g = r.guce || {}, u = stkGuceUnites(g)[0] || {}, gl = u.liste || {}, ml = m.liste || {}, mi = m.info || {};
      return { chassis: r.chassis, st_etat: !r.stock ? "" : s.trouve ? (s.parc ? "Présent" : "Sorti") : "Inconnu", st_parc: s.parc || (s.sortie && s.sortie.parc) || "", st_veh: [s.marque, s.modele, s.annee].filter(Boolean).join(" "),
        m_etat: (STK_PF_ETAT[m.etat] || [""])[0], m_man: ml["MANIFESTE"] || "", m_bl: ml["N° NUMÉRO BL"] || "", m_enr: ml["DATE D'ENREGISTREMENT"] || "", m_dep: ml["DATE DÉPÔT"] || mi["DÉPÔT"] || "", m_cvq: ml["CVQ"] || "", m_besc: ml["BESC"] || mi["BESC"] || "", m_veh: mi["MODELE/MARQUE"] || "", m_poids: mi["POIDS"] || "", m_last: stkMmteLast(m) || m.message || "",
        g_etat: (STK_PF_ETAT[g.etat] || [""])[0], g_statut: gl["Statut"] || "", g_date: gl["Date"] || "", g_voy: gl["ID Voyage"] || "", g_nav: gl["Nom du Moyen de Transport"] || "", g_doc: gl["Référence du document"] || "", g_man: gl["Manutentionnaire"] || "", g_flux: gl["Flux"] || "", g_rel: gl["Type de relâche"] || "", g_eta: (u.entete || {})["ETA"] || "", g_plus: kv(u.unite) , g_msg: g.message || "" };
    });
    const mh = [], gh = [];
    rows.forEach((r) => {
      ((r.mmte && r.mmte.historique) || []).forEach((h, i) => mh.push({ chassis: r.chassis, n: i + 1, etape: h.etape, existe: h.existe ? "Oui" : "Inexistant(e)", details: h.details.join("\n") }));
      ((r.guce && r.guce.unites) || []).forEach((u, j) => (u.historique || []).forEach((h, i) => gh.push({ chassis: r.chassis, unite: j + 1, n: i + 1, ...h })));
    });
    const meta = [`Recherche du ${stkFmt(stkToday())} — ${rows.length} châssis`, "Fiches MMTE et GUCE ; information seulement."];
    stkExportBook(`Recherche_MMTE_GUCE_${stkToday()}`, [
      { name: "Synthèse", title: "Recherche MMTE et GUCE — synthèse", meta, rows: syn, columns: [
        { h: "Châssis", k: "chassis", w: 22 }, { h: "Nos stocks", k: "st_etat", w: 10 }, { h: "Parc", k: "st_parc", w: 18 }, { h: "Véhicule (stocks)", k: "st_veh", w: 20 },
        { h: "MMTE", k: "m_etat", w: 12 }, { h: "MMTE manifeste", k: "m_man", w: 13 }, { h: "MMTE BL", k: "m_bl", w: 13 }, { h: "MMTE enregistré le", k: "m_enr", w: 16 }, { h: "MMTE dépôt", k: "m_dep", w: 16 }, { h: "CVQ", k: "m_cvq", w: 6 }, { h: "BESC", k: "m_besc", w: 12 }, { h: "MMTE modèle", k: "m_veh", w: 22 }, { h: "Poids", k: "m_poids", w: 8 }, { h: "MMTE dernière étape", k: "m_last", w: 60 },
        { h: "GUCE", k: "g_etat", w: 12 }, { h: "GUCE statut", k: "g_statut", w: 12 }, { h: "GUCE date", k: "g_date", w: 16 }, { h: "GUCE voyage", k: "g_voy", w: 13 }, { h: "Navire", k: "g_nav", w: 16 }, { h: "Document", k: "g_doc", w: 13 }, { h: "Manutentionnaire", k: "g_man", w: 16 }, { h: "Flux", k: "g_flux", w: 8 }, { h: "Relâche", k: "g_rel", w: 12 }, { h: "ETA", k: "g_eta", w: 16 }, { h: "GUCE unité", k: "g_plus", w: 50 }, { h: "Remarque", k: "g_msg", w: 30 },
      ] },
      { name: "Historique MMTE", title: "Historique MMTE (toutes les étapes)", meta, rows: mh, columns: [{ h: "Châssis", k: "chassis", w: 22 }, { h: "N°", k: "n", w: 5 }, { h: "Étape", k: "etape", w: 36 }, { h: "Existe", k: "existe", w: 12 }, { h: "Détails", k: "details", w: 110 }] },
      { name: "Historique GUCE", title: "Historique GUCE (toutes les opérations)", meta, rows: gh, columns: [{ h: "Châssis", k: "chassis", w: 22 }, { h: "Unité", k: "unite", w: 6 }, { h: "N°", k: "n", w: 5 }, { h: "Opération", k: "operation", w: 22 }, { h: "Type", k: "type", w: 22 }, { h: "Date", k: "date", w: 12 }, { h: "Heure", k: "heure", w: 8 }] },
    ]);
  };
  const exportP = () => stkPrintPdf("Recherche MMTE et GUCE", [`Recherche du ${stkFmt(stkToday())} — ${rows.length} châssis`, "Information seulement."], [
    { h: "Châssis", k: "chassis" }, { h: "Nos stocks", x: (r) => (!r.stock ? "" : r.stock.trouve ? r.stock.parc || "Sorti" : "Inconnu") },
    { h: "MMTE", x: (r) => (STK_PF_ETAT[(r.mmte || {}).etat] || [""])[0] }, { h: "MMTE — dernière étape", x: (r) => stkMmteLast(r.mmte) },
    { h: "GUCE", x: (r) => (STK_PF_ETAT[(r.guce || {}).etat] || [""])[0] }, { h: "GUCE — statut", x: (r) => stkGuceLast(r.guce) }], rows, true);
  const cur = rows.find((r) => r.chassis === sel);
  return <>
    <StkPageHead title="Recherche MMTE et GUCE" sub="Un ou plusieurs châssis : situation dans nos stocks, fiche et historique complet dans MMTE et dans le GUCE, sur ordinateur comme sur téléphone. Information seulement : rien n'est modifié." />
    <StkCard className="p-4 md:p-5 space-y-3">
      {ver ? <StkPfSetup ver={ver} me={C.me} toast={toast} /> : !stkPfBrowser().mobile && <details className="text-xs text-slate-500"><summary className="cursor-pointer">Lire en direct depuis cet ordinateur</summary><div className="mt-2"><StkPfSetup ver={ver} me={C.me} toast={toast} /></div></details>}
      <StkRecentes ecran="mmte_guce" onPick={(r) => start((r.payload && r.payload.list) || String(r.q).split(/\s+/).filter(Boolean))}>
        <textarea data-testid="bcr-saisie" value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder={"Collez un ou plusieurs châssis (un par ligne, ou séparés par des espaces)\nWAUZZZ4F46N176736"} className={`${stkInput} font-plex-mono w-full`} />
      </StkRecentes>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-600">{list.length.toLocaleString("fr-FR")} châssis{list.length > 500 ? " (500 au plus par recherche)" : ""}</span>
        <span className="flex-1" />
        {run && <StkBtn kind="danger" onClick={() => { STK_PF.stop = true; stkPfNotify(); }} data-testid="bcr-stop">Arrêter</StkBtn>}
        <StkBtn kind="primary" disabled={!list.length} onClick={() => start()} data-testid="bcr-go"><Search size={16} /> {run ? "Ajouter à la recherche" : "Rechercher"}</StkBtn>
      </div>
      {rows.length > 0 && ver && <div className="space-y-1"><div className="flex justify-between text-xs text-slate-500"><span>{run ? "Recherche en cours (vous pouvez continuer à travailler ou changer d'écran)…" : "Terminé"} : {done} / {rows.length}</span><span>MMTE : {cnt("mmte", "trouve")} trouvé(s), {cnt("mmte", "non_trouve")} non trouvé(s) · GUCE : {cnt("guce", "trouve")} trouvé(s), {cnt("guce", "non_trouve")} non trouvé(s)</span></div><div className="h-1.5 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-[#1B4F8C] transition-all" style={{ width: `${Math.max(2, Math.round((done / rows.length) * 100))}%` }} /></div></div>}
      {nc && <StkMsg tone="warn">Vous n'êtes pas connecté à une des plateformes dans ce navigateur. Connectez-vous ({<button className="underline font-bold" onClick={() => stkBcrCall("open", { site: "mmte" })}>MMTE</button>} · {<button className="underline font-bold" onClick={() => stkBcrCall("open", { site: "guce" })}>GUCE</button>}), puis relancez la recherche.</StkMsg>}
    </StkCard>
    {rows.length > 0 && <StkCard className="p-4 md:p-5 space-y-3 mt-4" data-testid="bcr-resultats">
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-bold text-[#0B1F38] flex-1">Résultats ({rows.length})</div>
        <div className="w-[220px]"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer un châssis" className={stkInput} /></div>
        <StkExportBar disabled={!rows.length} onXlsx={exportX} onPdf={exportP} />
      </div>
      <StkTable columns={cols} rows={shown} rowKey={(r) => r.chassis} onRow={(r) => setSel(sel === r.chassis ? null : r.chassis)} empty="Aucun châssis." />
      {cur && <StkPfDetail r={cur} openVehicle={openVehicle} onRetry={() => stkPfRetry(cur.chassis)} run={run} ext={!!ver} />}
    </StkCard>}
    {C.me && C.me.isAdmin && !stkPfBrowser().mobile && <StkPfPostes />}
  </>;
}

function StkPfDetail({ r, openVehicle, onRetry, run, ext, inFiche }) {
  const s = r.stock || {}, m = r.mmte || {}, g = r.guce || {};
  const [autresGuce, setAutresGuce] = useState(false);
  const gUs = stkGuceUnites(g), gVis = autresGuce ? gUs : gUs.slice(0, 1);
  const KV = ({ o }) => <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-[12.5px]">{Object.entries(o || {}).filter(([, v]) => v !== "" && v != null).map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd className="font-semibold text-[#0B1F38] break-words">{v}</dd></React.Fragment>)}</dl>;
  const Box = ({ title, badge, children, tid }) => <div className="rounded-2xl border border-[#E1EAF4] bg-[#F7FAFE] p-3 space-y-2 min-w-0" data-testid={tid}><div className="flex items-center gap-2"><div className="font-extrabold text-[#123A66] text-sm uppercase tracking-wide flex-1">{title}</div>{badge}</div>{children}</div>;
  return <div className="space-y-3 pt-2" data-testid="bcr-detail">
    {!inFiche && <div className="flex items-center gap-2"><div className="font-plex-mono font-extrabold text-lg text-[#0B1F38] flex-1">{r.chassis}</div>{ext && <StkBtn small onClick={onRetry}>Relancer ce châssis</StkBtn>}</div>}
    <div className="grid lg:grid-cols-3 gap-3">
      <Box title="Nos stocks" tid="bcr-d-stock" badge={s.trouve ? <StkBadge tone="bg-emerald-50 text-emerald-800 border-emerald-200">{s.parc ? "Présent" : "Sorti"}</StkBadge> : r.stock ? <StkBadge tone="bg-rose-50 text-rose-800 border-rose-200">Pas dans nos stocks</StkBadge> : null}>
        {s.trouve ? <><KV o={{ Parc: s.parc || (s.sortie && s.sortie.parc ? `Sorti de ${s.sortie.parc}` : "Sorti"), "Au parc depuis": stkFmt(s.entry_date), Véhicule: [s.marque, s.modele, s.annee].filter(Boolean).join(" "), Navire: s.navire, Manifeste: s.manifeste, BL: s.bl, Arrivée: stkFmt(s.date_arrivee), "Dépôt MMTE": stkFmt(s.mmte_depot_date) }} />{!inFiche && <StkBtn small onClick={() => openVehicle({ id: s.vehicle_id })}>Fiche du véhicule</StkBtn>}</> : r.stock ? <div className="text-sm space-y-1.5"><div className="text-[#0B1F38]">Ce châssis n'est déclaré dans aucun fichier de parc ni aucun manifeste de PTU.</div>
          {s.suggestion && <div className="text-[12.5px] text-slate-600">Châssis proche dans nos stocks : <button type="button" className="font-plex-mono font-bold text-[#1B4F8C] underline" onClick={() => openVehicle({ chassis: s.suggestion })}>{s.suggestion}</button> (faute de frappe ?)</div>}</div> : <div className="text-sm text-slate-500">…</div>}
      </Box>
      <Box title="MMTE" tid="bcr-d-mmte" badge={<StkPfBadge r={m} />}>
        {m.message && <div className="text-xs text-rose-700">{m.message}</div>}
        {m.etat === "trouve" && <>
          <KV o={{ ...(m.liste || {}), ...Object.fromEntries(Object.entries(m.info || {}).filter(([k]) => !/CHASSI|BESC|DÉPÔT/.test(k))) }} />
          <div className="text-xs font-extrabold uppercase text-slate-500 pt-1">Historique</div>
          <ol className="space-y-1.5" data-testid="bcr-mmte-hist">{(m.historique || []).map((h, i) => <li key={i} className={`border-l-4 pl-2 ${h.existe ? "border-[#1B4F8C]" : "border-slate-200 opacity-60"}`}><div className="text-[11.5px] font-extrabold text-[#123A66]">{h.etape}</div>{h.details.map((d, j) => <div key={j} className="text-[12px] text-slate-700">{d}</div>)}</li>)}</ol>
        </>}
      </Box>
      <Box title="GUCE" tid="bcr-d-guce" badge={<StkPfBadge r={g} />}>
        {g.message && <div className="text-xs text-rose-700">{g.message}</div>}
        {g.etat === "trouve" && gVis.map((u, j) => <div key={j} className={`space-y-2 ${j ? "pt-2 border-t border-dashed border-[#CBD8E8] opacity-90" : ""}`}>
          {gUs.length > 1 && <div className="text-xs font-extrabold text-slate-500">{j === 0 ? "Enregistrement le plus récent" : "Enregistrement antérieur"}{stkGuceRes(u) ? " · " + stkGuceRes(u) : ""}</div>}
          <KV o={{ ...(u.liste || {}), ...Object.fromEntries(Object.entries(u.entete || {}).filter(([k]) => ["ETA", "ETD", "Sens", "Référence Voyage Transporteur"].includes(k))), ...Object.fromEntries(Object.entries(u.unite || {}).filter(([k]) => /Poids/.test(k))) }} />
          {u.message && <div className="text-xs text-rose-700">{u.message}</div>}
          <div className="text-xs font-extrabold uppercase text-slate-500 pt-1">Historique</div>
          <div className="overflow-x-auto"><table className="w-full text-[12px]" data-testid="bcr-guce-hist"><thead><tr className="text-left text-slate-500"><th className="pr-2">Référence Marchandise</th><th className="pr-2">Type Unité de Manutention</th><th className="pr-2">Opération</th><th className="pr-2">Type</th><th className="pr-2">Date</th><th>Heure</th></tr></thead>
            <tbody>{(u.historique || []).map((h, i) => <tr key={i} className="border-t border-[#E1EAF4]"><td className="pr-2 font-plex-mono break-all">{h.reference || (u.unite || {})["Référence Marchandise"] || (u.liste || {})["Référence unité de manutention"] || r.chassis}</td><td className="pr-2">{h.type_um || (u.unite || {})["Type Unité de Manutention"] || (u.liste || {})["Type Unité de Manutention"] || "—"}</td><td className="pr-2">{h.operation}</td><td className="pr-2 font-semibold">{h.type}</td><td className="pr-2 whitespace-nowrap">{h.date}</td><td>{h.heure}</td></tr>)}</tbody></table></div>
          {u.lien && <a className="text-xs underline text-[#1B4F8C] font-bold" href={u.lien} target="_blank" rel="noopener">Ouvrir la fiche dans le GUCE</a>}
        </div>)}
        {g.etat === "trouve" && gUs.length > 1 && <button type="button" className="text-xs font-bold text-[#1B4F8C] underline" onClick={() => setAutresGuce(!autresGuce)} data-testid="guce-autres">{autresGuce ? "Masquer l'enregistrement antérieur" : `+ enregistrement GUCE antérieur${gUs.length > 2 ? "s (" + (gUs.length - 1) + ")" : ""} : ${gUs.slice(1).map(stkGuceRes).filter(Boolean).join(" ; ") || ""}`}</button>}
        {g.plus > 0 && <div className="text-xs text-slate-500">{g.plus} autre(s) unité(s) non détaillée(s).</div>}
      </Box>
    </div>
  </div>;
}

// 6.42 : la fiche véhicule reprend les blocs de la Recherche MMTE / GUCE (nos stocks, MMTE, GUCE), avec la même fraîcheur
// 6.42.2 : lecture lancée à l'ouverture de la fiche (quel que soit l'onglet) et bouton « Lire maintenant »
function useStkFicheLecture(d, onRead) {
  const ch = d && d.vehicle ? d.vehicle.chassis : null;
  const [r, setR] = useState(null);
  const [etat, setEtat] = useState("");
  const vivant = React.useRef(true);
  useEffect(() => () => { vivant.current = false; }, []);
  const lire = async (force, base) => {
    const cur = base || r; if (!cur) return;
    const vieux = (k) => { const st = cur[k]; return force || !st || st.etat === "demande" || st.copie || !st.lu_at || Date.now() - Date.parse(st.lu_at) > STK_PF_FRAIS; };
    const aLire = ["mmte", "guce"].filter(vieux);
    if (!aLire.length) return;
    if (!stkBcrVersion()) {
      setEtat("demande");
      stkCall("sync_enqueue", { chassis: [ch], reason: "recherche" }).catch(() => {});
      return;
    }
    setEtat("lecture");
    await Promise.all(aLire.map(async (k) => {
      setR((x) => ({ ...x, [k]: x[k] && x[k].etat === "trouve" ? { ...x[k], maj: true } : { etat: "encours" } }));
      try {
        const res = await stkBcrCall("search", { chassis: ch, sites: [k] }); const nv = res && res[k];
        if (nv && ["trouve", "non_trouve"].includes(nv.etat)) {
          if (vivant.current) setR((x) => ({ ...x, [k]: { ...nv, lu_at: new Date().toISOString() } }));
          await stkCall("sync_report", { results: [{ chassis: ch, [k]: nv, want_mmte: k === "mmte", want_guce: k === "guce" }] }).catch(() => {});
        } else if (vivant.current) setR((x) => ({ ...x, [k]: x[k] && x[k].etat === "trouve" ? { ...x[k], maj: false } : nv || { etat: "demande" } }));
      } catch (e) {
        if (vivant.current) setR((x) => ({ ...x, [k]: x[k] && x[k].etat === "trouve" ? { ...x[k], maj: false } : { etat: "erreur", message: String(e.message || e) === "DELAI" ? "Pas de réponse." : String(e.message || e) } }));
      }
    }));
    if (vivant.current) { setEtat(""); onRead && onRead(); }
  };
  useEffect(() => {
    if (!ch) return;
    const base = { chassis: ch, stock: null, mmte: stkPfStocke(d.fiche, d.copie, "mmte") || { etat: "demande" }, guce: stkPfStocke(d.fiche, null, "guce") || { etat: "demande" } };
    setR(base);
    stkCall("lookup", { chassis: [ch] }).then((res) => { if (vivant.current) setR((x) => ({ ...x, stock: (res || [])[0] || { trouve: false } })); }).catch(() => vivant.current && setR((x) => ({ ...x, stock: { trouve: !d.vehicle.hors_stock } })));
    lire(false, base);
  }, [ch]);
  return { r, etat, lire: () => lire(true) };
}
function StkFicheLectureBar({ L }) {
  if (!L || !L.r) return null;
  const ext = !!stkBcrVersion();
  const lu = (x) => (x && x.lu_at ? new Date(x.lu_at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "pas encore lu");
  return <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#3C3489]/20 bg-[#3C3489]/5 px-3 py-2 text-sm" data-testid="fiche-lecture">
    <span className="flex-1 text-[#3C3489]">{L.etat === "lecture" ? <b>Lecture en cours dans MMTE et le GUCE…</b> : L.etat === "demande" ? <>Lecture demandée : la fiche s'affichera dès que la synchronisation l'aura lue.</> : <>MMTE : <b>{lu(L.r.mmte)}</b> · GUCE : <b>{lu(L.r.guce)}</b></>}</span>
    {L.etat !== "lecture" && <StkBtn small kind={!L.r.mmte.lu_at || !L.r.guce.lu_at ? "primary" : undefined} onClick={L.lire} data-testid="fiche-lire"><RefreshCw size={14} /> {ext ? "Lire maintenant dans MMTE et le GUCE" : "Demander la lecture"}</StkBtn>}
  </div>;
}
function StkFichePf({ L }) {
  const C = React.useContext(StkCtx);
  if (!L || !L.r) return <StkLoading />;
  return <StkPfDetail r={L.r} openVehicle={C.openVehicle} inFiche />;
}
