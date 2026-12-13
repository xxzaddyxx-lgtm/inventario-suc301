/* ALPHA.JS · ALPHA 1.1 · No editar: se genera desde build/alpha_core.js + build/alpha.src.js */
/* ALPHA CORE · Reglas compartidas entre el servidor (Apps Script) y la app (PWA).
 * build.py copia este archivo idéntico a apps-script/AlphaCore.gs y a pwa/alpha.js.
 * Sin acceso a pantalla ni a Sheets: solo cálculos a partir de los datos. */
const AlphaCore = (function () {
  const DAY = 86400000;
  const DEFAULTS = { motiveLimit: 5, warnDays: 10, staleDays: 15, autoWeight: 60 };
  const MOTIVES = ['ERROR DE CONTEO ANTERIOR', 'MERCANCÍA DAÑADA', 'FALTANTE / NO SE ENCONTRÓ', 'SE PASÓ A OTRO MUEBLE', 'OTRO'];
  const CRITERIA = [['acomodo', 'ACOMODO'], ['limpieza', 'LIMPIEZA'], ['etiquetas', 'ETIQUETAS'], ['exhibicion', 'EXHIBICIÓN COMPLETA']];
  const U = v => String(v == null ? '' : v).trim().toUpperCase();
  const N = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  function config(settingsAlpha) {
    const s = settingsAlpha || {};
    const c = {
      motiveLimit: Math.max(0, Math.round(N(s.motiveLimit, DEFAULTS.motiveLimit))),
      staleDays: Math.max(1, Math.round(N(s.staleDays, DEFAULTS.staleDays))),
      autoWeight: Math.min(100, Math.max(0, Math.round(N(s.autoWeight, DEFAULTS.autoWeight))))
    };
    c.warnDays = Math.min(c.staleDays, Math.max(0, Math.round(N(s.warnDays, Math.round(c.staleDays * 2 / 3)))));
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
    const out = [];
    (lots || []).forEach(l => {
      if (!l || l.active === false) return;
      (l.layouts || []).forEach(ly => {
        if (!ly || !ly.id) return;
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

  /* ------------------------------- importación Excel ------------------------------- */
  /**
   * Lee el reporte de inventario de bodega por POSICIÓN (sin fila de títulos):
   * C = vendedor, D = fecha, G = SKU, H = lote, K = cantidad. Las demás columnas se ignoran.
   */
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
      rows.push({ sku, lot: U(r[7]), qty });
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

  return { DEFAULTS, MOTIVES, CRITERIA, config, minOf, maxOf, target, light, muebles, lastCounts, daysSince, staleLevel, toBring, bySku,
    weekOf, addDays, ymd, evalPct, scores, pendingEvaluations, parseWarehouseRows, normDate, canonical };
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
  const LABEL = 'ALPHA 1.1';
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
  const RO_ALLOW = /setWhFilter|setReportFilter|setReportTab|setInvFilter|setResupplyFilter|export|download|selectDept|selectLot|selectLayout|go\(|checklistSearch|loadKardex|openPhysicalInventory|drawCount|toggleCameraScanner|stopCameraScanner|applyQuickScan|scanQuery|Alpha\.(open|close|print|bell|set|nomove|loadHistory|bringFilter|toggleBring|refresh)|showCounts|closeSideMenu|logoutSession|syncNow/;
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
    if (isAdm()) {
      const pend = C.pendingEvaluations(data(), lastWeek());
      if (pend.length) items.push({ n: 1, text: `FALTA EVALUAR ${pend.length} MUEBLE(S) DE LA SEMANA PASADA (${fmtWeek(lastWeek())})`, act: "Alpha.openEvalList()" });
    }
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
        <div class="field"><label>POSICIONES</label><div><strong>${m.items.length}</strong></div></div>
      </div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.countMueble('${esc(m.id)}')">CONTAR</button>
        <button type="button" class="btn secondary" onclick="Alpha.openBring('${esc(m.id)}')">BAJAR MERCANCÍA (${rows.length})</button>
        <button type="button" class="btn secondary" onclick="Alpha.printQr('${esc(m.id)}')">IMPRIMIR QR</button>
        <button type="button" class="btn secondary" onclick="Alpha.close()">CERRAR</button></div>
      <h3>PENDIENTES DE BAJAR (${rows.length})</h3>
      ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>POS.</th><th>SKU</th><th>DESCRIPCIÓN</th><th>PISO</th><th>BODEGA</th><th>A BAJAR</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(String(r.pos))}</td><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.floor}</td><td>${r.warehouse}</td><td><strong>${r.qty}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">NADA POR BAJAR: EL MUEBLE NO TIENE ARTÍCULOS EN ROJO.</div>'}
      <h3>EVALUACIÓN DE ORDEN</h3>
      ${evalBlock(m, ev, evPrev)}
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
  function setOwner(id, uid) {
    if (!isAdm()) return toast('SOLO EL ADMINISTRADOR ASIGNA RESPONSABLES.');
    const f = findLayout(id);
    if (!f) return;
    const u = (db.users || []).find(x => x.id === uid);
    f.layout.owner = uid || '';
    f.layout.ownerName = uid ? up(u ? u.fullName : f.layout.ownerName || '') : '';
    save(); toast(uid ? 'RESPONSABLE ASIGNADO: ' + f.layout.ownerName : 'MUEBLE SIN RESPONSABLE.');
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
    const known = imp.parsed.rows.filter(r => P[r.sku]), unk = imp.parsed.rows.filter(r => !P[r.sku]);
    const pieces = known.reduce((a, r) => a + r.qty, 0);
    const isCount = imp.target === 'count';
    return `<div class="alpha-preview">
      <div class="notice">ARCHIVO <strong>${esc(imp.fileName)}</strong> · ${imp.parsed.lines} RENGLONES · ${imp.parsed.rows.length} CÓDIGOS · VENDEDOR <strong>${esc(imp.parsed.vendor || '—')}</strong> · FECHA <strong>${esc(imp.parsed.date || '—')}</strong>
        <br>${isCount ? 'SE AGREGA AL CONTEO GENERAL ABIERTO' : `SE SUMAN <strong>${pieces}</strong> PIEZAS A BODEGA EN ${known.length} ARTÍCULOS`}${unk.length ? ` · <strong>${unk.length}</strong> CÓDIGO(S) NO ESTÁN EN EL CATÁLOGO (EN GRIS)` : ''}.</div>
      ${st.impDup ? `<div class="notice alpha-warn">${esc(st.impDup)}</div>` : ''}
      <div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>LOTE (ARCHIVO)</th><th>DESCRIPCIÓN</th><th>BODEGA ACTUAL</th><th>${isCount ? 'CONTADO' : 'SUMA'}</th>${isCount ? '' : '<th>QUEDARÁ</th>'}</tr></thead><tbody>
      ${imp.parsed.rows.map(r => { const p = P[r.sku]; return p ? `<tr><td>${esc(r.sku)}</td><td>${esc(r.lot)}</td><td>${esc(p.name)}</td><td>${p.warehouse}</td><td><strong>${isCount ? '' : '+'}${r.qty}</strong></td>${isCount ? '' : `<td><strong>${p.warehouse + r.qty}</strong></td>`}</tr>` : `<tr class="alpha-unknown"><td>${esc(r.sku)}</td><td>${esc(r.lot)}</td><td>NO ESTÁ EN EL CATÁLOGO</td><td>—</td><td>${r.qty}</td>${isCount ? '' : '<td>—</td>'}</tr>`; }).join('')}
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
    if (page === 'warehouse') render();
  }
  async function loadUnknown(silent) {
    try { const r = await call('wh.unknown'); st.unknown = r.rows; if (!silent && page === 'warehouse') render(); } catch (e) { /* sin conexión */ }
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
      <h3>QUEDARÁN EN 0 (NO VINIERON EN NINGÚN ARCHIVO) · ${s.toZero}</h3>
      ${s.toZeroList.length ? `<div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>BODEGA ANTES</th></tr></thead><tbody>${s.toZeroList.map(r => `<tr><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.before}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">NINGUNO.</div>'}
      <h3>MAYORES DIFERENCIAS</h3>
      ${s.changesList.length ? `<div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>DESCRIPCIÓN</th><th>ANTES</th><th>DESPUÉS</th><th>DIFERENCIA</th></tr></thead><tbody>${s.changesList.slice(0, 100).map(r => `<tr><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${r.before}</td><td>${r.after}</td><td><strong>${r.after - r.before > 0 ? '+' : ''}${r.after - r.before}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN DIFERENCIAS.</div>'}
      ${s.unknownList.length ? `<h3>CÓDIGOS QUE NO ESTÁN EN EL CATÁLOGO · ${s.unknown}</h3><div class="muted">SE GUARDARÁN EN LA PESTAÑA "SKU NO ENCONTRADOS" (LA LISTA ANTERIOR SE REEMPLAZA).</div>` : ''}
      <div class="notice alpha-warn">AL CONFIRMAR, LA BODEGA SE REEMPLAZA COMPLETA CON ESTE CONTEO. EL PISO NO SE TOCA. CADA CAMBIO QUEDA EN EL KARDEX COMO "CONTEO GENERAL".</div>
      <div class="actions"><button type="button" class="btn danger" onclick="Alpha.countAction('confirm')">CONFIRMAR Y REEMPLAZAR BODEGA</button><button type="button" class="btn secondary" onclick="Alpha.close()">REVISAR DESPUÉS</button></div>`);
  }

  function quickPanel() {
    if (!st.quick) return '';
    const total = st.quickList.reduce((a, x) => a + x.qty, 0);
    return `<div class="alpha-quick">
      <div class="formrow">
        <div class="field"><label>REFERENCIA (FACTURA / RECEPCIÓN)</label><input id="qkRef" value="${esc(st.quickRef)}" oninput="Alpha.setQuickRef(this.value)" placeholder="EJ. FACTURA 5521"></div>
        <div class="field"><label>1. ESCANEA EL CÓDIGO</label><input id="qkCode" autocomplete="off" placeholder="ESCANEA O ESCRIBE EL SKU" onkeydown="if(event.key==='Enter'){event.preventDefault();Alpha.quickCode()}"></div>
        <div class="field"><label>2. CANTIDAD Y ENTER</label><input id="qkQty" type="number" min="1" step="1" value="1" onkeydown="if(event.key==='Enter'){event.preventDefault();Alpha.quickAdd()}"></div>
      </div>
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
    p.warehouse += q;
    db.moves.push({ id: Date.now(), sku: p.sku, type: 'ENTRADA', qty: q, note: 'MODO RÁPIDO' + (st.quickRef ? ' · ' + up(st.quickRef) : ''), at: new Date().toISOString(), user: up(db.user) });
    st.quickList.push({ sku: p.sku, name: p.name, qty: q });
    st.quickSku = null;
    save(); render();
    setTimeout(() => { const c = document.getElementById('qkCode'); if (c) { c.value = ''; c.focus(); } const m = document.getElementById('qkMsg'); if (m) m.innerHTML = `${pill('green', '✔ ' + p.sku)} ${esc(p.name)} · +${q} REGISTRADO`; }, 30);
  }
  function quickUndo() {
    const last = st.quickList.pop();
    if (!last) return;
    const p = db.products.find(x => x.sku === last.sku);
    if (p) {
      p.warehouse = Math.max(0, p.warehouse - last.qty);
      db.moves.push({ id: Date.now(), sku: p.sku, type: 'CORRECCIÓN MODO RÁPIDO', qty: -last.qty, note: 'SE DESHIZO LA ÚLTIMA CAPTURA' + (st.quickRef ? ' · ' + up(st.quickRef) : ''), at: new Date().toISOString(), user: up(db.user) });
      save();
    }
    render(); toast('SE DESHIZO: ' + last.sku + ' (' + last.qty + ' PZ).');
    setTimeout(() => document.getElementById('qkCode')?.focus(), 30);
  }
  function quickToggle(v) { st.quick = !!v; if (!v) { st.quickList = []; st.quickSku = null; } render(); if (v) setTimeout(() => document.getElementById('qkCode')?.focus(), 40); }

  function unknownCard() {
    const u = st.unknown;
    if (!u || !u.length) return '';
    const ready = u.filter(x => x.inCatalog);
    return `<div class="card alpha-card"><h3>SKU NO ENCONTRADOS (${u.length}) <button type="button" class="btn small secondary" onclick="Alpha.refreshUnknown()">ACTUALIZAR</button></h3>
      <div class="muted">CÓDIGOS QUE VINIERON EN UN EXCEL PERO NO EXISTEN EN EL CATÁLOGO. NO MOVIERON EXISTENCIAS. TAMBIÉN ESTÁN EN LA PESTAÑA "SKU NO ENCONTRADOS" DE SHEETS.</div>
      ${ready.length ? `<div class="notice">${ready.length} YA SE DIERON DE ALTA EN EL CATÁLOGO: PUEDES AGREGAR SUS PIEZAS A BODEGA.</div>` : ''}
      <div class="tablewrap alpha-scroll"><table><thead><tr><th>SKU</th><th>LOTE</th><th>CANTIDAD</th><th>VENDEDOR</th><th>ARCHIVO</th><th>ACCIÓN</th></tr></thead><tbody>${u.slice(0, 200).map(x => `<tr class="${x.inCatalog ? '' : 'alpha-unknown'}"><td>${esc(x.sku)}</td><td>${esc(x.lot)}</td><td>${x.qty}</td><td>${esc(x.vendor)}</td><td>${esc(x.file)}</td>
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
    let scores = C.scores(data(), thisWeek(), Date.now());
    if (!isAdm() && !isSup()) scores = scores.filter(s => u && s.userId === u.id);
    const hist = st.history || [];
    return `<div class="notice">SEMANA ACTUAL (EN VIVO) E HISTORIAL GUARDADO CADA LUNES CON EL REPORTE SEMANAL.${!isAdm() && !isSup() ? ' SOLO VES TU PROPIO PUNTAJE.' : ''}</div>
      <h3>SEMANA ACTUAL · ${fmtWeek(thisWeek())}</h3>
      ${scores.length ? `<div class="tablewrap"><table><thead>${SCORE_HEAD}</thead><tbody>${scores.map((s, i) => scoreRow(s, i + 1)).join('')}</tbody></table></div>` : '<div class="empty">SIN RESPONSABLES CON MUEBLES ASIGNADOS.</div>'}
      <h3>HISTORIAL <button type="button" class="btn small secondary" onclick="Alpha.loadHistory()">ACTUALIZAR</button> <button type="button" class="btn small secondary" onclick="Alpha.exportScores()">EXPORTAR A EXCEL (.XLSX)</button></h3>
      ${hist.length ? `<div class="tablewrap"><table><thead><tr><th>SEMANA</th><th>RESPONSABLE</th><th>MUEBLES</th><th>AUTOMÁTICO</th><th>EVALUACIÓN</th><th>PUNTAJE</th></tr></thead><tbody>${hist.map(h => `<tr><td>${esc(fmtWeek(h.week))}</td><td>${esc(h.name)}</td><td>${h.muebles}</td><td>${h.auto}</td><td>${h.evalScore === null ? 'SIN EVALUAR' : h.evalScore}</td><td><span class="alpha-score">${h.total}</span></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${navigator.onLine ? 'TODAVÍA NO HAY SEMANAS GUARDADAS (SE GUARDAN LOS LUNES A LAS 7:00).' : 'SIN CONEXIÓN.'}</div>`}`;
  }
  function exportScores() {
    const aoa = [['SEMANA', 'RESPONSABLE', 'MUEBLES', 'AUTOMÁTICO', 'EVALUACIÓN', 'PUNTAJE']].concat((st.history || []).map(h => [h.week, h.name, h.muebles, h.auto, h.evalScore === null ? 'SIN EVALUAR' : h.evalScore, h.total]));
    xlsx(aoa, 'PUNTAJES', 'SUC301_PUNTAJES_DE_ORDEN.xlsx');
  }

  /* ------------------------------------- administración ------------------------------------- */
  function adminCard() {
    if (!isAdm()) return '';
    const c = cfg();
    const users = (db.users || []).filter(u => u.active !== false && u.role !== 'SUPERVISOR');
    const ms = allMuebles().sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lotName, b.lotName) || cmpAlpha(a.name, b.name));
    const pub = st.publish;
    return `<div class="card section alpha-card"><h3>${LABEL} · CONTROL Y EQUIPO</h3>
      <h4>PUBLICAR CAMBIOS HECHOS EN SHEETS</h4>
      <div class="muted">EDITA O AGREGA ARTÍCULOS EN LA PESTAÑA <strong>PRODUCTOS</strong> DE GOOGLE SHEETS Y DESPUÉS PULSA EL BOTÓN. SE REVISAN SKU REPETIDO, DEPARTAMENTO, LOTE Y NÚMEROS; LAS FILAS CON ERROR SE MARCAN EN LA HOJA (COLUMNA error_publicacion) Y NO SE PUBLICAN.</div>
      <div class="actions"><button type="button" class="btn" onclick="Alpha.publish()">PUBLICAR CAMBIOS HECHOS EN SHEETS</button></div>
      ${pub ? `<div class="notice">${esc(pub.message)}</div>${pub.errors && pub.errors.length ? `<div class="tablewrap"><table><thead><tr><th>FILA</th><th>SKU</th><th>ERROR</th></tr></thead><tbody>${pub.errors.map(e => `<tr><td>${e.row}</td><td>${esc(e.sku)}</td><td>${esc(e.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}` : ''}
      <h4>REPORTE SEMANAL</h4>
      <div class="muted">CADA LUNES A LAS 7:00 (HORA DE LA PAZ, BCS) SE GUARDA EN DRIVE, CARPETA "INVENTARIO SUC 301 · REPORTES", CON FALTANTES, EXCEDENTES, DIFERENCIAS CONTRA INTELISIS, MOVIMIENTOS DE LA SEMANA Y PUNTAJES. SI EVALUASTE TARDE, GENÉRALO DE NUEVO.</div>
      <div class="actions"><button type="button" class="btn secondary" onclick="Alpha.weeklyNow()">GENERAR REPORTE DE LA SEMANA PASADA AHORA</button></div>
      <h4>LÍMITES CONFIGURABLES</h4>
      <div class="formrow">
        <div class="field"><label>MOTIVO OBLIGATORIO SI LA DIFERENCIA ES MAYOR A (PIEZAS)</label><input type="number" min="0" id="cfgMotive" value="${c.motiveLimit}"></div>
        <div class="field"><label>VERDE HASTA (DÍAS SIN CONTAR)</label><input type="number" min="0" id="cfgWarn" value="${c.warnDays}"></div>
        <div class="field"><label>ATRASADO DESPUÉS DE (DÍAS)</label><input type="number" min="1" id="cfgStale" value="${c.staleDays}"></div>
        <div class="field"><label>PUNTAJE: % AUTOMÁTICO (EL RESTO ES EVALUACIÓN)</label><input type="number" min="0" max="100" id="cfgAuto" value="${c.autoWeight}"></div>
      </div><button type="button" class="btn secondary" onclick="Alpha.saveCfg()">GUARDAR LÍMITES</button>
      <h4>RESPONSABLE POR MUEBLE (${ms.filter(m => m.owner).length} DE ${ms.length} ASIGNADOS) ${users.length ? '' : '<button type="button" class="btn small secondary" onclick="loadUsers()">CARGAR USUARIOS</button>'}</h4>
      <div class="tablewrap alpha-scroll"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>MUEBLE</th><th>RESPONSABLE</th><th></th></tr></thead><tbody>${ms.map(m => `<tr><td>${esc(m.dept)}</td><td>${esc(m.lotName)}</td><td>${esc(m.name)}</td>
        <td><select onchange="Alpha.setOwner('${esc(m.id)}',this.value)"><option value="">SIN RESPONSABLE</option>${users.map(u => `<option value="${esc(u.id)}" ${u.id === m.owner ? 'selected' : ''}>${esc(u.fullName)}</option>`).join('')}${m.owner && !users.some(u => u.id === m.owner) ? `<option value="${esc(m.owner)}" selected>${esc(m.ownerName)}</option>` : ''}</select></td>
        <td><button type="button" class="btn small secondary" onclick="Alpha.openFicha('${esc(m.id)}')">FICHA / QR</button></td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">NO HAY MUEBLES (LAYOUTS) CREADOS.</div></td></tr>'}</tbody></table></div>
    </div>`;
  }
  function saveCfg() {
    if (!isAdm()) return;
    const v = id => Number(document.getElementById(id).value);
    const n = { motiveLimit: v('cfgMotive'), warnDays: v('cfgWarn'), staleDays: v('cfgStale'), autoWeight: v('cfgAuto') };
    if (Object.values(n).some(x => !Number.isFinite(x) || x < 0)) return toast('REVISA LOS NÚMEROS.');
    if (n.warnDays > n.staleDays) return toast('"VERDE HASTA" NO PUEDE SER MAYOR QUE "ATRASADO DESPUÉS DE".');
    db.alphaSettings = C.config(n); save(); render(); toast('LÍMITES GUARDADOS PARA TODOS LOS USUARIOS.');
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
  async function weeklyNow() {
    if (!online()) return;
    toast('GENERANDO REPORTE…');
    try { const r = await call('report.weeklyNow'); toast(r.message); st.history = null; } catch (e) { toast(e.message || 'NO SE PUDO GENERAR.'); }
  }

  /* --------------------------------------- envolturas --------------------------------------- */
  function wrapAll() {
    const _render = render;
    render = function () {
      _render();
      try { afterRender(); } catch (e) { console.error('[ALPHA]', e); }
    };
    const _save = save;
    save = function (o) {
      if (isSup()) { toast('EL SUPERVISOR SOLO PUEDE CONSULTAR: EL CAMBIO NO SE GUARDÓ.'); try { Sync.discardLocal(); } catch (e) { /* */ } setTimeout(() => render(), 0); return; }
      return _save(o);
    };
    const _dashboard = dashboard;
    dashboard = function () {
      let h = _dashboard();
      h = h.replace('</div><div class="notice">SEMÁFORO', dashMetrics() + '</div><div class="notice">SEMÁFORO');
      return h + teamSection();
    };
    const _picker = renderLayoutPicker;
    renderLayoutPicker = function () { return decorateLayoutPicker(_picker()); };
    const _resupply = resupply;
    resupply = function () { const h = _resupply(); const i = h.indexOf('<div class="card">'); return i < 0 ? h + bringCard() : h.slice(0, i) + bringCard() + h.slice(i); };
    const _warehouse = warehouse;
    warehouse = function () {
      const h = _warehouse();
      setTimeout(() => loadWarehouseInfo(false), 0);
      const i = h.indexOf('<div class="card"><h3>REGISTRAR MOVIMIENTO DE BODEGA');
      return i < 0 ? h + warehouseCards() : h.slice(0, i) + warehouseCards() + h.slice(i);
    };
    const _admin = admin;
    admin = function () { if (isAdm() && !(db.users || []).length && navigator.onLine && !st.usersAsked) { st.usersAsked = true; setTimeout(() => loadUsers(), 0); } return _admin() + adminCard(); };
    const _login = loginView;
    loginView = function () { return _login().replace('<h2>INICIO DE SESIÓN · SUC. 301</h2>', `<h2>INICIO DE SESIÓN · SUC. 301</h2><div class="alpha-login-tag"><span class="alpha-tag">${LABEL}</span></div>`); };
    const _scan = applyQuickScan;
    applyQuickScan = function (code, target) {
      const v = up(code);
      if (v.startsWith(QR_PREFIX)) { scanQuery = ''; return openFicha(v.slice(QR_PREFIX.length)); }
      return _scan(code, target);
    };
    const _finish = finishCount;
    finishCount = async function (id) {
      const list = countDiffs(id);
      let answers = null;
      if (list.length) { answers = await askMotives(list, 'CONTEO DE PISO'); if (!answers) return; }
      _finish(id);
      const c = db.counts.find(x => x.id === id);
      if (answers && c && up(c.status) === 'COMPLETADO') { pushMotiveMoves(list, answers, 'CONTEO DE PISO'); save(); }
    };
    const _auth = authorizeAndApplyPhysDiffs;
    authorizeAndApplyPhysDiffs = async function (invId) {
      const s = db.physicalInventories.find(x => x.id === invId);
      if (!isAdmin() || !s || s.applied) return _auth(invId);
      const lim = cfg().motiveLimit, list = [];
      s.items.forEach(it => {
        const p = db.products.find(x => x.sku === it.sku);
        if (!p) return;
        const f = Number(it.countedFloor || 0), w = Number(it.countedWarehouse || 0);
        if (Math.abs(f - p.floor) > lim) list.push({ sku: p.sku, name: p.name, where: 'PISO · INV. FÍSICO', before: p.floor, after: f });
        if (Math.abs(w - p.warehouse) > lim) list.push({ sku: p.sku, name: p.name, where: 'BODEGA · INV. FÍSICO', before: p.warehouse, after: w });
      });
      let answers = null;
      if (list.length) { answers = await askMotives(list, 'INVENTARIO FÍSICO'); if (!answers) return; }
      _auth(invId);
      if (answers && s.applied) { pushMotiveMoves(list, answers, 'AJUSTE INVENTARIO FÍSICO'); save(); }
    };
  }

  function afterRender() {
    document.body.classList.toggle('alpha-readonly', isSup());
    if (!db.loggedOut && Sync.hasSession() && !Sync.needsFirstSync()) {
      if (page === 'checklist' && !document.querySelector('.alpha-today')) {
        const head = document.querySelector('#view .pagehead');
        if (head) head.insertAdjacentElement('afterend', countTodayStrip());
      }
    }
    renderBell();
    applyReadOnly();
  }

  return {
    LABEL, init() { wrapAll(); render(); },
    openFicha, close, printQr, setOwner, countMueble, star, saveEval, openEvalList,
    openBring, toggleBring(v) { st.bring = !!v; render(); }, bringFilter(v) { st.bringFilter = v; render(); }, bring, printBring,
    bellToggle, motiveOk, motiveCancel,
    pickImport, applyImport, cancelImport, countAction, refreshUnknown() { loadUnknown(); }, unknownApply,
    quickToggle, quickCode, quickAdd, quickUndo, setQuickRef(v) { st.quickRef = up(v); },
    noMovementTab, scoresTab, onReportTab, nomoveLoad, exportNomove, loadHistory, exportScores,
    saveCfg, publish, weeklyNow,
    _st: st, _askMotives: askMotives, _countDiffs: countDiffs
  };
})();
window.Alpha = Alpha;
Alpha.init();
