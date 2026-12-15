/*****************************************************************************************
 * SYNC.JS · INVENTARIO SUC. 301 — Comunicación con Apps Script, sesión, IndexedDB y
 * sincronización por cambios (cola persistente + fusión de 3 vías + imágenes en caché).
 *
 *  · La PWA nunca sube el estado completo: calcula qué registros cambiaron respecto de la
 *    última versión confirmada por el servidor ("base") y envía solo esos, en un lote con
 *    identificador único guardado en IndexedDB antes de enviarse. Si se corta la conexión,
 *    el mismo lote se reenvía y el servidor lo reconoce: no se duplica.
 *  · Lo que llega del servidor se fusiona con lo que el usuario hizo mientras tanto.
 *****************************************************************************************/
/* Fusión de 3 vías: copia idéntica de Sync.gs */
const Merge = (function () {
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isNum = v => typeof v === 'number' && isFinite(v);
  function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (isObj(v)) { const o = {}; Object.keys(v).sort().forEach(k => { if (v[k] !== undefined) o[k] = canon(v[k]); }); return o; }
    return v;
  }
  function eq(a, b) {
    if (a === b) return true;
    if (a == null && b == null) return true;
    return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  }
  const KEYS = ['_uid', 'id', 'posKey', 'pos', 'sku'];
  function arrKey(arr) {
    if (!arr.length) return null;
    for (let i = 0; i < KEYS.length; i++) {
      const k = KEYS[i];
      const vals = arr.map(x => (isObj(x) ? x[k] : undefined));
      if (vals.every(v => v !== undefined && v !== '' && v !== null)) return k;
    }
    return null;
  }
  /**
   * b: base, l: local, s: servidor. ctx = { delta: ['floor','warehouse'], prefer: 'server'|'local', onConflict(path, s, l, reason) }
   */
  function merge3(b, l, s, path, ctx) {
    path = path || [];
    if (eq(l, b)) return s;
    if (eq(s, b)) return l;
    if (eq(l, s)) return l;
    if (ctx.delta && path.length === 1 && ctx.delta.indexOf(path[0]) >= 0 && isNum(b) && isNum(l) && isNum(s)) {
      let v = s + (l - b);
      if (v < 0) { if (ctx.onConflict) ctx.onConflict(path, s, l, 'EXISTENCIA NEGATIVA AJUSTADA A 0'); v = 0; }
      return v;
    }
    if (isObj(l) && isObj(s) && (b == null || isObj(b))) {
      const bb = isObj(b) ? b : {};
      const out = {};
      const keys = {};
      [bb, l, s].forEach(o => Object.keys(o).forEach(k => { keys[k] = true; }));
      Object.keys(keys).forEach(k => {
        const r = merge3(bb[k], l[k], s[k], path.concat(k), ctx);
        if (r !== undefined) out[k] = r;
      });
      return out;
    }
    if (Array.isArray(l) && Array.isArray(s)) {
      const bArr = Array.isArray(b) ? b : [];
      const k = arrKey(bArr.concat(l, s));
      if (k) {
        const idx = a => { const m = {}; a.forEach(x => { m[String(x[k])] = x; }); return m; };
        const bm = idx(bArr), lm = idx(l), sm = idx(s);
        const order = [];
        const seen = {};
        s.concat(l).forEach(x => { const id = String(x[k]); if (!seen[id]) { seen[id] = true; order.push(id); } });
        const out = [];
        order.forEach(id => {
          const r = merge3(bm[id], lm[id], sm[id], path.concat(id), ctx);
          if (r !== undefined) out.push(r);
        });
        return out;
      }
    }
    if (ctx.onConflict) ctx.onConflict(path, s, l, 'CAMBIO SIMULTÁNEO');
    return ctx.prefer === 'local' ? l : s;
  }
  return { merge3, eq, canon };
})();

