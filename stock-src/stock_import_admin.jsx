// ---------------- Import d'un fichier de stock ----------------
function StkImport({ preset }) {
  const C = React.useContext(StkCtx);
  const { cfg, dash, openParc, reloadDash } = C;
  const [parc, setParc] = useState((preset && preset.parc) || "");
  const [date, setDate] = useState(stkToday());
  const [comment, setComment] = useState("");
  const [files, setFiles] = useState([]);
  const file = files.length ? { name: files.map((f) => f.name).join(" + "), size: files.reduce((a, f) => a + f.size, 0) } : null;
  const [roles, setRoles] = useState({});
  const [wb, setWb] = useState(null);
  const [tpl, setTpl] = useState({ templates: [], synonyms: [] });
  const [forced, setForced] = useState({});
  const [parsed, setParsed] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const [prog, setProg] = useState(null);
  const [etapes, setEtapes] = useState(null);
  const [ctrl, setCtrl] = useState(null); // 6.50 : contrôle MMTE / GUCE, noté avec l'import
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);
  const [editMap, setEditMap] = useState(null);
  const [showList, setShowList] = useState(null);
  const inputRef = useRef(null);
  const parcNames = useMemo(() => Array.from(new Set(dash.filter((d) => d.active !== false).map((d) => d.parc))).sort(), [dash]);
  const parcOk = parc.trim().length > 0;

  const analyse = async (book, parcName, frc, rls) => {
    setErr(""); setPreview(null);
    let t = { templates: [], synonyms: [] };
    try { setBusy("Recherche du modèle de lecture du parc..."); t = await stkCall("templates", { parc_name: parcName }); setTpl(t); } catch (e) {}
    setBusy("Lecture du fichier...");
    let res;
    try { res = stkApplyAliases(await stkParseBook(book, { synonyms: t.synonyms, templates: t.templates, forced: frc, roles: rls || roles }, setProg), t.aliases); }
    catch (e) { setProg(null); setBusy(""); setErr("Lecture impossible : " + (e.message || e)); return; }
    setProg(null);
    setParsed(res);
    if (!res.rows.length) { setBusy(""); setPreview(null); return; }
    if (!parcName) { setBusy(""); return; }
    try {
      setBusy("Comparaison avec le dernier stock du parc...");
      setPreview(await stkCall("preview_import", { parc_name: parcName, chassis: Array.from(new Set(res.rows.map((r) => r.chassis))) }));
    } catch (e) { setErr(stkErrText(e)); }
    setBusy("");
  };
  // 6.47 : les fichiers s'ajoutent (stock, entrées, sorties d'un même parc) au lieu de remplacer les précédents
  const onFile = async (list, remplacer) => {
    const nouv = Array.from(list || []).filter(Boolean);
    const deja = remplacer ? [] : files.filter((f) => !nouv.some((n) => n.name === f.name && n.size === f.size));
    const fl = deja.concat(nouv);
    if (!fl.length) { reset(); return; }
    const f = fl[0];
    setFiles(fl); setResult(null); setForced({}); setRoles({}); setParsed(null); setPreview(null); setErr(""); setMoveRes(null);
    if (!parc) { const g = parcNames.find((n) => fl.some((x) => stkNorm(x.name).includes(stkNorm(n)))); if (g) setParc(g); }
    try {
      setBusy(fl.length > 1 ? `Ouverture des ${fl.length} fichiers...` : "Ouverture du fichier...");
      stkCloseBook(wb);
      const book = await stkOpenWorkbooks(fl, setProg);
      setProg(null);
      setWb(book);
      // parc saisi pendant l'ouverture du fichier (valeur à jour, pas celle du moment du choix du fichier)
      const cur = (parcRef.current || "").trim().toUpperCase();
      const guess = cur || parcNames.find((n) => fl.some((x) => stkNorm(x.name).includes(stkNorm(n)))) || "";
      await analyse(book, guess, {}, {});
    } catch (e) { setProg(null); setBusy(""); setErr("Fichier illisible : " + (e.message || e)); }
  };
  const wbRef = useRef(null);
  wbRef.current = wb;
  const parcRef = useRef(parc);
  parcRef.current = parc;
  useEffect(() => () => stkCloseBook(wbRef.current), []);
  useEffect(() => { if (wb && parcOk) { const t = setTimeout(() => analyse(wb, parc.trim().toUpperCase(), forced), 500); return () => clearTimeout(t); } }, [parc]);
  const setRole = (sheet, role) => { const r = { ...roles, [sheet]: role }; setRoles(r); analyse(wb, parc.trim().toUpperCase(), forced, r); };
  const [moveRes, setMoveRes] = useState(null);
  const dm = parsed && parsed.declMoves ? parsed.declMoves : { entrees: [], sorties: [] };
  const hasMoves = dm.entrees.length + dm.sorties.length > 0;
  // Pas d'état de stock, seulement des entrées / sorties : enregistrées comme des mouvements saisis
  const saveMoves = async () => {
    if (!parcOk) return;
    setBusy("Enregistrement des mouvements..."); setErr("");
    const out = {};
    try {
      for (const kind of ["entree", "sortie"]) {
        const list = kind === "entree" ? dm.entrees : dm.sorties;
        if (!list.length) continue;
        out[kind] = await stkCall("moves_add", { parc_name: parc.trim().toUpperCase(), kind, date, source: "fichier", file_name: file.name,
          motif: kind === "sortie" ? "Sortie déclarée par le parc (fichier)" : "Entrée déclarée par le parc (fichier)",
          items: list.map((r) => ({ ...r, date: r.date || "", motif: r.justif_type || "" })) }, false, 180e3);
      }
      setMoveRes(out); setBusy(""); reloadDash();
    } catch (e) { setBusy(""); setErr(stkErrText(e)); }
  };
  const lastDate = preview && preview.last_stock_date;
  const tooOld = lastDate && date < lastDate;
  // Points à vérifier : chaque anomalie est corrigée ou acceptée avant la validation
  const prevCount = useMemo(() => { const d = dash.find((y) => y.parc === parc.trim().toUpperCase()); return d && (!d.last_import || date >= d.last_import) ? +d.presents : null; }, [dash, parc, date]);
  const issues = useMemo(() => stkBuildIssues(parsed, preview, date, prevCount), [parsed, preview, date, prevCount]);
  const [decisions, setDecisions] = useState({});
  useEffect(() => { setDecisions({}); }, [parsed]);
  const applied = useMemo(() => stkApplyDecisions(parsed, issues, decisions, C.userName || (C.me && C.me.name)), [parsed, issues, decisions]);
  const [preview2, setPreview2] = useState(null);
  useEffect(() => {
    if (!applied || !preview || !parcOk) { setPreview2(null); return; }
    const raw = Array.from(new Set(parsed.rows.map((r) => r.chassis))).sort().join("|");
    const now = Array.from(new Set(applied.rows.map((r) => r.chassis))).sort();
    if (now.join("|") === raw) { setPreview2(null); return; }
    const t = setTimeout(async () => { try { setPreview2(await stkCall("preview_import", { parc_name: parc.trim().toUpperCase(), chassis: now })); } catch (e) {} }, 400);
    return () => clearTimeout(t);
  }, [applied, preview]);
  const pending = stkPendingIssues(issues, decisions);
  if (!stkCanEdit(C)) return <><StkPageHead title="Importer le stock d'un parc" /><StkMsg tone="warn">Votre accès au suivi des stocks est en consultation seule : l'import est réservé aux agents MMTE.</StkMsg></>;
  const stockSheets = parsed ? parsed.sheets.filter((s) => s.role === "stock") : [];
  const pv = preview2 || preview;

  const commit = async () => {
    if (!parsed || !parcOk) return;
    setBusy("Enregistrement de l'import..."); setErr("");
    try {
      const pl = stkCommitPayload({ parsed, parcName: parc, date, file, comment, forced, synonyms: tpl.synonyms, applied });
      if (ctrl) pl.anomalies = (pl.anomalies || []).concat([{ code: "controle_mmte", niveau: "info", texte: stkCtrlResume(ctrl), items: [] }]);
      const res = await stkImportEtapes(pl, setEtapes);
      if (res && res.import_id) stkGarderOriginaux(res.import_id, files); // 6.55 : fichiers d'origine conservés (rouvrables depuis l'historique)
      setResult(res); setBusy(""); setEtapes(null); if (typeof stkSpecsKick === "function") stkSpecsKick();
      reloadDash();
    } catch (e) { setBusy(""); setEtapes(null); setErr(stkErrText(e)); }
  };
  const reset = () => { setFiles([]); setRoles({}); setMoveRes(null); setWb(null); setParsed(null); setPreview(null); setResult(null); setForced({}); setComment(""); if (inputRef.current) inputRef.current.value = ""; };

  if (result) return <>
    <StkPageHead title="Import enregistré" sub={`${parc.toUpperCase()} — stock du ${stkFmt(date)}`} />
    <StkCard className="p-5 space-y-4">
      <StkMsg tone="ok"><b>{result.nb_chassis} véhicules</b> enregistrés pour le parc {parc.toUpperCase()}.{result.is_initial ? " C'est le premier import de ce parc : ces véhicules forment son stock initial." : ""}{result.reconstruit ? " Fichier antérieur au dernier import : l'historique du parc a été recalculé." : ""}</StkMsg>
      {!result.is_initial && <div className="grid grid-cols-3 gap-3"><StkKpi label="Entrées" value={result.entrees} tone="green" /><StkKpi label="Sorties" value={result.sorties} tone="rose" /><StkKpi label="Transferts vers un autre parc" value={result.transferts} tone="slate" /></div>}
      <div className="flex flex-wrap gap-2"><StkBtn kind="primary" onClick={() => openParc(result.parc_id)}>Voir le parc</StkBtn><StkBtn onClick={() => { reset(); setParc(""); }}><Upload size={16} /> Importer un autre fichier</StkBtn></div>
    </StkCard>
  </>;

  return <>
    <StkPageHead title="Importer le stock d'un parc" sub="Choisissez le parc et déposez le ou les fichiers reçus (Excel, CSV ou PDF ; stock, entrées et sorties, une ou plusieurs feuilles). L'outil reconnaît chaque tableau et compare avec le dernier stock du parc." right={<StkBtn small onClick={() => C.go("bulk")}><StkIc.Layers size={14} />
    <StkImportVerif /> Plusieurs fichiers : import groupé</StkBtn>} />
    <StkCard className="p-4 md:p-5 space-y-4">
      <div className="grid md:grid-cols-3 gap-3">
        <StkField label="Parc"><ParcAutocomplete value={parc} onChange={setParc} parcsList={parcNames} /></StkField>
        <StkField label="Date du stock" hint="Date de réception du fichier (modifiable si le fichier arrive en retard)"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={stkInput} /></StkField>
        <StkField label="Commentaire (facultatif)"><input value={comment} onChange={(e) => setComment(e.target.value)} className={stkInput} /></StkField>
      </div>
      <label className="block rounded-2xl border-2 border-dashed border-[#1B4F8C]/30 bg-[#F4F8FC] hover:bg-[#EAF1FA] p-6 text-center cursor-pointer"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files); }}>
        <input ref={inputRef} type="file" multiple className="hidden" accept=".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.txt,.pdf" onChange={(e) => { onFile(e.target.files); e.target.value = ""; }} data-testid="import-files" />
        <FileSpreadsheet size={30} className="mx-auto text-[#1B4F8C]" />
        <div className="font-bold text-[#123A66] mt-2">{files.length ? "Ajouter un autre fichier pour ce parc (entrées, sorties…)" : "Déposer le ou les fichiers ici, ou cliquer pour les choisir"}</div>
        <div className="text-xs text-slate-500 mt-1">{files.length ? "Les fichiers s'ajoutent à ceux déjà choisis : ils sont lus ensemble." : "Plusieurs fichiers possibles pour le même parc : stock, entrées, sorties (Excel ou PDF), en une fois ou l'un après l'autre"}</div>
      </label>
      {files.length > 0 && <div className="flex flex-wrap items-center gap-2" data-testid="import-file-list">
        <span className="text-xs font-bold text-slate-500">{files.length} fichier{files.length > 1 ? "s" : ""} · {(file.size / 1024).toFixed(0)} Ko :</span>
        {files.map((f, i) => <span key={f.name + i} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD8E8] bg-white pl-2.5 pr-1 py-1 text-xs font-semibold text-[#0B1F38]">
          <FileSpreadsheet size={13} className="text-[#1B4F8C]" />{f.name}
          <button type="button" disabled={!!busy} title="Retirer ce fichier" className="w-5 h-5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-700" onClick={() => onFile(files.filter((_, j) => j !== i), true)}>×</button>
        </span>)}
        <button type="button" disabled={!!busy} className="text-xs underline text-slate-500" onClick={() => onFile([], true)}>Tout retirer</button>
        {wb && <StkBtn small disabled={!!busy} onClick={() => stkVoir({ titre: files.length > 1 ? `${files.length} fichiers · ${parc || "parc à choisir"}` : file.name, sous: `Tel que lu par l'outil${parc ? ` pour ${parc.toUpperCase()}` : ""} · stock du ${stkFmt(date)}`, feuilles: stkFeuillesImport(wb, parsed) })} data-testid="import-ouvrir"><Eye size={14} /> Ouvrir {files.length > 1 ? "les fichiers" : "le fichier"}</StkBtn>}
      </div>}
      {etapes ? <StkImportEtapes e={etapes} /> : busy && <StkMsg tone="info">{busy}{prog && <div className="mt-2"><StkProgressBar p={prog} size={file && file.size} /></div>}</StkMsg>}
      {err && <StkMsg tone="err">{err}</StkMsg>}
    </StkCard>

    {parsed && !parsed.rows.length && hasMoves && <StkCard className="p-4 md:p-5 space-y-3" data-testid="moves-only">
      <div className="font-bold text-[#0B1F38] text-lg">Entrées et sorties sans état de stock</div>
      <StkSheetRoles sheets={parsed.sheets} onRole={setRole} />
      <StkMsg tone="info">Aucune feuille de stock dans {files.length > 1 ? "ces fichiers" : "ce fichier"} : {dm.entrees.length} entrée(s) et {dm.sorties.length} sortie(s) déclarées. Elles seront enregistrées comme des mouvements saisis pour le parc{parcOk ? ` ${parc.toUpperCase()}` : ""}, à leur date (sinon au {stkFmt(date)}). Les sorties avec un n° de déclaration sont notées justifiées.</StkMsg>
      {moveRes ? <StkMsg tone="ok">{Object.entries(moveRes).map(([k, r]) => <div key={k}>{k === "entree" ? "Entrées" : "Sorties"} : <b>{r.ok}</b> enregistrée(s) sur {r.total}{r.deja_present ? ` · ${r.deja_present} déjà présente(s)` : ""}{r.absents ? ` · ${r.absents} absente(s) du stock` : ""}{r.inconnus ? ` · ${r.inconnus} châssis inconnu(s)` : ""}</div>)}</StkMsg>
        : <div className="flex gap-2"><StkBtn kind="primary" disabled={!!busy || !parcOk || !stkCan(C, "saisir")} onClick={saveMoves} data-testid="save-moves-only"><StkIc.Check size={16} /> Enregistrer ces mouvements</StkBtn><StkBtn onClick={reset}>Annuler</StkBtn></div>}
      {!parcOk && <StkMsg tone="warn">Choisissez le parc.</StkMsg>}
    </StkCard>}
    {parsed && !parsed.rows.length && !hasMoves && <StkCard className="p-4 md:p-5 space-y-3">
      {parsed.sheets.length > 0 && <StkSheetRoles sheets={parsed.sheets} onRole={setRole} />}
      <StkMsg tone="warn">Aucun tableau de châssis n'a été reconnu automatiquement. Indiquez l'onglet et la ligne d'en-tête du tableau.</StkMsg>
      <StkManualHeader wb={wb} onApply={(sheet, row) => { const f = { [sheet]: { header_row: row, mapping: null } }; setForced(f); analyse(wb, parc.trim().toUpperCase(), f); }} />
    </StkCard>}

    {parsed && parsed.rows.length > 0 && <>
      <StkCard className="p-4 md:p-5 space-y-3">
        <div className="font-bold text-[#0B1F38] text-lg">1. Lecture du fichier</div>
        <StkSheetRoles sheets={parsed.sheets} onRole={setRole} onEdit={(sh) => setEditMap(sh)} />
        <div className="text-sm font-bold text-slate-600">Aperçu des premières lignes lues</div>
        <div className="overflow-x-auto -mx-4 md:mx-0"><table className="w-full text-xs min-w-[760px]"><thead><tr className="text-left text-slate-500 border-b border-slate-200">{["Ligne", "Châssis", "Marque", "Modèle", "Année", "Navire", "Manifeste", "BL", "Arrivée", "Transfert", "Dépôt"].map((h) => <th key={h} className="py-1.5 px-2">{h}</th>)}</tr></thead>
          <tbody>{parsed.rows.slice(0, 8).map((r, i) => <tr key={i} className="border-b border-slate-100"><td className="py-1.5 px-2 text-slate-400">{r.line}</td><td className="px-2 font-plex-mono font-bold">{r.chassis}</td><td className="px-2">{r.marque}</td><td className="px-2">{r.modele}</td><td className="px-2">{r.annee}</td><td className="px-2">{r.navire}</td><td className="px-2">{r.manifeste}</td><td className="px-2">{r.bl}</td><td className="px-2">{stkFmt(r.date_arrivee)}</td><td className="px-2">{stkFmt(r.date_transfert)}</td><td className="px-2">{stkFmt(stkSit(r, stkToday(), cfg).depot)}</td></tr>)}</tbody></table></div>
        {parsed.anomalies.some((a) => a.niveau === "info") && <div className="space-y-2">{parsed.anomalies.filter((a) => a.niveau === "info").map((a, i) => <StkMsg key={i} tone={a.niveau === "erreur" ? "warn" : a.niveau === "info" ? "info" : "warn"}><div className="flex flex-wrap gap-2 items-center"><span className="flex-1">{a.texte}{a.code === "doublon" ? " — seule la première ligne de chaque châssis est retenue." : ""}</span>{a.items && a.items.length > 0 && <button className="text-xs font-bold underline" onClick={() => setShowList({ title: a.texte, items: a.items })}>Voir la liste</button>}</div></StkMsg>)}</div>}
      </StkCard>

      {!parcOk && <StkMsg tone="warn">Choisissez le parc pour comparer avec son dernier stock.</StkMsg>}
      {parcOk && <StkCard className="p-4 md:p-5 space-y-3">
        <div className="font-bold text-[#0B1F38] text-lg">2. Points à vérifier</div>
        <StkAnomalyReview issues={issues} decisions={decisions} setDecisions={setDecisions} stockDate={date} onEditColumns={stockSheets[0] ? () => setEditMap(stockSheets[0]) : null} />
      </StkCard>}
      {preview && <StkCard className="p-4 md:p-5 space-y-3">
        <div className="font-bold text-[#0B1F38] text-lg">3. Comparaison avec le dernier stock {lastDate ? `(stock du ${stkFmt(lastDate)})` : ""}</div>
        {pv.is_initial ? <StkMsg tone="info">Premier import pour ce parc : les <b>{pv.nb_chassis}</b> véhicules formeront son stock initial. Les entrées et sorties seront calculées à partir du prochain import.</StkMsg> :
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StkKpi label="Véhicules dans le fichier" value={pv.nb_chassis} />
            <StkKpi label="Entrées" value={pv.entrees.length} tone="green" onClick={() => setShowList({ title: "Entrées", items: pv.entrees })} />
            <StkKpi label="Sorties ou transferts" sub="absents du fichier : sortie, ou transfert parc à parc" value={pv.sorties.length} tone="rose" onClick={() => setShowList({ title: "Absents du fichier : sorties ou transferts parc à parc", note: "Sauf déclaration, un véhicule absent peut avoir été transféré vers un autre parc : l'outil le confirme ensuite avec l'historique MMTE et GUCE du châssis.", items: pv.sorties })} />
            <StkKpi label="Inchangés" value={pv.inchanges} tone="slate" />
          </div>}
        {!pv.is_initial && (pv.gardes_mmte || []).length > 0 && <StkMsg tone="info"><div className="flex flex-wrap gap-2 items-start" data-testid="gardes-mmte"><span className="flex-1"><b>{pv.gardes_mmte.length}</b> véhicule(s) absent(s) du fichier restent au stock, <b>grisés</b> : d'après MMTE ils sont toujours au parc ({pv.gardes_mmte.filter((g) => g.attendue).length} enlevé(s) du PTU pour ce parc, constat de réception non fait ; {pv.gardes_mmte.filter((g) => !g.attendue).length} réceptionné(s) sans constat de sortie). Ils ne sont pas comptés comme sorties.</span>
          <button className="text-xs font-bold underline" onClick={() => setShowList({ title: "Absents du fichier, gardés au stock d'après MMTE (grisés)", items: pv.gardes_mmte.map((g) => g.chassis) })}>Voir la liste</button></div></StkMsg>}
        {tooOld && <StkMsg tone="warn">Ce fichier est <b>antérieur</b> au dernier import du parc (stock du {stkFmt(lastDate)}). Il sera inséré à sa date et tout l'historique du parc sera recalculé automatiquement ; les justificatifs déjà saisis sont conservés. Les chiffres ci-dessus sont indicatifs.</StkMsg>}
        {pv.autres_parcs.length > 0 && <StkMsg tone="warn"><div className="flex flex-wrap gap-2"><span className="flex-1">{pv.autres_parcs.length} véhicule(s) figurent encore dans le stock d'un autre parc : ils seront enregistrés comme <b>entrées par transfert</b>, et leur sortie de l'autre parc sera reconnue comme transfert à son prochain import.</span><button className="text-xs font-bold underline" onClick={() => setShowList({ title: "Présents dans un autre parc", items: pv.autres_parcs.map((x) => `${x.chassis} — ${x.parc}`) })}>Voir</button></div></StkMsg>}
        <StkDeclaredCheck parsed={parsed} preview={pv} rows={(applied || parsed).rows} />
        {!pv.is_initial && <StkImportControle parc={parc} entrees={pv.entrees} absents={pv.sorties} onResult={setCtrl} />}{preview2 && <div className="text-xs text-slate-500">Chiffres recalculés après vos corrections.</div>}
        {pending.length > 0 && <StkMsg tone="warn">{pending.length} point(s) à vérifier restent à décider (étape 2) : gardez-les tels quels, corrigez-les ou refusez-les.</StkMsg>}
        {applied && applied.refused && <StkRefusalBox parc={parc} date={date} reason={applied.refused} />}
        <div className="flex flex-wrap gap-2 pt-1">
          <StkBtn kind="primary" disabled={!!busy || !parcOk || pending.length > 0 || !!(applied && applied.refused)} onClick={commit} data-testid="import-validate"><StkIc.Check size={16} /> Valider l'import{applied && applied.excluded ? ` (${new Set(applied.rows.map((r) => r.chassis)).size} véhicules)` : ""}</StkBtn>
          <StkBtn onClick={reset}>Annuler</StkBtn>
        </div>
      </StkCard>}
    </>}
    {editMap && <StkMappingModal sheet={editMap} wb={wb} onClose={() => setEditMap(null)} onApply={(m, hr) => { const f = { ...forced, [editMap.name]: { mapping: m, header_row: hr } }; setForced(f); setEditMap(null); analyse(wb, parc.trim().toUpperCase(), f); }} />}
    {showList && <StkModal title={showList.title} onClose={() => setShowList(null)}>{showList.note && <div className="text-xs text-slate-600 mb-2">{showList.note}</div>}<div className="text-[11px] text-slate-500 mb-2">Cliquez sur un châssis pour ouvrir sa fiche (nos stocks, MMTE, GUCE).</div><div className="font-plex-mono text-sm columns-1 md:columns-2 gap-6">{showList.items.map((x, i) => <div key={i} className="py-0.5 break-all"><button type="button" className="text-[#1B4F8C] underline decoration-dotted" onClick={() => C.openVehicle({ chassis: x, horsStock: true })}>{x}</button></div>)}</div></StkModal>}
  </>;
}
// Rôle de chaque feuille (ou tableau d'un PDF) : reconnu automatiquement, modifiable
const STK_ROLE_LABEL = { stock: "Stock", entrees: "Entrées déclarées", sorties: "Sorties déclarées", ignorer: "Ignorée" };
const STK_ROLE_TONE = { stock: "bg-[#EAF1FA] text-[#123A66] border-[#C9DBEF]", entrees: "bg-emerald-50 text-emerald-800 border-emerald-200", sorties: "bg-rose-50 text-rose-800 border-rose-200", ignorer: "bg-slate-100 text-slate-500 border-slate-200" };
function StkSheetRoles({ sheets, onRole, onEdit }) {
  return <div className="space-y-2" data-testid="sheet-roles">{sheets.map((s) => <div key={s.name} className="flex flex-wrap items-center gap-2 text-sm bg-[#F4F8FC] rounded-xl px-3 py-2">
    <b className="break-all">{s.name.includes(" › ") ? <>{s.name.split(" › ")[0]} <span className="text-slate-400">›</span> {s.name.split(" › ").slice(1).join(" › ")}</> : <>Onglet « {s.name} »</>}</b>
    <select value={s.role} onChange={(e) => onRole(s.name, e.target.value)} className={`rounded-lg border-2 px-2 py-1 text-xs font-bold ${STK_ROLE_TONE[s.role]}`} data-testid={"role-" + s.name}>
      {Object.entries(STK_ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
    <span className="text-[11px] text-slate-500">{s.roleWhy === "choisi" ? "choisi par vous" : `reconnu par ${s.roleWhy}`}</span>
    {s.role !== "ignorer" && <span className="text-slate-600">{s.rows.length} ligne(s) · en-tête ligne {s.headerLine}</span>}
    {s.role !== "ignorer" && s.role !== "stock" && <span className="text-[11px] text-slate-500">{s.mapping.date_mouvement != null ? "date du mouvement lue" : "sans date de mouvement"}{s.mapping.justif_numero != null ? " · n° de déclaration lu" : ""}</span>}
    {s.role !== "ignorer" && <StkBadge tone={s.source === "modele" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : s.source === "manuel" ? "bg-amber-50 text-amber-900 border-amber-300" : "bg-sky-50 text-sky-800 border-sky-200"}>{s.source === "modele" ? "Modèle du parc reconnu" : s.source === "manuel" ? "Correspondance corrigée" : "Détection automatique"}</StkBadge>}
    {s.grouped && <span className="text-xs text-slate-500">(navire et date recopiés sur les lignes du même groupe)</span>}
    <div className="flex-1" />
    {onEdit && s.role !== "ignorer" && <StkBtn small onClick={() => onEdit(s)}><StkIc.Edit size={14} /> Vérifier les colonnes</StkBtn>}
  </div>)}</div>;
}
// Comparaison des mouvements déclarés par le parc avec ceux constatés, et ce qui sera enregistré
function StkDeclaredCheck({ parsed, preview, rows }) {
  const [list, setList] = useState(null);
  const dm = parsed.declMoves || { entrees: [], sorties: [] };
  const blocks = [];
  const inFile = new Set((rows || parsed.rows).map((r) => r.chassis));
  const L = (title, items) => items.length ? <button className="text-xs font-bold underline ml-1" onClick={() => setList({ title, items })}>voir</button> : null;
  if (!preview.is_initial && (dm.entrees.length || dm.sorties.length)) {
    const E = new Set(preview.entrees), S = new Set(preview.sorties);
    const de = dm.entrees.map((r) => r.chassis), ds = dm.sorties.map((r) => r.chassis);
    const DE = new Set(de), DS = new Set(ds);
    const eOk = de.filter((c) => E.has(c)), eAbs = de.filter((c) => !E.has(c) && !inFile.has(c) && !DS.has(c)), eNon = [...E].filter((c) => !DE.has(c));
    const sOk = ds.filter((c) => S.has(c)), sPres = ds.filter((c) => inFile.has(c)), sAr = ds.filter((c) => !S.has(c) && !inFile.has(c)), sNon = [...S].filter((c) => !DS.has(c));
    const withDate = (arr) => arr.filter((r) => r.date).length, withNum = dm.sorties.filter((r) => r.justif_numero && S.has(r.chassis)).length;
    blocks.push(<div key="d" className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5 text-sm" data-testid="declared-check">
      <div className="font-bold text-[#0B1F38]">Mouvements déclarés par le parc</div>
      {dm.entrees.length > 0 && <div><b>Entrées</b> : {dm.entrees.length} déclarée(s) · <span className="text-emerald-700">{eOk.length} confirmée(s)</span>{L("Entrées confirmées", eOk)}
        {eNon.length > 0 && <> · <span className="text-amber-700">{eNon.length} constatée(s) non déclarée(s)</span>{L("Entrées constatées non déclarées", eNon)}</>}
        {eAbs.length > 0 && <> · <span className="text-rose-700">{eAbs.length} déclarée(s) mais absente(s) du stock</span>{L("Entrées déclarées absentes du stock", eAbs)}</>}
        {withDate(dm.entrees) > 0 && <span className="text-slate-500"> · dates réelles lues</span>}</div>}
      {dm.sorties.length > 0 && <div><b>Sorties</b> : {dm.sorties.length} déclarée(s) · <span className="text-emerald-700">{sOk.length} confirmée(s)</span>{L("Sorties confirmées", sOk)}
        {sNon.length > 0 && <> · <span className="text-amber-700">{sNon.length} constatée(s) non déclarée(s)</span>{L("Sorties constatées non déclarées", sNon)}</>}
        {sPres.length > 0 && <> · <span className="text-rose-700">{sPres.length} déclarée(s) mais toujours dans le stock</span>{L("Sorties déclarées toujours dans le stock", sPres)}</>}
        {sAr.length > 0 && <> · <span className="text-sky-700">{sAr.length} aller(s)-retour(s)</span>{L("Allers-retours (entrés puis sortis entre deux états)", sAr)}</>}</div>}
      <ul className="text-xs text-slate-600 list-disc pl-5 space-y-0.5">
        {(withDate(dm.entrees) + withDate(dm.sorties)) > 0 && <li>Les mouvements prendront la date déclarée par le parc (si elle tombe depuis l'état précédent).</li>}
        {withNum > 0 && <li>{withNum} sortie(s) avec un n° de déclaration seront notées « justifiées (déclarées par le parc) », à valider par un agent.</li>}
        {sAr.length > 0 && <li>{sAr.length} véhicule(s) entré(s) puis sorti(s) entre les deux états seront enregistrés (entrée et sortie).</li>}
        {(sPres.length + eAbs.length) > 0 && <li>Les contradictions iront dans l'onglet « À régulariser » du parc.</li>}
      </ul>
    </div>);
  }
  const d = parsed.declared || {};
  if (d.initial != null && d.final != null) blocks.push(<div key="t" className="text-xs text-slate-500">Résumé du parc : stock initial {d.initial} · entrées {d.entrees != null ? d.entrees : "?"} · sorties {d.sorties != null ? d.sorties : "?"} · stock final {d.final}</div>);
  return <>{blocks}{list && <StkModal title={list.title} onClose={() => setList(null)}><div className="font-plex-mono text-sm columns-1 md:columns-2 gap-6">{list.items.map((x, i) => <div key={i} className="py-0.5 break-all">{x}</div>)}</div></StkModal>}</>;
}
function StkManualHeader({ wb, onApply }) {
  const [sheet, setSheet] = useState(wb.SheetNames[0]);
  const [line, setLine] = useState(1);
  const rows = useMemo(() => stkSheetRows(wb.Sheets[sheet]), [sheet]);
  const off = rows.offset || 0;
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-3 items-end">
      <StkField label="Onglet"><select value={sheet} onChange={(e) => setSheet(e.target.value)} className={stkInput}>{wb.SheetNames.map((n) => <option key={n}>{n}</option>)}</select></StkField>
      <StkField label="Ligne d'en-tête (numéro Excel)"><input type="number" min="1" value={line} onChange={(e) => setLine(Number(e.target.value))} className={stkInput} /></StkField>
      <StkBtn kind="primary" onClick={() => onApply(sheet, Math.max(0, line - off - 1))}>Lire à partir de cette ligne</StkBtn>
    </div>
    <div className="overflow-x-auto"><table className="text-xs"><tbody>{rows.slice(0, 25).map((r, i) => <tr key={i} className={i === line - off - 1 ? "bg-amber-100" : ""}><td className="pr-2 text-slate-400">{i + off + 1}</td>{(r || []).slice(0, 14).map((c, j) => <td key={j} className="px-2 py-0.5 border border-slate-100 whitespace-nowrap max-w-[160px] truncate">{stkText(c)}</td>)}</tr>)}</tbody></table></div>
  </div>;
}
function StkMappingModal({ sheet, wb, onClose, onApply }) {
  const rows = useMemo(() => stkSheetRows(wb.Sheets[sheet.name]), []);
  const off = rows.offset || 0;
  const [line, setLine] = useState(sheet.headerLine);
  const hr = Math.max(0, line - off - 1);
  const header = rows[hr] || [];
  const width = Math.max(header.length, ...rows.slice(hr + 1, hr + 30).map((r) => (r || []).length));
  const [map, setMap] = useState(() => ({ ...sheet.mapping }));
  const colField = {};
  Object.entries(map).forEach(([f, j]) => { colField[j] = f; });
  const setCol = (j, field) => {
    const m = { ...map };
    Object.keys(m).forEach((f) => { if (m[f] === j) delete m[f]; });
    if (field && field !== "ignore") { delete m[field]; m[field] = j; }
    setMap(m);
  };
  const sample = (j) => rows.slice(hr + 1, hr + 40).map((r) => r && r[j]).filter((v) => v != null && stkText(v) !== "").slice(0, 3).map((v) => v instanceof Date ? stkFmt(stkParseDate(v).iso) : stkText(v)).join(" · ");
  return <StkModal wide title={`Correspondance des colonnes · onglet « ${sheet.name} »`} onClose={onClose} footer={<><StkBtn onClick={onClose}>Fermer</StkBtn><StkBtn kind="primary" disabled={map.chassis == null} onClick={() => onApply(map, hr)}>Appliquer et relire</StkBtn></>}>
    <div className="space-y-3">
      <StkMsg tone="info">Vérifiez à quoi correspond chaque colonne. La correspondance validée est mémorisée pour ce parc : les prochains fichiers de même présentation seront lus automatiquement.</StkMsg>
      <StkField label="Ligne d'en-tête (numéro Excel)"><input type="number" min="1" value={line} onChange={(e) => setLine(Number(e.target.value) || 1)} className={`${stkInput} max-w-[140px]`} /></StkField>
      <div className="overflow-x-auto"><table className="w-full text-sm min-w-[620px]"><thead><tr className="text-left text-[11px] uppercase text-slate-500 border-b-2 border-slate-200"><th className="py-2 px-2">Col.</th><th className="px-2">En-tête du fichier</th><th className="px-2">Exemples de valeurs</th><th className="px-2">Correspond à</th></tr></thead>
        <tbody>{Array.from({ length: width }).map((_, j) => <tr key={j} className="border-b border-slate-100">
          <td className="py-1.5 px-2 text-slate-400">{XLSX.utils.encode_col(j)}</td>
          <td className="px-2 font-semibold">{stkText(header[j]) || <span className="text-slate-300">(vide)</span>}</td>
          <td className="px-2 text-xs text-slate-500 max-w-[260px] truncate">{sample(j)}</td>
          <td className="px-2"><select value={colField[j] || "ignore"} onChange={(e) => setCol(j, e.target.value)} className={`${stkInput} py-1`}>{Object.entries(STK_FIELDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
        </tr>)}</tbody></table></div>
      {map.chassis == null && <StkMsg tone="err">Indiquez la colonne des châssis.</StkMsg>}
    </div>
  </StkModal>;
}

// ---------------- Administration du module stock ----------------
function StkAdmin() {
  const [tab, setTab] = useState("params");
  return <>
    <StkPageHead title="Administration du suivi des stocks" sub="Contrôle total : paramètres, parcs, lecture des fichiers, journal et corbeille. Véhicules et mouvements se modifient depuis leur fiche." />
    <StkTabs tabs={[{ key: "params", label: "Paramètres" }, { key: "users", label: "Utilisateurs" }, { key: "parcs", label: "Parcs" }, { key: "backup", label: "Sauvegarde" }, { key: "syn", label: "Noms de colonnes" }, { key: "tpl", label: "Modèles de fichiers" }, { key: "alias", label: "Châssis corrigés" }, { key: "audit", label: "Journal" }, { key: "recherches", label: "Journal des recherches" }, { key: "errors", label: "Erreurs récentes" }, { key: "trash", label: "Corbeille" }]} value={tab} onChange={setTab} />
    {tab === "users" && <StkAdminUsers />}
    {tab === "backup" && <StkAdminBackup />}
    {tab === "alias" && <StkAdminAliases />}
    {tab === "params" && <StkAdminParams />}
    {tab === "parcs" && <StkAdminParcs />}
    {tab === "syn" && <StkAdminSynonyms />}
    {tab === "tpl" && <StkAdminTemplates />}
    {tab === "audit" && <StkAdminAudit />}
    {tab === "recherches" && <StkAdminRecherches />}
    {tab === "errors" && <StkAdminErrors />}
    {tab === "trash" && <StkAdminTrash />}
  </>;
}
function StkAdminParcs() {
  const C = React.useContext(StkCtx);
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = async () => { try { setRows(await stkCall("parcs_list")); } catch (e) { alert(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  const act = async (a, p, conf) => { if (conf && !window.confirm(conf)) return; try { await stkCall(a, p); load(); C.reloadDash(); } catch (e) { alert(stkErrText(e)); } };
  const cols = [
    { key: "name", label: "Parc", render: (r) => <b className={r.deleted_at ? "line-through text-slate-400" : ""}>{r.name}</b> },
    { key: "active", label: "État", render: (r) => r.deleted_at ? <StkBadge>Corbeille</StkBadge> : r.active ? <StkBadge tone="bg-emerald-50 text-emerald-800 border-emerald-200">Actif</StkBadge> : <StkBadge>Masqué</StkBadge> },
    { key: "note", label: "Note", render: (r) => <span className="text-slate-500">{r.note}</span> },
    { key: "act", label: "", sortable: false, render: (r) => <div className="flex gap-2 justify-end" onClick={(e) => e.stopPropagation()}>
      {r.deleted_at ? <StkBtn small onClick={() => act("parc_restore", { id: r.id })}>Restaurer</StkBtn> : <>
        <StkBtn small onClick={() => setEdit(r)}>Modifier</StkBtn>
        <StkBtn small onClick={() => act("parc_save", { id: r.id, active: !r.active })}>{r.active ? "Masquer" : "Afficher"}</StkBtn>
        <StkBtn small kind="danger" onClick={() => act("parc_delete", { id: r.id }, `Mettre le parc ${r.name} à la corbeille ? Son historique est conservé.`)}>Supprimer</StkBtn></>}
    </div> }
  ];
  return <StkCard className="p-4 md:p-5 space-y-3">
    <div className="flex items-center gap-2"><div className="text-sm text-slate-500 flex-1">La liste est reprise automatiquement des parcs d'INVENTAIRE MMTE. Vous pouvez aussi en ajouter, renommer, masquer ou supprimer ici.</div><StkBtn small kind="primary" onClick={() => setEdit({})}><StkIc.Plus size={14} /> Ajouter un parc</StkBtn></div>
    {!rows ? <StkLoading /> : <StkTable columns={cols} rows={rows} rowKey={(r) => r.id} />}
    {edit && <StkParcForm parc={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); C.reloadDash(); }} />}
  </StkCard>;
}
function StkParcForm({ parc, onClose, onSaved }) {
  const [name, setName] = useState(parc.name || "");
  const [note, setNote] = useState(parc.note || "");
  const [err, setErr] = useState("");
  const save = async () => { try { await stkCall("parc_save", parc.id ? { id: parc.id, name, note } : { name, note, active: true }); onSaved(); } catch (e) { setErr(stkErrText(e)); } };
  return <StkModal title={parc.id ? "Modifier le parc" : "Ajouter un parc"} onClose={onClose} footer={<><StkBtn onClick={onClose}>Annuler</StkBtn><StkBtn kind="primary" disabled={!name.trim()} onClick={save}>Enregistrer</StkBtn></>}>
    <div className="space-y-3"><StkField label="Nom du parc"><input value={name} onChange={(e) => setName(e.target.value)} className={stkInput} /></StkField><StkField label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} className={stkInput} /></StkField>{err && <StkMsg tone="err">{err}</StkMsg>}</div>
  </StkModal>;
}
function StkAdminSynonyms() {
  const [rows, setRows] = useState(null);
  const [field, setField] = useState("chassis");
  const [syn, setSyn] = useState("");
  const load = async () => { try { const t = await stkCall("templates", {}); setRows(t.synonyms); } catch (e) { alert(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  const add = async () => { if (!syn.trim()) return; try { await stkCall("synonym_save", { field, synonym: stkNorm(syn) }); setSyn(""); load(); } catch (e) { alert(stkErrText(e)); } };
  const del = async (id) => { if (!window.confirm("Supprimer ce nom de colonne ?")) return; try { await stkCall("synonym_delete", { id }); load(); } catch (e) { alert(stkErrText(e)); } };
  const fields = Object.entries(STK_FIELDS).filter(([k]) => k !== "ignore");
  return <StkCard className="p-4 md:p-5 space-y-4">
    <div className="text-sm text-slate-500">Noms de colonnes appris en plus de ceux reconnus d'office. Ils s'ajoutent automatiquement quand une correspondance est corrigée à l'import.</div>
    <div className="flex flex-wrap gap-2 items-end">
      <StkField label="Champ"><select value={field} onChange={(e) => setField(e.target.value)} className={stkInput}>{fields.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></StkField>
      <StkField label="Nom de colonne dans les fichiers"><input value={syn} onChange={(e) => setSyn(e.target.value)} className={stkInput} placeholder="ex. N° DE SERIE" /></StkField>
      <StkBtn kind="primary" onClick={add}><StkIc.Plus size={14} /> Ajouter</StkBtn>
    </div>
    {!rows ? <StkLoading /> : <StkTable rowKey={(r) => r.id} rows={rows} columns={[{ key: "synonym", label: "Nom (normalisé)", render: (r) => <span className="font-plex-mono">{r.synonym}</span> }, { key: "field", label: "Correspond à", render: (r) => STK_FIELDS[r.field] || r.field }, { key: "x", label: "", sortable: false, render: (r) => <div className="text-right"><StkBtn small kind="danger" onClick={() => del(r.id)}>Supprimer</StkBtn></div> }]} empty="Aucun nom ajouté pour l'instant." />}
    <details className="text-xs text-slate-500"><summary className="cursor-pointer font-bold">Noms reconnus d'office</summary><div className="mt-2 space-y-1">{Object.entries(STK_BASE_SYNONYMS).map(([k, l]) => <div key={k}><b>{STK_FIELDS[k]}</b> : {l.join(", ")}</div>)}</div></details>
  </StkCard>;
}
function StkAdminTemplates() {
  const [rows, setRows] = useState(null);
  const load = async () => { try { setRows(await stkCall("templates_all")); } catch (e) { alert(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  const del = async (id) => { if (!window.confirm("Supprimer ce modèle ? Le prochain fichier de ce parc sera relu automatiquement.")) return; try { await stkCall("template_delete", { id }); load(); } catch (e) { alert(stkErrText(e)); } };
  return <StkCard className="p-4 md:p-5 space-y-3">
    <div className="text-sm text-slate-500">Présentation de fichier mémorisée pour chaque parc (colonnes et ligne d'en-tête). Supprimez un modèle si un parc change complètement de présentation.</div>
    {!rows ? <StkLoading /> : <StkTable rowKey={(r) => r.id} rows={rows} columns={[{ key: "parc", label: "Parc", sort: (r) => r.parcs && r.parcs.name, render: (r) => <b>{r.parcs && r.parcs.name}</b> }, { key: "sheet", label: "Onglet" }, { key: "mapping", label: "Colonnes", sortable: false, render: (r) => <span className="text-xs text-slate-600">{Object.entries(r.mapping || {}).map(([f, j]) => `${STK_FIELDS[f] || f} → ${XLSX.utils.encode_col(j)}`).join(" · ")}</span> }, { key: "updated_at", label: "Mis à jour", render: (r) => <span className="text-xs">{stkFmtTs(r.updated_at)}<br />{r.updated_by}</span> }, { key: "x", label: "", sortable: false, render: (r) => <StkBtn small kind="danger" onClick={() => del(r.id)}>Supprimer</StkBtn> }]} empty="Aucun modèle mémorisé." />}
  </StkCard>;
}
function StkAdminAudit() {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const load = async () => { try { setRows(await stkCall("audit", { q, limit: 500 })); } catch (e) { alert(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  return <StkCard className="p-4 md:p-5 space-y-3">
    <form onSubmit={(e) => { e.preventDefault(); load(); }} className="flex gap-2"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher dans le journal (nom, châssis, parc...)" className={`${stkInput} flex-1`} /><StkBtn type="submit">Rechercher</StkBtn></form>
    {!rows ? <StkLoading /> : <StkTable rowKey={(r) => r.id} rows={rows} columns={[{ key: "at", label: "Date", render: (r) => <span className="text-xs whitespace-nowrap">{stkFmtTs(r.at)}</span> }, { key: "by_name", label: "Par", render: (r) => <b>{r.by_name}</b> }, { key: "action", label: "Action" }, { key: "detail", label: "Détail", render: (r) => <span className="text-slate-600">{r.detail}</span> }]} empty="Journal vide." />}
  </StkCard>;
}
function StkAdminErrors() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const load = async () => { setErr(""); try { setRows(await stkCall("errors_list", { limit: 300 })); } catch (e) { setErr(stkErrText(e)); setRows([]); } };
  useEffect(() => { load(); }, []);
  const purge = async () => { if (!window.confirm("Vider le journal des erreurs ?")) return; try { await stkCall("errors_purge"); load(); } catch (e) { alert(stkErrText(e)); } };
  return <StkCard className="p-4 md:p-5 space-y-3">
    <div className="flex flex-wrap items-center gap-2"><div className="flex-1 min-w-[220px] text-sm text-slate-600">Erreurs survenues sur les appareils des agents (inventaire et suivi des stocks). Elles aident à corriger un problème sans attendre qu'il soit signalé.</div><StkBtn small onClick={load}><RefreshCw size={14} /> Actualiser</StkBtn>{rows && rows.length > 0 && <StkBtn small kind="danger" onClick={purge}>Vider</StkBtn>}</div>
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!rows ? <StkLoading /> : <StkTable rowKey={(r) => r.id} rows={rows} columns={[{ key: "at", label: "Date", render: (r) => <span className="text-xs whitespace-nowrap">{stkFmtTs(r.at)}</span> }, { key: "name", label: "Agent", render: (r) => <b>{r.name}</b> }, { key: "app_version", label: "Version" }, { key: "message", label: "Erreur", render: (r) => <div className="text-xs"><div className="text-rose-800 break-words">{r.message}</div><div className="text-slate-400 mt-0.5">{r.url}{r.ua ? " · " + (["Android", "iPhone", "iPad", "Windows", "Mac OS X", "Linux"].find((x) => r.ua.includes(x)) || "autre appareil") : ""}</div></div> }]} empty="Aucune erreur enregistrée." />}
  </StkCard>;
}
function StkAdminTrash() {
  const C = React.useContext(StkCtx);
  const [d, setD] = useState(null);
  const load = async () => { try { setD(await stkCall("trash")); } catch (e) { alert(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  const act = async (a, p, conf) => { if (conf && !window.confirm(conf)) return; try { await stkCall(a, p); load(); C.reloadDash(); } catch (e) { alert(stkErrText(e)); } };
  if (!d) return <StkLoading />;
  const Row = ({ label, sub, onRestore, onPurge }) => <div className="flex flex-wrap items-center gap-2 py-2 border-b border-slate-100"><div className="flex-1 min-w-[200px]"><b>{label}</b><div className="text-xs text-slate-500">{sub}</div></div><StkBtn small onClick={onRestore}><RotateCcw size={14} /> Restaurer</StkBtn><StkBtn small kind="danger" onClick={onPurge}>Supprimer définitivement</StkBtn></div>;
  return <StkCard className="p-4 md:p-5 space-y-4">
    <div><div className="font-bold text-[#0B1F38] mb-1">Véhicules ({d.vehicles.length})</div>{d.vehicles.map((v) => <Row key={v.id} label={v.chassis} sub={`${stkVeh(v)} · supprimé le ${stkFmtTs(v.deleted_at)}`} onRestore={() => act("vehicle_restore", { id: v.id })} onPurge={() => act("purge", { entity: "vehicle", id: v.id }, "Suppression définitive du véhicule et de tout son historique ?")} />)}</div>
    <div><div className="font-bold text-[#0B1F38] mb-1">Mouvements ({d.stays.length})</div>{d.stays.map((s) => <Row key={s.id} label={`${s.vehicles && s.vehicles.chassis} — ${s.parcs && s.parcs.name}`} sub={`Entrée ${stkFmt(s.entry_date)}${s.exit_date ? " · sortie " + stkFmt(s.exit_date) : ""} · supprimé le ${stkFmtTs(s.deleted_at)}`} onRestore={() => act("stay_restore", { id: s.id })} onPurge={() => act("purge", { entity: "stay", id: s.id }, "Suppression définitive de ce mouvement ?")} />)}</div>
    <div><div className="font-bold text-[#0B1F38] mb-1">Parcs ({d.parcs.length})</div>{d.parcs.map((p) => <Row key={p.id} label={p.name} sub={`Supprimé le ${stkFmtTs(p.deleted_at)}`} onRestore={() => act("parc_restore", { id: p.id })} onPurge={() => act("purge", { entity: "parc", id: p.id }, "Suppression définitive du parc ? (impossible s'il a un historique)")} />)}</div>
  </StkCard>;
}

