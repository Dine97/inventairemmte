// ---------------- 6.32 : fiche véhicule en frise chronologique ----------------
// Une seule ligne du temps : manifeste, CVQ, demandes et constats (MMTE), mouvements GUCE, entrées / sorties / transferts
// déclarés par les parcs (avec contrôle « confirmée MMTE » d'après la copie des registres), puis la situation du jour.
const STK_FR_SRC = {
  mmte: { label: "MMTE", dot: "#534AB7", bg: "#EEEDFE", fg: "#3C3489" },
  guce: { label: "GUCE", dot: "#1D9E75", bg: "#E1F5EE", fg: "#085041" },
  // 6.34 : tout ce qui vient des parcs (fichiers, PTU) en orange ambre, caché par défaut
  parc: { label: "Fichier du parc", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
  ptu: { label: "PTU", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
  sortie: { label: "Fichier du parc", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
};
const STK_FR_MOIS = { janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12 };
// « le 12 novembre 2026 01h09:00 » → { date: "2026-11-12", heure: "01:09" }
function stkFrParse(t) {
  const m = String(t || "").toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\s+(\d{4})(?:\s+(\d{1,2})h(\d{2}))?/);
  if (!m || !STK_FR_MOIS[m[2]]) return null;
  return { date: `${m[3]}-${String(STK_FR_MOIS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`, heure: m[4] ? `${m[4].padStart(2, "0")}:${m[5]}` : "" };
}
const stkFrDmy = (t) => { const m = String(t || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const STK_FR_ETAPE = { "MANIFESTE": "Arrivée au port · manifeste", "VU A QUAI": "Vu à quai (CVQ)", "DEMANDE": "Demande", "CONSTAT D' ENLEVEMENT MANUTENTIONNAIRE": "Constat d'enlèvement (manutentionnaire)", "CONSTAT DE RECEPTION": "Constat de réception", "CONSTAT D' ENLEVEMENT EXPLOITANT": "Constat d'enlèvement (exploitant)", "DECLARATION": "Déclaration" };

function stkFriseEvents(d, C) {
  const v = d.vehicle, ev = [];
  const add = (e) => { if (e.date) ev.push(e); };
  const mm = d.fiche && d.fiche.mmte, gu = d.fiche && d.fiche.guce;
  // MMTE : historique de la fiche lue
  const H = (mm && mm.historique) || [];
  H.filter((h) => h.existe).forEach((h) => (h.details || []).forEach((t) => {
    const p = stkFrParse(t); if (!p) return;
    let titre = STK_FR_ETAPE[String(h.etape || "").trim()] || stkTitle(String(h.etape || "").toLowerCase());
    if (/^DEMANDE/.test(h.etape)) titre = /validée/i.test(t) ? "Demande validée" : `Demande soumise${(t.match(/demande de ([^(]+)\(/i) || [])[1] ? " · " + t.match(/demande de ([^(]+)\(/i)[1].trim().toLowerCase() : ""}`;
    let det = t.replace(/\s+le \d{1,2} [a-zéû]+ \d{4}( \d{1,2}h\d{2}:\d{2})?/i, "").replace(/\.$/, "").trim();
    const par = (det.match(/\bpar (.+)$/) || [])[1];
    if (/^MANIFESTE/.test(h.etape)) det = [(det.match(/manifeste (\S+)/i) || [])[1] && `Manifeste ${det.match(/manifeste (\S+)/i)[1]}`, v.navire].filter(Boolean).join(" · ");
    else if (/^(VU A QUAI|CONSTAT)/.test(h.etape) && par) det = `Par ${par}`;
    add({ ...p, titre, src: "mmte", details: det });
  }));
  // à défaut de fiche : copie de la page Châssis et CVQ des PTU
  if (!H.length) {
    const cp = d.copie, cvq = (v.data && v.data.cvq) || null;
    const man = (cp && cp.manifeste) || v.manifeste;
    if (cp && cp.enreg) add({ date: cp.enreg, titre: "Arrivée au port · manifeste", src: "mmte", details: [man, v.navire, cp.depot ? `dépôt légal le ${stkFmt(cp.depot)}` : ""].filter(Boolean).join(" · ") });
    else if (v.date_arrivee) add({ date: v.date_arrivee, titre: "Arrivée au port", src: "parc", details: [man, v.navire].filter(Boolean).join(" · ") });
    if (cvq && cvq.date) add({ date: cvq.date, titre: "Vu à quai (CVQ)", src: "mmte", details: [cvq.besc && `BESC ${cvq.besc}`, cvq.poids && `${cvq.poids} kg`].filter(Boolean).join(" · ") });
  }
  // GUCE : mouvements de l'unité de manutention
  ((gu && gu.unites) || []).forEach((u) => {
    const seen = new Set();
    (u.historique || []).forEach((h) => {
      const date = stkFrDmy(h.date); const k = `${date}|${String(h.type || "").slice(0, 6)}`;
      if (!date || seen.has(k)) return; seen.add(k);
      add({ date, heure: h.heure || "", titre: h.type || h.operation, src: "guce", details: [h.operation, u.liste && u.liste.Manutentionnaire].filter(Boolean).join(" · ") });
    });
  });
  // Parcs : entrées, sorties, transferts — contrôlés avec la copie des registres MMTE
  const regs = d.registres || [], copies = new Set(d.parcs_copies || []);
  (d.stays || []).forEach((s) => {
    const ptu = stkIsPtu(C, s.parc_id);
    const reg = regs.find((r) => r.parc_id === s.parc_id);
    let ctl = null;
    if (!ptu && reg) ctl = { ok: true, label: "confirmée MMTE", note: `registre MMTE : enregistré le ${stkFmt(reg.enreg)}` };
    else if (!ptu && copies.has(s.parc_id) && !s.exit_date) ctl = { ok: false, label: "non vu dans MMTE", note: "absent de l'onglet Entrées du registre MMTE" };
    add({ date: s.entry_date, titre: ptu ? `Entrée au PTU ${s.parc}` : `Entrée au ${s.parc}`, src: ptu ? "ptu" : "parc", ctl,
      details: [stkEntryLabel(s), s.from_parc && `depuis ${s.from_parc}`, ctl && ctl.note].filter(Boolean).join(" · ") });
    if (s.exit_date) {
      let c2 = null;
      if (!ptu && reg && copies.has(s.parc_id)) c2 = { ok: false, label: "encore en entrée dans MMTE", note: "toujours dans l'onglet Entrées du registre MMTE" };
      else if (!ptu && copies.has(s.parc_id)) c2 = { ok: true, label: "cohérente avec MMTE", note: "plus dans l'onglet Entrées du registre MMTE" };
      const J = STK_JUSTIF[s.justif_status];
      add({ date: s.exit_date, titre: s.to_parc ? `Transfert ${s.parc} → ${s.to_parc}` : ptu ? `Sortie du PTU ${s.parc}` : `Sortie du ${s.parc}`, src: ptu ? "ptu" : "sortie", ctl: c2,
        details: [stkExitLabel(s), s.justif_numero && `déclaration ${s.justif_numero}`, !ptu && J && J.label, c2 && c2.note].filter(Boolean).join(" · ") });
    }
  });
  // même date et même heure : le GUCE avant MMTE (MMTE reprend ses informations du GUCE), puis le parc
  const rang = { guce: 0, mmte: 1, ptu: 2, parc: 2, sortie: 2 };
  ev.sort((a, b) => a.date.localeCompare(b.date) || (a.heure || "99:99").localeCompare(b.heure || "99:99") || rang[a.src] - rang[b.src]);
  return ev;
}

function StkFrise({ d, onPdf }) {
  const C = React.useContext(StkCtx);
  const [parcOn, setParcOn] = useState(false);
  const v = d.vehicle, today = stkToday();
  const sit = stkSit(v, today, C.cfg);
  const all = useMemo(() => stkFriseEvents(d, C), [d]);
  const nParc = all.filter((e) => STK_FR_SRC[e.src].parc).length;
  const ev = parcOn ? all : all.filter((e) => !STK_FR_SRC[e.src].parc);
  const present = !!v.current_parc_id;
  const cur = (d.stays || []).find((s) => !s.exit_date);
  const lastOut = !present ? (d.stays || []).filter((s) => s.exit_date).sort((a, b) => String(b.exit_date).localeCompare(String(a.exit_date)))[0] : null;

  const pill = (bg, fg, l) => <span className="text-[11px] px-2 py-0.5 rounded-md ml-1.5 whitespace-nowrap" style={{ background: bg, color: fg }}>{l}</span>;
  const pdf = () => {
    const cols = [{ h: "Date", x: (e) => stkFmt(e.date) + (e.heure ? " " + e.heure : ""), w: 16 }, { h: "Étape", k: "titre", w: 34 }, { h: "Source", x: (e) => STK_FR_SRC[e.src].label, w: 14 }, { h: "Détails", k: "details", w: 60 }, { h: "Contrôle MMTE", x: (e) => (e.ctl ? e.ctl.label : ""), w: 20 }];
    const fin = present ? `Au ${d.parc ? d.parc.name : ""} depuis ${sit.sejour != null ? sit.sejour : "?"} jours · dépôt ${stkFmt(sit.depot) || "—"}` : `Sorti${lastOut ? " le " + stkFmt(lastOut.exit_date) : ""}`;
    stkPrintPdf(`Parcours du véhicule ${v.chassis}`, [`${stkVeh(v) || ""} · Manifeste ${v.manifeste || "—"} · BL ${v.bl || "—"} · ${v.navire || ""}`, `Situation au ${stkFmt(today)} : ${fin}`], cols, ev);
  };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4" data-testid="frise">
    <div className="flex flex-wrap items-center gap-1.5 mb-4 text-xs">
      <span className="text-[11px] px-2.5 py-0.5 rounded-full border border-[#B4B2A9] bg-[#F1EFE8] text-[#444441]">MMTE et GUCE</span>
      {nParc > 0 && <button type="button" onClick={() => setParcOn(!parcOn)} data-testid="frise-parc" className={`text-[11px] px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${parcOn ? "bg-[#FAEEDA] text-[#633806] border border-[#EF9F27] font-bold" : "border border-dashed border-[#EF9F27] text-[#854F0B] hover:bg-[#FFF8EE]"}`}>{parcOn ? "✓" : "+"} historique du parc ({nParc})</button>}
      <span className="flex-1" />
      <button type="button" className="text-xs font-bold text-[#1B4F8C] inline-flex items-center gap-1" onClick={pdf}><Printer size={13} /> PDF</button>
    </div>
    {!ev.length && <div className="text-sm text-slate-400 mb-3">{!d.fiche || (!(d.fiche.mmte && (d.fiche.mmte.historique || []).length) && !(d.fiche.guce && (d.fiche.guce.unites || []).length)) ? "La fiche MMTE / GUCE de ce véhicule n'est pas encore lue : elle le sera à la prochaine synchronisation (ou « Lire dans MMTE » dans la fiche détaillée)." : "Aucune étape datée."}{!parcOn && nParc ? " L'historique déclaré par le parc est disponible avec le bouton orange." : ""}</div>}
    {ev.map((e, i) => { const S = STK_FR_SRC[e.src]; return <div key={i} className="grid grid-cols-[84px_24px_minmax(0,1fr)] gap-x-2.5">
      <div className="text-[11.5px] text-slate-500 text-right pt-0.5 leading-tight">{stkFmt(e.date)}{e.heure ? <><br />{e.heure}</> : null}</div>
      <div className="flex flex-col items-center">{S.parc ? <div className="w-3.5 h-3.5 rounded-full mt-1 bg-white shrink-0" style={{ border: `2px solid ${S.dot}` }} /> : <div className="w-3.5 h-3.5 rounded-full mt-1 border-2 border-white shrink-0" style={{ background: S.dot }} />}<div className="w-0.5 flex-1 bg-slate-200" /></div>
      <div className={`rounded-lg px-3 py-2 mb-3 ${S.parc ? "border border-dashed border-[#EF9F27] bg-[#FFF8EE]" : "border border-slate-200"}`} data-src={e.src}>
        <span className="font-semibold text-[13.5px] text-[#0B1F38]">{e.titre}</span>{pill(S.bg, S.fg, S.label)}
        {e.ctl && pill(e.ctl.ok ? "#EAF3DE" : "#FAEEDA", e.ctl.ok ? "#27500A" : "#633806", e.ctl.label)}
        {e.details && <div className="text-xs text-slate-500 mt-0.5 break-words">{e.details}</div>}
      </div>
    </div>; })}
    <div className="grid grid-cols-[84px_24px_minmax(0,1fr)] gap-x-2.5">
      <div className="text-[11.5px] text-slate-500 text-right pt-0.5">aujourd'hui</div>
      <div className="flex flex-col items-center"><div className="w-3.5 h-3.5 rounded-full mt-1 border-2 border-dashed border-slate-400 bg-white" /></div>
      <div className="border border-dashed border-slate-300 rounded-lg px-3 py-2" data-testid="frise-auj">
        {present ? <><span className="font-semibold text-[13.5px] text-[#0B1F38]">Au {d.parc ? d.parc.name : "parc"}{cur && cur.entry_date ? ` depuis ${stkDiff(cur.entry_date, today)} jours` : ""}</span>
          <div className="text-xs text-slate-500 mt-0.5">{sit.depot ? (sit.restant != null && sit.restant > 0 ? `Passe en dépôt le ${stkFmt(sit.depot)} (dans ${sit.restant} jours)` : `En dépôt depuis le ${stkFmt(sit.depot)}`) : "Date de dépôt inconnue"} · {sit.label}</div></>
          : <><span className="font-semibold text-[13.5px] text-[#0B1F38]">Sorti{lastOut ? ` le ${stkFmt(lastOut.exit_date)}` : ""}</span><div className="text-xs text-slate-500 mt-0.5">{lastOut ? [stkExitLabel(lastOut), STK_JUSTIF[lastOut.justif_status] && STK_JUSTIF[lastOut.justif_status].label].filter(Boolean).join(" · ") : "Plus présent dans les parcs"}</div></>}
      </div>
    </div>
  </div>;
}