const Sync = (() => {
  'use strict';
  const CFG = window.SUC301_CONFIG || {};
  const API = String(CFG.API_URL || '').trim();
  const LS_STATE = 'suc301_state_v9';
  const LS_SESSION = 'suc301_session_v9';
  const IDB_NAME = 'suc301_pwa_v9';
  const COLS = ['products', 'depts', 'lots', 'counts', 'physicalInventories', 'orders', 'intelisis', 'settings', 'moves', 'conflicts', 'lotTransfers', 'evaluations'];
  const APPEND = { moves: true, conflicts: true, lotTransfers: true };
  const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  let app = null;                 // { get, set, render, mergeImportedData, toast }
  let session = loadSession();    // { token, user, expiresAt }
  let base = { rev: 0, recs: emptyRecs() };
  let blankFn = null;
  let pending = null;             // lote en vuelo persistido
  let ready = false;
  let syncing = false;
  let syncTimer = null;
  let persistTimer = null;
  let renderDeferred = false;
  const imgMem = {};
  const imgLoading = {};
  const status = { online: navigator.onLine, lastSync: '', pendingCount: 0, error: '', serverSeeded: null, firstSyncDone: false };

  /* ----------------------------------- utilidades ----------------------------------- */
  function emptyRecs() { const r = {}; COLS.forEach(c => { r[c] = {}; }); return r; }
  const clone = v => JSON.parse(JSON.stringify(v));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
  const hhmm = () => new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  function loadSession() {
    try {
      const s = JSON.parse(localStorage.getItem(LS_SESSION) || 'null');
      if (s && s.token && s.user && (!s.expiresAt || new Date(s.expiresAt) > new Date())) return s;
    } catch (e) { /* sin sesión */ }
    return null;
  }
  function saveSession(s) {
    session = s;
    try { s ? localStorage.setItem(LS_SESSION, JSON.stringify(s)) : localStorage.removeItem(LS_SESSION); } catch (e) { /* memoria */ }
  }

  /* ------------------------------------ IndexedDB ------------------------------------ */
  let idbP = null;
  function idb() {
    if (idbP) return idbP;
    idbP = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('img')) d.createObjectStore('img');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return idbP;
  }
  async function idbGet(store, key) {
    try {
      const d = await idb();
      return await new Promise(res => { const r = d.transaction(store, 'readonly').objectStore(store).get(key); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); });
    } catch (e) { return null; }
  }
  async function idbPutMany(store, entries) {
    try {
      const d = await idb();
      return await new Promise(res => {
        const tx = d.transaction(store, 'readwrite');
        entries.forEach(([k, v]) => { if (v === null) tx.objectStore(store).delete(k); else tx.objectStore(store).put(v, k); });
        tx.oncomplete = () => res(true); tx.onerror = () => res(false);
      });
    } catch (e) { return false; }
  }

  /* ------------------------------------- API HTTP ------------------------------------- */
  /** Versión dentro de Apps Script: usa google.script.run (misma API, mismas validaciones). */
  const GSR = CFG.APPS_SCRIPT && window.google && google.script && google.script.run ? google.script.run : null;
  function viaScriptRun(bodyText) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(txt => resolve(txt))
        .withFailureHandler(() => reject({ code: 'NETWORK', message: 'SIN CONEXIÓN CON EL SERVIDOR.' }))
        .apiCall(bodyText);
    });
  }

  async function api(action, payload, opts) {
    opts = opts || {};
    if (!API && !GSR) throw { code: 'CONFIG', message: 'FALTA CONFIGURAR LA URL DEL SERVIDOR EN config.js.' };
    const bodyText = JSON.stringify({ action, token: opts.noAuth ? undefined : session && session.token, payload: payload || {}, ua: navigator.userAgent.slice(0, 160) });
    let json = null;
    if (GSR) {
      let txt;
      try { txt = await viaScriptRun(bodyText); } catch (e) { setOnline(false); throw e; }
      setOnline(true);
      try { json = JSON.parse(txt); } catch (e) { throw { code: 'NETWORK', message: 'RESPUESTA INVÁLIDA DEL SERVIDOR.' }; }
    } else {
      let res;
      try {
        res = await fetch(API, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: bodyText });
      } catch (e) {
        setOnline(false);
        throw { code: 'NETWORK', message: 'SIN CONEXIÓN CON EL SERVIDOR.' };
      }
      setOnline(true);
      try { json = await res.json(); } catch (e) { throw { code: 'NETWORK', message: 'RESPUESTA INVÁLIDA DEL SERVIDOR.' }; }
    }
    if (!json || !json.ok) {
      const err = { code: (json && json.code) || 'ERROR', message: (json && json.message) || 'ERROR DEL SERVIDOR.' };
      if (err.code === 'AUTH' && !opts.noAuth) onAuthLost(err.message);
      if (err.code === 'PWD_CHANGE' && session) { session.user.mustChange = true; saveSession(session); app && app.render(); }
      throw err;
    }
    return json.data;
  }

  function setOnline(v) {
    if (status.online !== v) { status.online = v; refreshBadge(); }
  }

  function onAuthLost(message) {
    saveSession(null);
    const d = app && app.get();
    if (d) d.loggedOut = true;
    app && app.render();
    app && app.toast(message || 'TU SESIÓN EXPIRÓ.');
  }

  /* ------------------------------ estado ↔ registros ------------------------------ */
  function assignUids(d) {
    ['moves', 'conflicts', 'lotTransfers'].forEach(k => (d[k] || []).forEach(x => { if (!x._uid) x._uid = uuid(); }));
  }
  const num = (v, def) => (Number.isFinite(Number(v)) ? Number(v) : def);

  function toRecords(d) {
    assignUids(d);
    const R = emptyRecs();
    (d.products || []).forEach(p => {
      const goal = num(p.goal, 1);
      R.products[p.sku] = { sku: p.sku, name: p.name, dept: p.dept, lot: p.lot, goal, min: num(p.min, goal), max: num(p.max, goal),
        active: p.active !== false, floor: num(p.floor, 0), warehouse: num(p.warehouse, 0) };
    });
    const inactive = new Set(d.inactiveDepts || []);
    (d.dept || []).forEach(name => { R.depts[name] = { name, active: !inactive.has(name) }; });
    (d.lots || []).forEach(l => { R.lots[l.id] = l; });
    (d.counts || []).forEach(c => { R.counts[String(c.id)] = c; });
    (d.physicalInventories || []).forEach(s => { R.physicalInventories[String(s.id)] = s; });
    (d.orders || []).forEach(o => { R.orders[String(o.id)] = o; });
    Object.keys(d.intelisisStock || {}).forEach(k => { R.intelisis[k] = { qty: num(d.intelisisStock[k], 0) }; });
    R.settings.main = { expectedModelsTarget: num(d.expectedModelsTarget, (d.products || []).length) };
    if (d.alphaSettings && typeof d.alphaSettings === 'object') R.settings.alpha = d.alphaSettings;   // [ALPHA] límites configurables
    Object.keys(d.evaluations || {}).forEach(k => { R.evaluations[k] = d.evaluations[k]; });     // [ALPHA] evaluaciones semanales
    (d.moves || []).forEach(m => { R.moves[m._uid] = m; });
    (d.conflicts || []).forEach(m => { R.conflicts[m._uid] = m; });
    (d.lotTransfers || []).forEach(m => { R.lotTransfers[m._uid] = m; });
    return clone(R);
  }

  function fromRecords(R, d) {
    const byId = (a, b) => (Number(a.id) || 0) - (Number(b.id) || 0);
    const byAt = (a, b) => String(a.at || '').localeCompare(String(b.at || '')) || byId(a, b);
    d.catalogVersion = 'v8';
    d.products = Object.values(R.products).map(clone);
    d.dept = Object.keys(R.depts);
    d.inactiveDepts = Object.values(R.depts).filter(x => x.active === false).map(x => x.name);
    d.lots = Object.values(R.lots).map(clone);
    d.counts = Object.values(R.counts).map(clone).sort(byId);
    d.physicalInventories = Object.values(R.physicalInventories).map(clone).sort(byId);
    d.orders = Object.values(R.orders).map(clone).sort(byId);
    d.intelisisStock = {};
    Object.keys(R.intelisis).forEach(k => { d.intelisisStock[k] = num(R.intelisis[k].qty, 0); });
    d.expectedModelsTarget = num(R.settings.main && R.settings.main.expectedModelsTarget, d.products.length);
    d.alphaSettings = R.settings.alpha ? clone(R.settings.alpha) : null;
    d.evaluations = {};
    Object.keys(R.evaluations || {}).forEach(k => { d.evaluations[k] = clone(R.evaluations[k]); });
    d.moves = Object.values(R.moves).map(clone).sort(byAt);
    d.conflicts = Object.values(R.conflicts).map(clone).sort(byAt);
    d.lotTransfers = Object.values(R.lotTransfers).map(clone).sort(byAt);
    return d;
  }

  function diff(B, R) {
    const changes = [];
    COLS.forEach(col => {
      const keys = new Set(Object.keys(B[col] || {}).concat(Object.keys(R[col] || {})));
      keys.forEach(key => {
        const b = (B[col] || {})[key], l = (R[col] || {})[key];
        if (APPEND[col]) { if (l && !b) changes.push({ opId: uuid(), col, key, base: null, local: l }); return; }
        if (!Merge.eq(b, l)) changes.push({ opId: uuid(), col, key, base: b === undefined ? null : b, local: l === undefined ? null : l });
      });
    });
    return changes;
  }

  /* ------------------------------------- imágenes ------------------------------------- */
  function imgSrc(v) {
    if (!v) return '';
    if (String(v).indexOf('drive:') !== 0) return v;
    if (imgMem[v]) return imgMem[v];
    loadImage(v);
    return BLANK_GIF;
  }
  async function resolveImage(v) {
    if (!v || String(v).indexOf('drive:') !== 0) return v;
    if (imgMem[v]) return imgMem[v];
    return loadImage(v);
  }
  function loadImage(ref) {
    if (imgLoading[ref]) return imgLoading[ref];
    imgLoading[ref] = (async () => {
      const cached = await idbGet('img', ref);
      if (cached) { imgMem[ref] = cached; scheduleRender(); return cached; }
      if (!session) return BLANK_GIF;
      try {
        const r = await api('image.get', { ref });
        imgMem[ref] = r.dataUrl;
        await idbPutMany('img', [[ref, r.dataUrl]]);
        scheduleRender();
        return r.dataUrl;
      } catch (e) { delete imgLoading[ref]; return BLANK_GIF; }
    })();
    return imgLoading[ref];
  }
  async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  /** Asocia las referencias 'drive:' que devolvió el servidor con las imágenes locales enviadas. */
  async function mapImages(list, snapshot) {
    if (!list || !list.length) return;
    const wanted = {};
    list.forEach(x => { wanted[x.sha] = x.ref; });
    const strings = [];
    (function walk(v) {
      if (typeof v === 'string') { if (v.indexOf('data:image/') === 0 && v.length > 2000) strings.push(v); return; }
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.keys(v).forEach(k => walk(v[k]));
    })(snapshot.lots);
    const entries = [];
    for (const s of strings) {
      const h = await sha256Hex(s);
      if (wanted[h] && !imgMem[wanted[h]]) { imgMem[wanted[h]] = s; entries.push([wanted[h], s]); }
    }
    if (entries.length) await idbPutMany('img', entries);
  }

  /* ------------------------------------ persistencia ------------------------------------ */
  function persistNow() {
    const d = app.get();
    const stamp = new Date().toISOString();
    try { localStorage.setItem(LS_STATE, JSON.stringify({ savedAt: stamp, db: stripLocal(d) })); } catch (e) { /* cuota: queda IndexedDB */ }
    idbPutMany('kv', [['state', { savedAt: stamp, db: stripLocal(d) }]]);
  }
  function stripLocal(d) {
    const o = Object.assign({}, d);
    delete o.users; // la lista de usuarios vive en el servidor
    return o;
  }

  /** Se llama desde save() del sistema original. */
  function onSave() {
    if (!ready) return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistNow();
      try { status.pendingCount = base.rev ? diff(base.recs, toRecords(app.get())).length : 0; } catch (e) { /* no crítico */ }
      refreshBadge();
    }, 250);
    schedule(1500);
  }

  function schedule(ms) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, ms == null ? 1500 : ms);
  }

  /* ---------------------------------- ciclo de sync ---------------------------------- */
  async function syncNow() {
    if (!ready || !session || syncing || (session.user && session.user.mustChange)) return;
    if (!navigator.onLine) { setOnline(false); return; }
    syncing = true; refreshBadge();
    try {
      if (base.rev === 0) { await firstSync(); return; }
      if (!pending) {
        const snapshot = toRecords(app.get());
        const changes = diff(base.recs, snapshot);
        if (!changes.length) {
          const res = await api('sync.pull', { since: base.rev });
          await applyServer(res, snapshot);
          return;
        }
        pending = { batchId: uuid(), since: base.rev, changes, snapshot, userId: session.user.id, createdAt: new Date().toISOString() };
        await idbPutMany('kv', [['pending', pending]]);
      }
      if (pending.userId !== session.user.id) {
        status.error = 'HAY CAMBIOS PENDIENTES DE OTRO USUARIO EN ESTE EQUIPO. ESE USUARIO DEBE INICIAR SESIÓN PARA ENVIARLOS.';
        return;
      }
      const res = await api('sync.push', { batchId: pending.batchId, since: pending.since, changes: pending.changes });
      await mapImages(res.images, pending.snapshot);
      await applyServer(res, pending.snapshot);
      pending = null;
      await idbPutMany('kv', [['pending', null]]);
      if (res.rejected && res.rejected.length) app.toast(res.rejected.length + ' CAMBIO(S) RECHAZADO(S) POR PERMISOS: ' + res.rejected[0].reason);
      if (res.conflicts) app.toast(res.conflicts + ' CONFLICTO(S) REGISTRADO(S). EL ADMINISTRADOR PUEDE RESOLVERLOS.');
      if (res.duplicate) console.info('Lote ya aplicado previamente; no se duplicó.');
    } catch (e) {
      status.error = e && e.message ? e.message : String(e);
      if (e && e.code === 'NETWORK') setOnline(false);
    } finally {
      syncing = false;
      refreshBadge();
    }
  }

  async function applyServer(res, snapshot) {
    const NB = clone(base.recs);
    (res.changes || []).forEach(c => {
      if (!NB[c.col]) NB[c.col] = {};
      if (c.deleted) delete NB[c.col][c.key]; else NB[c.col][c.key] = c.data;
    });
    const cur = toRecords(app.get());
    const out = emptyRecs();
    COLS.forEach(col => {
      const keys = new Set(Object.keys(NB[col]).concat(Object.keys(cur[col]), Object.keys(snapshot[col] || {})));
      keys.forEach(key => {
        const b = (snapshot[col] || {})[key], l = cur[col][key], s = NB[col][key];
        let r;
        if (APPEND[col]) r = s !== undefined ? s : (b === undefined ? l : undefined);
        else r = Merge.merge3(b, l, s, [], { delta: col === 'products' ? ['floor', 'warehouse'] : null, prefer: 'local' });
        if (r !== undefined) out[col][key] = r;
      });
    });
    base = { rev: res.rev, recs: NB };
    status.lastSync = hhmm(); status.error = ''; status.firstSyncDone = true;
    await idbPutMany('kv', [['base', base]]);
    // Redibuja solo si llegó algo distinto de lo que este dispositivo envió (cambios de otros usuarios).
    const external = (res.changes || []).some(c => {
      const mine = (snapshot[c.col] || {})[c.key];
      if (APPEND[c.col]) return mine === undefined;
      return !Merge.eq(c.deleted ? undefined : c.data, mine);
    });
    if (!Merge.eq(out, cur)) {
      const d = fromRecords(out, app.get());
      app.mergeRules(d);
      persistNow();
      if (external) scheduleRender();
    }
    status.pendingCount = diff(base.recs, toRecords(app.get())).length;
  }

  /** Primera sincronización del dispositivo: carga todo del servidor (o siembra el catálogo si está vacío). */
  async function firstSync() {
    const ping = await api('ping', {}, { noAuth: true });
    status.serverSeeded = ping.seeded;
    if (!ping.seeded) {
      if (session.user.role !== 'ADMIN') { status.error = 'EL SERVIDOR AÚN NO TIENE CATÁLOGO. UN ADMINISTRADOR DEBE INICIAR SESIÓN PRIMERO.'; scheduleRender(); return; }
      const seedDb = app.mergeImportedData({});
      const R = toRecords(seedDb);
      await api('seed', { records: { products: R.products, depts: R.depts, lots: R.lots, settings: R.settings } });
      app.toast('CATÁLOGO OFICIAL CARGADO EN GOOGLE SHEETS (' + Object.keys(R.products).length + ' ARTÍCULOS).');
    }
    const res = await api('sync.pull', { since: 0 });
    const NB = emptyRecs();
    res.changes.forEach(c => { if (!c.deleted && NB[c.col]) NB[c.col][c.key] = c.data; });
    base = { rev: res.rev, recs: NB };
    await idbPutMany('kv', [['base', base], ['pending', null]]);
    pending = null;
    const d = fromRecords(clone(NB), app.get());
    app.mergeRules(d);
    status.firstSyncDone = true; status.lastSync = hhmm(); status.error = '';
    persistNow();
    scheduleRender(true);
  }

  /* ------------------------------------- render ------------------------------------- */
  function scheduleRender(force) {
    if (!app) return;
    const a = document.activeElement;
    const typing = a && a.closest && a.closest('#view') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    if (typing && !force) {
      if (!renderDeferred) {
        renderDeferred = true;
        a.addEventListener('blur', () => { renderDeferred = false; setTimeout(() => app.render(), 50); }, { once: true });
      }
      return;
    }
    clearTimeout(scheduleRender.t);
    scheduleRender.t = setTimeout(() => app.render(), 30);
  }

  function refreshBadge() {
    // Indicador visible también en celular (barra superior) cuando no hay conexión o hay pendientes.
    const userBox = document.querySelector('.topbar .user');
    if (userBox) {
      let pill = document.getElementById('netPill');
      if (!pill) { pill = document.createElement('span'); pill.id = 'netPill'; userBox.insertBefore(pill, userBox.firstChild); }
      const show = !!session && (!status.online || status.pendingCount > 0 || !!pending);
      pill.className = 'pill net-pill ' + (!status.online ? 'red' : 'yellow') + (show ? '' : ' hide');
      pill.textContent = !status.online ? 'SIN CONEXIÓN' + (status.pendingCount ? ' · ' + status.pendingCount + ' PEND.' : '') : (status.pendingCount ? status.pendingCount + ' PEND.' : 'SINCRONIZANDO');
    }
    const el = document.getElementById('syncBadge');
    if (!el) return;
    el.className = 'sync-badge ' + (!status.online ? 'off' : (status.pendingCount || syncing ? 'pending' : 'ok'));
    el.innerHTML = label();
  }
  function label() {
    if (!session) return 'SIN SESIÓN';
    const parts = [status.online ? 'EN LÍNEA' : 'SIN CONEXIÓN · TRABAJANDO LOCAL'];
    if (syncing) parts.push('SINCRONIZANDO…');
    else if (status.pendingCount) parts.push(status.pendingCount + ' CAMBIO(S) PENDIENTE(S)');
    else if (status.lastSync) parts.push('SINCRONIZADO ' + status.lastSync);
    if (pending && !syncing) parts.push('LOTE EN COLA');
    return parts.join(' · ');
  }

  /* --------------------------------------- arranque --------------------------------------- */
  function bootState(mergeImportedData, blank) {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_STATE) || 'null');
      blankFn = blank;
      if (raw && raw.db && Array.isArray(raw.db.products) && raw.db.products.length) return mergeImportedData(raw.db);
      // [ALPHA 1.2] catálogo vacío a propósito (BORRAR CATÁLOGO): no cargar el catálogo embebido
      if (raw && raw.db && Array.isArray(raw.db.products) && Array.isArray(raw.db.lots)) return Object.assign(blank(), raw.db);
    } catch (e) { /* estado vacío */ }
    return blank();
  }

  async function attach(a) {
    app = a;
    const d = app.get();
    d.loggedOut = !session;
    if (session) applySessionToDb(d);
    const [b, p, st] = await Promise.all([idbGet('kv', 'base'), idbGet('kv', 'pending'), idbGet('kv', 'state')]);
    if (b && b.recs) { base = b; COLS.forEach(c => { if (!base.recs[c]) base.recs[c] = {}; }); }
    if (p) pending = p;
    let lsAt = '';
    try { lsAt = (JSON.parse(localStorage.getItem(LS_STATE) || 'null') || {}).savedAt || ''; } catch (e) { lsAt = ''; }
    if (st && st.db && st.savedAt > lsAt && Array.isArray(st.db.products) && (st.db.products.length || Array.isArray(st.db.lots))) {
      const merged = st.db.products.length ? app.mergeImportedData(st.db) : Object.assign(blankFn ? blankFn() : {}, st.db);
      merged.loggedOut = !session;
      app.set(merged);
      if (session) applySessionToDb(merged);
    }
    // [ALPHA 1.2] si el estado local quedó vacío pero hay datos del servidor, se reconstruye desde ellos
    // (evita que un estado vacío se tome como "el usuario borró todo").
    { const cur = app.get(); if (base.rev > 0 && !(cur.products || []).length && !(cur.lots || []).length) { const d = fromRecords(clone(base.recs), cur); app.mergeRules(d); } }
    status.firstSyncDone = base.rev > 0;
    ready = true;
    try { status.pendingCount = base.rev ? diff(base.recs, toRecords(app.get())).length : 0; } catch (e) { status.pendingCount = 0; }
    app.render();
    window.addEventListener('online', () => { setOnline(true); schedule(300); });
    window.addEventListener('offline', () => setOnline(false));
    setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 20000);
    schedule(400);
  }

  function applySessionToDb(d) {
    if (!session) return;
    d.currentUserId = session.user.id; d.user = session.user.fullName; d.role = session.user.role; d.loggedOut = false;
  }

  /* --------------------------------------- sesión --------------------------------------- */
  async function login(username, password) {
    const r = await api('login', { username, password }, { noAuth: true });
    if (pending && pending.userId !== r.user.id) app.toast('HAY CAMBIOS PENDIENTES DE OTRO USUARIO EN ESTE EQUIPO; SE ENVIARÁN CUANDO ESE USUARIO INICIE SESIÓN.');
    saveSession({ token: r.token, user: r.user, expiresAt: r.expiresAt });
    applySessionToDb(app.get());
    schedule(100);
    return r.user;
  }
  async function logout() {
    const t = session && session.token;
    if (t) { try { await api('logout', {}); } catch (e) { /* se cierra localmente */ } }
    saveSession(null);
  }
  async function changePassword(actual, nueva) {
    const r = await api('changePassword', { actual, nueva });
    session.user = r.user; saveSession(session);
    schedule(100);
    return r;
  }

  return {
    bootState, attach, onSave, syncNow, schedule, api, login, logout, changePassword, imgSrc, resolveImage,
    label, refreshBadge,
    /** [ALPHA] Descarta los cambios locales y vuelve al último estado del servidor (usuarios de solo consulta). */
    discardLocal: () => { const d = fromRecords(clone(base.recs), app.get()); app.mergeRules(d); app.set(d); persistNow(); status.pendingCount = 0; refreshBadge(); },
    currentUser: () => (session ? session.user : null),
    hasSession: () => !!session,
    isReady: () => ready,
    needsFirstSync: () => !!session && base.rev === 0,
    status: () => Object.assign({ pendingBatch: !!pending, syncing, rev: base.rev, apiConfigured: !!API || !!GSR, appsScript: !!GSR }, status),
    hasPendingWork: () => !!pending || status.pendingCount > 0,
    _debug: { toRecords, diff, get base() { return base; } }
  };
})();
