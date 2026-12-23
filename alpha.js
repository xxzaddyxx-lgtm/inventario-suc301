/* ALPHA.JS · ALPHA 1.8.2 · No editar: se genera desde build/alpha_core.js + build/alpha.src.js */
/* ALPHA CORE · Reglas compartidas entre el servidor (Apps Script) y la app (PWA).
 * build.py copia este archivo idéntico a apps-script/AlphaCore.gs y a pwa/alpha.js.
 * Sin acceso a pantalla ni a Sheets: solo cálculos a partir de los datos. */
const AlphaCore = (function () {
  const DAY = 86400000;
  const DEFAULTS = { motiveLimit: 5, warnDays: 10, staleDays: 15, autoWeight: 60, surtidoDays: 4, countWeight: 40, deadlineHour: 8 };
  const FAULTS = ['MAL ACOMODO', 'MAL PRECIADO', 'SIN ETIQUETAS', 'ROLLOS ROTOS', 'PIEZAS POR EMPATAR'];   // [ALPHA 1.3] SIN SURTIR es automática
  const MOTIVES = ['ERROR DE CONTEO ANTERIOR', 'MERCANCÍA DAÑADA', 'FALTANTE / NO SE ENCONTRÓ', 'SE PASÓ A OTRO MUEBLE', 'OTRO'];
  const CRITERIA = [['acomodo', 'ACOMODO'], ['limpieza', 'LIMPIEZA'], ['etiquetas', 'ETIQUETAS'], ['exhibicion', 'EXHIBICIÓN COMPLETA']];
  const SIN_SURTIR = 'SIN SURTIR';
  const U = v => String(v == null ? '' : v).trim().toUpperCase();
  const N = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  const THEMES = ['auto', 'off', 'navidad', 'patrias', 'muertos', 'valentin', 'madres', 'carnaval'];
  /** Domingo de Pascua (calendario gregoriano). */
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(y, mo - 1, da));
  }
  /** Temporada según la fecha (y, m 1-12, d). Carnaval de La Paz: del jueves al martes antes del Miércoles de Ceniza. */
  function season(y, m, d) {
    const md = m * 100 + d;
    if (md >= 1201 || md <= 106) return 'navidad';
    const t = Date.UTC(y, m - 1, d), ash = easter(y).getTime() - 46 * 864e5;
    if (t >= ash - 6 * 864e5 && t < ash) return 'carnaval';
    if (md >= 207 && md <= 214) return 'valentin';
    if (md >= 501 && md <= 510) return 'madres';
    if (md >= 901 && md <= 930) return 'patrias';
    if ((md >= 1025 && md <= 1031) || (md >= 1101 && md <= 1103)) return 'muertos';
    return '';
  }
  function config(settingsAlpha) {
    const s = settingsAlpha || {};
    const c = {
      motiveLimit: Math.max(0, Math.round(N(s.motiveLimit, DEFAULTS.motiveLimit))),
      staleDays: Math.max(1, Math.round(N(s.staleDays, DEFAULTS.staleDays))),
      autoWeight: Math.min(100, Math.max(0, Math.round(N(s.autoWeight, DEFAULTS.autoWeight)))),
      surtidoDays: Math.min(30, Math.max(1, Math.round(N(s.surtidoDays, DEFAULTS.surtidoDays)))),
      countWeight: Math.min(100, Math.max(0, Math.round(N(s.countWeight, DEFAULTS.countWeight))))
    };
    const fl = Array.isArray(s.faults) ? s.faults.map(U).filter(Boolean) : FAULTS.slice();
    if (Array.isArray(s.faults) && !s.faultsV162 && fl.indexOf('PIEZAS POR EMPATAR') < 0) fl.push('PIEZAS POR EMPATAR');   // [ALPHA 1.6.2] se agrega a listas ya guardadas
    c.faults = fl.filter((x, i) => fl.indexOf(x) === i && x !== SIN_SURTIR);
    c.faultsV162 = true;   // la lista que sale de aquí ya trae la migración; si el admin quita PIEZAS POR EMPATAR, no regresa
    c.warnDays = Math.min(c.staleDays, Math.max(0, Math.round(N(s.warnDays, Math.round(c.staleDays * 2 / 3)))));
    c.theme = THEMES.indexOf(String(s.theme || '')) >= 0 ? String(s.theme) : 'auto';   // [ALPHA 1.4.2] tema de temporada
    return c;
  }

  /* ----------------------------------- semáforo ----------------------------------- */
  const minOf = p => (Number.isFinite(Number(p.min)) ? Number(p.min) : Number(p.goal || 0));
  const maxOf = p => (Number.isFinite(Number(p.max)) ? Number(p.max) : Number(p.goal || 0));
  const target = p => Math.max(Number(p.goal || 0), minOf(p));
  function light(p) {
    const f = Number(p.floor || 0), w = Number(p.warehouse || 0);
    if (f < minOf(p) && w === 0) return 'black';
    if (f < minOf(p) && w > 0) return 'red';
    if (f > maxOf(p)) return 'yellow';
    return 'green';
  }

  /* ------------------------------------ muebles ------------------------------------ */
  /** Todos los muebles (layouts) de lotes activos: [{ id, name, lotId, lotName, dept, owner, ownerName, items }]. */
  function muebles(lots) {
    const out = [], seen = {};
    (lots || []).forEach(l => {
      if (!l || l.active === false) return;
      (l.layouts || []).forEach(ly => {
        if (!ly || !ly.id || seen[ly.id]) return;   // un mueble compartido se cuenta una sola vez
        seen[ly.id] = true;
        out.push({ id: String(ly.id), name: U(ly.name), lotId: l.id, lotName: U(l.name), dept: U(l.dept), owner: ly.owner ? String(ly.owner) : '',
          ownerName: U(ly.ownerName || ''), items: Array.isArray(ly.items) ? ly.items : [] });
      });
    });
    return out;
  }

  /** Fecha (ms) del último conteo COMPLETADO de cada mueble. */
  function lastCounts(counts) {
    const m = {};
    (counts || []).forEach(c => {
      if (!c || U(c.status) !== 'COMPLETADO' || !c.layoutId) return;
      const t = Date.parse(c.closed || c.created || '') || 0;
      const k = String(c.layoutId);
      if (t > (m[k] || 0)) m[k] = t;
    });
    return m;
  }

  /** Días completos desde el último conteo (null si nunca se ha contado). */
  function daysSince(t, now) {
    if (!t) return null;
    return Math.max(0, Math.floor(((now || Date.now()) - t) / DAY));
  }

  function staleLevel(days, cfg) {
    if (days === null) return 'red';
    if (days > cfg.staleDays) return 'red';
    if (days > cfg.warnDays) return 'yellow';
    return 'green';
  }

  /** Renglones a bajar de bodega de un mueble, en orden de posición. */
  function toBring(mueble, productsBySku) {
    const seen = {};
    return mueble.items.slice().sort((a, b) => N(a.pos, 0) - N(b.pos, 0)).map(it => {
      const sku = U(it.sku);
      const p = productsBySku[sku];
      if (!p || p.active === false || seen[sku]) return null;
      if (light(p) !== 'red') return null;
      seen[sku] = true;
      const qty = Math.max(0, Math.min(target(p) - Number(p.floor || 0), Number(p.warehouse || 0)));
      return qty > 0 ? { pos: it.pos, sku, name: U(p.name || it.name), floor: Number(p.floor || 0), min: minOf(p), warehouse: Number(p.warehouse || 0), qty } : null;
    }).filter(Boolean);
  }

  function bySku(products) {
    const m = {};
    (products || []).forEach(p => { if (p && p.sku) m[U(p.sku)] = p; });
    return m;
  }

  /* ----------------------------------- semanas ----------------------------------- */
  /** Lunes (AAAA-MM-DD) de la semana de la fecha dada, en la hora local del equipo que calcula. */
  function weekOf(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dow = (x.getDay() + 6) % 7; // lunes = 0
    x.setDate(x.getDate() - dow);
    return ymd(x);
  }
  function ymd(x) { return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); }
  function addDays(week, n) { const p = week.split('-').map(Number); const x = new Date(p[0], p[1] - 1, p[2] + n); return ymd(x); }

  /* ----------------------------------- puntaje ----------------------------------- */
  function evalPct(ev) {
    if (!ev || !ev.scores) return null;
    const vals = CRITERIA.map(c => N(ev.scores[c[0]], 0)).filter(v => v >= 1 && v <= 5);
    if (!vals.length) return null;
    return Math.round(vals.reduce((a, b) => a + (b - 1) / 4 * 100, 0) / vals.length);
  }

  /**
   * Puntaje de orden de cada responsable para una semana.
   * data = { lots, counts, products, evaluations, settings }, week = 'AAAA-MM-DD' (lunes).
   * Automático: promedio de muebles contados a tiempo, posiciones en VERDE y posiciones sin aviso de bajar (no ROJO).
   * Evaluación: promedio de las evaluaciones del ADMIN de esa semana. Sin evaluación → 100 % automático.
   */
  function scores(data, week, now) {
    const cfg = config(data.settings);
    const prods = bySku(data.products);
    const last = lastCounts(data.counts);
    const evs = {};
    Object.keys(data.evaluations || {}).forEach(k => { const e = data.evaluations[k]; if (e && e.week === week) evs[String(e.layoutId)] = e; });
    const byOwner = {};
    muebles(data.lots).forEach(m => { if (m.owner) (byOwner[m.owner] = byOwner[m.owner] || { name: m.ownerName, list: [] }).list.push(m); });
    return Object.keys(byOwner).map(uid => {
      const o = byOwner[uid];
      let onTime = 0, items = 0, green = 0, red = 0, bring = 0;
      const evList = [];
      o.list.forEach(m => {
        const d = daysSince(last[m.id], now);
        if (d !== null && d <= cfg.staleDays) onTime++;
        const seen = {};
        m.items.forEach(it => {
          const p = prods[U(it.sku)];
          if (!p || p.active === false || seen[U(it.sku)]) return;
          seen[U(it.sku)] = true; items++;
          const l = light(p);
          if (l === 'green') green++;
          if (l === 'red') red++;
        });
        bring += toBring(m, prods).length;
        const pe = evalPct(evs[m.id]);
        if (pe !== null) evList.push(pe);
      });
      const pCount = o.list.length ? onTime / o.list.length * 100 : 0;
      const pGreen = items ? green / items * 100 : 100;
      const pAlerts = items ? (items - red) / items * 100 : 100;
      const auto = Math.round((pCount + pGreen + pAlerts) / 3);
      const evalScore = evList.length ? Math.round(evList.reduce((a, b) => a + b, 0) / evList.length) : null;
      const total = evalScore === null ? auto : Math.round(auto * cfg.autoWeight / 100 + evalScore * (100 - cfg.autoWeight) / 100);
      return { userId: uid, name: o.name, muebles: o.list.length, evaluated: evList.length, onTime, items, green, red, bring,
        pCount: Math.round(pCount), pGreen: Math.round(pGreen), pAlerts: Math.round(pAlerts), auto, evalScore, total, week };
    }).sort((a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name)));
  }

  /** Muebles con responsable que no tienen evaluación en la semana dada. */
  function pendingEvaluations(data, week) {
    const done = {};
    Object.keys(data.evaluations || {}).forEach(k => { const e = data.evaluations[k]; if (e && e.week === week) done[String(e.layoutId)] = true; });
    return muebles(data.lots).filter(m => m.owner && !done[m.id]);
  }


  /* ------------------------- [ALPHA 1.3] checklist cada 15 días y fallas ------------------------- */
  /**
   * En "evaluations" viven:
   *   CL|<ciclo>          { kind:'checklist', cycle, start, end, deadline, by, pending:[...], result:{ at, sinSurtir:[...], ok:n } }
   *   F|<ciclo>|<mueble>|<pos>  { kind:'falla', cycle, layoutId, pos, sku, faults:[...], owner, ownerName, by, at }
   * El ciclo en curso empieza cuando terminó el anterior: su id es 'C' + (ms del fin anterior, 0 la primera vez).
   */
  function cycles(evaluations) {
    const ended = [];
    Object.keys(evaluations || {}).forEach(k => { const e = evaluations[k]; if (e && e.kind === 'checklist' && e.end) ended.push(e); });
    ended.sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
    const last = ended[ended.length - 1];
    const start = last ? Date.parse(last.end) : 0;
    return { ended, current: 'C' + start, currentStart: start, last: last || null };
  }
  /** Fecha del fin + N días, a las 8:00 a.m. (miércoles + 4 = domingo 8:00 a.m.). */
  function deadlineOf(endMs, days, hour) {
    const d = new Date(endMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour == null ? DEFAULTS.deadlineHour : hour).getTime();
  }
  function faultsOf(evaluations, cycle) {
    const out = [];
    Object.keys(evaluations || {}).forEach(k => { const e = evaluations[k]; if (e && e.kind === 'falla' && e.cycle === cycle && (e.faults || []).length) out.push(e); });
    return out;
  }
  /** Artículos en ROJO (bajo el mínimo con bodega) de los muebles con responsable: lo que hay que surtir en el plazo. */
  function pendingSurtido(lots, products) {
    const P = bySku(products), out = [];
    muebles(lots).forEach(m => {
      if (!m.owner) return;
      toBring(m, P).forEach(r => out.push({ layoutId: m.id, mueble: m.name, dept: m.dept, lot: m.lotName, owner: m.owner, ownerName: m.ownerName,
        pos: r.pos, sku: r.sku, name: r.name, floor: r.floor, min: r.min, warehouse: r.warehouse, qty: r.qty }));
    });
    return out;
  }
  /**
   * Puntaje por responsable de un ciclo del checklist.
   * Contados a tiempo: muebles cuyo último conteo (al cierre o ahora) tiene ≤ staleDays días.
   * Puntaje = % de posiciones de sus muebles sin falla marcada ni SIN SURTIR (el conteo lo hace el ADMIN, no cuenta).
   */
  function cycleScores(data, cycle, now) {
    const cfg = config(data.settings);
    const ev = data.evaluations || {};
    const rec = ev['CL|' + cycle] || null;
    const at = rec && rec.end ? Date.parse(rec.end) : (now || Date.now());
    const prods = bySku(data.products);
    const last = {};
    (data.counts || []).forEach(c => {
      if (!c || U(c.status) !== 'COMPLETADO' || !c.layoutId) return;
      const t = Date.parse(c.closed || c.created || '') || 0;
      if (t <= at && t > (last[String(c.layoutId)] || 0)) last[String(c.layoutId)] = t;
    });
    const fl = {};
    faultsOf(ev, cycle).forEach(f => { const k = String(f.layoutId); (fl[k] = fl[k] || {})[String(f.pos)] = f; });
    const ss = {};
    ((rec && rec.result && rec.result.sinSurtir) || []).forEach(x => { const k = String(x.layoutId); (ss[k] = ss[k] || {})[String(x.pos)] = x; });
    const byOwner = {};
    muebles(data.lots).forEach(m => { if (m.owner) (byOwner[m.owner] = byOwner[m.owner] || { name: m.ownerName, list: [] }).list.push(m); });
    return Object.keys(byOwner).map(uid => {
      const o = byOwner[uid];
      let onTime = 0, positions = 0, manual = 0, sinSurtir = 0, faulted = 0;
      const detail = [], perMueble = [];
      o.list.forEach(m => {
        let mp = 0, mf = 0;
        const d = daysSince(last[m.id], at);
        if (d !== null && d <= cfg.staleDays) onTime++;
        m.items.forEach(it => {
          if (!it || !it.sku || /^PENDIENTE-/.test(U(it.sku))) return;
          const p = prods[U(it.sku)];
          if (p && p.active === false) return;
          positions++; mp++;
          const f = (fl[m.id] || {})[String(it.pos)], s = (ss[m.id] || {})[String(it.pos)];
          if (f) manual += f.faults.length;
          if (s) sinSurtir++;
          if (f || s) { faulted++; mf++; detail.push({ mueble: m.name, layoutId: m.id, pos: it.pos, sku: U(it.sku), name: U((p && p.name) || it.name || ''), faults: (f ? f.faults : []).concat(s ? [SIN_SURTIR] : []) }); }
        });
        perMueble.push({ layoutId: m.id, mueble: m.name, positions: mp, faulted: mf, pOk: mp ? Math.round((mp - mf) / mp * 100) : 100 });
      });
      const pCount = o.list.length ? Math.round(onTime / o.list.length * 100) : 0;
      const pOk = positions ? Math.round((positions - faulted) / positions * 100) : 100;
      const total = pOk;   // [ALPHA 1.3] el puntaje es solo por fallas de sus muebles (el conteo lo hace el ADMIN)
      return { userId: uid, name: o.name, muebles: o.list.length, onTime, pCount, positions, faulted, manual, sinSurtir, pOk, total, cycle, detail, perMueble };
    }).sort((a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name)));
  }

  /* ------------------------------- importación Excel ------------------------------- */
  /**
   * Lee el reporte de inventario de bodega por POSICIÓN (sin fila de títulos):
   * C = vendedor, D = fecha, G = SKU, H = lote, K = cantidad. Las demás columnas se ignoran.
   */
  const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E,
    0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
  /** [ALPHA 1.4] Repara texto con acentos/Ñ mal leídos ("ESPAÃ‘OL" → "ESPAÑOL"). Si no se puede, lo deja igual. */
  function fixText(v) {
    const s = String(v == null ? '' : v);
    if (!/[ÃÂ][\u0080-\u00BF\u2010-\u203A\u20AC\u2122\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC]/.test(s)) return s;
    const bytes = [];
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c < 0x100) bytes.push(c); else if (CP1252[c] !== undefined) bytes.push(CP1252[c]); else return s;
    }
    let out = '', i = 0;
    while (i < bytes.length) {
      const b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i++; continue; }
      const n = b >= 0xF0 ? 3 : b >= 0xE0 ? 2 : b >= 0xC0 ? 1 : -1;
      if (n < 0 || i + n > bytes.length - 1) return s;
      let cp = b & (0x3F >> n);
      for (let k = 1; k <= n; k++) { const cb = bytes[i + k]; if ((cb & 0xC0) !== 0x80) return s; cp = (cp << 6) | (cb & 0x3F); }
      out += String.fromCodePoint(cp); i += n + 1;
    }
    return out;
  }
  function parseWarehouseRows(aoa) {
    const rows = [];
    let vendor = '', date = '', skipped = 0;
    (aoa || []).forEach(r => {
      if (!Array.isArray(r)) return;
      const sku = U(r[6]).replace(/\s+/g, '');
      const raw = r[10];
      const qty = typeof raw === 'number' ? raw : Number(String(raw == null ? '' : raw).replace(/,/g, '').trim());
      if (!sku) return;
      if (!Number.isFinite(qty) || String(raw == null ? '' : raw).trim() === '') { skipped++; return; } // títulos u hojas vacías
      if (qty < 0 || Math.round(qty) !== qty) { skipped++; return; }
      if (!vendor && r[2] !== undefined && r[2] !== '') vendor = U(r[2]);
      if (!date && r[3] !== undefined && r[3] !== '') date = normDate(r[3]);
      rows.push({ sku, lot: U(fixText(r[7])), qty });
    });
    const merged = {};
    const order = [];
    rows.forEach(x => {
      if (!merged[x.sku]) { merged[x.sku] = { sku: x.sku, lot: x.lot, qty: 0, lines: 0 }; order.push(x.sku); }
      merged[x.sku].qty += x.qty; merged[x.sku].lines++;
    });
    return { rows: order.map(k => merged[k]), lines: rows.length, vendor, date, skipped };
  }

  function normDate(v) {
    if (v instanceof Date && !isNaN(v)) return ymd(v);
    if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * DAY)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const t = Date.parse(s);
    if (!isNaN(t)) { const d = new Date(t); return ymd(d); }
    return U(s);
  }

  /** Texto canónico del contenido (la huella se calcula con SHA-256 sobre este texto). */
  function canonical(parsed) {
    return (parsed.date || '') + '|' + parsed.rows.map(r => r.sku + ':' + r.qty).sort().join(';');
  }

  /* ------------------------------ ceros iniciales (ALPHA 1.2) ------------------------------ */
  // Excel guarda como número los códigos que solo tienen dígitos y les quita el 0 inicial
  // (0111000054064 → 111000054064). Se comparan los códigos sin ceros a la izquierda.
  const zeroKey = s => U(s).replace(/\s+/g, '').replace(/^0+/, '');   // para COMPARAR: sin espacios, mayúsculas, sin 0 a la izquierda
  function skuIndex(products) {
    const exact = {}, z = {};
    (products || []).forEach(p => {
      if (!p || !p.sku) return;
      const k = U(p.sku);
      exact[k] = p;
      (z[zeroKey(k)] = z[zeroKey(k)] || []).push(p);
    });
    return { exact, z };
  }
  /** { sku } si existe tal cual; { sku, from, corrected } si solo cambia por ceros iniciales;
   *  { sku: null, ambiguous: [...] } si hay varios posibles; { sku: null } si no existe. */
  function resolveSku(code, idx) {
    const c = U(code);
    if (!c) return { sku: null };
    if (idx.exact[c]) return { sku: c };
    let list = idx.z[zeroKey(c)] || [];
    const active = list.filter(p => p.active !== false);
    if (active.length) list = active;
    if (list.length === 1) return { sku: U(list[0].sku), from: c, corrected: true };
    if (list.length > 1) return { sku: null, ambiguous: list.map(p => U(p.sku)) };
    return { sku: null };
  }

  return { DEFAULTS, MOTIVES, zeroKey, skuIndex, resolveSku, CRITERIA, config, minOf, maxOf, target, light, muebles, lastCounts, daysSince, staleLevel, toBring, bySku,
    weekOf, addDays, ymd, evalPct, scores, pendingEvaluations, parseWarehouseRows, normDate, canonical,
    FAULTS, SIN_SURTIR, cycles, deadlineOf, faultsOf, pendingSurtido, cycleScores, fixText, THEMES, season, easter };
})();

/* =====================================================================================
 * ALPHA · Funciones nuevas sobre el sistema original (sin reemplazar nada).
 *  Bodega: importar Excel (sumar), conteo general, modo rápido con escáner, SKU no encontrados.
 *  Control: motivo en ajustes grandes, publicar cambios de Sheets, reporte semanal, rol SUPERVISOR.
 *  Piso: ficha del mueble con QR, días sin contar, "PARA CONTAR HOY", bajar mercancía y campana.
 *  Equipo: responsable por mueble, evaluación semanal (solo ADMIN), puntaje de orden y ranking.
 * Cada función original se envuelve (se llama a la original y se agrega lo nuevo).
 * ===================================================================================== */
const Alpha = (function () {
  const LABEL = 'ALPHA 1.8.2';
  const QR_PREFIX = 'SUC301-MUEBLE:';
  const C = AlphaCore;
  const st = {
    imp: null, impBusy: false, impDup: null, count: null, countFile: null, countSummary: null,
    unknown: null, quick: false, quickRef: '', quickList: [], bring: false, bringFilter: 'auto',
    nomove: {}, nomoveDays: 30, history: null, bellOpen: false, lastBell: -1, publish: null, loadedWh: 0
  };

  /* --------------------------------------- utilidades --------------------------------------- */
  const me = () => (typeof Sync !== 'undefined' ? Sync.currentUser() : null);
  const role = () => up((me() || {}).role || '');
  const isSup = () => role() === 'SUPERVISOR';
  const isAdm = () => role() === 'ADMIN';
  const cfg = () => C.config(db.alphaSettings || {});
  const data = () => ({ lots: db.lots || [], counts: db.counts || [], products: db.products || [], evaluations: db.evaluations || {}, settings: db.alphaSettings || {} });
  const thisWeek = () => C.weekOf(new Date());
  const lastWeek = () => C.addDays(thisWeek(), -7);
  const fmtDay = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
  const fmtWeek = w => { const e = C.addDays(w, 6); return w.slice(8, 10) + '/' + w.slice(5, 7) + ' AL ' + e.slice(8, 10) + '/' + e.slice(5, 7) + '/' + e.slice(0, 4); };
  const pill = (color, text) => `<span class="pill ${color}">${esc(text)}</span>`;
  const daysText = d => (d === null ? 'NUNCA CONTADO' : d === 0 ? 'CONTADO HOY' : d === 1 ? 'HACE 1 DÍA' : 'HACE ' + d + ' DÍAS');
  function online(msg) { if (navigator.onLine) return true; toast(msg || 'ESTA OPCIÓN NECESITA INTERNET.'); return false; }
  async function call(action, payload) { return Sync.api(action, payload || {}); }

  function allMuebles() { return C.muebles(db.lots); }
  function mineIds() { const u = me(); return u ? allMuebles().filter(m => m.owner === u.id).map(m => m.id) : []; }
  function findMueble(id) { const k = up(id); return allMuebles().find(m => up(m.id) === k) || null; }
  function findLayout(id) {
    const k = up(id);
    for (const l of db.lots || []) for (const ly of l.layouts || []) if (up(ly.id) === k) return { lot: l, layout: ly };
    return null;
  }
  function lastMap() { return C.lastCounts(db.counts); }
  function daysOf(id, last) { return C.daysSince((last || lastMap())[String(id)], Date.now()); }
  function bringFor(list) { const P = C.bySku(db.products); return list.map(m => ({ m, rows: C.toBring(m, P) })).filter(x => x.rows.length); }
  /** Muebles que "le tocan" a quien ve la pantalla: los suyos si tiene; si no, todos. */
  function scopeMuebles() { const mine = mineIds(); const all = allMuebles(); return mine.length && !isAdm() && !isSup() ? all.filter(m => mine.includes(m.id)) : all; }

  /* ---------------------------------- solo consulta (SUPERVISOR) ---------------------------------- */
  const RO_ALLOW = /setWhFilter|setReportFilter|setReportTab|setInvFilter|setResupplyFilter|export|download|selectDept|selectLot|selectLayout|go\(|checklistSearch|loadKardex|openPhysicalInventory|drawCount|toggleCameraScanner|stopCameraScanner|applyQuickScan|scanQuery|Alpha\.(open|close|print|bell|set|nomove|loadHistory|bringFilter|toggleBring|refresh|saveFault|faultBack|finishChecklist|evSet|nextMueble|showPhoto|photoClose|faultFromList|genSet|mvSet|checklistSearchInput|softRefresh|setAttn|notiEnable|lbl|tut|cgToggle|quick)|showCounts|closeSideMenu|logoutSession|syncNow/;
  function applyReadOnly() {
    if (!isSup() || db.loggedOut || document.body.classList.contains('login-mode')) return;
    document.querySelectorAll('#view button, #view input, #view select, #view textarea, #alphaModal button, #alphaModal input, #alphaModal select, #alphaModal textarea').forEach(el => {
      const h = [el.getAttribute('onclick'), el.getAttribute('onchange'), el.getAttribute('oninput'), el.getAttribute('onkeydown')].join(' ');
      if (RO_ALLOW.test(h) || el.dataset.ro === 'ok') return;
      if (el.id === 'quickScanInput') return;
      el.disabled = true; el.classList.add('ro-off'); el.title = 'SUPERVISOR: SOLO CONSULTA';
    });
  }

  /* ------------------------------------------ campana ------------------------------------------ */
  function bellItems() {
    const items = [];
    const scope = scopeMuebles();
    const bring = bringFor(scope);
    const pieces = bring.reduce((a, x) => a + x.rows.length, 0);
    if (pieces) items.push({ n: pieces, text: `${pieces} ARTÍCULO(S) POR BAJAR DE BODEGA${mineIds().length && !isAdm() && !isSup() ? ' EN TUS MUEBLES' : ''}`, act: "Alpha.openBring('auto')" });
    const last = lastMap();
    const late = scope.filter(m => { const d = daysOf(m.id, last); return C.staleLevel(d, cfg()) === 'red'; });
    if (late.length) items.push({ n: late.length, text: `${late.length} MUEBLE(S) ATRASADOS DE CONTEO (MÁS DE ${cfg().staleDays} DÍAS)`, act: "go('checklist')" });
    const ss = surtidoStatus();   // [ALPHA 1.3] plazo para surtir después del checklist
    if (ss && !ss.due) {
      const u = me();
      const mine = ss.still.filter(x => isEval() || (u && x.owner === u.id));
      if (mine.length) items.push({ n: 1, text: `${mine.length} ARTÍCULO(S) POR SURTIR A MÁS TARDAR EL ${fmtLastDay(ss.rec.deadline)} O CUENTAN COMO "SIN SURTIR"`, act: "go('evaluation')" });
    }
    const po = pendingOrders().length;   // [ALPHA 1.4.1]
    if (po) items.push({ n: po, text: `${po} RESURTIDO(S) PENDIENTE(S) POR SURTIR`, act: "go('resupply')" });
    return items;
  }
  function renderBell() {
    const host = document.querySelector('.topbar > div');
    if (!host) return;
    let b = document.getElementById('alphaBell');
    if (db.loggedOut || !Sync.hasSession() || Sync.needsFirstSync()) { if (b) b.remove(); return; }
    const items = bellItems();
    const bringN = items.length && items[0].act.includes('openBring') ? items[0].n : 0;
    if (st.lastBell >= 0 && bringN > st.lastBell) toast('NUEVO AVISO: HAY MERCANCÍA POR BAJAR DE BODEGA.');
    st.lastBell = bringN;
    if (!b) { b = document.createElement('div'); b.id = 'alphaBell'; b.className = 'alpha-bell-wrap'; host.appendChild(b); }
    const total = items.reduce((a, x) => a + x.n, 0);
    b.innerHTML = `<button type="button" class="alpha-bell ${total ? 'on' : ''}" onclick="Alpha.bellToggle()" aria-label="AVISOS">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>
      ${total ? `<span class="alpha-bell-n">${total > 99 ? '99+' : total}</span>` : ''}</button>
      ${st.bellOpen ? `<div class="alpha-bell-panel"><strong>AVISOS</strong>${items.length ? items.map(i => `<button type="button" class="alpha-bell-item" onclick="Alpha.bellToggle(false);${i.act}">${esc(i.text)}</button>`).join('') : '<div class="muted" style="padding:8px 0">SIN AVISOS. TODO AL DÍA.</div>'}
        <div style="margin-top:8px">${notiBlock()}</div>
        <div class="footnote">LOS AVISOS SE ACTUALIZAN AL MOMENTO MIENTRAS LA APP ESTÁ ABIERTA. SE CIERRAN SOLOS CUANDO EL ARTÍCULO VUELVE A VERDE.</div></div>` : ''}`;
  }
  function bellToggle(v) { st.bellOpen = v === undefined ? !st.bellOpen : !!v; renderBell(); }

  /* -------------------------------------------- QR -------------------------------------------- */
  function qrSvg(text, px) {
    const q = new QRCodeLib.QRCode(-1, QRCodeLib.ECL.M);
    q.addData(text); q.make();
    const n = q.getModuleCount(), m = 4, size = n + m * 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  function printHtml(html) {
    let el = document.getElementById('alphaPrint');
    if (!el) { el = document.createElement('div'); el.id = 'alphaPrint'; document.body.appendChild(el); }
    el.innerHTML = html;
    document.body.classList.add('alpha-printing');
    const done = () => { document.body.classList.remove('alpha-printing'); el.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1500); }, 60);
  }
  function printQr(id) {
    const m = findMueble(id);
    if (!m) return;
    printHtml(`<div class="alpha-qr-label">${qrSvg(QR_PREFIX + m.id, 260)}<h2>${esc(m.name)}</h2><div>${esc(m.dept)} · ${esc(m.lotName)}</div><small>INVENTARIO SUC. 301 · PARISINA LA PAZ · ESCANEA CON LA APP PARA ABRIR LA FICHA</small></div>`);
  }

  /* --------------------------------------- ventana (modal) --------------------------------------- */
  function modal(html) {
    let el = document.getElementById('alphaModal');
    if (!el) { el = document.createElement('div'); el.id = 'alphaModal'; el.className = 'alpha-modal'; document.body.appendChild(el); }
    el.innerHTML = `<div class="alpha-modal-box card">${html}</div>`;
    el.onclick = e => { if (e.target === el && !el.dataset.lock) close(); };
    el.classList.remove('hide');
    applyReadOnly();
  }
  function close() { const el = document.getElementById('alphaModal'); if (el) { el.classList.add('hide'); el.innerHTML = ''; delete el.dataset.lock; } st.ficha = null; }

  /* ------------------------------------- ficha del mueble ------------------------------------- */
  function openFicha(id) {
    const m = findMueble(id);
    if (!m) return toast('NO SE ENCONTRÓ ESE MUEBLE.');
    st.ficha = m.id;
    const c = cfg();
    const d = daysOf(m.id);
    const lvl = C.staleLevel(d, c);
    const rows = C.toBring(m, C.bySku(db.products));
    const wk = thisWeek(), ev = (db.evaluations || {})[m.id + '|' + wk], evPrev = (db.evaluations || {})[m.id + '|' + lastWeek()];
    const users = (db.users || []).filter(u => u.active !== false && u.role !== 'SUPERVISOR');
    const ownerSel = isAdm()
      ? `<select onchange="Alpha.setOwner('${esc(m.id)}',this.value)"><option value="">SIN RESPONSABLE</option>${users.map(u => `<option value="${esc(u.id)}" ${u.id === m.owner ? 'selected' : ''}>${esc(u.fullName)} (${esc(u.username)})</option>`).join('')}${m.owner && !users.some(u => u.id === m.owner) ? `<option value="${esc(m.owner)}" selected>${esc(m.ownerName)}</option>` : ''}</select>`
      : `<strong>${esc(m.ownerName || 'SIN RESPONSABLE')}</strong>`;
    modal(`<div class="alpha-ficha">
      <div class="alpha-ficha-head"><div><small>${esc(m.dept)} · ${esc(m.lotName)}</small><h2>${esc(m.name)}</h2></div><div class="alpha-ficha-qr">${qrSvg(QR_PREFIX + m.id, 104)}</div></div>
      <div class="formrow">
        <div class="field"><label>RESPONSABLE</label>${ownerSel}</div>
        <div class="field"><label>ÚLTIMO CONTEO</label><div>${pill(lvl, daysText(d))}</div></div>
        <div class="field"><label>POSICIONES</label><div><strong>${m.items.length}</strong>${(findLayout(m.id) || {}).layout && findLayout(m.id).layout.listOnly ? ' <span class="pill yellow">DE LISTA</span>' : ''}</div></div>
      </div>
      ${(() => { const L = (findLayout(m.id) || {}).layout || {}; return L.pdfVersion || L.pina ? `<div class="alpha-ficha-pina">${L.image ? `<img src="${esc(Sync.imgSrc(L.image))}" alt="LAYOUT">` : ''}<div><div class="field"><label>VERSIÓN DEL PDF</label><div>${esc(L.pdfVersion || '—')}</div></div><div class="field"><label>PIÑA EN LA SUCURSAL</label><div>${esc(L.pina || '—')}</div></div></div></div>` : ''; })()}
      <div class="actions"><button type="button" class="btn" onclick="Alpha.countMueble('${esc(m.id)}')">CONTAR</button>
        <button type="button" class="btn secondary" onclick="Alpha.openBring('${esc(m.id)}')">BAJAR MERCANCÍA (${rows.length})</button>
        <button type="button" class="btn secondary" onclick="Alpha.printQr('${esc(m.id)}')">IMPRIMIR QR</button>
        ${isAdm() ? `<button type="button" class="btn danger" onclick="Alpha.deleteMueble('${esc(m.id)}')">ELIMINAR MUEBLE</button>` : ''}
        <button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>
      <h3>PENDIENTES DE BAJAR (${rows.length})</h3>
      ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>POS.</th><th>SKU</th><th>DESCRIPCIÓN</th><th>PISO</th><th>BODEGA</th><th>A BAJAR</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(String(r.pos))}</td><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.floor}</td><td>${r.warehouse}</td><td><strong>${r.qty}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">NADA POR BAJAR: EL MUEBLE NO TIENE ARTÍCULOS EN ROJO.</div>'}
      <h3>FALLAS · CHECKLIST EN CURSO</h3>
      ${fichaFaults(m)}
    </div>`);
  }

  function evalBlock(m, ev, evPrev) {
    const show = (e, label) => e ? `<div class="notice">${esc(label)}: <strong>${C.evalPct(e)} / 100</strong> · ${C.CRITERIA.map(c => `${c[1]} ${e.scores[c[0]]}`).join(' · ')}${e.comment ? ' · "' + esc(e.comment) + '"' : ''} · ${esc(e.by || '')}${e.photo ? `<br><img class="alpha-eval-photo" src="${Sync.imgSrc(e.photo)}" alt="FOTO">` : ''}</div>` : '';
    if (!isAdm()) return show(ev, 'SEMANA ACTUAL') || show(evPrev, 'SEMANA PASADA') || '<div class="empty">SIN EVALUACIÓN ESTA SEMANA.</div>';
    const target = !evPrev && ev ? 'cur' : (!evPrev ? 'prev' : 'cur');
    return `${show(ev, 'SEMANA ACTUAL (' + fmtWeek(thisWeek()) + ')')}${show(evPrev, 'SEMANA PASADA (' + fmtWeek(lastWeek()) + ')')}
      <div class="alpha-eval card">
        <div class="field" style="margin-top:0"><label>SEMANA A EVALUAR</label><select id="evWeek"><option value="${thisWeek()}" ${target === 'cur' ? 'selected' : ''}>SEMANA ACTUAL · ${fmtWeek(thisWeek())}</option><option value="${lastWeek()}" ${target === 'prev' ? 'selected' : ''}>SEMANA PASADA · ${fmtWeek(lastWeek())}</option></select></div>
        <div class="alpha-eval-grid">${C.CRITERIA.map(c => `<div class="field"><label>${c[1]}</label><div class="alpha-stars" data-k="${c[0]}">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="${(ev && ev.scores[c[0]] >= n) ? 'on' : ''}" onclick="Alpha.star(this,${n})">${n}</button>`).join('')}</div></div>`).join('')}</div>
        <div class="field"><label>COMENTARIO (OPCIONAL)</label><input id="evComment" value="${esc(ev ? ev.comment || '' : '')}" placeholder="EJ. FALTAN ETIQUETAS EN LA REPISA 2"></div>
        <div class="field"><label>FOTO (OPCIONAL, SE GUARDA EN DRIVE)</label><input id="evPhoto" type="file" accept="image/*" capture="environment"></div>
        <button type="button" class="btn" onclick="Alpha.saveEval('${esc(m.id)}')">GUARDAR EVALUACIÓN</button>
        <div class="footnote">CALIFICA DE 1 A 5. SE PUEDE CORREGIR MIENTRAS LA SEMANA ESTÉ ABIERTA.</div>
      </div>`;
  }
  function star(btn, n) {
    const box = btn.parentElement;
    box.dataset.v = n;
    box.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i < n));
  }
  async function photoData(file) {
    if (!file) return '';
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 900 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.72);
  }
  async function saveEval(id) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR EVALÚA.');
    const m = findMueble(id);
    const week = document.getElementById('evWeek').value;
    if (![thisWeek(), lastWeek()].includes(week)) return toast('SOLO SE PUEDE EVALUAR LA SEMANA ACTUAL O LA PASADA.');
    const scores = {};
    let missing = false;
    document.querySelectorAll('#alphaModal .alpha-stars').forEach(b => {
      const prev = ((db.evaluations || {})[m.id + '|' + week] || {}).scores || {};
      const v = Number(b.dataset.v || prev[b.dataset.k] || 0);
      if (!v) missing = true; scores[b.dataset.k] = v;
    });
    if (missing) return toast('CALIFICA LOS 4 PUNTOS (1 A 5) ANTES DE GUARDAR.');
    let photo = '';
    try { photo = await photoData(document.getElementById('evPhoto').files[0]); } catch (e) { return toast('NO SE PUDO LEER LA FOTO.'); }
    const key = m.id + '|' + week;
    const prev = (db.evaluations || {})[key] || {};
    db.evaluations = db.evaluations || {};
    db.evaluations[key] = { layoutId: m.id, layoutName: m.name, lotId: m.lotId, owner: m.owner, ownerName: m.ownerName, week, scores,
      comment: up(document.getElementById('evComment').value), photo: photo || prev.photo || '', by: up(db.user), at: new Date().toISOString() };
    save(); toast('EVALUACIÓN GUARDADA: ' + C.evalPct(db.evaluations[key]) + ' / 100.'); openFicha(m.id); render();
  }
  function openEvalList() {
    const pend = C.pendingEvaluations(data(), lastWeek());
    const cur = C.pendingEvaluations(data(), thisWeek());
    const list = (arr) => arr.length ? `<div class="tablewrap"><table><thead><tr><th>MUEBLE</th><th>LOTE</th><th>RESPONSABLE</th><th></th></tr></thead><tbody>${arr.map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.lotName)}</td><td>${esc(m.ownerName)}</td><td><button type="button" class="btn small" onclick="Alpha.openFicha('${esc(m.id)}')">EVALUAR</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">COMPLETO.</div>';
    modal(`<h2>EVALUACIONES PENDIENTES</h2><h3>SEMANA PASADA · ${fmtWeek(lastWeek())} (${pend.length})</h3>${list(pend)}<h3>SEMANA ACTUAL · ${fmtWeek(thisWeek())} (${cur.length})</h3>${list(cur)}<div class="actions"><button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>`);
  }
  function setOwner(id, uid, quiet) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR ASIGNA RESPONSABLES.');
    const f = findLayout(id);
    if (!f) return;
    const u = (db.users || []).find(x => x.id === uid);
    f.layout.owner = uid || '';
    f.layout.ownerName = uid ? up(u ? u.fullName : f.layout.ownerName || '') : '';
    save(); toast(uid ? 'RESPONSABLE ASIGNADO: ' + f.layout.ownerName : 'MUEBLE SIN RESPONSABLE.');
    if (quiet) { const el = document.getElementById('ownCount'); if (el) el.textContent = allMuebles().filter(m => m.owner).length; return; }   // [ALPHA 1.3] sin redibujar
    if (st.ficha) openFicha(id); render();
  }
  function countMueble(id) {
    const f = findLayout(id);
    if (!f) return;
    close();
    selectedDept = up(f.lot.dept); selectedLotId = f.lot.id; selectedLayoutId = f.layout.id;
    go('checklist');
    if (!isSup()) startSelectedCount();
  }

  /* ------------------------------------ bajar mercancía ------------------------------------ */
  function openBring(filter) { close(); st.bring = true; st.bringFilter = filter || 'auto'; if (page !== 'resupply') go('resupply'); else render(); setTimeout(() => document.getElementById('alphaBring')?.scrollIntoView({ block: 'start' }), 50); }
  function bringList() {
    const f = st.bringFilter;
    const all = allMuebles();
    let list;
    if (f === 'auto') list = scopeMuebles();
    else if (f === 'mine') list = all.filter(m => mineIds().includes(m.id));
    else if (f === 'all') list = all;
    else if (f.startsWith('dept:')) list = all.filter(m => m.dept === f.slice(5));
    else list = all.filter(m => m.id === f);
    return bringFor(list);
  }
  function bringCard() {
    const groups = bringList();
    const total = groups.reduce((a, g) => a + g.rows.length, 0);
    const pieces = groups.reduce((a, g) => a + g.rows.reduce((b, r) => b + r.qty, 0), 0);
    const opts = [['auto', 'LO QUE ME TOCA'], ['mine', 'MIS MUEBLES'], ['all', 'TODOS LOS MUEBLES']].concat(getSortedDepts(false).map(d => ['dept:' + d, 'DEPTO. ' + d]));
    const one = !['auto', 'mine', 'all'].includes(st.bringFilter) && !st.bringFilter.startsWith('dept:') ? findMueble(st.bringFilter) : null;
    if (one) opts.push([one.id, 'MUEBLE ' + one.name]);
    if (!st.bring) return `<div class="card alpha-card" id="alphaBring"><div class="row" style="justify-content:space-between;align-items:center"><div><h3 style="margin:0">BAJAR MERCANCÍA DE BODEGA</h3><div class="muted">LISTA POR MUEBLE Y POSICIÓN DE LOS ARTÍCULOS EN ROJO (BAJO EL MÍNIMO CON EXISTENCIA EN BODEGA).</div></div><button type="button" class="btn" onclick="Alpha.toggleBring(true)">VER LISTA (${bringFor(scopeMuebles()).reduce((a, g) => a + g.rows.length, 0)})</button></div></div>`;
    return `<div class="card alpha-card" id="alphaBring">
      <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">BAJAR MERCANCÍA · ${total} ARTÍCULO(S), ${pieces} PIEZAS</h3>
        <div class="actions"><select onchange="Alpha.bringFilter(this.value)">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === st.bringFilter ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>
        <button type="button" class="btn secondary small" onclick="Alpha.printBring()">IMPRIMIR</button><button type="button" class="btn secondary small" onclick="Alpha.toggleBring(false)">OCULTAR</button></div></div>
      ${groups.length ? groups.map(g => `<div class="alpha-bring-group"><h4>${esc(g.m.name)} · ${esc(g.m.lotName)} <span class="muted">· ${esc(g.m.ownerName || 'SIN RESPONSABLE')}</span> <button type="button" class="btn small secondary" onclick="Alpha.openFicha('${esc(g.m.id)}')">FICHA</button></h4>
        <div class="tablewrap"><table><thead><tr><th>POS.</th><th>SKU</th><th>DESCRIPCIÓN</th><th>PISO</th><th>MÍN.</th><th>BODEGA</th><th>A BAJAR</th><th>BAJADO</th></tr></thead><tbody>${g.rows.map(r => `<tr><td>${esc(String(r.pos))}</td><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.floor}</td><td>${r.min}</td><td>${r.warehouse}</td>
          <td><input type="number" min="1" max="${r.warehouse}" value="${r.qty}" id="bq-${esc(g.m.id)}-${esc(r.sku)}" style="width:70px"></td>
          <td><button type="button" class="btn small" onclick="Alpha.bring('${esc(g.m.id)}','${esc(r.sku)}')">✔ BAJADO</button></td></tr>`).join('')}</tbody></table></div></div>`).join('')
        : '<div class="empty">NO HAY MERCANCÍA POR BAJAR CON ESE FILTRO. TODO EN VERDE.</div>'}
      <div class="footnote">AL MARCAR "BAJADO" SE REGISTRA LA SALIDA DE BODEGA AL PISO (TRASPASO) Y EL AVISO DESAPARECE CUANDO EL ARTÍCULO VUELVE A VERDE.</div></div>`;
  }
  function bring(id, sku) {
    if (isSup()) return toast('EL SUPERVISOR SOLO PUEDE CONSULTAR.');
    const p = db.products.find(x => x.sku === up(sku));
    const m = findMueble(id);
    const inp = document.getElementById(`bq-${id}-${sku}`);
    const q = Number(inp ? inp.value : 0);
    if (!p || !m) return;
    if (!Number.isInteger(q) || q < 1) return toast('CANTIDAD INVÁLIDA.');
    if (q > p.warehouse) return toast('NO HAY EXISTENCIA SUFICIENTE EN BODEGA.');
    p.warehouse -= q; p.floor += q;
    db.moves.push({ id: Date.now(), sku: p.sku, type: 'SALIDA POR RESURTIDO', qty: q, note: 'BAJAR MERCANCÍA · ' + m.name, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast(`${p.sku}: ${q} PZ BAJADAS AL PISO.`);
  }
  function printBring() {
    const groups = bringList();
    printHtml(`<div class="alpha-print-list"><h2>BAJAR MERCANCÍA · INVENTARIO SUC. 301</h2><div>${new Date().toLocaleString('es-MX')} · ${esc(up(db.user))}</div>
      ${groups.map(g => `<h3>${esc(g.m.name)} · ${esc(g.m.lotName)} · ${esc(g.m.ownerName || 'SIN RESPONSABLE')}</h3><table><thead><tr><th>☐</th><th>POS.</th><th>SKU</th><th>DESCRIPCIÓN</th><th>BODEGA</th><th>A BAJAR</th></tr></thead><tbody>${g.rows.map(r => `<tr><td>☐</td><td>${esc(String(r.pos))}</td><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.warehouse}</td><td><strong>${r.qty}</strong></td></tr>`).join('')}</tbody></table>`).join('') || '<p>NADA POR BAJAR.</p>'}</div>`);
  }

  /* --------------------------------- checklist: días sin contar --------------------------------- */
  function countTodayStrip() {
    const c = cfg(), last = lastMap();
    const mine = mineIds();
    const list = allMuebles().map(m => ({ m, d: daysOf(m.id, last) })).map(x => Object.assign(x, { lvl: C.staleLevel(x.d, c) }))
      .filter(x => x.lvl !== 'green')
      .sort((a, b) => (mine.includes(b.m.id) - mine.includes(a.m.id)) || ((b.d === null ? 1e9 : b.d) - (a.d === null ? 1e9 : a.d)));
    const red = list.filter(x => x.lvl === 'red').length;
    const el = document.createElement('div');
    el.className = 'card alpha-card alpha-today';
    el.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">PARA CONTAR HOY · ${red} ATRASADO(S) <span class="muted">(MÁS DE ${c.staleDays} DÍAS)</span></h3><span class="muted">${pill('green', '0–' + c.warnDays + ' DÍAS')} ${pill('yellow', (c.warnDays + 1) + '–' + c.staleDays + ' DÍAS')} ${pill('red', 'MÁS DE ' + c.staleDays)}</span></div>
      ${list.length ? `<div class="alpha-today-list">${list.slice(0, 40).map(x => `<button type="button" class="alpha-today-item ${x.lvl}" onclick="Alpha.openFicha('${esc(x.m.id)}')"><strong>${esc(x.m.name)}</strong><small>${esc(x.m.lotName)}${x.m.ownerName ? ' · ' + esc(x.m.ownerName) : ''}${mine.includes(x.m.id) ? ' · MÍO' : ''}</small><span>${esc(daysText(x.d))}</span></button>`).join('')}</div>${list.length > 40 ? `<div class="footnote">Y ${list.length - 40} MÁS.</div>` : ''}` : '<div class="empty">TODOS LOS MUEBLES ESTÁN AL DÍA.</div>'}`;
    return el;
  }
  function decorateLayoutPicker(html) {
    const c = cfg(), last = lastMap(), P = C.bySku(db.products);
    html = html.replace(/onclick="selectLayout\('([^']*)'\)"><strong>([\s\S]*?)<\/small><\/button>/g, (all, id, inner) => {
      const m = allMuebles().find(x => esc(x.id) === id);
      if (!m) return all;
      const d = daysOf(m.id, last), lvl = C.staleLevel(d, c), n = C.toBring(m, P).length;
      return `onclick="selectLayout('${id}')"><strong>${inner}</small><span class="alpha-tile-tags">${pill(lvl, d === null ? 'SIN CONTAR' : d + ' D')}${n ? pill('red', n + ' BAJAR') : ''}${m.ownerName ? `<small class="alpha-owner">${esc(m.ownerName)}</small>` : ''}</span></button>`;
    });
    if (selectedLayoutId && html.includes('startSelectedCount()')) {
      html = html.replace('INICIAR / CONTINUAR CONTEO</button>', `INICIAR / CONTINUAR CONTEO</button> <button type="button" class="btn secondary" onclick="Alpha.openFicha('${esc(selectedLayoutId)}')">FICHA DEL MUEBLE / QR</button>`);
    }
    return html;
  }

  /* -------------------------------------- motivo obligatorio -------------------------------------- */
  function askMotives(list, title) {
    return new Promise(resolve => {
      const c = cfg();
      window.__alphaMotive = resolve;
      modal(`<h2>MOTIVO OBLIGATORIO · ${esc(title)}</h2>
        <div class="notice">ESTOS ARTÍCULOS CAMBIAN MÁS DE ${c.motiveLimit} PIEZAS. ELIGE EL MOTIVO DE CADA UNO PARA PODER GUARDAR.</div>
        <div class="tablewrap"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>DÓNDE</th><th>ANTES</th><th>AHORA</th><th>DIFERENCIA</th><th>MOTIVO</th><th>DETALLE</th></tr></thead><tbody>
        ${list.map((r, i) => `<tr><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${esc(r.where)}</td><td>${r.before}</td><td>${r.after}</td><td><strong>${r.after - r.before > 0 ? '+' : ''}${r.after - r.before}</strong></td>
          <td><select id="mot-${i}"><option value="">ELIGE…</option>${C.MOTIVES.map(m => `<option>${esc(m)}</option>`).join('')}</select></td><td><input id="motd-${i}" placeholder="OBLIGATORIO SI ES OTRO"></td></tr>`).join('')}
        </tbody></table></div>
        <div class="actions"><button type="button" class="btn" onclick="Alpha.motiveOk(${list.length})">GUARDAR CON MOTIVOS</button><button type="button" class="btn secondary" onclick="Alpha.motiveCancel()">CANCELAR</button></div>`);
      document.getElementById('alphaModal').dataset.lock = '1';
    });
  }
  function motiveOk(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = document.getElementById('mot-' + i).value, d = up(document.getElementById('motd-' + i).value);
      if (!r) return toast('FALTA ELEGIR EL MOTIVO EN EL RENGLÓN ' + (i + 1) + '.');
      if (r === 'OTRO' && !d) return toast('ESCRIBE EL DETALLE DEL MOTIVO "OTRO" EN EL RENGLÓN ' + (i + 1) + '.');
      out.push({ reason: r, detail: d });
    }
    const f = window.__alphaMotive; window.__alphaMotive = null; close(); if (f) f(out);
  }
  function motiveCancel() { const f = window.__alphaMotive; window.__alphaMotive = null; close(); if (f) f(null); toast('NO SE GUARDÓ: FALTAN LOS MOTIVOS.'); }
  function pushMotiveMoves(list, answers, type) {
    list.forEach((r, i) => {
      const a = answers[i];
      db.moves.push({ id: Date.now() + i, sku: r.sku, type, qty: r.after - r.before, reason: a.reason,
        note: 'MOTIVO: ' + a.reason + (a.detail ? ' · ' + a.detail : '') + ' · ' + r.where, at: new Date().toISOString(), user: up(db.user) });
    });
  }
  function countDiffs(id) {
    const c = db.counts.find(x => x.id === id);
    if (!c) return [];
    const lot = db.lots.find(x => x.id === c.lotId);
    const layout = lot && lot.layouts ? lot.layouts.find(x => x.id === c.layoutId) : null;
    const items = layout && Array.isArray(layout.items) && layout.items.length
      ? layout.items.map(p => ({ sku: up(p.sku), qty: Number(c.entries?.[p.pos]?.qty ?? 0) }))
      : Object.values(c.entries || {}).map(e => ({ sku: up(e.sku), qty: Number(e.qty ?? 0) }));
    const finalBySku = {};
    items.forEach(it => { if (it.sku && !it.sku.startsWith('PENDIENTE-')) finalBySku[it.sku] = it.qty; });
    const lim = cfg().motiveLimit;
    return Object.keys(finalBySku).map(sku => {
      const p = db.products.find(x => up(x.sku) === sku);
      if (!p) return null;
      return { sku, name: p.name, where: 'PISO · ' + up(c.layoutName || ''), before: Number(p.floor || 0), after: finalBySku[sku] };
    }).filter(r => r && Math.abs(r.after - r.before) > lim);
  }

  /* ------------------------------------------- bodega ------------------------------------------- */
  async function readSheet(file) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    // Solo viajan al servidor las columnas que se usan (C, D, G, H, K); las fechas como AAAA-MM-DD.
    return aoa.map(r => { const o = ['', '', r[2] ?? '', r[3] instanceof Date ? C.ymd(r[3]) : (r[3] ?? ''), '', '', r[6] ?? '', r[7] ?? '', '', '', r[10] ?? '']; return o; })
      .filter(r => String(r[6]).trim() !== '');
  }
  async function pickImport(input, target) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (typeof XLSX === 'undefined') return toast('LA LIBRERÍA DE EXCEL NO ESTÁ DISPONIBLE. CONÉCTATE A INTERNET UNA VEZ PARA DESCARGARLA.');
    try {
      const rows = await readSheet(file);
      const parsed = C.parseWarehouseRows(rows);
      if (!parsed.rows.length) return toast('NO SE ENCONTRARON CÓDIGOS (COLUMNA G) CON CANTIDAD (COLUMNA K).');
      st.imp = { target, fileName: up(file.name), rows, parsed };
      st.impDup = null;
      render();
      if (navigator.onLine) {
        try { const r = await call('wh.importCheck', { rows, fileName: file.name }); st.impDup = r.duplicate ? r.message : null; render(); } catch (e) { /* se valida otra vez al aplicar */ }
      }
    } catch (e) { toast('NO SE PUDO LEER EL ARCHIVO: ' + (e.message || e)); }
  }
  function importPreview() {
    const imp = st.imp;
    if (!imp) return '';
    const P = C.bySku(db.products);
    const idx = C.skuIndex(db.products);
    const rows = imp.parsed.rows.map(r => { const res = C.resolveSku(r.sku, idx); return Object.assign({}, r, { to: res.sku, fixed: res.corrected, amb: res.ambiguous }); });
    const known = rows.filter(r => r.to), unk = rows.filter(r => !r.to);
    const fixedN = rows.filter(r => r.fixed).length;
    const pieces = known.reduce((a, r) => a + r.qty, 0);
    const isCount = imp.target === 'count';
    return `<div class="alpha-preview">
      <div class="notice">ARCHIVO <strong>${esc(imp.fileName)}</strong> · ${imp.parsed.lines} RENGLONES · ${imp.parsed.rows.length} CÓDIGOS · VENDEDOR <strong>${esc(imp.parsed.vendor || '—')}</strong> · FECHA <strong>${esc(imp.parsed.date || '—')}</strong>
        <br>${isCount ? 'SE AGREGA AL CONTEO GENERAL ABIERTO' : `SE SUMAN <strong>${pieces}</strong> PIEZAS A BODEGA EN ${known.length} ARTÍCULOS`}${unk.length ? ` · <strong>${unk.length}</strong> CÓDIGO(S) NO ESTÁN EN EL CATÁLOGO (EN GRIS)` : ''}${fixedN ? ` · <strong>${fixedN}</strong> CÓDIGO(S) CORREGIDOS POR EL 0 INICIAL` : ''}.</div>
      ${st.impDup ? `<div class="notice alpha-warn">${esc(st.impDup)}</div>` : ''}
      <div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>LOTE (ARCHIVO)</th><th>DESCRIPCIÓN</th><th>BODEGA ACTUAL</th><th>${isCount ? 'CONTADO' : 'SUMA'}</th>${isCount ? '' : '<th>QUEDARÁ</th>'}</tr></thead><tbody>
      ${rows.map(r => { const p = r.to ? P[r.to] : null; return p ? `<tr><td>${r.fixed ? `<span class="pill green">CORREGIDO</span> ${esc(r.sku)} → <strong>${esc(r.to)}</strong>` : esc(r.sku)}</td><td>${esc(r.lot)}</td><td>${esc(p.name)}</td><td>${p.warehouse}</td><td><strong>${isCount ? '' : '+'}${r.qty}</strong></td>${isCount ? '' : `<td><strong>${p.warehouse + r.qty}</strong></td>`}</tr>` : `<tr class="alpha-unknown"><td>${esc(r.sku)}</td><td>${esc(r.lot)}</td><td>${r.amb ? 'VARIOS POSIBLES: ' + esc(r.amb.join(', ')) : 'NO ESTÁ EN EL CATÁLOGO'}</td><td>—</td><td>${r.qty}</td>${isCount ? '' : '<td>—</td>'}</tr>`; }).join('')}
      </tbody></table></div>
      <div class="actions">${st.impDup && !isAdm() ? '' : `<button type="button" class="btn" ${st.impBusy ? 'disabled' : ''} onclick="Alpha.applyImport(${st.impDup ? 'true' : 'false'})">${st.impBusy ? 'APLICANDO…' : st.impDup ? 'FORZAR (SOLO ADMIN)' : isCount ? 'AGREGAR AL CONTEO GENERAL' : 'APLICAR IMPORTACIÓN'}</button>`}
        <button type="button" class="btn secondary" onclick="Alpha.cancelImport()">CANCELAR</button></div></div>`;
  }
  async function applyImport(force) {
    const imp = st.imp;
    if (!imp || st.impBusy) return;
    if (!online('IMPORTAR NECESITA INTERNET: EL SERVIDOR REVISA QUE EL INVENTARIO NO SE HAYA APLICADO ANTES.')) return;
    if (force && !confirm('ESTE INVENTARIO YA SE HABÍA APLICADO. ¿SEGURO QUE ES OTRO CONTEO IDÉNTICO Y QUIERES SUMARLO OTRA VEZ?')) return;
    st.impBusy = true; render();
    try {
      if (Sync.hasPendingWork()) await Sync.syncNow();
      const r = await call(imp.target === 'count' ? 'wh.countAddFile' : 'wh.import', { rows: imp.rows, fileName: imp.fileName, force: !!force });
      toast(r.message);
      if (imp.target === 'count') st.count = r;
      st.imp = null; st.impDup = null;
      await Sync.syncNow();
      loadUnknown();
    } catch (e) {
      if (e && e.code === 'DUPLICATE') st.impDup = e.message;
      toast(e.message || 'NO SE PUDO APLICAR.');
    }
    st.impBusy = false; render();
  }
  function cancelImport() { st.imp = null; st.impDup = null; render(); }

  async function loadWarehouseInfo(force) {
    if (!navigator.onLine || (!force && Date.now() - st.loadedWh < 30000)) return;
    st.loadedWh = Date.now();
    try { st.count = await call('wh.countStatus'); } catch (e) { /* sin conexión */ }
    await loadUnknown(true);
    refreshWhCards();
  }
  async function loadUnknown(silent) {
    try { const r = await call('wh.unknown'); st.unknown = r.rows; if (!silent) refreshWhCards(); } catch (e) { /* sin conexión */ }
  }
  /** Redibuja SOLO las tarjetas ALPHA de Bodega (no toda la página) para no borrar lo que el usuario
   *  está capturando en "REGISTRAR MOVIMIENTO"; si está escribiendo dentro de ellas, espera. */
  function refreshWhCards() {
    if (page !== 'warehouse') return;
    const el = document.getElementById('alphaWhCards');
    if (!el) return;
    if (el.contains(document.activeElement) && document.activeElement !== document.body) return;
    el.innerHTML = warehouseCards();
    applyFolds();
    applyReadOnly();
  }
  async function countAction(kind) {
    if (!isAdm()) return toast('EL CONTEO GENERAL SOLO LO MANEJA EL ADMINISTRADOR.');
    if (!online('EL CONTEO GENERAL NECESITA INTERNET.')) return;
    try {
      if (kind === 'start') {
        if (!confirm('¿INICIAR CONTEO GENERAL DE BODEGA? PRIMERO SE GUARDA UN RESPALDO EN DRIVE. LA BODEGA NO CAMBIA HASTA QUE TERMINES Y CONFIRMES.')) return;
        st.count = await call('wh.countStart'); toast(st.count.message);
      } else if (kind === 'cancel') {
        if (!confirm('¿CANCELAR EL CONTEO GENERAL? SE DESCARTAN LOS ARCHIVOS SUBIDOS Y LA BODEGA NO CAMBIA.')) return;
        st.count = await call('wh.countCancel'); toast(st.count.message);
      } else if (kind === 'finish') {
        st.countSummary = await call('wh.countFinish', { confirm: false });
        return countSummaryModal();
      } else if (kind === 'confirm') {
        if (prompt('ESCRIBE REEMPLAZAR PARA CONFIRMAR QUE LA BODEGA SE REEMPLAZA CON EL CONTEO:') !== 'REEMPLAZAR') return toast('NO SE APLICÓ.');
        if (Sync.hasPendingWork()) await Sync.syncNow();
        const r = await call('wh.countFinish', { confirm: true });
        close(); toast(r.message); st.countSummary = null; st.count = { open: false };
        await Sync.syncNow(); loadUnknown();
      }
    } catch (e) { toast(e.message || 'NO SE PUDO COMPLETAR.'); }
    render();
  }
  function countSummaryModal() {
    const s = st.countSummary;
    modal(`<h2>RESUMEN DEL CONTEO GENERAL</h2>
      <div class="grid alpha-mini">${[['ARCHIVOS', s.files], ['ARTÍCULOS CON PIEZAS', s.withPieces], ['QUEDAN EN 0', s.toZero], ['CAMBIAN', s.changed], ['PIEZAS ANTES', s.before], ['PIEZAS DESPUÉS', s.after], ['NO ESTÁN EN CATÁLOGO', s.unknown]].map(x => `<div class="card"><div class="metric">${x[1]}</div><div class="muted">${x[0]}</div></div>`).join('')}</div>
      ${(s.corrected || []).length ? `<div class="notice">${s.corrected.length} CÓDIGO(S) CORREGIDOS POR EL 0 INICIAL: ${s.corrected.slice(0, 20).map(c => esc(c.from) + ' → ' + esc(c.to)).join(' · ')}${s.corrected.length > 20 ? '…' : ''}</div>` : ''}
      <h3>QUEDARÁN EN 0 (NO VINIERON EN NINGÚN ARCHIVO) · ${s.toZero}</h3>
      ${s.toZeroList.length ? `<div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>BODEGA ANTES</th></tr></thead><tbody>${s.toZeroList.map(r => `<tr><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.before}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">NINGUNO.</div>'}
      <h3>MAYORES DIFERENCIAS</h3>
      ${s.changesList.length ? `<div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>ANTES</th><th>DESPUÉS</th><th>DIFERENCIA</th></tr></thead><tbody>${s.changesList.slice(0, 100).map(r => `<tr><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.before}</td><td>${r.after}</td><td><strong>${r.after - r.before > 0 ? '+' : ''}${r.after - r.before}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN DIFERENCIAS.</div>'}
      ${s.unknownList.length ? `<h3>CÓDIGOS QUE NO ESTÁN EN EL CATÁLOGO · ${s.unknown}</h3><div class="muted">SE GUARDARÁN EN LA PESTAÑA "SKU NO ENCONTRADOS" (LA LISTA ANTERIOR SE REEMPLAZA).</div>` : ''}
      <div class="notice alpha-warn">AL CONFIRMAR, LA BODEGA SE REEMPLAZA COMPLETA CON ESTE CONTEO. EL PISO NO SE TOCA. CADA CAMBIO QUEDA EN EL KARDEX COMO "CONTEO GENERAL".</div>
      <div class="actions"><button type="button" class="btn danger" onclick="Alpha.countAction('confirm')">CONFIRMAR Y REEMPLAZAR BODEGA</button><button type="button" class="btn secondary" onclick="Alpha.close()">REVISAR DESPUÉS</button></div>`);
  }


  /* ================= ALPHA 1.4.1 · DASHBOARD POR PRIORIDAD, RESURTIDOS, AVISOS, ETIQUETAS QR, TUTORIALES ================= */
  const ATTN_KEY = 'suc301.alpha.attn';
  function attnFilter() { try { return localStorage.getItem(ATTN_KEY) || 'con'; } catch (e) { return st.attn || 'con'; } }
  function setAttn(v) { st.attn = v; try { localStorage.setItem(ATTN_KEY, v); } catch (e) { /* */ } render(); }
  function pendingOrders() {
    return (db.orders || []).filter(o => up(o.status) !== 'COMPLETADO' && Number(o.qty) - Number(o.delivered || 0) > 0);
  }
  /** Lista ordenada: 1) pedido en RESURTIDOS, 2) ROJO (hay en bodega), 3) NEGRO (no hay). Dentro: el que más le falta. */
  function attentionRows() {
    const ord = {};
    pendingOrders().forEach(o => { const k = up(o.sku); const x = ord[k] || (ord[k] = { qty: 0, since: o.created || '' }); x.qty += Number(o.qty) - Number(o.delivered || 0); if (o.created && o.created < x.since) x.since = o.created; });
    const rows = [];
    (db.products || []).forEach(p => {
      if (p.active === false) return;
      const o = ord[up(p.sku)];
      const low = p.floor < minOf(p);
      if (!o && !low) return;
      const wh = Number(p.warehouse || 0), fl = Number(p.floor || 0);
      const g = o ? 0 : (wh > 0 ? 1 : 2);
      rows.push({ p, g, o, gap: minOf(p) - fl, has: wh + fl > 0 });
    });
    rows.sort((a, b) => a.g - b.g || (a.g === 0 ? (b.p.warehouse > 0) - (a.p.warehouse > 0) || String(a.o.since).localeCompare(String(b.o.since)) : 0) || b.gap - a.gap || cmpAlpha(a.p.name, b.p.name));
    return rows;
  }
  function attnCount() {
    const f = attnFilter(), rows = attentionRows().filter(r => f === 'todos' || (f === 'con' ? r.has : !r.has));
    return ` <span class="alpha-count">(${rows.length})</span>`;
  }
  function attentionTable2() {
    const all = attentionRows(), f = attnFilter();
    const con = all.filter(r => r.has).length, sin = all.length - con;
    const rows = all.filter(r => f === 'todos' || (f === 'con' ? r.has : !r.has));
    const bar = `<div class="alpha-attn-bar"><label>MOSTRAR</label><select id="attnFilter" onchange="Alpha.setAttn(this.value)">
        <option value="con" ${f === 'con' ? 'selected' : ''}>CON EXISTENCIA (${con})</option>
        <option value="sin" ${f === 'sin' ? 'selected' : ''}>SIN EXISTENCIA (${sin})</option>
        <option value="todos" ${f === 'todos' ? 'selected' : ''}>TODOS (${all.length})</option></select>
        <span class="muted">PRIMERO LO PEDIDO EN RESURTIDOS, LUEGO LO QUE HAY EN BODEGA, AL FINAL LO QUE NO HAY.</span></div>`;
    if (!rows.length) return bar + `<div class="empty">${f === 'sin' ? 'NO HAY ARTÍCULOS EN 0 Y 0.' : 'NO HAY FALTANTES REGISTRADOS.'}</div>`;
    return bar + `<div class="tablewrap alpha-attn"><table><thead><tr><th>PRIORIDAD</th><th>SKU</th><th>PRODUCTO</th><th>PISO</th><th>MÍN.</th><th>BODEGA</th><th>ESTADO</th></tr></thead><tbody>${rows.map(r => {
      const p = r.p, s = status(p);
      let pr;
      if (r.g === 0) {
        const take = Math.min(r.o.qty, Number(p.warehouse || 0));
        pr = take >= r.o.qty ? `<span class="pill red">RESURTIDO · SACAR ${r.o.qty} PZ</span>` : take > 0 ? `<span class="pill red">RESURTIDO · SACAR ${take} DE ${r.o.qty} PZ</span>` : `<span class="pill black">RESURTIDO · ${r.o.qty} PZ SIN BODEGA</span>`;
      } else pr = r.g === 1 ? `<span class="pill yellow">BAJAR DE BODEGA</span>` : `<span class="pill black">PEDIR / SIN EXISTENCIA</span>`;
      return `<tr class="alpha-attn-g${r.g}"><td>${pr}</td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.floor}</td><td>${minOf(p)}</td><td>${p.warehouse}</td><td><span class="pill ${s[1]}">${s[0]}</span></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  /** Tarjeta del Dashboard: órdenes pendientes. Arriba las que se pueden surtir ya y las más viejas. */
  function ordersCard() {
    const list = pendingOrders().map(o => { const p = db.products.find(x => x.sku === up(o.sku)); return { o, can: p && p.warehouse > 0 ? 1 : 0 }; })
      .sort((a, b) => b.can - a.can || String(a.o.created || '').localeCompare(String(b.o.created || ''))).map(x => x.o);
    return `<div class="card section alpha-orders-card"><h3>RESURTIDOS PENDIENTES <span class="alpha-count">(${list.length})</span></h3>
      ${list.length ? `<div class="alpha-orders-wrap">${ordersTable(list)}</div>` : '<div class="empty">NO HAY RESURTIDOS PENDIENTES.</div>'}
      <div class="actions"><button type="button" class="btn secondary small" onclick="go('resupply')">VER TODOS EN RESURTIDOS</button></div></div>`;
  }

  /* --------- avisos al celular --------- */
  const NOTI_KEY = () => 'suc301.alpha.noti.' + up(db.user || '');
  function notiEvents() {
    const user = up(db.user || ''), u = me(), ev = [];
    pendingOrders().forEach(o => { if (up(o.user || '') !== user) ev.push({ id: 'O' + o.id, t: 'RESURTIDO PEDIDO', b: `${Number(o.qty) - Number(o.delivered || 0)} PZ · ${up(o.name || o.sku)} (${up(o.user || '')})`, go: 'resupply' }); });
    Object.entries(db.evaluations || {}).forEach(([k, f]) => {
      if (!k.startsWith('F|') || !f || !(f.faults || []).length || up(f.by || '') === user) return;
      if (!(isEval() || (u && f.owner === u.id))) return;
      ev.push({ id: 'F' + k + '|' + f.at, t: 'FALLA MARCADA', b: `${f.mueble} · POS. ${f.pos}: ${(f.faults || []).join(', ')}`, go: 'evaluation' });
    });
    if (isEval()) (db.counts || []).forEach(c => { if (up(c.status) === 'COMPLETADO' && up(c.owner || '') !== user) ev.push({ id: 'C' + c.id, t: 'CONTEO TERMINADO', b: `${up(c.layoutName || '')} · ${up(c.dept || '')} (${up(c.owner || '')})`, go: 'inventory' }); });
    return ev;
  }
  function notiScan() {
    if (db.loggedOut || typeof Sync === 'undefined' || !Sync.hasSession() || Sync.needsFirstSync() || !db.user) return;
    const ev = notiEvents();
    let seen;
    try { seen = JSON.parse(localStorage.getItem(NOTI_KEY()) || 'null'); } catch (e) { seen = st.notiSeen || null; }
    const ids = ev.map(e => e.id);
    if (!seen) { st.notiSeen = ids; try { localStorage.setItem(NOTI_KEY(), JSON.stringify(ids)); } catch (e) { /* */ } return; }   // primera vez: no avisar de lo viejo
    const set = new Set(seen);
    const fresh = ev.filter(e => !set.has(e.id));
    if (!fresh.length) return;
    const keep = seen.concat(fresh.map(e => e.id)).slice(-3000);
    st.notiSeen = keep;
    try { localStorage.setItem(NOTI_KEY(), JSON.stringify(keep)); } catch (e) { /* */ }
    st.notiLog = fresh.concat(st.notiLog || []).slice(0, 20);
    const title = fresh.length === 1 ? fresh[0].t : `${fresh.length} AVISOS NUEVOS`;
    const body = fresh.slice(0, 4).map(e => (fresh.length > 1 ? e.t + ': ' : '') + e.b).join('\n');
    toast(title + ' · ' + fresh[0].b);
    showNoti(title, body, fresh[0].go);
  }
  function showNoti(title, body, goPage) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const opts = { body, tag: 'suc301-' + Date.now(), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { go: goPage }, vibrate: [120, 60, 120] };
      if (navigator.serviceWorker && navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(r => r.showNotification(title, opts)).catch(() => new Notification(title, opts));
      else new Notification(title, opts);
    } catch (e) { /* */ }
  }
  function notiState() { return !('Notification' in window) ? 'no' : Notification.permission; }
  async function notiEnable() {
    if (notiState() === 'no') return toast('ESTE NAVEGADOR NO PERMITE NOTIFICACIONES.');
    if (notiState() === 'denied') return toast('LAS NOTIFICACIONES ESTÁN BLOQUEADAS: CANDADO 🔒 JUNTO A LA DIRECCIÓN › PERMISOS › NOTIFICACIONES › PERMITIR.');
    let r = 'default';
    try { r = await Notification.requestPermission(); } catch (e) { /* */ }
    if (r === 'granted') { showNoti('AVISOS ACTIVADOS', 'TE AVISO DE RESURTIDOS, FALLAS Y CONTEOS TERMINADOS.', 'dashboard'); toast('AVISOS ACTIVADOS EN ESTE CELULAR.'); }
    renderBell(); if (page === 'dashboard') render();
  }
  function notiBlock() {
    const s = notiState();
    if (s === 'granted') return `<div class="alpha-noti-ok">🔔 AVISOS ACTIVADOS EN ESTE CELULAR</div>`;
    if (s === 'no') return '';
    return `<button type="button" class="btn small" onclick="Alpha.notiEnable()">🔔 ACTIVAR AVISOS EN ESTE CELULAR</button>${s === 'denied' ? '<div class="footnote">ESTÁN BLOQUEADOS: CANDADO 🔒 › PERMISOS › NOTIFICACIONES › PERMITIR.</div>' : ''}`;
  }
  try { if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { const d = e.data && e.data.alphaNoti; if (d && d.go && !db.loggedOut) go(d.go); }); } catch (e) { /* */ }

  /* --------- etiquetas con QR (artículo) --------- */
  function lblState() { return (st.lbl = st.lbl || { dept: '', lot: '', search: '', sel: {} }); }
  function lblList() {
    const L = lblState();
    if (!L.dept && !L.search) return [];
    // con buscador se busca en toda la tienda (uno por uno); sin buscador, el departamento › lote
    return getFilteredProducts(L.search ? { search: L.search } : { dept: L.dept, lot: L.lot }).filter(p => p.active !== false).slice(0, 400);
  }
  function labelsCard() {
    const L = lblState(), list = lblList(), n = Object.keys(L.sel).length;
    const lots = L.dept ? getSortedLots(L.dept, false) : [];
    return `<div class="card section alpha-labels"><h3>ETIQUETAS CON QR (ARTÍCULOS)</h3>
      <div class="muted">ESCOGE DEPARTAMENTO › LOTE (O BUSCA UNO POR UNO), MARCA LOS ARTÍCULOS E IMPRIME EN HOJA CARTA: 24 POR HOJA (3 × 8). EL QR ES EL SKU: CON SCAN O CON LA CÁMARA DEL MODO RÁPIDO LA APP ENCUENTRA EL ARTÍCULO.</div>
      <div class="filterbar" style="margin-top:10px">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select id="lblDept" onchange="Alpha.lblSet('dept',this.value)"><option value="">— ESCOGE —</option>${getSortedDepts(false).map(d => `<option value="${esc(d)}" ${L.dept === up(d) ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select id="lblLot" onchange="Alpha.lblSet('lot',this.value)"><option value="">TODOS LOS LOTES</option>${lots.map(l => `<option value="${esc(l.name)}" ${L.lot === up(l.name) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input id="lblSearch" type="text" value="${esc(L.search)}" placeholder="NOMBRE O CÓDIGO..." oninput="Alpha.lblSearch(this.value)"></div>
      </div>
      <div class="actions"><button type="button" class="btn secondary small" onclick="Alpha.lblAll(true)">MARCAR LOS DE LA LISTA</button><button type="button" class="btn secondary small" onclick="Alpha.lblAll(false)">DESMARCAR TODOS</button>
        <button type="button" class="btn" id="lblPrint" onclick="Alpha.lblPrint()" ${n ? '' : 'disabled'}>🖨 IMPRIMIR ${n} ETIQUETA(S)${n ? ' · ' + Math.ceil(n / 24) + ' HOJA(S)' : ''}</button></div>
      ${list.length ? `<div class="tablewrap alpha-attn"><table><thead><tr><th></th><th>SKU</th><th>ARTÍCULO</th><th>LOTE</th></tr></thead><tbody>${list.map(p => `<tr><td><input type="checkbox" class="lbl-chk" data-sku="${esc(p.sku)}" ${L.sel[p.sku] ? 'checked' : ''} onchange="Alpha.lblPick('${esc(p.sku)}',this.checked)"></td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${esc(p.lot)}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="empty">${L.dept || L.search ? 'SIN ARTÍCULOS.' : 'ESCOGE UN DEPARTAMENTO O BUSCA UN ARTÍCULO.'}</div>`}</div>`;
  }
  function lblSet(k, v) { const L = lblState(); v = up(v); if (k === 'dept') { L.dept = v; L.lot = ''; } else L.lot = v; render(); }
  function lblSearch(v) { lblState().search = up(v); softRefresh(); }
  function lblPick(sku, on) { const L = lblState(); if (on) L.sel[sku] = 1; else delete L.sel[sku]; lblButton(); }
  function lblAll(on) { const L = lblState(); if (on) lblList().forEach(p => { L.sel[p.sku] = 1; }); else L.sel = {}; render(); }
  function lblButton() { const n = Object.keys(lblState().sel).length, b = document.getElementById('lblPrint'); if (b) { b.disabled = !n; b.textContent = `🖨 IMPRIMIR ${n} ETIQUETA(S)${n ? ' · ' + Math.ceil(n / 24) + ' HOJA(S)' : ''}`; } }
  function labelsHtml(skus) {
    const ps = skus.map(s => db.products.find(p => p.sku === s)).filter(Boolean);
    const pages = [];
    for (let i = 0; i < ps.length; i += 24) pages.push(ps.slice(i, i + 24));
    return pages.map(pg => `<div class="alpha-lbl-page">${pg.map(p => `<div class="alpha-lbl">${qrSvg(p.sku, 96)}<div class="t"><b>${esc(p.name)}</b><span class="sku">${esc(p.sku)}</span><small>${esc(p.dept)} · ${esc(p.lot)}</small><small class="br">PARISINA · SUC. 301</small></div></div>`).join('')}</div>`).join('');
  }
  function lblPrint() {
    const skus = Object.keys(lblState().sel);
    if (!skus.length) return toast('MARCA AL MENOS UN ARTÍCULO.');
    printHtml(labelsHtml(skus));
  }

  /* --------- tutoriales en el login --------- */
  const TUTORIALES = [
    { file: 'tutoriales/tutorial-general.mp4', title: 'TUTORIAL GENERAL', sub: 'CHECKLIST, SEMÁFORO, BODEGA Y RESURTIDOS' },
    { file: 'tutoriales/tutorial-bodega.mp4', title: 'TUTORIAL DE BODEGA', sub: 'BUSCAR, ESCANEO RÁPIDO Y REGISTRAR MOVIMIENTO' }
  ];
  function tutorials(i) {
    i = Number(i || 0);
    let el = document.getElementById('alphaTut');
    if (!el) { el = document.createElement('div'); el.id = 'alphaTut'; el.className = 'alpha-cam'; document.body.appendChild(el); }
    const t = TUTORIALES[i];
    el.innerHTML = `<div class="alpha-cam-box alpha-tut">
      <div class="alpha-cam-top"><strong>▶ TUTORIALES</strong><button type="button" class="btn small" onclick="Alpha.tutClose()">CERRAR</button></div>
      <div class="alpha-seg alpha-cam-seg">${TUTORIALES.map((x, k) => `<button type="button" class="${k === i ? 'on' : ''}" onclick="Alpha.tutorials(${k})">${k + 1}. ${esc(x.title.replace('TUTORIAL ', ''))}</button>`).join('')}</div>
      <video id="alphaTutVideo" controls playsinline preload="metadata" src="${tutBase() + t.file}" onerror="Alpha.tutMissing()"></video>
      <div class="muted" id="alphaTutSub">${esc(t.title)} · ${esc(t.sub)}</div></div>`;
    const v = document.getElementById('alphaTutVideo');
    if (v) v.addEventListener('error', tutMissing, { once: true });
  }
  // En GitHub Pages los videos van junto a la app; desde la versión Apps Script se toman de GitHub Pages.
  function tutBase() { const h = location.hostname; return (h.endsWith('github.io') || h === 'localhost' || h === '127.0.0.1' || location.protocol === 'file:') ? '' : 'https://xxzaddyxx-lgtm.github.io/inventario-suc301/'; }
  function tutMissing() { const s = document.getElementById('alphaTutSub'); if (s) s.innerHTML = '<span class="pill black">NO SE PUDO CARGAR EL VIDEO</span> REVISA LA CONEXIÓN O QUE ESTÉ EN LA CARPETA <b>tutoriales</b> DE GITHUB.'; }
  function tutClose() { const el = document.getElementById('alphaTut'); if (el) { const v = el.querySelector('video'); if (v) v.pause(); el.remove(); } }


  /* ============ ALPHA 1.4.2 · EXISTENCIAS EN BODEGA DESDE EL LOGIN (SOLO VER, SIN SESIÓN) ============ */
  const pub = { items: [], at: '', dept: '', lot: '', q: '', timer: null, err: '', loading: false, cam: null };
  async function pubLoad() {
    pub.loading = true; pubPaint();
    try {
      const r = await Sync.api('public.stock', {}, { noAuth: true });
      pub.items = (r.items || []).map(x => ({ sku: String(x[0]), name: String(x[1]), dept: up(x[2]), lot: up(x[3]), wh: Number(x[4]) || 0 }));
      pub.at = r.at; pub.err = '';
    } catch (e) { pub.err = (e && e.message) || 'SIN CONEXIÓN.'; }
    pub.loading = false; pubPaint();
  }
  function pubOpen() {
    let el = document.getElementById('alphaPub');
    if (!el) {
      el = document.createElement('div'); el.id = 'alphaPub'; el.className = 'alpha-cam';
      el.innerHTML = `<div class="alpha-cam-box alpha-pub">
        <div class="alpha-cam-top"><strong>📦 EXISTENCIAS EN BODEGA</strong><button type="button" class="btn small" onclick="Alpha.pubClose()">CERRAR</button></div>
        <div class="footnote">SOLO CONSULTA: AQUÍ NO SE PUEDE MOVER NADA. SE ACTUALIZA SOLA CADA MINUTO.</div>
        <div class="alpha-pub-f">
          <select id="pubDept" onchange="Alpha.pubSet('dept',this.value)"></select>
          <select id="pubLot" onchange="Alpha.pubSet('lot',this.value)"></select>
          <input id="pubQ" type="search" placeholder="BUSCAR NOMBRE O SKU..." oninput="Alpha.pubSet('q',this.value)" autocomplete="off">
          <button type="button" class="btn secondary small" onclick="Alpha.pubScan()">📷 SCAN</button>
        </div>
        <div id="pubCam" class="alpha-cam-video hide"><video id="pubVideo" playsinline muted autoplay></video><div class="alpha-cam-aim"></div></div>
        <div class="alpha-pub-st"><span id="pubInfo"></span><button type="button" class="btn secondary small" onclick="Alpha.pubLoad()">↻ ACTUALIZAR</button></div>
        <div id="pubList" class="alpha-pub-list"></div></div>`;
      document.body.appendChild(el);
    }
    clearInterval(pub.timer);
    pub.timer = setInterval(() => { if (document.getElementById('alphaPub') && !document.hidden) pubLoad(); }, 60000);
    pubLoad();
  }
  function pubClose() { clearInterval(pub.timer); pubScanStop(); const el = document.getElementById('alphaPub'); if (el) el.remove(); }
  function pubSet(k, v) {
    v = up(v);
    if (k === 'dept') { pub.dept = v; pub.lot = ''; } else if (k === 'lot') pub.lot = v; else pub.q = v;
    pubPaint(k === 'q');
  }
  function pubPaint(onlyList) {
    if (!document.getElementById('alphaPub')) return;
    const depts = [...new Set(pub.items.map(x => x.dept))].sort(cmpAlpha);
    const lots = [...new Set(pub.items.filter(x => x.dept === pub.dept).map(x => x.lot))].sort(natural);
    if (!onlyList) {
      document.getElementById('pubDept').innerHTML = `<option value="">TODOS LOS DEPARTAMENTOS</option>` + depts.map(d => `<option value="${esc(d)}" ${d === pub.dept ? 'selected' : ''}>${esc(d)}</option>`).join('');
      document.getElementById('pubLot').innerHTML = `<option value="">TODOS LOS LOTES</option>` + lots.map(l => `<option value="${esc(l)}" ${l === pub.lot ? 'selected' : ''}>${esc(l)}</option>`).join('');
      document.getElementById('pubLot').disabled = !pub.dept;
    }
    const q = pub.q, qz = q.replace(/^0+/, '');
    const list = pub.items.filter(x => (!pub.dept || x.dept === pub.dept) && (!pub.lot || x.lot === pub.lot) &&
      (!q || up(x.name).includes(q) || up(x.sku).includes(q) || (qz && up(x.sku).replace(/^0+/, '') === qz)));
    const tot = list.reduce((a, x) => a + x.wh, 0);
    const hhmm = pub.at ? new Date(pub.at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mazatlan' }) : '--:--';
    document.getElementById('pubInfo').innerHTML = pub.loading && !pub.items.length ? 'CARGANDO…' : pub.err ? `<span class="pill black">${esc(pub.err)}</span>` :
      `<b>${list.length}</b> ARTÍCULO(S) · <b>${tot}</b> PZ · ACTUALIZADO ${hhmm}${pub.loading ? ' · ↻' : ''}`;
    document.getElementById('pubList').innerHTML = list.length ? `<div class="alpha-pub-h"><span>ARTÍCULO</span><span>EN BODEGA</span></div>${list.slice(0, 600).map(x => `<div class="alpha-pub-r"><div><b>${esc(x.name)}</b><small>${esc(x.sku)} · ${esc(x.dept)} › ${esc(x.lot)}</small></div><div class="n">${x.wh}<small>PZ</small></div></div>`).join('')}${list.length > 600 ? '<div class="footnote">MOSTRANDO 600. USA EL FILTRO O EL BUSCADOR.</div>' : ''}`
      : `<div class="empty">${pub.loading ? 'CARGANDO…' : q ? 'NO HAY PIEZAS EN BODEGA DE ' + esc(q) + '.' : 'SIN ARTÍCULOS.'}</div>`;
  }
  async function pubScan() {
    if (pub.cam) return pubScanStop();
    if (!navigator.mediaDevices?.getUserMedia || !('BarcodeDetector' in window)) { document.getElementById('pubQ').focus(); return toast('CÁMARA NO SOPORTADA: ESCRIBE EL CÓDIGO O USA EL LECTOR.'); }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      pub.cam = { stream };
      const box = document.getElementById('pubCam'); box.classList.remove('hide');
      const v = document.getElementById('pubVideo'); v.srcObject = stream; try { await v.play(); } catch (e) { /* */ }
      const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code'] });
      pub.cam.timer = setInterval(async () => {
        if (!pub.cam || v.readyState < 2) return;
        try { const r = await det.detect(v); if (r && r.length) { const code = up(r[0].rawValue).replace(/\s+/g, ''); pubScanStop(); document.getElementById('pubQ').value = code; pubSet('q', code); beep(true); } } catch (e) { /* */ }
      }, 250);
    } catch (e) { pubScanStop(); toast('NO SE PUDO ABRIR LA CÁMARA (REVISA EL PERMISO).'); }
  }
  function pubScanStop() {
    const c = pub.cam; pub.cam = null;
    if (c) { clearInterval(c.timer); try { c.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* */ } }
    const box = document.getElementById('pubCam'); if (box) box.classList.add('hide');
  }


  /* ============ ALPHA 1.4.2 · TEMAS DE TEMPORADA (logo, adornos y musiquita en el login) ============ */
  const TH_KEY = 'suc301.alpha.theme', MUS_KEY = 'suc301.alpha.music';
  const TH = {
    navidad:  { name: 'NAVIDAD', fx: 'snow', colors: ['#ffffff', '#e0f2fe'], band: ['#e11d48', '#16a34a', '#f59e0b', '#2563eb', '#e11d48', '#16a34a'] },
    patrias:  { name: 'FIESTAS PATRIAS', fx: 'confetti', colors: ['#006847', '#ffffff', '#ce1126'], band: ['#006847', '#ffffff', '#ce1126'] },
    muertos:  { name: 'DÍA DE MUERTOS', fx: 'petals', colors: ['#f59e0b', '#f97316', '#fbbf24'], band: ['#f97316', '#a21caf', '#ec4899', '#facc15', '#22c55e'] },
    valentin: { name: 'SAN VALENTÍN', fx: 'hearts', colors: ['#e11d48', '#fb7185', '#f9a8d4'], band: ['#e11d48', '#fb7185', '#fda4af'] },
    madres:   { name: 'DÍA DE LAS MADRES', fx: 'petals', colors: ['#f9a8d4', '#f472b6', '#fde68a'], band: ['#f472b6', '#f9a8d4', '#c084fc'] },
    carnaval: { name: 'CARNAVAL', fx: 'confetti', colors: ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#14b8a6'], band: ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'] }
  };
  const ACC = {   // adorno para el logo (SVG propio)
    navidad: `<svg viewBox="0 0 120 90"><path d="M14 74 Q30 20 78 10 Q104 8 110 40 Q98 26 84 30 Q62 38 50 74 Z" fill="#d61f2c"/><path d="M84 30 Q98 26 110 40 L104 46 Q96 36 86 38 Z" fill="#b5121b"/><rect x="6" y="66" width="56" height="16" rx="8" fill="#fff"/><circle cx="108" cy="44" r="10" fill="#fff"/></svg>`,
    patrias: `<svg viewBox="0 0 80 80"><g transform="translate(40 34)"><circle r="20" fill="#006847"/><circle r="14" fill="#fff"/><circle r="8" fill="#ce1126"/></g><path d="M30 50 L22 78 L32 72 L36 52Z" fill="#006847"/><path d="M50 50 L58 78 L48 72 L44 52Z" fill="#ce1126"/></svg>`,
    muertos: `<svg viewBox="0 0 120 50">${[10, 32, 56, 80, 104].map((x, i) => `<g transform="translate(${x} ${i % 2 ? 22 : 28})">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<ellipse rx="5" ry="9" fill="${i % 2 ? '#f97316' : '#f59e0b'}" transform="rotate(${a}) translate(0 -7)"/>`).join('')}<circle r="5" fill="#c2410c"/></g>`).join('')}</svg>`,
    valentin: `<svg viewBox="0 0 60 56"><path d="M30 52 C6 36 2 22 10 12 C18 2 28 6 30 14 C32 6 42 2 50 12 C58 22 54 36 30 52Z" fill="#e11d48" stroke="#fff" stroke-width="3"/></svg>`,
    madres: `<svg viewBox="0 0 70 70"><g transform="translate(35 32)">${[0, 72, 144, 216, 288].map(a => `<ellipse rx="10" ry="15" fill="#f472b6" transform="rotate(${a}) translate(0 -12)"/>`).join('')}<circle r="8" fill="#fde68a"/></g><path d="M35 46 L35 68" stroke="#16a34a" stroke-width="4"/></svg>`,
    carnaval: `<svg viewBox="0 0 120 56"><path d="M6 20 Q30 4 60 18 Q90 4 114 20 Q112 44 84 44 Q68 44 60 32 Q52 44 36 44 Q8 44 6 20Z" fill="#a855f7" stroke="#facc15" stroke-width="4"/><ellipse cx="36" cy="27" rx="12" ry="7" fill="#fff"/><ellipse cx="84" cy="27" rx="12" ry="7" fill="#fff"/><path d="M60 14 Q64 0 76 2" stroke="#22c55e" stroke-width="4" fill="none"/></svg>`
  };
  function mzt() {   // fecha de hoy en La Paz, BCS
    try { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).split('-').map(Number); return p; }
    catch (e) { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()]; }
  }
  function themeMode() {
    if (db && db.alphaSettings && db.alphaSettings.theme) return db.alphaSettings.theme;
    try { return localStorage.getItem(TH_KEY) || 'auto'; } catch (e) { return 'auto'; }
  }
  function themeNow() {
    const m = themeMode();
    if (m === 'off') return '';
    if (m !== 'auto') return TH[m] ? m : '';
    const t = mzt(); return C.season(t[0], t[1], t[2]);
  }
  function band(colors, kind) {
    const n = 18, w = 100 / n;
    if (kind === 'navidad') return `<svg viewBox="0 0 100 8" preserveAspectRatio="none"><path d="M0 1 Q${w * 4.5} 6 ${w * 9} 1 T100 1" stroke="#1f2937" stroke-width=".35" fill="none"/>${Array.from({ length: n }, (_, i) => { const x = w * i + w / 2, y = 1 + 4 * Math.sin(Math.PI * ((x % (w * 9)) / (w * 9))); return `<ellipse cx="${x}" cy="${y + 1.4}" rx=".9" ry="1.4" fill="${colors[i % colors.length]}" class="bulb" style="animation-delay:${(i % 4) * .4}s"/>`; }).join('')}</svg>`;
    return `<svg viewBox="0 0 100 9" preserveAspectRatio="none"><line x1="0" y1=".6" x2="100" y2=".6" stroke="#444" stroke-width=".3"/>${Array.from({ length: n }, (_, i) => `<path d="M${w * i + .5} .6 H${w * (i + 1) - .5} V7 L${w * i + w / 2} 8.6 L${w * i + .5} 7 Z" fill="${colors[i % colors.length]}" opacity=".92"/>`).join('')}</svg>`;
  }
  let fxRaf = 0;
  function fxStart(t) {
    cancelAnimationFrame(fxRaf);
    let cv = document.getElementById('alphaFx');
    if (!t || !document.querySelector('#loginUser')) { if (cv) cv.remove(); return; }
    try { if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) { /* */ }
    if (!cv) { cv = document.createElement('canvas'); cv.id = 'alphaFx'; document.body.appendChild(cv); }
    const g = cv.getContext('2d'), T = TH[t];
    const W = () => (cv.width = innerWidth, cv.height = innerHeight);
    W(); window.onresize = W;
    const N = Math.min(46, Math.round(innerWidth / 26));
    const P = Array.from({ length: N }, () => ({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: 2 + Math.random() * 4, v: .35 + Math.random() * .8, a: Math.random() * 6.28, s: (Math.random() - .5) * .04, c: T.colors[Math.floor(Math.random() * T.colors.length)] }));
    const heart = (x, y, r) => { g.beginPath(); g.moveTo(x, y + r * .9); g.bezierCurveTo(x - r * 2, y - r * .4, x - r * .7, y - r * 1.8, x, y - r * .5); g.bezierCurveTo(x + r * .7, y - r * 1.8, x + r * 2, y - r * .4, x, y + r * .9); g.fill(); };
    const step = () => {
      if (!document.getElementById('alphaFx')) return;
      if (!document.querySelector('#loginUser')) { cv.remove(); return; }
      g.clearRect(0, 0, cv.width, cv.height);
      P.forEach(p => {
        p.y += p.v; p.a += p.s; p.x += Math.sin(p.a) * .5;
        if (p.y > cv.height + 10) { p.y = -10; p.x = Math.random() * cv.width; }
        g.fillStyle = p.c; g.globalAlpha = T.fx === 'snow' ? .85 : .75;
        if (T.fx === 'hearts') heart(p.x, p.y, p.r);
        else if (T.fx === 'confetti') { g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillRect(-p.r, -p.r / 2.5, p.r * 2, p.r / 1.25); g.restore(); }
        else if (T.fx === 'petals') { g.beginPath(); g.ellipse(p.x, p.y, p.r, p.r * 1.7, p.a, 0, 6.28); g.fill(); }
        else { g.shadowColor = '#64748b'; g.shadowBlur = 3; g.beginPath(); g.arc(p.x, p.y, p.r * .8, 0, 6.28); g.fill(); g.shadowBlur = 0; }
      });
      fxRaf = requestAnimationFrame(step);
    };
    fxRaf = requestAnimationFrame(step);
  }
  function applyTheme() {
    if (document.querySelector('#loginUser') && !st.thFetched) { st.thFetched = true; themeFetch(); }
    const t = themeNow();
    document.body.dataset.season = t || '';
    document.querySelectorAll('.alpha-acc, .alpha-band').forEach(e => { if (!t || e.dataset.t !== t) e.remove(); });
    if (!t) { fxStart(''); musicSync(); return; }
    document.querySelectorAll('.login-logo, .brand-logo').forEach(l => {
      if (!l.querySelector('.alpha-acc')) { const a = document.createElement('span'); a.className = 'alpha-acc alpha-acc-' + t; a.dataset.t = t; a.innerHTML = ACC[t]; l.appendChild(a); }
    });
    const card = document.querySelector('.login-wall');
    if (card && !card.querySelector('.alpha-band')) { const b = document.createElement('div'); b.className = 'alpha-band alpha-band-' + t; b.dataset.t = t; b.innerHTML = band(TH[t].band, t); card.prepend(b); }
    if (!document.getElementById('alphaFx')) fxStart(t);
    musicSync();
  }
  /* ---- musiquita del login (se genera en el navegador; no hay archivos) ---- */
  const MEL = {
    // Jingle Bells (J. Pierpont, 1857 · dominio público): [nota MIDI, tiempos]
    navidad: [[64,1],[64,1],[64,2],[64,1],[64,1],[64,2],[64,1],[67,1],[60,1.5],[62,.5],[64,4],[65,1],[65,1],[65,1.5],[65,.5],[65,1],[64,1],[64,1],[64,.5],[64,.5],[64,1],[62,1],[62,1],[64,1],[62,2],[67,2],
              [64,1],[64,1],[64,2],[64,1],[64,1],[64,2],[64,1],[67,1],[60,1.5],[62,.5],[64,4],[65,1],[65,1],[65,1.5],[65,.5],[65,1],[64,1],[64,1],[64,.5],[64,.5],[67,1],[67,1],[65,1],[62,1],[60,4]],
    // melodías propias tipo cajita musical
    patrias: [[67,1],[72,1],[76,1],[79,2],[76,1],[74,1],[72,1],[74,2],[71,1],[67,1],[71,1],[74,2],[72,1],[71,1],[69,1],[67,3]],
    muertos: [[69,1],[72,1],[76,1],[75,2],[72,1],[71,1],[69,1],[68,2],[64,1],[69,1],[72,1],[71,2],[68,1],[69,3]],
    valentin: [[72,1],[76,1],[79,1],[77,2],[76,1],[74,1],[72,1],[74,2],[69,1],[72,1],[76,1],[74,3]],
    madres: [[72,1],[74,1],[76,1],[79,2],[77,1],[76,1],[74,1],[72,2],[69,1],[71,1],[72,3]],
    carnaval: [[72,.5],[76,.5],[79,.5],[84,1],[79,.5],[76,.5],[77,1],[74,1],[71,.5],[74,.5],[77,.5],[79,1],[76,.5],[72,.5],[74,1],[72,2]]
  };
  const mus = { ctx: null, timer: null, on: false };
  function musicWanted() { try { return localStorage.getItem(MUS_KEY) === 'on'; } catch (e) { return false; } }
  function musicPlay(t) {
    musicStop();
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A || !MEL[t]) return;
    mus.ctx = mus.ctx || new A();
    try { mus.ctx.resume(); } catch (e) { /* */ }
    const ctx = mus.ctx, beat = t === 'carnaval' ? .32 : .42, mel = MEL[t];
    const note = (m, at, len, vol) => {
      const f = 440 * Math.pow(2, (m - 69) / 12), o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + .01); g.gain.exponentialRampToValueAtTime(.0008, at + Math.max(.5, len * 1.6));
      const g2 = ctx.createGain(); g2.gain.value = .25; o2.connect(g2); g2.connect(g); o.connect(g); g.connect(ctx.destination);
      o.start(at); o2.start(at); o.stop(at + len * 1.7 + .1); o2.stop(at + len * 1.7 + .1);
    };
    const loop = () => {
      if (!mus.on) return;
      let at = ctx.currentTime + .08, i = 0;
      mel.forEach(([m, d]) => { note(m, at, d * beat, .055); if (i++ % 4 === 0) note(m - 24, at, beat * 2, .025); at += d * beat; });
      mus.timer = setTimeout(loop, (at - ctx.currentTime + beat * 2) * 1000);
    };
    mus.on = true; loop();
  }
  function musicStop() { mus.on = false; clearTimeout(mus.timer); }
  function musicSync() {
    const t = themeNow(), login = !!document.querySelector('#loginUser');
    let b = document.getElementById('alphaMusicBtn');
    if (!login || !t) { if (b) b.remove(); musicStop(); return; }
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.id = 'alphaMusicBtn'; b.className = 'alpha-music'; b.onclick = musicToggle; document.body.appendChild(b); }
    b.textContent = mus.on ? '🔊' : '🔇'; b.title = mus.on ? 'APAGAR MÚSICA' : 'PRENDER MÚSICA';
    if (musicWanted() && !mus.on && !mus.armed) {   // el navegador pide un toque antes de sonar
      mus.armed = true;
      const go1 = () => { document.removeEventListener('pointerdown', go1, true); mus.armed = false; if (musicWanted() && document.querySelector('#loginUser') && !mus.on) { musicPlay(themeNow()); musicSync(); } };
      document.addEventListener('pointerdown', go1, true);
    }
  }
  function musicToggle(ev) {
    if (ev) ev.stopPropagation();
    const on = !mus.on;
    try { localStorage.setItem(MUS_KEY, on ? 'on' : 'off'); } catch (e) { /* */ }
    if (on) musicPlay(themeNow()); else musicStop();
    musicSync();
  }
  async function themeFetch() {   // en el login, sin sesión: qué tema escogió el ADMIN
    try { const r = await Sync.api('public.info', {}, { noAuth: true }); if (r && r.theme) { localStorage.setItem(TH_KEY, r.theme); applyTheme(); } } catch (e) { /* sin internet: se queda el último */ }
  }
  function themeCard() {
    if (!isAdm()) return '';
    const m = cfg().theme || 'auto', now = themeNow();
    const opts = [['auto', 'AUTOMÁTICO (SEGÚN LA FECHA)'], ['off', 'APAGADO']].concat(Object.keys(TH).map(k => [k, TH[k].name]));
    return `<div class="card section alpha-card"><h3>TEMA DE TEMPORADA</h3>
      <div class="muted">ADORNOS EN EL LOGO Y EN EL LOGIN, CON MUSIQUITA OPCIONAL (🔊, SOLO EN EL LOGIN). EN AUTOMÁTICO: NAVIDAD 1 DIC–6 ENE · CARNAVAL (JUEVES A MARTES ANTES DE CENIZA) · SAN VALENTÍN 7–14 FEB · MADRES 1–10 MAY · PATRIAS SEPTIEMBRE · MUERTOS 25 OCT–3 NOV.</div>
      <div class="row" style="gap:10px;align-items:end;margin-top:10px"><div class="field" style="margin:0"><label>TEMA</label><select id="themeSel">${opts.map(([k, n]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <button type="button" class="btn" onclick="Alpha.themeSave()">GUARDAR PARA TODOS</button></div>
      <div class="footnote">AHORA SE VE: <b>${now ? TH[now].name : 'SIN TEMA'}</b>.</div>
      <h4 style="margin-top:14px">ANIMACIONES AL TERMINAR</h4>
      <div class="muted">AL FINALIZAR UN MUEBLE: SELLO "CONTADO" Y AVANCE. AL TERMINAR TODO EL CHECKLIST: CONFETI, TROFEO Y PODIO DEL EQUIPO (CON LOS COLORES DE LA TEMPORADA).</div>
      <div class="actions"><button type="button" class="btn ${animOn() ? '' : 'secondary'}" onclick="Alpha.animSet(true)">ENCENDIDAS</button><button type="button" class="btn ${animOn() ? 'secondary' : ''}" onclick="Alpha.animSet(false)">APAGADAS</button>
      <button type="button" class="btn secondary" onclick="Alpha._celebAll()">VER EL GRAN FINAL</button></div></div>`;
  }
  function themeSave() { if (!isAdm()) return; const v = document.getElementById('themeSel').value; putSettings({ theme: v }); try { localStorage.setItem(TH_KEY, v); } catch (e) { /* */ } applyTheme(); toast('TEMA GUARDADO PARA TODOS.'); }

  /* ---------------- ALPHA 1.4 · REGISTRAR MOVIMIENTO con DEPARTAMENTO › LOTE › ARTÍCULO ---------------- */
  function mvState() { return (st.mv = st.mv || { dept: '', lot: '', sku: '' }); }
  function mvLotOpts(m) { return `<option value="">TODOS LOS LOTES</option>` + (m.dept ? getSortedLots(m.dept, false) : []).map(l => `<option value="${esc(l.name)}" ${m.lot === up(l.name) ? 'selected' : ''}>${esc(l.name)}</option>`).join(''); }
  function mvSkuOpts(m) {
    if (!m.dept) return '<option value="">— PRIMERO ESCOGE DEPARTAMENTO (O ESCANEA) —</option>';
    const list = getFilteredProducts({ dept: m.dept, lot: m.lot });
    if (!list.length) return '<option value="">SIN ARTÍCULOS</option>';
    return list.map(p => `<option value="${esc(p.sku)}" ${m.sku === up(p.sku) ? 'selected' : ''}>${esc(p.name)} — ${esc(p.sku)}${m.lot ? '' : ' (' + esc(p.lot) + ')'}</option>`).join('');
  }
  function moveSelectors() {
    const m = mvState();
    return `<div class="field"><label>1. DEPARTAMENTO</label><select id="whMvDept" onchange="Alpha.mvSet('dept',this.value)"><option value="">— ESCOGE —</option>${getSortedDepts(false).map(d => `<option value="${esc(d)}" ${m.dept === up(d) ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      <div class="field"><label>2. LOTE</label><select id="whMvLot" onchange="Alpha.mvSet('lot',this.value)">${mvLotOpts(m)}</select></div>
      <div class="field"><label>3. ARTÍCULO / SKU</label><select id="whSku" onchange="Alpha.mvSet('sku',this.value)">${mvSkuOpts(m)}</select></div>`;
  }
  /** Cambia los selectores en su lugar (sin redibujar la pantalla). */
  function mvSet(k, v) {
    const m = mvState();
    v = up(v);
    if (k === 'dept') { m.dept = v; m.lot = ''; m.sku = ''; }
    else if (k === 'lot') { m.lot = v; m.sku = ''; }
    else m.sku = v;
    const l = document.getElementById('whMvLot'), s = document.getElementById('whSku');
    if (k !== 'sku' && l) l.innerHTML = mvLotOpts(m);
    if (k !== 'sku' && s) { s.innerHTML = mvSkuOpts(m); m.sku = up(s.value || ''); }
  }
  function mvFromProduct(p) { const m = mvState(); m.dept = up(p.dept); m.lot = up(p.lot); m.sku = up(p.sku); }

  function quickPanel() {
    if (!st.quick) return '';
    const total = st.quickList.reduce((a, x) => a + x.qty, 0);
    return `<div class="alpha-quick">
      <div class="formrow">
        <div class="field"><label>REFERENCIA (FACTURA / RECEPCIÓN)</label><input id="qkRef" value="${esc(st.quickRef)}" oninput="Alpha.setQuickRef(this.value)" placeholder="EJ. FACTURA 5521"></div>
        <div class="field"><label>1. ESCANEA EL CÓDIGO</label><input id="qkCode" autocomplete="off" placeholder="ESCANEA O ESCRIBE EL SKU" onkeydown="if(event.key==='Enter'){event.preventDefault();Alpha.quickCode()}"></div>
        <div class="field"><label>2. CANTIDAD Y ENTER</label><input id="qkQty" type="number" min="1" step="1" value="1" onkeydown="if(event.key==='Enter'){event.preventDefault();Alpha.quickAdd()}"></div>
      </div>
      <div class="alpha-qk-cam">
        <div class="alpha-seg" role="group" aria-label="FORMA DE CAPTURA">
          <button type="button" id="qkModePz" class="${qkMode() === 'pz' ? 'on' : ''}" onclick="Alpha.setQkMode('pz')">📦 POR PIEZA</button>
          <button type="button" id="qkModeQty" class="${qkMode() === 'qty' ? 'on' : ''}" onclick="Alpha.setQkMode('qty')">🔢 POR CANTIDAD</button>
        </div>
        <button type="button" class="btn" id="qkCamBtn" onclick="Alpha.camOpen()">📷 ESCANEAR CON CÁMARA</button>
      </div>
      <div class="footnote">${qkMode() === 'pz' ? 'POR PIEZA: CADA LECTURA SUMA 1.' : 'POR CANTIDAD: ESCANEAS Y ESCRIBES CUÁNTAS PIEZAS.'} SE QUEDA ASÍ HASTA QUE LO CAMBIES.</div>
      <div id="qkMsg" class="muted"></div>
      <h4>CAPTURADO EN ESTA SESIÓN (${st.quickList.length} ARTÍCULOS · ${total} PZAS)</h4>
      ${st.quickList.length ? `<div class="tablewrap"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>CANT.</th></tr></thead><tbody>${st.quickList.slice().reverse().map(x => `<tr><td>${esc(x.sku)}</td><td>${esc(x.name)}</td><td><strong>+${x.qty}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">AÚN NO HAY CAPTURAS.</div>'}
      <div class="actions"><button type="button" class="btn" onclick="Alpha.quickToggle(false)">TERMINAR</button><button type="button" class="btn secondary" onclick="Alpha.quickUndo()" ${st.quickList.length ? '' : 'disabled'}>DESHACER ÚLTIMO</button></div>
      <div class="footnote">CADA CAPTURA ES UNA ENTRADA A BODEGA. FUNCIONA SIN INTERNET: SE GUARDA EN EL EQUIPO Y SE SINCRONIZA DESPUÉS.</div></div>`;
  }
  function quickCode() {
    const v = up(document.getElementById('qkCode').value);
    const p = v ? locateProductByCode(v) : null;
    const msg = document.getElementById('qkMsg');
    if (!p) { if (msg) msg.innerHTML = `<span class="pill black">NO EXISTE: ${esc(v)}</span>`; document.getElementById('qkCode').select(); return; }
    st.quickSku = p.sku;
    if (msg) msg.innerHTML = `${pill('green', p.sku)} ${esc(p.name)} · BODEGA ${p.warehouse}`;
    const q = document.getElementById('qkQty'); q.focus(); q.select();
  }
  function quickAdd() {
    if (isSup()) return toast('EL SUPERVISOR SOLO PUEDE CONSULTAR.');
    if (!st.quickSku) { const c = document.getElementById('qkCode'); if (c.value) quickCode(); if (!st.quickSku) return; }
    const p = db.products.find(x => x.sku === st.quickSku);
    const q = Number(document.getElementById('qkQty').value);
    if (!p) return;
    if (!Number.isInteger(q) || q < 1) return toast('CANTIDAD INVÁLIDA.');
    quickPush(p, q);
    st.quickSku = null;
    save(); render();
    setTimeout(() => { const c = document.getElementById('qkCode'); if (c) { c.value = ''; c.focus(); } const m = document.getElementById('qkMsg'); if (m) m.innerHTML = `${pill('green', '✔ ' + p.sku)} ${esc(p.name)} · +${q} REGISTRADO`; }, 30);
  }
  function quickPush(p, q) {
    p.warehouse += q;
    db.moves.push({ id: Date.now() + Math.floor(Math.random() * 1000), sku: p.sku, type: 'ENTRADA', qty: q, note: 'MODO RÁPIDO' + (st.quickRef ? ' · ' + up(st.quickRef) : ''), at: new Date().toISOString(), user: up(db.user) });
    // POR PIEZA: lecturas seguidas del mismo artículo se juntan en un renglón
    const last = st.quickList[st.quickList.length - 1];
    if (last && last.sku === p.sku && last.cam && q === 1 && last.mode === 'pz') { last.qty += 1; last.parts = (last.parts || 1) + 1; }
    else st.quickList.push({ sku: p.sku, name: p.name, qty: q, cam: !!st.cam, mode: st.cam ? qkMode() : '' });
  }
  /* ---------------- ALPHA 1.4 · cámara continua en MODO RÁPIDO ---------------- */
  const QK_MODE = 'suc301.alpha.qkmode';
  function qkMode() { try { return localStorage.getItem(QK_MODE) === 'qty' ? 'qty' : 'pz'; } catch (e) { return st.qkMode || 'pz'; } }
  function setQkMode(m) {
    m = m === 'qty' ? 'qty' : 'pz';
    st.qkMode = m;
    try { localStorage.setItem(QK_MODE, m); } catch (e) { /* */ }
    if (st.cam) { st.cam.pending = null; camPaint(); }
    render();
  }
  function beep(ok) {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (A) {
        st.audio = st.audio || new A();
        const o = st.audio.createOscillator(), g = st.audio.createGain();
        o.frequency.value = ok ? 1320 : 260; o.type = ok ? 'sine' : 'square'; g.gain.value = 0.12;
        o.connect(g); g.connect(st.audio.destination); o.start(); o.stop(st.audio.currentTime + (ok ? 0.09 : 0.3));
      }
    } catch (e) { /* */ }
    try { if (navigator.vibrate) navigator.vibrate(ok ? 60 : [80, 60, 80]); } catch (e) { /* */ }
  }
  function camSheet() {
    let el = document.getElementById('alphaCam');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'alphaCam'; el.className = 'alpha-cam';
    el.innerHTML = `<div class="alpha-cam-box">
      <div class="alpha-cam-top"><strong>📷 MODO RÁPIDO · CÁMARA</strong><button type="button" class="btn small" onclick="Alpha.camClose()">TERMINAR</button></div>
      <div class="alpha-seg alpha-cam-seg"><button type="button" data-m="pz" onclick="Alpha.setQkMode('pz')">📦 POR PIEZA</button><button type="button" data-m="qty" onclick="Alpha.setQkMode('qty')">🔢 POR CANTIDAD</button></div>
      <div class="alpha-cam-video"><video id="alphaCamVideo" playsinline muted autoplay></video><div class="alpha-cam-aim"></div></div>
      <div id="alphaCamLast" class="alpha-cam-last">APUNTA AL CÓDIGO DE BARRAS.</div>
      <div id="alphaCamQty" class="alpha-cam-qty hide"><label>CANTIDAD</label><input id="alphaCamQtyIn" type="number" min="1" step="1" inputmode="numeric" onkeydown="if(event.key==='Enter'){event.preventDefault();Alpha.camQtyOk()}"><button type="button" class="btn" onclick="Alpha.camQtyOk()">AGREGAR</button><button type="button" class="btn secondary" onclick="Alpha.camQtyCancel()">OTRO</button></div>
      <div id="alphaCamSum" class="alpha-cam-sum"></div>
    </div>`;
    document.body.appendChild(el);
    return el;
  }
  function camPaint(msg, kind) {
    const c = st.cam;
    if (!c) return;
    const el = camSheet();
    el.querySelectorAll('.alpha-cam-seg button').forEach(b => b.classList.toggle('on', b.dataset.m === qkMode()));
    if (msg != null) { const l = document.getElementById('alphaCamLast'); l.innerHTML = msg; l.className = 'alpha-cam-last ' + (kind || ''); }
    const q = document.getElementById('alphaCamQty');
    q.classList.toggle('hide', !c.pending);
    const total = st.quickList.reduce((a, x) => a + x.qty, 0);
    document.getElementById('alphaCamSum').textContent = `EN ESTA SESIÓN: ${st.quickList.length} RENGLÓN(ES) · ${total} PZAS`;
  }
  async function camOpen() {
    if (isSup()) return toast('EL SUPERVISOR SOLO PUEDE CONSULTAR.');
    if (!navigator.mediaDevices?.getUserMedia || !('BarcodeDetector' in window)) return toast('CÁMARA NO SOPORTADA EN ESTE NAVEGADOR: USA EL LECTOR O ESCRIBE EL CÓDIGO.');
    if (st.cam) return;
    try { if (typeof stopCameraScanner === 'function') stopCameraScanner(); } catch (e) { /* */ }
    st.cam = { last: '', at: 0, pending: null, busy: false };
    camSheet(); camPaint('ABRIENDO CÁMARA…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!st.cam) { stream.getTracks().forEach(t => t.stop()); return; }
      st.cam.stream = stream;
      const v = document.getElementById('alphaCamVideo');
      v.srcObject = stream;
      try { await v.play(); } catch (e) { /* */ }
      const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code'] });
      camPaint('APUNTA AL CÓDIGO DE BARRAS.');
      st.cam.timer = setInterval(async () => {
        const c = st.cam;
        if (!c || c.busy || c.pending || v.readyState < 2) return;
        c.busy = true;
        try { const r = await det.detect(v); if (r && r.length) camRead(r[0].rawValue); } catch (e) { /* */ }
        if (st.cam) st.cam.busy = false;
      }, 220);
    } catch (e) { camClose(); toast('NO SE PUDO ABRIR LA CÁMARA (REVISA EL PERMISO).'); }
  }
  function camRead(raw) {
    const c = st.cam;
    if (!c) return;
    const v = up(raw).replace(/\s+/g, '');
    if (!v) return;
    const now = Date.now();
    if (v === c.last && now - c.at < 1300) return;      // la misma etiqueta frente a la cámara no cuenta doble
    c.last = v; c.at = now;
    const p = locateProductByCode(v);
    if (!p) { beep(false); camPaint(`<span class="pill black">NO EXISTE: ${esc(v)}</span> NO SE SUMÓ NADA.`, 'bad'); return; }
    if (qkMode() === 'qty') {
      c.pending = p;
      beep(true);
      camPaint(`${pill('green', p.sku)} ${esc(p.name)}<br>¿CUÁNTAS PIEZAS?`, 'ask');
      const inp = document.getElementById('alphaCamQtyIn'); inp.value = ''; setTimeout(() => inp.focus(), 20);
      return;
    }
    camAdd(p, 1);
  }
  function camAdd(p, q) {
    quickPush(p, q);
    save(); render();
    beep(true);
    const mine = st.quickList.filter(x => x.sku === p.sku).reduce((a, x) => a + x.qty, 0);
    camPaint(`${pill('green', '✔ +' + q)} <strong>${esc(p.name)}</strong> · ${esc(p.sku)}<br>LLEVAS <strong>${mine}</strong> PZ DE ESTE ARTÍCULO · BODEGA AHORA ${p.warehouse}`, 'ok');
  }
  function camQtyOk() {
    const c = st.cam;
    if (!c || !c.pending) return;
    const q = Number(document.getElementById('alphaCamQtyIn').value);
    if (!Number.isInteger(q) || q < 1) { beep(false); return toast('CANTIDAD INVÁLIDA.'); }
    const p = db.products.find(x => x.sku === c.pending.sku) || c.pending;
    c.pending = null; c.last = ''; 
    camAdd(p, q);
  }
  function camQtyCancel() { if (st.cam) { st.cam.pending = null; st.cam.last = ''; camPaint('APUNTA AL CÓDIGO DE BARRAS.'); } }
  function camClose() {
    const c = st.cam;
    st.cam = null;
    if (c) { clearInterval(c.timer); try { (c.stream ? c.stream.getTracks() : []).forEach(t => t.stop()); } catch (e) { /* */ } }
    const el = document.getElementById('alphaCam');
    if (el) el.remove();
    if (page === 'warehouse') render();
  }
  function quickUndo() {
    let last = st.quickList[st.quickList.length - 1];
    if (!last) return;
    if (last.parts > 1) { last.parts--; last.qty--; last = { sku: last.sku, name: last.name, qty: 1 }; }
    else st.quickList.pop();
    const p = db.products.find(x => x.sku === last.sku);
    if (p) {
      p.warehouse = Math.max(0, p.warehouse - last.qty);
      db.moves.push({ id: Date.now(), sku: p.sku, type: 'CORRECCIÓN MODO RÁPIDO', qty: -last.qty, note: 'SE DESHIZO LA ÚLTIMA CAPTURA' + (st.quickRef ? ' · ' + up(st.quickRef) : ''), at: new Date().toISOString(), user: up(db.user) });
      save();
    }
    render(); toast('SE DESHIZO: ' + last.sku + ' (' + last.qty + ' PZ).');
    setTimeout(() => document.getElementById('qkCode')?.focus(), 30);
  }
  function quickToggle(v) { if (!v && st.cam) camClose(); st.quick = !!v; if (!v) { st.quickList = []; st.quickSku = null; } render(); if (v) setTimeout(() => document.getElementById('qkCode')?.focus(), 40); }

  function unknownCard() {
    const u = st.unknown;
    if (!u || !u.length) return '';
    const ready = u.filter(x => x.inCatalog);
    return `<div class="card alpha-card"><h3>SKU NO ENCONTRADOS (${u.length}) <button type="button" class="btn small secondary" onclick="Alpha.refreshUnknown()">ACTUALIZAR</button></h3>
      <div class="muted">CÓDIGOS QUE VINIERON EN UN EXCEL PERO NO EXISTEN EN EL CATÁLOGO. NO MOVIERON EXISTENCIAS. TAMBIÉN ESTÁN EN LA PESTAÑA "SKU NO ENCONTRADOS" DE SHEETS.</div>
      ${ready.length ? `<div class="notice">${ready.length} YA SE DIERON DE ALTA EN EL CATÁLOGO: PUEDES AGREGAR SUS PIEZAS A BODEGA.</div>` : ''}
      <div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>LOTE</th><th>CANTIDAD</th><th>VENDEDOR</th><th>ARCHIVO</th><th>ACCIÓN</th></tr></thead><tbody>${u.slice(0, 200).map(x => `<tr class="${x.inCatalog ? '' : 'alpha-unknown'}"><td>${esc(x.sku)}${x.note ? `<br><small>${esc(x.note)}</small>` : ''}</td><td>${esc(C.fixText(x.lot))}</td><td>${x.qty}</td><td>${esc(x.vendor)}</td><td>${esc(x.file)}</td>
        <td>${x.inCatalog && isAdm() ? `<button type="button" class="btn small" onclick="Alpha.unknownApply('${esc(x.sku)}',true)">AGREGAR ${x.qty} PZ</button> <button type="button" class="btn small secondary" onclick="Alpha.unknownApply('${esc(x.sku)}',false)">QUITAR</button>` : (x.inCatalog ? 'YA EN CATÁLOGO' : '—')}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  async function unknownApply(sku, add) {
    if (!online()) return;
    if (add && !confirm(`¿AGREGAR A BODEGA LAS PIEZAS GUARDADAS DE ${sku}?`)) return;
    try { const r = await call('wh.unknownApply', { sku, add }); st.unknown = r.rows; toast(r.message); await Sync.syncNow(); } catch (e) { toast(e.message || 'NO SE PUDO.'); }
    render();
  }

  function warehouseCards() {
    const c = st.count || {};
    const adm = isAdm();
    const countPanel = adm ? (c.open
      ? `<div class="alpha-count open"><h4>CONTEO GENERAL ABIERTO <span class="muted">· INICIADO ${esc(fmtDay(c.startedAt))} POR ${esc(c.startedBy || '')}</span></h4>
          ${(c.files || []).length ? `<div class="tablewrap"><table><thead><tr><th>ARCHIVO</th><th>VENDEDOR</th><th>CÓDIGOS</th><th>PIEZAS</th></tr></thead><tbody>${c.files.map(f => `<tr><td>${esc(f.file)}</td><td>${esc(f.vendor)}</td><td>${f.skus}</td><td>${f.pieces}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SUBE LOS ARCHIVOS DEL CONTEO (UNO O VARIOS).</div>'}
          <div class="field"><label>SUBIR ARCHIVO DEL CONTEO (.XLSX / .XLS / .CSV)</label><input type="file" accept=".xlsx,.xls,.csv" onchange="Alpha.pickImport(this,'count')"></div>
          <div class="actions"><button type="button" class="btn" onclick="Alpha.countAction('finish')" ${(c.files || []).length ? '' : 'disabled'}>TERMINAR CONTEO GENERAL</button><button type="button" class="btn secondary" onclick="Alpha.countAction('cancel')">CANCELAR CONTEO</button></div></div>`
      : `<div class="alpha-count"><h4>CONTEO GENERAL (CADA 3–4 MESES)</h4><div class="muted">REINICIA LA BODEGA: AL TERMINAR, QUEDA SOLO LO QUE TRAEN LOS ARCHIVOS DEL CONTEO Y LO QUE NO VINO QUEDA EN 0. ANTES SE GUARDA UN RESPALDO EN DRIVE.</div>
          <button type="button" class="btn secondary" onclick="Alpha.countAction('start')">INICIAR CONTEO GENERAL</button></div>`) : '';
    return `<div class="card alpha-card"><div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">IMPORTAR BODEGA DESDE EXCEL <span class="alpha-new">${LABEL}</span></h3>
        <button type="button" class="btn ${st.quick ? 'secondary' : ''}" onclick="Alpha.quickToggle(${!st.quick})">⚡ ${st.quick ? 'CERRAR MODO RÁPIDO' : 'MODO RÁPIDO CON ESCÁNER'}</button></div>
      ${quickPanel()}
      <div class="field"><label>SUMAR A LO QUE HAY · TU REPORTE DE INVENTARIO (CÓDIGO EN G, LOTE EN H, CANTIDAD EN K)</label><input type="file" accept=".xlsx,.xls,.csv" onchange="Alpha.pickImport(this,'add')" ${c.open ? 'disabled' : ''}></div>
      ${c.open ? '<div class="notice">HAY UN CONTEO GENERAL ABIERTO: LOS ARCHIVOS SE SUBEN DENTRO DEL CONTEO.</div>' : ''}
      ${importPreview()}
      ${countPanel}
      <div class="footnote">CADA ARCHIVO SUMA SUS PIEZAS. UN MISMO INVENTARIO NO SE APLICA DOS VECES AUNQUE TENGA OTRO NOMBRE. IMPORTAR NECESITA INTERNET.</div></div>
      ${unknownCard()}`;
  }

  /* ---------------------------------------- dashboard ---------------------------------------- */
  function dashMetrics() {
    const scope = scopeMuebles(), last = lastMap();
    const late = scope.filter(m => C.staleLevel(daysOf(m.id, last), cfg()) === 'red').length;
    const bring = bringFor(scope).reduce((a, g) => a + g.rows.length, 0);
    return `<div class="card alpha-click" onclick="go('checklist')"><div class="metric-icon">⏱</div><div class="metric">${late}</div><div class="muted">MUEBLES ATRASADOS DE CONTEO</div></div>` +
      `<div class="card alpha-click" onclick="Alpha.openBring('auto')"><div class="metric-icon">⬇</div><div class="metric">${bring}</div><div class="muted">ARTÍCULOS POR BAJAR DE BODEGA</div></div>`;
  }
  function scoreRow(s, rank) {
    return `<tr><td>${rank}</td><td><strong>${esc(s.name)}</strong></td><td>${s.muebles}</td><td>${s.pCount}%</td><td>${s.pGreen}%</td><td>${s.pAlerts}%</td><td>${s.auto}</td><td>${s.evalScore === null ? '<span class="muted">SIN EVALUAR</span>' : s.evalScore}</td><td><span class="alpha-score">${s.total}</span></td></tr>`;
  }
  const SCORE_HEAD = '<tr><th>#</th><th>RESPONSABLE</th><th>MUEBLES</th><th>CONTADOS A TIEMPO</th><th>EN VERDE</th><th>SIN AVISOS</th><th>AUTOMÁTICO</th><th>EVALUACIÓN</th><th>PUNTAJE</th></tr>';
  function teamSection() {
    const c = cfg();
    const scores = C.scores(data(), thisWeek(), Date.now());
    const u = me();
    const legend = `<div class="footnote">PUNTAJE 0–100 = ${c.autoWeight}% AUTOMÁTICO (MUEBLES CONTADOS A TIEMPO, POSICIONES EN VERDE Y SIN AVISOS DE BAJAR) + ${100 - c.autoWeight}% EVALUACIÓN SEMANAL DEL ADMINISTRADOR. SEMANA SIN EVALUAR = 100% AUTOMÁTICO.</div>`;
    if (isAdm() || isSup()) {
      return `<div class="card section alpha-card"><h3>EQUIPO · PUNTAJE DE ORDEN · SEMANA ${fmtWeek(thisWeek())}</h3>
        ${scores.length ? `<div class="tablewrap"><table><thead>${SCORE_HEAD}</thead><tbody>${scores.map((s, i) => scoreRow(s, i + 1)).join('')}</tbody></table></div>` : '<div class="empty">AÚN NO HAY RESPONSABLES ASIGNADOS A LOS MUEBLES. ASÍGNALOS EN ADMINISTRACIÓN O EN LA FICHA DE CADA MUEBLE.</div>'}${legend}</div>`;
    }
    const mine = scores.find(s => u && s.userId === u.id);
    if (!mine) return '';
    const ms = allMuebles().filter(m => m.owner === u.id), last = lastMap();
    return `<div class="card section alpha-card"><h3>MI PUNTAJE DE ORDEN · SEMANA ${fmtWeek(thisWeek())}</h3>
      <div class="alpha-myscore"><div class="alpha-score big">${mine.total}</div><div>AUTOMÁTICO <strong>${mine.auto}</strong> · EVALUACIÓN <strong>${mine.evalScore === null ? 'SIN EVALUAR' : mine.evalScore}</strong><br>CONTADOS A TIEMPO ${mine.pCount}% · EN VERDE ${mine.pGreen}% · SIN AVISOS ${mine.pAlerts}%</div></div>
      <h4>MIS MUEBLES (${ms.length})</h4><div class="alpha-today-list">${ms.map(m => { const d = daysOf(m.id, last); return `<button type="button" class="alpha-today-item ${C.staleLevel(d, c)}" onclick="Alpha.openFicha('${esc(m.id)}')"><strong>${esc(m.name)}</strong><small>${esc(m.lotName)}</small><span>${esc(daysText(d))}</span></button>`; }).join('')}</div>${legend}</div>`;
  }

  /* ----------------------------------------- reportes ----------------------------------------- */
  function onReportTab(t) { if (t === 'nomove') nomoveLoad(st.nomoveDays); if (t === 'scores') loadHistory(); }
  async function nomoveLoad(days) {
    st.nomoveDays = days;
    if (!navigator.onLine) { render(); return; }
    st.nomove[days] = st.nomove[days] || { loading: true, rows: [] }; render();
    try { const r = await call('report.noMovement', { days }); st.nomove[days] = r; } catch (e) { st.nomove[days] = { error: e.message, rows: [] }; }
    render();
  }
  function noMovementTab() {
    const r = st.nomove[st.nomoveDays] || {};
    const q = up(reportFilters.search);
    const rows = (r.rows || []).filter(x => (!reportFilters.dept || up(x.dept) === reportFilters.dept) && (!reportFilters.lot || up(x.lot) === reportFilters.lot) && (!q || x.sku.includes(q) || up(x.name).includes(q)));
    return `<div class="notice">ARTÍCULOS ACTIVOS SIN NINGÚN MOVIMIENTO EN EL KARDEX (VENTAS, ENTRADAS, RESURTIDOS, CONTEOS) EN LOS ÚLTIMOS DÍAS ELEGIDOS. REQUIERE CONEXIÓN.${r.since ? ' EL KARDEX TIENE REGISTROS DESDE ' + esc(fmtDay(r.since)) + '.' : ''}</div>
      <div class="actions" style="margin-bottom:10px">${[30, 60, 90].map(d => `<button type="button" class="btn small ${st.nomoveDays === d ? '' : 'secondary'}" onclick="Alpha.nomoveLoad(${d})">${d} DÍAS</button>`).join('')}
        <button type="button" class="btn small secondary" onclick="Alpha.exportNomove()">EXPORTAR A EXCEL (.XLSX)</button></div>
      ${r.loading ? '<div class="empty">CARGANDO…</div>' : r.error ? `<div class="empty">${esc(r.error)}</div>` : rows.length ? `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>SKU</th><th>DESCRIPCIÓN</th><th>PISO</th><th>BODEGA</th><th>ÚLTIMO MOVIMIENTO</th><th>DÍAS</th></tr></thead><tbody>${rows.slice(0, 500).map(x => `<tr><td>${esc(x.dept)}</td><td>${esc(x.lot)}</td><td>${esc(x.sku)}</td><td>${esc(x.name)}</td><td>${x.floor}</td><td>${x.warehouse}</td><td>${x.lastAt ? esc(fmtDay(x.lastAt)) : 'SIN MOVIMIENTOS'}</td><td><strong>${x.days === null ? '—' : x.days}</strong></td></tr>`).join('')}</tbody></table></div><div class="footnote">${rows.length} ARTÍCULOS${rows.length > 500 ? ' (SE MUESTRAN 500; EXPORTA PARA VER TODOS)' : ''}.</div>` : `<div class="empty">${navigator.onLine ? 'NO HAY ARTÍCULOS SIN MOVIMIENTO EN ESE PERIODO.' : 'SIN CONEXIÓN.'}</div>`}`;
  }
  function exportNomove() {
    const r = st.nomove[st.nomoveDays];
    if (!r || !r.rows) return toast('PRIMERO CARGA EL REPORTE.');
    const aoa = [['DEPARTAMENTO', 'LOTE', 'SKU', 'DESCRIPCIÓN', 'PISO', 'BODEGA', 'ÚLTIMO MOVIMIENTO', 'DÍAS SIN MOVIMIENTO']].concat(r.rows.map(x => [x.dept, x.lot, x.sku, x.name, x.floor, x.warehouse, x.lastAt ? fmtDay(x.lastAt) : 'SIN MOVIMIENTOS', x.days === null ? '' : x.days]));
    xlsx(aoa, 'SIN MOVIMIENTO ' + st.nomoveDays + ' DIAS', `SUC301_SIN_MOVIMIENTO_${st.nomoveDays}_DIAS.xlsx`);
  }
  function xlsx(aoa, sheet, name) {
    if (typeof XLSX === 'undefined') return download(name.replace('.xlsx', '.csv'), aoa.map(r => r.map(csv).join(',')).join('\n'), 'text/csv');
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet.slice(0, 31)); XLSX.writeFile(wb, name);
  }
  async function loadHistory() {
    if (!navigator.onLine) return;
    try { const r = await call('team.history'); st.history = r.rows; render(); } catch (e) { /* sin conexión */ }
  }
  function scoresTab() {
    const u = me();
    const k = cyc();
    let scores = C.cycleScores(data(), k.current, Date.now());
    if (!isEval()) scores = scores.filter(x => u && x.userId === u.id);
    const hist = st.history || [];
    return `<div class="notice">EL PUNTAJE SALE DE CADA CHECKLIST (CADA 15 DÍAS): % DE POSICIONES SIN FALLA EN LOS MUEBLES DE CADA RESPONSABLE. EL DETALLE ESTÁ EN EL APARTADO EVALUACIÓN.${!isEval() ? ' SOLO VES TU PROPIO PUNTAJE.' : ''} <button type="button" class="btn small secondary" onclick="go('evaluation')">IR A EVALUACIÓN</button></div>
      <h3>CHECKLIST EN CURSO</h3>
      ${scores.length ? `<div class="tablewrap"><table><thead><tr><th>#</th><th>RESPONSABLE</th><th>MUEBLES</th><th>POSICIONES</th><th>CON FALLA</th><th>SIN SURTIR</th><th>PUNTAJE</th></tr></thead><tbody>${scores.map((x, i) => `<tr><td>${i + 1}</td><td><strong>${esc(x.name)}</strong></td><td>${x.muebles}</td><td>${x.positions}</td><td>${x.faulted}</td><td>${x.sinSurtir}</td><td><span class="alpha-score">${x.total}</span></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN RESPONSABLES CON MUEBLES ASIGNADOS.</div>'}
      <h3>HISTORIAL <button type="button" class="btn small secondary" onclick="Alpha.loadHistory()">ACTUALIZAR</button> <button type="button" class="btn small secondary" onclick="Alpha.exportScores()">EXPORTAR A EXCEL (.XLSX)</button></h3>
      ${hist.length ? `<div class="tablewrap"><table><thead><tr><th>CHECKLIST / SEMANA</th><th>RESPONSABLE</th><th>MUEBLES</th><th>FALLAS MARCADAS</th><th>SIN SURTIR</th><th>PUNTAJE</th></tr></thead><tbody>${hist.map(h => `<tr><td>${h.cycle ? 'TERMINADO ' + esc(fmtDay(h.week)) : 'SEMANA ' + esc(fmtWeek(h.week))}</td><td>${esc(h.name)}</td><td>${h.muebles}</td><td>${h.cycle ? h.faults : '—'}</td><td>${h.cycle ? h.sinSurtir : '—'}</td><td><span class="alpha-score">${h.total}</span></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${navigator.onLine ? 'TODAVÍA NO HAY CHECKLISTS CERRADOS (SE GUARDAN AL VENCER EL PLAZO DE SURTIDO).' : 'SIN CONEXIÓN.'}</div>`}`;
  }
  function exportScores() {
    const aoa = [['CHECKLIST / SEMANA', 'RESPONSABLE', 'MUEBLES', 'FALLAS MARCADAS', 'SIN SURTIR', 'PUNTAJE']].concat((st.history || []).map(h => [h.cycle ? 'TERMINADO ' + h.week : 'SEMANA ' + h.week, h.name, h.muebles, h.cycle ? h.faults : '', h.cycle ? h.sinSurtir : '', h.total]));
    xlsx(aoa, 'PUNTAJES', 'SUC301_PUNTAJES.xlsx');
  }


  /* ------------------------------------- administración ------------------------------------- */
  function adminCard() {
    if (!isAdm()) return '';
    const c = cfg();
    const users = (db.users || []).filter(u => u.active !== false && u.role !== 'SUPERVISOR');
    const ms = allMuebles().sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lotName, b.lotName) || cmpAlpha(a.name, b.name));
    const pub = st.publish;
    return `<div class="card section alpha-card"><h3>${LABEL} · CONTROL</h3>
      <h4>PUBLICAR CAMBIOS HECHOS EN SHEETS</h4>
      <div class="muted">EDITA O AGREGA ARTÍCULOS EN LA PESTAÑA <strong>PRODUCTOS</strong> DE GOOGLE SHEETS Y DESPUÉS PULSA EL BOTÓN. SE REVISAN SKU REPETIDO, DEPARTAMENTO, LOTE Y NÚMEROS; LAS FILAS CON ERROR SE MARCAN EN LA HOJA (COLUMNA error_publicacion) Y NO SE PUBLICAN.</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.publish()">PUBLICAR CAMBIOS HECHOS EN SHEETS</button></div>
      ${pub ? `<div class="notice">${esc(pub.message)}</div>${pub.errors && pub.errors.length ? `<div class="tablewrap"><table><thead><tr><th>FILA</th><th>SKU</th><th>ERROR</th></tr></thead><tbody>${pub.errors.map(e => `<tr><td>${e.row}</td><td>${esc(e.sku)}</td><td>${esc(e.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}` : ''}
      <h4>REPORTE SEMANAL</h4>
      <div class="muted">CADA LUNES A LAS 7:00 (HORA DE LA PAZ, BCS) SE GUARDA EN DRIVE, CARPETA "INVENTARIO SUC 301 · REPORTES", CON FALTANTES, EXCEDENTES, DIFERENCIAS CONTRA INTELISIS, MOVIMIENTOS DE LA SEMANA Y PUNTAJES. SI EVALUASTE TARDE, GENÉRALO DE NUEVO.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.weeklyNow()">GENERAR REPORTE DE LA SEMANA PASADA AHORA</button></div>
      <h4>REVISAR CATÁLOGO (CÓDIGOS NO VÁLIDOS)</h4>
      <div class="muted">BUSCA ARTÍCULOS CUYO CÓDIGO NO ES UN CÓDIGO (EJ. "DESCRIPCIÓN", DE UNA FILA DE TÍTULOS DE UN EXCEL) Y LOS PASA AL ARTÍCULO CORRECTO: EL QUE TIENE LA MISMA DESCRIPCIÓN Y LOTE, O EL CÓDIGO QUE TIENE EL MUEBLE EN ESA POSICIÓN. TAMBIÉN AVISA SI UN CÓDIGO ESTÁ EN DOS FILAS DE LA HOJA. PRIMERO VES LA LISTA.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.auditCatalog(false)">REVISAR CATÁLOGO</button></div>
      ${auditBlock()}
      <h4>CORREGIR CÓDIGOS SIN 0 (SEGÚN LOS MUEBLES)</h4>
      <div class="muted">SI EXCEL LE QUITÓ EL 0 A UN CÓDIGO DEL CATÁLOGO, PERO EL MUEBLE LO TIENE CON 0, EL ARTÍCULO PASA AL CÓDIGO CON 0 (CON SUS PIEZAS). ASÍ SE UNEN LOS CÍRCULOS DEL CHECKLIST Y LA LISTA DE INVENTARIOS. PRIMERO VES LA LISTA.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.zeroFix(false)">REVISAR CÓDIGOS SIN 0</button></div>
      ${zeroBlock()}
      <h4>UNIR DUPLICADOS</h4>
      <div class="muted">BUSCA ARTÍCULOS REPETIDOS (MISMO CÓDIGO CON Y SIN 0 INICIAL, O MISMA DESCRIPCIÓN Y LOTE). ELIGES EL CÓDIGO CORRECTO: LAS PIEZAS Y LAS POSICIONES DE LOS LAYOUTS PASAN A ÉL Y LOS DEMÁS SE DESACTIVAN (NO SE BORRAN). QUEDA EN EL KARDEX.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.findDuplicates()">BUSCAR DUPLICADOS</button></div>
      ${dupBlock()}
      <h4>BORRAR CATÁLOGO DESDE 0</h4>
      <div class="muted">DEJA EL CATÁLOGO VACÍO PARA VOLVER A IMPORTARLO (IMPORTAR CATÁLOGO DESDE EXCEL). ANTES SE GUARDA UN RESPALDO COMPLETO EN DRIVE. SE CONSERVAN USUARIOS, LOTES, LAYOUTS, CONTEOS Y KARDEX. LAS PIEZAS QUE TENÍAN LOS ARTÍCULOS QUEDAN REGISTRADAS EN EL KARDEX.</div>
      <div class="actions"><button type="button" class="btn danger" onclick="Alpha.wipeCatalog()">BORRAR CATÁLOGO COMPLETO</button></div>
      <h4>MOTIVO EN AJUSTES DE INVENTARIO</h4>
      <div class="formrow">
        <div class="field"><label>MOTIVO OBLIGATORIO SI LA DIFERENCIA ES MAYOR A (PIEZAS)</label><input type="number" min="0" id="cfgMotive" value="${c.motiveLimit}"></div>
      </div><button type="button" class="btn secondary" onclick="Alpha.saveCfg()">GUARDAR</button>
      <div class="notice">LOS RESPONSABLES POR MUEBLE, LOS DÍAS SIN CONTAR, LA LISTA DE FALLAS Y EL PUNTAJE AHORA ESTÁN EN EL APARTADO <strong>EVALUACIÓN</strong> DEL MENÚ. <button type="button" class="btn small secondary" onclick="go('evaluation')">IR A EVALUACIÓN</button></div>
    </div>`;
  }
  function dupBlock() {
    const d = st.dups;
    if (!d) return '';
    if (d.loading) return '<div class="empty">BUSCANDO…</div>';
    if (!d.groups.length) return '<div class="notice">NO HAY DUPLICADOS. EL CATÁLOGO ESTÁ LIMPIO.</div>';
    return `<div class="notice">${d.groups.length} GRUPO(S) DE POSIBLES DUPLICADOS. MARCA EL CÓDIGO CORRECTO DE CADA UNO Y PULSA UNIR.</div>` + d.groups.map((g, gi) => `<div class="alpha-dup card">
      <strong>${esc(g.type)}</strong>${g.suggested ? ' · <span class="muted">SUGERIDO: EL CÓDIGO CON 0 (EXCEL SUELE QUITARLO)</span>' : ''}
      <div class="tablewrap"><table><thead><tr><th>CORRECTO</th><th>SKU</th><th>DESCRIPCIÓN</th><th>LOTE</th><th>PISO</th><th>BODEGA</th><th>POSICIONES</th></tr></thead><tbody>${g.items.map(it => `<tr>
        <td><input type="radio" name="dup-${gi}" value="${esc(it.sku)}" ${it.sku === (g.suggested || g.items[0].sku) ? 'checked' : ''}></td><td><strong>${esc(it.sku)}</strong></td><td>${esc(it.name)}</td><td>${esc(it.lot)}</td><td>${it.floor}</td><td>${it.warehouse}</td><td>${it.positions.length ? esc(it.positions.join(', ')) : '—'}</td></tr>`).join('')}</tbody></table></div>
      <button type="button" class="btn small" onclick="Alpha.mergeGroup(${gi})">UNIR EN EL CÓDIGO MARCADO</button></div>`).join('');
  }
  async function findDuplicates() {
    if (!online('BUSCAR DUPLICADOS NECESITA INTERNET.')) return;
    st.dups = { loading: true, groups: [] }; render();
    try { if (Sync.hasPendingWork()) await Sync.syncNow(); st.dups = await call('catalog.duplicates'); } catch (e) { st.dups = null; toast(e.message || 'NO SE PUDO BUSCAR.'); }
    render();
  }
  async function mergeGroup(gi) {
    const g = st.dups && st.dups.groups[gi];
    if (!g || !online()) return;
    const sel = document.querySelector(`input[name="dup-${gi}"]:checked`);
    const keep = sel ? sel.value : '';
    const drop = g.items.map(i => i.sku).filter(s => s !== keep);
    const pcs = g.items.filter(i => i.sku !== keep).reduce((a, i) => a + i.floor + i.warehouse, 0);
    if (!confirm(`¿UNIR EN ${keep}?\n\nSE DESACTIVAN: ${drop.join(', ')}\nPASAN ${pcs} PIEZA(S) Y SUS POSICIONES A ${keep}.`)) return;
    try { const r = await call('catalog.merge', { keep, drop }); st.dups = r; toast(r.message); await Sync.syncNow(); } catch (e) { toast(e.message || 'NO SE PUDO UNIR.'); }
    render();
  }
  function saveCfg() {
    if (!isAdm()) return;
    const v = id => Number(document.getElementById(id).value);
    const n = { motiveLimit: v('cfgMotive') };
    if (!Number.isFinite(n.motiveLimit) || n.motiveLimit < 0) return toast('REVISA EL NÚMERO.');
    putSettings(n); toast('GUARDADO PARA TODOS LOS USUARIOS.');
  }
  async function publish() {
    if (!online('PUBLICAR NECESITA INTERNET.')) return;
    try {
      if (Sync.hasPendingWork()) await Sync.syncNow();
      const r = await call('sheets.publish');
      st.publish = r; toast(r.message);
      await Sync.syncNow();
      for (const p of r.pendingUnknown || []) {
        if (confirm(`${p.sku} TENÍA ${p.qty} PIEZAS EN EL ÚLTIMO CONTEO (SKU NO ENCONTRADO). ¿AGREGARLAS A BODEGA?`)) {
          try { const x = await call('wh.unknownApply', { sku: p.sku, add: true }); toast(x.message); } catch (e) { toast(e.message); }
        }
      }
      if ((r.pendingUnknown || []).length) await Sync.syncNow();
    } catch (e) { toast(e.message || 'NO SE PUDO PUBLICAR.'); }
    render();
  }
  async function wipeCatalog() {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR.');
    if (!online('BORRAR EL CATÁLOGO NECESITA INTERNET.')) return;
    const n = db.products.length, pcs = db.products.reduce((a, p) => a + Number(p.floor || 0) + Number(p.warehouse || 0), 0);
    if (!confirm(`¿BORRAR LOS ${n} ARTÍCULOS DEL CATÁLOGO?\n\nSE PIERDEN ${pcs} PIEZAS DE PISO Y BODEGA (QUEDAN EN EL KARDEX).\nPRIMERO SE GUARDA UN RESPALDO EN DRIVE.\nDESPUÉS IMPORTA TU CATÁLOGO DESDE EXCEL.`)) return;
    if (prompt('ESCRIBE BORRAR CATALOGO PARA CONFIRMAR:') !== 'BORRAR CATALOGO') return toast('NO SE BORRÓ.');
    toast('GUARDANDO RESPALDO Y BORRANDO…');
    try { if (Sync.hasPendingWork()) await Sync.syncNow(); const r = await call('catalog.wipe', { confirm: 'BORRAR CATALOGO' }); await Sync.syncNow(); toast(r.message); }
    catch (e) { toast(e.message || 'NO SE PUDO BORRAR.'); }
    render();
  }
  async function weeklyNow() {
    if (!online()) return;
    toast('GENERANDO REPORTE…');
    try { const r = await call('report.weeklyNow'); toast(r.message); st.history = null; } catch (e) { toast(e.message || 'NO SE PUDO GENERAR.'); }
  }

  /* --------------------------------------- envolturas --------------------------------------- */
  function wrapAll() {
    const _render = render;
    render = function () {
      const snap = st.lastPage === page ? scrollSnap() : null;   // [ALPHA 1.3] sin brincos al guardar
      _render();
      try { afterRender(); } catch (e) { console.error('[ALPHA]', e); }
      try { if (snap) scrollRestore(snap); else if (st.lastPage && st.lastPage !== page) { const mn = document.querySelector('.main'); if (mn) mn.scrollTop = 0; window.scrollTo(0, 0); } } catch (e) { /* */ }
      st.lastPage = page;
    };
    const _hasMod = hasModulePermission;
    hasModulePermission = function (mod) { return mod === 'evaluation' ? !db.loggedOut && !!Sync.currentUser() : _hasMod(mod); };
    const _save = save;
    save = function (o) {
      if (isSup() && !st.supOk) { toast('EL SUPERVISOR SOLO PUEDE CONSULTAR: EL CAMBIO NO SE GUARDÓ.'); try { Sync.discardLocal(); } catch (e) { /* */ } setTimeout(() => render(), 0); return; }
      return _save(o);
    };
    const _dashboard = dashboard;
    dashboard = function () {
      let h = _dashboard();
      h = h.replace('</div><div class="notice">SEMÁFORO', dashMetrics() + '</div><div class="notice">SEMÁFORO');
      // [ALPHA 1.4.1] atención por prioridad + resurtidos pendientes + avisos + tutoriales
      h = h.replace('<h3>PRODUCTOS QUE REQUIEREN ATENCIÓN</h3>', '<h3>PRODUCTOS QUE REQUIEREN ATENCIÓN' + attnCount() + '</h3>');
      h = h.replace('<button type="button" class="btn secondary" onclick="go(\'reports\')">REPORTES EXCEL / INTELISIS</button></div>', '<button type="button" class="btn secondary" onclick="go(\'reports\')">REPORTES EXCEL / INTELISIS</button><button type="button" class="btn secondary" onclick="Alpha.tutorials(0)">▶ TUTORIALES</button></div><div class="alpha-noti-dash">' + notiBlock() + '</div>');
      h += ordersCard();
      // [ALPHA 1.6] inicio por puesto arriba; el tablero de antes queda plegado abajo
      h = h.replace(/^<div class="pagehead"><div><h1>[\s\S]*?<\/h1><div class="sub">[\s\S]*?<\/div><\/div><\/div>/, '');
      return homeHead() + homeHtml() + `<div class="card alpha-fulldash"><h3>TABLERO COMPLETO</h3>${h}</div>`;   // [ALPHA 1.3] el equipo y el puntaje viven en EVALUACIÓN
    };
    const _picker = renderLayoutPicker;
    renderLayoutPicker = function () { return decorateLayoutPicker(_picker()); };
    attentionTable = attentionTable2;
    // [ALPHA 1.4.1] etiquetas QR por artículo: el usuario decidió NO incluirlas (labelsCard queda sin usar)
    const _resupply = resupply;
    resupply = function () { const h = _resupply(); const i = h.indexOf('<div class="card">'); return i < 0 ? h + bringCard() : h.slice(0, i) + bringCard() + h.slice(i); };
    const _warehouse = warehouse;
    warehouse = function () {
      const h = _warehouse();
      setTimeout(() => loadWarehouseInfo(false), 0);
      const i = h.indexOf('<div class="card"><h3>REGISTRAR MOVIMIENTO DE BODEGA');
      const cards = '<div id="alphaWhCards">' + warehouseCards() + '</div>';
      return i < 0 ? h + cards : h.slice(0, i) + cards + h.slice(i);
    };
    const _admin = admin;
    admin = function () { if (isAdm() && !(db.users || []).length && navigator.onLine && !st.usersAsked) { st.usersAsked = true; setTimeout(() => loadUsers(), 0); } return (_admin() + adminCard() + themeCard()).replace(/<h1>ADMINISTRACIÓN<\/h1><div class="sub">[^<]*<\/div>/, '<h1>AJUSTES</h1><div class="sub">TOCA UN GRUPO PARA ABRIRLO</div>'); };
    const _login = loginView;
    loginView = function () { return _login().replace('<h2>INICIO DE SESIÓN · SUC. 301</h2>', `<h2>INICIO DE SESIÓN · SUC. 301</h2><div class="alpha-login-tag"><span class="alpha-tag">${LABEL}</span></div>`); };
    const _scan = applyQuickScan;
    applyQuickScan = function (code, target) {
      const v = up(code);
      if (v.startsWith(QR_PREFIX)) { scanQuery = ''; return openFicha(v.slice(QR_PREFIX.length)); }
      if ((target || page) === 'warehouse' && v) { const f = locateProductByCode(v); if (f) mvFromProduct(f); }   // [ALPHA 1.4] llena DEPTO › LOTE › ARTÍCULO
      return _scan(code, target);
    };
    // [ALPHA 1.2] modo rápido / escáner: código sin el 0 inicial encuentra el artículo correcto
    const _locate = locateProductByCode;
    locateProductByCode = function (raw) {
      const code = up(raw);
      if (!code) return null;
      const exact = db.products.find(p => up(p.sku) === code);
      if (exact) return exact;
      const res = C.resolveSku(code, C.skuIndex(db.products));
      if (res.sku) return db.products.find(p => up(p.sku) === res.sku) || null;
      return _locate(raw);
    };
    // [ALPHA 1.2] importar catálogo: nunca crea un artículo nuevo si ya existe su gemelo con/sin 0
    const _prevCat = previewCatalogImport;
    previewCatalogImport = async function () {
      await _prevCat();
      (importPreviewRows || []).forEach(it => { it.sku = up(it.sku).replace(/\s+/g, ''); });   // [ALPHA 1.5] el SKU se guarda completo, sin espacios
      { // [ALPHA 1.5] una fila por artículo: si viene en varias piñas, la META se suma (min/max/nombre se toman una vez)
        const seen = {}, out = [];
        (importPreviewRows || []).forEach(it => { const k = C.zeroKey(it.sku); if (seen[k]) { seen[k].goal += Number(it.goal || 0); seen[k].rows = (seen[k].rows || 1) + 1; } else { seen[k] = it; out.push(it); } });
        importPreviewRows = out;
      }
      const idx = C.skuIndex(db.products);
      let fixed = 0;
      (importPreviewRows || []).forEach(it => {
        if (it.exists) return;
        const res = C.resolveSku(it.sku, idx);
        if (res.sku && res.corrected) { it.corrected = it.sku; it.sku = res.sku; it.exists = true; fixed++; }
      });
      if (fixed) { render(); toast(fixed + ' CÓDIGO(S) DEL ARCHIVO CORREGIDOS POR EL 0 INICIAL: SE ACTUALIZAN, NO SE DUPLICAN.'); }
    };
    // [ALPHA 1.2.1] el mismo archivo del catálogo puede traer MUEBLE / POSICION / RESPONSABLE
    const _prevCat121 = previewCatalogImport;
    previewCatalogImport = async function () {
      st.mplan = null; st.swaps = null;

      const file = document.getElementById('catalogImportFile')?.files?.[0];   // se toma ANTES de redibujar
      st.importFile = file || null;
      await _prevCat121();
      // [ALPHA 1.3.2] un "código" sin números (ej. DESCRIPCIÓN, fila de títulos) no se importa
      const bad = (importPreviewRows || []).filter(it => !/\d/.test(String(it.sku || '')));
      if (bad.length) { importPreviewRows = importPreviewRows.filter(it => /\d/.test(String(it.sku || ''))); render(); toast(`${bad.length} FILA(S) SIN CÓDIGO VÁLIDO NO SE IMPORTAN: ${bad.slice(0, 3).map(x => x.sku).join(', ')}${bad.length > 3 ? '…' : ''}`); }
      try {
        if (isAdm() && !(db.users || []).length && navigator.onLine) { try { const r = await Sync.api('users.list', {}); db.users = r.users; } catch (e) { /* sin conexión */ } }
        st.mplan = await buildMueblePlan(file);
        st.swaps = await readSwaps(file);   // [ALPHA 1.6.4]
      } catch (e) { console.error('[ALPHA]', e); st.mplan = null; }
      if (st.mplan && st.mplan.groups.length) { render(); toast(`VISTA PREVIA LISTA · ${st.mplan.groups.length} MUEBLE(S) EN EL ARCHIVO.`); }
    };
    const _confirmCat = confirmCatalogImport;
    confirmCatalogImport = function () {
      const plan = st.mplan, ok = (importPreviewRows || []).length && hasModulePermission('admin');
      const repl = [...document.querySelectorAll('.alpha-repl-ck:checked')].map(x => x.value);   // [ALPHA 1.6.3]
      const rinfo = repl.length && plan ? replInfo(plan) : [];
      if (repl.length && !confirm(`¿REEMPLAZAR TODO ${repl.join(' Y ')} CON ESTE EXCEL?\n\n` + rinfo.filter(r => repl.includes(r.dept)).map(r => `${r.dept}: SE QUITAN ${r.mu.length} MUEBLE(S) Y SE DAN DE BAJA ${r.pr.length - r.stock.length} ARTÍCULO(S).`).join('\n') + '\n\nLOS DEMÁS DEPARTAMENTOS NO SE TOCAN.')) return;
      // [ALPHA 1.6.4] intercambios: números de HOY, tomados ANTES de importar y de borrar nada
      const swaps = ok && st.swaps && st.swaps.length ? swapPlan(st.swaps) : null;
      const swMu = swaps ? [...new Set(swaps.map(x => x.mueble))] : [];
      const before = swaps ? muebleSums(swMu) : [];
      if (swaps && swaps.some(x => x.state !== 'YA HECHO')) {
        if (!confirm(`¿HACER ${swaps.filter(x => x.state !== 'YA HECHO').length} INTERCAMBIO(S)?\n\nEL QUE ENTRA RECIBE LA BODEGA Y EL PISO DE HOY DEL QUE SALE (SE REEMPLAZA, NO SE SUMA) Y EL QUE SALE SE BORRA.\nANTES SE GUARDA UN RESPALDO EN DRIVE.`)) return;
        if (navigator.onLine) { call('system.backup', { reason: 'ANTES DE INTERCAMBIOS' }).catch(() => {}); }
        else if (!confirm('SIN INTERNET NO SE PUEDE GUARDAR EL RESPALDO EN DRIVE. ¿SEGUIR DE TODOS MODOS?')) return;
      }
      const r = _confirmCat.apply(this, arguments);
      st.mplan = null; st.swaps = null;
      if (ok && plan && plan.groups.length) applyMueblePlan(plan);
      if (swaps) {
        const R = swapApply(swaps);
        const after = muebleSums(swMu);
        save(); render();
        setTimeout(() => swapReport(R, before.map((b, i) => ({ m: b.m, bw: b.w, bf: b.f, aw: after[i].w, af: after[i].f }))), 700);
      }
      if (ok && repl.length) {
        const x = replApply(repl, rinfo);
        save(); render();
        setTimeout(() => toast(`${repl.join(' Y ')} REEMPLAZADO: ${x.nm} MUEBLE(S) VIEJOS QUITADOS · ${x.np} ARTÍCULO(S) DADOS DE BAJA${x.kept ? ` · ${x.kept} CON PIEZAS QUEDAN SIN MUEBLE` : ''}.`), 600);
      }
      return r;
    };
    // [ALPHA 1.2] eliminar artículo aunque tenga existencia (con confirmación y kardex)
    const _del = deleteProduct;
    deleteProduct = function (sku) {
      if (!isAdmin()) return _del(sku);
      const p = db.products.find(x => x.sku === up(sku));
      if (!p) return;
      const f = Number(p.floor || 0), w = Number(p.warehouse || 0);
      const pos = allMuebles().filter(m => m.items.some(it => up(it.sku) === p.sku)).map(m => m.name);
      if (f > 0 || w > 0 || pos.length) {
        const msg = `¿ELIMINAR ${p.sku} · ${p.name}?\n\n` + (f || w ? `SE PERDERÁN ${f} PZ DE PISO Y ${w} PZ DE BODEGA (QUEDA EN EL KARDEX).\n` : '') + (pos.length ? `ESTÁ EN LOS MUEBLES: ${pos.join(', ')} (ESAS POSICIONES QUEDAN SIN ARTÍCULO).\n` : '');
        if (!confirm(msg)) return;
        if (prompt('ESCRIBE ELIMINAR PARA CONFIRMAR:') !== 'ELIMINAR') return toast('NO SE ELIMINÓ.');
        if (f || w) {
          db.moves.push({ id: Date.now(), sku: p.sku, type: 'ELIMINADO CON EXISTENCIA', qty: -(f + w), reason: 'ELIMINADO CON EXISTENCIA', note: `PISO ${f} · BODEGA ${w}`, at: new Date().toISOString(), user: up(db.user) });
          p.floor = 0; p.warehouse = 0;
        }
      }
      return _del(sku);
    };
    // [ALPHA 1.6.6] ELIMINAR un lote aunque tenga artículos, muebles o historial (con confirmación fuerte)
    const _delLot = deleteLot;
    deleteLot = function (id) {
      const l = db.lots.find(x => x.id === id);
      if (!l) return;
      const busy = (l.layouts || []).length || db.products.some(p => up(p.dept) === up(l.dept) && up(p.lot) === up(l.name)) || db.counts.some(c => c.lotId === id) || (l.transfers || []).length;
      if (!busy || !isAdm()) return _delLot(id);
      const prods = db.products.filter(p => up(p.dept) === up(l.dept) && up(p.lot) === up(l.name));
      if (!purgeAsk(prods, `EL LOTE ${l.name} CON SUS ${(l.layouts || []).length} MUEBLE(S)`)) return;
      const n = killLot(l);
      save(); render(); toast(`LOTE ${l.name} ELIMINADO · ${n} ARTÍCULO(S).`);
    };
    // [ALPHA 1.2] borrar conteos de piso empezados (sin aplicar)
    const _showCounts = showCounts;
    showCounts = function () {
      _showCounts();
      const el = document.getElementById('countsList');
      if (!el) return;
      try { groupCounts(el); } catch (e) { console.warn(e); }   // [ALPHA 1.6.6] agrupados por checklist / inventario general
      el.innerHTML = el.innerHTML.replace(/onclick="drawCount\((\d+)\)">ABRIR<\/button>/g, (all, id) => {
        const c = db.counts.find(x => String(x.id) === id);
        return c && canDeleteCount(c) ? all + ` <button type="button" class="btn small danger" onclick="Alpha.deleteCount(${id})">BORRAR</button>` : all;
      });
      applyReadOnly();
    };
    // [ALPHA 1.2] borrar inventarios físicos sin autorizar
    const _inventory = inventory;
    inventory = function () {
      return _inventory().replace(/onclick="openPhysicalInventory\((\d+)\)">SELECCIONAR<\/button>/g, (all, id) => {
        const s = (db.physicalInventories || []).find(x => String(x.id) === id);
        return s && !s.applied && !isSup() && (isAdm() || up(s.createdBy) === up(db.user)) ? all + ` <button type="button" class="btn small danger" onclick="Alpha.deletePhys(${id})">BORRAR</button>` : all;
      });
    };
    // [ALPHA 1.4] cerrar el inventario general avisa qué departamentos no se autorizaron
    const _closePhys = closePhysicalInventory;
    closePhysicalInventory = function (invId) {
      const g = db.physicalInventories.find(x => x.id === invId);
      if (g && g.general && up(g.status) !== 'CERRADO') {
        const pend = genPendingDepts(g);
        if (!confirm(`¿CERRAR EL INVENTARIO GENERAL ${g.date}?${pend.length ? `\n\n⚠ ${pend.length} DEPARTAMENTO(S) SIN AUTORIZAR: ${pend.join(', ')}.\nSUS DIFERENCIAS NO SE APLICAN.` : '\n\nTODOS LOS DEPARTAMENTOS ESTÁN AUTORIZADOS.'}`)) return;
        g.pendingAtClose = pend;
      }
      return _closePhys(invId);
    };
    // [ALPHA 1.6.2] corregir en la tabla (+ / − o escribir) también confirma una piña azul
    const _adj = adjustCustom; adjustCustom = function (id, pos, d) { const c = db.counts.find(x => x.id === id); const e = c && c.entries[pos]; if (e && e.auto) delete e.auto; return _adj(id, pos, d); };
    const _scq = setCustomQty; setCustomQty = function (id, pos, v) { const c = db.counts.find(x => x.id === id); const e = c && c.entries[pos]; if (e && e.auto) delete e.auto; return _scq(id, pos, v); };
    // [ALPHA 1.2] FINALIZAR ya no cambia el piso: el conteo queda listo y el ADMIN lo autoriza en Inventarios.
    finishCount = function (id) {
      const c = db.counts.find(x => x.id === id);
      if (!c) return;
      if (up(c.status) === 'COMPLETADO') return toast('ESTE CONTEO YA ESTÁ FINALIZADO.');
      { const n = autoLeft(c); if (n && !confirm(`HAY ${n} CÍRCULO(S) EN AZUL SIN CONFIRMAR (LLENADAS CON "TODO COMPLETO").\n\n¿YA LAS REVISASTE Y FINALIZAR ASÍ?`)) return; if (n) { c.autoConfirmedAtFinish = n; Object.values(c.entries || {}).forEach(e => { if (e) delete e.auto; }); } }   // [ALPHA 1.6.2]
      const home = findLayoutAnyLot(c.layoutId);
      if (!home && !Object.keys(c.entries || {}).length) return toast('REGISTRA AL MENOS UNA POSICIÓN.');
      c.status = 'COMPLETADO'; c.closed = new Date().toISOString(); c.flow = 'inv';
      db.moves.push({ id: Date.now(), type: 'CONTEO DE PISO', detail: `${up(c.lotName)} · ${up(c.layoutName || '')} · CONTEO #${id} · PENDIENTE DE AUTORIZAR`, at: new Date().toISOString(), user: up(db.user) });
      save(); render();
      const ses = activeSessionFor(c.dept);
      toast(ses ? `CONTEO TERMINADO. YA APARECE EN EL INVENTARIO ${ses.date} DE ${ses.dept}; EL ADMINISTRADOR AUTORIZA LAS DIFERENCIAS.`
        : 'CONTEO TERMINADO. EL ADMINISTRADOR LO AUTORIZA EN INVENTARIOS (LAS EXISTENCIAS AÚN NO CAMBIAN).');
      if (up(c.status) === 'COMPLETADO' && page === 'checklist') setTimeout(() => celebrateMueble(c, () => offerNext(c)), 250);   // [ALPHA 1.6.7] sello + avance → siguiente mueble
    };
    // [ALPHA 1.2] la lista de Inventarios muestra lo contado en los círculos
    const _detail = renderPhysicalInventoryDetail;
    renderPhysicalInventoryDetail = function (ses0) {
      if (ses0.general) return generalDetail(ses0, _detail, detailCore);
      return detailCore(ses0, _detail);
    };
    function detailCore(ses, _detail, viewOf) {
      if (syncManualToCircles(viewOf ? viewOf.parent : ses)) setTimeout(() => { save(); toast('LO CAPTURADO EN LA LISTA YA ESTÁ TAMBIÉN EN LOS CÍRCULOS.'); }, 0);
      const info0 = sessionCounted(viewOf ? viewOf.parent : ses);
      const info = viewOf ? (info0.byDept[viewOf.dept] || { bySku: {}, counts: [], open: 0, muebles: 0, manual: 0, fromChecklist: 0 }) : info0;
      let html = _detail(viewOf || ses);
      if (viewOf) ses = viewOf;
      // [ALPHA 1.3.1] las mismas fallas que en los círculos
      ses.items.forEach(it => {
        const fc = listFaultCell(it.sku, itemDept(it, ses));
        if (fc) html = html.replace(`<td>${esc(it.sku)}</td><td>${esc(it.name)}</td>`, `<td>${esc(it.sku)}</td><td>${esc(it.name)}${fc}</td>`);
      });
      if (ses.applied || up(ses.status) === 'CERRADO') return html;
      ses.items.forEach(it => {
        const x = info.bySku[up(it.sku)];
        if (!x) return;
        const tag = `<br><small class="alpha-src">${x.src === 'checklist' ? '● CHECKLIST · ' + esc(x.muebles.join(', ')) + (x.pendingMuebles ? ` · FALTA CONTAR ${x.pendingMuebles} MUEBLE(S)` : '') : '✎ CAPTURADO EN LA LISTA'}</small>`;
        const fc = listFaultCell(it.sku, itemDept(it, ses));
        html = html.replace(`<td>${esc(it.sku)}</td><td>${esc(it.name)}${fc}</td>`, `<td>${esc(it.sku)}</td><td>${esc(it.name)}${fc}${tag}</td>`);
      });
      const note = `<div class="notice alpha-sync">UN SOLO CONTEO, DOS VISTAS: LO CONTADO EN LOS CÍRCULOS DEL CHECKLIST APARECE AQUÍ EN PISO, Y LO QUE CAPTURES AQUÍ MUEVE LOS CÍRCULOS.
        ${info.muebles ? `<strong>${info.muebles}</strong> MUEBLE(S) CONTADOS EN CHECKLIST · <strong>${info.fromChecklist}</strong> ARTÍCULO(S) DESDE CHECKLIST · ` : ''}<strong>${info.manual}</strong> CAPTURADO(S) EN LISTA.
        ${info.open ? `<br>⚠ HAY ${info.open} MUEBLE(S) CON CONTEO SIN FINALIZAR.` : ''} AL AUTORIZAR SOLO CAMBIAN LOS ARTÍCULOS CONTADOS; LOS DEMÁS NO SE TOCAN.</div>`;
      return html.replace('<div class="tablewrap" style="margin-top:12px">', note + '<div class="tablewrap" style="margin-top:12px">');
    }
    // [ALPHA 1.2] lo que se captura en la lista mueve los círculos del mueble
    const _upd = updatePhysItemSilent;
    updatePhysItemSilent = function (invId, posKey, field, rawVal) {
      const ses = db.physicalInventories.find(x => x.id === invId);
      const it = ses?.items.find(x => x.posKey === posKey);
      if (ses && it && ses.general && (ses.doneDepts || {})[itemDept(it)]) { toast(itemDept(it) + ' YA SE AUTORIZÓ: NO SE PUEDE CAMBIAR.'); return false; }
      const ok = _upd(invId, posKey, field, rawVal);
      if (!ok || !ses || !it) return ok;
      if (field === 'countedWarehouse') { it.whSrc = 'manual'; return ok; }
      it.floorAt = new Date().toISOString();
      if (!pushListToCircles(ses, it, Number(rawVal))) it.floorSrc = 'manual';
      else it.floorSrc = 'checklist';
      save();
      return ok;
    };
    // [ALPHA 1.2] autorizar: aplica lo contado (círculos y lista) y no toca lo que nadie contó
    const _auth = authorizeAndApplyPhysDiffs;
    authorizeAndApplyPhysDiffs = async function (invId) {
      const ses = db.physicalInventories.find(x => x.id === invId);
      if (ses && ses.general) return authorizeDept(invId, st.genDept || genDepts(ses).find(d => !(ses.doneDepts || {})[d]));
      if (!isAdmin() || !ses || ses.applied) return _auth(invId);
      const info = sessionCounted(ses);
      if (info.open && !confirm(`HAY ${info.open} MUEBLE(S) CON CONTEO SIN FINALIZAR. ¿AUTORIZAR DE TODOS MODOS CON LO QUE LLEVAN?`)) return;
      const lim = cfg().motiveLimit, list = [];
      ses.items.forEach(it => {
        const p = db.products.find(x => x.sku === it.sku);
        if (!p) return;
        const x = info.bySku[up(it.sku)];
        const f = x ? x.floor : Number(p.floor || 0);
        const w = it.whSrc === 'manual' ? Number(it.countedWarehouse || 0) : Number(p.warehouse || 0);
        it.countedFloor = f; it.countedWarehouse = w;          // lo no contado queda igual que el sistema
        if (Math.abs(f - p.floor) > lim) list.push({ sku: p.sku, name: p.name, where: 'PISO · INV. FÍSICO', before: p.floor, after: f });
        if (Math.abs(w - p.warehouse) > lim) list.push({ sku: p.sku, name: p.name, where: 'BODEGA · INV. FÍSICO', before: p.warehouse, after: w });
      });
      let answers = null;
      if (list.length) { answers = await askMotives(list, 'INVENTARIO FÍSICO'); if (!answers) return; }
      // [ALPHA 1.3] mientras se eligen motivos la sincronización puede reemplazar los objetos: se vuelve a tomar la sesión
      const fresh = db.physicalInventories.find(x => x.id === invId);
      if (fresh && fresh !== ses) {
        const byKey = {}; ses.items.forEach(it => { byKey[it.posKey] = it; });
        fresh.items.forEach(it => { const o = byKey[it.posKey]; if (o) { it.countedFloor = o.countedFloor; it.countedWarehouse = o.countedWarehouse; } });
      }
      if (answers) pushMotiveMoves(list, answers, 'AJUSTE INVENTARIO FÍSICO');   // mismo lote de sincronización que el cambio de piso
      _auth(invId);
      const done = db.physicalInventories.find(x => x.id === invId);
      if (!done || !done.applied) return;
      // los conteos del checklist usados quedan marcados como aplicados para esos artículos
      info.counts.forEach(cid => {
        const c = db.counts.find(x => x.id === cid);
        if (!c) return;
        const skus = new Set(c.appliedSkus || []);
        const canon = canonFor(done.items.map(x => x.sku));   // [ALPHA 1.3.1] con o sin 0
        Object.values(c.entries || {}).forEach(e => { if (info.bySku[canon(e.sku)]) { skus.add(up(e.sku)); skus.add(canon(e.sku)); } });
        countSkus(c).forEach(sk => { if (info.bySku[canon(sk)]) { skus.add(sk); skus.add(canon(sk)); } });
        c.appliedSkus = [...skus]; c.appliedIn = (c.appliedIn || []).concat(ses.id);
      });
      save(); render();
    };
    // [ALPHA 1.2] aviso en el conteo de círculos
    const _draw = drawCount;
    drawCount = function (id) {
      const c0 = db.counts.find(x => x.id === id);
      if (c0 && !st.syncingCircles) { const ses0 = activeSessionFor(c0.dept); if (ses0 && syncManualToCircles(ses0)) { st.syncingCircles = true; save(); st.syncingCircles = false; setTimeout(() => toast('LO CAPTURADO EN LA LISTA YA ESTÁ TAMBIÉN EN LOS CÍRCULOS.'), 0); } }
      // [ALPHA 1.6.6] que la pantalla no brinque al capturar: se guarda dónde estabas (página y tabla) y se regresa ahí
      const a0 = document.getElementById('countArea'), tw0 = a0 && a0.querySelector('.tablewrap');
      const keep = { y: window.scrollY, t: tw0 ? tw0.scrollTop : 0, l: tw0 ? tw0.scrollLeft : 0, same: !!(a0 && a0.dataset.cid === String(id)) };
      _draw(id);
      const c = db.counts.find(x => x.id === id), area = document.getElementById('countArea');
      if (!c || !area) return;
      area.dataset.cid = String(id);
      if (keep.same) { const back = () => { const tw = area.querySelector('.tablewrap'); if (tw) { tw.scrollTop = keep.t; tw.scrollLeft = keep.l; } if (Math.abs(window.scrollY - keep.y) > 1) window.scrollTo(0, keep.y); }; setTimeout(back, 0); requestAnimationFrame(back); }
      const mm = findMueble(c.layoutId), zm = mm ? zeroMismatch(mm) : [];
      if (zm.length) area.insertAdjacentHTML('afterbegin', `<div class="notice alpha-warn">⚠ ${zm.length} CÓDIGO(S) DE ESTE MUEBLE ESTÁN EN EL CATÁLOGO SIN SU 0 (EXCEL SE LO QUITÓ). LOS CÍRCULOS Y LA LISTA SE UNEN DE TODAS FORMAS${isAdm() ? `, PERO CORRÍGELOS PARA QUE QUEDE BIEN: <button type="button" class="btn small" onclick="go('admin');setTimeout(()=>Alpha.zeroFix(false),50)">CORREGIR CÓDIGOS SIN 0</button>` : '. AVÍSALE AL ADMINISTRADOR.'}</div>`);
      const ses = activeSessionFor(c.dept);
      const n = document.createElement('div');
      n.className = 'notice alpha-sync';
      n.textContent = (ses ? `ESTE CONTEO TAMBIÉN SE VE EN INVENTARIOS (${ses.date} · ${ses.dept}${ses.lot ? ' / ' + ses.lot : ''}). ` : 'ESTE CONTEO SE VERÁ EN INVENTARIOS. ')
        + 'LAS EXISTENCIAS CAMBIAN CUANDO EL ADMINISTRADOR AUTORIZA.' + ((c.appliedSkus || []).length ? ' (YA AUTORIZADO)' : '');
      const h = area.querySelector('h3');
      if (h) h.insertAdjacentElement('afterend', n);
      try { pinView(area, c); } catch (e) { console.warn(e); }   // [ALPHA 1.5.1]
      if (st.lastCount !== id) { st.lastCount = id; st.step3 = false; } st.pick = false;
      try { checklistSteps(); } catch (e) { /* */ }   // [ALPHA 1.6]
    };
    // [ALPHA 1.2] Inventarios: aviso de muebles contados que esperan autorización
    const _inv2 = inventory;
    inventory = function () {
      let h = _inv2();
      // [ALPHA 1.4] ya no se abre uno por departamento: un solo inventario general
      h = h.replace(/<div class="card"><h3>ABRIR NUEVO INVENTARIO FÍSICO POR FECHA<\/h3>[\s\S]*?INICIAR INVENTARIO FÍSICO<\/button>\s*<\/div>/, generalCard());
      const pend = pendingByDept();
      const depts = Object.keys(pend).filter(d => pend[d].length);
      if (!depts.length) return h;
      const card = `<div class="card alpha-card alpha-sync"><h3>CONTEOS DEL CHECKLIST QUE ESPERAN AUTORIZACIÓN</h3>
        ${depts.map(d => { const ses = activeSessionFor(d); return `<div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-top:6px"><div><strong>${esc(d)}</strong> · ${pend[d].length} MUEBLE(S): ${esc(pend[d].map(c => up(c.layoutName || '')).slice(0, 6).join(', '))}${pend[d].length > 6 ? '…' : ''}</div>
          ${ses ? `<button type="button" class="btn small secondary" onclick="${ses.general ? `Alpha.openGeneralFor('${esc(d)}')` : `openPhysicalInventory(${ses.id})`}">VER EN INVENTARIO ${esc(ses.date)}</button>` : (openGeneral() ? '<span class="muted">YA AUTORIZADO · LO NUEVO VA AL SIGUIENTE INVENTARIO</span>' : (hasModulePermission('inventory') && !isSup() ? `<button type="button" class="btn small" onclick="Alpha.openGeneralFor('${esc(d)}')">ABRIR INVENTARIO GENERAL</button>` : ''))}</div>`; }).join('')}
        <div class="footnote">LOS MUEBLES CONTADOS CON LOS CÍRCULOS APARECEN EN LA LISTA DEL INVENTARIO DE SU DEPARTAMENTO. LAS EXISTENCIAS CAMBIAN AL AUTORIZAR.</div></div>`;
      const i = h.indexOf('<div class="card alpha-card alpha-general-card">');
      return i < 0 ? h + card : h.slice(0, i) + card + h.slice(i);
    };
  }

  /* ------------------------ ALPHA 1.2 · Checklist por DEPARTAMENTO › MUEBLE › LOTES ------------------------ */
  const natural = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' });
  /** Muebles de un departamento (cada uno una sola vez) con los lotes que trae y sus posiciones por lote. */
  function deptMuebles(dept) {
    const P = C.bySku(db.products);
    return allMuebles().filter(m => m.dept === up(dept)).map(m => {
      const lots = {};
      m.items.forEach(it => { const p = P[up(it.sku)]; const ln = p ? up(p.lot) : m.lotName; lots[ln] = (lots[ln] || 0) + 1; });
      if (!Object.keys(lots).length) lots[m.lotName] = 0;
      return Object.assign({}, m, { lots: Object.keys(lots).sort(natural).map(n => ({ name: n, positions: lots[n] })) });
    }).sort((a, b) => natural(a.name, b.name));
  }
  function renderMueblePicker() {
    const list = deptMuebles(selectedDept);
    const cur = list.find(m => m.id === selectedLayoutId) || null;
    const covered = new Set();
    list.forEach(m => m.lots.forEach(l => covered.add(l.name)));
    const without = getSortedLots(selectedDept, false).filter(l => !covered.has(up(l.name)));
    return `<h3>2. MUEBLES DE ${esc(selectedDept)}</h3>
      <div class="layout-grid">${list.map(m => `<button type="button" class="navtile ${m.id === selectedLayoutId ? 'active' : ''}" onclick="selectLayout('${esc(m.id)}')"><strong>${esc(m.name)}</strong><small>${m.items.length} POS. · ${esc(m.lots.map(l => l.name).join(' + '))}</small></button>`).join('')
        || '<div class="empty">ESTE DEPARTAMENTO AÚN NO TIENE MUEBLES. CRÉALOS EN ADMINISTRACIÓN › LAYOUTS. MIENTRAS, SE PUEDE CONTAR EN INVENTARIOS (LISTA).</div>'}</div>
      ${cur ? `<div class="alpha-mueble-lots"><h3>3. LOTES EN ${esc(cur.name)}</h3>
        <div class="alpha-lot-chips">${cur.lots.map(l => `<span class="alpha-lot-chip"><strong>${esc(l.name)}</strong> · ${l.positions} POS.</span>`).join('')}</div>
        <button type="button" class="btn" onclick="startSelectedCount()">INICIAR / CONTINUAR CONTEO</button></div>` : ''}
      ${without.length ? `<details class="alpha-nolay"><summary>${without.length} LOTE(S) SIN MUEBLE · SE CUENTAN EN INVENTARIOS (LISTA)</summary><div class="footnote">${esc(without.map(l => l.name).join(' · '))}</div></details>` : ''}`;
  }

  /* ------------------------ ALPHA 1.2 · muebles compartidos y conteo único ------------------------ */
  /** Muebles de un lote: los propios + los de otros lotes del mismo depto. que tienen artículos de este lote. */
  function layoutsForLot(lot) {
    if (!lot) return [];
    const own = (lot.layouts || []).slice();
    const ids = new Set(own.map(x => x.id));
    const lotName = up(lot.name), dept = up(lot.dept);
    const P = C.bySku(db.products);
    (db.lots || []).forEach(o => {
      if (o.id === lot.id || o.active === false || up(o.dept) !== dept) return;
      (o.layouts || []).forEach(ly => {
        if (ids.has(ly.id)) return;
        if ((ly.items || []).some(it => { const p = P[up(it.sku)]; return p && up(p.lot) === lotName; })) {
          ids.add(ly.id);
          own.push(Object.assign(Object.create(ly), ly, { _sharedFrom: up(o.name) }));
        }
      });
    });
    return own;
  }
  function countSkus(c) {
    const home = findLayoutAnyLot(c.layoutId);
    return home ? (home.layout.items || []).map(it => up(it.sku)) : Object.values(c.entries || {}).map(e => up(e.sku));
  }
  /** Conteos del checklist que van a inventario y aún no se aplican (el más reciente de cada mueble). */
  function pendingCounts(dept) {
    const latest = {};
    (db.counts || []).forEach(c => {
      const open = up(c.status) !== 'COMPLETADO';
      if ((c.flow !== 'inv' && !open) || (dept && up(c.dept) !== up(dept))) return;
      const t = Date.parse(c.created || '') || c.id;
      // [ALPHA 1.3.2] el conteo ABIERTO del mueble manda sobre uno ya finalizado
      const cur = latest[c.layoutId];
      if (!cur || (open && !cur.open) || (open === cur.open && t > cur.t)) latest[c.layoutId] = { c, t, open };
    });
    return Object.values(latest).map(x => x.c);
  }
  function pendingByDept() {
    const out = {};
    pendingCounts('').forEach(c => {
      // [ALPHA 1.6.5] un conteo ya finalizado y autorizado solo responde por lo que SÍ contó. Si después el mueble cambió
      // (importar catálogo, intercambios, SKU corregidos), los artículos nuevos no lo vuelven "por autorizar".
      const applied = new Set((c.appliedSkus || []).map(x => C.zeroKey(x)));
      const done = up(c.status) === 'COMPLETADO' && applied.size;
      const base = done ? [...new Set(Object.values(c.entries || {}).map(e => up(e && e.sku)).filter(Boolean))] : countSkus(c);
      const skus = base.filter(s => !applied.has(C.zeroKey(s)));
      if (!skus.length || (!Object.keys(c.entries || {}).length && up(c.status) !== 'COMPLETADO')) return;
      (out[up(c.dept)] = out[up(c.dept)] || []).push(c);
    });
    return out;
  }
  function activeSessionFor(dept) {
    const g = openGeneral();
    if (g) return g.doneDepts && g.doneDepts[up(dept)] ? null : subOf(g, up(dept));
    return (db.physicalInventories || []).filter(s => !s.applied && up(s.status) !== 'CERRADO' && up(s.dept) === up(dept)).sort((a, b) => b.id - a.id)[0] || null;
  }
  /**
   * Piso contado de cada artículo del inventario.
   * Checklist: suma de las posiciones de los muebles (una posición cuenta si tiene captura o si su conteo ya se finalizó).
   * Lista: lo capturado a mano cuando el artículo no está en ningún mueble. Lo demás: no contado (no se toca).
   */
  /** [ALPHA 1.3.1] código del mueble → código de la lista, aunque uno tenga 0 y el otro no. */
  function canonFor(list) {
    const exact = new Set(list.map(x => up(x)));
    const z = {};
    exact.forEach(k => { (z[C.zeroKey(k)] = z[C.zeroKey(k)] || []).push(k); });
    return s => { const k = up(s); if (exact.has(k)) return k; const t = z[C.zeroKey(k)] || []; return t.length === 1 ? t[0] : k; };
  }
  function sessionCounted(ses) {
    if (!ses.general || ses.parent) return sessionCounted0(ses);
    const out = { bySku: {}, counts: [], open: 0, muebles: 0, manual: 0, fromChecklist: 0, byDept: {} };
    genDepts(ses).forEach(d => {
      if ((ses.doneDepts || {})[d]) return;
      const r = sessionCounted0(subOf(ses, d));
      Object.assign(out.bySku, r.bySku); out.counts.push(...r.counts);
      out.open += r.open; out.muebles += r.muebles; out.manual += r.manual; out.fromChecklist += r.fromChecklist; out.byDept[d] = r;
    });
    return out;
  }
  function sessionCounted0(ses) {
    const inScope = new Set(ses.items.map(it => up(it.sku)));
    const canon = canonFor(ses.items.map(it => it.sku));
    const bySku = {};
    const counts = [];
    let open = 0;
    const muebleSet = new Set();
    pendingCounts(ses.dept).forEach(c => {
      const home = findLayoutAnyLot(c.layoutId);
      const items = home ? home.layout.items || [] : Object.entries(c.entries || {}).map(([pos, e]) => ({ pos: Number(pos), sku: e.sku }));
      let used = false;
      items.forEach(it => {
        const sku = canon(it.sku);
        if (!inScope.has(sku) || (c.appliedSkus || []).includes(sku) || (c.appliedSkus || []).includes(up(it.sku))) return;
        const e = (c.entries || {})[it.pos];
        const counted = e || up(c.status) === 'COMPLETADO';
        const x = bySku[sku] = bySku[sku] || { floor: 0, src: 'checklist', muebles: [], positions: 0, countedPositions: 0, pendingMuebles: 0 };
        x.positions++;
        if (counted) { x.floor += Number(e?.qty || 0); x.countedPositions++; x.lastAt = Math.max(x.lastAt || 0, Date.parse(e?.at || c.closed || c.created || '') || 0); if (!x.muebles.includes(up(c.layoutName || ''))) x.muebles.push(up(c.layoutName || '')); used = true; }
      });
      if (used) { counts.push(c.id); muebleSet.add(c.layoutId); if (up(c.status) !== 'COMPLETADO') open++; }
    });
    // artículos que están en muebles sin conteo: cuántos muebles faltan
    allMuebles().filter(m => m.dept === up(ses.dept)).forEach(m => {
      if (muebleSet.has(m.id)) return;
      m.items.forEach(it => { const x = bySku[canon(it.sku)]; if (x && x.src === 'checklist') x.pendingMuebles++; });
    });
    Object.keys(bySku).forEach(k => { if (!bySku[k].countedPositions) delete bySku[k]; });
    let manual = 0;
    ses.items.forEach(it => {
      const k = up(it.sku);
      // [ALPHA 1.3.1] lo capturado en la lista gana si es más reciente que lo de los círculos
      if (bySku[k] && bySku[k].src === 'checklist' && it.floorSrc === 'manual' && (!it.floorAt || Date.parse(it.floorAt) >= (bySku[k].lastAt || 0))) delete bySku[k];
      if (!bySku[k] && it.floorSrc === 'manual') { bySku[k] = { floor: Number(it.countedFloor || 0), src: 'manual', muebles: [] }; manual++; }
    });
    // lo que se ve en la lista = lo contado
    ses.items.forEach(it => { const x = bySku[up(it.sku)]; if (x) it.countedFloor = x.floor; });
    return { bySku, counts, open, muebles: muebleSet.size, manual, fromChecklist: Object.values(bySku).filter(x => x.src === 'checklist').length };
  }
  /** Lleva a los círculos un piso capturado en la lista. Devuelve false si el artículo no está en ningún mueble. */
  function pushListToCircles(ses, it, total) {
    if (ses.general && !ses.parent) ses = subOf(ses, itemDept(it));
    if (!hasModulePermission('checklist')) return false;
    const sku = up(it.sku);
    const spots = [];
    allMuebles().filter(m => m.dept === up(ses.dept)).forEach(m => m.items.forEach(p => { if (up(p.sku) === sku || (C.zeroKey(up(p.sku)) === C.zeroKey(sku) && !db.products.some(q => up(q.sku) === up(p.sku) && up(p.sku) !== sku))) spots.push({ m, pos: p.pos, code: up(p.sku) }); }));
    if (!spots.length) return false;
    // [ALPHA 1.3.2] si el artículo está en varios muebles (p. ej. uno repetido), va al que tiene el conteo ABIERTO
    const openIn = m => db.counts.some(x => x.layoutId === m.id && up(x.status) !== 'COMPLETADO');
    const lastAt = m => Math.max(0, ...db.counts.filter(x => x.layoutId === m.id).map(x => Date.parse(x.created || '') || 0));
    spots.sort((a, b) => (openIn(b.m) - openIn(a.m)) || (lastAt(b.m) - lastAt(a.m)));
    const countFor = m => {
      const open = db.counts.filter(x => x.layoutId === m.id && up(x.status) !== 'COMPLETADO' && !(x.appliedSkus || []).includes(sku)).sort((a, b) => (Date.parse(b.created || '') || b.id) - (Date.parse(a.created || '') || a.id))[0];
      if (open) { if (!open.flow) open.flow = 'inv'; return open; }
      let c = pendingCounts(ses.dept).find(x => x.layoutId === m.id && !(x.appliedSkus || []).includes(sku));
      if (!c) {
        const home = findLayoutAnyLot(m.id);
        c = { id: Date.now() + Math.floor(Math.random() * 1000), dept: up(home.lot.dept), lotId: home.lot.id, lotName: up(home.lot.name), layoutId: m.id, layoutName: up(m.name),
          type: home.layout.type || 'custom', status: 'EN PROCESO', created: new Date().toISOString(), entries: {}, owner: up(db.user), flow: 'inv' };
        db.counts.push(c);
      }
      return c;
    };
    // las demás posiciones conservan lo suyo; la primera absorbe la diferencia
    let others = 0;
    spots.slice(1).forEach(sp => { const c = pendingCounts(ses.dept).find(x => x.layoutId === sp.m.id); others += Number(c?.entries?.[sp.pos]?.qty || 0); });
    const first = spots[0];
    const c = countFor(first.m);
    const q = Math.max(0, total - others);
    if (total < others) toast(`${sku} ESTÁ EN ${spots.length} POSICIONES: AJUSTA LAS DEMÁS EN EL CHECKLIST.`);
    c.entries[first.pos] = Object.assign(c.entries[first.pos] || {}, { sku: first.code || sku, qty: q, user: up(db.user), at: new Date().toISOString(), note: c.entries[first.pos]?.note || 'CAPTURADO EN LISTA' });
    return true;
  }

  /**
   * [ALPHA 1.3.2] Lo que se capturó en la lista cuando los códigos no coincidían (antes de corregir el 0)
   * se pasa a los círculos una sola vez. Solo si el círculo está vacío/en 0 o su dato es más viejo.
   */
  function syncManualToCircles(ses) {
    if (ses && ses.general && !ses.parent) return genDepts(ses).reduce((n, d) => n + ((ses.doneDepts || {})[d] ? 0 : syncManualToCircles(subOf(ses, d))), 0);
    if (!ses || ses.applied || up(ses.status) === 'CERRADO' || !hasModulePermission('checklist') || isSup()) return 0;
    let n = 0;
    ses.items.forEach(it => {
      if (it.floorSrc !== 'manual') return;
      const sku = up(it.sku), z = C.zeroKey(sku);
      const spots = [];
      allMuebles().filter(m => m.dept === up(ses.dept)).forEach(m => (m.items || []).forEach(pp => { if (up(pp.sku) === sku || C.zeroKey(up(pp.sku)) === z) spots.push({ m, pos: pp.pos }); }));
      if (!spots.length) return;
      const pend = pendingCounts(ses.dept);
      const newer = spots.some(sp => { const c = pend.find(x => x.layoutId === sp.m.id); const e = c && c.entries && c.entries[sp.pos]; return e && Number(e.qty) > 0 && (!it.floorAt || Date.parse(e.at || '') > Date.parse(it.floorAt)); });
      if (newer) return;   // en los círculos hay algo contado después: se respeta
      if (pushListToCircles(ses, it, Number(it.countedFloor || 0))) { it.floorSrc = 'checklist'; it.floorAt = it.floorAt || new Date().toISOString(); n++; }
    });
    return n;
  }

  /* ============ ALPHA 1.4 · UN SOLO INVENTARIO FÍSICO PARA TODA LA TIENDA (se autoriza por departamento) ============ */
  const GEN = 'TODA LA TIENDA';
  function openGeneral() {
    return (db.physicalInventories || []).filter(s => s.general && up(s.status) !== 'CERRADO').sort((a, b) => b.id - a.id)[0] || null;
  }
  function itemDept(it, ses) {
    if (ses && !ses.general) return up(ses.dept);
    if (it.dept) return up(it.dept);
    const p = db.products.find(x => up(x.sku) === up(it.sku));
    return p ? up(p.dept) : '';
  }
  function genDepts(ses) {
    const set = new Set(ses.items.map(it => itemDept(it)).filter(Boolean));
    return [...set].sort(cmpAlpha);
  }
  /** Vista de un departamento del inventario general: mismos artículos (los cambios llegan al general). */
  function subOf(g, d) {
    return { id: g.id, date: g.date, dept: up(d), lot: '', status: g.status, applied: !!(g.doneDepts || {})[up(d)], general: true, parent: g,
      createdBy: g.createdBy, correctionRequests: g.correctionRequests || [], items: g.items.filter(it => itemDept(it) === up(d)) };
  }
  function createGeneral() {
    if (!hasModulePermission('inventory') || isSup()) { toast('NO TIENES PERMISO DE INVENTARIOS.'); return null; }
    const g0 = openGeneral();
    if (g0) return g0;
    const scope = getFilteredProducts({ dept: '', lot: '' }).filter(p => p.active !== false);
    if (!scope.length) { toast('NO HAY ARTÍCULOS ACTIVOS.'); return null; }
    const g = { id: Date.now(), date: C.ymd(new Date()), dept: GEN, lot: '', general: true, doneDepts: {}, status: 'ACTIVO', createdBy: up(db.user), createdAt: new Date().toISOString(), applied: false, correctionRequests: [],
      cycle: cyc().current,
      items: scope.map((p, idx) => ({ posKey: `${p.sku}-${idx + 1}`, sku: p.sku, name: p.name, dept: up(p.dept), lot: p.lot, sysFloor: Number(p.floor || 0), sysWarehouse: Number(p.warehouse || 0),
        sysTotal: Number(p.floor || 0) + Number(p.warehouse || 0), countedFloor: Number(p.floor || 0), countedWarehouse: Number(p.warehouse || 0), lockedBy: '', updatedBy: '', updatedAt: '' })) };
    db.physicalInventories.push(g);
    db.moves.push({ id: Date.now() + 1, type: 'INVENTARIO GENERAL ABIERTO', detail: `${g.date} · ${scope.length} ARTÍCULOS`, at: new Date().toISOString(), user: up(db.user) });
    return g;
  }
  function openGeneralFor(dept) {
    const had = !!openGeneral();
    const g = createGeneral();
    if (!g) return;
    selectedPhysInvId = g.id;
    if (dept) { st.genDept = up(dept); st.genLot = ''; }
    save(); render();
    toast(had ? 'INVENTARIO GENERAL ' + g.date + (dept ? ' · ' + up(dept) : '') : 'INVENTARIO GENERAL ABIERTO PARA TODA LA TIENDA.');
  }
  /** Avance por departamento: artículos contados (círculos o lista) y muebles contados. */
  function genProgress(g) {
    const info = sessionCounted(g);
    return genDepts(g).map(d => {
      const items = g.items.filter(it => itemDept(it) === d);
      const done = (g.doneDepts || {})[d];
      const r = info.byDept[d];
      const counted = done ? items.length : items.filter(it => info.bySku[up(it.sku)] || it.whSrc === 'manual').length;
      const ms = allMuebles().filter(m => m.dept === d).length;
      return { d, total: items.length, counted, muebles: done ? ms : (r ? r.muebles : 0), allMuebles: ms, open: r ? r.open : 0, done };
    });
  }
  function genSet(k, v) {
    if (k === 'dept') { st.genDept = up(v); st.genLot = ''; }
    else st.genLot = up(v);
    render();
  }
  function generalDetail(g, _detail, detailCore) {
    const prog = genProgress(g);
    const depts = prog.map(x => x.d);
    if (!st.genDept || !depts.includes(st.genDept)) st.genDept = (prog.find(x => !x.done) || prog[0] || {}).d || '';
    const D = st.genDept;
    const lots = [...new Set(g.items.filter(it => itemDept(it) === D).map(it => up(it.lot)))].sort(natural);
    if (st.genLot && !lots.includes(st.genLot)) st.genLot = '';
    const done = (g.doneDepts || {})[D];
    const closed = up(g.status) === 'CERRADO';
    const sub = subOf(g, D);
    const view = Object.assign({}, sub, {
      dept: GEN + ' › ' + D + (st.genLot ? ' › ' + st.genLot : ''),
      status: closed ? 'CERRADO' : (done ? 'CERRADO' : g.status), applied: !!done,
      items: sub.items.filter(it => !st.genLot || up(it.lot) === st.genLot)
    });
    view.dept = D;
    let html = detailCore(g, _detail, view);
    html = html.replace(`DETALLE INVENTARIO FÍSICO · ${esc(g.date)} (${esc(D)})`, `INVENTARIO GENERAL · ${esc(g.date)} · ${esc(D)}${st.genLot ? ' › ' + esc(st.genLot) : ''}`);
    html = html.replace(/DIFERENCIAS APLICADAS: <strong>(SÍ|NO)<\/strong>/, `DEPARTAMENTO: <strong>${done ? '✔ AUTORIZADO POR ' + esc(done.by) : 'ABIERTO'}</strong>`);
    // botones: autorizar SOLO este departamento
    html = html.replace(`<button type="button" class="btn secondary small" onclick="authorizeAndApplyPhysDiffs(${g.id})">AUTORIZAR Y APLICAR DIFERENCIAS</button>`, '');
    const authBtn = !closed && !done && isAdm() ? `<button type="button" class="btn small" onclick="Alpha.authorizeDept(${g.id},'${esc(D)}')">AUTORIZAR Y APLICAR (${esc(D)})</button>` : '';
    const closeBtn = !closed ? `<button type="button" class="btn danger small" onclick="closePhysicalInventory(${g.id})">CERRAR INVENTARIO</button>` : '';
    if (done && !closed) html = html.replace(/<div class="actions">[\s\S]*?<\/div>\s*<\/div>/, `<div class="actions">${closeBtn}</div></div>`);
    else html = html.replace(`<button type="button" class="btn danger small" onclick="closePhysicalInventory(${g.id})">CERRAR INVENTARIO</button>`, authBtn + closeBtn);
    if (done) html = html.replace(/<div class="notice" style="margin-top:12px">INVENTARIO CERRADO:[^<]*<\/div>/, `<div class="notice alpha-ok" style="margin-top:12px">✔ ${esc(D)} YA SE AUTORIZÓ Y SE APLICÓ (${esc(done.by)} · ${esc(String(done.at || '').replace('T', ' ').slice(0, 16))}). LOS DEMÁS DEPARTAMENTOS SIGUEN ABIERTOS.</div>`);
    const nDone = prog.filter(x => x.done).length;
    const bar = `<div class="alpha-gen-head">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px"><div><strong>INVENTARIO GENERAL · ${esc(g.date)}</strong> · ${prog.length} DEPARTAMENTOS · <strong>${nDone}</strong> AUTORIZADO(S)</div>
        <div class="muted">UN SOLO CONTEO, DOS VISTAS: CHECKLIST ⇄ INVENTARIO</div></div>
      <div class="alpha-gen-grid">${prog.map(x => {
        const pct = x.total ? Math.round(x.counted * 100 / x.total) : 0;
        return `<button type="button" class="alpha-gen-dept${x.d === D ? ' on' : ''}${x.done ? ' done' : ''}" onclick="Alpha.genSet('dept','${esc(x.d)}')">
          <span class="nm">${x.done ? '✔ ' : ''}${esc(x.d)}</span>
          <span class="alpha-bar"><i style="width:${pct}%"></i></span>
          <span class="sm">${x.done ? 'AUTORIZADO' : `${x.counted}/${x.total} ART. · ${x.muebles}/${x.allMuebles} MUEBLES${x.open ? ' · ' + x.open + ' ABIERTO(S)' : ''}`}</span></button>`;
      }).join('')}</div>
      <div class="filterbar" style="margin-top:10px">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select id="genDept" onchange="Alpha.genSet('dept',this.value)">${depts.map(d => `<option value="${esc(d)}" ${d === D ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select id="genLot" onchange="Alpha.genSet('lot',this.value)"><option value="">TODOS LOS LOTES</option>${lots.map(l => `<option value="${esc(l)}" ${l === st.genLot ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(invFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setInvFilter('search',this.value)"></div>
      </div></div>`;
    return html.replace('<div class="card section">', '<div class="card section alpha-general">' + bar);
  }
  /** Autoriza y aplica las diferencias de UN departamento; los demás siguen abiertos. */
  async function authorizeDept(invId, D) {
    if (!isAdmin()) return toast('SE REQUIERE ROL ADMINISTRADOR PARA AUTORIZAR Y APLICAR DIFERENCIAS.');
    let g = db.physicalInventories.find(x => x.id === invId);
    D = up(D || '');
    if (!g || !g.general || up(g.status) === 'CERRADO' || !D) return;
    if ((g.doneDepts || {})[D]) return toast(D + ' YA ESTÁ AUTORIZADO.');
    const sub = subOf(g, D);
    syncManualToCircles(sub);
    const info = sessionCounted0(sub);
    const nCounted = Object.keys(info.bySku).length + sub.items.filter(it => it.whSrc === 'manual').length;
    if (!confirm(`¿AUTORIZAR Y APLICAR LAS DIFERENCIAS DE ${D}?\n\nARTÍCULOS CONTADOS: ${nCounted} DE ${sub.items.length}${info.open ? `\n⚠ HAY ${info.open} MUEBLE(S) CON CONTEO SIN FINALIZAR (SE TOMA LO QUE LLEVAN).` : ''}\nLO QUE NADIE CONTÓ NO SE TOCA. LOS DEMÁS DEPARTAMENTOS SIGUEN ABIERTOS.`)) return;
    const lim = cfg().motiveLimit, list = [], vals = {};
    sub.items.forEach(it => {
      const p = db.products.find(x => x.sku === it.sku);
      if (!p) return;
      const x = info.bySku[up(it.sku)];
      const f = x ? x.floor : Number(p.floor || 0);
      const w = it.whSrc === 'manual' ? Number(it.countedWarehouse || 0) : Number(p.warehouse || 0);
      vals[it.posKey] = [f, w];
      if (Math.abs(f - p.floor) > lim) list.push({ sku: p.sku, name: p.name, where: 'PISO · INV. GENERAL', before: p.floor, after: f });
      if (Math.abs(w - p.warehouse) > lim) list.push({ sku: p.sku, name: p.name, where: 'BODEGA · INV. GENERAL', before: p.warehouse, after: w });
    });
    let answers = null;
    if (list.length) { answers = await askMotives(list, 'INVENTARIO GENERAL · ' + D); if (!answers) return; }
    g = db.physicalInventories.find(x => x.id === invId) || g;     // la sincronización pudo cambiar el objeto
    if ((g.doneDepts || {})[D]) return toast(D + ' YA ESTÁ AUTORIZADO.');
    if (answers) pushMotiveMoves(list, answers, 'AJUSTE INVENTARIO FÍSICO');
    let changed = 0;
    g.items.forEach(it => {
      const v = vals[it.posKey];
      if (!v) return;
      it.countedFloor = v[0]; it.countedWarehouse = v[1];
      const p = db.products.find(x => x.sku === it.sku);
      if (p && (p.floor !== v[0] || p.warehouse !== v[1])) { p.floor = v[0]; p.warehouse = v[1]; changed++; }
    });
    g.doneDepts = Object.assign({}, g.doneDepts, { [D]: { by: up(db.user), at: new Date().toISOString() } });
    if (genDepts(g).every(d => g.doneDepts[d])) { g.applied = true; g.authorizedBy = up(db.user); g.authorizedAt = new Date().toISOString(); }
    db.moves.push({ id: Date.now(), type: 'AJUSTE INVENTARIO FÍSICO', detail: `INV. GENERAL ${g.date} · ${D} · ${changed} ARTÍCULO(S) CAMBIARON`, at: new Date().toISOString(), user: up(db.user) });
    const canon = canonFor(sub.items.map(x => x.sku));
    info.counts.forEach(cid => {
      const c = db.counts.find(x => x.id === cid);
      if (!c) return;
      const skus = new Set(c.appliedSkus || []);
      Object.values(c.entries || {}).forEach(e => { if (info.bySku[canon(e.sku)]) { skus.add(up(e.sku)); skus.add(canon(e.sku)); } });
      countSkus(c).forEach(sk => { if (info.bySku[canon(sk)]) { skus.add(sk); skus.add(canon(sk)); } });
      c.appliedSkus = [...skus]; c.appliedIn = (c.appliedIn || []).concat(g.id);
    });
    const next = genDepts(g).find(d => !g.doneDepts[d]);
    if (next) st.genDept = next;
    save(); render();
    toast(`✔ ${D} AUTORIZADO Y APLICADO (${changed} ARTÍCULO(S) CAMBIARON).${next ? ' SIGUE: ' + next : ' TODOS LOS DEPARTAMENTOS QUEDARON AUTORIZADOS.'}`);
  }
  function genPendingDepts(g) { return g ? genDepts(g).filter(d => !(g.doneDepts || {})[d]) : []; }
  /** Tarjeta de arriba en Inventarios: abrir o continuar el inventario general. */
  function generalCard() {
    const g = openGeneral();
    const can = hasModulePermission('inventory') && !isSup();
    if (g) {
      const pend = genPendingDepts(g);
      return `<div class="card alpha-card alpha-general-card"><h3>INVENTARIO GENERAL EN CURSO · ${esc(g.date)}</h3>
        <div class="muted">UNO SOLO PARA TODA LA TIENDA. ${genDepts(g).length - pend.length} DE ${genDepts(g).length} DEPARTAMENTOS AUTORIZADOS. SE CIERRA AL DAR "✔ TERMINÉ EL CHECKLIST".</div>
        <div class="actions"><button type="button" class="btn" onclick="openPhysicalInventory(${g.id})">ABRIR INVENTARIO GENERAL</button></div></div>`;
    }
    return `<div class="card alpha-card alpha-general-card"><h3>INVENTARIO GENERAL (TODA LA TIENDA)</h3>
      <div class="muted">UN SOLO INVENTARIO PARA TODOS LOS DEPARTAMENTOS. ADENTRO ESCOGES DEPARTAMENTO › LOTE, VES EL AVANCE DE CADA UNO Y LO AUTORIZAS POR DEPARTAMENTO. SE LLENA SOLO CON LO QUE SE CUENTA EN EL CHECKLIST Y AL REVÉS.</div>
      ${can ? `<div class="actions"><button type="button" class="btn" onclick="Alpha.openGeneralFor('')">INICIAR INVENTARIO GENERAL</button></div>` : ''}</div>`;
  }

  function openSessionFor(dept) {
    if (!hasModulePermission('inventory') || isSup()) return toast('NO TIENES PERMISO DE INVENTARIOS.');
    return openGeneralFor(dept);   // [ALPHA 1.4] un solo inventario para toda la tienda
  }
  /** Inventario de un solo departamento (como antes de 1.4). Ya no tiene botón; se conserva para los que ya estaban abiertos. */
  function legacyOpen(dept) {
    if (!hasModulePermission('inventory') || isSup()) return toast('NO TIENES PERMISO DE INVENTARIOS.');
    const scope = getFilteredProducts({ dept: up(dept), lot: '' });
    if (!scope.length) return toast('NO HAY ARTÍCULOS ACTIVOS EN ESE DEPARTAMENTO.');
    const ses = { id: Date.now(), date: new Date().toISOString().slice(0, 10), dept: up(dept), lot: '', status: 'ACTIVO', createdBy: up(db.user), createdAt: new Date().toISOString(), applied: false, correctionRequests: [],
      items: scope.map((p, idx) => ({ posKey: `${p.sku}-${idx + 1}`, sku: p.sku, name: p.name, lot: p.lot, sysFloor: Number(p.floor || 0), sysWarehouse: Number(p.warehouse || 0),
        sysTotal: Number(p.floor || 0) + Number(p.warehouse || 0), countedFloor: Number(p.floor || 0), countedWarehouse: Number(p.warehouse || 0), lockedBy: '', updatedBy: '', updatedAt: '' })) };
    db.physicalInventories.push(ses);
    selectedPhysInvId = ses.id;
    save(); render(); toast('INVENTARIO DE ' + up(dept) + ' ABIERTO CON LOS CONTEOS DEL CHECKLIST.');
  }

  function canDeleteCount(c) { return !isSup() && (up(c.status) !== 'COMPLETADO' || (c.flow === 'inv' && !(c.appliedSkus || []).length)) && (isAdm() || up(c.owner) === up(db.user)); }
  function deleteCount(id) {
    const c = db.counts.find(x => x.id === id);
    if (!c || !canDeleteCount(c)) return toast('ESE CONTEO YA SE FINALIZÓ O NO ES TUYO: NO SE PUEDE BORRAR.');
    if (!confirm(`¿BORRAR EL CONTEO ${up(c.lotName || '')} · ${up(c.layoutName || '')}?\nNO CAMBIA EXISTENCIAS PORQUE NUNCA SE APLICÓ.`)) return;
    db.counts = db.counts.filter(x => x.id !== id);
    db.moves.push({ id: Date.now(), type: 'CONTEO BORRADO SIN APLICAR', detail: `${up(c.lotName || '')} · ${up(c.layoutName || '')} · CONTEO #${id}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast('CONTEO BORRADO.');
  }
  function deletePhys(id) {
    const s = (db.physicalInventories || []).find(x => x.id === id);
    if (!s || s.applied) return toast('ESE INVENTARIO YA SE AUTORIZÓ: NO SE PUEDE BORRAR.');
    if (!isAdm() && up(s.createdBy) !== up(db.user)) return toast('SOLO QUIEN LO EMPEZÓ O EL ADMINISTRADOR PUEDE BORRARLO.');
    if (!confirm(`¿BORRAR EL INVENTARIO FÍSICO ${s.date} · ${s.dept}?\nNO CAMBIA EXISTENCIAS PORQUE NO SE HA AUTORIZADO.`)) return;
    db.physicalInventories = db.physicalInventories.filter(x => x.id !== id);
    if (selectedPhysInvId === id) selectedPhysInvId = null;
    db.moves.push({ id: Date.now(), type: 'CONTEO BORRADO SIN APLICAR', detail: `INVENTARIO FÍSICO ${s.date} · ${s.dept}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast('INVENTARIO FÍSICO BORRADO.');
  }
  /* ---------------- [ALPHA 1.5.1] checklist: aros transparentes + zoom + pantalla completa ---------------- */
  const PZ = {};
  function pinFit(fr, s) {
    const ratio = Number(String(fr.style.aspectRatio || '1/0.75').split('/')[1]) || 0.75;
    const sc = fr.parentNode, hold = sc.parentNode;
    let base;
    if (s.full) base = Math.min(window.innerWidth - 12, (window.innerHeight - hold.querySelector('.alpha-zbar').offsetHeight - 16) / ratio);
    else base = Math.min(sc.clientWidth || fr.offsetWidth, window.innerHeight * 0.74 / ratio);
    const W = Math.round(base * s.z);
    fr.style.maxWidth = 'none'; fr.style.width = W + 'px'; fr.style.margin = (W <= sc.clientWidth ? '0 auto' : '0');
    const pts = [...fr.querySelectorAll('.layout-auto-pin')].map(b => [parseFloat(b.style.left) / 100 * W, parseFloat(b.style.top) / 100 * W * ratio]);
    let d = Infinity;
    for (let i = 0; i < pts.length; i++) for (let k = i + 1; k < pts.length; k++) d = Math.min(d, Math.hypot(pts[i][0] - pts[k][0], pts[i][1] - pts[k][1]));
    if (!isFinite(d)) d = W / 4;
    fr.style.setProperty('--pd', Math.max(22, Math.min(170, d * 0.82)) + 'px');
    if (fr.classList.contains('alpha-rollos')) {   // [ALPHA 1.6.1] rollos acostados: el aro es una barra del ancho del rollo
      let dy = Infinity, dx = Infinity;
      for (let i = 0; i < pts.length; i++) for (let k = i + 1; k < pts.length; k++) {
        const ax = Math.abs(pts[i][0] - pts[k][0]), ay = Math.abs(pts[i][1] - pts[k][1]);
        if (ax < 4) dy = Math.min(dy, ay); else if (ay < 4) dx = Math.min(dx, ax);
      }
      if (!isFinite(dx)) dx = W * 0.45;
      if (!isFinite(dy)) dy = d;
      fr.style.setProperty('--pw', Math.max(40, dx * 0.8) + 'px');
      fr.style.setProperty('--ph', Math.max(18, Math.min(dy * 0.9, dx * 0.3)) + 'px');
    }
    const lab = hold.querySelector('.alpha-zbar b'); if (lab) lab.textContent = Math.round(s.z * 100) + '%';
  }
  function pinView(area, c) {
    const fr = area.querySelector('.layout-frame');
    if (!fr || fr.id === 'editorCanvasFrame') return;
    const s = PZ[c.layoutId] || (PZ[c.layoutId] = { z: 1, full: false, hide: false, sl: 0, st: 0 });
    fr.dataset.ly = c.layoutId; fr.classList.add('alpha-ring'); { const f = findLayout(c.layoutId); fr.classList.toggle('alpha-rollos', !!(f && f.layout && f.layout.pinShape === 'bar')); } fr.classList.toggle('alpha-hide', s.hide);
    fr.querySelectorAll('.layout-auto-pin').forEach(b => {
      const sm = b.querySelector('small');
      const q = Number(b.textContent.replace(sm ? sm.textContent : '', '').trim()) || 0;
      b.dataset.q = q; b.classList.toggle('q0', !q); b.classList.toggle('qn', !!q);
    });
    const hold = document.createElement('div'); hold.className = 'alpha-zhold' + (s.full ? ' full' : '');
    hold.innerHTML = `<div class="alpha-zbar"><button type="button" class="btn small secondary" data-ro="ok" data-z="-">−</button><b>100%</b><button type="button" class="btn small secondary" data-ro="ok" data-z="+">+</button>`
      + `<button type="button" class="btn small secondary" data-ro="ok" data-z="h">${s.hide ? '👁 VER CÍRCULOS' : '👁 SOLO IMAGEN'}</button>`
      + `<button type="button" class="btn small${s.full ? '' : ' secondary'}" data-ro="ok" data-z="f">${s.full ? '✕ CERRAR' : '⛶ PANTALLA COMPLETA'}</button></div><div class="alpha-zsc"></div>`;
    fr.parentNode.insertBefore(hold, fr);
    const sc = hold.querySelector('.alpha-zsc'); sc.appendChild(fr);
    document.body.classList.toggle('alpha-zfull', s.full);
    const setZ = (z, cx, cy) => {
      z = Math.max(1, Math.min(4, z));
      const r = sc.getBoundingClientRect(); cx = cx == null ? r.width / 2 : cx - r.left; cy = cy == null ? r.height / 2 : cy - r.top;
      const fx = (sc.scrollLeft + cx) / (fr.offsetWidth || 1), fy = (sc.scrollTop + cy) / (fr.offsetHeight || 1);
      s.z = z; pinFit(fr, s);
      sc.scrollLeft = fx * fr.offsetWidth - cx; sc.scrollTop = fy * fr.offsetHeight - cy;
      s.sl = sc.scrollLeft; s.st = sc.scrollTop;
    };
    hold.querySelector('.alpha-zbar').addEventListener('click', ev => {
      const b = ev.target.closest('button'); if (!b) return;
      const k = b.dataset.z;
      if (k === '+') setZ(s.z + 0.5); else if (k === '-') setZ(s.z - 0.5);
      else if (k === 'h' || k === 'f') { if (k === 'h') s.hide = !s.hide; else { s.full = !s.full; if (!s.full) s.z = 1; } drawCount(c.id); }
    });
    sc.addEventListener('scroll', () => { s.sl = sc.scrollLeft; s.st = sc.scrollTop; }, { passive: true });
    let p0 = null;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    sc.addEventListener('touchstart', e => { if (e.touches.length === 2) p0 = { d: dist(e.touches), z: s.z }; }, { passive: true });
    sc.addEventListener('touchmove', e => {
      if (!p0 || e.touches.length !== 2) return;
      e.preventDefault();
      setZ(p0.z * dist(e.touches) / p0.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    }, { passive: false });
    sc.addEventListener('touchend', e => { if (e.touches.length < 2) p0 = null; }, { passive: true });
    pinFit(fr, s);
    sc.scrollLeft = s.sl; sc.scrollTop = s.st;
    try { pinFull(fr, c); } catch (e) { console.warn(e); }   // [ALPHA 1.6.2]
    try { quickBar(fr, c, area); } catch (e) { console.warn(e); }   // [ALPHA 1.6.6]
    const twc = area.querySelector('.tablewrap'); if (twc) twc.classList.add('alpha-cards');
    if (up(c.status) !== 'COMPLETADO' && !isSup()) {
      const n = autoLeft(c);
      hold.insertAdjacentHTML('afterend', `<div class="alpha-fullbar"><button type="button" class="btn secondary" data-ro="ok" onclick="Alpha.fillAll(${c.id})">✔ PIÑA COMPLETA</button>${isEval() ? `<button type="button" class="btn ${st.fmode === c.id ? '' : 'secondary'} alpha-fbtn" data-ro="ok" onclick="${st.fmode === c.id ? 'Alpha.fModeOff()' : `Alpha.fModeOn(${c.id})`}">⚠ ${st.fmode === c.id ? 'SALIR DE FALLAS' : 'FALLAS'}</button>` : ''}<small>${n ? `<b class="alpha-qa-txt">${n} EN AZUL POR CONFIRMAR</b> · ` : ''}PIÑA COMPLETA = TODOS LOS CÍRCULOS CON SU META · DEJA EL DEDO EN UN CÍRCULO = SOLO ESE</small></div>`);
    }
    if (st.fmode === c.id) { fr.classList.add('alpha-fmode'); setTimeout(fBar, 0);
    }
  }
  window.addEventListener('resize', () => document.querySelectorAll('.alpha-zsc .layout-frame').forEach(fr => {
    const s = PZ[fr.dataset.ly]; if (s) pinFit(fr, s);
  }));

  /* =========================== [ALPHA 1.6.6] corregir sin bajar: barra rápida de la piña tocada =========================== */
  function quickBar(fr, c, area) {
    fr.addEventListener('click', ev => {
      const b = ev.target.closest && ev.target.closest('.layout-auto-pin'); if (!b) return;
      const pp = pinPos(b); if (pp) st.qe = { id: pp[0], pos: pp[1] };
    }, true);
    let bar = document.getElementById('alphaQuick');
    const qe = st.qe;
    if (!qe || qe.id !== c.id || up(c.status) === 'COMPLETADO' || page !== 'checklist') { if (bar) bar.remove(); return; }
    const ly = cntLayout(c), it = ly && (ly.items || []).find(x => x.pos === qe.pos);
    if (!it) { if (bar) bar.remove(); return; }
    const e = c.entries[qe.pos] || {}, q = Number(e.qty || 0), g = posGoal(ly, qe.pos);
    const prod = (db.products || []).find(x => C.zeroKey(x.sku) === C.zeroKey(it.sku)) || {};
    fr.querySelectorAll('.layout-auto-pin').forEach(b => { const pp = pinPos(b); b.classList.toggle('alpha-sel', !!pp && pp[1] === qe.pos); });
    if (!bar) { bar = document.createElement('div'); bar.id = 'alphaQuick'; bar.className = 'alpha-quick'; document.body.appendChild(bar); }
    const fb = area.querySelectorAll('tbody tr')[ (ly.items || []).indexOf(it) ];
    const faultBtn = fb && fb.querySelector('.alpha-fault-btn');
    bar.innerHTML = `<div class="alpha-quick-h"><b>#${esc(String(it.label || it.pos))}</b><span>${esc(up(it.name || prod.name || it.sku))}</span><button type="button" class="alpha-quick-x" data-ro="ok" onclick="Alpha.quickClose()">✕</button></div>
      <div class="alpha-quick-r"><small>META ${g}</small>
        <button type="button" class="btn secondary" data-ro="ok" onclick="adjustCustom(${c.id},${JSON.stringify(qe.pos)},-1)">−</button>
        <b class="alpha-quick-q${e.auto ? ' qa' : ''}">${q}</b>
        <button type="button" class="btn secondary" data-ro="ok" onclick="adjustCustom(${c.id},${JSON.stringify(qe.pos)},1)">+</button>
        ${g ? `<button type="button" class="btn secondary" data-ro="ok" onclick="Alpha.quickFull()">= ${g}</button>` : ''}
        ${faultBtn ? `<button type="button" class="btn small secondary" data-ro="ok" onclick="${esc(faultBtn.getAttribute('onclick'))}">⚠</button>` : ''}</div>`;
    document.body.classList.add('alpha-qbar');
  }
  function quickClose() { st.qe = null; const b = document.getElementById('alphaQuick'); if (b) b.remove(); document.body.classList.remove('alpha-qbar'); document.querySelectorAll('.layout-auto-pin.alpha-sel').forEach(x => x.classList.remove('alpha-sel')); }
  function quickFull() { const qe = st.qe; if (!qe) return; fillPos(qe.id, qe.pos, false); save(); drawCount(qe.id); }

  /* --- [ALPHA 1.6.6] CONTEOS REGISTRADOS agrupados: "EN CURSO / POR AUTORIZAR" y luego "CHECKLIST 21 DIC" (inventario general) --- */
  const MES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  function dShort(d) { const m = String(d || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])} ${MES[Number(m[2]) - 1]}${m[1] !== String(new Date().getFullYear()) ? ' ' + m[1] : ''}` : String(d || ''); }
  function groupCounts(el) {
    const list = (db.counts || []).slice();
    if (list.length < 1) return;
    const invs = db.physicalInventories || [];
    const groups = new Map();
    const add = (k, label, sortKey, c, open) => { if (!groups.has(k)) groups.set(k, { label, sortKey, open, items: [] }); groups.get(k).items.push(c); };
    list.forEach(c => {
      const ids = c.appliedIn || [];
      const inv = ids.map(id => invs.find(x => x.id === id)).filter(Boolean).sort((a, b) => b.id - a.id)[0];
      if (inv) {
        const label = inv.general ? `CHECKLIST ${dShort(inv.date)} · INVENTARIO GENERAL` : `INVENTARIO ${esc(up(inv.dept || ''))} ${dShort(inv.date)}`;
        add('i' + inv.id, label, inv.id, c, false);
      } else if (up(c.status) !== 'COMPLETADO') add('open', 'EN CURSO', Infinity, c, true);
      else if (c.flow === 'inv') add('pend', 'FINALIZADOS · ESPERAN AUTORIZACIÓN', Infinity - 1, c, true);
      else {
        const t = Date.parse(c.created || '') || c.id, d = new Date(t);
        const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        add('d' + ymd, `CONTEOS DEL ${dShort(ymd)}`, t, c, false);
      }
    });
    const G = [...groups.values()].sort((a, b) => b.sortKey - a.sortKey);
    const row = c => `<tr><td>${esc(up(c.dept))}</td><td>${esc(up(c.lotName || ''))} ${c.layoutName ? '· ' + esc(up(c.layoutName)) : ''}</td><td>${esc(up(c.status))}</td><td>${esc(up(c.owner))}</td><td><button type="button" class="btn small secondary" onclick="drawCount(${c.id})">ABRIR</button></td></tr>`;
    st.cgOpen = st.cgOpen || {};
    el.innerHTML = `<h3>CONTEOS REGISTRADOS</h3>` + G.map((g, i) => {
      const k = g.label, open = st.cgOpen[k] != null ? st.cgOpen[k] : (g.open || (i === 0 && !G.some(x => x.open)));
      const depts = [...new Set(g.items.map(c => up(c.dept)))];
      return `<details class="alpha-cg"${open ? ' open' : ''} ontoggle="Alpha.cgToggle(this)" data-k="${esc(k)}"><summary><b>${g.label}</b><span>${g.items.length} CONTEO(S) · ${depts.length} DEPTO(S)</span></summary>
        <div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE / LAYOUT</th><th>ESTADO</th><th>RESPONSABLE</th><th>ACCIÓN</th></tr></thead><tbody>${g.items.sort((a, b) => (Date.parse(b.created || '') || b.id) - (Date.parse(a.created || '') || a.id)).map(row).join('')}</tbody></table></div></details>`;
    }).join('');
  }
  function cgToggle(d) { st.cgOpen = st.cgOpen || {}; st.cgOpen[d.dataset.k] = d.open; }

  /* =========================== [ALPHA 1.6.7] CELEBRACIÓN: sello + avance por mueble; confeti, trofeo y podio al final =========================== */
  const ANIM_KEY = 'suc301.alpha.anim';
  function animOn() { try { const v = localStorage.getItem(ANIM_KEY); if (window.SUC301_NOGUIDES === true) return v === 'on'; return v !== 'off'; } catch (e) { return true; } }
  function animSet(v) { try { localStorage.setItem(ANIM_KEY, v ? 'on' : 'off'); } catch (e) { /* */ } toast(v ? 'ANIMACIONES ENCENDIDAS EN ESTE CELULAR.' : 'ANIMACIONES APAGADAS EN ESTE CELULAR.'); render(); }
  /** Colores de la celebración: los de la temporada, o los de Parisina. */
  function celebColors() { const t = themeNow(); return t && TH[t] ? (TH[t].band || TH[t].colors) : ['#c8102e', '#ffffff', '#1d2925', '#f4b400', '#e85d75']; }
  function celebShapes() { return ['▮', '▮', '●']; }
  function confetti(box, ms, n) {
    const cv = document.createElement('canvas'); cv.className = 'alpha-cf'; box.appendChild(cv);
    const W = cv.width = innerWidth * devicePixelRatio, H = cv.height = innerHeight * devicePixelRatio, g = cv.getContext('2d');
    const col = celebColors(), sh = celebShapes(), s = devicePixelRatio;
    const P = Array.from({ length: n }, () => ({ x: Math.random() * W, y: -Math.random() * H * 0.6, vx: (Math.random() - .5) * 3 * s, vy: (1.2 + Math.random() * 2.4) * s, r: Math.random() * 6, vr: (Math.random() - .5) * .3, c: col[Math.floor(Math.random() * col.length)], k: sh[Math.floor(Math.random() * sh.length)], z: (8 + Math.random() * 8) * s }));
    const t0 = performance.now();
    const step = t => {
      g.clearRect(0, 0, W, H);
      P.forEach(p => { p.x += p.vx; p.y += p.vy; p.vy += 0.04 * s; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.font = `${p.z}px system-ui`; g.textAlign = 'center';
        g.globalAlpha = Math.max(0, 1 - (t - t0) / ms * .6); if (p.k === '●') { g.beginPath(); g.arc(0, 0, p.z / 5, 0, 7); g.fill(); } else g.fillRect(-p.z / 5, -p.z / 3, p.z / 2.5, p.z / 1.6); g.restore(); });
      if (t - t0 < ms) requestAnimationFrame(step); else cv.remove();
    };
    requestAnimationFrame(step);
  }
  function celebBox() { let b = document.getElementById('alphaCeleb'); if (b) b.remove(); b = document.createElement('div'); b.id = 'alphaCeleb'; b.className = 'alpha-celeb'; document.body.appendChild(b); return b; }
  /** Color principal de la celebración (temporada o Parisina). */
  function celebAccent() { const t = themeNow(); return ({ navidad: '#16a34a', patrias: '#006847', muertos: '#f97316', valentin: '#e11d48', madres: '#ec4899', carnaval: '#a855f7' })[t] || '#c8102e'; }
  function countUp(el, from, to, ms) { const t0 = performance.now(); const f = t => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (to - from) * e); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }
  /** Estallido chico desde el centro (moderno, no lluvia). */
  function burst(box, x, y, n) {
    const col = celebColors();
    for (let i = 0; i < n; i++) {
      const d = document.createElement('i'); d.className = 'alpha-dot';
      const a = (i / n) * Math.PI * 2 + Math.random() * .4, r = 70 + Math.random() * 60;
      d.style.cssText = `left:${x}px;top:${y}px;background:${col[i % col.length]};--dx:${Math.cos(a) * r}px;--dy:${Math.sin(a) * r}px;animation-delay:${.42 + Math.random() * .08}s`;
      box.appendChild(d); setTimeout(() => d.remove(), 1500);
    }
  }
  /** Al finalizar un mueble: palomita que se dibuja + barra de avance con cuenta. Luego sigue. */
  function celebrateMueble(c, then) {
    const pr = progress();
    if (pr.total && pr.n >= pr.total) return celebrateAll(then);
    if (!animOn()) return then && then();
    const b = celebBox(), acc = celebAccent(), pct = pr.total ? pr.n / pr.total : 0, prev = pr.total ? Math.max(0, pr.n - 1) / pr.total : 0;
    b.style.setProperty('--acc', acc);
    b.innerHTML = `<div class="alpha-ok">
      <svg class="alpha-ok-ic" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44"/><path d="M30 52 L44 66 L71 37"/></svg>
      <div class="alpha-ok-t">${esc(up(c.layoutName || ''))}</div><div class="alpha-ok-s">CONTADO</div>
      <div class="alpha-ok-bar"><i style="width:${prev * 100}%"></i></div>
      <div class="alpha-ok-n"><b><span class="n">${Math.max(0, pr.n - 1)}</span> / ${pr.total}</b><small>MUEBLES DEL CHECKLIST</small></div></div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => { const i = b.querySelector('.alpha-ok-bar i'); if (i) i.style.width = (pct * 100) + '%'; }));
    setTimeout(() => { const n = b.querySelector('.n'); if (n) countUp(n, Math.max(0, pr.n - 1), pr.n, 700); }, 450);
    const ic = b.querySelector('.alpha-ok-ic').getBoundingClientRect(); burst(b, ic.left + ic.width / 2, ic.top + ic.height / 2, 14);
    try { navigator.vibrate && navigator.vibrate(18); } catch (e) { /* */ }
    const done = () => { if (!b.isConnected) return; b.classList.add('out'); setTimeout(() => { b.remove(); then && then(); }, 260); };
    b.onclick = done; setTimeout(done, 1900);
  }
  /** Resumen del ciclo para el gran final y el podio. */
  function cycleStats() {
    const pr = progress(), since = pr.since;
    const cs = (db.counts || []).filter(c => up(c.status) === 'COMPLETADO' && (Date.parse(c.closed || c.created || '') || 0) >= since);
    const last = {}; cs.forEach(c => { const k = String(c.layoutId), t = Date.parse(c.closed || '') || 0; if (!last[k] || t > (Date.parse(last[k].closed || '') || 0)) last[k] = c; });
    const L = Object.values(last);
    const pin = L.reduce((a, c) => { const f = findLayout(c.layoutId); return a + (f ? (f.layout.items || []).length : Object.keys(c.entries || {}).length); }, 0);
    let fl = []; try { fl = C.faultsOf(evs(), cyc().current); } catch (e) { /* */ }
    const t0 = Math.min(...cs.map(c => Date.parse(c.created || '') || Infinity)), t1 = Math.max(...cs.map(c => Date.parse(c.closed || '') || 0));
    const by = {};
    L.forEach(c => { const u = up(c.owner || ''); if (!u) return; const o = by[u] = by[u] || { u, n: 0, ms: 0, f: 0 }; o.n++; o.ms += Math.max(0, (Date.parse(c.closed || '') || 0) - (Date.parse(c.created || '') || 0)); });
    fl.forEach(e => { const c = last[String(e.layoutId)]; const u = c && up(c.owner || ''); if (u && by[u]) by[u].f += (e.faults || []).length || 1; });
    const people = Object.values(by); const name = u => { const x = (db.users || []).find(y => up(y.username) === u); return x && x.fullName ? up(String(x.fullName).split(/\s+/)[0]) : u; };
    const top = (arr, k, asc) => arr.slice().sort((a, b) => asc ? a[k] - b[k] : b[k] - a[k]).slice(0, 3);
    return { people, muebles: L.length, pin, fallas: fl.length, min: isFinite(t0) && t1 ? Math.round((t1 - t0) / 60000) : 0,
      more: top(people, 'n').map(p => [name(p.u), p.n + ' MUEBLES']),
      fewer: top(people.filter(p => p.n >= 1), 'f', true).map(p => [name(p.u), p.f + ' FALLAS']),
      fast: top(people.filter(p => p.n >= 1).map(p => ({ ...p, avg: p.ms / p.n })), 'avg', true).map(p => [name(p.u), Math.max(1, Math.round(p.avg / 60000)) + ' MIN/MUEBLE']) };
  }
  function hm(m) { return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`; }
  /* ---------- [ALPHA 1.6.7] niveles, medallas y reconocimientos ---------- */
  const LEVELS = [[0, 'APRENDIZ'], [25, 'CONTADOR'], [100, 'EXPERTO'], [300, 'MAESTRO DE PISO']];
  const MEDALS = [
    ['primero', '🧵', 'PRIMER MUEBLE', 'CONTASTE TU PRIMER MUEBLE'],
    ['check', '✅', 'PRIMER CHECKLIST', 'PARTICIPASTE EN UN CHECKLIST COMPLETO'],
    ['cien', '💯', '100 MUEBLES', '100 MUEBLES CONTADOS'],
    ['limpio', '✨', 'SIN FALLAS', 'UN CHECKLIST CON 10+ MUEBLES TUYOS Y 0 FALLAS'],
    ['racha', '🔥', '5 SEGUIDOS', 'PARTICIPASTE EN 5 CHECKLISTS SEGUIDOS'],
    ['estrella', '⭐', 'ESTRELLA', 'RECIBISTE UN RECONOCIMIENTO']];
  function personStats(u) {
    u = up(u || '');
    const mine = (db.counts || []).filter(c => up(c.status) === 'COMPLETADO' && up(c.owner || '') === u);
    const k = cyc(), wins = k.ended.map((e, i) => ({ cycle: e.cycle, a: i ? Date.parse(k.ended[i - 1].end) : 0, b: Date.parse(e.end) }));
    const inW = (c, w) => { const t = Date.parse(c.closed || c.created || '') || 0; return t >= w.a && t < w.b; };
    const part = wins.map(w => { const cs = mine.filter(c => inW(c, w)); let f = 0; try { const ids = new Set(cs.map(c => String(c.layoutId))); f = C.faultsOf(evs(), w.cycle).filter(e => ids.has(String(e.layoutId))).length; } catch (e) { /* */ } return { n: cs.length, f }; });
    let streak = 0, best = 0; part.forEach(x => { streak = x.n ? streak + 1 : 0; best = Math.max(best, streak); });
    let stars = (st.kudoCounts || {})[up(userOfOwner(u))] || 0; if (u === up(db.user || '')) stars = Math.max(stars, (st.myKudos || []).length);
    const pts = mine.length + stars * 5;
    const got = { primero: mine.length >= 1, check: part.some(x => x.n) || (progress().total && progress().n >= progress().total && mine.length > 0), cien: mine.length >= 100,
      limpio: part.some(x => x.n >= 10 && !x.f), racha: best >= 5, estrella: stars > 0 };
    let li = 0; LEVELS.forEach((l, i) => { if (pts >= l[0]) li = i; });
    const next = LEVELS[li + 1];
    return { u, muebles: mine.length, pts, level: LEVELS[li][1], li, next: next ? next[1] : '', toNext: next ? next[0] - pts : 0, pctNext: next ? (pts - LEVELS[li][0]) / (next[0] - LEVELS[li][0]) : 1, got, stars };
  }
  function medalsHtml(got, fresh) { return `<div class="alpha-md">${MEDALS.map(m => `<div class="${got[m[0]] ? 'on' : ''}${fresh && fresh.includes(m[0]) ? ' new' : ''}" title="${esc(m[3])}"><span>${m[1]}</span><small>${m[2]}</small></div>`).join('')}</div>`; }
  function levelHtml(S) {
    return `<div class="alpha-lv"><div class="alpha-lv-h"><b>${S.level}</b><span>${S.pts} PTS</span></div><div class="alpha-lv-bar"><i style="width:${Math.round(S.pctNext * 100)}%"></i></div>
      <small>${S.next ? `TE FALTAN <b>${S.toNext}</b> PARA <b>${S.next}</b>` : 'NIVEL MÁXIMO 👑'}</small></div>`;
  }
  /** Tarjeta "MI NIVEL" en el inicio. */
  function myLevelCard() {
    const u = up(db.user || ''); if (!u) return '';
    const S = personStats(u);
    return `<div class="alpha-mylv"><div class="alpha-mylv-t"><b>MI NIVEL</b>${S.stars ? `<span>⭐ ${S.stars}</span>` : ''}</div><div class="alpha-mylv-r"><button type="button" class="alpha-mylv-av" data-ro="ok" onclick="Alpha.avatarPick()">${avatarHtml(u, 64)}<small>CAMBIAR</small></button><div style="flex:1;min-width:0">${levelHtml(S)}</div></div>${medalsHtml(S.got)}</div>`;
  }
  /** Los conteos guardan el NOMBRE de quien contó (db.user); los ⭐ van por USUARIO. */
  const userOfOwner = o => { const x = (db.users || []).find(y => up(y.fullName || '') === up(o) || up(y.username) === up(o)); return x ? x.username : o; };
  const NAME = u => { const x = (db.users || []).find(y => up(y.username) === up(u) || up(y.fullName || '') === up(u)); return up(String((x && x.fullName) || u).split(/\s+/)[0]); };
  const PCOL = ['#c8102e', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2'];
  /** Al terminar TODO el checklist: meta del equipo, gracias personal, nivel y medallas, y ⭐ para reconocer. */
  function celebrateAll(then, viewer) {
    const S = cycleStats(), b = celebBox(), acc = celebAccent(), t = mzt(), M = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
    const meU = up(viewer || db.user || ''), P = S.people.slice().sort((x, y) => y.n - x.n);
    const tot = P.reduce((a, x) => a + x.n, 0) || 1, mine = P.find(x => x.u === meU), my = personStats(meU);
    const key = 'suc301.alpha.medals.' + meU; let before = []; try { before = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { /* */ }
    const fresh = Object.keys(my.got).filter(k => my.got[k] && !before.includes(k)); try { localStorage.setItem(key, JSON.stringify(Object.keys(my.got).filter(k => my.got[k]))); } catch (e) { /* */ }
    b.classList.add('big'); b.style.setProperty('--acc', acc);
    b.innerHTML = `<div class="alpha-fin">
      <div class="alpha-fin-top"><small>CHECKLIST · ${t[2]} ${M[t[1] - 1]} ${t[0]}</small><h2>¡Lo logramos!</h2><p>Entre todos: <b>${S.muebles} de ${S.muebles}</b> muebles</p></div>
      <div class="alpha-team"><div class="alpha-team-bar">${P.map((x, i) => `<i style="--w:${x.n / tot * 100}%;background:${PCOL[i % PCOL.length]};animation-delay:${.3 + i * .25}s"></i>`).join('')}</div>
        <div class="alpha-team-l">${P.map((x, i) => `<div><span class="sw" style="background:${PCOL[i % PCOL.length]}"></span>${avatarHtml(x.u, 30)}<b>${esc(NAME(x.u))}</b><small>${x.n} MUEBLES</small>${isAdm() && x.u !== meU ? `<button type="button" data-ro="ok" onclick="Alpha.kudosAsk('${esc(userOfOwner(x.u))}')">⭐ RECONOCER</button>` : ''}</div>`).join('')}</div></div>
      ${mine ? `<div class="alpha-thx"><div class="alpha-thx-h">${avatarHtml(meU, 46)}<span>¡Gracias, ${esc(NAME(meU))}! 💪</span></div>
        <p>Contaste <b>${mine.n} muebles</b>${mine.f ? ` y marcaste <b>${mine.f} falla(s)</b> que ya se pueden corregir` : ' sin fallas'}.</p>
        ${levelHtml(my)}${medalsHtml(my.got, fresh)}${fresh.length ? `<div class="alpha-newmd">🎉 NUEVA MEDALLA: ${fresh.map(k => (MEDALS.find(m => m[0] === k) || [])[2]).join(' · ')}</div>` : ''}</div>` : ''}
      <button type="button" class="alpha-fin-btn" data-ro="ok" onclick="Alpha.celebClose()">Listo</button></div>`;
    st.celebThen = then;
    requestAnimationFrame(() => requestAnimationFrame(() => b.querySelectorAll('.alpha-team-bar i').forEach(i => { i.style.width = i.style.getPropertyValue('--w'); })));
    if (animOn()) { setTimeout(() => b.isConnected && confetti(b, 4200, 70), 500); try { navigator.vibrate && navigator.vibrate([20, 60, 20]); } catch (e) { /* */ } }
    try { localStorage.setItem('suc301.alpha.finseen.' + meU, String(progress().since)); } catch (e) { /* */ }
  }
  /** A quien participó y no estaba al terminar: el gran final le sale una vez al abrir la app. */
  function finalForOthers() {
    if (st.finChecked || G.open || document.getElementById('alphaCeleb')) return;
    const pr = progress(); if (!pr.total || pr.n < pr.total) return;
    const u = up(db.user || ''); if (!u) return;
    st.finChecked = true;
    let seen = ''; try { seen = localStorage.getItem('suc301.alpha.finseen.' + u) || ''; } catch (e) { /* */ }
    if (seen === String(pr.since)) return;
    if (!cycleStats().people.some(x => x.u === u)) return;
    if (animOn() || window.SUC301_NOGUIDES !== true) setTimeout(() => celebrateAll(null, u), 600);
  }
  /* ⭐ reconocimientos */
  const KUDO_QUICK = ['¡EXCELENTE ACOMODO!', '¡CONTEO IMPECABLE!', '¡GRACIAS POR TU APOYO!', '¡GRAN TRABAJO EN EQUIPO!', '¡CERO FALLAS, BIEN HECHO!'];
  function kudosAsk(u) {
    modal(`<h3>⭐ RECONOCER A ${esc(NAME(u))}</h3><div class="muted">LE LLEGA COMO AVISO LA PRÓXIMA VEZ QUE ABRA LA APP Y SE GUARDA EN SU NIVEL (+5 PTS).</div>
      <div class="alpha-kq">${KUDO_QUICK.map(m => `<button type="button" class="btn secondary" onclick="document.getElementById('kudoMsg').value='${m}'">${m}</button>`).join('')}</div>
      <div class="field"><label>MENSAJE</label><input id="kudoMsg" maxlength="140" placeholder="ESCRIBE UN MENSAJE CORTO"></div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.kudosGive('${esc(u)}')">⭐ ENVIAR</button><button type="button" class="btn secondary" onclick="Alpha.close()">CANCELAR</button></div>`);
  }
  async function kudosGive(u) {
    const msg = up((document.getElementById('kudoMsg') || {}).value || '').trim();
    if (!msg) return toast('ESCRIBE O ESCOGE UN MENSAJE.');
    if (!online('PARA ENVIAR UN RECONOCIMIENTO SE NECESITA INTERNET.')) return;
    try { await call('kudos', { op: 'give', to: u, msg }); st.kudoCounts = st.kudoCounts || {}; st.kudoCounts[up(u)] = (st.kudoCounts[up(u)] || 0) + 1; close(); toast(`⭐ RECONOCIMIENTO ENVIADO A ${NAME(u)}.`); }
    catch (e) { toast(up(e.message || 'NO SE PUDO.')); }
  }
  async function kudosLoad() {
    if (st.kudoLoaded || !navigator.onLine || !gUser() || document.getElementById('pwActual') || Date.now() < (st.kudoRetry || 0)) return; st.kudoLoaded = true;
    try {
      const r = await call('kudos', { op: 'mine' }); st.kudoCounts = r.counts || {}; st.myKudos = r.list || [];
      const un = (r.list || []).filter(k => (r.unseen || []).includes(k.id));
      if (un.length) setTimeout(() => kudoShow(un), 900);
      if (page === 'dashboard') render();
    } catch (e) { st.kudoLoaded = false; st.kudoRetry = Date.now() + 60000; }
  }
  function kudoShow(list) {
    if (G.open || document.getElementById('alphaCeleb')) return setTimeout(() => kudoShow(list), 1500);
    const b = celebBox(), k = list[0]; b.style.setProperty('--acc', celebAccent());
    b.innerHTML = `<div class="alpha-ok alpha-kudo"><div class="alpha-kudo-s">⭐</div><div class="alpha-ok-s">RECONOCIMIENTO</div>
      <div class="alpha-kudo-m">“${esc(k.msg)}”</div><div class="alpha-kudo-f">${avatarHtml(k.from, 28)} ${esc(up(String(k.fromName || k.from).split(/\s+/)[0]))}</div>
      <button type="button" class="alpha-fin-btn dark" data-ro="ok" onclick="Alpha.kudoOk(${k.id})">¡GRACIAS!</button></div>`;
    st.kudoQueue = list.slice(1);
    confetti(b, 2200, 40);
  }
  function kudoOk(id) { const b = document.getElementById('alphaCeleb'); if (b) b.remove(); call('kudos', { op: 'seen', id }).catch(() => {}); if ((st.kudoQueue || []).length) setTimeout(() => kudoShow(st.kudoQueue), 300); else if (page === 'dashboard') render(); }
  function celebClose() { clearInterval(st.finT); const b = document.getElementById('alphaCeleb'); if (b) b.remove(); const t = st.celebThen; st.celebThen = null; t && t(); }

  /* =========================== [ALPHA 1.7] GATITOS (avatar de cada quien) =========================== */
  const CATS = {
    gris:     { n: 'GRIS', b: '#a3acb6', d: '#7d8792' },
    naranja:  { n: 'NARANJA', b: '#f6a24a', d: '#d9731c', st: 1 },
    negro:    { n: 'NEGRO', b: '#2f2f35', d: '#1b1b1f', eye: '#f5d142' },
    siames:   { n: 'SIAMÉS', b: '#f1e6d4', d: '#5b4636', mask: 1, eye: '#4aa3df' },
    calico:   { n: 'CALICÓ', b: '#fbfaf7', d: '#3a3a3a', o: '#f39a3d', cal: 1 },
    blanco:   { n: 'BLANCO', b: '#ffffff', d: '#d9dde1', eye: '#5bb974' },
    atigrado: { n: 'ATIGRADO', b: '#c39a6b', d: '#6e5134', st: 1 },
    carey:    { n: 'CAREY', b: '#3d2c25', d: '#2a1d18', o: '#c8692c', cal: 1 }
  };
  const FACES = [['feliz', 'FELIZ'], ['dormilon', 'DORMILÓN'], ['guino', 'GUIÑO']];
  /** Gatito original en SVG. acc: 'lentes' | 'gorro' | 'corona' | 'santa' (varios). */
  function catSvg(cat, face, acc, bg) {
    const C0 = CATS[cat] || CATS.gris, line = cat === 'negro' || cat === 'carey' ? '#ffffff' : '#2b2b2b', eye = C0.eye || '#2b2b2b';
    const A = acc || [];
    const eyes = face === 'dormilon' ? `<path d="M31 57 q6 5 12 0 M57 57 q6 5 12 0" stroke="${line}" stroke-width="3" fill="none" stroke-linecap="round"/>`
      : face === 'guino' ? `<path d="M31 58 q6 -6 12 0" stroke="${line}" stroke-width="3" fill="none" stroke-linecap="round"/><ellipse cx="63" cy="57" rx="4.2" ry="5.2" fill="${eye}"/><circle cx="64.4" cy="55.4" r="1.4" fill="#fff"/>`
      : `<path d="M31 59 q6 -7 12 0 M57 59 q6 -7 12 0" stroke="${line}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    const stripes = C0.st ? `<path d="M50 30 v8 M42 32 l2 7 M58 32 l-2 7" stroke="${C0.d}" stroke-width="3" stroke-linecap="round"/><path d="M17 58 h7 M17 64 h6 M83 58 h-7 M83 64 h-6" stroke="${C0.d}" stroke-width="2.5" stroke-linecap="round"/>` : '';
    const patches = C0.cal ? `<path d="M18 50 Q22 30 42 31 Q40 46 26 54 Z" fill="${C0.o}"/><path d="M62 31 Q80 33 83 52 Q70 50 60 40 Z" fill="${C0.d}"/>` : '';
    const mask = C0.mask ? `<ellipse cx="50" cy="66" rx="17" ry="13" fill="${C0.d}" opacity=".55"/>` : '';
    const earIn = cat === 'negro' ? '#5a4a52' : '#f6b6c4';
    const ears = `<path d="M19 47 L24 13 L44 33 Z" fill="${C0.mask ? C0.d : C0.b}" stroke="${C0.d}" stroke-width="2" stroke-linejoin="round"/><path d="M81 47 L76 13 L56 33 Z" fill="${C0.mask ? C0.d : C0.b}" stroke="${C0.d}" stroke-width="2" stroke-linejoin="round"/>
      <path d="M25 40 L27 21 L38 33 Z" fill="${earIn}"/><path d="M75 40 L73 21 L62 33 Z" fill="${earIn}"/>`;
    const head = `<ellipse cx="50" cy="60" rx="34" ry="29" fill="${C0.b}" stroke="${C0.d}" stroke-width="2"/>`;
    const nose = `<path d="M46.5 66 h7 l-3.5 4 Z" fill="#f08aa0"/><path d="M50 70 q-3 4 -7 2 M50 70 q3 4 7 2" stroke="${line}" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M30 68 l-14 -2 M30 72 l-14 3 M70 68 l14 -2 M70 72 l14 3" stroke="${line}" stroke-width="1.4" opacity=".55" stroke-linecap="round"/><circle cx="33" cy="68" r="4" fill="#f6a3b5" opacity=".45"/><circle cx="67" cy="68" r="4" fill="#f6a3b5" opacity=".45"/>`;
    const lentes = A.includes('lentes') ? `<g fill="none" stroke="#1d2925" stroke-width="2.6"><circle cx="37" cy="58" r="8"/><circle cx="63" cy="58" r="8"/><path d="M45 58 h10"/></g>` : '';
    const gorro = A.includes('gorro') && !A.includes('corona') && !A.includes('santa') ? `<path d="M27 36 Q50 4 73 36 Z" fill="#2563eb"/><rect x="25" y="33" width="50" height="8" rx="4" fill="#1e40af"/><circle cx="50" cy="12" r="5" fill="#fff"/>` : '';
    const santa = A.includes('santa') && !A.includes('corona') ? `<path d="M26 37 Q44 2 78 18 Q70 22 72 36 Z" fill="#e11d48"/><rect x="23" y="33" width="54" height="9" rx="4.5" fill="#fff"/><circle cx="79" cy="19" r="6" fill="#fff"/>` : '';
    const corona = A.includes('corona') ? `<path d="M30 36 L33 16 L42 27 L50 11 L58 27 L67 16 L70 36 Z" fill="#f5b301" stroke="#c98a00" stroke-width="1.5" stroke-linejoin="round"/><circle cx="50" cy="26" r="2.6" fill="#e11d48"/><circle cx="38" cy="30" r="2" fill="#2563eb"/><circle cx="62" cy="30" r="2" fill="#16a34a"/>` : '';
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${bg === false ? '' : `<circle cx="50" cy="50" r="50" fill="${bg || '#fcecee'}"/>`}${ears}${head}${patches}${mask}${stripes}${eyes}${nose}${lentes}${gorro}${santa}${corona}</svg>`;
  }
  /** Accesorios ganados por nivel (+ adorno de temporada). */
  function accFor(li) { const a = []; if (li >= 1) a.push('lentes'); if (li >= 2) a.push('gorro'); if (li >= 3) a.push('corona'); if (themeNow() === 'navidad') a.push('santa'); return a; }
  /** Avatar por NOMBRE (los conteos guardan el nombre) o por usuario. */
  function avatarOf(nameOrUser) {
    const A = st.avatars || {}, k = up(nameOrUser || '');
    if (A[k]) return A[k];
    return Object.values(A).find(a => up(a.name || '') === k) || null;
  }
  function avatarHtml(nameOrUser, size, cls) {
    const a = avatarOf(nameOrUser);
    let li = 0; try { li = personStats(up(a && a.name ? a.name : nameOrUser)).li; } catch (e) { /* */ }
    const inner = a ? catSvg(a.cat, a.face, accFor(li)) : `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="#e9ecef"/><text x="50" y="62" text-anchor="middle" font-size="34" font-weight="800" fill="#8a9096" font-family="system-ui">${esc(String(nameOrUser || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2))}</text></svg>`;
    return `<span class="alpha-av ${cls || ''}" style="width:${size}px;height:${size}px">${inner}</span>`;
  }
  async function avatarsLoad() {
    if (st.avLoaded || !navigator.onLine || !gUser() || document.getElementById('pwActual') || Date.now() < (st.avRetry || 0)) return; st.avLoaded = true;
    try { const r = await call('avatar', { op: 'all' }); st.avatars = r.avatars || {}; avatarPaint(); if (page === 'dashboard') render(); setTimeout(avatarFirst, 1500); }
    catch (e) { st.avLoaded = false; st.avRetry = Date.now() + 60000; }
  }
  function avatarFirst() {
    const u = gUser(); if (!u || !st.avatars || st.avatars[u] || G.open || document.getElementById('alphaCeleb') || document.querySelector('#alphaModal:not(.hide)')) return;
    try { if (localStorage.getItem('suc301.alpha.avask.' + u)) return; localStorage.setItem('suc301.alpha.avask.' + u, '1'); } catch (e) { /* */ }
    if (window.SUC301_NOGUIDES === true) return;
    avatarPick(true);
  }
  function avatarPick(first) {
    const u = gUser(), cur = (st.avatars || {})[u] || { cat: 'naranja', face: 'feliz' };
    st.avDraft = { cat: cur.cat, face: cur.face };
    let li = 0; try { li = personStats(up(db.user)).li; } catch (e) { /* */ }
    const draw = () => {
      const d = st.avDraft, el = document.getElementById('alphaAvPick'); if (!el) return;
      el.querySelector('.big').innerHTML = catSvg(d.cat, d.face, accFor(li), '#fff4f5');
      el.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === d.cat));
      el.querySelectorAll('[data-cat]').forEach(b => { b.innerHTML = catSvg(b.dataset.cat, d.face, [], '#f6f7f8') + `<small>${CATS[b.dataset.cat].n}</small>`; });
      el.querySelectorAll('[data-face]').forEach(b => b.classList.toggle('on', b.dataset.face === d.face));
    };
    modal(`<div id="alphaAvPick"><h3>${first ? '¡HOLA! ESCOGE TU GATITO 🐱' : 'TU GATITO'}</h3>
      <div class="muted">SALE JUNTO A TU NOMBRE, EN EL EQUIPO Y EN LOS RECONOCIMIENTOS. AL SUBIR DE NIVEL GANA ACCESORIOS: LENTES (CONTADOR), GORRO (EXPERTO) Y CORONA (MAESTRO DE PISO).</div>
      <div class="big"></div>
      <div class="alpha-avf">${FACES.map(f => `<button type="button" class="btn small secondary" data-face="${f[0]}">${f[1]}</button>`).join('')}</div>
      <div class="alpha-avg">${Object.keys(CATS).map(k => `<button type="button" data-cat="${k}"></button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.avatarSave()">GUARDAR</button><button type="button" class="btn secondary" onclick="Alpha.close()">${first ? 'DESPUÉS' : 'CANCELAR'}</button></div></div>`);
    const el = document.getElementById('alphaAvPick');
    el.addEventListener('click', ev => { const c = ev.target.closest('[data-cat]'), f = ev.target.closest('[data-face]'); if (c) st.avDraft.cat = c.dataset.cat; if (f) st.avDraft.face = f.dataset.face; if (c || f) draw(); });
    draw();
  }
  async function avatarSave() {
    if (!online('PARA GUARDAR TU GATITO SE NECESITA INTERNET.')) return;
    try { const r = await call('avatar', { op: 'set', cat: st.avDraft.cat, face: st.avDraft.face }); st.avatars = r.avatars || st.avatars; close(); avatarPaint(); render(); toast('¡LISTO! ESTE ES TU GATITO 🐱'); }
    catch (e) { toast(up(e.message || 'NO SE PUDO.')); }
  }
  /** Gatito arriba junto al nombre y en el saludo. */
  function avatarPaint() {
    const box = document.querySelector('.topbar .user'); if (!box || db.loggedOut || document.getElementById('pwActual')) return;
    let a = document.getElementById('alphaAvTop');
    if (!a) { a = document.createElement('button'); a.type = 'button'; a.id = 'alphaAvTop'; a.className = 'alpha-avtop'; a.dataset.ro = 'ok'; a.onclick = () => avatarPick(false); const nm = document.getElementById('userName'), sp = (nm && nm.parentElement) || box; sp.insertBefore(a, sp.firstChild); }
    const h = avatarHtml(up(db.user || ''), 28); if (a.dataset.h !== h) { a.innerHTML = h; a.dataset.h = h; }
    const h1 = page === 'dashboard' && document.querySelector('#view .pagehead h1');
    if (h1 && !h1.querySelector('.alpha-av')) h1.insertAdjacentHTML('afterbegin', avatarHtml(up(db.user || ''), 44, 'h1'));
  }
  /** Catálogo de Ajustes: 60 a la vez (antes dibujaba los 2,000 de golpe). */
  window.AlphaCatRows = function (list) {
    const f = st.catF || 'ACTIVOS';
    const pk = f === 'SINMUEBLE' ? placedKeys() : null;
    const L = f === 'TODOS' ? list : f === 'SINMUEBLE' ? list.filter(p => p.active !== false && !pk.has(C.zeroKey(p.sku))) : list.filter(p => (p.active === false) === (f === 'BAJA'));
    st.catTotal = L.length; st.catN = st.catN || 60;
    return L.slice(0, st.catN);
  };
  /** [1.7.1] SKUs acomodados en algún mueble. */
  function placedKeys() { const k = new Set(); (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => (ly.items || []).forEach(it => k.add(C.zeroKey(it.sku))))); return k; }
  function unplaced() { const k = placedKeys(); return (db.products || []).filter(p => p.active !== false && !k.has(C.zeroKey(p.sku))); }
  function exportUnplaced() {
    const L = unplaced(); if (!L.length) return toast('TODOS LOS ARTÍCULOS ACTIVOS ESTÁN EN UN MUEBLE.');
    const aoa = [['DEPARTAMENTO', 'LOTE', 'SKU', 'DESCRIPCIÓN', 'PISO', 'BODEGA', 'TOTAL']].concat(L.map(p => [p.dept, p.lot, p.sku, p.name, Number(p.floor || 0), Number(p.warehouse || 0), Number(p.floor || 0) + Number(p.warehouse || 0)]));
    xlsx(aoa, 'SIN MUEBLE', `SUC301_ARTICULOS_SIN_MUEBLE_${C.ymd(new Date())}.xlsx`);
  }
  function bajaUnplaced(onlyZero) {
    if (!isAdm()) return;
    const L = unplaced().filter(p => !onlyZero || Number(p.floor || 0) + Number(p.warehouse || 0) === 0);
    if (!L.length) return toast('NO HAY ARTÍCULOS PARA DAR DE BAJA.');
    const pcs = L.reduce((a, p) => a + Number(p.floor || 0) + Number(p.warehouse || 0), 0);
    if (!confirm(`¿DAR DE BAJA ${L.length} ARTÍCULO(S) QUE NO ESTÁN EN NINGÚN MUEBLE?${pcs ? `\n\nOJO: ENTRE TODOS TIENEN ${pcs} PIEZA(S) EN PISO/BODEGA. LA EXISTENCIA NO SE BORRA.` : ''}\n\nSE PUEDEN VOLVER A ACTIVAR DESDE "DADOS DE BAJA".`)) return;
    const at = new Date().toISOString();
    L.forEach((p, i) => { p.active = false; db.moves.push({ id: Date.now() + i, type: 'BAJA SKU', detail: `${p.sku} · ${p.name} (SIN MUEBLE)`, at, user: up(db.user) }); });
    st.catF = 'ACTIVOS'; st.catN = 60; save(); render(); toast(`${L.length} ARTÍCULO(S) DADOS DE BAJA.`);
  }
  function catMore() { st.catN = (st.catN || 60) + 200; render(); }

  /* =========================== [ALPHA 1.7.1] TRAILER EN EL EXPORTE DE INVENTARIO =========================== */
  // Lo que llega en el trailer se SUMA SOLO EN EL EXCEL (columna TRAILER). No toca piso ni bodega de la app.
  const TR_KEY = 'suc301.alpha.trailer';
  // [1.8] El tráiler vive en el servidor (todos lo ven en POR LLEGAR); aquí queda una copia por si no hay internet.
  function trGet() {
    if (st.trailer !== undefined) return st.trailer && st.trailer.items && Object.keys(st.trailer.items).length ? st.trailer : null;
    try { const t = JSON.parse(localStorage.getItem(TR_KEY) || 'null'); return t && t.items ? t : null; } catch (e) { return null; }
  }
  async function trSet(t) {
    if (!t) { await call('trailer', { op: 'clear' }); st.trailer = null; trCache(); return; }
    const r = await call('trailer', { op: 'set', items: t.items, files: t.files || [] });
    st.trailer = r.current; trCache();
  }
  /** [1.7.1] Artículos que se registran por BULTO / CAJA / PAQUETE (instrucciones de registro). Clave = primeros 4 dígitos del SKU. */
  const BULTOS = { '0953': ['BULTO', 5], '2110': ['PAQUETE', 50], '2116': ['PAQUETE', 20], '2401': ['BULTO', 10], '2410': ['BULTO', 2], '2613': ['PAQUETE', 10],
    '2710': ['BULTO', 4], '2711': ['BULTO', 10], '2712': ['BULTO', 3], '3219': ['BULTO', 5], '4413': ['CAJA', 2], '4415': ['CAJA', 2], '4416': ['CAJA', 2],
    '4460': ['PAQUETE', 10], '4461': ['PAQUETE', 10], '4462': ['PAQUETE', 10], '4466': ['CAJA', 2], '4501': ['CAJA', 2], '4504': ['CAJA', 2] };
  function bultoOf(sku) { const m = String(sku || '').trim().match(/^\d+/); if (!m) return null; const k = m[0].padStart(4, '0').slice(0, 4); return BULTOS[k] || null; }
  /** Piezas -> unidad de registro. Decimales SIEMPRE hacia arriba (3.5 -> 4). */
  function toUnit(sku, pz) { const b = bultoOf(sku); return b ? { u: b[0], f: b[1], q: Math.ceil(Number(pz || 0) / b[1]) } : { u: 'PIEZA', f: 1, q: Number(pz || 0) }; }
  // Nombre para empatar: sin acentos, sin espacios ni signos ("MANTA CRUDA 1.20" = "MANTA CRUDA 120"), y sin la palabra COLOR.
  const nName = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\bCOLOR\b/g, ' ').replace(/[^A-Z0-9]+/g, '');
  /** Lee el Excel/CSV del trailer. Sirve con SKU o, si no trae SKU (como el de CEDIS), con el NOMBRE del artículo. */
  function trParse(rows) {
    const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const SKU = ['sku', 'codigo', 'cod', 'articulo', 'clave', 'item', 'codigoarticulo', 'claveart', 'clavedearticulo', 'art'];
    const QTY = ['cantidad', 'cant', 'piezas', 'pzas', 'pzs', 'pz', 'unidades', 'qty', 'surtido', 'embarcado', 'enviado', 'cantidadenviada', 'cantidadsurtida'];
    const DSC = ['nombre', 'descripcion', 'desc', 'nombredelarticulo', 'articulodescripcion', 'producto'];
    const UNI = ['unidad', 'um', 'empaque', 'presentacion'];
    let hr = -1, iS = -1, iQ = -1, iD = -1, iU = -1;
    for (let r = 0; r < Math.min(rows.length, 15) && hr < 0; r++) {
      const h = (rows[r] || []).map(norm);
      const s = h.findIndex(x => SKU.includes(x)), d = h.findIndex(x => DSC.includes(x)), q = h.findIndex(x => QTY.includes(x));
      if ((s >= 0 || d >= 0) && q >= 0) { hr = r; iS = s; iQ = q; iD = d; iU = h.findIndex(x => UNI.includes(x)); }
    }
    if (hr < 0) return null;
    const byKey = new Map(), byName = new Map();
    (db.products || []).forEach(p => { byKey.set(C.zeroKey(p.sku), p); const n = nName(p.name); if (n && !byName.has(n)) byName.set(n, p); });
    const items = {}; let lines = 0, byN = 0;
    rows.slice(hr + 1).forEach(r => {
      const raw = iS >= 0 ? up(String(r[iS] ?? '').trim()) : '', name = iD >= 0 ? String(r[iD] ?? '').trim() : '';
      let q = Number(String(r[iQ] ?? '').replace(/,/g, ''));
      if ((!raw && !name) || !Number.isFinite(q) || q <= 0) return;
      // "PAQ 10" / "CAJA 2" / "BULTO 5": la cantidad viene en paquetes -> piezas. "ROLLO 40" = 1 rollo (40 m) -> 1 pieza.
      const um = iU >= 0 ? up(String(r[iU] || '')) : '', mm = um.match(/^(PAQ|PAQUETE|CAJA|BULTO|CJ|BTO)\S*\s*(\d+)/);
      if (mm) q *= Number(mm[2]);
      let p = raw ? byKey.get(C.zeroKey(raw)) : null;
      if (!p && name) { p = byName.get(nName(name)); if (p) byN++; }
      const k = p ? C.zeroKey(p.sku) : 'N:' + nName(name || raw);
      items[k] = items[k] || { sku: p ? p.sku : (raw && /\d/.test(raw) ? raw : ''), qty: 0, name: up(p ? p.name : name) };
      items[k].qty += Math.round(q); lines++;
    });
    return { items, lines, byN };
  }
  async function trLoad(input) {
    const f = input && input.files && input.files[0]; if (!f) return;
    try {
      const rows = await readTabularFile(f), r = trParse(rows || []);
      input.value = '';
      if (!r) return toast('NO ENCONTRÉ LAS COLUMNAS. EL ARCHIVO DEL TRAILER NECESITA SKU O NOMBRE DEL ARTÍCULO, Y CANTIDAD.');
      if (!Object.keys(r.items).length) return toast('EL ARCHIVO NO TRAE CANTIDADES.');
      if (!online('PARA CARGAR EL TRÁILER SE NECESITA INTERNET (LO VEN TODOS EN POR LLEGAR).')) return;
      const old = trGet();
      let t = { files: [], items: {}, at: new Date().toISOString() };
      if (old && confirm(`YA HAY UN TRAILER CARGADO (${old.files.join(', ')}).\n\nACEPTAR = SUMAR ESTE ARCHIVO AL MISMO TRAILER (VARIAS HOJAS).\nCANCELAR = REEMPLAZARLO POR ESTE.`)) t = old;
      Object.entries(r.items).forEach(([k, x]) => { if (t.items[k]) t.items[k].qty += x.qty; else t.items[k] = x; });
      t = { files: (t.files || []).concat(up(f.name)), items: t.items }; await trSet(t);
      const pcs = Object.values(r.items).reduce((a, x) => a + x.qty, 0), out = Object.keys(r.items).filter(k => k.startsWith('N:')).length;
      db.moves.push({ id: Date.now(), type: 'TRAILER CARGADO (SOLO EXPORTE)', detail: `${up(f.name)} · ${r.lines} RENGLONES · ${pcs} PZAS${out ? ` · ${out} SIN ENCONTRAR` : ''}`, at: new Date().toISOString(), user: up(db.user) });
      save(); render(); toast(`TRAILER LISTO: ${r.lines} RENGLONES${out ? ` · ${out} NO ESTÁN EN EL CATÁLOGO` : ''}.`);
    } catch (e) { toast('NO SE PUDO LEER EL ARCHIVO: ' + up(e.message || '')); }
  }
  async function trClear() { if (!confirm('¿QUITAR EL TRÁILER (SE CARGÓ POR ERROR)? NO SE GUARDA EN LA AUDITORÍA.\n\nSI YA LLEGÓ, MEJOR USA "YA LLEGÓ".')) return; try { await trSet(null); render(); toast('TRÁILER QUITADO.'); } catch (e) { toast(up(e.message || 'NO SE PUDO.')); } }
  function trSummary(t) {
    const v = Object.entries(t.items), out = v.filter(([k]) => k.startsWith('N:'));
    return { skus: v.length, pcs: v.reduce((a, [, x]) => a + x.qty, 0), out };
  }
  function trailerBox() {
    if (page !== 'reports' || !['stock', 'intelisis'].includes(reportTab)) return;
    const acts = [...document.querySelectorAll('#view .actions')].find(a => a.querySelector('button[onclick^="exportReport"]'));
    if (!acts || document.getElementById('alphaTrailer')) return;
    const t = trGet(), S = t && trSummary(t), A = isAdm() ? auditData() : null;
    const outs = t && S.out.length ? ` <b>${S.out.length} ${S.out.length === 1 ? 'ARTÍCULO NO ESTÁ' : 'ARTÍCULOS NO ESTÁN'} EN EL CATÁLOGO</b>: ${S.out.length === 1 ? 'VA' : 'VAN'} EN OTRA HOJA DEL EXCEL.` : '';
    acts.insertAdjacentHTML('afterend', `<div id="alphaTrailer" class="alpha-trailer ${t ? 'on' : ''}">
      <div class="alpha-trailer-h">🚚 <b>TRÁILER · POR LLEGAR</b> ${t ? `<span class="pill">${S.skus} ARTÍCULOS · ${S.pcs.toLocaleString('es-MX')} PZ</span>` : '<span class="muted">¿VIENE UN TRÁILER?</span>'}</div>
      ${t ? `<div class="muted">${esc((t.files || []).join(' + '))} · CARGADO ${esc(fmtDay(t.at))}. TODOS LO VEN EN <b>POR LLEGAR</b> (INICIO). EL EXCEL LO SUMA EN <b>TRÁILER (PZ)</b> Y <b>TOTAL + TRÁILER</b>, Y SUS RENGLONES SALEN EN AZUL.${outs} NO SE TOCA PISO NI BODEGA.</div>${S.out.length ? `<details class="alpha-trailer-out"><summary>VER CUÁLES NO SE ENCONTRARON (${S.out.length})</summary><ol>${S.out.map(([, x]) => `<li>${esc(x.name || x.sku)} <span class="muted">· ${x.qty} PZ</span></li>`).join('')}</ol><div class="muted">SI ALGUNO SÍ ESTÁ EN TU CATÁLOGO CON OTRO NOMBRE, AVÍSAME CUÁL.</div></details>` : ''}`
        : '<div class="muted">CARGA EL EXCEL DEL TRÁILER (EL DE CEDIS TAL CUAL). TODOS LO VEN EN POR LLEGAR Y EL EXCEL DE EXISTENCIAS LO SUMA. CUANDO LLEGUE, TOCA <b>YA LLEGÓ</b>.</div>'}
      ${isAdm() ? `<div class="actions" style="margin-top:8px"><label class="btn small ${t ? 'secondary' : ''}" style="cursor:pointer">${t ? 'AGREGAR OTRO ARCHIVO' : 'CARGAR ARCHIVO DEL TRÁILER'}<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="Alpha.trLoad(this)"></label>${t ? '<button type="button" class="btn small" onclick="Alpha.trArrived()">✔ YA LLEGÓ</button><button type="button" class="btn small secondary" onclick="Alpha.porLlegar()">VER LISTA</button><button type="button" class="btn small danger" onclick="Alpha.trClear()">QUITAR (ERROR)</button>' : ''}<button type="button" class="btn small secondary" onclick="Alpha.auditOpen()">📋 AUDITORÍA DE ENVÍOS${A && A.list.length ? ` (${A.list.length})` : ''}</button></div>` : ''}</div>`);
  }
  // [1.8] cambiar de pantalla empieza arriba (y se recuerda la anterior para el comando de voz "atrás")
  if (typeof go === 'function') {
    const _go = go;
    go = function (p) {
      const prev = page; const r = _go.apply(this, arguments);
      if (page !== prev) { if (st.nextT) { clearInterval(st.nextT); st.nextId = null; if (document.getElementById('alphaNextS')) close(); } st.prevPage = prev; try { window.scrollTo(0, 0); const mn = document.querySelector('.main'); if (mn) mn.scrollTop = 0; } catch (e) { /* */ } }
      return r;
    };
  }
  // [1.8] EXPORTAR de Reportes (EXISTENCIAS / INTELISIS) con formato fijo para la macro.
  //  EXISTENCIAS: A DESCRIPCIÓN (inmovilizada) · B DEPTO · C LOTE · D CÓDIGO · E BODEGA · F PISO · G TOTAL CONTADO · H TRÁILER · I TOTAL + TRÁILER · J UNIDAD · K PZ POR UNIDAD · L CANTIDAD A CAPTURAR (amarillo) · M META
  //  Las columnas del tráiler van SIEMPRE (en 0 si no hay) para que la cantidad caiga siempre en la misma columna. Renglones del tráiler en azul.
  //  Lo del tráiler que no está en el catálogo va en OTRA HOJA.
  if (typeof exportReport === 'function') {
    const _exp = exportReport;
    exportReport = function (fmt) {
      if (!['stock', 'intelisis'].includes(reportTab)) return _exp(fmt);
      const t = trGet(), S = t && trSummary(t), stamp = new Date().toISOString().slice(0, 10), prods = getFilteredReportProducts();
      const tq = p => t ? ((t.items[C.zeroKey(p.sku)] || {}).qty || 0) : 0;
      const ISQ = sku => Object.prototype.hasOwnProperty.call(db.intelisisStock || {}, sku);
      let rows, widths, qc, inTr;
      if (reportTab === 'stock') {
        rows = [['DESCRIPCIÓN', 'DEPARTAMENTO', 'LOTE', 'CÓDIGO', 'BODEGA (PZ)', 'PISO (PZ)', 'TOTAL CONTADO (PZ)', 'TRÁILER (PZ)', 'TOTAL + TRÁILER (PZ)', 'UNIDAD', 'PZ POR UNIDAD', 'CANTIDAD A CAPTURAR', 'META']]
          .concat(prods.map(p => { const c = p.warehouse + p.floor, tr = tq(p), u = toUnit(p.sku, c + tr); return [p.name, p.dept, p.lot, p.sku, p.warehouse, p.floor, c, tr, c + tr, u.u, u.f, u.q, p.goal]; }));
        widths = [60, 16, 30, 16, 12, 12, 18, 12, 20, 11, 14, 20, 10]; qc = 11; inTr = r => r[7] > 0;
      } else {
        rows = [['DESCRIPCIÓN', 'DEPARTAMENTO', 'LOTE', 'SKU', 'FÍSICO CONTADO (PZ)', 'TRÁILER (PZ)', 'FÍSICO + TRÁILER (PZ)', 'UNIDAD', 'PZ POR UNIDAD', 'FÍSICO EN UNIDAD', 'TEÓRICO INTELISIS', 'DIFERENCIA']]
          .concat(prods.map(p => { const c = p.floor + p.warehouse, tr = tq(p), u = toUnit(p.sku, c + tr), iq = ISQ(p.sku) ? Number(db.intelisisStock[p.sku] || 0) : u.q; return [p.name, p.dept, p.lot, p.sku, c, tr, c + tr, u.u, u.f, u.q, iq, u.q - iq]; }));
        widths = [60, 16, 30, 16, 18, 12, 20, 11, 14, 17, 17, 12]; qc = 9; inTr = r => r[5] > 0;
      }
      const name = `suc301_${reportTab}${t ? '_con_trailer' : ''}_${stamp}`;
      if (fmt !== 'xlsx') return download(`${name}.csv`, csv(rows));
      const sheets = [{ name: reportTab === 'stock' ? 'EXISTENCIAS' : 'INTELISIS', rows, widths, freezeCols: 1,
        style: (r, c, row) => r === 0 ? (c === qc ? 4 : 1) : (c === qc ? 2 : (inTr(row) ? 3 : 0)) }];
      if (t && S.out.length) sheets.push({ name: 'TRAILER NO EN CATALOGO', freezeCols: 1, widths: [52, 16, 12],
        rows: [['DESCRIPCIÓN (COMO VIENE EN EL TRÁILER)', 'CLAVE', 'PIEZAS']].concat(S.out.map(([, x]) => [x.name, x.sku || '', x.qty])) });
      try { XL.save(name, sheets); } catch (e) { console.warn(e); exportSheetOrCSV(name, sheets[0].name, rows); }
    };
  }

  /* =========================== [ALPHA 1.8] EXCEL CON FORMATO (sin librería): columna inmovilizada, medidas fijas, colores =========================== */
  const XL = (() => {
    const T = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
    const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const enc = s => new TextEncoder().encode(s);
    const XH = '<' + '?xml version="1.0" encoding="UTF-8" standalone="yes"?' + '>';   // partido: Apps Script no debe verlo como scriptlet
    /** ZIP sin compresión (lo que necesita un .xlsx). */
    function zip(files) {
      const parts = [], cen = []; let off = 0;
      const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
      files.forEach(f => {
        const name = enc(f.name), data = enc(f.text), c = crc(data);
        const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
        parts.push(new Uint8Array(head), name, data);
        cen.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
        off += head.length + name.length + data.length;
      });
      const cl = cen.reduce((a, x) => a + x.length, 0);
      const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cl), ...u32(off), ...u16(0)]);
      const all = parts.concat(cen, [end]), out = new Uint8Array(all.reduce((a, x) => a + x.length, 0)); let p = 0;
      all.forEach(x => { out.set(x, p); p += x.length; });
      return out;
    }
    const x = v => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    // estilos: 0 normal · 1 encabezado · 2 cantidad (amarillo pastel) · 3 renglón del tráiler (azul pastel) · 4 encabezado cantidad
    const STYLES = `${XH}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf><xf numFmtId="0" fontId="1" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    function sheetXml(sh) {
      const W = sh.widths || [], rows = sh.rows || [], H = 15;
      const pane = sh.freezeCols ? `<sheetViews><sheetView workbookViewId="0"><pane xSplit="${sh.freezeCols}" topLeftCell="${col(sh.freezeCols)}1" activePane="topRight" state="frozen"/><selection pane="topRight"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
      const cols = rows[0] ? `<cols>${rows[0].map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${W[i] || 14}" customWidth="1"/>`).join('')}</cols>` : '';
      const body = rows.map((r, ri) => `<row r="${ri + 1}" ht="${H}" customHeight="1">${r.map((v, ci) => {
        const ref = col(ci) + (ri + 1), s = sh.style ? sh.style(ri, ci, r) : (ri === 0 ? 1 : 0), sa = s ? ` s="${s}"` : '';
        if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${sa}><v>${v}</v></c>`;
        if (v === '' || v == null) return s ? `<c r="${ref}"${sa}/>` : '';
        return `<c r="${ref}"${sa} t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
      }).join('')}</row>`).join('');
      return `${XH}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}<sheetFormatPr defaultRowHeight="${H}" customHeight="1"/>${cols}<sheetData>${body}</sheetData></worksheet>`;
    }
    function build(sheets) {
      const S = sheets.filter(s => s && s.rows && s.rows.length);
      const nm = s => x(String(s.name || 'HOJA').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
      const files = [
        { name: '[Content_Types].xml', text: `${XH}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${S.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
        { name: '_rels/.rels', text: `${XH}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
        { name: 'xl/workbook.xml', text: `${XH}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${S.map((s, i) => `<sheet name="${nm(s)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
        { name: 'xl/_rels/workbook.xml.rels', text: `${XH}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${S.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${S.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: 'xl/styles.xml', text: STYLES }
      ].concat(S.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s) })));
      return zip(files);
    }
    function save(filename, sheets) {
      window.__lastSheets = sheets;
      const bytes = build(sheets); window.__lastXlsx = bytes;
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename.endsWith('.xlsx') ? filename : filename + '.xlsx';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast('ARCHIVO EXCEL (.XLSX) DESCARGADO.');
    }
    return { save, build };
  })();

  /* =========================== [ALPHA 1.8] TRÁILER COMPARTIDO (POR LLEGAR) + HISTORIAL =========================== */
  async function trailerSync(force) {
    if (!navigator.onLine || !gUser() || document.getElementById('pwActual')) return;
    if (!force && st.trAt && Date.now() - st.trAt < 120000) return;
    st.trAt = Date.now();
    try {
      const r = await call('trailer', { op: 'get' });
      const local = (() => { try { return JSON.parse(localStorage.getItem(TR_KEY) || 'null'); } catch (e) { return null; } })();
      st.trHist = r.history || [];
      if (!r.current && local && local.items && Object.keys(local.items).length && isAdm() && !local.synced) {
        // tráiler cargado con la 1.7.1 (solo en este celular): se sube para que todos lo vean
        const up2 = await call('trailer', { op: 'set', items: local.items, files: local.files || [] });
        st.trailer = up2.current;
      } else st.trailer = r.current;
      const sig = JSON.stringify([st.trailer && st.trailer.id, st.trailer && Object.keys(st.trailer.items || {}).length, (st.trHist || []).length]);
      trCache();
      if (sig !== st.trSig) { const first = st.trSig === undefined; st.trSig = sig; if (!(first && !st.trailer && !(st.trHist || []).length) && ['dashboard', 'reports'].includes(page)) render(); }
    } catch (e) { st.trAt = Date.now() - 60000; }
  }
  function trCache() { try { if (st.trailer) localStorage.setItem(TR_KEY, JSON.stringify(Object.assign({}, st.trailer, { synced: true }))); else localStorage.removeItem(TR_KEY); } catch (e) { /* */ } }
  function trailerLeft() { const t = trGet(); return t ? Object.keys(t.items).length : 0; }
  function porLlegarCard() {
    const t = trGet(); if (!t) return '';
    const S = trSummary(t);
    return `<button type="button" class="alpha-pll" data-ro="ok" onclick="Alpha.porLlegar()"><span class="ic">🚚</span><span class="tx"><b>POR LLEGAR</b><small>${S.skus} ARTÍCULOS · ${S.pcs.toLocaleString('es-MX')} PZ · CARGADO ${esc(fmtDay(t.at))}</small></span><span class="go">VER ›</span></button>`;
  }
  function porLlegar(q) {
    const t = trGet(); if (!t) return toast('NO HAY TRÁILER POR LLEGAR.');
    const P = new Map((db.products || []).map(p => [C.zeroKey(p.sku), p]));
    const qn = nName(q || '');
    const L = Object.entries(t.items).map(([k, x]) => { const p = P.get(k); return { k, x, p, dept: p ? up(p.dept) : 'NO EN CATÁLOGO', name: up(p ? p.name : x.name) }; })
      .filter(r => !qn || nName(r.name).includes(qn) || nName(r.x.sku).includes(qn))
      .sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.name, b.name));
    const S = trSummary(t);
    let dep = '';
    const rows = L.map(r => { const u = r.p ? toUnit(r.p.sku, r.x.qty) : { u: 'PIEZA', q: r.x.qty }; const h = r.dept !== dep ? `<div class="alpha-pll-d">${esc(dep = r.dept)}</div>` : '';
      return h + `<div class="alpha-pll-r ${r.p ? '' : 'out'}"><span>${esc(r.name)}<small>${esc(r.x.sku || '')}</small></span><b>${r.x.qty} PZ${u.u !== 'PIEZA' ? `<small>${u.q} ${u.u}${u.q === 1 ? '' : 'S'}</small>` : ''}</b></div>`; }).join('');
    modal(`<div id="alphaPll"><h2>🚚 POR LLEGAR</h2><div class="muted">${S.skus} ARTÍCULOS · ${S.pcs.toLocaleString('es-MX')} PZ · ${esc((t.files || []).join(' + '))} · CARGADO ${esc(fmtDay(t.at))}</div>
      <input class="alpha-pll-q" data-ro="ok" placeholder="BUSCAR EN EL TRÁILER..." value="${esc(q || '')}" oninput="clearTimeout(window.__pllT);window.__pllT=setTimeout(()=>Alpha.porLlegar(this.value),300)">
      <div class="alpha-pll-list">${rows || '<div class="muted">NADA CON ESE NOMBRE.</div>'}</div>
      <div class="footnote">CUANDO LLEGUE, USTEDES DECIDEN QUÉ HACER CON CADA COSA (BODEGA, EMPATAR EN OTRO ROLLO O A PISO). LA APP NO SUMA NADA SOLA.</div>
      <div class="actions">${isAdm() ? '<button type="button" class="btn" onclick="Alpha.trArrived()">✔ YA LLEGÓ</button>' : ''}<button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div></div>`);
    if (q) { const i = document.querySelector('.alpha-pll-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  async function trArrived() {
    if (!isAdm()) return;
    const t = trGet(); if (!t) return toast('NO HAY TRÁILER POR LLEGAR.');
    if (!confirm('¿YA LLEGÓ EL TRÁILER?\n\nSE QUITA DE "POR LLEGAR" Y SE GUARDA PARA LA AUDITORÍA DE ENVÍOS.\nLA APP NO SUMA NADA A PISO NI BODEGA: USTEDES LO ACOMODAN.\n\nSI TODAVÍA VAS A EXPORTAR EL INVENTARIO CON EL TRÁILER, HAZLO ANTES.')) return;
    if (!online('PARA MARCAR QUE LLEGÓ SE NECESITA INTERNET.')) return;
    const P = new Map((db.products || []).map(p => [C.zeroKey(p.sku), p])), snap = {}, goal = {};
    Object.keys(t.items).forEach(k => { const p = P.get(k); if (p) { snap[k] = Number(p.floor || 0) + Number(p.warehouse || 0); goal[k] = Number(p.goal || 0); } });
    try {
      const r = await call('trailer', { op: 'arrived', snap, goal });
      st.trailer = null; trCache(); if (r.arrived) st.trHist = (st.trHist || []).concat(r.arrived);
      db.moves.push({ id: Date.now(), type: 'TRÁILER LLEGÓ', detail: `${(t.files || []).join(' + ')} · ${Object.keys(t.items).length} ARTÍCULOS`, at: new Date().toISOString(), user: up(db.user) });
      save(); close(); render(); toast('TRÁILER MARCADO COMO LLEGADO. QUEDA GUARDADO PARA LA AUDITORÍA.');
    } catch (e) { toast(up(e.message || 'NO SE PUDO.')); }
  }

  /* =========================== [ALPHA 1.8] AUDITORÍA: LO QUE MANDAN DE MÁS (CONTRA EL SEMBRADO) =========================== */
  function auditData() {
    const P = new Map((db.products || []).map(p => [C.zeroKey(p.sku), p])), A = {}, det = [];
    (st.trHist || []).slice().sort((a, b) => String(a.llego).localeCompare(String(b.llego))).forEach(h => {
      Object.entries(h.items || {}).forEach(([k, x]) => {
        if (k.startsWith('N:')) return;
        const before = Number((h.snap || {})[k] || 0), g = Number((h.goal || {})[k] || 0), q = Number(x.qty || 0);
        const extra = Math.max(0, Math.min(q, before + q - g));
        const p = P.get(k), a = A[k] = A[k] || { k, sku: p ? p.sku : x.sku, name: up(p ? p.name : x.name), dept: p ? up(p.dept) : '', lot: p ? up(p.lot) : '', n: 0, recv: 0, extra: 0, last: null };
        a.n++; a.recv += q; a.extra += extra; a.last = { at: h.llego, before, q };
        det.push({ at: h.llego, files: (h.files || []).join(' + '), sku: a.sku, name: a.name, dept: a.dept, before, goal: g, q, extra });
      });
    });
    const list = Object.values(A).map(a => {
      const p = P.get(a.k), stock = p ? Number(p.floor || 0) + Number(p.warehouse || 0) : 0, goal = p ? Number(p.goal || 0) : 0;
      const out = a.last ? Math.max(0, a.last.before + a.last.q - stock) : 0;
      return Object.assign(a, { stock, goal, over: Math.max(0, stock - goal), out });
    }).filter(a => a.extra > 0).sort((a, b) => b.extra - a.extra || cmpAlpha(a.name, b.name));
    return { list, det: det.filter(d => d.extra > 0), trailers: (st.trHist || []).length };
  }
  function auditOpen() {
    const D = auditData();
    modal(`<h2>📋 AUDITORÍA · ENVÍOS DE MÁS</h2>
      <div class="muted">${D.trailers} TRÁILER(ES) MARCADOS COMO "YA LLEGÓ". "DE MÁS" = LO QUE LLEGÓ CUANDO EL ARTÍCULO YA ESTABA EN SU SEMBRADO O ARRIBA (EXISTENCIA AL LLEGAR + LO QUE LLEGÓ − SEMBRADO).</div>
      ${D.list.length ? `<div class="alpha-pll-list">${D.list.slice(0, 300).map(a => `<div class="alpha-pll-r"><span>${esc(a.name)}<small>${esc(a.sku)} · SEMBRADO ${a.goal} · HOY ${a.stock} · LLEGÓ ${a.recv} (${a.n} TRÁILER${a.n === 1 ? '' : 'ES'})</small></span><b class="alpha-aud-x">+${a.extra}<small>DE MÁS</small></b></div>`).join('')}</div>
        <div class="footnote">HOY = EXISTENCIA ACTUAL EN LA APP (PISO + BODEGA).</div>`
        : '<div class="notice">TODAVÍA NO HAY ENVÍOS DE MÁS. SE LLENA SOLO CADA QUE MARCAS "YA LLEGÓ" EN UN TRÁILER.</div>'}
      <div class="actions">${D.list.length ? '<button type="button" class="btn" onclick="Alpha.auditExport()">EXPORTAR EXCEL</button>' : ''}<button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>`);
  }
  function auditExport() {
    const D = auditData(), stamp = new Date().toISOString().slice(0, 10);
    XL.save(`suc301_auditoria_envios_de_mas_${stamp}`, [
      { name: 'ENVIOS DE MAS', freezeCols: 1, widths: [46, 16, 14, 14, 12, 12, 12, 14, 12, 12],
        rows: [['DESCRIPCIÓN', 'SKU', 'DEPARTAMENTO', 'LOTE', 'SEMBRADO', 'EXISTENCIA HOY', 'ARRIBA DEL SEMBRADO', 'TRÁILERES', 'LLEGÓ (PZ)', 'DE MÁS (PZ)']]
          .concat(D.list.map(a => [a.name, a.sku, a.dept, a.lot, a.goal, a.stock, a.over, a.n, a.recv, a.extra])),
        style: (r, c) => r === 0 ? (c === 9 ? 4 : 1) : (c === 9 ? 2 : 0) },
      { name: 'DETALLE POR TRAILER', freezeCols: 1, widths: [46, 16, 14, 12, 24, 14, 12, 12, 12],
        rows: [['DESCRIPCIÓN', 'SKU', 'DEPARTAMENTO', 'FECHA LLEGADA', 'ARCHIVO', 'EXISTENCIA AL LLEGAR', 'SEMBRADO', 'LLEGÓ (PZ)', 'DE MÁS (PZ)']]
          .concat(D.det.map(d => [d.name, d.sku, d.dept, fmtDay(d.at), d.files, d.before, d.goal, d.q, d.extra])),
        style: (r, c) => r === 0 ? (c === 8 ? 4 : 1) : (c === 8 ? 2 : 0) }
    ]);
  }

  /* =========================== [ALPHA 1.8] MODO FALLAS: seleccionar círculos y marcar la falla a todos =========================== */
  function fModeOn(id) { if (!isEval()) return toast('SOLO EL ADMINISTRADOR O EL SUPERVISOR MARCAN FALLAS.'); st.fmode = id; st.fsel = []; drawCount(id); fBar(); toast('MODO FALLAS: TOCA LOS CÍRCULOS CON FALLA.'); }
  function fModeOff() { const id = st.fmode; st.fmode = null; st.fsel = []; const b = document.getElementById('alphaFBar'); if (b) b.remove(); if (id) drawCount(id); }
  function fBar() {
    let b = document.getElementById('alphaFBar');
    if (!st.fmode) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'alphaFBar'; b.className = 'alpha-fbar'; document.body.appendChild(b); }
    const n = (st.fsel || []).length;
    b.innerHTML = `<b>⚠ MODO FALLAS · ${n} SELECCIONADO${n === 1 ? '' : 'S'}</b><span><button type="button" class="btn small" data-ro="ok" ${n ? '' : 'disabled'} onclick="Alpha.fPick()">ESCOGER FALLA</button><button type="button" class="btn small secondary" data-ro="ok" onclick="Alpha.fModeOff()">LISTO</button></span>`;
    const q = document.getElementById('alphaQuick'); if (q) q.style.display = 'none';
  }
  function fToggle(pos) {
    const i = (st.fsel || []).indexOf(pos);
    if (i >= 0) st.fsel.splice(i, 1); else st.fsel.push(pos);
    document.querySelectorAll('.layout-auto-pin').forEach(b => { const pp = pinPos(b); if (pp && pp[0] === st.fmode) b.classList.toggle('fsel', st.fsel.includes(pp[1])); });
    try { navigator.vibrate && navigator.vibrate(15); } catch (e) { /* */ }
    fBar();
  }
  function fPick(pre) {
    const c = db.counts.find(x => x.id === st.fmode); if (!c || !(st.fsel || []).length) return;
    modal(`<h2>⚠ FALLA PARA ${st.fsel.length} CÍRCULO${st.fsel.length === 1 ? '' : 'S'}</h2><div class="muted">${esc(up(c.layoutName || ''))} · POSICIONES ${st.fsel.slice().sort((a, b) => a - b).join(', ')}</div>
      <div class="alpha-fault-list">${cfg().faults.map(x => `<label class="alpha-fault-opt"><input type="checkbox" data-ro="ok" value="${esc(x)}" ${pre === x ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div>
      <div class="field"><label>NOTA (OPCIONAL, PARA TODOS)</label><input id="faultNote" data-ro="ok"></div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.fApply()">GUARDAR EN LOS ${st.fsel.length}</button><button type="button" class="btn secondary" onclick="Alpha.close()">CANCELAR</button></div>`);
  }
  function fApply(list, note) {
    const c = db.counts.find(x => x.id === st.fmode); if (!c) return;
    list = list || [...document.querySelectorAll('#alphaModal .alpha-fault-opt input:checked')].map(x => x.value);
    note = note != null ? note : up((document.getElementById('faultNote') || {}).value || '');
    if (!list.length) return toast('MARCA AL MENOS UNA FALLA.');
    const f = findLayout(c.layoutId); if (!f) return;
    const cycle = cyc().current; let rep = 0;
    st.fsel.forEach(pos => {
      const it = (f.layout.items || []).find(x => Number(x.pos) === Number(pos)) || {}, prod = db.products.find(x => up(x.sku) === up(it.sku));
      const prev = evs()[fKey(cycle, f.layout.id, pos)] || {}, merged = Array.from(new Set((prev.faults || []).concat(list)));
      const r = repeatedOf(f.layout.id, pos, cycle, merged); if (r.length) rep++;
      evs()[fKey(cycle, f.layout.id, pos)] = { photo: prev.photo || '', repeated: r, kind: 'falla', cycle, layoutId: String(f.layout.id), mueble: up(f.layout.name), dept: f.lot.dept, lot: f.lot.name, pos: Number(pos),
        sku: up(it.sku || ''), name: up((prod && prod.name) || it.name || ''), faults: merged, note: note || prev.note || '', owner: f.layout.owner || '', ownerName: up(f.layout.ownerName || ''), by: up(db.user), at: new Date().toISOString() };
    });
    saveEv(); const n = st.fsel.length; st.fsel = []; close(); drawCount(c.id); fBar();
    toast(`FALLA GUARDADA EN ${n} CÍRCULO${n === 1 ? '' : 'S'}${rep ? ` · ⟳ ${rep} REPETIDA(S)` : ''}.`);
  }

  /* =========================== [ALPHA 1.8] COMANDOS DE VOZ 🎤 =========================== */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const VOICE_HELP = [['NAVEGAR', ['"INICIO"', '"IR A CHECKLIST"', '"IR A BODEGA"', '"IR A INVENTARIO"', '"IR A REPORTES"', '"IR A AJUSTES"', '"ATRÁS"']],
    ['CHECKLIST', ['"CONTAR BLANCOS" (UN DEPARTAMENTO)', '"CONTAR ULTRAMESA" (UN MUEBLE)', '"MIS MUEBLES"', '"SIGUIENTE MUEBLE"', '"PIÑA COMPLETA"', '"TERMINAR MUEBLE"', '"¿CUÁNTOS FALTAN?"']],
    ['FALLAS', ['"MODO FALLAS"', '"FALLA PIEZAS POR EMPATAR" (A LOS CÍRCULOS SELECCIONADOS)', '"LISTO"']],
    ['INVENTARIO', ['"INICIAR INVENTARIO"', '"AVANCE DEL INVENTARIO"']],
    ['BUSCAR', ['"BUSCAR POLISEDA BLANCO"', '"BUSCAR 5617 L 19" (POR SKU)', '"¿DÓNDE ESTÁ POLISEDA BLANCO?"']],
    ['TRÁILER', ['"¿QUÉ VIENE EN EL TRÁILER?"', '"YA LLEGÓ EL TRÁILER"']],
    ['REPORTES', ['"EXPORTAR EXISTENCIAS"', '"AUDITORÍA" / "ENVÍOS DE MÁS"']],
    ['AYUDA', ['"AYUDA" / "¿QUÉ PUEDO DECIR?"']]];
  function voiceHelp(heard) {
    modal(`<h2>🎤 ¿QUÉ PUEDO DECIR?</h2>${heard ? `<div class="notice alpha-warn">ESCUCHÉ: <b>"${esc(up(heard))}"</b> · NO LO ENTENDÍ. PRUEBA CON ALGUNO DE ESTOS:</div>` : '<div class="muted">TOCA 🎤 Y DI UNO DE ESTOS COMANDOS. (DEJA PRESIONADO 🎤 PARA VER ESTA LISTA.)</div>'}
      <div class="alpha-vh">${VOICE_HELP.map(g => `<div><b>${g[0]}</b>${g[1].map(x => `<span>${esc(x)}</span>`).join('')}</div>`).join('')}</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.close();Alpha.voice()">🎤 HABLAR</button><button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>`);
  }
  function voiceBtn() {
    if (!SR || db.loggedOut || !gUser() || document.getElementById('pwActual')) { const b0 = document.getElementById('alphaMic'); if (b0) b0.remove(); return; }
    if (document.getElementById('alphaMic')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'alphaMic'; b.className = 'alpha-mic'; b.dataset.ro = 'ok'; b.title = 'COMANDOS DE VOZ'; b.textContent = '🎤';
    let lp = null, long = false;
    b.addEventListener('pointerdown', () => { long = false; clearTimeout(lp); lp = setTimeout(() => { long = true; try { navigator.vibrate && navigator.vibrate(30); } catch (e) { /* */ } voiceHelp(); }, 600); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(e => b.addEventListener(e, () => clearTimeout(lp)));
    b.addEventListener('contextmenu', e => e.preventDefault());
    b.onclick = () => { if (long) { long = false; return; } voice(); }; document.body.appendChild(b);
  }
  function voice() {
    if (!SR) return toast('ESTE CELULAR O NAVEGADOR NO TIENE RECONOCIMIENTO DE VOZ.');
    if (st.rec) { try { st.rec.stop(); } catch (e) { /* */ } return; }
    const r = new SR(); st.rec = r; r.lang = 'es-MX'; r.interimResults = true; r.maxAlternatives = 3; r.continuous = false;
    const b = document.getElementById('alphaMic'); if (b) b.classList.add('on');
    let ov = document.getElementById('alphaVoice'); if (!ov) { ov = document.createElement('div'); ov.id = 'alphaVoice'; ov.className = 'alpha-voice'; document.body.appendChild(ov); }
    ov.innerHTML = '<b>🎤 ESCUCHANDO…</b><span>DI UN COMANDO, EJ. "CONTAR BLANCOS"</span>';
    let done = false;
    r.onresult = ev => {
      const res = ev.results[ev.results.length - 1], txt = res[0].transcript;
      ov.innerHTML = `<b>🎤 ${esc(up(txt))}</b>`;
      if (res.isFinal && !done) { done = true; const alts = [...res].map(a => a.transcript); setTimeout(() => voiceDo(alts), 250); }
    };
    const end = () => { st.rec = null; if (b) b.classList.remove('on'); setTimeout(() => { const o = document.getElementById('alphaVoice'); if (o) o.remove(); }, done ? 900 : 200); };
    r.onerror = ev => { end(); if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('DA PERMISO DE MICRÓFONO A LA APP PARA USAR LA VOZ.'); else if (ev.error !== 'no-speech' && ev.error !== 'aborted') toast('NO SE PUDO ESCUCHAR (' + up(ev.error) + ').'); };
    r.onend = end;
    try { r.start(); } catch (e) { end(); }
  }
  const vN = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  // [1.8.1] Palabras que el dictado del celular confunde -> palabra del catálogo.
  const VSYN = { poliza: 'poliseda', polizas: 'poliseda', policia: 'poliseda', raza: 'razo', razon: 'razo', raso: 'razo', terral: 'tergal', tergas: 'tergal', tergar: 'tergal',
    popeline: 'popelina', filtro: 'fieltro', filtros: 'fieltro', fucsia: 'fiusha', fiusa: 'fiusha', fusia: 'fiusha', silki: 'silky', flanel: 'flannel',
    organsa: 'organza', orgasmo: 'organza', saten: 'satin', satin: 'satin', gramante: 'bramante', bramantes: 'bramante', estrech: 'stretch', estres: 'stretch', estrés: 'stretch',
    zarga: 'sarga', carga: 'sarga', pelpa: 'felpa', peyon: 'pellon', payon: 'pellon', gambaya: 'cambaya', chales: 'chalis', jacquard: 'jackard', yacar: 'jackard', jacar: 'jackard',
    aullado: 'ahulado', ulado: 'ahulado', chifon: 'shiffon', chiffon: 'shiffon', glitter: 'gliter', cherpa: 'sherpa', flis: 'fleece', chedron: 'shedron', trico: 'tricot',
    gerga: 'jerga', lute: 'yute', capitoneado: 'capitonado', turquesa: 'turqueza', caqui: 'kaki', buganvilia: 'bugambilia', magali: 'magaly' };
  const VJOIN = [['poli seda', 'poliseda'], ['ultra mesa', 'ultramesa'], ['charo mesa', 'charomesa'], ['charola mesa', 'charomesa'], ['cristal mesa', 'cristamesa'], ['fiesta mesa', 'fiestamesa'],
    ['lo neta', 'loneta'], ['pop elina', 'popelina'], ['fiel tro', 'fieltro'], ['sil qui', 'silky'], ['ale manisco', 'alemanisco'], ['palia cate', 'paliacate'], ['charo lona', 'charolona'], ['tercio pelo', 'terciopelo']];
  /** Cómo suena: z=s=c(e,i), v=b, ll=y, qu=k, sin h, sin n final. Se aplica igual a lo dicho y al catálogo. */
  const vPh = w => w.replace(/ch/g, '#').replace(/sh/g, '#').replace(/ll/g, 'y').replace(/qu/g, 'k').replace(/c(?=[ei])/g, 's').replace(/c/g, 'k').replace(/h/g, '').replace(/#/g, 'ch')
    .replace(/z/g, 's').replace(/v/g, 'b').replace(/w/g, 'u').replace(/ck/g, 'k').replace(/(.)\1/g, '$1').replace(/(?<=..)n$/, '');
  function vFix(q) { let t = ' ' + vN(q) + ' '; VJOIN.forEach(([a, b]) => { t = t.split(' ' + a + ' ').join(' ' + b + ' '); }); return t.trim().split(' ').map(w => VSYN[w] || w).join(' '); }
  const vKey = s => vFix(s).split(' ').map(vPh).join(' ');
  // SKU dictado: "5617 ele 19", "5617 L 19", "cinco seis uno siete ele uno nueve" -> 5617L19
  const VLET = { a: 'a', be: 'b', ce: 'c', de: 'd', e: 'e', efe: 'f', ge: 'g', hache: 'h', i: 'i', jota: 'j', ka: 'k', ele: 'l', eme: 'm', ene: 'n', o: 'o', pe: 'p', cu: 'q', erre: 'r', ere: 'r', ese: 's', te: 't', u: 'u', uve: 'v', equis: 'x', ye: 'y', zeta: 'z', l: 'l' };
  const VNUM = { cero: '0', uno: '1', una: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9', diez: '10', once: '11', doce: '12', trece: '13', catorce: '14', quince: '15', dieciseis: '16', diecisiete: '17', dieciocho: '18', diecinueve: '19', veinte: '20' };
  function vSku(q) {
    const t = vN(q).replace(/[-_/]/g, ' ').split(' ').filter(Boolean);
    if (!t.some(w => /\d/.test(w) || VNUM[w])) return '';
    // cualquier pedazo con números y letras ("4917", "l19", "4917l19") se queda tal cual; palabras = número o letra deletreada
    const out = t.map(w => /^[a-z0-9]*\d[a-z0-9]*$/i.test(w) ? w : VNUM[w] || VLET[w] || (w.length === 1 ? w : null));
    if (out.some(x => x === null)) return '';
    return out.join('').toUpperCase();
  }
  /** El mejor parecido entre lo que se dijo y una lista de nombres (palabras en común). */
  function vBest(said, list, key) {
    const w = vKey(said).split(' ').filter(x => x.length > 1 && !['el', 'la', 'los', 'las', 'de', 'del', 'mueble', 'departamento', 'kolor'].includes(x));
    if (!w.length) return null;
    let best = null, bs = 0;
    list.forEach(o => {
      const n = vKey(key(o)), nw = n.split(' ');
      let s = 0; w.forEach(x => { if (nw.includes(x)) s += 2; else if (nw.some(y => y.startsWith(x) || x.startsWith(y))) s += 1; });
      if (n === w.join(' ')) s += 5;
      const sc = s / (w.length * 2) - nw.length * 0.01;
      if (sc > bs) { bs = sc; best = o; }
    });
    return bs >= 0.5 ? best : null;
  }
  function curCount() { return db.counts.find(x => x.layoutId === selectedLayoutId && up(x.status) !== 'COMPLETADO'); }
  function vSearch(q) {
    const qn = nName(q); if (!qn) return voiceHelp(q);
    const sku = vSku(q), sk = sku ? C.zeroKey(sku) : '';
    const words = vKey(q).split(' ').filter(x => x.length > 1);
    const placed = {}; (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => (ly.items || []).forEach(it => { (placed[C.zeroKey(it.sku)] = placed[C.zeroKey(it.sku)] || new Set()).add(up(ly.name)); })));
    const act = (db.products || []).filter(p => p.active !== false);
    let L = sk ? act.filter(p => C.zeroKey(p.sku) === sk).map(p => ({ p })) : [];
    if (sk && !L.length) L = act.filter(p => C.zeroKey(p.sku).includes(sk) || up(p.sku).includes(sku)).slice(0, 30).map(p => ({ p }));
    if (!L.length) L = act.map(p => { const n = vKey(p.name); return { p, s: words.filter(w => n.includes(w)).length }; }).filter(x => x.s === words.length).slice(0, 30);
    if (sku) q = sku + (L.length ? '' : ' (NO ENCONTRADO)');
    modal(`<h2>🔎 ${esc(up(q))}</h2>${L.length ? `<div class="alpha-pll-list">${L.map(({ p }) => `<div class="alpha-pll-r"><span>${esc(up(p.name))}<small>${esc(p.sku)} · ${esc([...(placed[C.zeroKey(p.sku)] || [])].join(', ') || 'SIN MUEBLE')}</small></span><b>${Number(p.floor || 0) + Number(p.warehouse || 0)} PZ<small>PISO ${Number(p.floor || 0)} · BODEGA ${Number(p.warehouse || 0)}</small></b></div>`).join('')}</div>` : '<div class="notice">NO ENCONTRÉ ARTÍCULOS CON ESAS PALABRAS.</div>'}
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>`);
  }
  function voiceDo(alts) {
    const said = alts[0] || '', t = vN(said);
    const has = re => alts.some(a => re.test(vN(a)));
    const goP = p => { close(); go(p); };
    try {
      if (has(/^(ayuda|que puedo decir|comandos)/)) return voiceHelp();
      if (has(/(que viene|que trae).*(trailer|trailer|trailers|trayler|treiler)|^por llegar/)) return porLlegar();
      if (has(/(ya )?llego el (trailer|trayler|treiler)/)) return trArrived();
      if (has(/^(auditoria|envios de mas|envio de mas)/)) { if (page !== 'reports') go('reports'); return auditOpen(); }
      if (has(/^exportar (las )?existencias/)) { close(); go('reports'); setReportTab('stock'); return setTimeout(() => exportReport('xlsx'), 200); }
      if (has(/^(iniciar|abrir|empezar) (el )?inventario/)) return goP('inventory');
      if (has(/^avance del inventario/)) { goP('inventory'); return; }
      if (has(/^siguiente mueble/)) { close(); return nextMueble(); }
      if (has(/^pina completa|^piña completa/)) { const c = curCount(); return c ? fillAll(c.id) : toast('PRIMERO ABRE UN MUEBLE EN EL CHECKLIST.'); }
      if (has(/^(terminar|finalizar|cerrar) (el )?mueble|^finalizar$|^terminar$/)) { const c = curCount(); if (!c) return toast('NO HAY UN MUEBLE ABIERTO.'); if (confirm(`¿TERMINAR EL CONTEO DE ${up(c.layoutName || 'ESTE MUEBLE')}?`)) return finishCount(c.id); return; }
      if (has(/^cuantos (muebles )?faltan/)) { const pr = progress(); return toast(`FALTAN ${pr.total - pr.n} DE ${pr.total} MUEBLES.${pr.next ? ' SIGUE: ' + pr.next.name : ''}`); }
      if (has(/^modo (de )?fallas?/)) { const c = curCount(); return c ? fModeOn(c.id) : toast('PRIMERO ABRE UN MUEBLE EN EL CHECKLIST.'); }
      if (has(/^listo$/)) { if (st.fmode) return fModeOff(); close(); return; }
      const mf = t.match(/^falla (.+)/);
      if (mf) { const fl = vBest(mf[1], cfg().faults, x => x); if (!fl) return voiceHelp(said); if (!st.fmode || !(st.fsel || []).length) return toast('PRIMERO DI "MODO FALLAS" Y TOCA LOS CÍRCULOS.'); return fApply([fl], ''); }
      if (has(/^mis muebles/)) { const pr = progress(), mine = new Set(mineIds()); const m = pr.all.find(x => mine.has(x.id) && !pr.done[x.id]); return m ? countMueble(m.id) : toast('NO TIENES MUEBLES PENDIENTES.'); }
      const mc = t.match(/^(contar|checar|abrir|abre|cuenta|empezar)( el| la| los)? (.+)/);
      if (mc) {
        const q = mc[3], pr = progress();
        const depts = Array.from(new Set(pr.all.map(m => up(m.dept))));
        const d = vBest(q, depts, x => x), m = vBest(q, pr.all, x => x.name);
        if (d && (!m || vN(d) === vN(q) || vN(q).split(' ').length === 1)) { const x = pr.all.find(y => up(y.dept) === d && !pr.done[y.id]) || pr.all.find(y => up(y.dept) === d); if (x) { toast(`CONTAR ${d}: ${x.name}`); return countMueble(x.id); } }
        if (m) return countMueble(m.id);
        return voiceHelp(said);
      }
      const ms = t.match(/^(buscar|busca|donde esta|donde estan|donde hay) (.+)/);
      if (ms) return vSearch(ms[2]);
      const nav = [[/^(ir a |ve a |abrir |abre )?(inicio|principal)$/, 'dashboard'], [/^(ir a |ve a |abrir |abre )?(el )?checklist$/, 'checklist'], [/^(ir a |ve a |abrir |abre )?(la )?bodega$/, 'warehouse'],
        [/^(ir a |ve a |abrir |abre )?(el )?inventario$/, 'inventory'], [/^(ir a |ve a |abrir |abre )?(los )?reportes$/, 'reports'], [/^(ir a |ve a |abrir |abre )?(los )?ajustes$/, 'admin'], [/^(ir a |ve a |abrir |abre )?(los )?resurtidos?$/, 'resupply']];
      for (const [re, p] of nav) if (has(re)) return goP(p);
      if (has(/^(atras|regresar|volver)$/)) { close(); return go(st.prevPage || 'dashboard'); }
      voiceHelp(said);
    } catch (e) { console.warn(e); toast('NO SE PUDO: ' + up(e.message || '')); }
  }

  /* =========================== [ALPHA 1.6.6] DADOS DE BAJA: filtrar y eliminar de verdad =========================== */
  function bajaFilters() {
    if (page !== 'admin' || !isAdm()) return;
    st.lotF = st.lotF || 'ACTIVOS'; st.catF = st.catF || 'ACTIVOS';
    const cards = [...document.querySelectorAll('#view .card')];
    const lotCard = cards.find(c => /^LOTES \(/.test(((c.querySelector('h3') || {}).textContent || '').trim()));
    if (lotCard && !lotCard.querySelector('.alpha-bf')) {
      const rows = [...lotCard.querySelectorAll('.scrollbox > .row')];
      const isB = r => /\bBAJA\b/.test((r.querySelector('.pill') || {}).textContent || '');
      const nb = rows.filter(isB).length;
      rows.forEach(r => { r.style.display = (st.lotF === 'TODOS' || (st.lotF === 'BAJA') === isB(r)) ? '' : 'none'; });
      lotCard.querySelector('h3').insertAdjacentHTML('afterend', bfBar('lot', st.lotF, rows.length - nb, nb, nb ? `<button type="button" class="btn small danger" onclick="Alpha.purgeLots()">ELIMINAR LOS ${nb} LOTES DADOS DE BAJA</button>` : ''));
    }
    const catCard = cards.find(c => /^CATÁLOGO \(/.test(((c.querySelector('h3') || {}).textContent || '').trim()));
    if (catCard && !catCard.querySelector('.alpha-bf')) {
      const rows = [...catCard.querySelectorAll('tbody tr')];
      const isB = r => !r.querySelector('button[onclick^="deactivate("]') && !!r.querySelector('button');
      const nb = (db.products || []).filter(x => x.active === false).length;
      const tb = catCard.querySelector('tbody'), left = (st.catTotal || 0) - rows.length;
      if (tb && left > 0) tb.insertAdjacentHTML('beforeend', `<tr><td colspan="7" style="text-align:center"><button type="button" class="btn secondary" onclick="Alpha.catMore()">VER MÁS (${left} RESTANTES)</button> <span class="muted">O USA LOS FILTROS / BUSCAR</span></td></tr>`);
      const fb = catCard.querySelector('.filterbar');
      const un = unplaced(), unZ = un.filter(p => Number(p.floor || 0) + Number(p.warehouse || 0) === 0).length;
      const ex = st.catF === 'SINMUEBLE'
        ? (un.length ? `<button type="button" class="btn small" onclick="Alpha.exportUnplaced()">EXPORTAR EXCEL</button>${unZ ? `<button type="button" class="btn small danger" onclick="Alpha.bajaUnplaced(true)">DAR DE BAJA LOS ${unZ} SIN EXISTENCIA</button>` : ''}${un.length > unZ ? `<button type="button" class="btn small secondary" onclick="Alpha.bajaUnplaced(false)">DAR DE BAJA LOS ${un.length}</button>` : ''}` : '')
        : (nb ? `<button type="button" class="btn small danger" onclick="Alpha.purgeProducts()">ELIMINAR LOS ${nb} ARTÍCULOS DADOS DE BAJA</button>` : '');
      (fb || catCard.querySelector('h3')).insertAdjacentHTML('afterend', bfBar('cat', st.catF, (db.products || []).length - nb, nb, ex, un.length));
      if (st.catF === 'SINMUEBLE') catCard.querySelector('.alpha-bf').insertAdjacentHTML('afterend', `<div class="muted" style="margin:6px 0 10px">ACTIVOS EN CATÁLOGO QUE NO ESTÁN EN NINGÚN MUEBLE (${un.length}). ACTIVOS − SIN MUEBLE = ${(db.products || []).length - nb - un.length} ARTÍCULOS EN MUEBLES.${un.length ? ' SI TIENEN PIEZAS, PRIMERO DECIDE SI LOS ACOMODAS EN UN MUEBLE.' : ''}</div>`);
    }
  }
  function bfBar(k, cur, na, nb, extra, nu) {
    const b = (v, t) => `<button type="button" class="btn small ${cur === v ? '' : 'secondary'}" onclick="Alpha.bfSet('${k}','${v}')">${t}</button>`;
    return `<div class="alpha-bf">${b('ACTIVOS', `ACTIVOS (${na})`)}${nu !== undefined ? b('SINMUEBLE', `SIN MUEBLE (${nu})`) : ''}${b('BAJA', `DADOS DE BAJA (${nb})`)}${b('TODOS', 'TODOS')}${extra ? `<span class="alpha-bf-x">${extra}</span>` : ''}</div>`;
  }
  function bfSet(k, v) { if (k === 'lot') st.lotF = v; else { st.catF = v; st.catN = 60; } render(); }
  /** Borra artículos (y los quita de sus muebles). El historial (kardex, conteos terminados) se queda como registro. */
  function purgeSkus(list, why) {
    const keys = new Set(list.map(p => C.zeroKey(p.sku)));
    let pos = 0;
    (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => { const n = (ly.items || []).length; ly.items = (ly.items || []).filter(it => !keys.has(C.zeroKey(it.sku))); pos += n - ly.items.length; if (ly.goals) Object.keys(ly.goals).forEach(g => { if (keys.has(C.zeroKey(g))) delete ly.goals[g]; }); }));
    db.products = (db.products || []).filter(p => !keys.has(C.zeroKey(p.sku)));
    const at = new Date().toISOString();
    list.forEach((p, i) => db.moves.push({ id: Date.now() + i, type: 'ELIMINACIÓN SKU', detail: `${p.sku} · ${p.name} (${why})${(Number(p.floor || 0) + Number(p.warehouse || 0)) ? ` · TENÍA PISO ${p.floor || 0} / BODEGA ${p.warehouse || 0}` : ''}`, at, user: up(db.user) }));
    return pos;
  }
  function purgeAsk(list, what) {
    const pcs = list.reduce((a, p) => a + Number(p.floor || 0) + Number(p.warehouse || 0), 0), withStock = list.filter(p => Number(p.floor || 0) + Number(p.warehouse || 0) > 0).length;
    const inLay = list.filter(p => (db.lots || []).some(l => (l.layouts || []).some(ly => (ly.items || []).some(it => C.zeroKey(it.sku) === C.zeroKey(p.sku))))).length;
    if (!confirm(`¿ELIMINAR ${what}?\n\n· ${list.length} ARTÍCULO(S) SE BORRAN DEL CATÁLOGO.${inLay ? `\n· ${inLay} ESTÁN EN MUEBLES: SE QUITAN DE ESOS LUGARES.` : ''}${withStock ? `\n· ⚠ ${withStock} TIENEN PIEZAS (${pcs} EN TOTAL ENTRE PISO Y BODEGA): SE PIERDEN.` : ''}\n· EL HISTORIAL (KARDEX Y CONTEOS TERMINADOS) SE QUEDA COMO REGISTRO.\n\nNO SE PUEDE DESHACER (SÍ HAY RESPALDO EN DRIVE).`)) return false;
    if (prompt('PARA CONFIRMAR ESCRIBE: ELIMINAR') !== 'ELIMINAR') { toast('NO SE ELIMINÓ NADA.'); return false; }
    if (navigator.onLine) call('system.backup', { reason: 'ANTES DE ELIMINAR DADOS DE BAJA' }).catch(() => {});
    return true;
  }
  function purgeProducts() {
    if (!isAdm()) return;
    const list = (db.products || []).filter(p => p.active === false);
    if (!list.length) return toast('NO HAY ARTÍCULOS DADOS DE BAJA.');
    if (!purgeAsk(list, `LOS ${list.length} ARTÍCULOS DADOS DE BAJA`)) return;
    const pos = purgeSkus(list, 'DADO DE BAJA');
    save(); render(); toast(`${list.length} ARTÍCULO(S) ELIMINADOS${pos ? ` · ${pos} LUGAR(ES) DE MUEBLES LIBERADOS` : ''}.`);
  }
  function killLot(l) {
    const prods = (db.products || []).filter(p => up(p.dept) === up(l.dept) && up(p.lot) === up(l.name));
    purgeSkus(prods, 'LOTE ELIMINADO ' + l.name);
    const ids = new Set((l.layouts || []).map(ly => String(ly.id)));
    db.counts = (db.counts || []).filter(c => !(ids.has(String(c.layoutId)) && up(c.status) !== 'COMPLETADO'));
    db.lots = db.lots.filter(x => x !== l);
    db.moves.push({ id: Date.now() + 7, type: 'ELIMINACIÓN LOTE', detail: `${l.name} (${l.dept}) · ${ids.size} MUEBLE(S) · ${prods.length} ARTÍCULO(S)`, at: new Date().toISOString(), user: up(db.user) });
    return prods.length;
  }
  function purgeLots() {
    if (!isAdm()) return;
    const L = (db.lots || []).filter(l => l.active === false);
    if (!L.length) return toast('NO HAY LOTES DADOS DE BAJA.');
    const prods = (db.products || []).filter(p => L.some(l => up(p.dept) === up(l.dept) && up(p.lot) === up(l.name)));
    const mu = L.reduce((a, l) => a + (l.layouts || []).length, 0);
    if (!purgeAsk(prods, `LOS ${L.length} LOTES DADOS DE BAJA (${mu} MUEBLE(S))`)) return;
    let n = 0; L.forEach(l => { n += killLot(l); });
    save(); render(); toast(`${L.length} LOTE(S) ELIMINADOS · ${n} ARTÍCULO(S) · ${mu} MUEBLE(S).`);
  }

  /* =========================== [ALPHA 1.6.4] INTERCAMBIOS (sale → entra en el mismo lugar) =========================== */
  /** Hoja "Intercambios" del Excel: Mueble | Posicion | SKU sale | … | SKU entra | … | Bodega que pasa (referencia). */
  async function readSwaps(file) {
    try {
      if (!file || typeof XLSX === 'undefined') return [];
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const name = (wb.SheetNames || []).find(n => /intercambio/i.test(n));
      if (!name) return [];
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
      if (aoa.length < 2) return [];
      const h = aoa[0].map(normH);
      const col = re => h.findIndex(x => re.test(x));
      const iM = col(/^mueble/), iP = col(/^posici|^lugar/), iO = col(/sku.*sale|sale/), iI = col(/sku.*entra|entra/), iR = col(/bodega/);
      if (iO < 0 || iI < 0) return [];
      return aoa.slice(1).filter(r => String(r[iO]).trim() && String(r[iI]).trim()).map(r => ({
        mueble: up(r[iM] || ''), pos: String(r[iP] ?? '').trim(), out: up(String(r[iO]).replace(/\s+/g, '')), inn: up(String(r[iI]).replace(/\s+/g, '')),
        ref: Number(String(r[iR] ?? '').replace(/[^\d.-]/g, '')) || 0 }));
    } catch (e) { console.warn('[ALPHA] intercambios', e); return []; }
  }
  const prodBy = sku => (db.products || []).find(x => C.zeroKey(x.sku) === C.zeroKey(sku));
  /** Con los números de HOY en la app: qué pasa en cada intercambio. */
  function swapPlan(sw) {
    return sw.map(s => {
      const o = prodBy(s.out), i = prodBy(s.inn);
      if (!o && i) return { ...s, state: 'YA HECHO', wh: 0, fl: 0 };           // ya se hizo antes: no se vuelven a pasar existencias
      if (!o) return { ...s, state: 'SALE NO EXISTE: SE USA LA REFERENCIA', wh: s.ref, fl: 0 };
      return { ...s, state: 'PASA', wh: Number(o.warehouse || 0), fl: Number(o.floor || 0), outName: o.name };
    });
  }
  function swapHtml() {
    const sw = st.swaps; if (!sw || !sw.length) return '';
    const P = swapPlan(sw);
    const done = P.filter(x => x.state === 'YA HECHO').length;
    return `<div class="alpha-swap"><h4>INTERCAMBIOS: ${P.length} ARTÍCULO(S) SALEN Y OTRO ENTRA EN SU MISMO LUGAR</h4>
      <div class="muted">ANTES DE QUITAR NADA, EL QUE ENTRA RECIBE LA BODEGA Y EL PISO QUE TIENE <b>HOY</b> EN LA APP EL QUE SALE (SE REEMPLAZA, NO SE SUMA). LUEGO EL QUE SALE SE BORRA (POR SKU). ANTES SE GUARDA UN RESPALDO EN DRIVE.</div>
      ${done ? `<div class="notice">${done} YA SE HABÍAN HECHO: NO SE VUELVEN A PASAR EXISTENCIAS.</div>` : ''}
      ${swapTable(P, x => x.state === 'YA HECHO' ? null : [x.wh, x.fl], 'TOTAL QUE PASA')}</div>`;
  }
  /** Se corre DESPUÉS de importar (el que entra ya existe) con los números tomados ANTES. */
  function swapApply(P) {
    const res = [];
    const inLay = sku => { let n = 0; (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => { if ((ly.items || []).some(it => C.zeroKey(it.sku) === C.zeroKey(sku))) n++; })); return n; };
    P.forEach((x, k) => {
      if (x.state === 'YA HECHO') { res.push({ ...x }); return; }
      const i = prodBy(x.inn), o = prodBy(x.out);
      if (!i) { res.push({ ...x, state: 'NO SE ENCONTRÓ EL QUE ENTRA' }); return; }
      i.warehouse = x.wh; i.floor = x.fl; i.active = true;
      const at = new Date().toISOString();
      db.moves.push({ id: Date.now() + k * 3, sku: i.sku, type: 'INTERCAMBIO', qty: x.wh + x.fl, reason: 'ENTRA EN LUGAR DE ' + x.out, note: `${x.mueble} · LUGAR ${x.pos} · BODEGA ${x.wh} · PISO ${x.fl}`, at, user: up(db.user) });
      let gone = 'BORRADO';
      if (o) {
        o.warehouse = 0; o.floor = 0;
        db.moves.push({ id: Date.now() + k * 3 + 1, sku: o.sku, type: 'INTERCAMBIO', qty: -(x.wh + x.fl), reason: 'SALE; LO RECIBE ' + x.inn, note: `${x.mueble} · LUGAR ${x.pos}`, at, user: up(db.user) });
        if (inLay(o.sku)) gone = 'SIGUE EN OTRO MUEBLE (NO SE BORRA)';
        else { db.products = db.products.filter(p => p !== o); db.moves.push({ id: Date.now() + k * 3 + 2, type: 'ELIMINACIÓN SKU', detail: `${o.sku} · ${o.name} (INTERCAMBIO)`, at, user: up(db.user) }); }
      }
      res.push({ ...x, state: 'PASÓ', gone });
    });
    return res;
  }
  /** Tabla que cabe en el celular: por mueble · LUGAR | SALE → ENTRA | BODEGA | PISO. */
  function swapTable(L, val, totLabel) {
    let tw = 0, tf = 0, h = '';
    [...new Set(L.map(x => x.mueble))].forEach(m => {
      h += `<tr class="alpha-swap-m"><td colspan="4">${esc(m)}</td></tr>`;
      L.filter(x => x.mueble === m).forEach(x => {
        const v = val(x); if (v) { tw += v[0]; tf += v[1]; }
        h += `<tr><td><b>${esc(x.pos)}</b></td><td class="alpha-swap-s"><span>SALE ${esc(x.out)}</span><span>ENTRA <b>${esc(x.inn)}</b></span>${x.state && !/^(PASA|PASÓ)$/.test(x.state) ? `<small>${esc(x.state)}</small>` : ''}</td><td><b>${v ? v[0] : '—'}</b></td><td><b>${v ? v[1] : '—'}</b></td></tr>`;
      });
    });
    return `<table class="alpha-swap-t"><thead><tr><th>LUG.</th><th>SALE → ENTRA</th><th>BOD.</th><th>PISO</th></tr></thead><tbody>${h}<tr class="alpha-swap-m"><td colspan="2">${totLabel}</td><td>${tw}</td><td>${tf}</td></tr></tbody></table>`;
  }
  function swapReport(R, sums) {
    st.lastSwap = { R, sums };
    modal(`<h3>✔ ${R.filter(x => x.state === 'PASÓ').length} INTERCAMBIOS HECHOS</h3>
      <div class="alpha-swap">${swapTable(R, x => x.state === 'PASÓ' ? [x.wh, x.fl] : null, 'TOTAL QUE PASÓ')}</div>
      ${sums.map(s => `<div class="notice ${s.bw === s.aw && s.bf === s.af ? '' : 'alpha-warn'}"><b>${esc(s.m)}</b>: BODEGA ${s.bw} → ${s.aw} · PISO ${s.bf} → ${s.af} ${s.bw === s.aw && s.bf === s.af ? '✔ IGUAL ANTES Y DESPUÉS' : '⚠ NO CUADRA: REVISA'}</div>`).join('')}
      <div class="muted">TODO QUEDA EN EL KARDEX (MOVIMIENTO "INTERCAMBIO").</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.close()">LISTO</button></div>`);
  }
  function muebleSums(names) {
    return names.map(m => {
      const ly = allMuebles().find(x => muebleKey(x.name) === muebleKey(m));
      const ks = new Set(ly ? ly.items.map(i => C.zeroKey(i.sku)) : []);
      let w = 0, f = 0; ks.forEach(k => { const p = prodBy(k); if (p) { w += Number(p.warehouse || 0); f += Number(p.floor || 0); } });
      return { m, w, f };
    });
  }

  /* =========================== [ALPHA 1.6.2] PIÑA COMPLETA + SIGUIENTE MUEBLE =========================== */
  /** Meta de UNA posición: la meta del artículo en este mueble repartida entre sus posiciones. */
  function posGoal(layout, pos) {
    const items = layout.items || [], it = items.find(x => x.pos === pos);
    if (!it) return 0;
    const zk = C.zeroKey(it.sku);
    const same = items.filter(x => C.zeroKey(x.sku) === zk).sort((a, b) => (Number(a.pos) || 0) - (Number(b.pos) || 0));
    const gk = Object.keys(layout.goals || {}).find(k => C.zeroKey(k) === zk);
    let goal = gk !== undefined ? Number(layout.goals[gk]) : NaN;
    if (!Number.isFinite(goal)) { const p = (db.products || []).find(x => C.zeroKey(x.sku) === zk); goal = p ? Number(p.goal) || 0 : 0; }
    const n = same.length || 1, i = Math.max(0, same.indexOf(it));
    return Math.floor(goal / n) + (i < goal % n ? 1 : 0);
  }
  function cntLayout(c) { const lot = db.lots.find(x => x.id === c.lotId); return lot && (lot.layouts || []).find(x => x.id === c.layoutId); }
  function fillPos(id, pos, auto) {
    const c = db.counts.find(x => x.id === id);
    if (!c || up(c.status) === 'COMPLETADO') return 0;
    const ly = cntLayout(c), it = ly && (ly.items || []).find(x => x.pos === pos);
    if (!it) return 0;
    const g = posGoal(ly, pos);
    const e = c.entries[pos] || { sku: up(it.sku), qty: 0, note: '' };
    e.qty = g; e.user = up(db.user); e.at = new Date().toISOString();
    if (auto) e.auto = true; else delete e.auto;
    c.entries[pos] = e;
    return g;
  }
  function pinPos(b) { const m = String(b.getAttribute('onclick') || '').match(/incrementCustom\((\d+),\s*([^)]+)\)/); return m ? [Number(m[1]), isNaN(m[2]) ? m[2].replace(/['"]/g, '') : Number(m[2])] : null; }
  /** A · dejar el dedo en una piña = piña completa.  Tocar una piña azul (llenada con TODO COMPLETO) = confirmarla. */
  function pinFull(fr, c) {
    fr.querySelectorAll('.layout-auto-pin').forEach(b => {
      const pp = pinPos(b); if (!pp) return;
      const e = (c.entries || {})[pp[1]];
      b.classList.toggle('qa', !!(e && e.auto));
      b.classList.toggle('fsel', st.fmode === pp[0] && (st.fsel || []).includes(pp[1]));
      let t = null, x0 = 0, y0 = 0;
      const stop = () => { if (t) { clearTimeout(t); t = null; } };
      b.addEventListener('pointerdown', ev => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        x0 = ev.clientX; y0 = ev.clientY; stop();
        if (st.fmode === pp[0]) return;   // [1.8] en modo fallas no hay círculo completo
        t = setTimeout(() => {
          t = null; b.dataset.lp = '1';
          const g = fillPos(pp[0], pp[1], false);
          try { navigator.vibrate && navigator.vibrate(40); } catch (e2) { /* */ }
          save(); drawCount(pp[0]);
          toast(g ? `CÍRCULO COMPLETO: ${g} PZ (SU META).` : 'ESTE CÍRCULO NO TIENE META: CUÉNTALO A MANO.');
        }, 550);
      });
      b.addEventListener('pointermove', ev => { if (t && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10) stop(); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(k => b.addEventListener(k, stop));
      b.addEventListener('contextmenu', ev => ev.preventDefault());
    });
    fr.addEventListener('click', ev => {
      const b = ev.target.closest && ev.target.closest('.layout-auto-pin'); if (!b) return;
      { const p0 = pinPos(b); if (p0 && st.fmode === p0[0]) { ev.stopPropagation(); ev.preventDefault(); fToggle(p0[1]); return; } }   // [1.8] modo fallas: seleccionar
      if (b.dataset.lp) { delete b.dataset.lp; ev.stopPropagation(); ev.preventDefault(); return; }
      const pp = pinPos(b); if (!pp) return;
      const cc = db.counts.find(x => x.id === pp[0]), e = cc && cc.entries[pp[1]];
      if (e && e.auto) { delete e.auto; e.user = up(db.user); e.at = new Date().toISOString(); ev.stopPropagation(); ev.preventDefault(); save(); drawCount(pp[0]); toast(`CONFIRMADA: ${e.qty} PZ. SI HAY OTRA CANTIDAD, TOCA PARA SUMAR O CORRIGE EN LA TABLA.`); }
    }, true);
  }
  /** B · TODO COMPLETO: llena con su meta las piñas que siguen en 0; quedan en azul hasta confirmarlas. */
  function fillAll(id) {
    const c = db.counts.find(x => x.id === id);
    if (!c || up(c.status) === 'COMPLETADO') return;
    const ly = cntLayout(c); if (!ly) return;
    const todo = (ly.items || []).filter(it => !Number((c.entries[it.pos] || {}).qty));
    if (!todo.length) return toast('TODOS LOS CÍRCULOS YA TIENEN CANTIDAD.');
    // [1.8] PIÑA COMPLETA directo: sin preguntar y sin confirmar círculo por círculo.
    let n = 0; todo.forEach(it => { if (fillPos(id, it.pos, false)) n++; });
    Object.values(c.entries || {}).forEach(e => { if (e) delete e.auto; });
    try { navigator.vibrate && navigator.vibrate(40); } catch (e) { /* */ }
    save(); drawCount(id);
    toast(`PIÑA COMPLETA: ${n} CÍRCULO(S) CON SU META. SI ALGUNO TRAE OTRA CANTIDAD, CORRÍGELO.`);
  }
  function autoLeft(c) { return Object.values(c.entries || {}).filter(e => e && e.auto).length; }
  /** Siguiente mueble sin contar: primero los míos, luego el mismo lote, luego el mismo departamento. */
  function nextFor(c) {
    const pr = progress(), mine = new Set(mineIds());
    const left = allMuebles().filter(m => m.id !== String(c.layoutId) && !pr.done[m.id] && (m.items || []).length && !(db.counts || []).some(x => String(x.layoutId) === m.id && up(x.status) !== 'COMPLETADO' && x !== c));
    const sameLot = left.filter(m => String(m.lotId) === String(c.lotId)), sameDept = left.filter(m => up(m.dept) === up(c.dept));
    const cur = up(c.layoutName || ''), byName = l => l.slice().sort((a, b) => natural(a.name, b.name));
    // en orden de ruta: el que sigue por nombre después del actual (luego vuelve al principio)
    const pick = l => { const o = byName(l); const mi = o.filter(m => mine.has(m.id)); const L = mi.length ? mi : o; return L.find(m => natural(m.name, cur) > 0) || L[0]; };
    return pick(sameLot) || pick(sameDept.filter(m => mine.has(m.id))) || pick(sameDept) || null;
  }
  function offerNext(c) {
    if (isSup() || page !== 'checklist') return;
    const m = nextFor(c);
    if (!m) { toast('CONTEO TERMINADO. YA NO HAY MUEBLES PENDIENTES EN ESTE DEPARTAMENTO 🎉'); return; }
    st.nextId = m.id; let s = 5;
    modal(`<h3>✔ CONTEO TERMINADO</h3><div class="alpha-next"><small>SIGUIENTE MUEBLE</small><b>${esc(up(m.name))}</b><small>${esc(m.dept)} · ${esc(m.lotName || '')}</small></div>
      <div class="actions"><button type="button" class="btn alpha-next-go" data-ro="ok" onclick="Alpha.goNext()">CONTAR AHORA (<span id="alphaNextS">${s}</span>)</button>
      <button type="button" class="btn secondary" data-ro="ok" onclick="Alpha.stopNext()">ESCOGER OTRO</button></div>`);
    clearInterval(st.nextT);
    st.nextT = setInterval(() => { s--; const el = document.getElementById('alphaNextS'); if (!el || page !== 'checklist') { clearInterval(st.nextT); st.nextId = null; if (el) close(); return; } el.textContent = s; if (s <= 0) goNext(); }, 1000);
  }
  function goNext() { clearInterval(st.nextT); const id = st.nextId; st.nextId = null; if (id) countMueble(id); }
  function stopNext() { clearInterval(st.nextT); st.nextId = null; close(); st.pick = true; render(); }

  /* =========================== [ALPHA 1.6] FÁCIL PARA TODOS =========================== */
  const SEC = { dashboard: 'inicio', checklist: 'checklist', warehouse: 'bodega', resupply: 'surtidos', inventory: 'inventarios', reports: 'reportes', evaluation: 'evaluacion', admin: 'ajustes' };
  const SEC_NAME = { inicio: 'INICIO', checklist: 'CHECKLIST', bodega: 'BODEGA', surtidos: 'RESURTIDOS', inventarios: 'INVENTARIOS', reportes: 'REPORTES', evaluacion: 'EVALUACIÓN', ajustes: 'AJUSTES' };
  const GUIDES = {
    inicio: [['👋', 'ESTE ES TU INICIO', 'AQUÍ ESTÁ SOLO LO QUE TE TOCA HACER. TOCA UN BOTÓN GRANDE PARA EMPEZAR.'],
      ['🔢', 'TUS PENDIENTES', 'EL NÚMERO DE COLOR EN CADA BOTÓN TE DICE CUÁNTAS COSAS TIENES PENDIENTES AHÍ.'],
      ['❓', 'SIEMPRE HAY AYUDA', 'SI NO SABES QUÉ HACER EN UNA PANTALLA, TOCA EL BOTÓN  ?  DE ABAJO A LA DERECHA.']],
    checklist: [['🗂️', 'PASO 1 · ESCOGE EL MUEBLE', 'ELIGE DEPARTAMENTO, LOTE Y MUEBLE (O BÚSCALO / ESCANÉALO) Y TOCA  INICIAR / CONTINUAR CONTEO.'],
      ['👆', 'PASO 2 · CUENTA', 'TOCA CADA TELA UNA VEZ POR CADA PIEZA QUE VEAS. LO CONTADO SE PONE VERDE CON SU NÚMERO. PELLIZCA O USA  +  PARA ACERCAR.'],
      ['✅', 'PASO 3 · REVISA Y TERMINA', 'EN LA TABLA CORRIGE SI TE EQUIVOCASTE. SI ALGO QUEDÓ EN 0 ESCRIBE QUÉ PASÓ Y TOCA  FINALIZAR CONTEO.']],
    bodega: [['📦', 'CONSULTA LA BODEGA', 'BUSCA POR CÓDIGO O NOMBRE (O ESCANEA) PARA SABER CUÁNTAS PIEZAS HAY GUARDADAS.'],
      ['⇄', 'ENTRADAS Y SALIDAS', 'LO QUE ENTRA O SALE DE BODEGA SE REGISTRA AQUÍ Y SE GUARDA EN LA NUBE PARA TODOS.']],
    surtidos: [['🚚', 'LO QUE HAY QUE BAJAR', 'AQUÍ VES LOS ARTÍCULOS QUE FALTAN EN PISO Y SÍ HAY EN BODEGA.'],
      ['✔️', 'MÁRCALO AL BAJARLO', 'CUANDO LO PONGAS EN PISO, REGÍSTRALO. LO QUE NO SE BAJE A TIEMPO QUEDA COMO "SIN SURTIR".']],
    inventarios: [['📋', 'CONTEOS POR AUTORIZAR', 'LO QUE SE CONTÓ EN EL CHECKLIST LLEGA AQUÍ ANTES DE CAMBIAR LAS EXISTENCIAS.'],
      ['✍️', 'AUTORIZAR', 'REVISA LAS DIFERENCIAS Y ACEPTA. HASTA QUE SE AUTORIZA, EL PISO Y LA BODEGA NO CAMBIAN.']],
    reportes: [['📊', 'REPORTES', 'DESCARGA EN EXCEL LO QUE NECESITES: EXISTENCIAS, INTELISIS, ARTÍCULOS SIN MOVIMIENTO Y MÁS.']],
    evaluacion: [['★', 'EVALUACIÓN', 'AQUÍ SE VE QUIÉN CONTÓ CADA MUEBLE, LAS FALLAS Y EL AVANCE DEL CHECKLIST.']],
    ajustes: [['⚙️', 'AJUSTES', 'TODO LO QUE CASI NO SE USA ESTÁ AQUÍ, AGRUPADO. TOCA UN GRUPO PARA ABRIRLO.'],
      ['🔒', 'ZONA AVANZADA', 'LO QUE PUEDE BORRAR INFORMACIÓN ESTÁ EN LA ZONA AVANZADA Y PIDE CONFIRMAR ANTES DE ABRIR.'],
      ['👥', 'GUÍAS POR USUARIO', 'EN USUARIOS PUEDES VOLVER A MOSTRARLE LAS GUÍAS A ALGUIEN (TODAS O SOLO UNA SECCIÓN).']]
  };
  const HELP = {
    inicio: 'TOCA EL BOTÓN GRANDE DE LO QUE VAS A HACER. EL NÚMERO DE COLOR SON TUS PENDIENTES. ABAJO ESTÁ EL TABLERO COMPLETO.',
    checklist1: 'ESCOGE DEPARTAMENTO, LOTE Y MUEBLE Y TOCA  INICIAR / CONTINUAR CONTEO.  TAMBIÉN PUEDES BUSCARLO O ESCANEAR SU QR.',
    checklist2: 'TOCA CADA TELA UNA VEZ POR CADA PIEZA. SI TE EQUIVOCAS, CORRIGE EN LA TABLA. AL TERMINAR TOCA  LISTO, REVISAR Y TERMINAR.',
    checklist3: 'REVISA LA TABLA. LO QUE QUEDÓ EN 0 NECESITA UNA OBSERVACIÓN. LUEGO TOCA  FINALIZAR CONTEO.',
    bodega: 'BUSCA UN ARTÍCULO PARA VER CUÁNTO HAY EN BODEGA. LAS ENTRADAS Y SALIDAS SE REGISTRAN AQUÍ.',
    surtidos: 'ESTO ES LO QUE HAY QUE BAJAR DE BODEGA AL PISO. MÁRCALO CUANDO LO BAJES.',
    inventarios: 'AQUÍ SE AUTORIZAN LOS CONTEOS. HASTA QUE SE AUTORIZAN NO CAMBIAN LAS EXISTENCIAS.',
    reportes: 'ESCOGE EL REPORTE Y DESCÁRGALO EN EXCEL.',
    evaluacion: 'AVANCE DEL CHECKLIST, FALLAS Y QUIÉN CONTÓ CADA MUEBLE.',
    ajustes: 'TOCA UN GRUPO PARA ABRIRLO. LO QUE PUEDE BORRAR INFORMACIÓN ESTÁ EN LA ZONA AVANZADA.'
  };
  const NEWS = { key: 'news:1.6', items: [
    ['inicio', '🏠', 'NUEVA PANTALLA DE INICIO: SOLO LO QUE TE TOCA, CON BOTONES GRANDES.'],
    ['checklist', '✅', 'EL CHECKLIST VA EN 3 PASOS: ESCOGE, CUENTA Y TERMINA.'],
    ['checklist', '🔍', 'LOS CÍRCULOS AHORA SON AROS TRANSPARENTES Y PUEDES HACER ZOOM.'],
    ['*', '❓', 'BOTÓN  ?  DE AYUDA EN CADA PANTALLA.'],
    ['ajustes', '⚙️', 'ADMINISTRACIÓN AHORA SE LLAMA AJUSTES Y ESTÁ AGRUPADA. LO DELICADO, EN LA ZONA AVANZADA.'],
    ['ajustes', '🛟', 'EN AJUSTES › RESPALDOS VES CUÁNDO FUE EL ÚLTIMO RESPALDO AUTOMÁTICO.']] };
  const G = { seen: null, loading: false, open: false, step: 0, sec: '', news: false };
  const gUser = () => up((me() || {}).username || db.user || '');
  const gKey = () => 'suc301.alpha.guides.' + gUser();
  function gLocal() { try { return JSON.parse(localStorage.getItem(gKey()) || '{}') || {}; } catch (e) { return {}; } }
  function gLocalPut(o) { try { localStorage.setItem(gKey(), JSON.stringify(o)); } catch (e) { /* */ } }
  function mySecs() { return Object.keys(SEC).filter(p => hasModulePermission(p) || (p === 'evaluation' && (isAdm() || isSup()))).map(p => SEC[p]); }
  async function guidesLoad() {
    if (G.loading || !gUser()) return;
    const loc = gLocal();
    if (!navigator.onLine) { if (!G.seen) G.seen = loc; return; }
    G.loading = true;
    try {
      const r = await call('guides', { op: 'get' });
      const srv = (r && r.seen) || {};
      // lo que se vio sin internet se manda ahora
      const pend = Object.keys(loc).filter(k => loc[k] && !srv[k] && loc[k] !== 'reset');
      for (const k of pend) { try { await call('guides', { op: 'seen', key: k }); srv[k] = loc[k]; } catch (e) { /* luego */ } }
      G.seen = srv; gLocalPut(srv);
    } catch (e) { G.seen = G.seen || loc; }
    G.loading = false;
    guideCheck();
  }
  function guideMark(k) {
    G.seen = G.seen || {}; G.seen[k] = Date.now();
    const loc = gLocal(); loc[k] = G.seen[k]; gLocalPut(loc);
    if (navigator.onLine) call('guides', { op: 'seen', key: k }).catch(() => {});
  }
  function guideCheck() {
    if (window.SUC301_NOGUIDES === true) return;   // solo en pruebas automáticas
    if (db.loggedOut || G.open || !G.seen || !gUser() || document.body.classList.contains('login-mode')) return;
    if (document.querySelector('#alphaModal:not(.hide)') || document.getElementById('pwActual')) return;
    const sec = SEC[page];
    const items = NEWS.items.filter(i => i[0] === '*' || mySecs().includes(i[0]));
    if (!G.seen[NEWS.key] && items.length && Object.keys(G.seen).some(k => /^g:/.test(k))) return newsShow(items);
    if (!G.seen[NEWS.key] && !Object.keys(G.seen).some(k => /^g:/.test(k))) guideMark(NEWS.key);   // usuario nuevo: la guía ya le explica todo
    if (sec && GUIDES[sec] && !G.seen['g:' + sec]) guideShow(sec);
  }
  function gBox() { let el = document.getElementById('alphaGuide'); if (!el) { el = document.createElement('div'); el.id = 'alphaGuide'; el.className = 'alpha-guide hide'; document.body.appendChild(el); } return el; }
  function guideShow(sec, step) {
    const g = GUIDES[sec]; if (!g) return;
    G.open = true; G.sec = sec; G.step = step || 0; G.news = false;
    const s = g[G.step], last = G.step === g.length - 1;
    const el = gBox();
    el.innerHTML = `<div class="alpha-guide-in"><div class="alpha-guide-tag">GUÍA · ${esc(SEC_NAME[sec] || sec)}</div><div class="alpha-guide-e">${s[0]}</div><h2>${esc(s[1])}</h2><p>${esc(s[2])}</p>
      <div class="alpha-guide-dots">${g.map((x, i) => `<i class="${i === G.step ? 'on' : ''}"></i>`).join('')}</div>
      <button type="button" class="btn" data-ro="ok" onclick="Alpha.guideNext()">${last ? 'ENTENDIDO' : 'SIGUIENTE ›'}</button>
      ${last ? '' : '<button type="button" class="btn secondary" data-ro="ok" onclick="Alpha.guideDone()">SALTAR</button>'}</div>`;
    el.classList.remove('hide');
  }
  function guideNext() { const g = GUIDES[G.sec]; if (G.news) return guideDone(); if (G.step < g.length - 1) guideShow(G.sec, G.step + 1); else guideDone(); }
  function guideDone() {
    const el = gBox(); el.classList.add('hide'); el.innerHTML = '';
    guideMark(G.news ? NEWS.key : 'g:' + G.sec);
    G.open = false; G.news = false;
    setTimeout(guideCheck, 250);
  }
  function newsShow(items) {
    G.open = true; G.news = true;
    const el = gBox();
    el.innerHTML = `<div class="alpha-guide-in"><div class="alpha-guide-tag">${esc(LABEL)}</div><div class="alpha-guide-e">🎉</div><h2>QUÉ HAY DE NUEVO</h2>
      <div class="alpha-news">${items.map(i => `<div><span>${i[1]}</span>${esc(i[2])}</div>`).join('')}</div>
      <button type="button" class="btn" data-ro="ok" onclick="Alpha.guideDone()">ENTENDIDO</button></div>`;
    el.classList.remove('hide');
  }
  /* --- botón ? --- */
  function helpSec() {
    const sec = SEC[page] || 'inicio';
    if (sec !== 'checklist') return sec;
    return 'checklist' + stepNow();
  }
  function helpOpen() {
    const k = helpSec(), sec = SEC[page] || 'inicio';
    modal(`<h3>❓ ¿QUÉ HAGO AQUÍ?</h3><p class="alpha-help-p">${esc(HELP[k] || HELP[sec] || '')}</p>
      <div class="actions"><button type="button" class="btn" data-ro="ok" onclick="Alpha.close()">ENTENDIDO</button>${GUIDES[sec] ? `<button type="button" class="btn secondary" data-ro="ok" onclick="Alpha.close();Alpha.guideShow('${sec}')">VER LA GUÍA COMPLETA</button>` : ''}</div>`);
  }
  function helpBtn() {
    let b = document.getElementById('alphaHelp');
    const show = !db.loggedOut && !document.body.classList.contains('login-mode') && !document.body.classList.contains('alpha-zfull');
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.id = 'alphaHelp'; b.className = 'alpha-help'; b.textContent = '?'; b.title = 'AYUDA'; b.dataset.ro = 'ok'; b.onclick = helpOpen; document.body.appendChild(b); }
    b.classList.toggle('hide', !show);
  }
  /* --- inicio por puesto --- */
  function homeHtml() {
    const u = me() || {}, name = up(String(u.fullName || db.user || '').split(/\s+/)[0] || '');
    const can = m => hasModulePermission(m);
    const pr = progress(), faults = (() => { try { return C.faultsOf(evs(), cyc().current).length; } catch (e) { return 0; } })();
    const pendCounts = Object.values(pendingByDept()).reduce((a, l) => a + l.length, 0);
    const orders = (db.orders || []).filter(o => up(o.status) !== 'COMPLETADO').length;
    let bring = 0; try { bring = bringFor(scopeMuebles()).reduce((a, g) => a + g.rows.length, 0); } catch (e) { /* */ }
    const mine = mineIds(), myLeft = mine.filter(id => !pr.done[id]).length;
    const btn = (go_, ic, t, s, n, main, color) => `<button type="button" class="alpha-big${main ? ' hero' : ''}" data-ro="ok" onclick="${go_}"><span class="ic">${ic}</span><span class="tx"><b>${t}</b><small>${s}</small></span>${n ? `<span class="alpha-badge ${color || ''}">${n}</span>` : ''}</button>`;
    const boss = isAdm() || isSup();
    let h = `<div class="alpha-home">`;
    if (boss) h += `<div class="alpha-kpi"><div class="g"><b>${pr.n}</b><small>MUEBLES<br>CONTADOS</small></div><div class="y"><b>${pr.total - pr.n}</b><small>POR<br>CONTAR</small></div><div class="r"><b>${faults}</b><small>CON<br>FALLA</small></div></div>`;
    const list = [];
    if (boss) {
      if (can('inventory')) list.push(btn("go('inventory')", '✍️', isAdm() ? 'AUTORIZAR CONTEOS' : 'CONTEOS POR AUTORIZAR', 'REVISA DIFERENCIAS Y ACEPTA', pendCounts, true));
      if (can('resupply')) list.push(btn("go('resupply')", '🚚', 'RESURTIDOS', 'LO QUE HAY QUE BAJAR DE BODEGA', bring + orders, false, 'r'));
      if (can('checklist')) list.push(btn("go('checklist')", '✅', 'HACER CHECKLIST', 'CONTAR UN MUEBLE', 0));
      if (can('warehouse')) list.push(btn("go('warehouse')", '📦', 'BODEGA', 'CONSULTAR Y REGISTRAR', 0));
      if (can('reports')) list.push(btn("go('reports')", '📊', 'REPORTES', 'DESCARGAR EN EXCEL', 0));
      if (isAdm()) list.push(btn("go('admin')", '⚙️', 'AJUSTES', 'CATÁLOGO, MUEBLES, USUARIOS', 0));
    } else {
      if (can('checklist')) list.push(btn("go('checklist')", '✅', 'HACER CHECKLIST', mine.length ? `TE FALTAN ${myLeft} DE TUS ${mine.length} MUEBLES` : 'CUENTA LOS MUEBLES', mine.length ? myLeft : 0, true));
      if (can('warehouse')) list.push(btn("go('warehouse')", '📦', 'CONSULTAR BODEGA', '¿HAY PIEZAS DE UN ARTÍCULO?', 0));
      if (can('resupply')) list.push(btn("go('resupply')", '🔔', 'MIS PENDIENTES', 'LO QUE HAY QUE BAJAR DE BODEGA', bring + orders, false, 'r'));
      if (can('inventory')) list.push(btn("go('inventory')", '📋', 'INVENTARIOS', 'CONTEOS DE INVENTARIO', 0));
    }
    return h + list.join('') + porLlegarCard() + myLevelCard() + '</div>';
  }
  function homeHead() {
    const u = me() || {}, name = String(u.fullName || db.user || '').trim().split(/\s+/)[0] || '';
    const boss = isAdm() || isSup();
    const pr = progress();
    const sub = boss ? 'CÓMO VA LA TIENDA' : (mineIds().length ? 'ESTO ES LO QUE TE TOCA HOY' : 'ESCOGE QUÉ VAS A HACER');
    return head(`HOLA, ${name}`, sub + (pr.total ? ` · CHECKLIST ${pr.n} DE ${pr.total}` : ''));
  }
  /* --- pasos del checklist --- */
  function stepNow() {
    const area = document.getElementById('countArea');
    if (!area || !area.innerHTML.trim()) return 1;
    return st.step3 ? 3 : 2;
  }
  function stepsBar() {
    const s = stepNow();
    const t = ['ESCOGE EL MUEBLE', 'CUENTA', 'REVISA Y TERMINA'][s - 1];
    return `<div class="alpha-steps-l">PASO ${s} DE 3 · ${t}</div><div class="alpha-steps">${[1, 2, 3].map(i => `<i class="${i <= s ? 'on' : ''}"></i>`).join('')}</div>`;
  }
  function checklistSteps() {
    if (page !== 'checklist') return;
    const area = document.getElementById('countArea');
    const card = area && area.closest('.card');
    if (!card) return;
    const counting = !!area.innerHTML.trim() && !st.pick && window.SUC301_NOGUIDES !== true;   // en pruebas viejas se ve todo
    card.classList.toggle('alpha-counting', counting);
    let bar = document.getElementById('alphaSteps');
    if (!bar) { bar = document.createElement('div'); bar.id = 'alphaSteps'; bar.className = 'alpha-stepbox'; card.insertBefore(bar, card.firstChild); }
    bar.innerHTML = stepsBar() + (counting ? `<button type="button" class="btn small secondary" data-ro="ok" onclick="Alpha.pickAgain()">← CAMBIAR DE MUEBLE</button>` : '');
    if (area.innerHTML.trim() && !area.querySelector('.alpha-step3btn')) {
      const fr = area.querySelector('.alpha-fullbar') || area.querySelector('.alpha-zhold') || area.querySelector('.alpha-listonly');
      if (fr) fr.insertAdjacentHTML('afterend', `<button type="button" class="btn alpha-step3btn" data-ro="ok" onclick="Alpha.toStep3()">LISTO, REVISAR Y TERMINAR ›</button>`);
    }
    if (st.step3 && area.innerHTML.trim() && !area.querySelector('.alpha-step3note')) {
      const zeros = [...area.querySelectorAll('table tbody tr')].filter(tr => { const i = tr.querySelector('.position-controls input'); return i && Number(i.value) === 0; }).length;
      const tw = area.querySelector('.tablewrap');
      if (tw) tw.insertAdjacentHTML('beforebegin', `<div class="notice alpha-step3note">PASO 3 · REVISA LA TABLA. ${zeros ? `<b>${zeros} POSICIÓN(ES) EN 0</b>: ESCRIBE QUÉ PASÓ EN "OBSERVACIÓN". ` : 'TODO TIENE PIEZAS. '}AL FINAL TOCA <b>FINALIZAR CONTEO</b>.</div>`);
    }
  }
  function pickAgain() { st.pick = true; st.step3 = false; checklistSteps(); const c = document.getElementById('countArea'); const card = c && c.closest('.card'); if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function toStep3() {
    st.step3 = true;
    const area = document.getElementById('countArea');
    checklistSteps();
    const el = area && (area.querySelector('.alpha-step3note') || area.querySelector('.tablewrap'));
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  /* --- ajustes agrupados --- */
  const GRP = [
    ['cat', '🗂️', 'CATÁLOGO Y MUEBLES', 'IMPORTAR EXCEL, EXPORTAR, EDITAR MUEBLES', /^(IMPORTAR CAT|AGREGAR PRODUCTO|CREAR LAYOUT|EDITOR |CATÁLOGO|RESPONSABLE POR MUEBLE)/],
    ['lot', '🏬', 'DEPARTAMENTOS Y LOTES', 'CREAR, RENOMBRAR Y TRASPASAR', /^(DEPARTAMENTOS|LOTES)/],
    ['usr', '👥', 'USUARIOS Y GUÍAS', 'ALTAS, PERMISOS Y VOLVER A MOSTRAR GUÍAS', /^USUARIOS/],
    ['bak', '🛟', 'RESPALDOS', 'RESPALDO AUTOMÁTICO Y MANUAL', /^RESPALDOS/],
    ['look', '🎨', 'APARIENCIA Y AVISOS', 'TEMA DE TEMPORADA', /^TEMA/],
    ['adv', '⚠️', 'ZONA AVANZADA', 'BORRAR, UNIR, CORREGIR CÓDIGOS, PUBLICAR', /CONTROL$/]
  ];
  function grpOpen(k) {
    st.grp = st.grp || {};
    if (k === 'adv' && !st.grp.adv && !st.advOk) {
      if (!confirm('LA ZONA AVANZADA TIENE OPCIONES QUE PUEDEN BORRAR O CAMBIAR MUCHA INFORMACIÓN.\n\n¿ABRIRLA?')) return;
      st.advOk = true;
    }
    st.grp[k] = !st.grp[k];
    const g = document.querySelector(`.alpha-grp[data-k="${k}"]`);
    if (g) g.classList.toggle('open', !!st.grp[k]);
    if (k === 'bak' && st.grp[k]) backupInfo();
  }
  function groupAdmin() {
    if (page !== 'admin' || !isAdm()) return;
    const view = document.getElementById('view');
    if (!view || view.querySelector('.alpha-grps')) return;
    st.grp = st.grp || {};
    const allOpen = foldGet().__default === 'open' || window.SUC301_NOGUIDES === true;   // pruebas automáticas: todo abierto
    if (st.mplan) st.grp.cat = true;
    if (editorState && editorState.layoutId) st.grp.cat = true;
    const box = document.createElement('div'); box.className = 'alpha-grps';
    const bodies = {};
    GRP.forEach(([k, ic, t, s]) => {
      const g = document.createElement('div'); g.className = 'alpha-grp' + (k === 'adv' ? ' adv' : '') + ((st.grp[k] || (allOpen && (k !== 'adv' || window.SUC301_NOGUIDES === true))) ? ' open' : ''); g.dataset.k = k;
      if (allOpen && k !== 'adv' && st.grp[k] === undefined) st.grp[k] = true;
      g.innerHTML = `<button type="button" class="alpha-grp-h" data-ro="ok" onclick="Alpha.grpOpen('${k}')"><span class="ic">${ic}</span><span class="tx"><b>${t}</b><small>${s}</small></span><span class="ar">${k === 'adv' ? '🔒' : '›'}</span></button><div class="alpha-grp-b"></div>`;
      bodies[k] = g.querySelector('.alpha-grp-b'); box.appendChild(g);
    });
    const cards = [...view.querySelectorAll('.card')].filter(c => !c.parentElement.closest('.card'));
    const holders = new Set();
    cards.forEach(c => {
      const h = up(((c.querySelector('h3') || {}).textContent || '').replace(/^\s+/, ''));
      const g = GRP.find(x => x[4].test(h));
      if (!g) return;
      if (c.parentElement !== view) holders.add(c.parentElement);
      bodies[g[0]].appendChild(c);
    });
    holders.forEach(hd => { if (!hd.querySelector('.card')) hd.remove(); });
    // grupos con 1 o 2 tarjetas: se ven abiertas (sin doble toque) salvo que el usuario las haya cerrado
    const fs = foldGet();
    Object.values(bodies).forEach(bd => { const cs = [...bd.children].filter(c => c.classList.contains('alpha-fold')); if (cs.length && cs.length <= 2) cs.forEach(c => { if (fs[c.dataset.foldKey] !== 'closed') c.classList.remove('alpha-closed'); }); });
    bodies.usr.insertAdjacentHTML('afterbegin', `<div class="card alpha-card alpha-nofold"><h3>GUÍAS DE AYUDA</h3><div class="muted">CADA PERSONA VE LA GUÍA DE CADA SECCIÓN UNA SOLA VEZ. AQUÍ PUEDES VOLVER A MOSTRARLAS.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.guideResetAsk('*')">VOLVER A MOSTRAR LAS GUÍAS A TODOS</button></div></div>`);
    bodies.bak.insertAdjacentHTML('afterbegin', `<div class="card alpha-card alpha-nofold" id="alphaBak"><h3>RESPALDO AUTOMÁTICO</h3><div class="muted" id="alphaBakInfo">TODOS LOS DÍAS A LAS 2 AM SE GUARDA UNA COPIA COMPLETA EN TU DRIVE (SE CONSERVAN LAS ÚLTIMAS 30).</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.backupNow()">RESPALDAR AHORA</button></div></div>`);
    const head0 = view.querySelector('.pagehead');
    if (head0) head0.insertAdjacentElement('afterend', box); else view.insertBefore(box, view.firstChild);
    // botón GUÍAS por usuario
    bodies.usr.querySelectorAll('.scrollbox > .row').forEach(r => {
      const u = ((r.querySelector('strong') || {}).textContent || '').trim();
      const a = r.querySelector('.actions');
      if (u && a && !a.querySelector('.alpha-gbtn')) a.insertAdjacentHTML('afterbegin', `<button type="button" class="btn small secondary alpha-gbtn" onclick="Alpha.kudosAsk('${esc(u)}')">⭐</button><button type="button" class="btn small secondary alpha-gbtn" onclick="Alpha.guideResetAsk('${esc(u)}')">GUÍAS</button>`);
    });
    if (st.grp.bak) backupInfo();
  }
  function guideResetAsk(user) {
    const who = user === '*' ? 'TODOS LOS USUARIOS' : up(user);
    modal(`<h3>VOLVER A MOSTRAR GUÍAS · ${esc(who)}</h3><div class="muted">LA PRÓXIMA VEZ QUE ENTRE A ESA SECCIÓN LE VUELVE A SALIR LA GUÍA.</div>
      <div class="alpha-gsecs"><button type="button" class="btn" onclick="Alpha.guideReset('${esc(user)}','')">TODAS LAS SECCIONES</button>
      ${Object.keys(GUIDES).map(s => `<button type="button" class="btn secondary" onclick="Alpha.guideReset('${esc(user)}','${s}')">${esc(SEC_NAME[s])}</button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.close()">CANCELAR</button></div>`);
  }
  async function guideReset(user, sec) {
    if (!online('PARA REACTIVAR GUÍAS SE NECESITA INTERNET.')) return;
    try {
      await call('guides', { op: 'reset', user, sec: sec ? 'g:' + sec : '' });
      close();
      if (user === '*' || up(user) === gUser()) { G.seen = null; gLocalPut({}); guidesLoad(); }
      toast(`LISTO: ${user === '*' ? 'A TODOS' : up(user)} LE VOLVERÁ A SALIR ${sec ? 'LA GUÍA DE ' + SEC_NAME[sec] : 'CADA GUÍA'}.`);
    } catch (e) { toast(up(e.message || 'NO SE PUDO.')); }
  }
  async function backupInfo() {
    const el = document.getElementById('alphaBakInfo');
    if (!el || !navigator.onLine) return;
    try {
      const r = await call('system.backupInfo');
      const box = document.getElementById('alphaBakInfo');
      if (box && r) box.innerHTML = `${r.last ? `ÚLTIMO RESPALDO: <b>${esc(r.last)}</b>${r.lastName ? ' · ' + esc(r.lastName) : ''}` : 'TODAVÍA NO HAY RESPALDOS.'}<br>SE HACE SOLO TODOS LOS DÍAS (2 AM). SI UN DÍA NO SE HIZO, LA APP LO HACE AL ABRIRLA. SE CONSERVAN LOS ÚLTIMOS ${r.keep || 30}. ${r.count != null ? `HAY ${r.count} EN TU DRIVE.` : ''}`;
    } catch (e) { /* sin info */ }
  }
  async function backupNow() {
    if (!online()) return;
    toast('GUARDANDO RESPALDO EN DRIVE…');
    try { const r = await call('system.backup', { reason: 'MANUAL DESDE AJUSTES' }); toast(r.message || 'RESPALDO CREADO.'); backupInfo(); } catch (e) { toast(up(e.message || 'NO SE PUDO.')); }
  }
  /* --- palabras de tienda en el menú --- */
  function navWords() {
    const set = (p, t) => { const b = document.querySelector(`#nav [data-page="${p}"]`); if (b && b.dataset.w !== t) { b.dataset.w = t; b.innerHTML = t; } };
    set('dashboard', '⌂ &nbsp; INICIO'); set('checklist', '▤ &nbsp; CHECKLIST'); set('admin', '⚙ &nbsp; AJUSTES');
    const tt = document.getElementById('topTitle');
    if (tt && !db.loggedOut) { if (page === 'dashboard') tt.textContent = 'INICIO'; else if (page === 'admin') tt.textContent = 'AJUSTES'; else if (page === 'checklist') tt.textContent = 'CHECKLIST'; }
  }
  function v16After() {
    if ((page !== 'checklist' || !document.getElementById('countArea') || !document.querySelector('#countArea .layout-frame')) && document.getElementById('alphaQuick')) quickClose();
    try { navWords(); } catch (e) { /* */ }
    try { helpBtn(); } catch (e) { /* */ }
    try { checklistSteps(); } catch (e) { console.warn(e); }
    try { bajaFilters(); } catch (e) { console.warn(e); }
    try { trailerBox(); } catch (e) { console.warn(e); }
    try { groupAdmin(); } catch (e) { console.warn(e); }
    if (!db.loggedOut && Sync.hasSession && Sync.hasSession()) { if (!G.seen) guidesLoad(); else setTimeout(guideCheck, 300); }
    if (!db.loggedOut && Sync.hasSession && Sync.hasSession()) { kudosLoad(); avatarsLoad(); trailerSync(); try { voiceBtn(); } catch (e) { /* */ } if (st.fmode && (page !== 'checklist' || !curCount() || curCount().id !== st.fmode)) { st.fmode = null; st.fsel = []; const fb = document.getElementById('alphaFBar'); if (fb) fb.remove(); }  try { avatarPaint(); } catch (e) { /* */ } if (page === 'dashboard') setTimeout(finalForOthers, 1200); }
  }

  function afterRender() {
    if (!document.querySelector('.alpha-zhold.full')) document.body.classList.remove('alpha-zfull');
    document.body.classList.toggle('alpha-readonly', isSup());
    if (!db.loggedOut && Sync.hasSession() && !Sync.needsFirstSync()) {
      if (page === 'checklist' && !document.querySelector('#view .alpha-today')) {
        const head = document.querySelector('#view .pagehead');
        if (head) head.insertAdjacentElement('afterend', countTodayStrip());
        if (head && isEval() && !document.querySelector('#view .alpha-progress')) head.insertAdjacentElement('afterend', progressStrip());   // [ALPHA 1.3] avance del checklist
      }
    }
    if (page === 'admin' && st.mplan) {
      const card = [...document.querySelectorAll('#view .card')].find(c => /^IMPORTAR CAT/.test(up((c.querySelector('h3') || {}).textContent || '')));
      if (card && !card.querySelector('.alpha-mplan')) card.insertAdjacentHTML('beforeend', mueblePlanHtml());
    }
    if (page === 'admin' && isAdm() && editorState.layoutId && findLayout(editorState.layoutId)) {
      const ed = [...document.querySelectorAll('#view .card')].find(c => /^EDITOR /.test(up((c.querySelector('h3') || {}).textContent || '')));
      if (ed && !ed.querySelector('.alpha-delmueble')) {
        const ly = findLayout(editorState.layoutId).layout;
        ed.insertAdjacentHTML('beforeend', `<div class="actions alpha-delmueble"><button type="button" class="btn danger" onclick="Alpha.deleteMueble('${esc(ly.id)}')">ELIMINAR ESTE MUEBLE (${esc(up(ly.name))})</button></div>`);
      }
    }
    applyFolds();
    renderBell();
    applyReadOnly();
    try { notiScan(); } catch (e) { /* */ }
    try { applyTheme(); } catch (e) { /* */ }
    v16After();
  }




  /* =============================== ALPHA 1.3 · EVALUACIÓN (checklist cada 15 días) =============================== */
  const isEval = () => isAdm() || isSup();
  const DOW = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
  const fmtDeadline = ms => { const d = new Date(ms); return DOW[d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'); };
  const fmtLastDay = ms => { const d = new Date(Number(ms)); return fmtDeadline(ms) + ' ' + (d.getHours() % 12 || 12) + ':' + String(d.getMinutes()).padStart(2, '0') + (d.getHours() < 12 ? ' A.M.' : ' P.M.'); };   // el plazo vence ese día a esa hora
  const evs = () => (db.evaluations = db.evaluations || {});
  function cyc() { return C.cycles(evs()); }
  const fKey = (cycle, layoutId, pos) => `F|${cycle}|${layoutId}|${pos}`;
  /** Ciclo anterior a uno dado (para saber si una falla se repite). */
  function prevCycleOf(cycle) {
    const k = cyc();
    if (cycle === k.current) return k.last ? k.last.cycle : null;
    const i = k.ended.findIndex(e => e.cycle === cycle);
    return i > 0 ? k.ended[i - 1].cycle : null;
  }
  /** Fallas que ya tenía esa posición en el checklist anterior. */
  function repeatedOf(layoutId, pos, cycle, faults) {
    const prev = prevCycleOf(cycle);
    if (!prev) return [];
    const pf = evs()[fKey(prev, layoutId, pos)];
    const before = (pf && pf.faults) || [];
    return (faults || []).filter(x => before.includes(x));
  }
  /** Avance del checklist en curso: muebles contados desde que empezó. */
  function progress() {
    const k = cyc(), c = cfg();
    const since = k.currentStart || (Date.now() - c.staleDays * 86400000);
    const done = countedSince(since);
    const all = allMuebles().sort((a, b) => cmpAlpha(a.dept, b.dept) || natural(a.name, b.name));
    const byDept = {};
    all.forEach(m => { const d = byDept[m.dept] = byDept[m.dept] || { dept: m.dept, total: 0, done: 0 }; d.total++; if (done[m.id]) d.done++; });
    return { all, done, n: all.filter(m => done[m.id]).length, total: all.length, depts: Object.values(byDept), next: all.find(m => !done[m.id]) || null, since };
  }
  function nextMueble() {
    const pr = progress();
    if (!pr.next) return toast('¡YA CONTASTE TODOS LOS MUEBLES DE ESTE CHECKLIST!');
    const f = findLayout(pr.next.id);
    if (!f) return;
    selectedDept = f.lot.dept; selectedLotId = f.lot.id; selectedLayoutId = pr.next.id;
    if (page !== 'checklist') { go('checklist'); } else render();
    setTimeout(() => { const el = document.getElementById('countArea') || document.getElementById('layoutPicker'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
    toast('SIGUIENTE: ' + pr.next.name + ' · ' + pr.next.lotName);
  }
  function progressStrip() {
    const pr = progress();
    const pct = pr.total ? Math.round(pr.n / pr.total * 100) : 0;
    const el = document.createElement('div');
    el.className = 'card alpha-card alpha-progress alpha-nofold';
    el.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div style="flex:1;min-width:220px"><h3 style="margin:0">CHECKLIST EN CURSO · ${pr.n} DE ${pr.total} MUEBLES CONTADOS</h3>
      <div class="alpha-bar"><span style="width:${pct}%"></span></div>
      <div class="alpha-dept-prog">${pr.depts.map(d => `<span class="${d.done === d.total ? 'ok' : ''}">${esc(d.dept)} ${d.done}/${d.total}</span>`).join('')}</div></div>
      ${pr.next ? `<button type="button" class="btn" onclick="Alpha.nextMueble()">SIGUIENTE SIN CONTAR ›<small>${esc(pr.next.name)}</small></button>` : '<span class="pill green">TODOS CONTADOS ✔</span>'}</div>`;
    return el;
  }
  function faultOf(layoutId, pos, cycle) { const f = evs()[fKey(cycle || cyc().current, layoutId, pos)]; return f && (f.faults || []).length ? f : null; }
  function hasFault(layoutId, pos) { return !!faultOf(layoutId, pos); }
  /** El SUPERVISOR solo guarda fallas y el cierre del checklist (el servidor también lo revisa). */
  function saveEv() { st.supOk = true; try { save(); } finally { st.supOk = false; } }
  function faultCell(layoutId, pos) {
    const f = faultOf(layoutId, pos);
    const txt = f ? f.faults.join(', ') : '';
    if (isEval()) return `<button type="button" class="btn small ${f ? 'alpha-fault-btn on' : 'secondary alpha-fault-btn'}" title="${esc(txt)}" onclick="Alpha.openFault('${esc(layoutId)}',${Number(pos)})">${f ? '⚠ ' + f.faults.length : '⚠ FALLA'}</button>`;
    return f ? `<span class="pill red alpha-fpill" title="${esc(txt)}">⚠ ${esc(txt)}</span>` : '<span class="muted">—</span>';
  }
  function openFault(layoutId, pos, from) {
    if (!isEval()) return toast('SOLO EL ADMINISTRADOR O EL SUPERVISOR MARCAN FALLAS.');
    const f = findLayout(layoutId);
    if (!f) return toast('NO SE ENCONTRÓ ESE MUEBLE.');
    const it = (f.layout.items || []).find(x => Number(x.pos) === Number(pos)) || {};
    const prod = db.products.find(x => up(x.sku) === up(it.sku));
    const cur = faultOf(layoutId, pos);
    st.faultFrom = from || (st.ficha ? 'ficha' : '');
    modal(`<h2>⚠ FALLA O INCONSISTENCIA</h2>
      <div class="muted">${esc(up(f.layout.name))} · POSICIÓN ${Number(pos)} · RESPONSABLE: <strong>${esc(up(f.layout.ownerName || 'SIN RESPONSABLE'))}</strong></div>
      <h3 style="margin-top:10px">${esc(up((prod && prod.name) || it.name || ''))} <small class="muted">${esc(up(it.sku || ''))}</small></h3>
      <div class="alpha-fault-list">${cfg().faults.map(x => `<label class="alpha-fault-opt"><input type="checkbox" data-ro="ok" value="${esc(x)}" ${cur && cur.faults.includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div>
      ${(() => { const prev = prevCycleOf(cyc().current); const pf = prev && evs()[fKey(prev, layoutId, pos)]; return pf && (pf.faults || []).length ? `<div class="notice alpha-warn">⟳ EN EL CHECKLIST ANTERIOR ESTE ARTÍCULO TUVO: <strong>${esc(pf.faults.join(', '))}</strong>. SI LO MARCAS OTRA VEZ QUEDA COMO FALLA REPETIDA.</div>` : ''; })()}
      <div class="field"><label>NOTA (OPCIONAL)</label><input id="faultNote" data-ro="ok" value="${esc(cur ? cur.note || '' : '')}" placeholder="EJ. PRECIO DE $299 Y ES $349"></div>
      <div class="field"><label>FOTO (OPCIONAL, COMO EVIDENCIA)</label>${cur && cur.photo ? `<img class="alpha-fault-photo" src="${esc(Sync.imgSrc(cur.photo))}" alt="FOTO">` : ''}<input id="faultPhoto" data-ro="ok" type="file" accept="image/*" capture="environment"></div>
      <div class="footnote">"SIN SURTIR" NO SE MARCA AQUÍ: SE PONE SOLA SI NO SE BAJA LA MERCANCÍA EN EL PLAZO DESPUÉS DE TERMINAR EL CHECKLIST.</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.saveFault('${esc(layoutId)}',${Number(pos)})">GUARDAR</button>
        ${cur ? `<button type="button" class="btn danger" onclick="Alpha.saveFault('${esc(layoutId)}',${Number(pos)},true)">QUITAR FALLAS</button>` : ''}
        <button type="button" class="btn secondary" onclick="Alpha.faultBack()">CANCELAR</button></div>`);
  }
  function faultBack() {
    const from = st.faultFrom; st.faultFrom = '';
    if (from === 'ficha' && st.ficha) return openFicha(st.ficha);
    close();
  }
  function redrawCount() {
    const area = document.getElementById('countArea');
    const c = area && db.counts.find(x => x.layoutId === selectedLayoutId && up(x.status) !== 'COMPLETADO');
    if (!c) return render();
    const snap = scrollSnap();
    area.style.minHeight = area.offsetHeight + 'px';   // que la página no se encoja mientras se redibuja
    drawCount(c.id);
    area.style.minHeight = '';
    scrollRestore(snap);
  }
  async function saveFault(layoutId, pos, clear) {
    if (!isEval()) return;
    const f = findLayout(layoutId);
    if (!f) return;
    const list = clear ? [] : [...document.querySelectorAll('#alphaModal .alpha-fault-opt input:checked')].map(x => x.value);
    const note = clear ? '' : up((document.getElementById('faultNote') || {}).value || '');
    if (!clear && !list.length) return toast('MARCA AL MENOS UNA FALLA (O CANCELA).');
    const cycle = cyc().current;
    const it = (f.layout.items || []).find(x => Number(x.pos) === Number(pos)) || {};
    const prod = db.products.find(x => up(x.sku) === up(it.sku));
    const prevRec = evs()[fKey(cycle, layoutId, pos)] || {};
    let photo = '';
    if (!clear) { try { photo = await photoData((document.getElementById('faultPhoto') || {}).files ? document.getElementById('faultPhoto').files[0] : null); } catch (e) { return toast('NO SE PUDO LEER LA FOTO.'); } }
    const rep = clear ? [] : repeatedOf(layoutId, pos, cycle, list);
    evs()[fKey(cycle, layoutId, pos)] = { photo: clear ? '' : (photo || prevRec.photo || ''), repeated: rep, kind: 'falla', cycle, layoutId: String(layoutId), mueble: up(f.layout.name), dept: f.lot.dept, lot: f.lot.name, pos: Number(pos),
      sku: up(it.sku || ''), name: up((prod && prod.name) || it.name || ''), faults: list, note, owner: f.layout.owner || '', ownerName: up(f.layout.ownerName || ''),
      by: up(db.user), at: new Date().toISOString() };
    saveEv();
    toast(clear ? 'FALLAS QUITADAS.' : `FALLA GUARDADA (${list.length})${rep.length ? ' · ⟳ REPETIDA: ' + rep.join(', ') : ''} · ${up(f.layout.ownerName || 'SIN RESPONSABLE')}.`);
    const from = st.faultFrom; st.faultFrom = '';
    if (from === 'ficha' && st.ficha) { openFicha(st.ficha); return; }
    close();
    if (page === 'checklist') redrawCount(); else render();   // en Inventarios se redibuja la lista sin brincar
  }
  function fPills(f) {
    if (!f) return '';
    const rep = f.repeated || [];
    return `<span class="pill red alpha-fpill">${esc(f.faults.join(', '))}</span>${rep.length ? ` <span class="pill black alpha-fpill" title="TAMBIÉN EN EL CHECKLIST ANTERIOR">⟳ REPETIDA</span>` : ''}${f.photo ? ` <button type="button" class="btn small secondary" data-ro="ok" onclick="Alpha.showPhoto('${esc(f.cycle)}','${esc(f.layoutId)}',${Number(f.pos)})">📷</button>` : ''}`;
  }
  function showPhoto(cycle, layoutId, pos) {
    const f = evs()[fKey(cycle, layoutId, pos)];
    if (!f || !f.photo) return;
    st.photoBack = st.ficha || '';
    modal(`<h2>📷 ${esc(f.mueble || '')} · POS. ${Number(pos)}</h2><div class="muted">${esc(f.name || f.sku || '')} · ${esc(f.faults.join(', '))} · ${esc(f.by || '')} ${esc(fmtDay(f.at))}</div>
      <img class="alpha-fault-photo big" src="${esc(Sync.imgSrc(f.photo))}" alt="FOTO"><div class="actions"><button type="button" class="btn secondary" onclick="Alpha.photoClose()">CERRAR</button></div>`);
  }
  function photoClose() { const b = st.photoBack; st.photoBack = ''; if (b) openFicha(b); else close(); }
  function fichaFaults(m) {
    const cycle = cyc().current;
    const rows = (m.items || []).slice().sort((a, b) => Number(a.pos) - Number(b.pos)).filter(it => it.sku && !/^PENDIENTE-/.test(up(it.sku)));
    const marked = rows.filter(it => faultOf(m.id, it.pos, cycle));
    if (!isEval()) return marked.length ? `<div class="tablewrap"><table><thead><tr><th>POS.</th><th>ARTÍCULO</th><th>FALLAS</th></tr></thead><tbody>${marked.map(it => { const f = faultOf(m.id, it.pos, cycle); return `<tr><td>${it.pos}</td><td>${esc(up(f.name || it.name || it.sku))}</td><td>${fPills(f)}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">SIN FALLAS EN ESTE CHECKLIST.</div>';
    return `<div class="muted">TOCA ⚠ EN EL ARTÍCULO CON FALLA. LE CUENTA A ${esc(m.ownerName || 'SIN RESPONSABLE')}.</div>
      <div class="tablewrap"><table><thead><tr><th>POS.</th><th>ARTÍCULO</th><th>FALLA</th></tr></thead><tbody>${rows.map(it => { const p = db.products.find(x => up(x.sku) === up(it.sku)); const f = faultOf(m.id, it.pos, cycle);
        return `<tr><td>${it.pos}</td><td>${esc(up((p && p.name) || it.name || it.sku))}${f && f.note ? `<br><small>${esc(f.note)}</small>` : ''}</td><td>${faultCell(m.id, it.pos)}${f ? ` <small>${esc(f.faults.join(', '))}</small>${(f.repeated || []).length ? ' <span class="pill black alpha-fpill">⟳ REPETIDA</span>' : ''}${f.photo ? ` <button type="button" class="btn small secondary" data-ro="ok" onclick="Alpha.showPhoto('${esc(f.cycle)}','${esc(f.layoutId)}',${Number(f.pos)})">📷</button>` : ''}` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
  }

  /* -------------------------------- terminar checklist y surtido -------------------------------- */
  function countedSince(ms) {
    const done = {};
    (db.counts || []).forEach(c => { if (c && up(c.status) === 'COMPLETADO' && (Date.parse(c.closed || c.created || '') || 0) >= ms) done[String(c.layoutId)] = true; });
    return done;
  }
  function finishChecklist() {
    if (!isEval()) return toast('SOLO EL ADMINISTRADOR O EL SUPERVISOR.');
    const k = cyc(), c = cfg();
    const now = Date.now();
    const pend = C.pendingSurtido(db.lots, db.products);
    const dl = C.deadlineOf(now, c.surtidoDays);
    const faults = C.faultsOf(evs(), k.current);
    const ms = allMuebles(), pr = progress(), counted = pr.n;
    const gen = openGeneral(), gPend = genPendingDepts(gen);
    const genTxt = gen ? (gPend.length ? `\n\n⚠ INVENTARIO GENERAL: ${gPend.length} DEPARTAMENTO(S) SIN AUTORIZAR (${gPend.join(', ')}). SI SIGUES, SE CIERRA Y SUS DIFERENCIAS NO SE APLICAN.` : '\n\nINVENTARIO GENERAL: TODOS LOS DEPARTAMENTOS AUTORIZADOS. SE CIERRA.') + (isAdm() ? '' : '\n(EL ADMINISTRADOR LO CIERRA EN INVENTARIOS.)') : '';
    if (!confirm(`¿TERMINASTE EL CHECKLIST?\n\nMUEBLES CONTADOS EN ESTE CHECKLIST: ${counted} DE ${ms.length}${counted < ms.length ? ' (FALTAN ' + (ms.length - counted) + ')' : ''}\nFALLAS MARCADAS: ${faults.length} ARTÍCULO(S)\nPOR SURTIR: ${pend.length} ARTÍCULO(S)\n\nTIENEN HASTA EL ${fmtLastDay(dl)} PARA BAJARLOS. A ESA HORA, LO QUE NO SE HAYA BAJADO SE MARCA "SIN SURTIR" A SU RESPONSABLE.\nLAS FALLAS NUEVAS QUE MARQUES DESPUÉS CUENTAN PARA EL SIGUIENTE CHECKLIST.${genTxt}`)) return;
    if (gen && isAdm()) {
      gen.status = 'CERRADO'; gen.closedAt = new Date().toISOString(); gen.closedBy = up(db.user); gen.pendingAtClose = gPend;
      gen.items.forEach(it => { it.lockedBy = ''; });
      db.moves.push({ id: Date.now() + 2, type: 'INVENTARIO GENERAL CERRADO', detail: `${gen.date} · AL TERMINAR EL CHECKLIST${gPend.length ? ' · SIN AUTORIZAR: ' + gPend.join(', ') : ''}`, at: new Date().toISOString(), user: up(db.user) });
      save();
    }
    evs()['CL|' + k.current] = { kind: 'checklist', cycle: k.current, start: k.currentStart ? new Date(k.currentStart).toISOString() : '', end: new Date(now).toISOString(),
      deadline: dl, surtidoDays: c.surtidoDays, by: up(db.user), counted, muebles: ms.length, faults: faults.length, pending: pend };
    saveEv(); render();
    toast(`CHECKLIST TERMINADO · ${pend.length} ARTÍCULO(S) POR SURTIR HASTA EL ${fmtLastDay(dl)}`);
  }
  /** Al vencer el plazo, el servidor revisa el kardex y deja fijas las faltas SIN SURTIR. */
  async function autoCloseSurtido(force) {
    if (!isEval() || !navigator.onLine || st.closing) return;
    const due = cyc().ended.filter(e => !e.result && Number(e.deadline) <= Date.now());
    if (!due.length) return;
    if (!force && st.closeTried && Date.now() - st.closeTried < 600000) return;
    st.closing = true; st.closeTried = Date.now();
    try { if (Sync.hasPendingWork()) await Sync.syncNow(); const r = await call('team.surtido'); if (r.closed) { await Sync.syncNow(); toast('PLAZO DE SURTIDO CERRADO: YA SE VEN LAS FALLAS "SIN SURTIR".'); } }
    catch (e) { /* se reintenta después */ }
    st.closing = false; render();
  }
  function surtidoStatus() {
    const k = cyc(), l = k.last;
    if (!l || l.result) return null;
    const P = C.bySku(db.products);
    const still = (l.pending || []).filter(x => { const p = P[up(x.sku)]; return p && C.light(p) === 'red'; });
    return { rec: l, still, due: Number(l.deadline) <= Date.now() };
  }

  /* ------------------------------------- página EVALUACIÓN ------------------------------------- */
  function cycleLabel(id) {
    const r = evs()['CL|' + id];
    if (!r) return 'CHECKLIST EN CURSO';
    return 'CHECKLIST TERMINADO EL ' + fmtDay(r.end);
  }
  function evaluationView() {
    setTimeout(() => autoCloseSurtido(false), 0);
    if (isAdm() && !(db.users || []).length && navigator.onLine && !st.usersAsked) { st.usersAsked = true; setTimeout(() => loadUsers(), 0); }
    const k = cyc(), c = cfg(), u = me();
    const sel = st.evCycle && (st.evCycle === k.current || evs()['CL|' + st.evCycle]) ? st.evCycle : k.current;
    const ms = allMuebles();
    const pr = progress(), counted = pr.n;
    const curFaults = C.faultsOf(evs(), k.current);
    const ss = surtidoStatus();
    let html = head('EVALUACIÓN', 'FALLAS QUE SE MARCAN AL CONTAR, SURTIDO DESPUÉS DEL CHECKLIST Y PUNTAJE DE CADA RESPONSABLE. EL CHECKLIST SE HACE CADA 15 DÍAS.');
    // 1. checklist en curso
    const mineF = curFaults.filter(f => !isEval() && u && f.owner === u.id);
    html += `<div class="card alpha-card alpha-nofold"><h3>CHECKLIST EN CURSO ${k.currentStart ? '<small class="muted">· DESDE EL ' + esc(fmtDay(new Date(k.currentStart).toISOString())) + '</small>' : ''}</h3>
      <div class="metrics alpha-ev-metrics">
        <div class="card"><div class="metric">${counted}<small>/${ms.length}</small></div><div class="muted">MUEBLES CONTADOS EN ESTE CHECKLIST</div></div>
        <div class="card"><div class="metric">${isEval() ? curFaults.length : mineF.length}</div><div class="muted">${isEval() ? 'ARTÍCULOS CON FALLA MARCADA' : 'FALLAS EN TUS MUEBLES'}</div></div>
        <div class="card"><div class="metric">${C.pendingSurtido(db.lots, db.products).filter(x => isEval() || (u && x.owner === u.id)).length}</div><div class="muted">ARTÍCULOS EN ROJO (POR BAJAR)</div></div>
      </div>
      <div class="alpha-bar"><span style="width:${ms.length ? Math.round(counted / ms.length * 100) : 0}%"></span></div>
      ${isEval() ? `<div class="actions"><button type="button" class="btn" onclick="Alpha.finishChecklist()">✔ TERMINÉ EL CHECKLIST</button>${pr.next ? `<button type="button" class="btn secondary" onclick="Alpha.nextMueble()">SIGUIENTE SIN CONTAR › ${esc(pr.next.name)}</button>` : ''}</div>
      <div class="footnote">PÚLSALO CUANDO ACABES DE CONTAR TODOS LOS MUEBLES. SI LO PULSAS EL MIÉRCOLES, TIENEN HASTA EL DOMINGO 8:00 A.M. (${c.surtidoDays} DÍAS) PARA BAJAR LO QUE QUEDÓ EN ROJO; LO QUE NO SE BAJE SE MARCA "SIN SURTIR" A SU RESPONSABLE.</div>` : '<div class="footnote">LAS FALLAS LAS MARCA EL ADMINISTRADOR O EL SUPERVISOR MIENTRAS CUENTA. AQUÍ VES LAS TUYAS.</div>'}
      ${ss ? (() => { const mine = ss.still.filter(x => isEval() || (u && x.owner === u.id)); const byO = {}; mine.forEach(x => { (byO[x.ownerName || 'SIN RESPONSABLE'] = byO[x.ownerName || 'SIN RESPONSABLE'] || []).push(x); });
        return `<div class="notice ${ss.due ? 'alpha-warn' : ''}"><strong>PLAZO PARA SURTIR: HASTA EL ${esc(fmtLastDay(ss.rec.deadline))}</strong> (CHECKLIST TERMINADO EL ${esc(fmtDay(ss.rec.end))}). ${mine.length} DE ${(ss.rec.pending || []).filter(x => isEval() || (u && x.owner === u.id)).length} ARTÍCULO(S) SIGUEN EN ROJO.${ss.due ? ' EL PLAZO YA VENCIÓ: SE CIERRA AL CONECTARSE.' : ''}</div>
        ${mine.length ? `<details class="alpha-nolay"><summary>VER QUÉ FALTA BAJAR (${mine.length})</summary>${Object.keys(byO).sort().map(n => `<h4>${esc(n)} (${byO[n].length})</h4><div class="tablewrap"><table><thead><tr><th>MUEBLE</th><th>POS.</th><th>SKU</th><th>ARTÍCULO</th><th>A BAJAR</th></tr></thead><tbody>${byO[n].map(x => `<tr><td>${esc(x.mueble)}</td><td>${esc(String(x.pos))}</td><td>${esc(x.sku)}</td><td>${esc(x.name)}</td><td>${x.qty}</td></tr>`).join('')}</tbody></table></div>`).join('')}</details>` : ''}`; })() : ''}
    </div>`;
    // 2. puntaje
    const opts = [[k.current, 'CHECKLIST EN CURSO']].concat(k.ended.slice().reverse().map(e => [e.cycle, cycleLabel(e.cycle) + (e.result ? '' : ' (PLAZO EN CURSO)')]));
    let scores = C.cycleScores(data(), sel, Date.now());
    if (!isEval()) scores = scores.filter(x => u && x.userId === u.id);
    const rec = evs()['CL|' + sel];
    html += `<div class="card alpha-card"><h3>PUNTAJE POR RESPONSABLE</h3>
      <div class="formrow"><div class="field"><label>CHECKLIST</label><select onchange="Alpha.evSet('evCycle',this.value)">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === sel ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div></div>
      ${rec && !rec.result ? '<div class="notice">"SIN SURTIR" TODAVÍA NO CUENTA: SE AGREGA AL VENCER EL PLAZO.</div>' : ''}
      ${scores.length ? `<div class="tablewrap"><table><thead><tr><th>#</th><th>RESPONSABLE</th><th>MUEBLES</th><th>POSICIONES</th><th>CON FALLA</th><th>DE ELLAS SIN SURTIR</th><th>PUNTAJE</th></tr></thead><tbody>${scores.map((x, i) => `<tr><td>${i + 1}</td><td><strong>${esc(x.name)}</strong></td><td>${x.muebles}</td><td>${x.positions}</td><td>${x.faulted}</td><td>${x.sinSurtir}</td><td><span class="alpha-score">${x.total}</span></td></tr>`).join('')}</tbody></table></div>
        ${scores.map(x => `<details class="alpha-nolay"><summary>${esc(x.name)}: ${x.detail.length} ARTÍCULO(S) CON FALLA EN ${x.perMueble.filter(m => m.faulted).length} DE ${x.muebles} MUEBLE(S)</summary>
          <div class="tablewrap"><table><thead><tr><th>MUEBLE</th><th>POSICIONES</th><th>CON FALLA</th><th>PUNTAJE DEL MUEBLE</th></tr></thead><tbody>${x.perMueble.slice().sort((a, b) => a.pOk - b.pOk || cmpAlpha(a.mueble, b.mueble)).map(m => `<tr><td>${esc(m.mueble)}</td><td>${m.positions}</td><td>${m.faulted}</td><td><span class="alpha-score ${m.faulted ? '' : 'ok'}">${m.pOk}</span></td></tr>`).join('')}</tbody></table></div>
          ${x.detail.length ? `<div class="tablewrap" style="margin-top:6px"><table><thead><tr><th>MUEBLE</th><th>POS.</th><th>ARTÍCULO</th><th>FALLAS</th></tr></thead><tbody>${x.detail.map(d => { const fr = evs()[fKey(sel, d.layoutId, d.pos)]; return `<tr><td>${esc(d.mueble)}</td><td>${esc(String(d.pos))}</td><td>${esc(d.name || d.sku)}</td><td><span class="pill red alpha-fpill">${esc(d.faults.join(', '))}</span>${fr && (fr.repeated || []).length ? ' <span class="pill black alpha-fpill">⟳ REPETIDA</span>' : ''}</td></tr>`; }).join('')}</tbody></table></div>` : ''}</details>`).join('')}`
        : `<div class="empty">${isEval() ? 'AÚN NO HAY RESPONSABLES ASIGNADOS A LOS MUEBLES.' : 'TODAVÍA NO TIENES MUEBLES ASIGNADOS.'}</div>`}
      <div class="footnote">PUNTAJE 0–100 = % DE LAS POSICIONES DE SUS MUEBLES SIN FALLA. UNA POSICIÓN CON UNA O VARIAS FALLAS (O SIN SURTIR) CUENTA UNA VEZ. EJ.: 18 POSICIONES Y 2 CON FALLA = 89. ABRE CADA NOMBRE PARA VER EL PUNTAJE DE CADA MUEBLE.</div></div>`;
    // 3. fallas marcadas
    if (isEval()) {
      const all = C.faultsOf(evs(), sel).sort((a, b) => cmpAlpha(a.ownerName, b.ownerName) || cmpAlpha(a.mueble, b.mueble) || a.pos - b.pos);
      const owners = [...new Set(all.map(f => f.ownerName || 'SIN RESPONSABLE'))].sort();
      const fo = st.evOwner && owners.includes(st.evOwner) ? st.evOwner : '';
      const list = all.filter(f => !fo || (f.ownerName || 'SIN RESPONSABLE') === fo);
      const nRep = all.filter(f => (f.repeated || []).length).length;
      html += `<div class="card alpha-card"><h3>FALLAS MARCADAS (${all.length})${nRep ? ` <small class="muted">· ${nRep} REPETIDA(S)</small>` : ''}</h3>
        <div class="formrow"><div class="field"><label>RESPONSABLE</label><select onchange="Alpha.evSet('evOwner',this.value)"><option value="">TODOS</option>${owners.map(o => `<option ${o === fo ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div></div>
        ${list.length ? `<div class="tablewrap"><table><thead><tr><th>RESPONSABLE</th><th>MUEBLE</th><th>POS.</th><th>ARTÍCULO</th><th>FALLAS</th><th>MARCÓ</th><th></th></tr></thead><tbody>${list.map(f => `<tr><td>${esc(f.ownerName || 'SIN RESPONSABLE')}</td><td>${esc(f.mueble)}</td><td>${f.pos}</td><td>${esc(f.name || f.sku)}${f.note ? `<br><small>${esc(f.note)}</small>` : ''}</td><td>${fPills(f)}</td><td><small>${esc(f.by)} · ${esc(fmtDay(f.at))}</small></td>
          <td>${sel === k.current ? `<button type="button" class="btn small secondary" onclick="Alpha.openFault('${esc(f.layoutId)}',${f.pos},'eval')">EDITAR</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN FALLAS MARCADAS EN ESTE CHECKLIST. SE MARCAN CON ⚠ FALLA MIENTRAS CUENTAS EN CHECKLIST, O DESDE LA FICHA DEL MUEBLE.</div>'}</div>`;
    }
    // 4. responsables
    if (isAdm()) html += ownersCard();
    // 5. ajustes
    if (isAdm()) {
      html += `<div class="card alpha-card"><h3>AJUSTES DE EVALUACIÓN</h3>
        <div class="formrow">
          <div class="field"><label>VERDE HASTA (DÍAS SIN CONTAR)</label><input type="number" min="0" id="cfgWarn" value="${c.warnDays}"></div>
          <div class="field"><label>ATRASADO DESPUÉS DE (DÍAS)</label><input type="number" min="1" id="cfgStale" value="${c.staleDays}"></div>
          <div class="field"><label>DÍAS PARA SURTIR (VENCE ESE DÍA A LAS 8:00 A.M.)</label><input type="number" min="1" max="30" id="cfgSurt" value="${c.surtidoDays}"></div>
        </div>
        <h4>LISTA DE FALLAS</h4>
        <div class="alpha-fault-edit">${c.faults.map((x, i) => `<div class="row"><input id="fl-${i}" value="${esc(x)}"><button type="button" class="btn small danger" onclick="Alpha.faultListDel(${i})">QUITAR</button></div>`).join('')}
          <div class="row"><input id="flNew" placeholder="NUEVA FALLA (EJ. SUCIO)"><button type="button" class="btn small secondary" onclick="Alpha.faultListAdd()">AGREGAR</button></div></div>
        <div class="footnote">"SIN SURTIR" SIEMPRE EXISTE Y ES AUTOMÁTICA. SI RENOMBRAS UNA FALLA, LAS YA MARCADAS CONSERVAN SU NOMBRE ANTERIOR.</div>
        <button type="button" class="btn" onclick="Alpha.saveEvCfg()">GUARDAR AJUSTES</button></div>`;
    }
    return html;
  }
  function evSet(k, v) { st[k] = v; render(); }
  function readFaultList() {
    const out = [];
    for (let i = 0; document.getElementById('fl-' + i); i++) { const v = up(document.getElementById('fl-' + i).value); if (v) out.push(v); }
    return out;
  }
  function putSettings(extra) { db.alphaSettings = C.config(Object.assign({}, db.alphaSettings || {}, extra)); save(); render(); }
  function faultListAdd() {
    const v = up((document.getElementById('flNew') || {}).value || '');
    if (!v) return toast('ESCRIBE EL NOMBRE DE LA FALLA.');
    if (v === C.SIN_SURTIR) return toast('"SIN SURTIR" YA ES AUTOMÁTICA.');
    const l = readFaultList(); if (l.includes(v)) return toast('ESA FALLA YA EXISTE.');
    putSettings({ faults: l.concat([v]), faultsV162: true }); toast('FALLA AGREGADA: ' + v);
  }
  function faultListDel(i) { const l = readFaultList(); const x = l.splice(i, 1)[0]; putSettings({ faults: l, faultsV162: true }); toast('FALLA QUITADA: ' + x); }
  function saveEvCfg() {
    if (!isAdm()) return;
    const v = id => Number(document.getElementById(id).value);
    const n = { warnDays: v('cfgWarn'), staleDays: v('cfgStale'), surtidoDays: v('cfgSurt'), faults: readFaultList(), faultsV162: true };
    if ([n.warnDays, n.staleDays, n.surtidoDays].some(x => !Number.isFinite(x) || x < 0)) return toast('REVISA LOS NÚMEROS.');
    if (n.warnDays > n.staleDays) return toast('"VERDE HASTA" NO PUEDE SER MAYOR QUE "ATRASADO DESPUÉS DE".');
    if (!n.faults.length) return toast('DEJA AL MENOS UNA FALLA EN LA LISTA.');
    putSettings(n); toast('AJUSTES GUARDADOS PARA TODOS LOS USUARIOS.');
  }
  function ownersCard() {
    const users = (db.users || []).filter(u => u.active !== false && u.role !== 'SUPERVISOR');
    const all = allMuebles().sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lotName, b.lotName) || cmpAlpha(a.name, b.name));
    const depts = [...new Set(all.map(m => m.dept))].sort(cmpAlpha);
    const dept = depts.includes(st.ownDept) ? st.ownDept : '';
    const lots = [...new Set(all.filter(m => !dept || m.dept === dept).map(m => m.lotName))].sort(cmpAlpha);
    const lot = lots.includes(st.ownLot) ? st.ownLot : '';
    const ms = all.filter(m => (!dept || m.dept === dept) && (!lot || m.lotName === lot) && (!st.ownFree || !m.owner));
    return `<div class="card alpha-card"><h3>RESPONSABLE POR MUEBLE (<span id="ownCount">${all.filter(m => m.owner).length}</span> DE ${all.length} ASIGNADOS) ${users.length ? '' : '<button type="button" class="btn small secondary" onclick="loadUsers()">CARGAR USUARIOS</button>'}</h3>
      <div class="formrow">
        <div class="field"><label>1. DEPARTAMENTO</label><select id="ownDeptSel" onchange="Alpha.evSet('ownDept',this.value);Alpha.evSet('ownLot','')"><option value="">TODOS</option>${depts.map(d => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field"><label>2. LOTE</label><select id="ownLotSel" onchange="Alpha.evSet('ownLot',this.value)"><option value="">TODOS</option>${lots.map(l => `<option ${l === lot ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label>MOSTRAR</label><select onchange="Alpha.evSet('ownFree',this.value==='1')"><option value="0">TODOS LOS MUEBLES</option><option value="1" ${st.ownFree ? 'selected' : ''}>SOLO SIN RESPONSABLE</option></select></div>
      </div>
      <div class="alpha-owners">${ms.map(m => `<div class="alpha-owner-row"><div><strong>${esc(m.name)}</strong><small>${esc(m.dept)} · ${esc(m.lotName)} · ${m.items.length} POS.</small></div>
        <select onchange="Alpha.setOwner('${esc(m.id)}',this.value,true)"><option value="">SIN RESPONSABLE</option>${users.map(u => `<option value="${esc(u.id)}" ${u.id === m.owner ? 'selected' : ''}>${esc(u.fullName)}</option>`).join('')}${m.owner && !users.some(u => u.id === m.owner) ? `<option value="${esc(m.owner)}" selected>${esc(m.ownerName)}</option>` : ''}</select>
        <button type="button" class="btn small secondary" onclick="Alpha.openFicha('${esc(m.id)}')">FICHA</button></div>`).join('') || '<div class="empty">NO HAY MUEBLES CON ESE FILTRO.</div>'}</div>
      <div class="footnote">AL ELEGIR UN RESPONSABLE SE GUARDA AL MOMENTO Y LA LISTA SE QUEDA DONDE ESTÁS.</div></div>`;
  }


  /* ------------------ ALPHA 1.4 · buscadores sin recargar la pantalla ------------------ */
  let softTimer = null;
  /** Programa un redibujo "suave": solo cambia lo que está alrededor del buscador; el buscador no se toca. */
  function softRefresh(ms) {
    clearTimeout(softTimer);
    softTimer = setTimeout(doSoft, ms == null ? 280 : ms);
  }
  /** Pone el contenido nuevo alrededor del buscador sin quitar el buscador (así no se cierra el teclado). */
  function mergeKeep(live, fresh, keep, twin) {
    const a = [...live.childNodes], b = [...fresh.childNodes];
    const k = a.findIndex(n => n === keep || (n.contains && n.contains(keep)));
    const j = b.findIndex(n => n === twin || (n.contains && n.contains(twin)));
    if (k < 0 || j < 0) return false;
    const mine = a[k], theirs = b[j];
    if (mine !== keep && mine.nodeName !== theirs.nodeName) return false;
    a.forEach((n, i) => { if (i !== k) n.remove(); });
    b.slice(0, j).forEach(n => live.insertBefore(n, mine));
    let ref = mine.nextSibling;
    b.slice(j + 1).forEach(n => live.insertBefore(n, ref));
    if (mine === keep) {
      [...theirs.attributes].forEach(at => { if (at.name !== 'value' && keep.getAttribute(at.name) !== at.value) keep.setAttribute(at.name, at.value); });
      return true;
    }
    [...theirs.attributes].forEach(at => { if (mine.getAttribute(at.name) !== at.value) mine.setAttribute(at.name, at.value); });
    return mergeKeep(mine, theirs, keep, twin);
  }
  function doSoft() {
    const live = document.getElementById('view');
    const act = document.activeElement;
    const key = act && live && live.contains(act) ? act.getAttribute('oninput') : null;
    if (!key) { render(); return; }
    const caret = [act.selectionStart, act.selectionEnd];
    const tmp = document.createElement('div');
    tmp.style.display = 'none';
    live.id = 'viewLive';
    live.parentNode.insertBefore(tmp, live);
    tmp.id = 'view';
    st.soft = true;
    try { render(); } finally { st.soft = false; tmp.id = ''; live.id = 'view'; tmp.remove(); }
    const twin = [...tmp.querySelectorAll('input,textarea')].find(e => e.getAttribute('oninput') === key);
    if (twin && mergeKeep(live, tmp, act, twin)) { applyFolds(); applyReadOnly(); return; }
    // Plan B: redibujo completo y regresar el cursor al buscador.
    render();
    const again = [...document.querySelectorAll('#view input,#view textarea')].find(e => e.getAttribute('oninput') === key);
    if (again) { again.focus(); try { again.setSelectionRange(caret[0], caret[1]); } catch (e) { /* */ } }
  }
  function wrapSearchSetters() {
    [['setWhFilter', () => whFilters], ['setResupplyFilter', () => resupplyFilters], ['setInvFilter', () => invFilters], ['setReportFilter', () => reportFilters], ['setCatalogFilter', () => catalogFilters]].forEach(([name, obj]) => {
      const orig = window[name];
      if (typeof orig !== 'function') return;
      window[name] = function (key, val) {
        if (key !== 'search') return orig.apply(this, arguments);
        obj()[key] = up(val);
        softRefresh();
      };
    });
  }
  function checklistSearchInput(v) { checklistSearch = up(v); softRefresh(); }

  /* --------------------------- sin brincos: conservar el lugar al redibujar --------------------------- */
  function scrollSnap() {
    const main = document.querySelector('.main');
    const boxes = [...document.querySelectorAll('#view .tablewrap, #view .scrollbox, #view .alpha-owners')].map(e => [e.scrollTop, e.scrollLeft]);
    return { page, y: window.scrollY, m: main ? main.scrollTop : 0, boxes };
  }
  function scrollRestore(s) {
    if (!s || s.page !== page) return;
    const main = document.querySelector('.main');
    if (main) main.scrollTop = s.m;
    window.scrollTo(0, s.y);
    const els = [...document.querySelectorAll('#view .tablewrap, #view .scrollbox, #view .alpha-owners')];
    if (els.length === s.boxes.length) els.forEach((e, i) => { e.scrollTop = s.boxes[i][0]; e.scrollLeft = s.boxes[i][1]; });
  }


  /* ---------------------- ALPHA 1.3.1 · fallas en la lista y códigos sin 0 ---------------------- */
  /** Posiciones de muebles donde está un artículo (con o sin 0). */
  function spotsOf(sku, dept) {
    const k = up(sku), z = C.zeroKey(k), out = [];
    allMuebles().filter(m => !dept || m.dept === up(dept)).forEach(m => (m.items || []).forEach(it => {
      const c = up(it.sku);
      if (c === k || (C.zeroKey(c) === z && !db.products.some(q => up(q.sku) === c && c !== k))) out.push({ m, pos: Number(it.pos) });
    }));
    return out;
  }
  function listFaultCell(sku, dept) {
    const sp = spotsOf(sku, dept);
    if (!sp.length) return '';
    const fs = sp.map(x => faultOf(x.m.id, x.pos)).filter(Boolean);
    const all = [...new Set([].concat(...fs.map(f => f.faults)))];
    const pills = all.length ? `<br><span class="pill red alpha-fpill">⚠ ${esc(all.join(', '))}</span>${fs.some(f => (f.repeated || []).length) ? ' <span class="pill black alpha-fpill">⟳ REPETIDA</span>' : ''}` : '';
    const btn = isEval() ? ` <button type="button" class="btn small ${all.length ? 'alpha-fault-btn on' : 'secondary alpha-fault-btn'}" onclick="Alpha.faultFromList('${esc(up(sku))}','${esc(up(dept || ''))}')">${all.length ? '⚠ ' + fs.length : '⚠ FALLA'}</button>` : '';
    return pills || btn ? `<span class="alpha-list-fault">${pills}${pills ? '' : '<br>'}${btn}</span>` : '';
  }
  function faultFromList(sku, dept) {
    const sp = spotsOf(sku, dept);
    if (!sp.length) return toast('ESTE ARTÍCULO NO ESTÁ EN NINGÚN MUEBLE: LA FALLA SE MARCA EN EL MUEBLE (LE CUENTA A SU RESPONSABLE).');
    if (sp.length === 1) return openFault(sp[0].m.id, sp[0].pos, 'list');
    modal(`<h2>¿EN QUÉ MUEBLE?</h2><div class="muted">${esc(sku)} ESTÁ EN ${sp.length} POSICIONES.</div>
      <div class="alpha-fault-list">${sp.map(x => `<button type="button" class="btn secondary" onclick="Alpha.openFault('${esc(x.m.id)}',${x.pos},'list')">${esc(x.m.name)} · POS. ${x.pos} · ${esc(x.m.ownerName || 'SIN RESPONSABLE')}${faultOf(x.m.id, x.pos) ? ' · ⚠' : ''}</button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.close()">CANCELAR</button></div>`);
  }
  /** Códigos del mueble que no están en el catálogo tal cual pero sí sin 0. */
  function zeroMismatch(m) {
    const have = new Set((db.products || []).map(p => up(p.sku)));
    const idx = C.skuIndex(db.products);
    return (m.items || []).filter(it => { const c = up(it.sku); if (!c || /^PENDIENTE-/.test(c) || have.has(c)) return false; const r = C.resolveSku(c, idx); return !!r.sku; });
  }
  async function zeroFix(apply) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR.');
    if (!online('CORREGIR CÓDIGOS NECESITA INTERNET.')) return;
    try {
      if (Sync.hasPendingWork()) await Sync.syncNow();
      if (!apply) { st.zero = { loading: true }; render(); st.zero = await call('catalog.zeroFix', { apply: false }); render(); return; }
      const n = (st.zero && st.zero.rows || []).length;
      if (!confirm(`¿CORREGIR ${n} CÓDIGO(S)?\n\nCADA ARTÍCULO PASA AL CÓDIGO CON 0 QUE TIENE EL MUEBLE, CON SUS PIEZAS DE PISO Y BODEGA. EL CÓDIGO SIN 0 SE DESACTIVA (NO SE BORRA) Y QUEDA EN EL KARDEX. LOS CONTEOS E INVENTARIOS ABIERTOS TAMBIÉN SE CORRIGEN.`)) return;
      const r = await call('catalog.zeroFix', { apply: true });
      await Sync.syncNow();
      st.zero = { done: r.message, rows: [] }; toast(r.message);
    } catch (e) { st.zero = null; toast(e.message || 'NO SE PUDO.'); }
    render();
  }
  function zeroBlock() {
    const z = st.zero;
    if (!z) return '';
    if (z.loading) return '<div class="empty">REVISANDO…</div>';
    if (z.done) return `<div class="notice">${esc(z.done)}</div>`;
    if (!z.rows.length) return '<div class="notice">TODOS LOS CÓDIGOS DE LOS MUEBLES COINCIDEN CON EL CATÁLOGO.</div>';
    return `<div class="notice alpha-warn">${z.rows.length} ARTÍCULO(S) DEL CATÁLOGO PERDIERON SU 0 (EL MUEBLE TIENE EL CÓDIGO BUENO).</div>
      <div class="tablewrap"><table><thead><tr><th>CÓDIGO ACTUAL (SIN 0)</th><th>PASA A</th><th>ARTÍCULO</th><th>PISO</th><th>BODEGA</th><th>MUEBLE(S)</th></tr></thead><tbody>${z.rows.map(r => `<tr><td>${esc(r.wrong)}</td><td><strong>${esc(r.right)}</strong></td><td>${esc(r.name)}</td><td>${r.floor}</td><td>${r.warehouse}</td><td>${esc(r.muebles.join(', '))}</td></tr>`).join('')}</tbody></table></div>
      <button type="button" class="btn" onclick="Alpha.zeroFix(true)">CORREGIR ${z.rows.length} CÓDIGO(S)</button>`;
  }


  /* ---------------------- ALPHA 1.3.2 · revisar catálogo ---------------------- */
  async function auditCatalog(apply) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR.');
    if (!online('REVISAR EL CATÁLOGO NECESITA INTERNET.')) return;
    try {
      if (Sync.hasPendingWork()) await Sync.syncNow();
      if (!apply) { st.audit = { loading: true }; render(); st.audit = await call('catalog.audit', { apply: false }); render(); return; }
      const n = (st.audit && st.audit.rows || []).filter(r => r.target).length;
      if (!confirm(`¿CORREGIR ${n} ARTÍCULO(S)?\n\nCADA CÓDIGO NO VÁLIDO PASA AL ARTÍCULO CORRECTO CON SUS PIEZAS. EL CÓDIGO MALO SE DESACTIVA (NO SE BORRA) Y QUEDA EN EL KARDEX. LOS MUEBLES, CONTEOS E INVENTARIOS ABIERTOS TAMBIÉN SE CORRIGEN.`)) return;
      const r = await call('catalog.audit', { apply: true });
      await Sync.syncNow();
      st.audit = { done: r.message, rows: [], dupKeys: r.dupKeys || [] }; toast(r.message);
    } catch (e) { st.audit = null; toast(e.message || 'NO SE PUDO.'); }
    render();
  }
  function auditBlock() {
    const a = st.audit;
    if (!a) return '';
    if (a.loading) return '<div class="empty">REVISANDO…</div>';
    const dup = (a.dupKeys || []).length ? `<div class="notice alpha-warn">${a.dupKeys.length} CÓDIGO(S) ESTÁN EN DOS FILAS DE LA HOJA PRODUCTOS: ${esc(a.dupKeys.slice(0, 12).join(', '))}${a.dupKeys.length > 12 ? '…' : ''}. LA APP USA LA ÚLTIMA FILA. AVÍSALE A SOPORTE ANTES DE BORRAR FILAS A MANO.</div>` : '';
    if (a.done) return `<div class="notice">${esc(a.done)}</div>${dup}`;
    if (!a.rows.length) return `<div class="notice">EL CATÁLOGO ESTÁ BIEN: NO HAY CÓDIGOS NO VÁLIDOS.</div>${dup}`;
    const ok = a.rows.filter(r => r.target).length;
    return `<div class="notice alpha-warn">${a.rows.length} ARTÍCULO(S) CON UN CÓDIGO QUE NO ES CÓDIGO (POR EJEMPLO UNA FILA DE TÍTULOS DE UN EXCEL).</div>
      <div class="tablewrap"><table><thead><tr><th>CÓDIGO ACTUAL</th><th>ARTÍCULO</th><th>LOTE</th><th>PISO</th><th>BODEGA</th><th>PASA A</th><th>CÓMO</th></tr></thead><tbody>${a.rows.map(r => `<tr><td><strong>${esc(r.bad)}</strong></td><td>${esc(r.name)}</td><td>${esc(r.lot)}</td><td>${r.floor}</td><td>${r.warehouse}</td><td><strong>${esc(r.target || '—')}</strong></td><td><small>${esc(r.how)}</small></td></tr>`).join('')}</tbody></table></div>
      ${dup}${ok ? `<button type="button" class="btn" onclick="Alpha.auditCatalog(true)">CORREGIR ${ok} ARTÍCULO(S)</button>` : ''}`;
  }

  /* ------------------------ ALPHA 1.2.2 · eliminar mueble ------------------------ */
  function deleteMueble(id) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR PUEDE ELIMINAR MUEBLES.');
    const f = findLayout(id);
    if (!f) return toast('NO SE ENCONTRÓ ESE MUEBLE.');
    const ly = f.layout;
    const open = (db.counts || []).filter(c => c.layoutId === ly.id && up(c.status) !== 'COMPLETADO');
    if (open.length) return toast('ESTE MUEBLE TIENE UN CONTEO SIN TERMINAR: TERMÍNALO O BÓRRALO ANTES DE ELIMINAR EL MUEBLE.');
    const done = (db.counts || []).filter(c => c.layoutId === ly.id).length;
    const msg = `¿ELIMINAR EL MUEBLE "${up(ly.name)}" (${f.lot.dept} · ${f.lot.name})?\n\n${(ly.items || []).length} POSICIONES` +
      (ly.ownerName ? ` · RESPONSABLE ${up(ly.ownerName)}` : '') + `\nLOS ARTÍCULOS NO SE BORRAN DEL CATÁLOGO NI CAMBIAN SUS PIEZAS.` +
      (done ? `\nSUS ${done} CONTEO(S) ANTERIORES SE CONSERVAN EN EL HISTORIAL.` : '');
    if (!confirm(msg)) return;
    if (prompt('ESCRIBE ELIMINAR PARA CONFIRMAR:') !== 'ELIMINAR') return toast('NO SE ELIMINÓ.');
    f.lot.layouts = (f.lot.layouts || []).filter(x => x.id !== ly.id);
    if (selectedLayoutId === ly.id) selectedLayoutId = null;
    if (editorState.layoutId === ly.id) editorState.layoutId = null;
    db.moves.push({ id: Date.now(), type: 'MUEBLE ELIMINADO', detail: `${up(ly.name)} · ${f.lot.dept} / ${f.lot.name} · ${(ly.items || []).length} POS.`, at: new Date().toISOString(), user: up(db.user) });
    if (st.ficha === ly.id) close();
    save(); render(); toast('MUEBLE ELIMINADO: ' + up(ly.name));
  }

  /* ------------------------ ALPHA 1.2.1 · muebles desde el catálogo ------------------------ */
  const normH = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  function findUserBy(v) {
    const k = up(v);
    if (!k) return null;
    return (db.users || []).find(u => u.active !== false && (up(u.username) === k || up(u.fullName) === k)) || null;
  }
  /** [ALPHA 1.2.2] nombre de mueble para comparar: sin acentos, guiones iguales (- – —), espacios de más fuera. */
  function muebleKey(n) {
    return up(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2010-\u2015\u2212-]/g, '-')
      .replace(/\s*([-\/+])\s*/g, ' $1 ').replace(/\s+/g, ' ').trim();
  }
  /* ---------- ALPHA 1.5 · posiciones con texto (Cara 1: 4, E1-C3, Arriba-C2, 2, 17, rangos) ---------- */
  /** Devuelve la lista de posiciones de una celda. Números: [2, 17]. Texto: ['E1-C3'], ['CARA 2-4', 'CARA 2-5', …]. */
  function parsePositions(raw) {
    const t = String(raw == null ? '' : raw).trim();
    if (!t) return [];
    if (/^SIN POSICI/i.test(t)) return [];
    if (/^\d+(\s*,\s*\d+)*$/.test(t)) return t.split(/\s*,\s*/).map(Number);
    const out = [];
    // [ALPHA 1.6.1] "Tramo A: 1, 4, 7 / Tramo B: 1"  ·  "Tramo 1: 5, 10"  ·  también "TRAMO A-10" (como lo exporta la app)
    if (/tramo/i.test(t)) {
      t.split(/\s*\/\s*/).forEach(seg => {
        const m = seg.match(/^tramo\s*([a-z0-9]+)\s*:\s*(.+)$/i);
        if (m) {
          m[2].split(/\s*,\s*/).forEach(x => {
            const r = x.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
            if (r) { const a = Number(r[1]), b = Number(r[2] || r[1]); for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.push(`TRAMO ${up(m[1])}-${n}`); }
            else if (x) out.push(`TRAMO ${up(m[1])}-${up(x)}`);
          });
          return;
        }
        seg.split(/\s*,\s*/).forEach(x => { const l = x.match(/^tramo\s*([a-z0-9]+)\s*-\s*(\d+)$/i); if (l) out.push(`TRAMO ${up(l[1])}-${l[2]}`); else if (x.trim()) out.push(x.replace(/\s+/g, '').toUpperCase()); });
      });
      return out;
    }
    t.split(/\s*[\/,]\s*/).forEach(part => {
      const c2 = part.match(/^cara\s*(\d+)\s*-\s*(\d+)$/i);
      if (c2) { out.push(`CARA ${c2[1]}-${c2[2]}`); return; }
      if (/^\d+$/.test(part)) { out.push(part); return; }
      const c = part.match(/^cara\s*(\d+)\s*:\s*(\d+)(?:\s*-\s*(\d+))?$/i);
      if (c) { const a = Number(c[2]), b = Number(c[3] || c[2]); for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.push(`CARA ${c[1]}-${n}`); return; }
      const r = part.replace(/\s+/g, '').toUpperCase();
      if (r) out.push(r);
    });
    return out;
  }
  /** [ALPHA 1.5] en qué muebles está cada artículo (compara sin 0 a la izquierda). */
  function whereMap() {
    const key = (db.lots || []).length + ':' + (st.saveTick || 0);
    if (st._where && st._whereKey === key && Date.now() - st._whereAt < 1500) return st._where;
    const m = {};
    allMuebles().forEach(mu => [...new Set((mu.items || []).map(i => C.zeroKey(i.sku)))].forEach(k => { (m[k] = m[k] || []).push(mu.name); }));
    st._where = m; st._whereKey = key; st._whereAt = Date.now();
    return m;
  }
  function whereSku(sku) {
    const l = whereMap()[C.zeroKey(sku)] || [];
    return l.length ? `<small><b>EN ${l.length} MUEBLE${l.length > 1 ? 'S' : ''}:</b> ${esc(l.join(', '))}</small>` : '<small class="muted">SIN MUEBLE</small>';
  }
  function locCount() { return Object.values(whereMap()).reduce((a, l) => a + l.length, 0); }
  /** [ALPHA 1.5] EXPORTAR CATÁLOGO: una fila por SKU (mismas columnas que tu Excel). */
  function exportCatalog() {
    const by = {};
    const users = {};
    (db.users || []).forEach(u => { users[u.id] = up(u.fullName || u.username); });
    allMuebles().forEach(mu => {
      const f = findLayout(mu.id), ly = f ? f.layout : {};
      const per = {};
      (mu.items || []).forEach(it => { const k = C.zeroKey(it.sku); if (!k || String(it.sku).startsWith('PENDIENTE-')) return; (per[k] = per[k] || []).push(String(posLabel(it))); });
      Object.keys(per).forEach(k => {
        const x = by[k] = by[k] || { muebles: [], pos: [], resp: [] };
        x.muebles.push(mu.name);
        x.pos.push(`${mu.name}: ${ly.listOnly && per[k].every(l => /^\d+$/.test(l)) ? 'SIN POSICIÓN' : posText(per[k])}`);
        const r = mu.ownerName || users[mu.owner] || '';
        if (r && !x.resp.includes(r)) x.resp.push(r);
      });
    });
    const prods = (db.products || []).slice().sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lot, b.lot) || cmpAlpha(a.name, b.name));
    const seen = new Set();
    const aoa = [['SKU', 'DESCRIPCIÓN', 'Departamento', 'Lote', 'Meta', 'Minimo', 'Maximo', 'Piso', 'Bodega', 'Mueble', 'Posicion', 'Responsable']];
    prods.forEach(p => {
      const k = C.zeroKey(p.sku);
      if (!k || seen.has(k)) return;
      seen.add(k);
      const x = by[k] || { muebles: [], pos: [], resp: [] };
      const ord = x.muebles.map((m, i) => i).sort((a, b) => natural(x.muebles[a], x.muebles[b]));
      x.muebles = ord.map(i => x.muebles[i]); x.pos = ord.map(i => x.pos[i]);
      aoa.push([String(p.sku), p.name, p.dept, p.lot, Number(p.goal || 0), minOf(p), maxOf(p), Number(p.floor || 0), Number(p.warehouse || 0), x.muebles.join(', '), x.pos.join(' / '), x.resp.join(', ')]);
    });
    st.lastExport = aoa;
    if (window.XLSX && XLSX.utils && XLSX.utils.aoa_to_sheet) {
      const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
      Object.keys(ws).forEach(c => { if (/^A\d+$/.test(c) && c !== 'A1' && ws[c]) { ws[c].t = 's'; ws[c].z = '@'; } });   // SKU como TEXTO (conserva el 0)
      XLSX.utils.book_append_sheet(wb, ws, 'CATALOGO');
      XLSX.writeFile(wb, `CATALOGO_SUC301_${C.ymd(new Date())}.xlsx`);
    } else download(`CATALOGO_SUC301_${C.ymd(new Date())}.csv`, csv(aoa));
    toast(`CATÁLOGO EXPORTADO: ${aoa.length - 1} ARTÍCULOS (UNA FILA POR SKU) · ${locCount()} UBICACIONES JUNTAS EN SU FILA.`);
  }
  /** [ALPHA 1.6.1] junta "TRAMO A-1, TRAMO A-4, TRAMO B-1" como "TRAMO A: 1, 4 · TRAMO B: 1" (se vuelve a leer igual al importar). */
  function posText(list) {
    if (!list.some(l => /^TRAMO /.test(l))) return list.join(', ');
    const g = {}, other = [];
    list.forEach(l => { const m = String(l).match(/^TRAMO (\S+)-(\d+)$/); if (m) (g[m[1]] = g[m[1]] || []).push(Number(m[2])); else other.push(l); });
    return Object.keys(g).sort(natural).map(t => `TRAMO ${t}-${g[t].sort((a, b) => a - b).join(`, TRAMO ${t}-`)}`).concat(other).join(', ');
  }
  function posLabel(it) { return it && it.label ? it.label : (it ? it.pos : ''); }
  function labelOrder(a, b) {
    const k = s => { const t = String(s).match(/^TRAMO (\S+)-(\d+)$/); if (t) return [3, isNaN(t[1]) ? t[1].charCodeAt(0) : Number(t[1]), Number(t[2]), s]; const m = String(s).match(/^(ARRIBA(\d?)|E(\d+)|CARA (\d+))-?C?(\d+)$/); if (!m) return [9, 0, 0, s]; if (m[2] !== undefined && m[1].startsWith('ARRIBA')) return [0, Number(m[2] || 0), Number(m[5]), s]; if (m[3]) return [1, Number(m[3]), Number(m[5]), s]; return [2, Number(m[4]), Number(m[5]), s]; };
    const x = k(a), y = k(b);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return String(x[3]).localeCompare(String(y[3]));
  }
  let PINAS = null;
  async function loadPinas() {
    if (PINAS) return PINAS;
    try { const r = await fetch(tutBase() + 'layouts/pinas.json', { cache: 'no-cache' }); PINAS = r.ok ? await r.json() : { muebles: {} }; } catch (e) { PINAS = { muebles: {} }; }
    PINAS.byKey = {};
    Object.keys(PINAS.muebles || {}).forEach(n => { PINAS.byKey[muebleKey(n)] = Object.assign({ name: n }, PINAS.muebles[n]); });
    return PINAS;
  }
  function pinaUrl(file) { try { return new URL('layouts/' + file, tutBase() || location.href).href; } catch (e) { return 'layouts/' + file; } }
  function templateSize(type) { try { return type === 'custom' ? Infinity : buildTemplateItems(type, []).length; } catch (e) { return Infinity; } }
  /** Lee MUEBLE / POSICION / RESPONSABLE del mismo archivo del catálogo y arma el plan (no cambia nada). */
  async function buildMueblePlan(file) {
    if (!file || !(importPreviewRows || []).length) return null;
    const rows = await readTabularFile(file);
    if (rows.length < 2) return null;
    const h = rows[0].map(normH);
    const iM = h.findIndex(x => ['mueble', 'muebles', 'exhibidor'].includes(x));
    const iS = h.findIndex(x => ['sku', 'codigo', 'clave', 'articulo'].includes(x));
    if (iM < 0 || iS < 0) return null;
    const iP = h.findIndex(x => ['posicion', 'pos', '#'].includes(x));
    const iR = h.findIndex(x => ['responsable', 'encargado'].includes(x));
    const iG = h.findIndex(x => ['meta', 'sembrado', 'objetivo'].includes(x));
    const bySrc = {};
    importPreviewRows.forEach(it => { bySrc[C.zeroKey(it.corrected || it.sku)] = bySrc[C.zeroKey(it.corrected || it.sku)] || it; bySrc[C.zeroKey(it.sku)] = bySrc[C.zeroKey(it.sku)] || it; });
    const groups = {}, order = [];
    // [ALPHA 1.5] una fila puede traer varios muebles ("BOMBAY 1, BOMBAY 2" con "BOMBAY 1: 7 / BOMBAY 2: 7"), como la lista que exporta la app
    const expand = r => {
      const names = String(r[iM] == null ? '' : r[iM]).split(/\s*,\s*/).map(up).filter(Boolean);
      const pr = iP >= 0 ? String(r[iP] == null ? '' : r[iP]).trim() : '';
      if (names.length <= 1 && !(names[0] && up(pr).startsWith(names[0] + ':'))) return names.map(n => [n, pr, true]);
      const map = {}; let cur = null;
      pr.split(/\s*\/\s*/).forEach(seg => {
        const m = names.find(n => up(seg).startsWith(n + ':'));
        if (m) { cur = m; seg = seg.slice(m.length + 1).trim(); }
        if (cur && seg) (map[cur] = map[cur] || []).push(seg);
      });
      return names.map(n => [n, (map[n] || []).join(' / '), names.length === 1]);
    };
    rows.slice(1).forEach((r, i) => expand(r).forEach(([name, posRaw0, single]) => {
      const raw = up(r[iS]).replace(/\s+/g, '');
      if (!name || !raw) return;
      const it = bySrc[C.zeroKey(raw)];
      if (!it) return;
      const key = up(it.dept) + '|' + muebleKey(name);
      let g = groups[key];
      if (!g) { g = groups[key] = { name, dept: up(it.dept), rows: [], respRaw: '', resp: '', respName: '', problems: [] }; order.push(g); }
      const posRaw = posRaw0;
      const ps = parsePositions(posRaw);
      const goalV = iG >= 0 && single && r[iG] !== '' && Number.isFinite(Number(r[iG])) ? Math.max(0, Math.round(Number(r[iG]))) : null;
      if (goalV !== null) (g.goals = g.goals || {})[it.sku] = goalV;
      const dk = C.zeroKey(it.sku);
      g.seenRows = g.seenRows || {};
      if (g.seenRows[dk]) { g.problems.push(`FILA ${i + 2}: ${it.sku} YA VIENE EN ESTE MUEBLE (FILA ${g.seenRows[dk]}): ESTA FILA NO SE IMPORTA.`); return; }
      g.seenRows[dk] = i + 2;
      if (!ps.length) g.rows.push({ line: i + 2, sku: it.sku, name: it.name, lot: up(it.lot), pos: null, posRaw, blank: true });
      else ps.forEach(pv => g.rows.push({ line: i + 2, sku: it.sku, name: it.name, lot: up(it.lot), pos: typeof pv === 'number' ? pv : null, label: typeof pv === 'number' ? '' : pv, posRaw }));
      const rv = iR >= 0 ? up(r[iR]) : '';
      if (rv && !g.respRaw && !rv.includes(',')) g.respRaw = rv;
    }));
    const all = allMuebles();
    const pinas = await loadPinas();
    order.forEach(g => {
      g.listOnly = g.rows.every(x => x.blank);
      g.existing0 = all.find(m => m.dept === g.dept && muebleKey(m.name) === muebleKey(g.name)) || null;
      if (g.listOnly && g.existing0) {   // mueble de lista que ya existe: cada artículo conserva su número (no se mueven los conteos)
        const old = {}; (g.existing0.items || []).forEach(it => { old[C.zeroKey(it.sku)] = Number(it.pos); });
        const used0 = new Set();
        g.rows.forEach(x => { const o = old[C.zeroKey(x.sku)]; if (o && !used0.has(o)) { x.pos = o; used0.add(o); x.blank = false; x.keep = true; } });
        g.rows.forEach(x => { if (x.keep) x.blank = true; });
      }
      g.textual = g.rows.some(x => x.label);
      g.pina = pinas.byKey[muebleKey(g.name)] || null;
      if (g.pina && g.pina.kind === 'contact') g.listOnly = true;
      if (g.textual) {   // posiciones con texto: se numeran por dentro (1, 2, 3…) en orden y se guarda la etiqueta
        const seenL = {};
        g.rows.forEach(x => { if (x.label && seenL[x.label]) g.problems.push(`FILA ${x.line}: LA POSICIÓN ${x.label} ESTÁ REPETIDA.`); if (x.label) seenL[x.label] = 1; });
        g.rows.sort((a, b) => (a.blank ? 1 : 0) - (b.blank ? 1 : 0) || labelOrder(a.label || '', b.label || ''));
        g.rows.forEach((x, k) => { x.pos = k + 1; });
      }
      const used = new Set();
      g.rows.forEach(x => {
        if (x.pos === null || g.textual) { if (g.textual) used.add(x.pos); return; }
        if (!Number.isInteger(x.pos) || x.pos < 1) { g.problems.push(`FILA ${x.line}: POSICIÓN "${x.posRaw}" NO VÁLIDA, SE ACOMODA EN LA SIGUIENTE LIBRE.`); x.pos = null; }
        else if (used.has(x.pos)) { g.problems.push(`FILA ${x.line}: LA POSICIÓN ${x.pos} ESTÁ REPETIDA, SE ACOMODA EN LA SIGUIENTE LIBRE.`); x.pos = null; }
        else used.add(x.pos);
      });
      let n = 1;
      g.rows.forEach(x => { if (x.pos === null) { while (used.has(n)) n++; x.pos = n; used.add(n); } });
      g.rows.sort((a, b) => a.pos - b.pos);
      const seen = {};
      g.rows.forEach(x => { if (seen[x.sku]) { if (!g.textual && !String(x.posRaw).includes(',')) g.problems.push(`${x.sku} VIENE DOS VECES (POSICIONES ${seen[x.sku]} Y ${posLabel(x)}).`); } else seen[x.sku] = posLabel(x); });
      g.lots = [...new Set(g.rows.map(x => x.lot))].sort(natural);
      g.existing = all.find(m => m.dept === g.dept && muebleKey(m.name) === muebleKey(g.name)) || null;
      if (g.existing && up(g.existing.name) !== g.name) g.asName = g.existing.name;
      g.type = 'custom';
      if (g.existing && !g.pina && !g.textual && !g.listOnly) { const f = findLayout(g.existing.id); g.type = (f && f.layout.type) || 'custom'; }
      if (g.existing && (db.counts || []).some(c => c.layoutId === g.existing.id && up(c.status) !== 'COMPLETADO')) g.problems.push('TIENE UN CONTEO ABIERTO: SE ACTUALIZA, PERO TERMINA ESE CONTEO PRIMERO SI PUEDES.');
      const cap = templateSize(g.type);
      if (g.rows.length > cap) g.problems.push(`EL MUEBLE ES DE ${cap} POSICIONES Y EL ARCHIVO TRAE ${g.rows.length}: LAS QUE PASEN DE ${cap} NO SE ACOMODAN. DIVÍDELO (EJ. ${g.name} 1 Y ${g.name} 2).`);
      if (g.respRaw) {
        const u = findUserBy(g.respRaw);
        if (u) { g.resp = u.id; g.respName = up(u.fullName); }
        else g.problems.push(`RESPONSABLE "${g.respRaw}" NO EXISTE${(db.users || []).length ? '' : ' (O NO SE HAN CARGADO LOS USUARIOS)'}: NO SE ASIGNA.`);
      }
    });
    const where = {};
    order.forEach(g => [...new Set(g.rows.map(x => x.sku))].forEach(sk => { (where[sk] = where[sk] || []).push(g.name); }));
    const multi = Object.keys(where).filter(k => where[k].length > 1).map(k => `${k} ESTÁ EN ${where[k].join(' Y ')}`);
    return { groups: order, multi };
  }
  /** [ALPHA 1.6.3] REEMPLAZAR DEPARTAMENTO: qué sobra de cada departamento que trae el archivo. */
  function replInfo(p) {
    const depts = [...new Set(p.groups.map(g => g.dept))];
    const keepIds = new Set(p.groups.filter(g => g.existing).map(g => g.existing.id));
    const fileKeys = new Set((importPreviewRows || []).map(r => C.zeroKey(r.corrected || r.sku)));
    return depts.map(d => {
      const mu = allMuebles().filter(m => m.dept === d && !keepIds.has(m.id));
      const pr = (db.products || []).filter(x => up(x.dept) === d && x.active !== false && !fileKeys.has(C.zeroKey(x.sku)));
      const stock = pr.filter(x => Number(x.warehouse || 0) > 0 || Number(x.floor || 0) > 0);
      return { dept: d, mu, pr, stock };
    }).filter(x => {
      // solo si el archivo parece traer el departamento completo (al menos la mitad de sus muebles de hoy)
      const inFile = p.groups.filter(g => g.dept === x.dept).length, today = allMuebles().filter(m => m.dept === x.dept).length;
      return (x.mu.length || x.pr.length) && inFile >= Math.max(3, today / 2);
    });
  }
  function replHtml(p) {
    if (!isAdm()) return '';
    const R = replInfo(p);
    if (!R.length) return '';
    return `<div class="alpha-repl"><b>¿ESTE ARCHIVO TRAE EL DEPARTAMENTO COMPLETO?</b> MARCA PARA QUE QUEDE EXACTAMENTE COMO EL EXCEL. SI SOLO MANDAS UNO O DOS MUEBLES, <u>NO</u> LO MARQUES.
      ${R.map(r => `<label class="alpha-repl-row"><input type="checkbox" class="alpha-repl-ck" value="${esc(r.dept)}"> REEMPLAZAR TODO <b>${esc(r.dept)}</b>:
        QUITAR <b>${r.mu.length} MUEBLE(S)</b> QUE YA NO VIENEN${r.pr.length ? ` Y DAR DE BAJA <b>${r.pr.length - r.stock.length} ARTÍCULO(S)</b> DE ${esc(r.dept)} QUE NO VIENEN` : ''}.
        ${r.stock.length ? `<span class="alpha-warn-t">${r.stock.length} DE ELLOS TIENEN PIEZAS (PISO O BODEGA): NO SE DAN DE BAJA, SOLO QUEDAN SIN MUEBLE.</span>` : ''}
        <details><summary>VER CUÁLES</summary><div class="footnote">${r.mu.length ? '<b>MUEBLES:</b> ' + r.mu.map(m => esc(m.name)).join(' · ') + '<br>' : ''}${r.pr.length ? '<b>ARTÍCULOS:</b> ' + r.pr.map(x => esc(x.sku + ' ' + x.name) + (r.stock.includes(x) ? ' <b>(TIENE PIEZAS)</b>' : '')).join(' · ') : ''}</div></details></label>`).join('')}
      <div class="muted">NADA DE OTROS DEPARTAMENTOS SE TOCA. LOS CONTEOS ANTERIORES SE CONSERVAN EN EL HISTORIAL. LO DADO DE BAJA QUEDA EN EL KARDEX.</div></div>`;
  }
  function replApply(depts, info) {
    let nm = 0, np = 0, kept = 0;
    const R = info.filter(r => depts.includes(r.dept));
    R.forEach(r => {
      const ids = new Set(r.mu.map(m => m.id));
      db.lots.forEach(l => { const before = (l.layouts || []).length; l.layouts = (l.layouts || []).filter(ly => !ids.has(String(ly.id))); nm += before - l.layouts.length; });
      db.counts = (db.counts || []).filter(c => !(ids.has(String(c.layoutId)) && up(c.status) !== 'COMPLETADO'));   // conteo sin terminar de un mueble que ya no existe
      const stockK = new Set(r.stock.map(x => C.zeroKey(x.sku)));
      r.pr.forEach(x0 => {
        const x = db.products.find(q => C.zeroKey(q.sku) === C.zeroKey(x0.sku)) || x0;   // el catálogo pudo reconstruirse al importar
        if (stockK.has(C.zeroKey(x.sku))) { kept++; return; }
        x.active = false;
        db.moves.push({ id: Date.now() + np, sku: x.sku, type: 'BAJA', qty: 0, reason: 'BAJA AL REEMPLAZAR ' + r.dept, note: 'NO VIENE EN EL EXCEL DEL DEPARTAMENTO', at: new Date().toISOString(), user: up(db.user) });
        np++;
      });
      db.moves.push({ id: Date.now() + 99999, type: 'DEPARTAMENTO REEMPLAZADO', detail: `${r.dept} · ${r.mu.length} MUEBLE(S) QUITADOS · ${r.pr.length - r.stock.length} ARTÍCULO(S) DADOS DE BAJA`, at: new Date().toISOString(), user: up(db.user) });
    });
    if (selectedLayoutId && !findLayout(selectedLayoutId)) selectedLayoutId = null;
    // metas otra vez: ya sin los muebles viejos (ej. TERGAL STRETCH 2 + 2 = 4)
    const t = new Set(); db.products.forEach(p => { if (R.some(r => up(p.dept) === r.dept)) t.add(C.zeroKey(p.sku)); }); recomputeGoals(t);
    return { nm, np, kept };
  }
  function mueblePlanHtml() {
    const p = st.mplan;
    if (!p || !p.groups.length || !(importPreviewRows || []).length) return '';
    const nNew = p.groups.filter(g => !g.existing).length, nUpd = p.groups.length - nNew;
    return `<div class="alpha-mplan"><h4>MUEBLES QUE SE ARMAN CON ESTE ARCHIVO <span class="alpha-new">${LABEL}</span></h4>
      <div class="notice"><b>${new Set((importPreviewRows || []).map(r => C.zeroKey(r.corrected || r.sku))).size} ARTÍCULOS</b> (SKU ÚNICOS) · <b>${p.groups.reduce((a, g) => a + new Set(g.rows.map(x => C.zeroKey(x.sku))).size, 0)} UBICACIONES</b> (ARTÍCULO + MUEBLE) · ${nNew} MUEBLE(S) NUEVO(S) · ${nUpd} SE ACTUALIZA(N). SE APLICAN AL PULSAR CONFIRMAR IMPORTACIÓN.${p.multi.length ? ` (${p.multi.length} ARTÍCULO(S) ESTÁN EN DOS MUEBLES: CUENTAN UNA SOLA VEZ.)` : ''}</div>
      <div class="tablewrap"><table><thead><tr><th>ESTADO</th><th>DEPTO.</th><th>MUEBLE</th><th>POS.</th><th>LAYOUT</th><th>LOTES QUE TRAE</th><th>RESPONSABLE</th></tr></thead><tbody>${p.groups.map(g => `<tr>
        <td><span class="pill ${g.existing ? 'yellow' : 'green'}">${g.existing ? 'SE ACTUALIZA' : 'NUEVO'}</span></td><td>${esc(g.dept)}</td><td><strong>${esc(g.asName || g.name)}</strong>${g.asName ? `<br><small>EN EL ARCHIVO: ${esc(g.name)}</small>` : ''}</td><td>${g.rows.length}</td><td>${g.listOnly ? '<span class="pill yellow">DE LISTA</span>' : ''}${g.pina ? `<span class="pill green">PIÑA ✔</span><br><small>${esc(g.pina.pdf || '')}</small>` : (g.listOnly ? '' : '<small>SIN IMAGEN</small>')}</td><td>${esc(g.lots.join(' + '))}</td>
        <td>${g.respName ? esc(g.respName) : (g.existing && g.existing.ownerName ? esc(g.existing.ownerName) + ' <small>(SE CONSERVA)</small>' : '—')}</td></tr>
        ${g.problems.length ? `<tr><td></td><td colspan="6"><div class="notice alpha-warn">${g.problems.map(esc).join('<br>')}</div></td></tr>` : ''}`).join('')}</tbody></table></div>
      ${p.multi.length ? `<details class="alpha-nolay"><summary>${p.multi.length} ARTÍCULO(S) ESTÁN EN VARIOS MUEBLES (ES NORMAL: CADA PIÑA TIENE SU UBICACIÓN; EL ARTÍCULO CUENTA UNA VEZ)</summary><div class="footnote">${p.multi.map(esc).join('<br>')}</div></details>` : ''}
      ${swapHtml()}
      ${replHtml(p)}
      ${isAdm() ? `<div class="alpha-reset"><b>¿EMPEZAR DESDE CERO CON ESTE ARCHIVO?</b> BORRA LOS ARTÍCULOS QUE NO VIENEN EN EL ARCHIVO, TODOS LOS MUEBLES, CONTEOS, INVENTARIOS Y FALLAS, Y LOS VUELVE A CREAR SOLO CON ESTE EXCEL. ANTES GUARDA UN RESPALDO EN TU DRIVE. SE CONSERVAN: USUARIOS, KARDEX, PISO Y BODEGA DE LOS ARTÍCULOS QUE SIGUEN, Y LOS RESPONSABLES DE CADA MUEBLE (POR NOMBRE).
        <div class="actions"><button type="button" class="btn danger" onclick="Alpha.resetFromPlan()">REINICIAR DESDE CERO CON ESTE ARCHIVO</button></div></div>` : ''}
      <div class="muted">CON <b>PIÑA ✔</b> EL MUEBLE QUEDA CON LA IMAGEN DEL LAYOUT Y CADA CÍRCULO EN SU LUGAR (AJUSTABLE EN LAYOUTS). LOS <b>DE LISTA</b> NO TRAEN POSICIONES: SE CUENTAN EN LA TABLA, SIN CÍRCULOS, HASTA QUE IMPORTES SUS POSICIONES. SE CONSERVAN LOS CONTEOS Y EL RESPONSABLE (SI LA COLUMNA VIENE VACÍA). PISO Y BODEGA NO SE TOCAN.</div></div>`;
  }
  /** [ALPHA 1.5] Reinicio desde 0 con el Excel del catálogo (respaldo en Drive primero). */
  async function resetFromPlan() {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR.');
    if (!online('REINICIAR NECESITA INTERNET (PRIMERO SE GUARDA EL RESPALDO).')) return;
    const file = st.importFile, rows = importPreviewRows || [];
    if (!file || !rows.length) return toast('PRIMERO ESCOGE TU EXCEL EN IMPORTAR CATÁLOGO.');
    // en el reinicio manda el código del ARCHIVO tal cual (con su 0): si la app lo tenía sin 0, se renombra con sus piezas
    const ren = [];
    rows.forEach(r => { if (r.corrected && up(r.corrected) !== up(r.sku)) ren.push([up(r.sku), up(r.corrected)]); });
    const keep = new Set(rows.map(r => up(r.corrected || r.sku)));
    const renFrom = new Set(ren.map(x => x[0]));
    const drop = (db.products || []).filter(p => !keep.has(up(p.sku)) && !renFrom.has(up(p.sku)));
    const lays = allMuebles().length, nCounts = (db.counts || []).length, nInv = (db.physicalInventories || []).length;
    const nF = Object.keys(db.evaluations || {}).filter(k => k.startsWith('F|') || k.startsWith('CL|')).length;
    const pcs = drop.reduce((a, p) => a + Number(p.floor || 0) + Number(p.warehouse || 0), 0);
    if (!confirm(`¿REINICIAR DESDE CERO CON ESTE ARCHIVO?\n\nARTÍCULOS EN EL ARCHIVO: ${keep.size}\nSE BORRAN ${drop.length} ARTÍCULO(S) QUE NO VIENEN${pcs ? ` (CON ${pcs} PZ, QUEDAN EN EL KARDEX)` : ''}\nSE BORRAN ${lays} MUEBLE(S) Y SE CREAN LOS DEL ARCHIVO\nSE BORRAN ${nCounts} CONTEO(S), ${nInv} INVENTARIO(S) Y ${nF} FALLA(S)/CIERRE(S) DE CHECKLIST\n\nSE CONSERVAN: USUARIOS, KARDEX, PISO Y BODEGA DE LOS ARTÍCULOS QUE SIGUEN Y LOS RESPONSABLES.\nANTES SE GUARDA UN RESPALDO EN TU DRIVE.`)) return;
    if (up(prompt('ESCRIBE REINICIAR PARA CONFIRMAR:') || '') !== 'REINICIAR') return toast('NO SE REINICIÓ.');
    toast('GUARDANDO RESPALDO EN DRIVE…');
    let backup = '';
    try { if (Sync.hasPendingWork()) await Sync.syncNow(); const r = await call('system.backup', { reason: 'ANTES DE REINICIAR DESDE CERO' }); backup = r.message || ''; }
    catch (e) { return toast('NO SE PUDO GUARDAR EL RESPALDO: NO SE BORRÓ NADA. ' + (e.message || '')); }
    const owners = {};
    allMuebles().forEach(m => { if (m.owner) owners[muebleKey(m.name)] = { owner: m.owner, ownerName: m.ownerName }; });
    const stamp = Date.now();
    // 1) borrar
    (db.lots || []).forEach(l => { l.layouts = []; });
    const lotsIn = new Set(rows.map(r => up(r.dept) + '|' + up(r.lot)));
    db.lots = (db.lots || []).filter(l => lotsIn.has(up(l.dept) + '|' + up(l.name)));
    db.counts = []; db.physicalInventories = [];
    Object.keys(db.evaluations || {}).forEach(k => { if (k.startsWith('F|') || k.startsWith('CL|')) delete db.evaluations[k]; });
    drop.forEach((p, i) => {
      const q = Number(p.floor || 0) + Number(p.warehouse || 0);
      if (q) db.moves.push({ id: stamp + 10 + i, sku: p.sku, type: 'ELIMINADO CON EXISTENCIA', qty: -q, reason: 'REINICIO DESDE CERO', note: `PISO ${p.floor || 0} · BODEGA ${p.warehouse || 0}`, at: new Date().toISOString(), user: up(db.user) });
    });
    ren.forEach(([from, to], i) => {
      const p = db.products.find(x => up(x.sku) === from);
      if (!p || db.products.some(x => up(x.sku) === to)) return;
      db.moves.push({ id: stamp + 5000 + i, sku: to, type: 'CÓDIGO CORREGIDO (0 INICIAL)', detail: `${from} → ${to} (REINICIO DESDE CERO)`, at: new Date().toISOString(), user: up(db.user) });
      p.sku = to;
    });
    rows.forEach(r => { if (r.corrected) { r.sku = up(r.corrected); delete r.corrected; r.exists = db.products.some(x => up(x.sku) === r.sku); } });
    db.products = (db.products || []).filter(p => keep.has(up(p.sku)));
    selectedPhysInvId = null;
    // 2) volver a crear con el archivo
    st.mplan = await buildMueblePlan(file);
    confirmCatalogImport();
    // 3) responsables por nombre de mueble
    let back = 0;
    (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => { const o = owners[muebleKey(ly.name)]; if (o && !ly.owner) { ly.owner = o.owner; ly.ownerName = o.ownerName; back++; } }));
    db.moves.push({ id: stamp + 1, type: 'REINICIO DESDE CERO', detail: `${keep.size} ARTÍCULOS · ${allMuebles().length} MUEBLES · BORRADOS ${drop.length} ARTÍCULOS, ${lays} MUEBLES VIEJOS, ${nCounts} CONTEOS, ${nInv} INVENTARIOS, ${nF} FALLAS · ${back} RESPONSABLES CONSERVADOS · ${backup}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render();
    try { await Sync.syncNow(); } catch (e) { /* se reintenta solo */ }
    alert(`LISTO: SE REINICIÓ DESDE CERO.\n\n${keep.size} ARTÍCULOS · ${allMuebles().length} MUEBLES · ${back} RESPONSABLES CONSERVADOS.\n${backup}\n\nEN LOS DEMÁS CELULARES: CIERRA Y VUELVE A ABRIR LA APP PARA QUE SE ACTUALICE.`);
  }
  function applyMueblePlan(plan) {
    let made = 0, changed = 0;
    const stamp = Date.now();
    plan.groups.forEach((g, gi) => {
      const raw = g.rows.map(x => ({ pos: x.pos, sku: x.sku, name: x.name }));
      const pinned = (g.pina || g.textual || g.listOnly) ? g.rows.map((x, k) => {
        const it = { pos: x.pos, sku: x.sku, name: x.name };
        if (x.label) it.label = x.label;
        const pp = g.pina && g.pina.pins && (g.pina.pins[x.label || String(x.pos)]);
        if (pp) { it.x = pp[0]; it.y = pp[1]; }
        else { it.x = ((k % 3) + 0.5) / 3 * 100; it.y = ((Math.floor(k / 3) + 0.5) / Math.max(1, Math.ceil(g.rows.length / 3))) * 100; }
        it.side = x.label ? x.label.replace(/-.*$/, '') : (g.listOnly ? 'LISTA' : 'PIÑA');
        return it;
      }) : null;
      const deco = ly => {
        ly.listOnly = !!g.listOnly;
        if (g.goals) ly.goals = Object.assign({}, g.goals);
        if (g.pina) { const u = pinaUrl(g.pina.file); ly.image = u; ly.originalImage = u; ly.crop = { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 }; ly.pdfVersion = g.pina.pdf || ''; ly.pina = g.pina.pina || ''; ly.layoutRatio = g.pina.h / g.pina.w; ly.pinShape = g.pina.kind === 'tramos' ? 'bar' : ''; }
      };
      if (g.existing) {
        const f = findLayout(g.existing.id);
        if (!f) return;
        if (!pinned && g.goals) f.layout.goals = Object.assign({}, g.goals);
        if (pinned) { f.layout.type = 'custom'; f.layout.items = pinned; deco(f.layout); if (g.resp) { f.layout.owner = g.resp; f.layout.ownerName = g.respName; } changed++; return; }
        const old = {};
        (f.layout.items || []).forEach(it => { old[Number(it.pos)] = it; });
        raw.forEach(x => { const o = old[x.pos]; if (o) { x.x = o.x; x.y = o.y; x.side = o.side; } });
        f.layout.items = buildTemplateItems(f.layout.type || 'custom', raw);
        if (g.resp) { f.layout.owner = g.resp; f.layout.ownerName = g.respName; }
        changed++;
      } else {
        const home = (db.lots || []).find(l => up(l.dept) === g.dept && up(l.name) === g.lots[0]);
        if (!home) return;
        const ly = { id: `layout-${stamp}-${gi}`, name: g.name, type: 'custom', furnitureId: `MUEBLE-${stamp}-${gi}`, originalImage: '', image: '',
          crop: { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 }, items: pinned || buildTemplateItems('custom', raw) };
        deco(ly);
        if (g.resp) { ly.owner = g.resp; ly.ownerName = g.respName; }
        (home.layouts = home.layouts || []).push(ly);
        made++;
      }
    });
    // META del artículo = suma de la meta de cada piña donde está (si todas sus piñas la traen)
    const touched = new Set();
    plan.groups.forEach(g => Object.keys(g.goals || {}).forEach(k => touched.add(C.zeroKey(k))));
    recomputeGoals(touched);
    db.moves.push({ id: stamp + 1, type: 'MUEBLES DESDE CATÁLOGO', detail: `NUEVOS: ${made}, ACTUALIZADOS: ${changed}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render();
    toast(`CATÁLOGO IMPORTADO · MUEBLES NUEVOS: ${made}, ACTUALIZADOS: ${changed}.`);
  }
  function recomputeGoals(touched) {
    if (touched.size) {
      const lays = [];
      (db.lots || []).forEach(l => (l.layouts || []).forEach(ly => lays.push(ly)));
      db.products.forEach(p => {
        const zk = C.zeroKey(p.sku);
        if (!touched.has(zk)) return;
        let sum = 0, okAll = true, n = 0;
        lays.forEach(ly => {
          if (!(ly.items || []).some(it => C.zeroKey(it.sku) === zk)) return;
          n++;
          const gk = Object.keys(ly.goals || {}).find(k => C.zeroKey(k) === zk);
          if (gk === undefined) okAll = false; else sum += Number(ly.goals[gk]) || 0;
        });
        if (n && okAll) p.goal = sum;
      });
    }
  }
  /** Layouts › tabla (un mueble): corrige el 0 y NO crea artículos que no están en el catálogo. */
  function fixLayoutSkus(items) {
    const idx = C.skuIndex(db.products);
    const have = new Set((db.products || []).map(p => up(p.sku)));
    const missing = [];
    let fixed = 0;
    (items || []).forEach(x => {
      if (!x.sku || x.sku.startsWith('PENDIENTE-') || have.has(x.sku)) return;
      const res = C.resolveSku(x.sku, idx);
      if (res.sku) {
        x.sku = res.sku; fixed++;
        const p = db.products.find(q => up(q.sku) === res.sku);
        if (p && (!x.name || /^POSICI/.test(x.name))) x.name = up(p.name);
        return;
      }
      missing.push(`POS. ${x.pos}: ${x.sku}`);
    });
    if (fixed) setTimeout(() => toast(fixed + ' CÓDIGO(S) CORREGIDOS POR EL 0 INICIAL.'), 1800);
    if (missing.length) alert(`ESTOS SKU NO ESTÁN EN EL CATÁLOGO Y NO SE CREARON (${missing.length}):\n\n${missing.join('\n')}\n\nQUEDAN EN EL MUEBLE PARA QUE LOS REVISES: AGRÉGALOS AL CATÁLOGO O CORRIGE EL CÓDIGO EN EL EDITOR.`);
  }

  /* ------------------------ ALPHA 1.2.1 · tarjetas plegables ------------------------ */
  const FOLD_KEY = 'suc301.alpha.fold';
  function foldGet() { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function foldPut(o) { try { localStorage.setItem(FOLD_KEY, JSON.stringify(o)); } catch (e) { /* sin almacenamiento */ } }
  function ownText(h) {
    let t = '';
    h.childNodes.forEach(n => { if (n.nodeType === 3) t += n.textContent; });
    return up(t || h.textContent);
  }
  function foldKey(h) { return page + '|' + ownText(h).replace(/\([^)]*\)/g, '').replace(/\d+/g, '#').replace(/[▸▾]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70); }
  function foldable(card) {
    if (card.classList.contains('alpha-sync') || card.classList.contains('alpha-nofold')) return null;
    if (card.parentElement && card.parentElement.closest('.card')) return null;
    if (card.querySelector('#countArea')) return null;          // checklist: los círculos siempre a la vista
    if (card.children.length < 2) return null;
    const head = card.firstElementChild;
    const h = head.tagName === 'H3' ? head : head.querySelector('h3');
    if (!h) return null;
    if (/^DETALLE INVENTARIO F/.test(ownText(h).trim())) return null;   // captura de un inventario abierto
    return { head, h };
  }
  function pendingIn(card) {
    const rows = new Set();
    card.querySelectorAll('.pill.red:not(.alpha-fpill)').forEach(p => { const tr = p.closest('tr'); if (tr) rows.add(tr); });
    return rows.size + card.querySelectorAll('.alpha-warn').length;
  }
  function applyFolds() {
    const view = document.getElementById('view');
    if (!view || db.loggedOut) return;
    const state = foldGet();
    const cards = [];
    view.querySelectorAll('.card').forEach(card => {
      const f = foldable(card);
      if (!f) return;
      const key = foldKey(f.h);
      const closed = state[key] ? state[key] !== 'open' : state.__default !== 'open';
      card.classList.add('alpha-fold');
      card.classList.toggle('alpha-closed', closed);
      card.dataset.foldKey = key;
      f.head.classList.add('alpha-fold-head');
      if (!f.h.querySelector('.alpha-arrow')) f.h.insertAdjacentHTML('afterbegin', '<span class="alpha-arrow"></span>');
      const n = pendingIn(card);
      let b = f.h.querySelector('.alpha-pend');
      if (n && !b) { f.h.insertAdjacentHTML('beforeend', `<span class="alpha-pend">${n} ⚠</span>`); }
      f.head.onclick = ev => {
        if (ev.target.closest('button, select, input, textarea, a, label')) return;
        const s = foldGet(), now = card.classList.toggle('alpha-closed');
        s[key] = now ? 'closed' : 'open';
        foldPut(s);
      };
      cards.push(card);
    });
    const bar = view.querySelector('.alpha-foldbar');
    if (cards.length >= 2 && !bar) {
      const html = `<div class="alpha-foldbar"><button type="button" class="btn small secondary" onclick="Alpha.foldAll(false)">▾ ABRIR TODO</button><button type="button" class="btn small secondary" onclick="Alpha.foldAll(true)">▸ CERRAR TODO</button></div>`;
      const head = view.querySelector('.pagehead');
      if (head) head.insertAdjacentHTML('afterend', html); else view.insertAdjacentHTML('afterbegin', html);
    }
  }
  function foldAll(close) {
    const s = foldGet();
    document.querySelectorAll('#view .card.alpha-fold').forEach(c => {
      c.classList.toggle('alpha-closed', close);
      s[c.dataset.foldKey] = close ? 'closed' : 'open';
    });
    foldPut(s);
  }

  return {
    LABEL, init() {
      const nav = document.getElementById('nav');
      if (nav && !nav.querySelector('[data-page=evaluation]')) {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.page = 'evaluation'; b.innerHTML = '★ &nbsp; EVALUACIÓN';
        const adm = nav.querySelector('[data-page=admin]'); nav.insertBefore(b, adm || null);
      }
      wrapAll(); wrapSearchSetters(); render();
    },
    openFicha, close, printQr, setOwner, countMueble, star, saveEval, openEvalList,
    openBring, toggleBring(v) { st.bring = !!v; render(); }, bringFilter(v) { st.bringFilter = v; render(); }, bring, printBring,
    bellToggle, motiveOk, motiveCancel,
    pickImport, applyImport, cancelImport, countAction, refreshUnknown() { loadUnknown(); }, unknownApply,
    quickToggle, quickCode, quickAdd, quickUndo, setQuickRef(v) { st.quickRef = up(v); },
    noMovementTab, scoresTab, onReportTab, nomoveLoad, exportNomove, loadHistory, exportScores,
    layoutsForLot, deptMuebles, renderMueblePicker, openSessionFor, _sessionCounted: sessionCounted,
    saveCfg, publish, weeklyNow, wipeCatalog, findDuplicates, mergeGroup, deleteCount, deletePhys,
    fixLayoutSkus, foldAll, _buildMueblePlan: buildMueblePlan, deleteMueble, _muebleKey: muebleKey,
    faultCell, hasFault, openFault, saveFault, faultBack, nextMueble, showPhoto, photoClose, faultFromList, zeroFix, auditCatalog, finishChecklist, evaluationView, evSet, faultListAdd, faultListDel, saveEvCfg, autoCloseSurtido,
    resetFromPlan, exportCatalog, whereSku, locCount, posLabel, _parsePositions: parsePositions, _loadPinas: loadPinas,
    themeSave, _themeNow: themeNow, _applyTheme: applyTheme, _mus: mus, musicToggle, themeFetch,
    pubOpen, pubClose, pubSet, pubLoad, pubScan, _pub: pub,
    setAttn, notiEnable, lblSet, lblSearch, lblPick, lblAll, lblPrint, tutorials, tutClose, tutMissing, _notiScan: notiScan, _attentionRows: attentionRows, _labelsHtml: labelsHtml,
    setQkMode, camOpen, camClose, camQtyOk, camQtyCancel, _camRead: camRead, moveSelectors, mvSet,
    softRefresh, checklistSearchInput, _doSoft: doSoft, openGeneralFor, authorizeDept, genSet, _legacyOpen: legacyOpen, _openGeneral: openGeneral,
    _st: st, _askMotives: askMotives, _countDiffs: countDiffs,
    fillAll, goNext, stopNext, celebClose, animSet, _celebMueble: celebrateMueble, _celebAll: celebrateAll, avatarPick, avatarSave, catMore, exportUnplaced, bajaUnplaced, trLoad, trClear, _trParse: trParse, _toUnit: toUnit, porLlegar, trArrived, auditOpen, auditExport, fModeOn, fModeOff, fPick, fApply, voice, voiceHelp, _voiceDo: voiceDo, _vKey: vKey, _vSku: vSku, _auditData: auditData, _trailerSync: trailerSync, _XL: XL, _catSvg: catSvg, kudosAsk, kudosGive, kudoOk, _personStats: personStats, _cycleStats: cycleStats, quickClose, quickFull, cgToggle, bfSet, purgeProducts, purgeLots, _readSwaps: readSwaps, _pendingByDept: pendingByDept, _posGoal: posGoal, _nextMueble: nextFor,
    guideNext, guideDone, guideShow, guideResetAsk, guideReset, helpOpen, pickAgain, toStep3, grpOpen, backupNow, _G: G, _guideCheck: guideCheck, _home: homeHtml
  };
})();
window.Alpha = Alpha;
Alpha.init();
