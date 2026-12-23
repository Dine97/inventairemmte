// STOCK MMTE — API sécurisée (Supabase Edge Function)
// Identité : jeton Firebase de l'application INVENTAIRE MMTE (projet benin-control-mmte).
// Droits : agent approuvé dans Firestore (users/{uid}.status == 'approved') ou administrateur.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const FIREBASE_PROJECT = "benin-control-mmte";
// Administrateurs de secours : plus écrits dans le code (6.17). Liste d'e-mails séparés par des virgules,
// dans le secret ADMINS_SECOURS de la fonction, ou à défaut dans la table privée stock_secrets (clé « admins_secours »).
const ENV_ADMINS = String(Deno.env.get("ADMINS_SECOURS") || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
let fallbackCache: { at: number; list: string[] } | null = null;
async function fallbackAdmins(): Promise<string[]> {
  if (ENV_ADMINS.length) return ENV_ADMINS;
  if (fallbackCache && Date.now() - fallbackCache.at < 300e3) return fallbackCache.list;
  const r = await sb.from("stock_secrets").select("value").eq("key", "admins_secours").maybeSingle();
  const list = String((r.data as any)?.value || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  fallbackCache = { at: Date.now(), list };
  return list;
}
const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const FS = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class ApiError extends Error { constructor(public code: string, public status = 400) { super(code); } }

const roleCache = new Map<string, { at: number; role: Who }>();
type Who = { uid: string; email: string; name: string; isAdmin: boolean; access: string };

function fsVal(v: any): any {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsVal);
  return null;
}
async function fsGet(path: string, token: string) {
  let r: Response;
  try { r = await fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000) }); }
  catch (_e) { return null; }
  if (!r.ok) return null;
  const d = await r.json();
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(d.fields || {})) out[k] = fsVal(v);
  return out;
}
async function identify(req: Request, bodyToken?: string): Promise<Who> {
  // Jeton dans le corps (requête « simple », sans pré-vérification CORS) ou, à défaut, dans l'en-tête
  const h = req.headers.get("authorization") || "";
  const token = String(bodyToken || h.replace(/^Bearer\s+/i, ""));
  if (!token) throw new ApiError("NON_CONNECTE", 401);
  let payload: any;
  try {
    ({ payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${FIREBASE_PROJECT}`, audience: FIREBASE_PROJECT }));
  } catch (_e) { throw new ApiError("SESSION_EXPIREE", 401); }
  if (payload.firebase?.sign_in_provider === "anonymous") throw new ApiError("INVITE_NON_AUTORISE", 403);
  const uid = String(payload.sub);
  const email = String(payload.email || "").toLowerCase();
  const c = roleCache.get(uid);
  if (c && Date.now() - c.at < 30e3) return c.role;
  // 6.17 : un administrateur n'est reconnu à son e-mail que si cet e-mail est vérifié (sinon n'importe qui pourrait créer le compte)
  const verified = payload.email_verified === true;
  const fallback = verified && (await fallbackAdmins()).includes(email);
  const [adm, app, user, suRes] = await Promise.all([
    fallback || !verified ? null : fsGet("config/admins", token),
    fallback || !verified ? null : fsGet("config/app", token),
    fsGet(`users/${uid}`, token),
    sb.from("stock_users").select("access").eq("uid", uid).maybeSingle(),
  ]);
  const inList = (x: any) => Array.isArray(x) && x.map((y: string) => String(y).toLowerCase()).includes(email);
  const isAdmin = fallback || inList(adm && adm.emails) || inList(app && app.adminEmails);
  if (!isAdmin && (!user || user.status !== "approved")) throw new ApiError("COMPTE_NON_APPROUVE", 403);
  const name = String((user && (user.displayName || user.name || user.fullName)) || payload.name || email);
  // Accès au suivi des stocks (réglable par utilisateur dans l'administration)
  let access = "agent";
  const su = suRes.data as any;
  if (su) access = su.access;
  else {
    const def = (await sb.from("settings").select("value").eq("key", "acces_par_defaut").maybeSingle()).data as any;
    access = def && ["aucun", "consultation", "agent"].includes(def.value) ? def.value : "agent";
    await sb.from("stock_users").insert({ uid, email, name, access });
  }
  sb.from("stock_users").update({ last_seen: new Date().toISOString(), email, name }).eq("uid", uid).then(() => {}, () => {});
  if (isAdmin) access = "agent";
  if (access === "aucun") throw new ApiError("ACCES_STOCK_REFUSE", 403);
  const role = { uid, email, name, isAdmin, access };
  roleCache.set(uid, { at: Date.now(), role });
  return role;
}

const must = <T>(r: { data: T; error: any }) => { if (r.error) throw new ApiError(r.error.message || "ERREUR_BASE", 500); return r.data; };
async function fetchAll(make: () => any, max = 50000) {
  const out: any[] = [];
  for (let from = 0; from < max; from += 1000) {
    const page = must(await make().range(from, from + 999)) as any[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}
async function audit(who: Who, action: string, entity: string, entity_id: unknown, detail = "", before: unknown = null, after: unknown = null) {
  await sb.from("audit_log").insert({ by_uid: who.uid, by_name: who.name, action, entity, entity_id: entity_id == null ? null : String(entity_id), detail, before, after });
}
async function auditMany(who: Who, rows: { action: string; entity: string; entity_id: unknown; detail: string; after?: unknown }[]) {
  if (!rows.length) return;
  await sb.from("audit_log").insert(rows.map((r) => ({ by_uid: who.uid, by_name: who.name, action: r.action, entity: r.entity, entity_id: r.entity_id == null ? null : String(r.entity_id), detail: r.detail, after: r.after ?? null })));
}
function adminOnly(who: Who) { if (!who.isAdmin) throw new ApiError("RESERVE_ADMIN", 403); }
function agentOnly(who: Who) { if (!who.isAdmin && who.access !== "agent") throw new ApiError("LECTURE_SEULE", 403); }
// Droits réglables par l'administrateur (Paramètres → Droits) : « agent » = agents et administrateurs, « admin » = administrateurs seulement
const DROITS_DEF: Record<string, string> = { importer: "agent", saisir: "agent", justifier: "agent", transferts: "agent", relancer: "agent", contacts: "agent", manifestes: "agent", enlevement: "agent" };
let settingsCache: { at: number; m: Record<string, any> } | null = null;
async function settingsCached() {
  if (settingsCache && Date.now() - settingsCache.at < 30e3) return settingsCache.m;
  const m = await settingsMap();
  settingsCache = { at: Date.now(), m };
  return m;
}
async function can(who: Who, key: string) {
  agentOnly(who);
  if (who.isAdmin) return;
  const d = (await settingsCached()).droits || {};
  if ((d[key] || DROITS_DEF[key] || "agent") === "admin") throw new ApiError("RESERVE_ADMIN", 403);
}
const isoDate = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(x || ""));
// Types de fichiers acceptés (pièces justificatives, actes de caution, rapports, photos) : déduits de l'extension, jamais du navigateur
const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
function fileType(name: unknown) {
  const ext = String(name || "").toLowerCase().split(".").pop() || "";
  const t = FILE_TYPES[ext];
  if (!t) throw new ApiError("FORMAT_REFUSE");
  return t;
}
function pick(o: any, keys: string[]) { const r: any = {}; for (const k of keys) if (o && k in o) r[k] = o[k] === "" ? null : o[k]; return r; }
const today = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // heure du Bénin

const LIST_COLS = "stay_id,vehicle_id,parc_id,parc,entry_import_id,entry_date,entry_kind,from_parc,exit_import_id,exit_date,exit_kind,to_parc,justif_type,justif_numero,justif_date,justif_bureau,justif_status,justif_files,justif_by,valide_by,entry_from_file,chassis,chassis_raw,marque,modele,annee,navire,manifeste,bl,date_arrivee,date_transfert,importateur,mmte_depot_date,entry_move_id,exit_move_id,date_arrivee_src,date_arrivee_parc,reception_attendue_depuis,absent_fichier_du,absent_fichier_n";
const VEH_FIELDS = ["locked_fields", "chassis_raw", "marque", "modele", "annee", "navire", "manifeste", "bl", "date_arrivee", "date_transfert", "importateur", "notes", "data"];
const STAY_FIELDS = ["parc_id", "entry_date", "entry_kind", "from_parc_id", "exit_date", "exit_kind", "to_parc_id", "justif_type", "justif_numero", "justif_date", "justif_bureau", "justif_note", "justif_status"];
const JUSTIF_FIELDS = ["justif_type", "justif_numero", "justif_date", "justif_bureau", "justif_note"];

async function settingsMap() {
  const rows = must(await sb.from("settings").select("key,value")) as any[];
  const m: Record<string, any> = {};
  rows.forEach((r) => (m[r.key] = r.value));
  return m;
}
// 6.44.2 : résultats lourds gardés quelques dizaines de secondes (moins de charge sur la base)
async function cached(key: string, ttl: number, fn: () => Promise<any>) {
  try { const r = await sb.from("stock_cache").select("val,at").eq("key", key).maybeSingle(); if (r.data && Date.now() - Date.parse(r.data.at) < ttl * 1000) return r.data.val; } catch (_e) { /* cache indisponible */ }
  const v = await fn();
  try { await sb.from("stock_cache").upsert({ key, val: v, at: new Date().toISOString() }); } catch (_e) { /* idem */ }
  return v;
}
async function cacheVider(prefix: string) { try { await sb.from("stock_cache").delete().like("key", prefix + "%"); } catch (_e) { /* idem */ } }
async function dashboard(ref?: string) {
  return await cached("dash:" + (ref || today()), 60, () => dashboardCalc(ref));
}
async function dashboardCalc(ref?: string) {
  const s = await settingsMap();
  const [rows, fl] = await Promise.all([
    sb.rpc("stock_dashboard", { p_ref: ref || today(), p_duree: Number(s.duree_sejour) || 365, p_seuil: Number(s.seuil_alerte) || 30, p_mmte: s.source_depot === "mmte" }),
    sb.rpc("stock_dash_flags"),
  ]);
  // 6.54 : dont réception non faite (placés d'après MMTE) et grisés (absents du fichier du parc, toujours présents d'après MMTE)
  const f: Record<string, any> = {}; for (const x of ((fl as any).data || [])) f[x.parc_id] = x;
  return (must(rows) as any[]).map((r: any) => ({ ...r, reception_non_faite: Number((f[r.parc_id] || {}).reception_non_faite || 0), grises: Number((f[r.parc_id] || {}).grises || 0), grises_2: Number((f[r.parc_id] || {}).grises_2 || 0) }));
}


async function parcsMeta() {
  const [parcs, agr] = await Promise.all([
    sb.from("parcs").select("id,name,type,zone,photo_path,gps_lat,gps_lng,suivi_hebdo").is("deleted_at", null),
    sb.from("parc_agrements").select("parc_id,date_echeance").is("deleted_at", null),
  ]);
  const last: Record<string, string> = {};
  for (const a of must(agr) as any[]) if (!last[a.parc_id] || a.date_echeance > last[a.parc_id]) last[a.parc_id] = a.date_echeance;
  return (must(parcs) as any[]).map((x) => ({ id: x.id, name: x.name, type: x.type, zone: x.zone, photo: !!x.photo_path, agrement: last[x.id] || null, lat: x.gps_lat, lng: x.gps_lng, hebdo: x.suivi_hebdo !== false }));
}
async function parcsUpload(parcId: number, kind: string, b64: string, name: string, type: string) {
  if (!b64) throw new ApiError("FICHIER_MANQUANT");
  const ctype = fileType(name || (type === "image/jpeg" ? "photo.jpg" : ""));
  if (String(b64).length > 17 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
  const bin = Uint8Array.from(atob(String(b64)), (c) => c.charCodeAt(0));
  if (bin.length > 12 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
  const safe = String(name || kind).normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80);
  const path = `${parcId}/${kind}_${Date.now()}_${safe}`;
  const up = await sb.storage.from("parcs").upload(path, bin, { contentType: ctype, upsert: false });
  if (up.error) throw new ApiError("ENVOI_FICHIER_IMPOSSIBLE", 500);
  return { path, name: name || safe, type: ctype, size: bin.length };
}


// ---- Recherche technique : décodage des châssis par la base NHTSA (lots de 50), à part du stock ----
function specsEnergie(d: Record<string, string>) {
  const e = String(d.ElectrificationLevel || ""), f = String(d.FuelTypePrimary || "");
  if (/BEV|Battery Electric/i.test(e) || (/^Electric/i.test(f) && !d.FuelTypeSecondary)) return "electrique";
  if (/HEV|Hybrid/i.test(e)) return "hybride";
  if (/Diesel/i.test(f)) return "diesel";
  if (/Gasoline|Petrol|Flexible/i.test(f)) return "essence";
  if (/CNG|LPG|Natural Gas|Propane/i.test(f)) return "gaz";
  return f ? "autre" : null;
}
async function specsEnrich(maxVins: number) {
  const pend = must(await sb.rpc("stock_specs_pending", { p_limit: maxVins })) as { vehicle_id: number; vin: string }[];
  let done = 0, failed = 0;
  for (let i = 0; i < pend.length; i += 50) {
    const part = pend.slice(i, i + 50);
    let results: any[] = [];
    try {
      const r = await fetch("https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVINValuesBatch/", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "format=json&data=" + encodeURIComponent(part.map((x) => x.vin).join(";")), signal: AbortSignal.timeout(45000),
      });
      // 6.17 : une réponse en erreur (panne, surcharge) ou vide est un échec à réessayer, jamais un « inconnu » définitif
      if (!r.ok) throw new Error("NHTSA_" + r.status);
      results = ((await r.json()).Results || []) as any[];
      if (!results.length) throw new Error("NHTSA_VIDE");
    } catch (_e) {
      const ids = part.map((x) => x.vehicle_id);
      const cur = must(await sb.from("vehicle_specs").select("vehicle_id,attempts").in("vehicle_id", ids)) as any[];
      const att: Record<number, number> = {}; cur.forEach((c) => (att[c.vehicle_id] = c.attempts));
      await sb.from("vehicle_specs").upsert(part.map((x) => ({ vehicle_id: x.vehicle_id, vin: x.vin, status: "erreur", attempts: (att[x.vehicle_id] || 0) + 1, decoded_at: new Date().toISOString() })), { onConflict: "vehicle_id" });
      failed += part.length;
      continue;
    }
    const byVin: Record<string, any> = {};
    results.forEach((x) => { if (x && x.VIN) byVin[String(x.VIN).toUpperCase()] = x; });
    const rows = part.map((x) => {
      const raw = byVin[x.vin] || {};
      const d: Record<string, string> = {};
      Object.entries(raw).forEach(([k, v]) => { if (v != null && String(v).trim() !== "" && String(v) !== "Not Applicable") d[k] = String(v).trim(); });
      const num = (v?: string) => (v && isFinite(Number(v)) ? Number(v) : null);
      const ok = !!(d.Make || d.Model);
      return {
        vehicle_id: x.vehicle_id, vin: x.vin, status: ok ? "ok" : "inconnu",
        make: d.Make || null, model: d.Model || null, model_year: num(d.ModelYear), series: [d.Series, d.Trim].filter(Boolean).join(" · ") || null,
        vehicle_type: d.VehicleType || null, body_class: d.BodyClass || null, doors: num(d.Doors),
        fuel: d.FuelTypePrimary || null, fuel2: d.FuelTypeSecondary || null, electrification: d.ElectrificationLevel || null, energie: ok ? specsEnergie(d) : null,
        displacement_l: num(d.DisplacementL) != null ? Math.round(Number(d.DisplacementL) * 10) / 10 : null, cylinders: num(d.EngineCylinders), hp: num(d.EngineHP),
        drive: d.DriveType || null, transmission: d.TransmissionStyle || null,
        plant_country: d.PlantCountry || null, plant_city: d.PlantCity || null, plant_company: d.PlantCompanyName || null, manufacturer: d.Manufacturer || null, gvwr: d.GVWR || null,
        error_code: d.ErrorCode || null, raw: d, attempts: 0, decoded_at: new Date().toISOString(),
      };
    });
    must(await sb.from("vehicle_specs").upsert(rows, { onConflict: "vehicle_id" }));
    done += rows.length;
  }
  const remaining = (must(await sb.rpc("stock_specs_pending", { p_limit: 1000 })) as any[]).length;
  return { done, failed, remaining };
}

// ---- 6.26 : synchronisation MMTE / GUCE ----
// 6.36 : date de référence = enregistrement du manifeste MMTE (recalée après chaque lecture MMTE, CVQ, import, liste des manifestes)
async function recaleDates(chassis?: string[] | null) {
  try { await sb.rpc("stock_mmte_dates_chassis", { p_chassis: chassis && chassis.length ? chassis.slice(0, 8000) : null }); } catch (_e) { /* jamais bloquant */ }
}
const SYNC_ACTIONS = new Set(["sync_run_progress", "mmte_chassis_save", "mmte_registre_copie_save", "mmte_registre_copie", "sync_progress_get", "sync_progress_set", "mmte_kpis_save", "mmte_manifestes_save", "sync_run_start", "sync_run_end", "sync_next", "sync_report", "ptu_cvq_save", "ptu_cvq_state", "mmte_registres", "mmte_registres_save", "mmte_totaux_save", "mmte_sync"]);
async function sha256hex(t: string) { const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function identifySync(key: string): Promise<Who & { syncId: number }> {
  if (key.length < 40) throw new ApiError("CLE_POSTE_INVALIDE", 401);
  const k = must(await sb.from("sync_keys").select("id,poste,revoked_at").eq("key_hash", await sha256hex(key)).maybeSingle()) as any;
  if (!k || k.revoked_at) throw new ApiError("CLE_POSTE_INVALIDE", 401);
  await sb.from("sync_keys").update({ last_seen: new Date().toISOString() }).eq("id", k.id);
  return { uid: "sync:" + k.id, email: "", name: "Synchronisation · " + k.poste, isAdmin: false, access: "agent", syncId: k.id };
}
const FR_MOIS: Record<string, number> = { janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12 };
function frDate(x: unknown) {
  const t = String(x || "").trim().toLowerCase();
  let m = t.match(/^(\d{1,2})\s+([a-zéû]+)\s+(\d{4})/); if (m && FR_MOIS[m[2]]) return `${m[3]}-${String(FR_MOIS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isoDate(t) ? t : "";
}
const cutS = (x: unknown, n: number) => (x == null ? "" : String(x).trim().slice(0, n));
// valeurs utiles d'une fiche MMTE (+ navire du GUCE), comme dans l'application
function mmteVals(m: any, g: any) {
  if (!m || m.etat !== "trouve") return null;
  const L = m.liste || {}, I = m.info || {}, H = Array.isArray(m.historique) ? m.historique : [];
  const rec = H.find((h: any) => /RECEPTION/i.test(h && h.etape || ""));
  const recTxt = rec && rec.existe ? (rec.details || []).join(" ") : "";
  const recM = recTxt.match(/le (\d{1,2} [a-zéû]+ \d{4}).*?par (.+)$/i);
  const last = [...H].reverse().find((h: any) => h && h.existe);
  const u = g && g.etat === "trouve" && (g.unites || [])[0];
  const all = u ? { ...(u.liste || {}), ...(u.entete || {}), ...(u.unite || {}) } : {};
  const nk = Object.keys(all).find((x) => /navire|moyen de transport|vessel|nom du mo/i.test(x));
  return {
    manifeste: cutS(L["MANIFESTE"], 40), bl: cutS(L["N° NUMÉRO BL"], 40), navire: nk ? cutS(all[nk], 80) : "",
    date_arrivee: frDate(L["DATE D'ENREGISTREMENT"]), depot: frDate(L["DATE DÉPÔT"] || I["DÉPÔT"]),
    vehicule: cutS(String(I["MODELE/MARQUE"] || "").replace(/\s+(IN TRANSIT|TRANSIT\s+\S+|COTONOU BENIN)\s*$/i, ""), 120), annee: cutS(I["ANNEE"], 10), poids: cutS(I["POIDS"], 12),
    besc: cutS(L["BESC"] || I["BESC"], 30), cvq: cutS(L["CVQ"], 10),
    reception: recM ? `${recM[2].trim()}, constat du ${frDate(recM[1]).split("-").reverse().join("/")}`.slice(0, 160) : "", reception_parc: recM ? cutS(recM[2], 120) : "",
    statut: last ? cutS(last.etape, 60) : "",
    historique: H.slice(0, 20).map((h: any) => ({ etape: cutS(h && h.etape, 60), existe: !!(h && h.existe), details: (Array.isArray(h && h.details) ? h.details : []).slice(0, 8).map((t: unknown) => cutS(t, 400)) })),
  };
}
// Fiche MMTE gardée sur le véhicule (data.mmte) ; champs vides complétés et marqués « MMTE » (data.mmte_signe)
async function vehicleMmteApply(v: any, vals: Record<string, any>, who: Who) {
  const locked = new Set(v.locked_fields || []);
  const upd: Record<string, unknown> = {};
  const completes: string[] = [];
  for (const k of ["manifeste", "bl", "navire", "date_arrivee"]) if (vals[k] && !v[k] && !locked.has(k) && (k !== "date_arrivee" || isoDate(vals[k]))) { upd[k] = vals[k]; completes.push(k); }
  if (isoDate(vals.depot) && !v.mmte_depot_date) upd.mmte_depot_date = vals.depot;
  const data = { ...(v.data || {}) };
  data.mmte = { ...vals, at: new Date().toISOString(), by: who.name };
  data.mmte_signe = [...new Set([...(Array.isArray(data.mmte_signe) ? data.mmte_signe : []), ...completes])];
  must(await sb.from("vehicles").update({ ...upd, data, updated_at: new Date().toISOString() }).eq("id", v.id));
  if (completes.length) await audit(who, "complement_mmte", "vehicle", v.id, `Complété avec MMTE : ${completes.join(", ")}`, null, upd);
  return completes;
}
// fiche lue par l'extension, réduite à ce qui sert (taille bornée)
const slimFiche = (r: any) => {
  if (!r || typeof r !== "object") return null;
  const obj = (o: any, n: number) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).slice(0, 60).map(([k, v]) => [cutS(k, 80), cutS(v, n)]));
  const hist = (h: any) => (Array.isArray(h) ? h : []).slice(0, 25).map((x: any) => (x && typeof x === "object" ? Object.fromEntries(Object.entries(x).slice(0, 10).map(([k, v]) => [cutS(k, 40), Array.isArray(v) ? v.slice(0, 10).map((t) => cutS(t, 400)) : typeof v === "boolean" ? v : cutS(v, 400)])) : cutS(x, 400)));
  return { etat: cutS(r.etat, 20), liste: obj(r.liste, 200), info: obj(r.info, 200), historique: hist(r.historique),
    unites: (Array.isArray(r.unites) ? r.unites : []).slice(0, 3).map((u: any) => ({ liste: obj(u && u.liste, 200), entete: obj(u && u.entete, 200), unite: obj(u && u.unite, 200), historique: hist(u && u.historique), lien: cutS(u && u.lien, 300) })) };
};

// 6.25 : un ou plusieurs manifestes du CVQ (lus dans MMTE par l'extension) passés à stock_ptu_cvq, l'un après l'autre
async function ptuCvqRun(items: any[], by: { uid: string; name: string }, initial: boolean) {
  const cut = (x: unknown, n: number) => (x == null ? "" : String(x).trim().slice(0, n));
  const out: any[] = [];
  for (const m of items.slice(0, 40)) {
    if (!m || !m.ptu_id || !m.numero) continue;
    const payload = {
      ptu_id: Number(m.ptu_id), numero: cut(m.numero, 40), navire: cut(m.navire, 80), date: isoDate(m.date) ? m.date : null, mmte_id: Number(m.mmte_id) || null,
      ...(m.totaux && typeof m.totaux === "object" ? { totaux: m.totaux } : {}), initial: initial || m.initial === true,
      cvq: (Array.isArray(m.cvq) ? m.cvq : []).slice(0, 6000).map((r: any) => ({ chassis: cut(r.chassis, 40), besc: cut(r.besc, 30), description: cut(r.description, 160), poids: cut(r.poids, 12), date: isoDate(r.date) ? r.date : null })),
      demandes: (Array.isArray(m.demandes) ? m.demandes : []).slice(0, 8000).map((c: unknown) => cut(c, 60)),
      enleves: (Array.isArray(m.enleves) ? m.enleves : []).slice(0, 6000).map((c: unknown) => cut(c, 60)),
      by_uid: by.uid, by_name: by.name,
    };
    try {
      const res = must(await sb.rpc("stock_ptu_cvq", { p: payload })) as any;
      // 6.29 : écart = véhicules manifestés sans coche CVQ (lus dans la page Châssis de MMTE)
      if (Array.isArray(m.ecarts) && res && res.manifeste_id) await sb.rpc("stock_ptu_ecarts_save", { p_manifeste: res.manifeste_id, p_ecarts: m.ecarts.slice(0, 3000).map((e: any) => ({ chassis: cutS(e && e.chassis, 40), bl: cutS(e && e.bl, 40), besc: cutS(e && e.besc, 30), enreg: cutS(e && e.enreg, 40), depot: cutS(e && e.depot, 40) })) });
      out.push({ numero: payload.numero, ...res });
    }
    catch (e) { out.push({ numero: payload.numero, erreur: String((e as any)?.message || e).slice(0, 120) }); }
  }
  return out;
}
const actions: Record<string, (p: any, who: Who) => Promise<unknown>> = {
  // ---- 6.26 : synchronisation MMTE / GUCE ----
  async sync_key_create(p, who) {
    adminOnly(who);
    const raw = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const poste = cutS(p.poste, 80) || who.name;
    must(await sb.from("sync_keys").update({ revoked_at: new Date().toISOString() }).is("revoked_at", null));
    must(await sb.from("sync_keys").insert({ key_hash: await sha256hex(raw), poste, created_by: who.name }));
    await audit(who, "poste_synchro", "parametre", null, `Poste synchroniseur : ${poste}`);
    return { key: raw, poste };
  },
  async sync_run_start(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const r = must(await sb.from("sync_runs").insert({ key_id: who.syncId, poste: who.name.replace(/^Synchronisation · /, ""), kind: cutS(p.kind, 20) || "manuel", version: cutS(p.version, 20) }).select("id").single()) as any;
    // 6.33 : un poste ne fait qu'une synchronisation à la fois : les siennes restées « en cours » sont closes (coupées) ;
    // celles d'un autre poste le sont après 48 h (les lectures longues peuvent durer des heures)
    await sb.from("sync_runs").update({ status: "interrompue", ended_at: new Date().toISOString() }).eq("status", "en_cours").eq("key_id", who.syncId).neq("id", r.id);
    await sb.from("sync_runs").update({ status: "interrompue", ended_at: new Date().toISOString() }).eq("status", "en_cours").lt("started_at", new Date(Date.now() - 48 * 3600e3).toISOString());
    const ptus = must(await sb.from("parcs").select("id,name").eq("type", "ptu").is("deleted_at", null).order("name"));
    const registres = must(await sb.from("mmte_registres").select("*").not("parc_id", "is", null).order("company_name"));
    const parcs = must(await sb.from("parcs").select("id,name").is("deleted_at", null)) as any[];
    return { run_id: r.id, ptus, registres, parcs };
  },
  async sync_run_end(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const log = (Array.isArray(p.log) ? p.log : []).slice(-300).map((l: unknown) => cutS(l, 300));
    must(await sb.from("sync_runs").update({ ended_at: new Date().toISOString(), status: ["ok", "erreur", "partielle", "interrompue"].includes(p.status) ? p.status : "ok", summary: p.summary && typeof p.summary === "object" ? p.summary : null, log }).eq("id", Number(p.run_id)).eq("key_id", who.syncId));
    return { ok: true };
  },
  // 6.37 : avancement d'une synchronisation en cours (journal et résumé visibles pendant qu'elle tourne)
  async sync_run_progress(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const log = (Array.isArray(p.log) ? p.log : []).slice(-300).map((l: unknown) => cutS(l, 300));
    must(await sb.from("sync_runs").update({ summary: p.summary && typeof p.summary === "object" ? p.summary : null, log }).eq("id", Number(p.run_id)).eq("key_id", who.syncId).eq("status", "en_cours"));
    return { ok: true };
  },
  async sync_next(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    return must(await sb.rpc("sync_next", { p_limit: Math.min(100, Math.max(1, Number(p.limit) || 25)), p_backfill: !!p.backfill, p_mmte: p.mmte !== false, p_guce: p.guce !== false }));
  },
  async sync_report(p, who: any) {
    agentOnly(who); // poste synchroniseur, ou agent qui vient de lire un châssis en direct avec l'extension
    const res = (Array.isArray(p.results) ? p.results : []).slice(0, 100);
    const now = new Date().toISOString();
    let completes = 0, mmte = 0, guce = 0;
    for (const r of res) {
      const ch = String(r.chassis || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "");
      if (ch.length < 6) continue;
      const row: Record<string, unknown> = { chassis: ch };
      const okEtat = (e: unknown) => ["trouve", "non_trouve"].includes(String(e));
      if (r.mmte && okEtat(r.mmte.etat)) { row.mmte = slimFiche(r.mmte); row.mmte_etat = r.mmte.etat; row.mmte_at = now; mmte++; }
      if (r.guce && okEtat(r.guce.etat)) { row.guce = slimFiche(r.guce); row.guce_etat = r.guce.etat; row.guce_at = now; guce++; }
      if (Object.keys(row).length > 1) must(await sb.from("sync_chassis").upsert(row, { onConflict: "chassis" }));
      // fini pour ce châssis si ce qui était demandé a été lu (ou si la lecture n'était pas possible : erreur → reste en file)
      const doneM = !r.want_mmte || row.mmte_at, doneG = !r.want_guce || row.guce_at;
      if (doneM && doneG) await sb.from("sync_queue").update({ done_at: now }).eq("chassis", ch).is("done_at", null);
      else await sb.from("sync_queue").update({ taken_at: null }).eq("chassis", ch).is("done_at", null);
      const vals = mmteVals(r.mmte, r.guce);
      if (vals || (r.guce && r.guce.etat === "trouve")) {
        const v = must(await sb.from("vehicles").select("id,chassis,manifeste,bl,navire,date_arrivee,mmte_depot_date,locked_fields,data").eq("chassis", ch).is("deleted_at", null).maybeSingle()) as any;
        if (v) {
          if (vals) completes += (await vehicleMmteApply(v, vals, who)).length;
          else if (r.guce && r.guce.etat === "trouve") {
            const u = (r.guce.unites || [])[0] || {};
            must(await sb.from("vehicles").update({ data: { ...(v.data || {}), guce: { liste: u.liste || {}, at: now } }, updated_at: now }).eq("id", v.id));
          }
          if (vals && r.guce && r.guce.etat === "trouve") {
            const v2 = must(await sb.from("vehicles").select("data").eq("id", v.id).single()) as any;
            const u = (r.guce.unites || [])[0] || {};
            must(await sb.from("vehicles").update({ data: { ...(v2.data || {}), guce: { liste: u.liste || {}, at: now } } }).eq("id", v.id));
          }
        }
      }
    }
    await recaleDates(res.map((r: any) => String(r.chassis || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 6));
    // 6.43 : constats d'enlèvement / de réception lus → sortie du PTU sur preuve
    try { const lus = res.filter((r: any) => r.mmte && r.mmte.etat === "trouve").map((r: any) => String(r.chassis || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "")); if (lus.length) await sb.rpc("stock_ptu_resoudre", { p_chassis: lus }); } catch (_e) { /* sans effet sur la lecture */ }
    return { ok: true, mmte, guce, completes };
  },
  // 6.27 : chiffres du tableau de bord MMTE et liste des manifestes MMTE (poste synchroniseur)
  async mmte_kpis_save(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const now = new Date().toISOString();
    const rows = (Array.isArray(p.items) ? p.items : []).slice(0, 30).map((k: any) => ({ key: cutS(k.label, 80).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), label: cutS(k.label, 80), valeur: Number(k.valeur) || 0, at: now })).filter((k: any) => k.key);
    if (rows.length) must(await sb.from("mmte_kpis").upsert(rows, { onConflict: "key" }));
    return { ok: true, n: rows.length };
  },
  async mmte_manifestes_save(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const now = new Date().toISOString();
    const seen = new Set<string>();
    const rows = (Array.isArray(p.items) ? p.items : []).slice(0, 1000).map((m: any) => {
      const d = frDate(m.date) || (isoDate(String(m.date || "").slice(0, 10)) ? String(m.date).slice(0, 10) : null);
      return { numero: cutS(m.numero, 40).toUpperCase(), navire: cutS(m.navire, 100) || null, date_enreg: d, consignataire: cutS(m.consignataire, 120) || null, vu_at: now };
    }).filter((m: any) => /^M?\d{6,}/.test(m.numero) && !seen.has(m.numero) && seen.add(m.numero));
    if (rows.length) { must(await sb.from("mmte_manifestes").upsert(rows, { onConflict: "numero" })); await recaleDates(null); }
    return { ok: true, n: rows.length };
  },
  // 6.31 : historique des recherches (Récentes par utilisateur et par écran ; journal pour l'administrateur)
  async recherche_log(p, who: any) {
    if (who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const q = cutS(p.q, 2000); if (!q) return { ok: false };
    const ecran = cutS(p.ecran, 30);
    const payload = p.payload && typeof p.payload === "object" ? p.payload : null;
    if (payload && JSON.stringify(payload).length > 60000) throw new ApiError("TROP_GRAND");
    // même recherche relancée dans la minute : on met à jour la ligne au lieu d'en ajouter une
    const last = must(await sb.from("stock_recherches").select("id,q,at").eq("uid", who.uid).eq("ecran", ecran).order("at", { ascending: false }).limit(1).maybeSingle()) as any;
    const row = { uid: who.uid, user_name: cutS(who.name, 120), ecran, q, kind: cutS(p.kind, 20) || "texte", resume: cutS(p.resume, 300), payload, at: new Date().toISOString(), masque: false };
    if (last && last.q === q && Date.now() - Date.parse(last.at) < 60e3) must(await sb.from("stock_recherches").update(row).eq("id", last.id));
    else must(await sb.from("stock_recherches").insert(row));
    if (Math.random() < 0.02) await sb.rpc("stock_recherches_purge");
    return { ok: true };
  },
  async recherches_recentes(p, who: any) {
    if (who.syncId) throw new ApiError("NON_AUTORISE", 403);
    return must(await sb.rpc("stock_recherches_recentes", { p_uid: who.uid, p_ecran: cutS(p.ecran, 30), p_n: Math.min(50, Math.max(1, Number(p.n) || 10)) }));
  },
  async recherche_epingle(p, who: any) {
    const row = must(await sb.from("stock_recherches").select("id,uid").eq("id", Number(p.id)).maybeSingle()) as any;
    if (!row || row.uid !== who.uid) throw new ApiError("INTROUVABLE", 404);
    must(await sb.from("stock_recherches").update({ epingle: !!p.on, masque: false }).eq("id", row.id));
    return { ok: true };
  },
  // « effacer » cache la recherche dans les Récentes de l'utilisateur ; le journal de l'administrateur la garde 12 mois
  async recherche_effacer(p, who: any) {
    if (who.syncId) throw new ApiError("NON_AUTORISE", 403);
    let qy = sb.from("stock_recherches").update({ masque: true, epingle: false }).eq("uid", who.uid);
    if (p.tout) qy = qy.eq("ecran", cutS(p.ecran, 30)).eq("epingle", false);
    else { const row = must(await sb.from("stock_recherches").select("q,ecran").eq("id", Number(p.id)).eq("uid", who.uid).maybeSingle()) as any; if (!row) return { ok: true }; qy = qy.eq("ecran", row.ecran).eq("q", row.q); }
    must(await qy);
    return { ok: true };
  },
  async recherches_journal(p, who: any) {
    adminOnly(who);
    let qy = sb.from("stock_recherches").select("id,user_name,uid,ecran,q,kind,resume,at").order("at", { ascending: false }).limit(Math.min(5000, Math.max(1, Number(p.limit) || 1000)));
    if (p.q) qy = qy.ilike("q", "%" + cutS(p.q, 60).replace(/[%_,()]/g, "") + "%");
    if (p.ecran) qy = qy.eq("ecran", cutS(p.ecran, 30));
    if (p.user) qy = qy.ilike("user_name", "%" + cutS(p.user, 60).replace(/[%_,()]/g, "") + "%");
    if (p.from) qy = qy.gte("at", cutS(p.from, 10) + "T00:00:00");
    if (p.to) qy = qy.lte("at", cutS(p.to, 10) + "T23:59:59");
    return must(await qy);
  },
  // 6.30 : copie de MMTE (page Châssis, registres) par le poste synchroniseur
  async mmte_chassis_save(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const rows = (Array.isArray(p.rows) ? p.rows : []).slice(0, 2000).map((r: any) => ({ chassis: cutS(r && r.chassis, 60), manifeste: cutS(r && r.manifeste, 40), bl: cutS(r && r.bl, 40), enreg: cutS(r && r.enreg, 40), depot: cutS(r && r.depot, 40), cvq: cutS(r && r.cvq, 5), besc: cutS(r && r.besc, 30) }));
    return must(await sb.rpc("stock_mmte_chassis_upsert", { p_rows: rows }));
  },
  async mmte_registre_copie_save(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    const rows = (Array.isArray(p.rows) ? p.rows : []).slice(0, 3000).map((r: any) => ({ chassis: cutS(r && r.chassis, 60), bl: cutS(r && r.bl, 40), enreg: cutS(r && r.enreg, 40), depot: cutS(r && r.depot, 40), jours: cutS(r && r.jours, 10), prorogation: cutS(r && r.prorogation, 20), besc: cutS(r && r.besc, 30), statut: cutS(r && r.statut, 40) }));
    const out = must(await sb.rpc("stock_mmte_registre_copie", { p_company: cutS(p.company_id, 40), p_token: String(p.token), p_rows: rows, p_fin: !!p.fin }));
    await recaleDates(rows.map((r: any) => String(r.chassis || "").toUpperCase()).filter((c: string) => c.length >= 6));
    try { await sb.rpc("stock_ptu_resoudre", { p_chassis: rows.map((r: any) => String(r.chassis || "").toUpperCase().replace(/^NON-D[ÉE]BARQU[ÉE]-/, "").replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 6) }); } catch (_e) { /* sans effet */ }
    return out;
  },
  async mmte_registre_copie(p, who: any) {
    if (!who.syncId) adminOnly(who);
    const company = cutS(p.company_id, 40);
    const rows = [] as any[];
    for (let from = 0; from < 20000; from += 1000) {
      const part = must(await sb.from("mmte_registre_lignes").select("chassis,bl,enreg,depot,jours,prorogation,besc,statut,vu_at").eq("company_id", company).order("chassis").range(from, from + 999)) as any[];
      rows.push(...part); if (part.length < 1000) break;
    }
    return { rows, vu_at: rows.reduce((a: string, r: any) => (r.vu_at > a ? r.vu_at : a), "") || null };
  },
  async sync_progress_get(p, who: any) {
    agentOnly(who);
    return (must(await sb.from("sync_progress").select("value,at").eq("key", cutS(p.key, 60)).maybeSingle()) as any) || null;
  },
  async sync_progress_set(p, who: any) {
    if (!who.syncId) throw new ApiError("NON_AUTORISE", 403);
    must(await sb.from("sync_progress").upsert({ key: cutS(p.key, 60), value: p.value && typeof p.value === "object" ? p.value : {}, at: new Date().toISOString() }, { onConflict: "key" }));
    return { ok: true };
  },
  async mmte_kpis() {
    const kpis = must(await sb.from("mmte_kpis").select("key,label,valeur,at").order("label"));
    const { count } = await sb.from("mmte_manifestes").select("numero", { count: "exact", head: true });
    const last = must(await sb.from("mmte_manifestes").select("vu_at").order("vu_at", { ascending: false }).limit(1)) as any[];
    return { kpis, manifestes: count || 0, manifestes_at: last[0] ? last[0].vu_at : null };
  },
  async sync_enqueue(p, who) {
    const ch = (Array.isArray(p.chassis) ? p.chassis : [p.chassis]).slice(0, 500).map((c: unknown) => cutS(c, 40));
    const reason = ["recherche", "import", "cvq", "manuel"].includes(p.reason) ? p.reason : "recherche";
    const prio = { recherche: 1, manuel: 2, import: 5, cvq: 6 }[reason as string] as number;
    const n = must(await sb.rpc("sync_enqueue", { p_chassis: ch, p_reason: reason, p_prio: prio, p_by: who.name, p_mmte: p.mmte !== false, p_guce: p.guce !== false }));
    return { ok: true, n };
  },
  async sync_status() {
    const runs = must(await sb.from("sync_runs").select("id,poste,kind,version,started_at,ended_at,status,summary,log").order("started_at", { ascending: false }).limit(15));
    const keys = must(await sb.from("sync_keys").select("id,poste,created_by,created_at,last_seen").is("revoked_at", null));
    // 6.37 : nombres exacts (la lecture de lignes était limitée à 1 000 par le serveur)
    // 6.44.2 : un seul calcul, gardé 45 s (l'écran interroge souvent pendant une synchronisation)
    const cp = await cached("sync:compteurs", 45, async () => must(await sb.rpc("stock_sync_compteurs")));
    const qTotal = Number(cp.file && cp.file.total) || 0, par = (cp.file && cp.file.par) || {}, cov = cp.couverture || {};
    const prog = must(await sb.from("sync_progress").select("key,value,at").in("key", ["chassis"])) as any[];
    const copie = Number(cp.copie) || 0, regl = Number(cp.registres) || 0;
    return { runs, keys, file: { total: qTotal || 0, par }, couverture: cov, copie: { chassis: copie || 0, registres: regl || 0, avancement: (prog.find((x) => x.key === "chassis") || {}).value || null } };
  },
  // 6.38 : fiches MMTE / GUCE déjà lues (toutes sources) pour une liste de châssis — affichées sur tous les appareils
  async fiches_stockees(p) {
    const ch = [...new Set((Array.isArray(p.chassis) ? p.chassis : []).map((c: unknown) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((c: string) => c.length >= 5))].slice(0, 500) as string[];
    if (!ch.length) return [];
    const [fi, cp] = await Promise.all([
      sb.from("sync_chassis").select("chassis,mmte,guce,mmte_at,guce_at").in("chassis", ch).then(must),
      sb.from("mmte_chassis").select("chassis,manifeste,bl,enreg,depot,cvq,besc,vu_at").in("chassis", ch).then(must),
    ]);
    return ch.map((c) => ({ chassis: c, fiche: (fi as any[]).find((x) => x.chassis === c) || null, copie: (cp as any[]).find((x) => x.chassis === c) || null }));
  },
  async chassis_info(p, who: any) {
    const ch = String(p.chassis || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "");
    if (ch.length < 6) throw new ApiError("CHASSIS_INVALIDE");
    const row = must(await sb.from("sync_chassis").select("*").eq("chassis", ch).maybeSingle());
    const copie = must(await sb.from("mmte_chassis").select("manifeste,bl,enreg,depot,cvq,besc,vu_at").eq("chassis", ch).maybeSingle());
    const registres = who && who.isAdmin ? must(await sb.from("mmte_registre_lignes").select("company_id,bl,enreg,depot,jours,statut,vu_at").eq("chassis", ch).limit(5)) as any[] : [];
    const q = must(await sb.from("sync_queue").select("reason,requested_at,taken_at").eq("chassis", ch).is("done_at", null).maybeSingle());
    return { chassis: ch, fiche: row, file: q, copie, registres };
  },
  async ptu_cvq_save(p, who) {
    await can(who, "manifestes");
    const r = await ptuCvqRun(Array.isArray(p.items) ? p.items : [], { uid: who.uid, name: who.name + ((who as any).syncId ? "" : " (CVQ MMTE)") }, false);
    try { const ch = (Array.isArray(p.items) ? p.items : []).flatMap((m: any) => (Array.isArray(m && m.cvq) ? m.cvq : []).map((x: any) => String(x && x.chassis || ""))).filter((c: string) => c && !/^NON-D/i.test(c)); if (ch.length) await sb.rpc("sync_enqueue_new", { p_chassis: ch.slice(0, 6000), p_reason: "cvq", p_prio: 6, p_by: who.name }); } catch (_e) { /* sans effet sur le CVQ */ }
    // 6.39 : une demande ou un enlèvement au CVQ = mouvement → fiches MMTE et GUCE relues sans attendre
    try { const mv = (Array.isArray(p.items) ? p.items : []).flatMap((m: any) => [...(Array.isArray(m && m.demandes) ? m.demandes : []), ...(Array.isArray(m && m.enleves) ? m.enleves : [])]).map((c: any) => String(c || "").replace(/^NON-D[ÉE]BARQU[ÉE]-/i, "")).filter((c: string) => c.length >= 6); if (mv.length) await sb.rpc("stock_mouvements_enqueue", { p_chassis: mv.slice(0, 8000), p_by: "CVQ MMTE" }); } catch (_e) { /* sans effet sur le CVQ */ }
    await recaleDates((Array.isArray(p.items) ? p.items : []).flatMap((m: any) => (Array.isArray(m && m.cvq) ? m.cvq : []).map((x: any) => String(x && x.chassis || "").toUpperCase().replace(/^NON-D[ÉE]BARQU[ÉE]-/, "").replace(/[\s\-\.\/_*]/g, ""))).filter((c: string) => c.length >= 6));
    const n = r.reduce((a: any, x: any) => ({ e: a.e + (x.entrees || 0), d: a.d + (x.demandes || 0), s: a.s + (x.enleves || 0) }), { e: 0, d: 0, s: 0 });
    if (n.e + n.d + n.s) await audit(who, "ptu_cvq", "parc", null, `CVQ MMTE : ${r.length} manifeste(s), ${n.e} entrée(s), ${n.d} départ(s) avec demande, ${n.s} enlèvement(s) direct(s)`);
    return r;
  },
  async ptu_cvq_state() {
    return must(await sb.from("ptu_manifestes").select("id,ptu_id,numero,navire,date_arrivee,nb,source,mmte_id,mmte_totaux,cvq_at,ecarts").eq("source", "cvq").is("cancelled_at", null).order("date_arrivee", { ascending: false }).limit(2000));
  },
  async me(_p, who) { return who; },

  async bootstrap(p, who) {
    // Création des parcs connus de l'inventaire : administrateurs seulement (6.17), 300 noms de 80 caractères au plus
    const names: string[] = Array.isArray(p.names) ? p.names.slice(0, 300).map((n: string) => String(n).trim().toUpperCase().slice(0, 80)).filter(Boolean) : [];
    if (names.length && who.isAdmin) {
      const existing = new Set((must(await sb.from("parcs").select("name")) as any[]).map((r) => r.name));
      const missing = [...new Set(names)].filter((n) => !existing.has(n));
      if (missing.length) must(await sb.from("parcs").insert(missing.map((name) => ({ name }))));
    }
    const [settings, dash] = await Promise.all([settingsMap(), dashboard(p.ref)]);
    const lastImports = must(await sb.from("imports").select("id,parc_id,stock_date,file_name,nb_chassis,nb_entrees,nb_sorties,nb_transferts,status,created_by_name,created_at,parcs(name)").order("created_at", { ascending: false }).limit(8));
    return { me: who, settings, dashboard: dash, lastImports, today: today(), parcsMeta: await parcsMeta() };
  },

  async dashboard(p) { return dashboard(p.ref); },

  async parc_stock(p) {
    let pid = Number(p.parc_id);
    if (!pid && p.parc_name) {
      const key = String(p.parc_name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const all = must(await sb.from("parcs").select("id,name").is("deleted_at", null)) as any[];
      const hit = all.find((x) => String(x.name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "") === key);
      if (!hit) throw new ApiError("PARC_INCONNU", 404);
      pid = hit.id;
    }
    if (!pid) throw new ApiError("PARC_MANQUANT");
    if (p.date && !isoDate(p.date)) throw new ApiError("DATE_INVALIDE");
    const rows = await fetchAll(() => {
      let q = sb.from("v_stays").select(LIST_COLS).eq("parc_id", pid);
      if (p.date) q = q.lte("entry_date", p.date).or(`exit_date.is.null,exit_date.gt.${p.date}`);
      else q = q.is("exit_date", null);
      return q.order("chassis");
    });
    let lastImport = null;
    if (p.date) {
      lastImport = must(await sb.from("imports").select("id,stock_date,file_name").eq("parc_id", pid).eq("status", "valide").lte("stock_date", p.date).order("stock_date", { ascending: false }).limit(1))[0] || null;
    } else {
      lastImport = must(await sb.from("imports").select("id,stock_date,file_name").eq("parc_id", pid).eq("status", "valide").order("stock_date", { ascending: false }).limit(1))[0] || null;
    }
    return { rows, lastImport };
  },

  async movements(p) {
    const from = p.from || "1900-01-01", to = p.to || "2999-12-31";
    const rows = await fetchAll(() => {
      let q = sb.from("v_stays").select(LIST_COLS);
      if (p.parc_id) q = q.eq("parc_id", Number(p.parc_id));
      if (p.kind === "entrees") q = q.gte("entry_date", from).lte("entry_date", to).in("entry_kind", ["entree", "transfert", "manuel"]);
      else q = q.gte("exit_date", from).lte("exit_date", to).not("exit_kind", "is", null);
      if (p.kind === "sorties" && p.only_sorties) q = q.eq("exit_kind", "sortie");
      if (p.justif) q = q.eq("justif_status", p.justif);
      return q.order(p.kind === "entrees" ? "entry_date" : "exit_date", { ascending: false }).order("chassis");
    });
    return rows;
  },

  async search(p) {
    const q = String(p.q || "").trim().toUpperCase();
    const limit = Math.min(Number(p.limit) || 300, 2000);
    let query = sb.from("vehicles").select("id,chassis,chassis_raw,marque,modele,annee,navire,manifeste,bl,date_arrivee,date_arrivee_src,date_arrivee_parc,date_transfert,importateur,mmte_depot_date,current_parc_id,updated_at,parc:parcs!vehicles_current_parc_id_fkey(name)").is("deleted_at", null);
    if (q) {
      const esc = q.replace(/[%,()]/g, " ").trim();
      const cq = esc.replace(/[\s\-\.\/]/g, "");
      if (p.field === "chassis") query = query.ilike("chassis", `%${cq}%`);
      else query = query.or(`chassis.ilike.%${cq}%,marque.ilike.%${esc}%,modele.ilike.%${esc}%,navire.ilike.%${esc}%,manifeste.ilike.%${esc}%,bl.ilike.%${esc}%,importateur.ilike.%${esc}%`);
    }
    if (p.parc_id) query = query.eq("current_parc_id", Number(p.parc_id));
    if (p.statut === "present") query = query.not("current_parc_id", "is", null);
    if (p.statut === "sorti") query = query.is("current_parc_id", null);
    if (p.navire) query = query.ilike("navire", `%${String(p.navire).replace(/[%,()]/g, " ")}%`);
    if (p.marque) query = query.ilike("marque", `%${String(p.marque).replace(/[%,()]/g, " ")}%`);
    if (p.arr_from) query = query.gte("date_arrivee", p.arr_from);
    if (p.arr_to) query = query.lte("date_arrivee", p.arr_to);
    if (p.depot_from) query = query.gte("date_arrivee", p.depot_from);
    if (p.depot_to) query = query.lte("date_arrivee", p.depot_to);
    if (p.sans_date) query = query.is("date_arrivee", null);
    const rows = must(await query.order("chassis").limit(limit));
    return rows;
  },

  async vehicle(p) {
    let v: any;
    if (p.id) v = must(await sb.from("vehicles").select("*").eq("id", Number(p.id)).maybeSingle());
    else v = must(await sb.from("vehicles").select("*").eq("chassis", String(p.chassis || "").toUpperCase().replace(/[\s\-\.\/]/g, "")).maybeSingle());
    if (!v && p.hors_stock && !p.id) {
      // 6.42 : fin de châssis saisie (10 caractères ou plus) → le véhicule s'il est seul à finir ainsi
      const fin = String(p.chassis || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "");
      if (fin.length >= 10 && fin.length < 17) { const c = must(await sb.from("vehicles").select("*").like("chassis", "%" + fin).is("deleted_at", null).limit(2)) as any[]; if (c.length === 1) v = c[0]; }
    }
    if (!v && p.hors_stock) {
      // 6.40 : châssis d'un manifeste absent de nos stocks — fiche et parcours MMTE / GUCE quand même
      const ch = String(p.chassis || "").toUpperCase().replace(/^NON-D[ÉE]BARQU[ÉE]-/, "").replace(/[\s\-\.\/_*]/g, "");
      if (ch.length < 6) throw new ApiError("CHASSIS_INVALIDE");
      const [fiche, copie] = await Promise.all([
        sb.from("sync_chassis").select("mmte,guce,mmte_at,guce_at").eq("chassis", ch).maybeSingle().then(must),
        sb.from("mmte_chassis").select("manifeste,bl,enreg,depot,cvq,besc,vu_at").eq("chassis", ch).maybeSingle().then(must),
      ]) as any[];
      const vh = { id: null, chassis: ch, hors_stock: true, current_parc_id: null, manifeste: (copie && copie.manifeste) || null, bl: (copie && copie.bl) || null,
        date_arrivee: (copie && copie.enreg) || null, date_arrivee_src: copie && copie.enreg ? "mmte" : null, mmte_depot_date: (copie && copie.depot) || null, data: {} };
      return { vehicle: vh, parc: null, stays: [], imports: [], history: [], fiche, copie, registres: [], parcs_copies: [] };
    }
    if (!v) throw new ApiError("VEHICULE_INTROUVABLE", 404);
    const stays = must(await sb.from("v_stays").select("*").eq("vehicle_id", v.id).order("entry_date").order("stay_id"));
    const impIds = [...new Set((stays as any[]).flatMap((s) => [s.entry_import_id, s.exit_import_id]).filter(Boolean))];
    const imports = impIds.length ? must(await sb.from("imports").select("id,stock_date,file_name,created_by_name,created_at").in("id", impIds)) : [];
    const parc = v.current_parc_id ? must(await sb.from("parcs").select("id,name").eq("id", v.current_parc_id).maybeSingle()) : null;
    const hist = must(await sb.from("audit_log").select("at,by_name,action,detail").eq("entity", "vehicle").eq("entity_id", String(v.id)).order("at", { ascending: false }).limit(50));
    // 6.32 : pour la frise chronologique — fiches MMTE / GUCE lues, copie de la page Châssis, lignes des registres MMTE (avec le parc relié)
    const [fiche, copie, regl] = await Promise.all([
      sb.from("sync_chassis").select("mmte,guce,mmte_at,guce_at").eq("chassis", v.chassis).maybeSingle().then(must),
      sb.from("mmte_chassis").select("manifeste,bl,enreg,depot,cvq,besc,vu_at").eq("chassis", v.chassis).maybeSingle().then(must),
      sb.from("mmte_registre_lignes").select("company_id,bl,enreg,depot,statut,vu_at").eq("chassis", v.chassis).limit(10).then(must),
    ]);
    let registres: any[] = [];
    if ((regl as any[]).length) {
      const cos = must(await sb.from("mmte_registres").select("company_id,company_name,parc_id").in("company_id", (regl as any[]).map((r) => r.company_id))) as any[];
      registres = (regl as any[]).map((r) => { const c = cos.find((x) => x.company_id === r.company_id) || {}; return { ...r, company_name: c.company_name || "", parc_id: c.parc_id || null }; });
    }
    // parcs dont le registre MMTE est recopié en entier (pour dire « non vu dans MMTE » sans se tromper)
    const progs = must(await sb.from("sync_progress").select("key").like("key", "reg:%")) as any[];
    const copies = progs.length ? (must(await sb.from("mmte_registres").select("parc_id").in("company_id", progs.map((x) => x.key.slice(4))).not("parc_id", "is", null)) as any[]).map((x) => x.parc_id) : [];
    const ptu_etats = must(await sb.from("ptu_etats").select("ptu_id,demande_at,enleve_at,enleve_par,recu_at,recu_par").eq("vehicle_id", v.id));
    return { vehicle: v, parc, stays, imports, history: hist, fiche, copie, registres, parcs_copies: copies, ptu_etats };
  },

  async templates(p) {
    const parc = p.parc_name ? must(await sb.from("parcs").select("id").eq("name", String(p.parc_name).trim().toUpperCase()).maybeSingle()) as any : null;
    const tpl = parc ? must(await sb.from("file_templates").select("*").eq("parc_id", parc.id)) : [];
    const [synonyms, aliases] = await Promise.all([
      sb.from("column_synonyms").select("id,field,synonym").then(must),
      sb.from("chassis_aliases").select("alias,chassis").then(must),
    ]);
    return { templates: tpl, synonyms, aliases };
  },

  // Modèles de lecture de tous les parcs (reconnaissance du parc d'un fichier dans l'import groupé)
  async templates_bulk(_p, who) {
    agentOnly(who);
    const [tpl, syn, ali] = await Promise.all([
      sb.from("file_templates").select("parc_id,signature,mapping,header_row,sheet,parcs(name)"),
      sb.from("column_synonyms").select("id,field,synonym"),
      sb.from("chassis_aliases").select("alias,chassis"),
    ]);
    return { templates: must(tpl), synonyms: must(syn), aliases: must(ali) };
  },

  async preview_import(p, who) {
    agentOnly(who);
    return must(await sb.rpc("stock_preview_import", { p: { parc_name: p.parc_name, chassis: p.chassis || [] } }));
  },

  async commit_import(p, who) {
    await can(who, "importer");
    if (!p.parc_name || !p.stock_date || !Array.isArray(p.rows)) throw new ApiError("DONNEES_INCOMPLETES");
    const payload = { ...p, by_uid: who.uid, by_name: who.name };
    delete payload.template;
    delete payload.aliases;
    const res: any = must(await sb.rpc("stock_commit_import", { p: payload }));
    if (p.template && p.template.signature && p.template.mapping) {
      await sb.from("file_templates").upsert({ parc_id: res.parc_id, signature: p.template.signature, mapping: p.template.mapping, header_row: p.template.header_row, sheet: p.template.sheet, updated_at: new Date().toISOString(), updated_by: who.name }, { onConflict: "parc_id,signature" });
    }
    if (Array.isArray(p.new_synonyms)) {
      for (const s of p.new_synonyms) if (s.field && s.synonym) await sb.from("column_synonyms").upsert({ field: s.field, synonym: s.synonym, created_by: who.name }, { onConflict: "synonym" });
    }
    // Corrections de châssis décidées pendant la revue : mémorisées pour les prochains fichiers
    const norm = (c: unknown) => String(c || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "");
    const ali = (Array.isArray(p.aliases) ? p.aliases : []).map((a: any) => ({ alias: norm(a.alias), chassis: norm(a.chassis), created_by: who.name }))
      .filter((a: any) => a.alias.length >= 4 && a.chassis.length >= 4 && a.alias !== a.chassis).slice(0, 2000);
    if (ali.length) {
      await sb.from("chassis_aliases").upsert(ali, { onConflict: "alias" });
      await audit(who, "correction_chassis", "import", res.import_id, `${ali.length} correction(s) de châssis mémorisée(s) : ${ali.slice(0, 5).map((a: any) => a.alias + " → " + a.chassis).join(", ")}${ali.length > 5 ? "…" : ""}`);
    }
    await cacheVider("dash:"); await cacheVider("manif:"); await cacheVider("anomalies:");
    // 6.47 : les traitements qui suivent l'import (dates MMTE, PTU, file de lecture) passent par « import_suite », étape par étape, pour afficher la progression
    await audit(who, "import", "import", res.import_id, `${p.parc_name} — stock du ${p.stock_date} — ${p.file_name || ""} : ${res.nb_chassis} châssis, ${res.entrees} entrées, ${res.sorties} sorties, ${res.transferts} transferts`);
    return res;
  },

  // 6.50 : ce que disent MMTE et le GUCE des entrées et des absents d'un fichier (lecture seule) ; les châssis jamais lus sont mis en lecture
  async import_controle(p, who) {
    await can(who, "importer");
    const norm = (l: any) => (Array.isArray(l) ? l : []).map((c: any) => String(c || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 6).slice(0, 6000);
    const r = must(await sb.rpc("stock_import_controle", { p_parc: String(p.parc || ""), p_entrees: norm(p.entrees), p_absents: norm(p.absents) })) as any;
    const nl = [...((r.entrees && r.entrees.non_lu) || []), ...((r.absents && r.absents.non_lu) || [])];
    if (nl.length) { try { await sb.rpc("sync_enqueue", { p_chassis: nl.slice(0, 6000), p_reason: "import", p_prio: 4, p_by: "Contrôle à l'import", p_mmte: true, p_guce: false }); } catch (_e) { /* jamais bloquant */ } }
    return r;
  },
  // 6.50 : alertes (rien n'est modifié), gardées 30 min
  async alertes(p) {
    const s = await settingsMap();
    const num = (v: any, d: number) => (Number(v) > 0 ? Number(v) : d);
    const cfg = { p_seuil: num(s.seuil_alerte, 30), p_duree: num(s.duree_sejour, 365), p_ptu: num(s.delai_ptu, 15), p_transfert: num(s.alerte_transfert, 15), p_ecart: num(s.alerte_ecart_dates, 7) };
    if (p && p.frais) await cacheVider("alertes:");
    const r0 = await cached("alertes:" + JSON.stringify(cfg), 1800, async () => ({ ...(must(await sb.rpc("stock_alertes", cfg)) as any), calcule_le: new Date().toISOString(), regles: cfg }));
    // 6.53 : réceptions attendues — alerte au-delà du délai réglé (2 j par défaut)
    const dRec = num(s.alerte_reception, 2);
    const r = { ...r0, regles: { ...r0.regles, p_reception: dRec }, reception_attendue: (r0.reception_attendue || []).map((x: any) => ({ ...x, alerte: Number(x.jours) >= dRec })) };
    if (p && p.resume) { const o: Record<string, number> = {}; for (const k of ["depot", "ptu_attente", "sortis_parc", "reception_attendue", "absents_fichier", "sans_ptu", "ecart_dates"]) o[k] = (r[k] || []).filter((x: any) => (k !== "sortis_parc" && k !== "reception_attendue") || x.alerte).length; return { ...o, calcule_le: r.calcule_le, regles: r.regles }; }
    return r;
  },
  // 6.47 : suite d'un import, une étape à la fois (la page affiche l'avancement)
  async import_suite(p, who) {
    await can(who, "importer");
    const id = Number(p.import_id); if (!id) throw new ApiError("DONNEES_INCOMPLETES");
    const ch = (Array.isArray(p.chassis) ? p.chassis : []).map((c: any) => String(c || "").toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 6).slice(0, 8000);
    const etape = String(p.etape || "");
    if (etape === "dates") { await recaleDates(ch); return { ok: true }; }
    if (etape === "ptu") { try { await sb.rpc("stock_ptu_resoudre", { p_chassis: ch }); } catch (_e) { /* jamais bloquant */ } return { ok: true }; }
    if (etape === "lecture") {
      try { await sb.rpc("sync_enqueue_new", { p_chassis: ch.slice(0, 6000), p_reason: "import", p_prio: 5, p_by: who.name }); } catch (_e) { /* idem */ }
      try { await sb.rpc("stock_mouvements_import", { p_import: id }); } catch (_e) { /* idem */ }
      await cacheVider("dash:"); await cacheVider("manif:"); await cacheVider("anomalies:");
      return { ok: true };
    }
    throw new ApiError("ETAPE_INCONNUE");
  },

  async imports(p) {
    let q = sb.from("imports").select("id,parc_id,stock_date,file_name,file_size,sheets,header_row,nb_lignes,nb_chassis,nb_entrees,nb_sorties,nb_transferts,is_initial,anomalies,declared,comment,status,cancel_reason,cancelled_at,cancelled_by,created_by_name,created_at,parcs(name)");
    if (p.parc_id) q = q.eq("parc_id", Number(p.parc_id));
    if (p.from) q = q.gte("stock_date", p.from);
    if (p.to) q = q.lte("stock_date", p.to);
    return must(await q.order("stock_date", { ascending: false }).order("id", { ascending: false }).limit(Math.min(Number(p.limit) || 500, 2000)));
  },

  async import_detail(p) {
    const imp = must(await sb.from("imports").select("*,parcs(name)").eq("id", Number(p.id)).maybeSingle());
    if (!imp) throw new ApiError("IMPORT_INTROUVABLE", 404);
    const entrees = await fetchAll(() => sb.from("v_stays").select(LIST_COLS).eq("entry_import_id", Number(p.id)).order("chassis"));
    const sorties = await fetchAll(() => sb.from("v_stays").select(LIST_COLS).eq("exit_import_id", Number(p.id)).order("chassis"));
    return { import: imp, entrees, sorties };
  },

  // 6.55 : fichiers d'origine d'un import, conservés pour être rouverts (lecture réservée aux administrateurs)
  async import_file_save(p, who) {
    await can(who, "importer");
    const id = Number(p.import_id);
    if (!id || !p.b64) throw new ApiError("FICHIER_MANQUANT");
    if (String(p.b64).length > 12 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
    const bin = Uint8Array.from(atob(String(p.b64)), (c) => c.charCodeAt(0));
    if (bin.length > 8 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
    const imp = must(await sb.from("imports").select("id").eq("id", id).maybeSingle());
    if (!imp) throw new ApiError("IMPORT_INTROUVABLE", 404);
    const safe = String(p.name || "fichier").normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80);
    const path = `${id}/${Date.now()}_${safe}`;
    const up = await sb.storage.from("imports").upload(path, bin, { contentType: fileType(p.name) || "application/octet-stream", upsert: false });
    if (up.error) throw new ApiError("ENVOI_FICHIER_IMPOSSIBLE", 500);
    const file = { path, name: String(p.name || safe).slice(0, 200), size: bin.length, at: new Date().toISOString(), by: who.name };
    must(await sb.rpc("stock_import_add_file", { p_id: id, p_file: file }));
    return file;
  },
  async import_files(p, who) {
    adminOnly(who);
    const imp = must(await sb.from("imports").select("id,files").eq("id", Number(p.id)).maybeSingle()) as any;
    if (!imp) throw new ApiError("IMPORT_INTROUVABLE", 404);
    const files = [];
    for (const f of (imp.files || [])) {
      const r = await sb.storage.from("imports").createSignedUrl(String(f.path), 600);
      files.push({ ...f, url: r.error ? null : r.data.signedUrl });
    }
    let rows: any[] = [];
    if (!files.length) rows = (await fetchAll(() => sb.from("import_rows").select("row").eq("import_id", Number(p.id)))).map((x: any) => x.row);
    return { files, rows };
  },

  async cancel_import(p, who) {
    adminOnly(who);
    if (!p.reason) throw new ApiError("MOTIF_OBLIGATOIRE");
    must(await sb.rpc("stock_cancel_import", { p_import: Number(p.id), p_reason: String(p.reason), p_by: who.name }));
    await audit(who, "annulation_import", "import", p.id, p.reason);
    return { ok: true };
  },

  async import_update(p, who) {
    adminOnly(who);
    const before = must(await sb.from("imports").select("comment").eq("id", Number(p.id)).maybeSingle());
    must(await sb.from("imports").update({ comment: p.comment || null }).eq("id", Number(p.id)));
    await audit(who, "modification", "import", p.id, "Commentaire", before, { comment: p.comment });
    return { ok: true };
  },

  // ---- Justification des sorties (facultatif, agents MMTE) ----
  async justify(p, who) {
    await can(who, "justifier");
    const ids: number[] = (p.stay_ids || []).map(Number).filter(Boolean);
    if (!ids.length) throw new ApiError("AUCUNE_SORTIE");
    const f = pick(p, JUSTIF_FIELDS);
    const cur = must(await sb.from("stays").select("id,justif_status,vehicle_id").in("id", ids)) as any[];
    if (!who.isAdmin && cur.some((c) => c.justif_status === "validee")) throw new ApiError("DEJA_VALIDEE");
    let uq = sb.from("stays").update({ ...f, justif_status: "justifiee", justif_by: who.name, justif_at: new Date().toISOString(), valide_by: null, valide_at: null, updated_at: new Date().toISOString() }).in("id", ids);
    if (!who.isAdmin) uq = uq.neq("justif_status", "validee"); // une validation arrivée entre-temps n'est jamais écrasée
    must(await uq);
    let warning: any[] = [];
    if (f.justif_numero) {
      const others = must(await sb.from("v_stays").select("chassis,parc,exit_date").eq("justif_numero", f.justif_numero).not("stay_id", "in", `(${ids.join(",")})`).limit(20)) as any[];
      warning = others;
    }
    await auditMany(who, cur.map((c) => ({ action: "justification", entity: "vehicle", entity_id: c.vehicle_id, detail: `Sortie justifiée${f.justif_numero ? " — déclaration " + f.justif_numero : ""}`, after: f })));
    return { ok: true, warning };
  },
  async unjustify(p, who) {
    await can(who, "justifier");
    const ids: number[] = (p.stay_ids || []).map(Number).filter(Boolean);
    const cur = must(await sb.from("stays").select("id,justif_status,vehicle_id").in("id", ids)) as any[];
    if (!who.isAdmin && cur.some((c) => c.justif_status === "validee")) throw new ApiError("DEJA_VALIDEE");
    let uq = sb.from("stays").update({ justif_status: "non_justifiee", valide_by: null, valide_at: null, updated_at: new Date().toISOString() }).in("id", ids);
    if (!who.isAdmin) uq = uq.neq("justif_status", "validee");
    must(await uq);
    await auditMany(who, cur.map((c) => ({ action: "retrait_justification", entity: "vehicle", entity_id: c.vehicle_id, detail: "Justification retirée" })));
    return { ok: true };
  },
  async validate(p, who) {
    adminOnly(who);
    const ids: number[] = (p.stay_ids || []).map(Number).filter(Boolean);
    const cur = must(await sb.from("stays").select("id,vehicle_id,justif_status").in("id", ids)) as any[];
    must(await sb.from("stays").update({ justif_status: "validee", valide_by: who.name, valide_at: new Date().toISOString(), updated_at: new Date().toISOString() }).in("id", ids).neq("justif_status", "non_justifiee"));
    await auditMany(who, cur.filter((c) => c.justif_status !== "non_justifiee").map((c) => ({ action: "validation", entity: "vehicle", entity_id: c.vehicle_id, detail: "Justification de sortie validée" })));
    return { ok: true };
  },
  async upload_file(p, who) {
    await can(who, "justifier");
    const ids: number[] = (p.stay_ids || []).map(Number).filter(Boolean);
    if (!ids.length || !p.b64) throw new ApiError("FICHIER_MANQUANT");
    const ctype = fileType(p.name);
    if (String(p.b64).length > 12 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
    const bin = Uint8Array.from(atob(String(p.b64)), (c) => c.charCodeAt(0));
    if (bin.length > 8 * 1024 * 1024) throw new ApiError("FICHIER_TROP_GROS");
    const safe = String(p.name || "fichier").normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80);
    const path = `${new Date().toISOString().slice(0, 7)}/${ids[0]}_${Date.now()}_${safe}`;
    const up = await sb.storage.from("justificatifs").upload(path, bin, { contentType: ctype, upsert: false });
    if (up.error) throw new ApiError("ENVOI_FICHIER_IMPOSSIBLE", 500);
    const file = { path, name: p.name || safe, type: ctype, size: bin.length, at: new Date().toISOString(), by: who.name };
    const cur = must(await sb.from("stays").select("id,vehicle_id").in("id", ids)) as any[];
    // Ajout en une seule écriture SQL : deux envois simultanés ne s'écrasent plus
    must(await sb.rpc("stock_stay_add_file", { p_ids: cur.map((c) => c.id), p_file: file }));
    await auditMany(who, cur.map((c) => ({ action: "piece_jointe", entity: "vehicle", entity_id: c.vehicle_id, detail: `Pièce jointe ajoutée : ${file.name}` })));
    return file;
  },
  async file_url(p, who) {
    const bucket = p.bucket === "parcs" ? "parcs" : "justificatifs";
    if (bucket === "parcs" && !who.isAdmin && (await settingsCached()).identite_visible === "admin") throw new ApiError("RESERVE_ADMIN", 403);
    const r = await sb.storage.from(bucket).createSignedUrl(String(p.path), 600);
    if (r.error) throw new ApiError(r.error.message, 404);
    return { url: r.data.signedUrl };
  },
  async remove_file(p, who) {
    await can(who, "justifier");
    const st = must(await sb.from("stays").select("id,justif_files,justif_status,vehicle_id").eq("id", Number(p.stay_id)).maybeSingle()) as any;
    if (!st) throw new ApiError("SEJOUR_INTROUVABLE", 404);
    if (!who.isAdmin && st.justif_status === "validee") throw new ApiError("DEJA_VALIDEE");
    // seule une pièce de ce séjour peut être retirée
    if (!(st.justif_files || []).some((f: any) => f.path === p.path)) throw new ApiError("PIECE_INTROUVABLE", 404);
    must(await sb.rpc("stock_stay_remove_file", { p_id: st.id, p_path: String(p.path) }));
    const still = must(await sb.from("stays").select("id").contains("justif_files", [{ path: p.path }]).limit(1)) as any[];
    if (!still.length) await sb.storage.from("justificatifs").remove([String(p.path)]);
    await audit(who, "piece_jointe_supprimee", "vehicle", st.vehicle_id, "Pièce jointe retirée");
    return { ok: true };
  },


  // Stock de tous les parcs (ou d'un parc) à une date donnée
  async stock_at(p) {
    const d = String(p.date || today());
    if (!isoDate(d)) throw new ApiError("DATE_INVALIDE");
    const rows = await fetchAll(() => {
      let q = sb.from("v_stays").select(LIST_COLS).lte("entry_date", d).or(`exit_date.is.null,exit_date.gt.${d}`);
      if (p.parc_id) q = q.eq("parc_id", Number(p.parc_id));
      return q.order("parc").order("chassis");
    }, 300000);
    return { date: d, rows };
  },
  // ---- Rapports, graphiques, anomalies ----
  async report(p) {
    const s = await settingsMap();
    return must(await sb.rpc("stock_report", { p_from: p.from, p_to: p.to, p_duree: Number(s.duree_sejour) || 365, p_seuil: Number(s.seuil_alerte) || 30, p_mmte: s.source_depot === "mmte" }));
  },
  async history(p) {
    return must(await sb.rpc("stock_history", { p_parc: p.parc_id ? Number(p.parc_id) : null, p_ref: p.ref || today(), p_weeks: Math.min(Number(p.weeks) || 12, 104) }));
  },
  async anomalies(p) {
    const s = await settingsMap();
    const ec = Number(p.ecart) || 3;
    return await cached("anomalies:" + ec, 300, async () => must(await sb.rpc("stock_anomalies", { p_duree: Number(s.duree_sejour) || 365, p_ecart: ec })));
  },
  async merge(p, who) {
    adminOnly(who);
    const r = must(await sb.rpc("stock_merge_vehicles", { p_from: Number(p.from_id), p_into: Number(p.into_id), p_by: who.name })) as any;
    await audit(who, "fusion", "vehicle", p.into_id, `Châssis ${r.alias} fusionné dans ${r.chassis} (faute de saisie mémorisée)`);
    return r;
  },
  async restore_import(p, who) {
    adminOnly(who);
    must(await sb.rpc("stock_restore_import", { p_import: Number(p.id) }));
    await audit(who, "reactivation_import", "import", p.id, "Import réactivé");
    return { ok: true };
  },
  // 6.19 : chaque contrôle est enregistré (historique) avec ses listes détaillées
  async mmte_sync(p, who) {
    agentOnly(who);
    if (!Array.isArray(p.rows)) throw new ApiError("DONNEES_INCOMPLETES");
    const names = (Array.isArray(p.parc_names) ? p.parc_names : p.parc_name ? [p.parc_name] : []).slice(0, 200).map((x: unknown) => String(x).slice(0, 80));
    const r = must(await sb.rpc("stock_mmte_sync", { p: { rows: p.rows.slice(0, 200000), parc_names: names, tous: p.tous === true, source: String(p.source || "").slice(0, 200), by_uid: who.uid, by_name: who.name } })) as any;
    await audit(who, "controle_mmte", "mmte", r.id, `Contrôle MMTE — ${r.parcs || "sans parc"} : ${r.lus} lus, ${r.communs} présents des deux côtés, ${r.absents} au parc absents de MMTE, ${r.sortis} sortis selon le parc, ${r.inconnus} inconnus des stocks, ${r.ecarts} écarts de dépôt`);
    return r;
  },
  async mmte_controles() {
    return must(await sb.from("mmte_controles").select("id,at,by_name,scope_key,parcs,source,lus,communs,absents,sortis,autres,inconnus,ecarts,depot_lus,nouveaux,regularises,prev_id").is("deleted_at", null).order("at", { ascending: false }).limit(300));
  },
  async mmte_controle(p) {
    const r = must(await sb.from("mmte_controles").select("*").eq("id", Number(p.id)).is("deleted_at", null).maybeSingle());
    if (!r) throw new ApiError("CONTROLE_INTROUVABLE", 404);
    return r;
  },
  async mmte_controle_delete(p, who) {
    adminOnly(who);
    must(await sb.from("mmte_controles").update({ deleted_at: new Date().toISOString() }).eq("id", Number(p.id)));
    await audit(who, "suppression", "mmte", p.id, "Contrôle MMTE retiré de l'historique");
    return { ok: true };
  },
  // 6.21 : postes équipés de l'extension Chrome (déclarés par l'écran Recherche MMTE / GUCE)
  async poste_report(p, who) {
    const cut = (x: unknown, n: number) => (x == null || x === "" ? null : String(x).slice(0, n));
    const id = String(p.device_id || "").replace(/[^\w-]/g, "").slice(0, 64);
    if (id.length < 8) throw new ApiError("DONNEES_INCOMPLETES");
    const row: any = { device_id: id, uid: who.uid, name: who.name, ext_version: cut(p.ext_version, 20), navigateur: cut(p.navigateur, 60), systeme: cut(p.systeme, 60),
      mode: p.mode && typeof p.mode === "object" ? p.mode : null, mmte: cut(p.mmte, 30), guce: cut(p.guce, 30), detail: p.detail && typeof p.detail === "object" ? p.detail : null, at: new Date().toISOString() };
    must(await sb.from("stock_postes").upsert(row, { onConflict: "device_id" }));
    return { ok: true };
  },
  async postes_list(_p, who) {
    adminOnly(who);
    return must(await sb.from("stock_postes").select("*").order("at", { ascending: false }).limit(500));
  },
  // 6.22 : registres MMTE (liste lue par l'extension, correspondance avec nos parcs, totaux par onglet)
  async mmte_registres() {
    return must(await sb.from("mmte_registres").select("*").order("company_name"));
  },
  async mmte_registres_save(p, who) {
    agentOnly(who);
    const cut = (x: unknown, n: number) => (x == null ? null : String(x).slice(0, n));
    const list = (Array.isArray(p.registres) ? p.registres : []).slice(0, 300).filter((r: any) => r && r.company_id && r.company_name);
    if (!list.length) throw new ApiError("DONNEES_INCOMPLETES");
    const cur = must(await sb.from("mmte_registres").select("company_id,parc_id,lien_auto")) as any[];
    const byId: Record<string, any> = {}; cur.forEach((c) => (byId[c.company_id] = c));
    const rows = list.map((r: any) => {
      const id = cut(r.company_id, 20)!;
      const old = byId[id];
      // la correspondance proposée par l'application n'écrase jamais un choix fait à la main
      const parc_id = old && !old.lien_auto ? old.parc_id : (r.parc_id ? Number(r.parc_id) : old ? old.parc_id : null);
      return { company_id: id, company_number: cut(r.company_number, 40), company_type: cut(r.company_type, 30), company_name: cut(r.company_name, 120)!, company_stmtcode: cut(r.company_stmtcode, 40), company_wbfont: cut(r.company_wbfont, 40), parc_id, lien_auto: old ? old.lien_auto : true, vu_at: new Date().toISOString() };
    });
    must(await sb.from("mmte_registres").upsert(rows, { onConflict: "company_id" }));
    return { ok: true, n: rows.length };
  },
  async mmte_totaux_save(p, who) {
    agentOnly(who);
    const list = (Array.isArray(p.items) ? p.items : []).slice(0, 300).filter((x: any) => x && x.company_id && x.totaux && typeof x.totaux === "object");
    const now = new Date().toISOString(), jour = today();
    for (const x of list) {
      const t: Record<string, number> = {};
      for (const [k, v] of Object.entries(x.totaux)) if (/^[a-z_]{3,20}$/.test(k) && Number.isFinite(Number(v))) t[k] = Number(v);
      const cur = must(await sb.from("mmte_registres").select("totaux").eq("company_id", String(x.company_id)).maybeSingle()) as any;
      const merged = { ...((cur && cur.totaux) || {}), ...t };
      must(await sb.from("mmte_registres").update({ totaux: merged, totaux_at: now, totaux_by: who.name }).eq("company_id", String(x.company_id)));
      must(await sb.from("mmte_registres_hist").upsert({ company_id: String(x.company_id), jour, totaux: merged }, { onConflict: "company_id,jour" }));
    }
    return { ok: true, n: list.length };
  },
  async mmte_registre_link(p, who) {
    adminOnly(who);
    const parc_id = p.parc_id ? Number(p.parc_id) : null;
    must(await sb.from("mmte_registres").update({ parc_id, lien_auto: false }).eq("company_id", String(p.company_id)));
    await audit(who, "parametre", "mmte", p.company_id, `Registre MMTE ${p.company_name || p.company_id} relié au parc ${p.parc_name || parc_id || "(aucun)"}`);
    return { ok: true };
  },
  // 6.24 : fiche MMTE d'un véhicule — gardée à côté (data.mmte) ; un champ vide est complété et marqué « MMTE » (data.mmte_signe)
  async vehicle_mmte_save(p, who) {
    agentOnly(who);
    const v = must(await sb.from("vehicles").select("id,chassis,manifeste,bl,navire,date_arrivee,mmte_depot_date,locked_fields,data").eq("id", Number(p.id)).maybeSingle()) as any;
    if (!v) throw new ApiError("VEHICULE_INTROUVABLE", 404);
    const m = p.mmte && typeof p.mmte === "object" ? p.mmte : {};
    const cut = (x: unknown, n: number) => (x == null ? "" : String(x).trim().slice(0, n));
    const vals: Record<string, string> = {};
    for (const [k, n] of [["manifeste", 40], ["bl", 40], ["navire", 80], ["vehicule", 120], ["annee", 10], ["poids", 12], ["besc", 30], ["cvq", 10], ["reception", 160], ["reception_parc", 120], ["statut", 60]] as [string, number][]) vals[k] = cut(m[k], n);
    for (const k of ["date_arrivee", "depot"]) vals[k] = isoDate(m[k]) ? String(m[k]) : "";
    const historique = Array.isArray(m.historique) ? m.historique.slice(0, 20).map((h: any) => ({ etape: cut(h && h.etape, 60), existe: !!(h && h.existe), details: (Array.isArray(h && h.details) ? h.details : []).slice(0, 8).map((t: unknown) => cut(t, 400)) })) : undefined;
    const completes = await vehicleMmteApply(v, { ...vals, ...(historique ? { historique } : {}) }, who);
    await recaleDates([v.chassis]);
    return { ok: true, completes };
  },
  // ---- Filtres de recherche enregistrés ----
  async filters_list(_p, who) {
    return must(await sb.from("saved_filters").select("*").or(`owner_uid.eq.${who.uid},shared.eq.true`).order("name"));
  },
  async filter_save(p, who) {
    if (!p.name || !p.params) throw new ApiError("DONNEES_INCOMPLETES");
    return must(await sb.from("saved_filters").insert({ owner_uid: who.uid, owner_name: who.name, name: String(p.name).slice(0, 80), params: p.params, shared: !!p.shared }).select("id").single());
  },
  async filter_delete(p, who) {
    const f = must(await sb.from("saved_filters").select("owner_uid").eq("id", Number(p.id)).maybeSingle()) as any;
    if (!f) return { ok: true };
    if (f.owner_uid !== who.uid && !who.isAdmin) throw new ApiError("RESERVE_ADMIN", 403);
    must(await sb.from("saved_filters").delete().eq("id", Number(p.id)));
    return { ok: true };
  },
  // ---- Utilisateurs du suivi des stocks ----
  async users_list(_p, who) {
    adminOnly(who);
    return must(await sb.from("stock_users").select("*").order("last_seen", { ascending: false, nullsFirst: false }));
  },
  async user_save(p, who) {
    adminOnly(who);
    if (!["aucun", "consultation", "agent"].includes(p.access)) throw new ApiError("ACCES_INVALIDE");
    const row: any = { uid: String(p.uid), access: p.access, updated_at: new Date().toISOString(), updated_by: who.name };
    if (p.email) row.email = String(p.email).toLowerCase();
    if (p.name) row.name = String(p.name);
    must(await sb.from("stock_users").upsert(row, { onConflict: "uid" }));
    roleCache.delete(String(p.uid));
    await audit(who, "acces", "user", p.uid, `Accès de ${p.name || p.uid} : ${p.access}`);
    return { ok: true };
  },
  async aliases_list(_p, who) {
    adminOnly(who);
    return must(await sb.from("chassis_aliases").select("*").order("created_at", { ascending: false }));
  },
  async alias_delete(p, who) {
    adminOnly(who);
    must(await sb.from("chassis_aliases").delete().eq("alias", String(p.alias)));
    await audit(who, "suppression", "alias", p.alias, `Correspondance de châssis ${p.alias} supprimée`);
    return { ok: true };
  },
  // ---- Sauvegarde complète ----
  async export_all(_p, who) {
    adminOnly(who);
    const [vehicles, stays, imports, parcs, auditRows, aliases, settings] = await Promise.all([
      fetchAll(() => sb.from("vehicles").select("id,chassis,chassis_raw,marque,modele,annee,navire,manifeste,bl,date_arrivee,date_transfert,importateur,mmte_depot_date,mmte_entry_date,current_parc_id,locked_fields,notes,data,created_at,updated_at,deleted_at").order("id"), 200000),
      fetchAll(() => sb.from("v_stays").select(LIST_COLS + ",justif_note,justif_at,valide_at").order("stay_id"), 500000),
      fetchAll(() => sb.from("imports").select("id,parc_id,stock_date,file_name,nb_chassis,nb_entrees,nb_sorties,nb_transferts,is_initial,status,cancel_reason,comment,created_by_name,created_at,parcs(name)").order("id"), 100000),
      must(await sb.from("parcs").select("*").order("name")),
      fetchAll(() => sb.from("audit_log").select("at,by_name,action,entity,entity_id,detail").order("at", { ascending: false }), 100000),
      must(await sb.from("chassis_aliases").select("*")),
      settingsMap(),
    ]);
    await audit(who, "sauvegarde", "export", null, `Sauvegarde complète : ${vehicles.length} véhicules, ${stays.length} mouvements`);
    return { at: new Date().toISOString(), vehicles, stays, imports, parcs, audit: auditRows, aliases, settings };
  },
  // ---- Administration : contrôle total ----
  async vehicle_save(p, who) {
    adminOnly(who);
    const f = pick(p.fields || {}, VEH_FIELDS);
    if (p.id) {
      const before = must(await sb.from("vehicles").select("*").eq("id", Number(p.id)).maybeSingle());
      if (p.fields && p.fields.chassis) f.chassis = String(p.fields.chassis).toUpperCase().replace(/[\s\-\.\/]/g, "");
      must(await sb.from("vehicles").update({ ...f, updated_at: new Date().toISOString() }).eq("id", Number(p.id)));
      await audit(who, "modification", "vehicle", p.id, "Fiche véhicule modifiée", before, f);
      return { id: p.id };
    }
    const chassis = String(p.fields?.chassis || "").toUpperCase().replace(/[\s\-\.\/]/g, "");
    if (!chassis) throw new ApiError("CHASSIS_OBLIGATOIRE");
    const ex = must(await sb.from("vehicles").select("id,current_parc_id").eq("chassis", chassis).maybeSingle()) as any;
    let id = ex?.id;
    if (!id) id = (must(await sb.from("vehicles").insert({ chassis, ...f }).select("id").single()) as any).id;
    else must(await sb.from("vehicles").update({ ...f, deleted_at: null }).eq("id", id));
    if (p.parc_id) {
      must(await sb.from("stays").insert({ vehicle_id: id, parc_id: Number(p.parc_id), entry_date: p.entry_date || today(), entry_kind: "manuel" }));
      await sb.rpc("stock_recompute_current", { p_vehicle_ids: [id] });
    }
    await audit(who, "ajout", "vehicle", id, `Véhicule ${chassis} ajouté manuellement`, null, f);
    return { id };
  },
  async vehicle_delete(p, who) {
    adminOnly(who);
    must(await sb.from("vehicles").update({ deleted_at: new Date().toISOString() }).eq("id", Number(p.id)));
    await audit(who, "suppression", "vehicle", p.id, "Véhicule mis à la corbeille");
    return { ok: true };
  },
  async vehicle_restore(p, who) {
    adminOnly(who);
    must(await sb.from("vehicles").update({ deleted_at: null }).eq("id", Number(p.id)));
    await audit(who, "restauration", "vehicle", p.id, "Véhicule restauré");
    return { ok: true };
  },
  async stay_save(p, who) {
    adminOnly(who);
    const f = pick(p.fields || {}, STAY_FIELDS);
    if (p.id) {
      const before = must(await sb.from("stays").select("*").eq("id", Number(p.id)).maybeSingle()) as any;
      must(await sb.from("stays").update({ ...f, updated_at: new Date().toISOString() }).eq("id", Number(p.id)));
      await sb.rpc("stock_recompute_current", { p_vehicle_ids: [before.vehicle_id] });
      await audit(who, "modification", "vehicle", before.vehicle_id, "Séjour / mouvement modifié", before, f);
      return { id: p.id };
    }
    const r = must(await sb.from("stays").insert({ vehicle_id: Number(p.vehicle_id), entry_kind: "manuel", entry_date: today(), ...f }).select("id").single()) as any;
    await sb.rpc("stock_recompute_current", { p_vehicle_ids: [Number(p.vehicle_id)] });
    await audit(who, "ajout", "vehicle", p.vehicle_id, "Séjour ajouté manuellement", null, f);
    return { id: r.id };
  },
  async stay_delete(p, who) {
    adminOnly(who);
    const st = must(await sb.from("stays").select("vehicle_id").eq("id", Number(p.id)).maybeSingle()) as any;
    must(await sb.from("stays").update({ deleted_at: new Date().toISOString() }).eq("id", Number(p.id)));
    if (st) await sb.rpc("stock_recompute_current", { p_vehicle_ids: [st.vehicle_id] });
    await audit(who, "suppression", "vehicle", st?.vehicle_id, "Mouvement mis à la corbeille");
    return { ok: true };
  },
  async stay_restore(p, who) {
    adminOnly(who);
    const st = must(await sb.from("stays").select("vehicle_id").eq("id", Number(p.id)).maybeSingle()) as any;
    must(await sb.from("stays").update({ deleted_at: null }).eq("id", Number(p.id)));
    if (st) await sb.rpc("stock_recompute_current", { p_vehicle_ids: [st.vehicle_id] });
    await audit(who, "restauration", "vehicle", st?.vehicle_id, "Mouvement restauré");
    return { ok: true };
  },
  async parcs_list(_p, who) {
    adminOnly(who);
    return must(await sb.from("parcs").select("*").order("name"));
  },
  async parc_save(p, who) {
    adminOnly(who);
    const f = pick(p, ["name", "active", "note"]);
    if (f.name) f.name = String(f.name).trim().toUpperCase();
    if (p.id) {
      const before = must(await sb.from("parcs").select("*").eq("id", Number(p.id)).maybeSingle());
      must(await sb.from("parcs").update({ ...f, updated_at: new Date().toISOString() }).eq("id", Number(p.id)));
      await audit(who, "modification", "parc", p.id, `Parc ${f.name || ""}`, before, f);
      return { id: p.id };
    }
    const r = must(await sb.from("parcs").insert(f).select("id").single()) as any;
    await audit(who, "ajout", "parc", r.id, `Parc ${f.name} ajouté`);
    return r;
  },
  async parc_delete(p, who) {
    adminOnly(who);
    must(await sb.from("parcs").update({ deleted_at: new Date().toISOString() }).eq("id", Number(p.id)));
    await audit(who, "suppression", "parc", p.id, "Parc mis à la corbeille");
    return { ok: true };
  },
  async parc_restore(p, who) {
    adminOnly(who);
    must(await sb.from("parcs").update({ deleted_at: null }).eq("id", Number(p.id)));
    await audit(who, "restauration", "parc", p.id, "Parc restauré");
    return { ok: true };
  },
  async settings_save(p, who) {
    adminOnly(who);
    const before = must(await sb.from("settings").select("value").eq("key", String(p.key)).maybeSingle());
    must(await sb.from("settings").upsert({ key: String(p.key), value: p.value, updated_at: new Date().toISOString(), updated_by: who.name }));
    settingsCache = null;
    await audit(who, "parametre", "settings", p.key, `Paramètre ${p.key}`, before, { value: p.value });
    return { ok: true };
  },
  async synonym_save(p, who) {
    adminOnly(who);
    if (p.id) must(await sb.from("column_synonyms").update({ field: p.field, synonym: p.synonym }).eq("id", Number(p.id)));
    else must(await sb.from("column_synonyms").upsert({ field: p.field, synonym: p.synonym, created_by: who.name }, { onConflict: "synonym" }));
    await audit(who, "parametre", "synonym", p.id || p.synonym, `Nom de colonne « ${p.synonym} » → ${p.field}`);
    return { ok: true };
  },
  async synonym_delete(p, who) {
    adminOnly(who);
    must(await sb.from("column_synonyms").delete().eq("id", Number(p.id)));
    await audit(who, "suppression", "synonym", p.id, "Nom de colonne supprimé");
    return { ok: true };
  },
  async templates_all(_p, who) {
    adminOnly(who);
    return must(await sb.from("file_templates").select("*,parcs(name)").order("updated_at", { ascending: false }));
  },
  async template_delete(p, who) {
    adminOnly(who);
    must(await sb.from("file_templates").delete().eq("id", Number(p.id)));
    await audit(who, "suppression", "template", p.id, "Modèle de lecture supprimé");
    return { ok: true };
  },
  async audit(p, who) {
    adminOnly(who);
    let q = sb.from("audit_log").select("*");
    if (p.q) q = q.or(`detail.ilike.%${String(p.q).replace(/[%,()]/g, " ")}%,by_name.ilike.%${String(p.q).replace(/[%,()]/g, " ")}%`);
    return must(await q.order("at", { ascending: false }).range(Number(p.offset) || 0, (Number(p.offset) || 0) + (Math.min(Number(p.limit) || 200, 1000)) - 1));
  },
  async trash(_p, who) {
    adminOnly(who);
    const [vehicles, stays, parcs] = await Promise.all([
      sb.from("vehicles").select("id,chassis,marque,modele,deleted_at").not("deleted_at", "is", null).order("deleted_at", { ascending: false }).limit(500),
      sb.from("stays").select("id,vehicle_id,entry_date,exit_date,deleted_at,vehicles(chassis),parcs!stays_parc_id_fkey(name)").not("deleted_at", "is", null).order("deleted_at", { ascending: false }).limit(500),
      sb.from("parcs").select("id,name,deleted_at").not("deleted_at", "is", null),
    ]);
    return { vehicles: must(vehicles), stays: must(stays), parcs: must(parcs) };
  },
  // ---- Recherche par liste, vue par manifeste, mise en service ----
  async lookup(p) {
    const list = [...new Set((Array.isArray(p.chassis) ? p.chassis : []).map((c: string) => String(c).toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 4))].slice(0, 5000);
    if (!list.length) return [];
    return must(await sb.rpc("stock_lookup", { p_chassis: list }));
  },
  async manifests(p) {
    const s = await settingsMap();
    // 6.26 : par défaut, manifeste MMTE (fiche MMTE ou CVQ) ; « parc » = manifeste déclaré par les parcs
    if (p && p.source !== "parc") return await cached("manif:mmte:" + today(), 120, async () => must(await sb.rpc("stock_manifests_mmte", { p_ref: today(), p_duree: Number(s.duree_sejour) || 365, p_seuil: Number(s.seuil_alerte) || 30, p_mmte: s.source_depot === "mmte" })));
    return await cached("manif:parc:" + today(), 120, async () => must(await sb.rpc("stock_manifests", { p_ref: today(), p_duree: Number(s.duree_sejour) || 365, p_seuil: Number(s.seuil_alerte) || 30, p_mmte: s.source_depot === "mmte" })));
  },
  async manifest_vehicles(p) {
    const m = String(p.manifeste || "");
    if (p.source !== "parc") return must(await sb.rpc("stock_manifest_vehicles_mmte", { p_manifeste: m }));
    return await fetchAll(() => {
      let q = sb.from("v_stays").select(LIST_COLS).is("exit_date", null);
      q = m === "(manifeste non indiqué)" ? q.or("manifeste.is.null,manifeste.eq.") : q.eq("manifeste", m);
      return q.order("parc").order("chassis");
    }, 20000);
  },
  async rollout(_p, who) {
    adminOnly(who);
    const imps = await fetchAll(() => sb.from("imports").select("parc_id,stock_date").eq("status", "valide").order("id"), 100000) as any[];
    const by: Record<string, any> = {};
    for (const i of imps) {
      const b = by[i.parc_id] || (by[i.parc_id] = { parc_id: i.parc_id, first: i.stock_date, last: i.stock_date, n: 0 });
      b.n++; if (i.stock_date < b.first) b.first = i.stock_date; if (i.stock_date > b.last) b.last = i.stock_date;
    }
    const users = must(await sb.from("stock_users").select("uid,email,name,access,last_seen"));
    return { parcs: Object.values(by), users };
  },

  // ---- Couverture hebdomadaire (semaine du lundi au vendredi) et relances des parcs ----
  async coverage() {
    const since = new Date(Date.now() - 80 * 864e5).toISOString().slice(0, 10);
    const [parcs, imps, rel] = await Promise.all([
      sb.from("parcs").select("id,name,active,type,suivi_hebdo,contact_nom,contact_email,contact_tel").is("deleted_at", null).order("name"),
      fetchAll(() => sb.from("imports").select("parc_id,stock_date,created_at").eq("status", "valide").gte("stock_date", since).order("id"), 100000),
      sb.from("stock_relances").select("parc_id,semaine,niveau,canal,by_name,at").gte("semaine", since).order("at", { ascending: false }),
    ]);
    return { today: today(), parcs: must(parcs), imports: imps, relances: must(rel) };
  },
  async parc_contact_set(p, who) {
    await can(who, "contacts");
    const id = Number(p.parc_id);
    if (!id) throw new ApiError("PARC_MANQUANT");
    const cut = (x: unknown, n: number) => (x == null || String(x).trim() === "" ? null : String(x).trim().slice(0, n));
    const patch: any = { contact_nom: cut(p.contact_nom, 200), contact_email: cut(p.contact_email, 500), contact_tel: cut(p.contact_tel, 100) };
    if (typeof p.suivi_hebdo === "boolean") patch.suivi_hebdo = p.suivi_hebdo;
    const r = must(await sb.from("parcs").update(patch).eq("id", id).select("name")) as any[];
    await audit(who, "parametre", "parc", id, `Contact du parc ${r[0] ? r[0].name : id} : ${[patch.contact_nom, patch.contact_email, patch.contact_tel].filter(Boolean).join(" · ") || "(vide)"}${typeof p.suivi_hebdo === "boolean" ? (p.suivi_hebdo ? " — suivi hebdomadaire" : " — exclu de la couverture") : ""}`);
    return { ok: true };
  },
  async relance_add(p, who) {
    await can(who, "relancer");
    const list = (Array.isArray(p.items) ? p.items : []).filter((x: any) => Number(x.parc_id) && /^\d{4}-\d{2}-\d{2}$/.test(String(x.semaine))).slice(0, 200);
    if (!list.length) throw new ApiError("AUCUN_PARC");
    must(await sb.from("stock_relances").insert(list.map((x: any) => ({ parc_id: Number(x.parc_id), semaine: x.semaine, niveau: Number(x.niveau) === 2 ? 2 : 1, canal: String(p.canal || "").slice(0, 20) || null, by_uid: who.uid, by_name: who.name }))));
    await audit(who, "relance", "parcs", list.map((x: any) => x.parc_id).join(","), `Relance${list.length > 1 ? "s" : ""} envoyée${list.length > 1 ? "s" : ""} à ${list.length} parc(s) pour la semaine du ${list[0].semaine}`);
    return { ok: true, n: list.length };
  },

  // ---- Mouvements par semaine (lundi → dimanche) et transferts parc à parc ----
  async weeks(p) {
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(p.to)) ? p.to : today();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(p.from)) ? p.from : new Date(Date.parse(to) - 7 * 11 * 864e5).toISOString().slice(0, 10);
    return must(await sb.rpc("stock_weeks", { p_parc: p.parc_id ? Number(p.parc_id) : null, p_from: from, p_to: to }));
  },
  async mouvements(p) {
    const types = (Array.isArray(p.types) ? p.types : []).filter((t: string) => ["entree", "sortie", "transfert_recu", "transfert_envoye"].includes(t));
    return await fetchAll(() => {
      let q = sb.from("v_mouvements").select("*");
      if (p.parc_id) q = q.eq("parc_id", Number(p.parc_id));
      if (types.length) q = q.in("type", types);
      // par semaine (lundi) ou par période libre (dates effectives)
      if (p.week_from) q = q.gte("semaine", p.week_from);
      if (p.week_to) q = q.lte("semaine", p.week_to);
      if (p.from) q = q.gte("date_eff", p.from);
      if (p.to) q = q.lte("date_eff", p.to);
      return q.order("date_mvt", { ascending: false }).order("chassis");
    }, 100000);
  },
  async transfers(p) {
    return must(await sb.rpc("stock_transfers", { p_parc: p.parc_id ? Number(p.parc_id) : null, p_from: p.from || "2000-01-01", p_to: p.to || today() }));
  },
  async transfer_candidates() {
    return must(await sb.rpc("stock_transfer_candidates", { p_max_days: 180 }));
  },
  async transfer_decide(p, who) {
    await can(who, "transferts");
    const key = { vehicle_id: Number(p.vehicle_id), from_parc_id: Number(p.depart_id), exit_date: String(p.date_sortie), to_parc_id: Number(p.arrivee_id), entry_date: String(p.date_arrivee) };
    if (!key.vehicle_id || !key.from_parc_id || !key.to_parc_id || !/^\d{4}-\d{2}-\d{2}$/.test(key.exit_date) || !/^\d{4}-\d{2}-\d{2}$/.test(key.entry_date)) throw new ApiError("DONNEES_INCOMPLETES");
    const decision = p.decision === "transfert" ? "transfert" : "distinct";
    must(await sb.from("stock_transfer_links").upsert({ ...key, decision, by_name: who.name, at: new Date().toISOString() }, { onConflict: "vehicle_id,from_parc_id,exit_date,to_parc_id,entry_date" }));
    const names = must(await sb.from("parcs").select("id,name").in("id", [key.from_parc_id, key.to_parc_id])) as any[];
    const nm = (id: number) => (names.find((x) => x.id === id) || {}).name || id;
    if (decision === "transfert") {
      // la sortie du premier parc est justifiée par le transfert (sauf justification déjà saisie)
      must(await sb.from("stays").update({ justif_type: "Transfert", justif_status: "justifiee", justif_by: `Transfert confirmé vers ${nm(key.to_parc_id)} — ${who.name}`, justif_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("vehicle_id", key.vehicle_id).eq("parc_id", key.from_parc_id).eq("exit_date", key.exit_date).eq("justif_status", "non_justifiee").is("deleted_at", null));
    }
    await audit(who, decision === "transfert" ? "transfert_confirme" : "transfert_ecarte", "vehicle", key.vehicle_id,
      decision === "transfert" ? `Transfert confirmé : ${nm(key.from_parc_id)} (sortie du ${key.exit_date}) → ${nm(key.to_parc_id)} (entrée du ${key.entry_date})` : `Pas un transfert : sortie de ${nm(key.from_parc_id)} le ${key.exit_date} et entrée à ${nm(key.to_parc_id)} le ${key.entry_date} sont deux mouvements distincts`);
    return { ok: true };
  },
  async transfer_undo(p, who) {
    adminOnly(who);
    const vid = Number(p.vehicle_id);
    const rows = must(await sb.from("stock_transfer_links").delete().eq("vehicle_id", vid).eq("from_parc_id", Number(p.depart_id)).eq("to_parc_id", Number(p.arrivee_id)).eq("entry_date", String(p.date_arrivee)).select("*")) as any[];
    for (const l of rows) {
      if (l.decision === "transfert") await sb.from("stays").update({ justif_type: null, justif_status: "non_justifiee", justif_by: null, justif_at: null, updated_at: new Date().toISOString() })
        .eq("vehicle_id", l.vehicle_id).eq("parc_id", l.from_parc_id).eq("exit_date", l.exit_date).like("justif_by", "Transfert confirmé%");
    }
    await audit(who, "transfert_annule", "vehicle", vid, "Confirmation de transfert annulée");
    return { ok: true, n: rows.length };
  },

  // ---- À régulariser (onglet de chaque parc) ----
  async regulariser(p) {
    if (!Number(p.parc_id)) throw new ApiError("PARC_MANQUANT");
    const s = await settingsMap();
    return must(await sb.rpc("stock_regulariser", { p_parc: Number(p.parc_id), p_ref: today(), p_duree: Number(s.duree_sejour) || 365, p_mmte: s.source_depot === "mmte" }));
  },


  // ---- Carte d'identité des parcs (modifiable par l'administrateur seulement) ----
  async parc_identity(p, who) {
    const id = Number(p.parc_id);
    if (!id) throw new ApiError("PARC_MANQUANT");
    const parc = must(await sb.from("parcs").select("id,name,type,zone,adresse,chef_parc_nom,chef_parc_tel,chef_trafic_nom,chef_trafic_tel,gps_lat,gps_lng,gps_at,gps_by,photo_path,identite_at,identite_by,contact_nom,contact_email,contact_tel,note").eq("id", id).maybeSingle()) as any;
    if (!parc) throw new ApiError("PARC_INCONNU", 404);
    if (!who.isAdmin && (await settingsCached()).identite_visible === "admin") return { hidden: true, parc: { id: parc.id, name: parc.name, type: parc.type, zone: parc.zone } };
    const [agr, rap] = await Promise.all([
      sb.from("parc_agrements").select("*").eq("parc_id", id).is("deleted_at", null).order("date_echeance", { ascending: false }).order("id", { ascending: false }),
      sb.from("parc_rapports").select("*").eq("parc_id", id).is("deleted_at", null).order("date_rapport", { ascending: false }).order("id", { ascending: false }),
    ]);
    return { parc, agrements: must(agr), rapports: must(rap) };
  },
  async parc_identity_save(p, who) {
    adminOnly(who);
    const id = Number(p.parc_id);
    if (!id) throw new ApiError("PARC_MANQUANT");
    const s = await settingsCached();
    const zones: string[] = Array.isArray(s.zones) ? s.zones : ["Sèkandji", "MIVVO", "RITIS"];
    const cut = (x: unknown, n: number) => (x == null || String(x).trim() === "" ? null : String(x).trim().slice(0, n));
    const f: any = {
      chef_parc_nom: cut(p.chef_parc_nom, 200), chef_parc_tel: cut(p.chef_parc_tel, 100),
      chef_trafic_nom: cut(p.chef_trafic_nom, 200), chef_trafic_tel: cut(p.chef_trafic_tel, 100),
      adresse: cut(p.adresse, 1000), zone: cut(p.zone, 100),
      identite_at: new Date().toISOString(), identite_by: who.name,
    };
    if (f.zone && !zones.includes(f.zone)) throw new ApiError("ZONE_INCONNUE");
    if (["parc", "divers", "ptu"].includes(p.type)) { f.type = p.type; if (p.type === "ptu") f.suivi_hebdo = false; }
    const before = must(await sb.from("parcs").select("name,type,zone,adresse,chef_parc_nom,chef_parc_tel,chef_trafic_nom,chef_trafic_tel").eq("id", id).maybeSingle()) as any;
    must(await sb.from("parcs").update(f).eq("id", id));
    await audit(who, "identite_parc", "parc", id, `Identité du parc ${before ? before.name : id} modifiée`, before, f);
    return { ok: true };
  },
  async parc_gps_set(p, who) {
    adminOnly(who);
    const id = Number(p.parc_id), lat = Number(p.lat), lng = Number(p.lng);
    if (!id) throw new ApiError("PARC_MANQUANT");
    const clear = p.clear === true;
    if (!clear && (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) throw new ApiError("POSITION_INVALIDE");
    must(await sb.from("parcs").update(clear ? { gps_lat: null, gps_lng: null, gps_at: null, gps_by: null } : { gps_lat: lat, gps_lng: lng, gps_at: new Date().toISOString(), gps_by: who.name }).eq("id", id));
    await audit(who, "identite_parc", "parc", id, clear ? "Localisation du parc effacée" : `Localisation du parc fixée : ${lat.toFixed(6)}, ${lng.toFixed(6)}${p.accuracy ? " (précision " + Math.round(Number(p.accuracy)) + " m)" : ""}`);
    return { ok: true };
  },
  async parc_photo_upload(p, who) {
    adminOnly(who);
    const id = Number(p.parc_id);
    if (!id) throw new ApiError("PARC_MANQUANT");
    const cur = must(await sb.from("parcs").select("name,photo_path").eq("id", id).maybeSingle()) as any;
    if (p.remove) {
      if (cur?.photo_path) await sb.storage.from("parcs").remove([cur.photo_path]);
      must(await sb.from("parcs").update({ photo_path: null }).eq("id", id));
      await audit(who, "identite_parc", "parc", id, `Photo de façade retirée (${cur?.name || id})`);
      return { ok: true };
    }
    const path = await parcsUpload(id, "facade", p.b64, p.name || "facade.jpg", p.type || "image/jpeg");
    must(await sb.from("parcs").update({ photo_path: path.path }).eq("id", id));
    if (cur?.photo_path) await sb.storage.from("parcs").remove([cur.photo_path]);
    await audit(who, "identite_parc", "parc", id, `Photo de façade ajoutée (${cur?.name || id})`);
    return { path: path.path };
  },
  async agrement_save(p, who) {
    adminOnly(who);
    const parc_id = Number(p.parc_id);
    if (!parc_id) throw new ApiError("PARC_MANQUANT");
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!iso.test(String(p.date_emission)) || !iso.test(String(p.date_echeance))) throw new ApiError("DATES_AGREMENT");
    if (String(p.date_echeance) < String(p.date_emission)) throw new ApiError("DATES_AGREMENT");
    const f: any = { parc_id, numero: p.numero ? String(p.numero).trim().slice(0, 100) : null, date_emission: p.date_emission, date_echeance: p.date_echeance, note: p.note ? String(p.note).slice(0, 1000) : null };
    if (p.b64) { const u = await parcsUpload(parc_id, "agrement", p.b64, p.file_name || "agrement", p.file_type || ""); Object.assign(f, { file_path: u.path, file_name: u.name, file_type: u.type, file_size: u.size }); }
    const nm = ((must(await sb.from("parcs").select("name").eq("id", parc_id).maybeSingle()) as any) || {}).name || parc_id;
    if (p.id) {
      const before = must(await sb.from("parc_agrements").select("*").eq("id", Number(p.id)).maybeSingle()) as any;
      must(await sb.from("parc_agrements").update({ ...f, updated_by: who.name, updated_at: new Date().toISOString() }).eq("id", Number(p.id)));
      if (f.file_path && before?.file_path) await sb.storage.from("parcs").remove([before.file_path]);
      await audit(who, "agrement", "parc", parc_id, `Agrément ${f.numero || ""} du parc ${nm} modifié (échéance ${f.date_echeance})`, before, f);
      return { id: p.id };
    }
    const r = must(await sb.from("parc_agrements").insert({ ...f, created_by: who.name }).select("id").single()) as any;
    await audit(who, "agrement", "parc", parc_id, `Agrément ${f.numero || ""} du parc ${nm} ajouté : du ${f.date_emission} au ${f.date_echeance}`);
    return r;
  },
  async agrement_delete(p, who) {
    adminOnly(who);
    const a = must(await sb.from("parc_agrements").update({ deleted_at: new Date().toISOString(), updated_by: who.name }).eq("id", Number(p.id)).select("parc_id,numero")) as any[];
    await audit(who, "suppression", "parc", a[0]?.parc_id, `Agrément ${a[0]?.numero || ""} retiré`);
    return { ok: true };
  },
  async rapport_add(p, who) {
    adminOnly(who);
    const parc_id = Number(p.parc_id);
    if (!parc_id) throw new ApiError("PARC_MANQUANT");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date_rapport))) throw new ApiError("DATE_RAPPORT");
    if (!p.b64) throw new ApiError("FICHIER_MANQUANT");
    const u = await parcsUpload(parc_id, "rapport", p.b64, p.file_name || "rapport", p.file_type || "");
    const r = must(await sb.from("parc_rapports").insert({ parc_id, date_rapport: p.date_rapport, type: p.type ? String(p.type).slice(0, 100) : null, commentaire: p.commentaire ? String(p.commentaire).slice(0, 2000) : null, file_path: u.path, file_name: u.name, file_type: u.type, file_size: u.size, created_by: who.name }).select("id").single()) as any;
    await audit(who, "rapport_inventaire", "parc", parc_id, `Rapport d'inventaire du ${p.date_rapport} joint : ${u.name}`);
    return r;
  },
  async rapport_delete(p, who) {
    adminOnly(who);
    const a = must(await sb.from("parc_rapports").update({ deleted_at: new Date().toISOString() }).eq("id", Number(p.id)).select("parc_id,file_name")) as any[];
    await audit(who, "suppression", "parc", a[0]?.parc_id, `Rapport d'inventaire retiré : ${a[0]?.file_name || ""}`);
    return { ok: true };
  },
  // Tous les agréments (écran « Agréments »)
  async agrements(_p, who) {
    if (!who.isAdmin && (await settingsCached()).identite_visible === "admin") throw new ApiError("RESERVE_ADMIN", 403);
    const [parcs, agr] = await Promise.all([
      sb.from("parcs").select("id,name,type,zone,active,contact_nom,contact_email,contact_tel,chef_parc_nom,chef_parc_tel").is("deleted_at", null).order("name"),
      sb.from("parc_agrements").select("*").is("deleted_at", null).order("date_echeance", { ascending: false }).order("id", { ascending: false }),
    ]);
    return { parcs: must(parcs), agrements: must(agr), today: today() };
  },

  // ---- Parcs tampon uniques (PTU) : stock reçu par manifeste ----
  async ptu_overview() {
    const [ptus, man] = await Promise.all([
      sb.from("parcs").select("id,name,zone").eq("type", "ptu").is("deleted_at", null).order("name"),
      sb.rpc("stock_ptu_manifestes", { p_ptu: null }),
    ]);
    return { ptus: must(ptus), manifestes: must(man), today: today() };
  },
  async ptu_ecarts(p) {
    return must(await sb.rpc("stock_ptu_ecarts", { p_manifeste: p.manifeste_id ? Number(p.manifeste_id) : null, p_ptu: p.ptu_id ? Number(p.ptu_id) : null }));
  },
  async ptu_vehicules(p) {
    return must(await sb.rpc("stock_ptu_vehicules", { p_manifeste: p.manifeste_id ? Number(p.manifeste_id) : null, p_ptu: p.ptu_id ? Number(p.ptu_id) : null }));
  },
  async ptu_manifest_add(p, who) {
    await can(who, "manifestes");
    const ptu = must(await sb.from("parcs").select("id,name,type").eq("id", Number(p.ptu_id)).maybeSingle()) as any;
    if (!ptu || ptu.type !== "ptu") throw new ApiError("PTU_INCONNU");
    const numero = String(p.numero || "").trim().toUpperCase().slice(0, 60);
    if (!numero) throw new ApiError("NUMERO_MANIFESTE");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date_arrivee))) throw new ApiError("DATE_ARRIVEE_MANQUANTE");
    const items = (Array.isArray(p.items) ? p.items : []).slice(0, 20000);
    if (!items.length) throw new ApiError("AUCUN_CHASSIS");
    const navire = p.navire ? String(p.navire).trim().slice(0, 120) : "";
    // 6.17 : la fiche du manifeste est créée d'abord ; deux envois simultanés du même numéro ne passent plus tous les deux,
    // et si l'enregistrement des véhicules échoue, la fiche est retirée (pas de véhicules sans manifeste)
    const m = must(await sb.from("ptu_manifestes").insert({ ptu_id: ptu.id, numero, navire: navire || null, date_arrivee: p.date_arrivee, file_name: p.file_name || null, nb: items.length, comment: p.comment || null, created_by: who.name }).select("id").single()) as any;
    if (!p.force) {
      const dup = must(await sb.from("ptu_manifestes").select("id").eq("ptu_id", ptu.id).eq("numero", numero).is("cancelled_at", null).neq("id", m.id).lt("id", m.id).limit(1)) as any[];
      if (dup.length) { await sb.from("ptu_manifestes").delete().eq("id", m.id); throw new ApiError("MANIFESTE_DEJA_IMPORTE"); }
    }
    const its = items.map((it: any) => ({ ...it, manifeste: it.manifeste || numero, navire: it.navire || navire, date_arrivee: it.date_arrivee || p.date_arrivee }));
    let r: any;
    try {
      r = must(await sb.rpc("stock_add_moves", { p: { parc_name: ptu.name, kind: "entree", date: p.date_arrivee, motif: `Manifeste ${numero}`, source: "manifeste", file_name: p.file_name || null, items: its, by_uid: who.uid, by_name: who.name } }));
    } catch (e) { await sb.from("ptu_manifestes").delete().eq("id", m.id); throw e; }
    must(await sb.from("ptu_manifestes").update({ nb: Number(r.total) || items.length, batch_id: r.batch_id }).eq("id", m.id));
    await audit(who, "manifeste_ptu", "parc", ptu.id, `${ptu.name} — manifeste ${numero}${navire ? " (" + navire + ")" : ""} du ${p.date_arrivee} : ${r.ok} véhicule(s) enregistré(s) sur ${r.total}`);
    return { ...r, manifeste_id: m.id };
  },
  async ptu_manifest_cancel(p, who) {
    adminOnly(who);
    const m = must(await sb.from("ptu_manifestes").select("*").eq("id", Number(p.id)).maybeSingle()) as any;
    if (!m || m.cancelled_at) throw new ApiError("MANIFESTE_INTROUVABLE");
    const ids = (must(await sb.from("stock_moves").select("id").or(`batch_id.eq.${Number(m.batch_id) || 0},ptu_manifeste_id.eq.${m.id}`).is("cancelled_at", null)) as any[]).map((x) => x.id);
    if (ids.length) must(await sb.rpc("stock_cancel_moves", { p_ids: ids, p_reason: String(p.reason || "Manifeste annulé"), p_by: who.name, p_restore: false }));
    must(await sb.from("ptu_manifestes").update({ cancelled_at: new Date().toISOString(), cancelled_by: who.name }).eq("id", m.id));
    await audit(who, "manifeste_ptu_annule", "parc", m.ptu_id, `Manifeste ${m.numero} annulé : ${p.reason || ""}`);
    return { ok: true };
  },
  async ptu_enlevement(p, who) {
    await can(who, "enlevement");
    const ptu = must(await sb.from("parcs").select("id,name,type").eq("id", Number(p.ptu_id)).maybeSingle()) as any;
    if (!ptu || ptu.type !== "ptu") throw new ApiError("PTU_INCONNU");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date))) throw new ApiError("DATE_MOUVEMENT_MANQUANTE");
    const items = (Array.isArray(p.items) ? p.items : []).slice(0, 5000);
    if (!items.length) throw new ApiError("AUCUN_CHASSIS");
    const r: any = must(await sb.rpc("stock_add_moves", { p: { parc_name: ptu.name, kind: "sortie", date: p.date, motif: p.motif || "Enlèvement direct au PTU", justif_type: "Enlèvement direct", justif_numero: p.justif_numero || null, justif_date: p.justif_date || null, justif_bureau: p.justif_bureau || null, source: "saisie", items, by_uid: who.uid, by_name: who.name } }));
    await audit(who, "enlevement_direct", "parc", ptu.id, `${ptu.name} — enlèvement direct au ${p.date} : ${r.ok} véhicule(s) sur ${r.total}${p.justif_numero ? " — déclaration " + p.justif_numero : ""}`);
    return r;
  },

  // ---- Suivis personnels (n'altèrent jamais le stock) ----
  async suivis_list(_p, who) {
    const sv = must(await sb.from("stock_suivis").select("id,vehicle_id,liste,created_at").eq("owner_uid", who.uid).order("created_at", { ascending: false }).limit(3000)) as any[];
    const vu = (must(await sb.from("stock_suivi_vu").select("vu_at").eq("owner_uid", who.uid).maybeSingle()) as any)?.vu_at || null;
    const ids = [...new Set(sv.map((x) => x.vehicle_id))];
    let vehicles: any[] = [], stays: any[] = [];
    for (let i = 0; i < ids.length; i += 300) {
      const part = ids.slice(i, i + 300);
      const [v, s] = await Promise.all([
        sb.from("vehicles").select("id,chassis,marque,modele,annee,navire,manifeste,bl,date_arrivee,mmte_depot_date,current_parc_id,deleted_at").in("id", part),
        sb.from("stays").select("id,vehicle_id,parc_id,entry_date,entry_kind,from_parc_id,exit_date,exit_kind,to_parc_id,justif_status,created_at,updated_at").in("vehicle_id", part).is("deleted_at", null).order("entry_date"),
      ]);
      vehicles = vehicles.concat(must(v) as any[]); stays = stays.concat(must(s) as any[]);
    }
    const parcs = must(await sb.from("parcs").select("id,name,type"));
    return { suivis: sv, vehicles, stays, parcs, vu_at: vu, now: new Date().toISOString(), today: today() };
  },
  async suivi_add(p, who) {
    const liste = String(p.liste || "Mes véhicules").trim().slice(0, 80) || "Mes véhicules";
    let ids: number[] = (Array.isArray(p.vehicle_ids) ? p.vehicle_ids : []).map(Number).filter(Boolean);
    let inconnus: string[] = [];
    const list = [...new Set((Array.isArray(p.chassis) ? p.chassis : []).map((c: string) => String(c).toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter((c: string) => c.length >= 4))].slice(0, 3000) as string[];
    if (list.length) {
      const found: any[] = [];
      for (let i = 0; i < list.length; i += 500) found.push(...(must(await sb.from("vehicles").select("id,chassis").in("chassis", list.slice(i, i + 500)).is("deleted_at", null)) as any[]));
      ids = ids.concat(found.map((f) => f.id));
      const got = new Set(found.map((f) => f.chassis));
      inconnus = list.filter((c) => !got.has(c));
    }
    ids = [...new Set(ids)];
    if (ids.length) must(await sb.from("stock_suivis").upsert(ids.map((vehicle_id) => ({ owner_uid: who.uid, vehicle_id, liste })), { onConflict: "owner_uid,vehicle_id,liste", ignoreDuplicates: true }));
    const vu = must(await sb.from("stock_suivi_vu").select("owner_uid").eq("owner_uid", who.uid).maybeSingle());
    if (!vu) await sb.from("stock_suivi_vu").insert({ owner_uid: who.uid });
    return { ok: ids.length, inconnus };
  },
  async suivi_remove(p, who) {
    let q = sb.from("stock_suivis").delete().eq("owner_uid", who.uid);
    if (Array.isArray(p.ids) && p.ids.length) q = q.in("id", p.ids.map(Number));
    else if (p.vehicle_id) q = q.eq("vehicle_id", Number(p.vehicle_id));
    else if (p.liste) q = q.eq("liste", String(p.liste));
    else throw new ApiError("DONNEES_INCOMPLETES");
    must(await q);
    return { ok: true };
  },
  async suivi_vu(_p, who) {
    must(await sb.from("stock_suivi_vu").upsert({ owner_uid: who.uid, vu_at: new Date().toISOString() }, { onConflict: "owner_uid" }));
    return { ok: true };
  },


  // ---- Recherche technique ----
  async specs_enrich(p, who) {
    agentOnly(who);
    const r = await specsEnrich(Math.min(Number(p.max) || 200, 400));
    await cacheVider("specs:");
    return r;
  },
  async specs_overview() {
    return await cached("specs:overview", 6 * 3600, async () => must(await sb.rpc("stock_specs_overview")));
  },
  async specs_search(p) {
    // 6.44.3 : une seule requête côté base (stock_specs_search) au lieu de pages triées une à une
    const arr = (x: unknown) => (Array.isArray(x) ? x.filter((y) => y != null && y !== "") : []);
    const q: Record<string, unknown> = {};
    for (const k of ["pays", "marques", "types", "carrosseries", "energies", "cylindres", "transmissions"]) q[k] = arr(p[k]).map(String);
    for (const k of ["modele", "annee_min", "annee_max", "cyl_min", "cyl_max", "hp_min", "hp_max", "parc_id", "statut", "depot_from", "depot_to"]) if (p[k] != null && p[k] !== "") q[k] = String(p[k]).replace(/[%_]/g, " ").trim();
    return must(await sb.rpc("stock_specs_search", { p: q })) || [];
  },

  // ---- Entrées et sorties saisies (une par une ou par fichier) ----
  async moves_preview(p, who) {
    agentOnly(who);
    const list = (Array.isArray(p.chassis) ? p.chassis : []).map((c: string) => String(c).toUpperCase().replace(/[\s\-\.\/_*]/g, "")).filter(Boolean).slice(0, 20000);
    return must(await sb.rpc("stock_moves_preview", { p_parc_name: String(p.parc_name || ""), p_chassis: list }));
  },
  async moves_add(p, who) {
    await can(who, "saisir");
    if (!p.parc_name) throw new ApiError("PARC_MANQUANT");
    if (!Array.isArray(p.items) || !p.items.length) throw new ApiError("AUCUN_CHASSIS");
    const payload = pick(p, ["parc_name", "kind", "date", "motif", "justif_type", "justif_numero", "justif_date", "justif_bureau", "source", "file_name"]);
    const r: any = must(await sb.rpc("stock_add_moves", { p: { ...payload, items: p.items.slice(0, 20000), by_uid: who.uid, by_name: who.name } }));
    await audit(who, p.kind === "entree" ? "saisie_entree" : "saisie_sortie", "parc", r.parc_id,
      `${String(p.parc_name).toUpperCase()} — ${p.kind === "entree" ? "entrées" : "sorties"} saisies au ${p.date}${p.file_name ? " (fichier " + p.file_name + ")" : ""} : ${r.ok} enregistrée(s) sur ${r.total}`);
    if (r.details && r.details.length <= 200) await auditMany(who, r.details.filter((d: any) => d.result === "ok" || d.result === "ok_transfert").map((d: any) => ({ action: p.kind === "entree" ? "saisie_entree" : "saisie_sortie", entity: "vehicle_chassis", entity_id: d.chassis, detail: `${p.kind === "entree" ? "Entrée" : "Sortie"} saisie au ${d.date} — ${String(p.parc_name).toUpperCase()}` })));
    return r;
  },
  async moves_list(p) {
    let q = sb.from("stock_moves").select("id,parc_id,kind,move_date,motif,justif_type,justif_numero,source,file_name,batch_id,result,created_by_uid,created_by_name,created_at,cancelled_at,cancelled_by,cancel_reason,vehicles(chassis,marque,modele),parcs(name)");
    if (p.parc_id) q = q.eq("parc_id", Number(p.parc_id));
    if (p.from) q = q.gte("move_date", p.from);
    if (p.to) q = q.lte("move_date", p.to);
    return must(await q.order("move_date", { ascending: false }).order("id", { ascending: false }).limit(Math.min(Number(p.limit) || 2000, 5000)));
  },
  async moves_cancel(p, who) {
    await can(who, "saisir");
    const ids: number[] = (p.ids || []).map(Number).filter(Boolean);
    if (!ids.length) throw new ApiError("AUCUN_CHASSIS");
    if (p.restore) adminOnly(who);
    else {
      if (!p.reason) throw new ApiError("MOTIF_OBLIGATOIRE");
      if (!who.isAdmin) {
        const own = must(await sb.from("stock_moves").select("id").in("id", ids).eq("created_by_uid", who.uid)) as any[];
        if (own.length !== ids.length) throw new ApiError("RESERVE_ADMIN", 403);
      }
    }
    must(await sb.rpc("stock_cancel_moves", { p_ids: ids, p_reason: String(p.reason || ""), p_by: who.name, p_restore: !!p.restore }));
    await audit(who, p.restore ? "saisie_retablie" : "saisie_annulee", "moves", ids.join(","), p.restore ? `${ids.length} saisie(s) rétablie(s)` : `${ids.length} saisie(s) annulée(s) : ${p.reason}`);
    return { ok: true };
  },

  async log_error(p, who) {
    const cut = (x: unknown, n: number) => (x == null ? null : String(x).slice(0, n));
    const list = (Array.isArray(p.errors) ? p.errors : [p]).slice(0, 20);
    if (list.length) await sb.from("client_errors").insert(list.map((e: any) => ({
      uid: who.uid, name: who.name, app_version: cut(e.app_version, 20), kind: cut(e.kind, 40),
      message: cut(e.message, 1000), stack: cut(e.stack, 4000), url: cut(e.url, 300), ua: cut(e.ua, 300),
    })));
    return { ok: true };
  },
  async errors_list(p, who) {
    adminOnly(who);
    return must(await sb.from("client_errors").select("*").order("at", { ascending: false }).limit(Math.min(Number(p.limit) || 200, 1000)));
  },
  async errors_purge(_p, who) {
    adminOnly(who);
    must(await sb.from("client_errors").delete().gte("id", 0));
    await audit(who, "suppression", "erreurs", null, "Journal des erreurs vidé");
    return { ok: true };
  },
  async purge(p, who) {
    adminOnly(who);
    const table = ({ vehicle: "vehicles", stay: "stays", parc: "parcs" } as any)[p.entity];
    if (!table) throw new ApiError("TYPE_INCONNU");
    must(await sb.from(table).delete().eq("id", Number(p.id)).not("deleted_at", "is", null));
    await audit(who, "suppression_definitive", p.entity, p.id, "Supprimé définitivement de la corbeille");
    return { ok: true };
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // Le corps est envoyé en text/plain pour éviter la requête OPTIONS (gain d'un aller-retour)
    const body = await req.text().then((t) => (t ? JSON.parse(t) : {})).catch(() => ({}));
    // Tâche de nuit (pg_cron) : reprise du décodage des châssis, protégée par une clé privée gardée dans la base
    if (body.action === "specs_cron") {
      const k = (must(await sb.from("stock_secrets").select("value").eq("key", "cron").maybeSingle()) as any)?.value;
      if (!k || body.key !== k) throw new ApiError("NON_AUTORISE", 403);
      return json({ ok: true, data: await specsEnrich(300) });
    }
    const a = String(body.action || "");
    // 6.26 : poste synchroniseur (extension 1.6) : clé propre au poste, limitée aux actions de synchronisation
    if (body.sync_key) {
      const sw = await identifySync(String(body.sync_key));
      if (!SYNC_ACTIONS.has(a)) throw new ApiError("NON_AUTORISE", 403);
      return json({ ok: true, data: await actions[a](body.params || {}, sw) });
    }
    const who = await identify(req, body.token);
    const fn = Object.hasOwn(actions, a) ? actions[a] : null;
    if (!fn) throw new ApiError("ACTION_INCONNUE");
    const data = await fn(body.params || {}, who);
    return json({ ok: true, data });
  } catch (e) {
    const err = e as ApiError;
    console.error(err?.message || e);
    // 6.17 : seuls les codes métier (ex. IMPORT_ANTERIEUR:2026-11-02) sont renvoyés ; les messages internes restent dans le journal
    const code = String(err?.code || err?.message || "");
    const safe = /^[A-Z][A-Z0-9_]{2,}(:[\w.:-]{0,40})?$/.test(code) ? code : "ERREUR_SERVEUR";
    return json({ ok: false, error: safe }, err?.status || 500);
  }
});
