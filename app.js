const KEY = 'suc301_inventory_v8';
const IDB_NAME = 'suc301_offline_db_v8';
const IDB_STORE = 'state_store';
const ALL_MODULES = ['dashboard', 'checklist', 'warehouse', 'resupply', 'inventory', 'reports', 'admin'];
const DEFAULT_DEPTS = [...IMPORTED.depts];

function up(v) { return String(v ?? '').trim().toUpperCase(); }
function domSafeKey(v) { return String(v ?? '').replace(/[^a-zA-Z0-9_-]/g, '_'); }
function cmpAlpha(a, b) { return String(a ?? '').localeCompare(String(b ?? ''), 'es', { sensitivity: 'base', numeric: true }); }
function slugifyLot(dept, name) {
  const base = `${up(dept)}-${up(name)}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `lot-${base || Date.now()}`;
}

function getSortedDepts(includeInactive = false) {
  const inactive = new Set((db.inactiveDepts || []).map(up));
  return [...new Set((db.dept || []).map(up).filter(Boolean))]
    .filter(d => includeInactive || !inactive.has(d))
    .sort(cmpAlpha);
}

function getSortedLots(deptFilter = '', includeInactive = false) {
  const cleanDept = up(deptFilter);
  const inactiveDepts = new Set((db.inactiveDepts || []).map(up));
  return [...(db.lots || [])]
    .filter(l => includeInactive || (l.active !== false && !inactiveDepts.has(up(l.dept))))
    .filter(l => !cleanDept || up(l.dept) === cleanDept)
    .sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.name, b.name));
}

function getFilteredProducts({ dept = '', lot = '', search = '', includeInactive = false } = {}) {
  const d = up(dept);
  const l = up(lot);
  const q = up(search);
  const inactiveDepts = new Set((db.inactiveDepts || []).map(up));
  const inactiveLots = new Set((db.lots || []).filter(x => x.active === false).map(x => `${up(x.dept)}||${up(x.name)}`));
  return [...(db.products || [])]
    .filter(p => includeInactive || (p.active !== false && !inactiveDepts.has(up(p.dept)) && !inactiveLots.has(`${up(p.dept)}||${up(p.lot)}`)))
    .filter(p => !d || up(p.dept) === d)
    .filter(p => !l || up(p.lot) === l)
    .filter(p => !q || up(p.sku).includes(q) || up(p.name).includes(q) || up(p.lot).includes(q) || up(p.dept).includes(q))
    .sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lot, b.lot) || cmpAlpha(a.name, b.name) || cmpAlpha(a.sku, b.sku));
}

function circular3x6Coords() {
  const colsX = [64.5, 48.5, 32.5];
  const rowsY = [88.5, 72.2, 55.8, 39.5, 23.2, 7.2];
  const coords = [];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 3; c++) {
      coords.push({ x: colsX[c], y: rowsY[r], side: 'CIRCULAR 3X6' });
    }
  }
  return coords;
}

function verticalSideCoords(side) {
  const sideTag = up(side) === 'B' ? 'LADO B' : 'LADO A';
  const offsetX = sideTag === 'LADO B' ? 72 : 28;
  return Array.from({ length: 12 }, (_, idx) => ({
    pos: idx + 1,
    x: offsetX,
    y: Number((8 + idx * 7.6).toFixed(1)),
    side: sideTag
  }));
}

function buildTemplateItems(templateType, rawItems = []) {
  if (templateType === 'circular_3x6') {
    const coords = circular3x6Coords();
    return Array.from({ length: 18 }, (_, i) => {
      const pos = i + 1;
      const src = rawItems.find(x => Number(x.pos) === pos) || rawItems[i] || {};
      return {
        pos,
        sku: up(src.sku || `PENDIENTE-${pos}`),
        name: up(src.name || `POSICIÓN ${pos}`),
        x: coords[i].x,
        y: coords[i].y,
        side: 'CIRCULAR 3X6'
      };
    });
  }
  if (templateType === 'vertical_ab') {
    const sideA = verticalSideCoords('A');
    const sideB = verticalSideCoords('B').map(item => ({ ...item, pos: item.pos + 12 }));
    const combined = [...sideA, ...sideB];
    return combined.map((tpl, i) => {
      const src = rawItems.find(x => Number(x.pos) === tpl.pos) || rawItems[i] || {};
      return {
        pos: tpl.pos,
        sku: up(src.sku || `PENDIENTE-${tpl.pos}`),
        name: up(src.name || `${tpl.side} · POS. ${tpl.pos}`),
        x: Number.isFinite(Number(src.x)) ? Number(src.x) : tpl.x,
        y: Number.isFinite(Number(src.y)) ? Number(src.y) : tpl.y,
        side: tpl.side
      };
    });
  }
  return rawItems.map((src, i) => ({
    pos: Number(src.pos) || i + 1,
    sku: up(src.sku || `PENDIENTE-${i + 1}`),
    name: up(src.name || `POSICIÓN ${i + 1}`),
    x: Number.isFinite(Number(src.x)) ? Number(src.x) : (((i % 3) + 0.5) / 3) * 100,
    y: Number.isFinite(Number(src.y)) ? Number(src.y) : (((Math.floor(i / 3) + 0.5) / Math.max(1, Math.ceil(rawItems.length / 3))) * 100),
    side: up(src.side || 'GENERAL')
  }));
}

function defaultLots() {
  return (IMPORTED.lots || []).map(l => ({
    id: l.id || slugifyLot(l.dept, l.name),
    name: up(l.name),
    dept: up(l.dept),
    active: l.active !== false,
    transfers: [],
    layouts: []
  }));
}

function defaultUsers() {
  // [MIGRACIÓN] Los usuarios y contraseñas viven solo en el servidor (Auth.gs). Nunca en el navegador.
  return [];
}

function fresh() {
  return {
    catalogVersion: 'v8',
    products: (IMPORTED.products || []).map(p => ({
      sku: up(p.sku),
      name: up(p.name),
      dept: up(p.dept),
      lot: up(p.lot),
      goal: Number.isFinite(Number(p.goal)) ? Number(p.goal) : 1,
      min: Number.isFinite(Number(p.min)) ? Number(p.min) : (Number.isFinite(Number(p.goal)) ? Number(p.goal) : 1),
      max: Number.isFinite(Number(p.max)) ? Number(p.max) : (Number.isFinite(Number(p.goal)) ? Number(p.goal) : 1),
      active: p.active !== false,
      floor: Number.isFinite(Number(p.floor)) ? Number(p.floor) : 0,
      warehouse: Number.isFinite(Number(p.warehouse)) ? Number(p.warehouse) : 0
    })),
    counts: [],
    physicalInventories: [],
    moves: [],
    orders: [],
    conflicts: [],
    lotTransfers: [],
    intelisisStock: {},
    users: defaultUsers(),
    currentUserId: '',
    loggedOut: true,
    user: 'ADMINISTRADOR',
    role: 'ADMIN',
    dept: [...DEFAULT_DEPTS],
    inactiveDepts: [],
    lots: defaultLots(),
    expectedModelsTarget: IMPORTED.products.length,
    backupSettings: { autoEnabled: true, intervalMinutes: 30, lastBackupAt: '' },
    demo: false
  };
}

function normalizeDeptName(rawDept) {
  const clean = up(rawDept);
  if (clean === 'PLÁSTICO') return 'PLASTICO';
  if (clean === 'DECORACIÓN') return 'DECORACION';
  return clean;
}

function applySuc301Rules(merged) {
  // Normalizar departamentos en MAYÚSCULAS y orden alfabético sin inventar ni forzar extras
  merged.dept = Array.from(new Set((merged.dept || []).map(normalizeDeptName).filter(Boolean))).sort(cmpAlpha);
  merged.inactiveDepts = Array.from(new Set((merged.inactiveDepts || []).map(normalizeDeptName).filter(d => merged.dept.includes(d)))).sort(cmpAlpha);

  // Consolidar lotes únicos por (dept, name) en MAYÚSCULAS y orden alfabético
  const lotMap = new Map();
  (merged.lots || []).forEach(l => {
    const name = up(l.name);
    const dept = normalizeDeptName(l.dept);
    if (!name || !dept) return;
    if (!merged.dept.includes(dept)) merged.dept.push(dept);
    const key = `${dept}||${name}`;
    const prev = lotMap.get(key);
    const cleanLayouts = Array.isArray(l.layouts) ? l.layouts.map(ly => {
      const orig = ly.originalImage || ly.image || '';
      let items = Array.isArray(ly.items) ? ly.items.map(it => ({
        ...it,
        sku: up(it.sku),
        name: up(it.name),
        side: up(it.side || '')
      })) : [];
      if (ly.type === 'circular_3x6' && items.length === 18 && items.some(it => !Number.isFinite(Number(it.x)) || !Number.isFinite(Number(it.y)))) { // [CORRECCIÓN E2] conserva marcadores movidos
        const coords = circular3x6Coords();
        items = items.map((it, idx) => ({ ...it, x: coords[idx].x, y: coords[idx].y, side: 'CIRCULAR 3X6' }));
      }
      return {
        ...ly,
        name: up(ly.name),
        type: ly.type || 'custom',
        furnitureId: up(ly.furnitureId || ly.id || ''),
        originalImage: orig,
        image: ly.image || orig,
        crop: ly.crop || { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 },
        items
      };
    }) : [];
    if (!prev) {
      lotMap.set(key, {
        id: l.id || slugifyLot(dept, name),
        name,
        dept,
        active: l.active !== false,
        transfers: Array.isArray(l.transfers) ? l.transfers : [],
        layouts: cleanLayouts
      });
    } else {
      prev.active = prev.active !== false && l.active !== false;
      if (cleanLayouts.length) prev.layouts.push(...cleanLayouts);
      if (Array.isArray(l.transfers) && l.transfers.length) prev.transfers.push(...l.transfers);
    }
  });

  // Consolidar productos únicos por SKU en MAYÚSCULAS y garantizar que su Depto y Lote existan exactamente como fueron registrados
  const skuMap = new Map();
  for (const p of (merged.products || [])) {
    const keySku = up(p.sku || '');
    if (!keySku) continue;
    const name = up(p.name || `PRODUCTO ${keySku}`);
    const dept = normalizeDeptName(p.dept);
    const lot = up(p.lot);
    if (!dept || !lot) continue;
    if (!merged.dept.includes(dept)) merged.dept.push(dept);
    const lotKey = `${dept}||${lot}`;
    if (!lotMap.has(lotKey)) {
      lotMap.set(lotKey, { id: slugifyLot(dept, lot), name: lot, dept, active: true, transfers: [], layouts: [] });
    }
    const prev = skuMap.get(keySku);
    if (!prev) {
      const goalN = Number.isFinite(Number(p.goal)) ? Number(p.goal) : 1;
      skuMap.set(keySku, {
        ...p,
        sku: keySku,
        name,
        dept,
        lot,
        goal: goalN,
        min: Number.isFinite(Number(p.min)) ? Number(p.min) : goalN,
        max: Number.isFinite(Number(p.max)) ? Number(p.max) : goalN,
        active: p.active !== false,
        floor: Number.isFinite(Number(p.floor)) ? Number(p.floor) : 0,
        warehouse: Number.isFinite(Number(p.warehouse)) ? Number(p.warehouse) : 0
      });
    } else {
      const preferNewName = name.length > up(prev.name).length && !name.startsWith('PRODUCTO ');
      skuMap.set(keySku, {
        ...prev,
        name: preferNewName ? name : up(prev.name),
        dept,
        lot,
        goal: Number.isFinite(Number(p.goal)) ? Number(p.goal) : Number(prev.goal || 1),
        min: Number.isFinite(Number(p.min)) ? Number(p.min) : Number(prev.min ?? prev.goal ?? 1),
        max: Number.isFinite(Number(p.max)) ? Number(p.max) : Number(prev.max ?? prev.goal ?? 1),
        floor: Number.isFinite(Number(p.floor)) ? Number(p.floor) : Number(prev.floor || 0),
        warehouse: Number.isFinite(Number(p.warehouse)) ? Number(p.warehouse) : Number(prev.warehouse || 0),
        active: prev.active !== false && p.active !== false
      });
    }
  }

  merged.dept.sort(cmpAlpha);
  merged.lots = Array.from(lotMap.values()).sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.name, b.name));
  merged.products = Array.from(skuMap.values()).sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lot, b.lot) || cmpAlpha(a.name, b.name) || cmpAlpha(a.sku, b.sku));

  // [MIGRACIÓN] Lista de usuarios informativa (sin contraseñas); la sesión la controla el servidor.
  merged.users = (Array.isArray(merged.users) ? merged.users : []).map(u => ({
    id: u.id, username: up(u.username), fullName: up(u.fullName || u.username),
    role: up(u.role) === 'ADMIN' ? 'ADMIN' : 'EMPLEADO', active: u.active !== false,
    permissions: Array.isArray(u.permissions) ? u.permissions : [], locked: !!u.locked, mustChange: !!u.mustChange, lastAccess: u.lastAccess || ''
  }));

  merged.lotTransfers = Array.isArray(merged.lotTransfers) ? merged.lotTransfers : [];
  merged.physicalInventories = Array.isArray(merged.physicalInventories) ? merged.physicalInventories : [];
  merged.conflicts = Array.isArray(merged.conflicts) ? merged.conflicts : [];
  merged.intelisisStock = merged.intelisisStock && typeof merged.intelisisStock === 'object' ? merged.intelisisStock : {};
  merged.expectedModelsTarget = Number.isFinite(Number(merged.expectedModelsTarget)) && Number(merged.expectedModelsTarget) >= 0 ? Math.round(Number(merged.expectedModelsTarget)) : IMPORTED.products.length;
  merged.backupSettings = {
    autoEnabled: merged.backupSettings?.autoEnabled !== false,
    intervalMinutes: Number(merged.backupSettings?.intervalMinutes) || 30,
    lastBackupAt: merged.backupSettings?.lastBackupAt || ''
  };
}

function mergeImportedData(data) {
  const base = fresh();
  const hasSavedCatalog = data && data.catalogVersion === 'v8' && Array.isArray(data.products) && data.products.length > 0;
  if (!hasSavedCatalog) {
    const mergedFresh = {
      ...base,
      ...(data || {}),
      catalogVersion: 'v8',
      products: [...base.products],
      dept: [...base.dept],
      inactiveDepts: [],
      lots: [...base.lots],
      counts: Array.isArray(data?.counts) ? data.counts : [],
      physicalInventories: Array.isArray(data?.physicalInventories) ? data.physicalInventories : [],
      moves: Array.isArray(data?.moves) ? data.moves : [],
      orders: Array.isArray(data?.orders) ? data.orders : [],
      conflicts: Array.isArray(data?.conflicts) ? data.conflicts : [],
      lotTransfers: Array.isArray(data?.lotTransfers) ? data.lotTransfers : [],
      users: Array.isArray(data?.users) && data.users.length ? data.users : defaultUsers(),
      intelisisStock: data?.intelisisStock && typeof data.intelisisStock === 'object' ? data.intelisisStock : {}
    };
    applySuc301Rules(mergedFresh);
    return mergedFresh;
  }

  const merged = {
    ...base,
    ...data,
    catalogVersion: 'v8',
    products: [...data.products],
    dept: Array.isArray(data.dept) && data.dept.length ? [...data.dept] : [...DEFAULT_DEPTS],
    inactiveDepts: Array.isArray(data.inactiveDepts) ? [...data.inactiveDepts] : [],
    lots: Array.isArray(data.lots) ? [...data.lots] : defaultLots(),
    counts: Array.isArray(data.counts) ? data.counts : [],
    physicalInventories: Array.isArray(data.physicalInventories) ? data.physicalInventories : [],
    moves: Array.isArray(data.moves) ? data.moves : [],
    orders: Array.isArray(data.orders) ? data.orders : [],
    conflicts: Array.isArray(data.conflicts) ? data.conflicts : [],
    lotTransfers: Array.isArray(data.lotTransfers) ? data.lotTransfers : [],
    users: Array.isArray(data.users) && data.users.length ? data.users : defaultUsers(),
    intelisisStock: data.intelisisStock && typeof data.intelisisStock === 'object' ? data.intelisisStock : {}
  };
  applySuc301Rules(merged);
  return merged;
}

function openIDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('NO_IDB'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = e => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) idb.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, val) {
  try {
    const idb = await openIDB();
    return new Promise(res => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => res(true);
      tx.onerror = () => res(false);
    });
  } catch (e) { return false; }
}

async function idbGet(key) {
  try {
    const idb = await openIDB();
    return new Promise(res => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => res(req.result || null);
      req.onerror = () => res(null);
    });
  } catch (e) { return null; }
}

function blankState() {
  // [MIGRACIÓN] Antes de la primera sincronización no se usa el catálogo embebido: se carga desde Google Sheets.
  return { ...fresh(), products: [], lots: [], dept: [], inactiveDepts: [] };
}

let db = Sync.bootState(mergeImportedData, blankState);
let page = 'dashboard';
let reportTab = 'stock';
let selectedDept = db.dept.includes('BLANCOS') ? 'BLANCOS' : (db.dept[0] || 'BLANCOS');
let selectedLotId = db.lots.find(l => l.dept === selectedDept && l.active !== false)?.id || null;
let selectedLayoutId = db.lots.find(l => l.id === selectedLotId)?.layouts?.[0]?.id || null;

let checklistSearch = '';
let scanQuery = '';
let barcodeStream = null;
let barcodeScanTimer = null;

let whFilters = { dept: '', lot: '', search: '' };
let resupplyFilters = { dept: '', lot: '', search: '' };
let invFilters = { status: 'TODOS', dept: '', lot: '', search: '' };
let reportFilters = { dept: '', lot: '', search: '' };
let catalogFilters = { dept: '', lot: '', search: '' };
let layoutCreatorDept = '';
let addProdDept = '';

let selectedPhysInvId = null;
let importPreviewRows = [];
let layoutTablePreview = [];
let ocrBusy = false;
let editorAssignModalPos = null;

let editorState = {
  layoutId: null,
  selectedPos: 1,
  draftImage: '',
  originalImage: '',
  crop: { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 },
  draggingPin: false
};

function currentUserObj() {
  // [MIGRACIÓN] El usuario y sus permisos vienen del servidor (sesión validada).
  const s = Sync.currentUser();
  return s ? { id: s.id, username: s.username, fullName: s.fullName, role: s.role, permissions: s.permissions || [], active: true } : null;
}
function isAdmin() { return up(currentUserObj()?.role || db.role) === 'ADMIN'; }
function hasModulePermission(mod) {
  if (isAdmin()) return true;
  const u = currentUserObj();
  return Array.isArray(u?.permissions) && u.permissions.includes(mod);
}

function formatTimeLabel(dateObj = new Date()) {
  return dateObj.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function updateSideStorageInfo() {
  const sideFoot = document.getElementById('sideStorageInfo');
  if (!sideFoot) return;
  const lastLabel = db.backupSettings?.lastBackupAt || 'PENDIENTE';
  const lastSnap = db.backupSettings?.lastSnapshotAt || lastLabel;
  sideFoot.innerHTML = `INDEXEDDB OFFLINE ACTIVO<br/>ÚLTIMO GUARDADO: ${esc(lastLabel)}<br/>SNAPSHOT AUTO: ${esc(lastSnap)}<div id="syncBadge" class="sync-badge">${esc(Sync.label())}</div>`;
  Sync.refreshBadge();
}

function stampBackupLabel(isSnapshot = false) {
  const now = new Date();
  db.backupSettings = db.backupSettings || { autoEnabled: true, intervalMinutes: 30, lastBackupAt: '', lastBackupTs: 0, lastSnapshotAt: '', lastSnapshotTs: 0 };
  const label = formatTimeLabel(now);
  db.backupSettings.lastBackupAt = label;
  db.backupSettings.lastBackupTs = now.getTime();
  if (isSnapshot) {
    db.backupSettings.lastSnapshotAt = label;
    db.backupSettings.lastSnapshotTs = now.getTime();
  }
  updateSideStorageInfo();
}

// [MIGRACIÓN] La sincronización anterior (subía el estado completo, con usuarios, sin autenticación)
// se reemplazó por Sync (sync.js): cambios por registro, cola en IndexedDB y fusión en el servidor.

function save(options = {}) {
  const isSnapshot = Boolean(options.snapshot);
  applySuc301Rules(db);
  stampBackupLabel(isSnapshot);
  db.updatedAt = new Date().toISOString();
  Sync.onSave();
}

setInterval(() => {
  if (db.loggedOut || !db.backupSettings?.autoEnabled) return;
  const lastTs = Number(db.backupSettings.lastSnapshotTs || db.backupSettings.lastBackupTs || 0);
  const intervalMs = Math.max(5, Number(db.backupSettings.intervalMinutes) || 30) * 60 * 1000;
  if (!lastTs || (Date.now() - lastTs) >= intervalMs) {
    save({ snapshot: true });
  }
}, 60000);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && !db.loggedOut) {
    save({ snapshot: true });
  }
});

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

let toastTimer = null;
function toast(s) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = up(s);
  t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.display = 'none'; }, 3000);
}

function closeSideMenu() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('menuBackdrop')?.classList.remove('show');
}

function go(p) {
  stopCameraScanner();
  if (db.loggedOut) return;
  if (!hasModulePermission(p)) return toast('TU USUARIO NO TIENE PERMISO PARA ESTE MÓDULO.');
  page = p;
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.page === p));
  closeSideMenu();
  render();
}

document.getElementById('nav').addEventListener('click', e => {
  const b = e.target.closest('button[data-page]');
  if (b) go(b.dataset.page);
});

document.getElementById('menuBtn').onclick = () => {
  const side = document.getElementById('sidebar');
  side.classList.toggle('open');
  document.getElementById('menuBackdrop')?.classList.toggle('show', side.classList.contains('open'));
};

function head(title, sub, extra = '') {
  return `<div class="pagehead"><div><h1>${esc(up(title))}</h1><div class="sub">${esc(up(sub))}</div></div>${extra}</div>`;
}
function metric(icon, n, label) {
  return `<div class="card"><div class="metric-icon">${icon}</div><div class="metric">${n}</div><div class="muted">${esc(up(label))}</div></div>`;
}
function minOf(p) { return Number.isFinite(Number(p.min)) ? Number(p.min) : Number(p.goal || 0); }
function maxOf(p) { return Number.isFinite(Number(p.max)) ? Number(p.max) : Number(p.goal || 0); }
function resupplyTarget(p) { return Math.max(Number(p.goal || 0), minOf(p)); }
function status(p) {
  // [SEMÁFORO] NEGRO: piso bajo el mínimo y sin bodega · ROJO: piso bajo el mínimo con bodega
  // VERDE: piso entre mínimo y máximo · AMARILLO: piso sobre el máximo. Con mín = máx = meta equivale al original.
  if (p.floor < minOf(p) && p.warehouse === 0) return ['SIN EXISTENCIA', 'black'];
  if (p.floor < minOf(p) && p.warehouse > 0) return ['FALTANTE', 'red'];
  if (p.floor > maxOf(p)) return ['EXCESO', 'yellow'];
  return ['CORRECTO', 'green'];
}

function locateProductByCode(rawCode) {
  const code = up(rawCode);
  if (!code) return null;
  const exact = db.products.find(p => up(p.sku) === code);
  if (exact) return exact;
  return db.products.find(p => up(p.sku).includes(code) || up(p.name).includes(code) || up(p.lot).includes(code)) || null;
}

function applyQuickScan(rawCode, targetPage = page) {
  const code = up(rawCode);
  scanQuery = code;
  if (!code) {
    if (targetPage === 'warehouse') whFilters.search = '';
    else if (targetPage === 'resupply') resupplyFilters.search = '';
    else if (targetPage === 'inventory') invFilters.search = '';
    else if (targetPage === 'reports') reportFilters.search = '';
    else if (targetPage === 'admin') catalogFilters.search = '';
    else if (targetPage === 'checklist') checklistSearch = '';
    render();
    return;
  }

  const found = locateProductByCode(code);
  if (targetPage === 'checklist') {
    checklistSearch = code;
    if (found) {
      selectedDept = up(found.dept);
      const matchingLot = db.lots.find(l => up(l.name) === up(found.lot) && l.dept === selectedDept) || getSortedLots(selectedDept, false)[0];
      if (matchingLot) {
        selectedLotId = matchingLot.id;
        const matchingLayout = (matchingLot.layouts || []).find(ly => (ly.items || []).some(it => up(it.sku) === up(found.sku))) || matchingLot.layouts?.[0];
        if (matchingLayout) selectedLayoutId = matchingLayout.id;
      }
      toast(`UBICADO: ${found.name} (${found.sku}) · ${found.dept} / ${found.lot}`);
    } else {
      toast(`FILTRADO POR CÓDIGO: ${code}`);
    }
    render();
    return;
  }

  if (targetPage === 'warehouse') {
    if (found) { whFilters.dept = found.dept; whFilters.lot = found.lot; }
    whFilters.search = found ? found.sku : code;
  } else if (targetPage === 'resupply') {
    if (found) { resupplyFilters.dept = found.dept; resupplyFilters.lot = found.lot; }
    resupplyFilters.search = found ? found.sku : code;
  } else if (targetPage === 'inventory') {
    if (found) { invFilters.dept = found.dept; invFilters.lot = found.lot; }
    invFilters.search = found ? found.sku : code;
  } else if (targetPage === 'reports') {
    if (found) { reportFilters.dept = found.dept; reportFilters.lot = found.lot; }
    reportFilters.search = found ? found.sku : code;
  } else if (targetPage === 'admin') {
    if (found) { catalogFilters.dept = found.dept; catalogFilters.lot = found.lot; }
    catalogFilters.search = found ? found.sku : code;
  }

  toast(found ? `ENCONTRADO: ${found.name} (${found.sku})` : `BUSCANDO CÓDIGO: ${code}`);
  render();
}

function stopCameraScanner() {
  if (barcodeScanTimer) {
    clearInterval(barcodeScanTimer);
    barcodeScanTimer = null;
  }
  if (barcodeStream) {
    barcodeStream.getTracks().forEach(t => t.stop());
    barcodeStream = null;
  }
  const wrap = document.getElementById('cameraScannerWrap');
  if (wrap) wrap.classList.add('hide');
}

async function toggleCameraScanner(targetPage = page) {
  const wrap = document.getElementById('cameraScannerWrap');
  const video = document.getElementById('cameraScannerVideo');
  if (barcodeStream) {
    stopCameraScanner();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !('BarcodeDetector' in window)) {
    toast('CÁMARA NO SOPORTADA AQUÍ; USA LECTOR DE CÓDIGO O ESCRIBE EL SKU.');
    document.getElementById('quickScanInput')?.focus();
    return;
  }
  try {
    barcodeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (wrap && video) {
      wrap.classList.remove('hide');
      video.srcObject = barcodeStream;
      await video.play();
    }
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'] });
    barcodeScanTimer = setInterval(async () => {
      if (!video || video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        if (codes && codes.length) {
          const val = up(codes[0].rawValue);
          stopCameraScanner();
          const inp = document.getElementById('quickScanInput');
          if (inp) inp.value = val;
          applyQuickScan(val, targetPage);
        }
      } catch (e) {}
    }, 350);
  } catch (e) {
    toast('NO SE PUDO ACCEDER A LA CÁMARA.');
  }
}

function renderScanBar(targetPage = page) {
  return `<div class="card" style="margin-bottom:14px;padding:14px">
    <div class="row" style="align-items:center;gap:8px">
      <div class="field" style="margin:0;flex:1;min-width:220px">
        <label>SCAN · CÓDIGO DE BARRAS / SKU / ARTÍCULO</label>
        <input id="quickScanInput" type="text" value="${esc(scanQuery)}" placeholder="ESCANEA CON LECTOR O ESCRIBE EL CÓDIGO Y PRESIONA ENTER..."
          onkeydown="if(event.key==='Enter'){event.preventDefault();applyQuickScan(this.value,'${esc(targetPage)}')}"
          oninput="scanQuery=up(this.value)">
      </div>
      <div class="actions" style="align-self:flex-end">
        <button type="button" class="btn small" onclick="applyQuickScan(document.getElementById('quickScanInput').value,'${esc(targetPage)}')">BUSCAR</button>
        <button type="button" class="btn small secondary" onclick="toggleCameraScanner('${esc(targetPage)}')">CÁMARA SCAN</button>
        <button type="button" class="btn small secondary" onclick="applyQuickScan('','${esc(targetPage)}')">LIMPIAR</button>
      </div>
    </div>
    <div id="cameraScannerWrap" class="hide" style="margin-top:10px">
      <video id="cameraScannerVideo" style="width:100%;max-width:420px;border-radius:10px;border:1px solid var(--line)" playsinline muted></video>
      <div class="actions" style="margin-top:6px">
        <button type="button" class="btn small danger" onclick="stopCameraScanner()">DETENER CÁMARA</button>
      </div>
    </div>
  </div>`;
}

async function logoutSession() {
  stopCameraScanner();
  if (!navigator.onLine && Sync.hasPendingWork()) return toast('HAY CAMBIOS SIN SINCRONIZAR. CONÉCTATE ANTES DE CERRAR SESIÓN PARA NO PERDERLOS.');
  if (Sync.hasPendingWork()) { await Sync.syncNow(); }
  await Sync.logout();
  db.loggedOut = true; db.users = [];
  render();
}

function loginView() {
  const st = Sync.status();
  return `<div class="login-wall card login-parisina">
    <div class="login-logo" role="img" aria-label="PARISINA"></div>
    <h2>INICIO DE SESIÓN · SUC. 301</h2>
    <div class="sub">INGRESA CON TU USUARIO Y CONTRASEÑA PARA REGISTRAR TRAZABILIDAD.</div>
    ${st.apiConfigured ? '' : '<div class="notice" style="margin-top:12px">FALTA CONFIGURAR LA URL DEL SERVIDOR EN CONFIG.JS.</div>'}
    <form onsubmit="event.preventDefault();submitLogin()">
      <div class="field"><label>USUARIO</label><input id="loginUser" autocomplete="username" autocapitalize="characters" placeholder="EJ. ADMIN O AUXILIAR" required></div>
      <div class="field"><label>CONTRASEÑA</label><input id="loginPass" type="password" autocomplete="current-password" placeholder="INGRESA TU CONTRASEÑA" required></div>
      <div class="login-actions">
        <button type="submit" class="btn" id="loginBtn">ENTRAR AL SISTEMA</button>
        <button type="button" class="btn secondary" onclick="recoverPassword()">RECUPERAR CONTRASEÑA</button>
        <button type="button" class="btn secondary alpha-pub-btn" onclick="window.Alpha && Alpha.pubOpen()">📦 VER EXISTENCIAS EN BODEGA</button>
        <button type="button" class="btn secondary alpha-tut-btn" onclick="window.Alpha && Alpha.tutorials(0)">▶ VER TUTORIALES</button>
      </div>
    </form>
  </div>
  <div class="login-place"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>LA PAZ, BCS</div>`;
}

async function submitLogin() {
  const username = up(document.getElementById('loginUser').value);
  const pass = document.getElementById('loginPass').value;
  if (!username || !pass) return toast('ESCRIBE TU USUARIO Y CONTRASEÑA.');
  if (!navigator.onLine) return toast('NECESITAS CONEXIÓN PARA INICIAR SESIÓN. DESPUÉS PODRÁS TRABAJAR SIN INTERNET.');
  const btn = document.getElementById('loginBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'VALIDANDO…'; }
  try {
    const u = await Sync.login(username, pass);
    db.currentUserId = u.id; db.user = u.fullName; db.role = u.role; db.loggedOut = false;
    if (!hasModulePermission(page)) page = (u.permissions || [])[0] || 'dashboard';
    render(); toast(`BIENVENIDO, ${u.fullName}.`);
  } catch (e) {
    toast(e.message || 'NO SE PUDO INICIAR SESIÓN.');
    if (btn) { btn.disabled = false; btn.textContent = 'ENTRAR AL SISTEMA'; }
  }
}

function recoverPassword() {
  // [MIGRACIÓN] Sin códigos públicos: el administrador asigna una contraseña temporal desde ADMINISTRACIÓN.
  toast('SOLICITA AL ADMINISTRADOR UNA CONTRASEÑA TEMPORAL. AL ENTRAR CON ELLA, EL SISTEMA TE PEDIRÁ CAMBIARLA.');
}

function changePasswordView() {
  return `<div class="login-wall card login-parisina">
    <div class="login-logo" role="img" aria-label="PARISINA"></div>
    <h2>ACTUALIZA TU CONTRASEÑA</h2>
    <div class="sub">${esc(up(db.user))}: POR SEGURIDAD DEBES DEFINIR UNA CONTRASEÑA PERSONAL ANTES DE CONTINUAR.</div>
    <form onsubmit="event.preventDefault();submitPasswordChange()">
      <div class="field"><label>CONTRASEÑA ACTUAL O TEMPORAL</label><input id="pwActual" type="password" autocomplete="current-password" required></div>
      <div class="field"><label>NUEVA CONTRASEÑA</label><input id="pwNew" type="password" autocomplete="new-password" required></div>
      <div class="field"><label>CONFIRMAR NUEVA CONTRASEÑA</label><input id="pwNew2" type="password" autocomplete="new-password" required></div>
      <div class="actions"><button type="submit" class="btn">GUARDAR Y CONTINUAR</button><button type="button" class="btn secondary" onclick="logoutSession()">CERRAR SESIÓN</button></div>
    </form>
  </div>`;
}

async function submitPasswordChange() {
  const a = document.getElementById('pwActual').value, n = document.getElementById('pwNew').value, n2 = document.getElementById('pwNew2').value;
  if (n !== n2) return toast('LAS CONTRASEÑAS NO COINCIDEN.');
  try { const r = await Sync.changePassword(a, n); toast(r.message); render(); }
  catch (e) { toast(e.message || 'NO SE PUDO CAMBIAR LA CONTRASEÑA.'); }
}

function firstSyncView() {
  const st = Sync.status();
  return `<div class="login-wall card login-parisina">
    <div class="login-logo" role="img" aria-label="PARISINA"></div>
    <h2>PRIMERA SINCRONIZACIÓN</h2>
    <div class="sub">DESCARGANDO CATÁLOGO, LOTES, LAYOUTS E HISTORIAL DESDE GOOGLE SHEETS PARA TRABAJAR TAMBIÉN SIN CONEXIÓN.</div>
    <div class="notice" style="margin-top:14px">${esc(st.error || (st.online ? 'SINCRONIZANDO… ESTO PUEDE TARDAR UNOS SEGUNDOS.' : 'SIN CONEXIÓN: CONÉCTATE A INTERNET PARA LA PRIMERA CARGA DE ESTE DISPOSITIVO.'))}</div>
    <div class="actions"><button type="button" class="btn" onclick="Sync.syncNow()">REINTENTAR</button><button type="button" class="btn secondary" onclick="logoutSession()">CERRAR SESIÓN</button></div>
  </div>`;
}

function render() {
  const titles = {
    dashboard: 'DASHBOARD', checklist: 'CHECKLIST / EXHIBICIÓN', warehouse: 'BODEGA',
    resupply: 'RESURTIDOS', inventory: 'INVENTARIOS', reports: 'REPORTES', admin: 'ADMINISTRACIÓN', evaluation: 'EVALUACIÓN'
  };
  const views = { dashboard, checklist, warehouse, resupply, inventory, reports, admin, evaluation: () => (window.Alpha ? Alpha.evaluationView() : dashboard()) };
  const u = currentUserObj();

  document.querySelectorAll('.nav button[data-page]').forEach(btn => {
    const mod = btn.dataset.page;
    btn.classList.toggle('hide', db.loggedOut || !Sync.hasSession() || !hasModulePermission(mod));
    btn.classList.toggle('active', mod === page);
  });

  document.getElementById('logoutBtn').classList.toggle('hide', db.loggedOut);
  document.getElementById('topTitle').textContent = db.loggedOut ? 'ACCESO AL SISTEMA' : (titles[page] || 'DASHBOARD');
  document.getElementById('userName').textContent = db.loggedOut ? 'SIN SESIÓN' : up(u?.fullName || db.user);
  document.getElementById('userRoleBadge').textContent = db.loggedOut ? 'INVITADO' : up(u?.role || db.role);

  updateSideStorageInfo();

  document.body.classList.remove('login-mode');
  if (db.loggedOut || !Sync.hasSession()) { db.loggedOut = true; document.body.classList.add('login-mode'); document.getElementById('view').innerHTML = loginView(); return; }
  if (Sync.currentUser()?.mustChange) { document.body.classList.add('login-mode'); document.getElementById('topTitle').textContent = 'ACCESO AL SISTEMA'; document.getElementById('view').innerHTML = changePasswordView(); return; }
  if (Sync.needsFirstSync()) { document.body.classList.add('login-mode'); document.getElementById('view').innerHTML = firstSyncView(); return; }
  if (!hasModulePermission(page)) page = u?.permissions?.[0] || 'dashboard';
  document.getElementById('view').innerHTML = (views[page] || dashboard)();
  if (page === 'checklist') {
    showCounts();
    const activeCount = db.counts.find(c => c.layoutId === selectedLayoutId && up(c.status) !== 'COMPLETADO');
    if (activeCount) drawCount(activeCount.id);
  }
}

function getTheoreticalModelsTarget() {
  const n = Number(db.expectedModelsTarget);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 2089;
}

function dashboard() {
  const totalModels = new Set(db.products.filter(p => p.active !== false).map(p => up(p.sku))).size;
  const theoreticalModels = getTheoreticalModelsTarget();
  const low = db.products.filter(p => p.active && status(p)[1] === 'red').length;
  const zero = db.products.filter(p => p.active && status(p)[1] === 'black').length;
  const pending = db.orders.filter(o => up(o.status) !== 'COMPLETADO').length;
  const counts = db.counts.filter(c => up(c.status) !== 'COMPLETADO').length;
  return head('RESUMEN DE SUCURSAL', 'ESTADO GENERAL DE LA OPERACIÓN') +
    `<div class="grid">${metric('📦', `${totalModels} / ${theoreticalModels}`, 'MODELOS (CATÁLOGO / TEÓRICO)')}${metric('⚠️', low, 'FALTANTES EN PISO')}${metric('◼️', zero, 'SIN EXISTENCIA')}${metric('⇄', pending, 'RESURTIDOS PENDIENTES')}${metric('▤', counts, 'CONTEOS ABIERTOS')}</div>` +
    `<div class="notice">SEMÁFORO ACTIVO: ROJO (PISO BAJO EL MÍNIMO CON STOCK EN BODEGA), VERDE (PISO ENTRE MÍNIMO Y MÁXIMO), AMARILLO (EXCEDENTE SOBRE EL MÁXIMO), NEGRO (PISO BAJO EL MÍNIMO SIN EXISTENCIA EN BODEGA).</div>` +
    `<div class="two section"><div class="card"><h3>PRODUCTOS QUE REQUIEREN ATENCIÓN</h3>${attentionTable()}</div><div class="card"><h3>ACCESOS RÁPIDOS</h3><div class="actions"><button type="button" class="btn" onclick="go('checklist')">INICIAR CONTEO</button><button type="button" class="btn secondary" onclick="go('resupply')">VER RESURTIDOS</button><button type="button" class="btn secondary" onclick="go('warehouse')">REGISTRAR ENTRADA</button><button type="button" class="btn secondary" onclick="go('inventory')">INVENTARIO FÍSICO</button><button type="button" class="btn secondary" onclick="go('reports')">REPORTES EXCEL / INTELISIS</button></div><div class="notice" style="margin-top:18px">SESIÓN ACTIVA: <strong>${esc(up(db.user))}</strong> · ROL: <strong>${esc(up(db.role))}</strong> · CONFLICTOS REGISTRADOS: <strong>${db.conflicts.length}</strong>.</div></div></div>`;
}

function attentionTable() {
  const rows = getFilteredProducts({}).filter(p => p.floor < minOf(p)).slice(0, 8);
  return rows.length
    ? `<div class="tablewrap"><table><thead><tr><th>SKU</th><th>PRODUCTO</th><th>PISO</th><th>BODEGA</th><th>ESTADO</th></tr></thead><tbody>${rows.map(p => {
        const s = status(p);
        return `<tr><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.floor}</td><td>${p.warehouse}</td><td><span class="pill ${s[1]}">${s[0]}</span></td></tr>`;
      }).join('')}</tbody></table></div>`
    : '<div class="empty">NO HAY FALTANTES REGISTRADOS.</div>';
}

function checklist() {
  const depts = getSortedDepts(false);
  if (!depts.includes(selectedDept)) selectedDept = depts[0] || '';
  const deptMuebles = window.Alpha ? Alpha.deptMuebles(selectedDept) : [];   // [ALPHA 1.2] navegación por mueble
  if (!deptMuebles.some(x => x.id === selectedLayoutId)) selectedLayoutId = deptMuebles[0]?.id || null;

  const q = up(checklistSearch);
  const quickMatches = q ? getFilteredProducts({ search: q }).slice(0, 10) : [];

  return head('CHECKLIST / EXHIBICIÓN', 'NAVEGA POR DEPARTAMENTO Y MUEBLE. CADA MUEBLE MUESTRA LOS LOTES QUE TRAE. CADA TOQUE SUMA UNA PIEZA.') +
    renderScanBar('checklist') +
    `<div class="card">
      <div class="field" style="margin-top:0"><label>BUSCADOR RÁPIDO EN EXHIBICIÓN (SKU, ARTÍCULO O LOTE)</label>
        <input type="text" value="${esc(checklistSearch)}" placeholder="ESCRIBE UN SKU O NOMBRE PARA UBICAR SU DEPARTAMENTO Y LOTE..."
          oninput="if(window.Alpha){Alpha.checklistSearchInput(this.value)}else{checklistSearch=up(this.value);render()}">
      </div>
      ${q ? `<div class="notice">COINCIDENCIAS (${quickMatches.length}): ${quickMatches.length
        ? quickMatches.map(m => `<button type="button" class="btn small secondary" style="margin:2px" onclick="applyQuickScan('${esc(m.sku)}','checklist')">${esc(m.sku)} · ${esc(m.name)} (${esc(m.dept)} / ${esc(m.lot)})</button>`).join('')
        : 'SIN COINCIDENCIAS EN CATÁLOGO.'}</div>` : ''}
      <div class="breadcrumb">DEPARTAMENTOS <span>›</span> MUEBLES <span>›</span> LOTES DEL MUEBLE</div>
      <h3>1. SELECCIONA UN DEPARTAMENTO</h3>
      <div class="dept-grid">${depts.map(d => `<button type="button" class="navtile ${d === selectedDept ? 'active' : ''}" onclick="selectDept('${esc(d)}')"><strong>${esc(d)}</strong><small>${window.Alpha ? Alpha.deptMuebles(d).length + ' MUEBLES · ' : ''}${getSortedLots(d, false).length} LOTES</small></button>`).join('')}</div>
      <div class="section" id="layoutPicker">${renderLayoutPicker()}</div>
      <div class="section" id="countArea"></div>
      <div class="section" id="countsList"></div>
    </div>`;
}

/** [ALPHA 1.2] Muebles de un lote: los suyos + los de otros lotes del mismo departamento que tienen artículos de este lote. */
function lotLayouts(lot) { return window.Alpha ? Alpha.layoutsForLot(lot) : (lot?.layouts || []); }
/** [ALPHA 1.2] Busca un mueble en cualquier lote: { lot (lote donde vive), layout }. */
function findLayoutAnyLot(id) { for (const l of db.lots) { const ly = (l.layouts || []).find(x => x.id === id); if (ly) return { lot: l, layout: ly }; } return null; }
function renderLayoutPicker() {
  if (window.Alpha) return Alpha.renderMueblePicker(); // [ALPHA 1.2] DEPARTAMENTO › MUEBLE › LOTES
  const lot = db.lots.find(x => x.id === selectedLotId);
  if (!lot) return '<div class="empty">SELECCIONA UN LOTE.</div>';
  const layouts = [...lotLayouts(lot)].sort((a, b) => cmpAlpha(a.name, b.name));
  return `<h3>3. LAYOUTS DE ${esc(lot.name)}</h3>
    <div class="layout-grid">${layouts.map(l => `<button type="button" class="navtile ${l.id === selectedLayoutId ? 'active' : ''}" onclick="selectLayout('${esc(l.id)}')"><strong>${esc(l.name)}</strong><small>${up(l.type || 'CUSTOM')} · ${l.items.length} POS.${l._sharedFrom ? ' · COMPARTIDO CON ' + esc(l._sharedFrom) : ''}</small></button>`).join('') || '<div class="empty">ESTE LOTE TODAVÍA NO TIENE LAYOUTS. PUEDES HACER INVENTARIOS FÍSICOS EN EL MÓDULO INVENTARIOS.</div>'}</div>
    ${layouts.length ? `<button type="button" class="btn" onclick="startSelectedCount()">INICIAR / CONTINUAR CONTEO</button>` : ''}`;
}

function selectDept(d) { selectedDept = up(d); const lot = getSortedLots(selectedDept, false)[0]; selectedLotId = lot?.id || null; selectedLayoutId = (window.Alpha ? Alpha.deptMuebles(selectedDept)[0]?.id : lotLayouts(lot)[0]?.id) || null; render(); }
function selectLot(id) { selectedLotId = id; const lot = db.lots.find(l => l.id === id); selectedLayoutId = lotLayouts(lot)[0]?.id || null; render(); }
function selectLayout(id) { selectedLayoutId = id; const picker = document.getElementById('layoutPicker'); if (picker) picker.innerHTML = renderLayoutPicker(); }

function startSelectedCount() {
  const home = findLayoutAnyLot(selectedLayoutId); // [ALPHA 1.2] el conteo se guarda con el lote donde vive el mueble
  const lot = home?.lot;
  const layout = home?.layout;
  if (!layout) return toast('PRIMERO CREA O SELECCIONA UN LAYOUT.');
  let c = db.counts.find(x => x.layoutId === layout.id && up(x.status) !== 'COMPLETADO'); // [CORRECCIÓN E1]
  if (!c) {
    c = {
      id: Date.now(), dept: up(lot.dept), lotId: lot.id, lotName: up(lot.name),
      layoutId: layout.id, layoutName: up(layout.name), type: layout.type || 'custom',
      status: 'EN PROCESO', created: new Date().toISOString(), entries: {}, owner: up(db.user), flow: 'inv'
    };
    db.counts.push(c); save();
  }
  showCounts(); drawCount(c.id);
}

function drawCount(id) {
  const c = db.counts.find(x => x.id === id);
  const area = document.getElementById('countArea');
  if (!c || !area) return;
  const lot = db.lots.find(x => x.id === c.lotId);
  const layout = lot?.layouts?.find(x => x.id === c.layoutId);
  if (!layout) return;
  const zoom = layout.crop?.zoom || 1, panX = layout.crop?.panX || 0, panY = layout.crop?.panY || 0;

  const body = `
    <div class="notice">TOCA CADA MARCADOR PARA SUMAR UNA PIEZA O AJUSTA CON + / − Y CAPTURA MANUAL EN LA TABLA.</div>
    ${layout.listOnly ? '<div class="notice alpha-listonly">MUEBLE DE LISTA: TODAVÍA NO TIENE POSICIONES. CUENTA EN LA TABLA DE ABAJO.</div>' : ''}
    <div class="layout-frame${layout.listOnly ? ' hide' : ''}"${layout.layoutRatio ? ` style="aspect-ratio:1/${layout.layoutRatio};max-width:min(100%,calc(74vh / ${layout.layoutRatio}))"` : ''}>
      <div class="layout-stage" style="transform:translate(${panX}%,${panY}%) scale(${zoom});--inv:${1 / zoom}">
      <div class="layout-media-layer">
        ${layout.image ? `<img src="${esc(Sync.imgSrc(layout.image))}" alt="${esc(layout.name)}">` : ''}
      </div>
      <div class="layout-pins-layer">
        ${layout.items.map((p, i) => {
          const e = c.entries[p.pos];
          const x = Number.isFinite(Number(p.x)) ? p.x : (((i % 3) + 0.5) / 3) * 100;
          const y = Number.isFinite(Number(p.y)) ? p.y : (((Math.floor(i / 3) + 0.5) / Math.max(1, Math.ceil(layout.items.length / 3))) * 100);
          return `<button type="button" class="layout-auto-pin${window.Alpha && Alpha.hasFault(layout.id, p.pos) ? ' alpha-fault' : ''}" style="left:${x}%;top:${y}%" title="POS. ${p.pos} · ${esc(up(p.sku))} · ${esc(up(p.name))}" onclick="incrementCustom(${id},${p.pos})"><small>#${esc(String(p.label ? p.label.replace(/^ARRIBA/, 'A').replace(/^CARA /, 'C') : p.pos))}</small>${e?.qty ?? 0}</button>`;
        }).join('')}
      </div>
      </div>
    </div>
    <div class="tablewrap">
      <table>
        <thead><tr><th>POS.</th><th>LADO / TIPO</th><th>SKU</th><th>DESCRIPCIÓN</th><th>SEMBRADO</th><th>${window.Alpha ? 'CONTEO ACTUAL / FALLA' : 'CONTEO ACTUAL'}</th>${window.Alpha ? '' : '<th>STOCK BODEGA</th>'}<th>OBSERVACIÓN (OPCIONAL)</th></tr></thead>
        <tbody>${layout.items.map(p => {
          const entry = c.entries[p.pos];
          const q = entry?.qty ?? 0;
          const prod = db.products.find(x => x.sku === up(p.sku));
          const goal = prod?.goal ?? 0;
          const wh = prod?.warehouse ?? 0;
          return `<tr>
            <td>${esc(String(p.label || p.pos))}</td>
            <td>${esc(up(p.side || layout.type || 'GENERAL'))}</td>
            <td>${esc(up(p.sku))}</td>
            <td>${esc(up(p.name || prod?.name || ''))}</td>
            <td><span class="stock-ref"><strong>${goal}</strong>PZ</span></td>
            <td><div class="position-controls">
              <button type="button" onclick="adjustCustom(${id},${p.pos},-1)">−</button>
              <input type="number" min="0" step="1" value="${q}" onchange="setCustomQty(${id},${p.pos},this.value)">
              <button type="button" onclick="adjustCustom(${id},${p.pos},1)">+</button>
            </div>${window.Alpha ? `<div class="alpha-fault-cell">${Alpha.faultCell(layout.id, p.pos)}</div>` : ''}</td>
            ${window.Alpha ? '' : `<td><span class="stock-ref"><strong>${wh}</strong>PZ</span></td>`}
            <td><input type="text" placeholder="OPCIONAL" value="${esc(up(entry?.note || ''))}" onchange="setEntryNote(${id},${p.pos},this.value)"></td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>`;

  area.innerHTML = `<h3>${esc(up(c.dept))} / ${esc(up(c.lotName))} / ${esc(up(c.layoutName))}</h3>
    <div class="sub">CONTEO ${c.id} · ${esc(up(c.status))} · ${esc(up(c.owner))}</div>
    ${body}
    <div class="actions section">
      <button type="button" class="btn secondary" onclick="saveCountDraft(${id})">GUARDAR BORRADOR</button>
      <button type="button" class="btn" onclick="finishCount(${id})">FINALIZAR CONTEO</button>
    </div>`;
}

function setEntryNote(countId, pos, note) {
  const c = db.counts.find(x => x.id === countId);
  if (!c || up(c.status) === 'COMPLETADO') return;
  const entry = c.entries[pos];
  if (!entry) return;
  entry.note = up(note); entry.user = up(db.user); entry.at = new Date().toISOString(); save();
}

function setCountValue(c, pos, sku, value) {
  if (!c || up(c.status) === 'COMPLETADO') return toast('CONTEO CERRADO.');
  const q = Number(value);
  if (!Number.isInteger(q) || q < 0) return toast('USA UNA CANTIDAD ENTERA DESDE CERO.');
  const old = c.entries[pos] || { sku: up(sku), qty: 0, note: '' };
  if (old.user && old.user !== up(db.user) && old.qty !== q) {
    db.conflicts.push({ id: Date.now(), module: 'CHECKLIST', ref: `CONTEO #${c.id} POS.${pos}`, prevUser: old.user, prevVal: old.qty, newUser: up(db.user), newVal: q, at: new Date().toISOString() });
  }
  old.sku = up(sku); old.qty = q; old.user = up(db.user); old.at = new Date().toISOString();
  c.entries[pos] = old; save(); drawCount(c.id);
}

function adjustCustom(id, pos, delta) {
  const c = db.counts.find(x => x.id === id);
  const lot = db.lots.find(x => x.id === c?.lotId);
  const layout = lot?.layouts?.find(x => x.id === c?.layoutId);
  const p = layout?.items?.find(x => x.pos === pos);
  if (!c || !p) return;
  const q = (c.entries[pos]?.qty || 0) + delta;
  if (q < 0) return toast('LA CANTIDAD NO PUEDE SER NEGATIVA.');
  setCountValue(c, pos, p.sku, q);
}

function setCustomQty(id, pos, value) {
  const c = db.counts.find(x => x.id === id);
  const lot = db.lots.find(x => x.id === c?.lotId);
  const layout = lot?.layouts?.find(x => x.id === c?.layoutId);
  const p = layout?.items?.find(x => x.pos === pos);
  if (c && p) setCountValue(c, pos, p.sku, value);
}

function incrementCustom(id, pos) {
  const c = db.counts.find(x => x.id === id);
  if (!c || up(c.status) === 'COMPLETADO') return toast('CONTEO CERRADO.');
  const lot = db.lots.find(x => x.id === c.lotId);
  const layout = lot?.layouts?.find(x => x.id === c.layoutId);
  const p = layout?.items?.find(x => x.pos === pos);
  if (!p) return;
  const e = c.entries[pos] || { sku: up(p.sku), qty: 0, note: '' };
  e.qty += 1; e.user = up(db.user); e.at = new Date().toISOString();
  c.entries[pos] = e; save(); drawCount(id);
}

function saveCountDraft() { save(); showCounts(); toast('BORRADOR GUARDADO EN ESTE DISPOSITIVO.'); }

function finishCount(id) {
  const c = db.counts.find(x => x.id === id);
  if (!c) return;
  const lot = db.lots.find(x => x.id === c.lotId);
  const layout = lot?.layouts?.find(x => x.id === c.layoutId);
  const entries = Object.entries(c.entries || {});
  const layoutItems = Array.isArray(layout?.items) ? layout.items : [];

  if (!entries.length && !layoutItems.length) return toast('REGISTRA AL MENOS UNA POSICIÓN.');

  const allPositions = layoutItems.length
    ? layoutItems.map(p => ({
        pos: p.pos,
        sku: up(p.sku),
        qty: Number(c.entries?.[p.pos]?.qty ?? 0),
        note: String(c.entries?.[p.pos]?.note || '').trim()
      }))
    : entries.map(([pos, e]) => ({
        pos,
        sku: up(e.sku),
        qty: Number(e.qty ?? 0),
        note: String(e.note || '').trim()
      }));

  // [ALPHA 1.2] La observación en posiciones con 0 es opcional (antes era obligatoria).

  c.status = 'COMPLETADO'; c.closed = new Date().toISOString();
  // [CORRECCIÓN E5] Si un SKU aparece en varias posiciones del mueble, se suman sus piezas.
  const totals = {};
  allPositions.forEach(item => {
    if (item.sku && !item.sku.startsWith('PENDIENTE-')) totals[item.sku] = (totals[item.sku] || 0) + item.qty;
  });
  Object.keys(totals).forEach(sku => {
    const prod = db.products.find(x => up(x.sku) === sku);
    if (prod) prod.floor = totals[sku];
  });
  db.moves.push({ id: Date.now(), type: 'CONTEO DE PISO', detail: `${up(c.lotName)} · CONTEO #${id}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('CONTEO FINALIZADO Y EXISTENCIAS DE PISO ACTUALIZADAS.');
}

function showCounts() {
  const el = document.getElementById('countsList');
  if (!el) return;
  el.innerHTML = `<h3>CONTEOS REGISTRADOS</h3>${db.counts.length
    ? `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE / LAYOUT</th><th>ESTADO</th><th>RESPONSABLE</th><th>ACCIÓN</th></tr></thead><tbody>${db.counts.map(c => `<tr><td>${esc(up(c.dept))}</td><td>${esc(up(c.lotName || ''))} ${c.layoutName ? '· ' + esc(up(c.layoutName)) : ''}</td><td>${esc(up(c.status))}</td><td>${esc(up(c.owner))}</td><td><button type="button" class="btn small secondary" onclick="drawCount(${c.id})">ABRIR</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">TODAVÍA NO HAY CONTEOS.</div>'}`;
}

function warehouse() {
  const depts = getSortedDepts(false);
  const lots = getSortedLots(whFilters.dept, false);
  const selectProducts = getFilteredProducts({ dept: whFilters.dept, lot: whFilters.lot });
  const rows = getFilteredProducts(whFilters);

  return head('BODEGA', 'FILTRA POR DEPARTAMENTO > LOTE > ARTÍCULO, REGISTRA MOVIMIENTOS Y EXPORTA A EXCEL.') +
    renderScanBar('warehouse') +
    `<div class="card"><h3>REGISTRAR MOVIMIENTO DE BODEGA</h3><div class="formrow">
      ${window.Alpha ? Alpha.moveSelectors() : `<div class="field"><label>ARTÍCULO / SKU (ORDEN ALFABÉTICO)</label><select id="whSku">${selectProducts.map(p => `<option value="${esc(p.sku)}">${esc(p.name)} — ${esc(p.sku)} (${esc(p.lot)})</option>`).join('')}</select></div>`}
      <div class="field"><label>TIPO DE MOVIMIENTO</label><select id="whType"><option value="ENTRADA">ENTRADA</option><option value="SALIDA POR VENTA">SALIDA POR VENTA</option><option value="SALIDA POR RESURTIDO">SALIDA POR RESURTIDO (TRASPASO A PISO)</option></select></div>
      <div class="field"><label>CANTIDAD</label><input id="whQty" type="number" min="1" step="1" value="1"></div>
      <div class="field"><label>REFERENCIA / MOTIVO</label><input id="whNote" placeholder="FACTURA, RECEPCIÓN O RESURTIDO"></div>
    </div><button type="button" class="btn" onclick="warehouseMove()">REGISTRAR MOVIMIENTO</button></div>

    <div class="card section">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
        <h3 style="margin:0">EXISTENCIAS DE BODEGA (${rows.length} ARTÍCULOS)</h3>
        <button type="button" class="btn secondary small" onclick="exportWarehouseExcel()">EXPORTAR A EXCEL (.XLSX)</button>
      </div>
      <div class="filterbar">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select onchange="setWhFilter('dept',this.value)"><option value="">TODOS LOS DEPARTAMENTOS</option>${depts.map(d => `<option value="${esc(d)}" ${whFilters.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select onchange="setWhFilter('lot',this.value)"><option value="">TODOS LOS LOTES</option>${lots.map(l => `<option value="${esc(l.name)}" ${whFilters.lot === l.name ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(whFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setWhFilter('search',this.value)"></div>
      </div>
      <div class="tablewrap">
        <table>
          <thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>CÓDIGO</th><th>BODEGA</th><th>PISO</th><th>TOTAL</th><th>SEMÁFORO</th></tr></thead>
          <tbody>${rows.length ? rows.map(p => {
            const s = status(p);
            const total = Number(p.warehouse || 0) + Number(p.floor || 0);
            return `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.name)}</td><td>${esc(p.sku)}</td><td><strong>${p.warehouse}</strong></td><td>${p.floor}</td><td><strong>${total}</strong></td><td><span class="pill ${s[1]}">${s[0]}</span></td></tr>`;
          }).join('') : '<tr><td colspan="8"><div class="empty">NO HAY ARTÍCULOS CON ESOS FILTROS.</div></td></tr>'}</tbody>
        </table>
      </div>
    </div>
    ${warehouseHistory()}`;
}

function warehouseHistory() {
  // [MIGRACIÓN] Historial de movimientos de bodega (antes solo en Reportes › Actividad).
  const types = ['ENTRADA', 'SALIDA POR VENTA', 'SALIDA POR RESURTIDO', 'RESURTIDO'];
  const q = up(whFilters.search);
  const rows = [...db.moves].filter(m => types.includes(up(m.type)))
    .filter(m => { const p = db.products.find(x => x.sku === up(m.sku)); return (!whFilters.dept || up(p?.dept) === whFilters.dept) && (!whFilters.lot || up(p?.lot) === whFilters.lot) && (!q || up(m.sku).includes(q) || up(p?.name || '').includes(q)); })
    .reverse().slice(0, 100);
  return `<div class="card section"><h3>HISTORIAL DE MOVIMIENTOS DE BODEGA (${rows.length} MÁS RECIENTES)</h3>
    ${rows.length ? `<div class="tablewrap"><table><thead><tr><th>FECHA / HORA</th><th>USUARIO</th><th>TIPO</th><th>SKU</th><th>CANT.</th><th>REFERENCIA</th></tr></thead><tbody>${rows.map(m => `<tr><td>${esc((m.at || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(up(m.user))}</td><td>${esc(up(m.type))}</td><td>${esc(up(m.sku || ''))}</td><td>${m.qty ?? '—'}</td><td>${esc(up(m.note || m.detail || ''))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN MOVIMIENTOS DE BODEGA PARA ESE FILTRO.</div>'}
    <div class="footnote">EL KARDEX CON EXISTENCIA ANTERIOR Y POSTERIOR DE CADA CAMBIO ESTÁ EN REPORTES › KARDEX (SERVIDOR).</div></div>`;
}

function setWhFilter(key, val) {
  whFilters[key] = up(val);
  if (key === 'dept') whFilters.lot = '';
  render();
}

function warehouseMove() {
  const sku = up(document.getElementById('whSku').value);
  const p = db.products.find(x => x.sku === sku);
  const type = up(document.getElementById('whType').value);
  const q = Number(document.getElementById('whQty').value);
  const note = up(document.getElementById('whNote').value);
  if (!p) return toast('SELECCIONA UN PRODUCTO VÁLIDO.');
  if (!Number.isInteger(q) || q < 1) return toast('CANTIDAD INVÁLIDA.');
  if (type === 'ENTRADA') p.warehouse += q;
  else if (type === 'SALIDA POR VENTA') {
    if (p.warehouse < q) return toast('NO HAY EXISTENCIA SUFICIENTE EN BODEGA.');
    p.warehouse -= q;
  } else if (type === 'SALIDA POR RESURTIDO') {
    if (p.warehouse < q) return toast('NO HAY EXISTENCIA SUFICIENTE EN BODEGA PARA RESURTIR.');
    p.warehouse -= q; p.floor += q;
  }
  db.moves.push({ id: Date.now(), sku: p.sku, type, qty: q, note, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('MOVIMIENTO REGISTRADO.');
}

function exportSheetOrCSV(filenameBase, sheetName, aoa) {
  if (window.XLSX) {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName);
    window.XLSX.writeFile(wb, `${filenameBase}.xlsx`);
    toast('ARCHIVO EXCEL (.XLSX) DESCARGADO.');
  } else {
    download(`${filenameBase}.csv`, csv(aoa));
    toast('EXPORTADO COMO CSV COMPATIBLE CON EXCEL.');
  }
}

function exportWarehouseExcel() {
  const rows = getFilteredProducts(whFilters);
  const data = [
    ['DEPARTAMENTO', 'LOTE', 'DESCRIPCIÓN', 'CÓDIGO', 'BODEGA', 'PISO', 'TOTAL'],
    ...rows.map(p => [p.dept, p.lot, p.name, p.sku, Number(p.warehouse || 0), Number(p.floor || 0), Number(p.warehouse || 0) + Number(p.floor || 0)])
  ];
  exportSheetOrCSV(`bodega_suc301_${new Date().toISOString().slice(0, 10)}`, 'BODEGA_SUC301', data);
}

function resupply() {
  const depts = getSortedDepts(false);
  const lots = getSortedLots(resupplyFilters.dept, false);
  const needs = getFilteredProducts(resupplyFilters).filter(p => p.floor < minOf(p) && p.warehouse > 0);
  const filteredOrders = [...db.orders].filter(o => {
    const p = db.products.find(x => x.sku === up(o.sku));
    const dept = up(p?.dept || '');
    const lot = up(p?.lot || '');
    const q = up(resupplyFilters.search);
    if (resupplyFilters.dept && dept !== resupplyFilters.dept) return false;
    if (resupplyFilters.lot && lot !== resupplyFilters.lot) return false;
    if (q && !up(o.sku).includes(q) && !up(o.name || p?.name || '').includes(q)) return false;
    return true;
  }).sort((a, b) => cmpAlpha(a.name, b.name));

  return head('RESURTIDOS', 'FILTRA POR DEPARTAMENTO > LOTE > ARTÍCULO Y GESTIONA ENTREGAS PARCIALES O COMPLETAS.') +
    renderScanBar('resupply') +
    `<div class="card">
      <h3>ARTÍCULOS QUE REQUIEREN RESURTIDO (${needs.length})</h3>
      <div class="filterbar">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select onchange="setResupplyFilter('dept',this.value)"><option value="">TODOS LOS DEPARTAMENTOS</option>${depts.map(d => `<option value="${esc(d)}" ${resupplyFilters.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select onchange="setResupplyFilter('lot',this.value)"><option value="">TODOS LOS LOTES</option>${lots.map(l => `<option value="${esc(l.name)}" ${resupplyFilters.lot === l.name ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(resupplyFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setResupplyFilter('search',this.value)"></div>
      </div>
      ${needs.length
        ? `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>SKU</th><th>ARTÍCULO</th><th>PISO</th><th>MÍN / META</th><th>BODEGA</th><th>SUGERIDO</th><th>ACCIÓN</th></tr></thead><tbody>${needs.map(p => {
            const q = Math.min(resupplyTarget(p) - p.floor, p.warehouse);
            return `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.floor}</td><td>${minOf(p)} / ${p.goal}</td><td>${p.warehouse}</td><td><strong>${q}</strong></td><td><button type="button" class="btn small" onclick="createOrder('${esc(p.sku)}',${q})">GENERAR ORDEN</button></td></tr>`;
          }).join('')}</tbody></table></div>`
        : '<div class="empty">NO HAY ARTÍCULOS CON RESURTIDO PENDIENTE DE GENERAR PARA ESE FILTRO.</div>'}
    </div>
    <div class="section"><h3>ÓRDENES DE RESURTIDO (ENTREGAS PARCIALES / COMPLETAS)</h3>${ordersTable(filteredOrders)}</div>`;
}

function setResupplyFilter(key, val) {
  resupplyFilters[key] = up(val);
  if (key === 'dept') resupplyFilters.lot = '';
  render();
}

function createOrder(sku, q) {
  const cleanSku = up(sku);
  const p = db.products.find(x => x.sku === cleanSku);
  if (!p) return;
  const maxQty = Math.min(p.warehouse, Math.max(0, resupplyTarget(p) - p.floor));
  const qty = Number(q);
  if (!Number.isInteger(qty) || qty < 1 || qty > maxQty) return toast('CANTIDAD NO VÁLIDA.');
  if (db.orders.some(o => o.sku === cleanSku && up(o.status) !== 'COMPLETADO')) return toast('YA EXISTE UNA ORDEN ABIERTA PARA ESTE SKU.');
  db.orders.push({ id: Date.now(), sku: cleanSku, name: p.name, qty, delivered: 0, status: 'PENDIENTE', created: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('ORDEN DE RESURTIDO GENERADA.');
}

function deliverOrderPartial(id) {
  const o = db.orders.find(x => x.id === id);
  const p = db.products.find(x => x.sku === up(o?.sku));
  if (!o || !p) return;
  const input = document.getElementById(`deliv-qty-${id}`);
  const q = Number(input ? input.value : 0);
  const pending = o.qty - o.delivered;
  const maxAllowed = Math.min(pending, p.warehouse);
  if (!Number.isInteger(q) || q < 1) return toast('INDICA UNA CANTIDAD ENTERA MAYOR A CERO.');
  if (q > p.warehouse) return toast('NO PUEDES ENTREGAR MÁS DE LO DISPONIBLE EN BODEGA.');
  if (q > pending) return toast('LA ENTREGA EXCEDE EL PENDIENTE DE LA ORDEN.');
  if (maxAllowed < 1) return toast('SIN EXISTENCIA EN BODEGA.');
  p.warehouse -= q; p.floor += q; o.delivered += q;
  o.status = o.delivered === o.qty ? 'COMPLETADO' : 'PARCIAL / PENDIENTE';
  o.updated = new Date().toISOString();
  db.moves.push({ id: Date.now(), sku: o.sku, type: 'RESURTIDO', qty: q, note: `ORDEN #${o.id} (${o.delivered}/${o.qty})`, at: new Date().toISOString(), user: up(db.user), order: o.id });
  save(); render(); toast(`ENTREGA REGISTRADA: ${q} PZ. PENDIENTE: ${o.qty - o.delivered} PZ.`);
}

function ordersTable(list = db.orders) {
  return list.length
    ? `<div class="tablewrap"><table><thead><tr><th>SKU</th><th>ARTÍCULO</th><th>SOLICITADO</th><th>ENTREGADO</th><th>PENDIENTE</th><th>BODEGA DISP.</th><th>ESTADO</th><th>ENTREGA PARCIAL / TOTAL</th></tr></thead><tbody>${list.map(o => {
        const p = db.products.find(x => x.sku === up(o.sku));
        const wh = p?.warehouse ?? 0;
        const pending = Math.max(0, o.qty - o.delivered);
        const maxDeliver = Math.min(pending, wh);
        const done = up(o.status) === 'COMPLETADO';
        return `<tr>
          <td>${esc(up(o.sku))}</td><td>${esc(up(o.name || p?.name || ''))}</td><td>${o.qty}</td><td>${o.delivered}</td>
          <td><strong>${pending}</strong></td><td>${wh}</td>
          <td><span class="pill ${done ? 'green' : 'yellow'}">${esc(up(o.status))}</span></td>
          <td>${!done ? `<div class="actions"><input id="deliv-qty-${o.id}" type="number" min="1" max="${Math.max(1, maxDeliver)}" value="${Math.max(1, maxDeliver)}" style="width:65px;padding:6px;border:1px solid #cbd8d0;border-radius:7px"><button type="button" class="btn small" onclick="deliverOrderPartial(${o.id})">SURTIR</button></div>` : '—'}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`
    : '<div class="empty">NO HAY ÓRDENES REGISTRADAS.</div>';
}

function inventory() {
  const depts = getSortedDepts(false);
  const lots = getSortedLots(invFilters.dept, false);
  const sessions = [...(db.physicalInventories || [])]
    .filter(s => invFilters.status === 'TODOS' || up(s.status) === invFilters.status)
    .filter(s => !invFilters.dept || s.dept === invFilters.dept)
    .filter(s => !invFilters.lot || s.lot === invFilters.lot)
    .sort((a, b) => b.id - a.id);

  if (!selectedPhysInvId && sessions.length) selectedPhysInvId = sessions[0].id;
  const activeSession = (db.physicalInventories || []).find(s => s.id === selectedPhysInvId) || sessions[0] || null;

  return head('INVENTARIOS FÍSICOS', 'OPERATIVO SIN NECESIDAD DE LAYOUTS: FILTRA POR DEPARTAMENTO > LOTE > ARTÍCULO, CONTEOS POR FECHA Y AUTORIZACIÓN.') +
    renderScanBar('inventory') +
    `<div class="card"><h3>ABRIR NUEVO INVENTARIO FÍSICO POR FECHA</h3>
      <div class="formrow">
        <div class="field"><label>FECHA DE INVENTARIO</label><input id="physDate" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field"><label>1. DEPARTAMENTO</label><select id="physDept" onchange="syncPhysLotOptions()">${depts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></div>
        <div class="field"><label>2. LOTE (OPCIONAL · VACÍO = TODO EL DEPTO.)</label><select id="physLot"><option value="">TODOS LOS LOTES DEL DEPARTAMENTO</option>${getSortedLots(depts[0] || '', false).map(l => `<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field"><label>RESPONSABLE DE APERTURA</label><input value="${esc(up(db.user))}" disabled></div>
      </div>
      <button type="button" class="btn" onclick="createPhysicalInventory()">INICIAR INVENTARIO FÍSICO</button>
    </div>

    <div class="card section"><h3>SESIONES DE INVENTARIO FÍSICO</h3>
      <div class="filterbar">
        <div class="field" style="margin:0"><label>ESTADO</label><select onchange="setInvFilter('status',this.value)"><option value="TODOS" ${invFilters.status === 'TODOS' ? 'selected' : ''}>TODOS</option><option value="ACTIVO" ${invFilters.status === 'ACTIVO' ? 'selected' : ''}>ACTIVOS / EN CURSO</option><option value="CERRADO" ${invFilters.status === 'CERRADO' ? 'selected' : ''}>CERRADOS</option></select></div>
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select onchange="setInvFilter('dept',this.value)"><option value="">TODOS</option>${depts.map(d => `<option value="${esc(d)}" ${invFilters.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select onchange="setInvFilter('lot',this.value)"><option value="">TODOS</option>${lots.map(l => `<option value="${esc(l.name)}" ${invFilters.lot === l.name ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(invFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setInvFilter('search',this.value)"></div>
      </div>
      ${sessions.length ? `<div class="tablewrap"><table><thead><tr><th>FECHA</th><th>DEPARTAMENTO</th><th>LOTE</th><th>ESTADO</th><th>SKUS</th><th>ACCIÓN</th></tr></thead><tbody>${sessions.map(s => `<tr><td>${esc(s.date)}</td><td>${esc(s.dept)}</td><td>${esc(s.lot || 'TODOS')}</td><td><span class="pill ${s.status === 'ACTIVO' ? 'yellow' : 'green'}">${esc(s.status)}</span></td><td>${s.items.length}</td><td><button type="button" class="btn small secondary" onclick="openPhysicalInventory(${s.id})">SELECCIONAR</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">NO HAY INVENTARIOS FÍSICOS REGISTRADOS CON ESE FILTRO.</div>'}
    </div>

    ${activeSession ? renderPhysicalInventoryDetail(activeSession) : ''}`;
}

function syncPhysLotOptions() {
  const d = up(document.getElementById('physDept')?.value || '');
  const lotSel = document.getElementById('physLot');
  if (!lotSel) return;
  const lots = getSortedLots(d, false);
  lotSel.innerHTML = `<option value="">TODOS LOS LOTES DEL DEPARTAMENTO</option>` + lots.map(l => `<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('');
}

function setInvFilter(key, val) {
  invFilters[key] = up(val);
  if (key === 'dept') invFilters.lot = '';
  render();
}
function openPhysicalInventory(id) { selectedPhysInvId = id; render(); }

function createPhysicalInventory() {
  const date = document.getElementById('physDate').value || new Date().toISOString().slice(0, 10);
  const dept = normalizeDeptName(document.getElementById('physDept').value);
  const lot = up(document.getElementById('physLot').value);
  const scopeProducts = getFilteredProducts({ dept, lot });
  if (!scopeProducts.length) return toast('NO HAY PRODUCTOS ACTIVOS EN ESE DEPARTAMENTO / LOTE.');

  const session = {
    id: Date.now(), date, dept, lot, status: 'ACTIVO', createdBy: up(db.user), createdAt: new Date().toISOString(), applied: false, correctionRequests: [],
    items: scopeProducts.map((p, idx) => ({
      posKey: `${p.sku}-${idx + 1}`, sku: p.sku, name: p.name, lot: p.lot,
      sysFloor: Number(p.floor || 0), sysWarehouse: Number(p.warehouse || 0), sysTotal: Number(p.floor || 0) + Number(p.warehouse || 0),
      countedFloor: Number(p.floor || 0), countedWarehouse: Number(p.warehouse || 0), lockedBy: '', updatedBy: '', updatedAt: ''
    }))
  };
  db.physicalInventories.push(session);
  selectedPhysInvId = session.id;
  save(); render(); toast('INVENTARIO FÍSICO INICIADO.');
}

function refreshPhysRowMetrics(invId, posKey) {
  const s = db.physicalInventories.find(x => x.id === invId);
  const it = s?.items.find(x => x.posKey === posKey);
  if (!s || !it) return;

  const safeKey = domSafeKey(posKey);
  const physTotal = Number(it.countedFloor || 0) + Number(it.countedWarehouse || 0);
  const diff = physTotal - Number(it.sysTotal || 0);

  const floorInput = document.getElementById(`phys-floor-${invId}-${safeKey}`) || document.querySelector(`.phys-input-countedFloor[data-inv-id="${invId}"][data-pos-key="${CSS.escape(String(posKey))}"]`);
  const whInput = document.getElementById(`phys-wh-${invId}-${safeKey}`) || document.querySelector(`.phys-input-countedWarehouse[data-inv-id="${invId}"][data-pos-key="${CSS.escape(String(posKey))}"]`);
  const diffBadge = document.getElementById(`phys-diff-${invId}-${safeKey}`);
  const lockBadge = document.getElementById(`phys-lock-${invId}-${safeKey}`);

  if (floorInput && document.activeElement !== floorInput) floorInput.value = it.countedFloor;
  if (whInput && document.activeElement !== whInput) whInput.value = it.countedWarehouse;

  if (diffBadge) {
    diffBadge.textContent = diff > 0 ? `+${diff}` : String(diff);
    diffBadge.className = `pill ${diff === 0 ? 'green' : (diff < 0 ? 'red' : 'yellow')}`;
  }
  if (lockBadge) {
    lockBadge.textContent = it.lockedBy ? `EN USO: ${it.lockedBy}` : 'LIBRE';
    lockBadge.className = `pill ${it.lockedBy ? 'yellow' : ''}`;
  }
}

function updatePhysItemSilent(invId, posKey, field, rawVal) {
  const s = db.physicalInventories.find(x => x.id === invId);
  const it = s?.items.find(x => x.posKey === posKey);
  if (!s || !it) return false;
  if (up(s.status) === 'CERRADO') {
    toast('INVENTARIO CERRADO.');
    return false;
  }
  const curUser = up(db.user);
  if (it.lockedBy && it.lockedBy !== curUser) {
    toast(`POSICIÓN BLOQUEADA POR ${it.lockedBy}.`);
    return false;
  }
  const val = Number(rawVal);
  if (!Number.isInteger(val) || val < 0) {
    toast('CANTIDAD INVÁLIDA.');
    return false;
  }
  it[field] = val;
  it.lockedBy = curUser;
  it.updatedBy = curUser;
  it.updatedAt = new Date().toISOString();
  save();
  refreshPhysRowMetrics(invId, posKey);
  return true;
}

function stepPhysItem(invId, posKey, field, delta) {
  const s = db.physicalInventories.find(x => x.id === invId);
  const it = s?.items.find(x => x.posKey === posKey);
  if (!s || !it) return;
  const nextVal = Number(it[field] || 0) + Number(delta);
  if (nextVal < 0) return toast('LA CANTIDAD NO PUEDE SER NEGATIVA.');
  updatePhysItemSilent(invId, posKey, field, nextVal);
}

function handlePhysEnter(ev, invId, posKey, field) {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const ok = updatePhysItemSilent(invId, posKey, field, ev.currentTarget.value);
  if (!ok) return;

  const inputs = Array.from(document.querySelectorAll(`.phys-input-${field}[data-inv-id="${invId}"]`));
  const idx = inputs.indexOf(ev.currentTarget);
  const nextInput = idx >= 0 ? inputs[idx + 1] : null;
  if (nextInput) {
    nextInput.focus();
    nextInput.select?.();
    nextInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else {
    toast('ÚLTIMO ARTÍCULO DE LA LISTA.');
  }
}

function renderPhysicalInventoryDetail(s) {
  const isClosed = up(s.status) === 'CERRADO';
  const curUser = up(db.user);
  const q = up(invFilters.search);
  const visibleItems = s.items.filter(it => !q || up(it.sku).includes(q) || up(it.name).includes(q) || up(it.lot).includes(q));
  const pendingReqs = (s.correctionRequests || []).filter(r => up(r.status) === 'PENDIENTE');

  return `<div class="card section">
    <div class="row" style="justify-content:space-between;align-items:center">
      <div>
        <h3 style="margin:0">DETALLE INVENTARIO FÍSICO · ${esc(s.date)} (${esc(s.dept)}${s.lot ? ' / ' + esc(s.lot) : ''})</h3>
        <div class="sub">ESTADO: <strong>${esc(s.status)}</strong> · DIFERENCIAS APLICADAS: <strong>${s.applied ? 'SÍ' : 'NO'}</strong></div>
      </div>
      <div class="actions">
        ${!isClosed ? `<button type="button" class="btn secondary small" onclick="savePhysDraft(${s.id})">GUARDAR BORRADOR</button>` : ''}
        ${!isClosed && !s.applied ? `<button type="button" class="btn secondary small" onclick="authorizeAndApplyPhysDiffs(${s.id})">AUTORIZAR Y APLICAR DIFERENCIAS</button>` : ''}
        ${!isClosed ? `<button type="button" class="btn danger small" onclick="closePhysicalInventory(${s.id})">CERRAR INVENTARIO</button>` : ''}
      </div>
    </div>
    ${isClosed ? `<div class="notice" style="margin-top:12px">INVENTARIO CERRADO: EDICIÓN DIRECTA BLOQUEADA. PARA AJUSTAR UNA CANTIDAD, SOLICITA CORRECCIÓN Y AUTORÍZALA COMO ADMINISTRADOR.</div>` : ''}
    <div class="tablewrap" style="margin-top:12px">
      <table>
        <thead><tr><th>LOTE</th><th>SKU</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>SISTEMA (PISO/BOD)</th><th>FÍSICO PISO</th><th>FÍSICO BODEGA</th><th>DIF. TOTAL</th><th>BLOQUEO / CAPTURA</th><th>ACCIÓN</th></tr></thead>
        <tbody>${visibleItems.map(it => {
          const physTotal = Number(it.countedFloor || 0) + Number(it.countedWarehouse || 0);
          const diff = physTotal - Number(it.sysTotal || 0);
          const lockedOther = it.lockedBy && it.lockedBy !== curUser;
          const disabled = isClosed || lockedOther;
          const safeKey = domSafeKey(it.posKey);
          return `<tr>
            <td>${esc(it.lot)}</td><td>${esc(it.sku)}</td><td>${esc(it.name)}</td>
            <td>${it.sysFloor} / ${it.sysWarehouse} (<strong>${it.sysTotal}</strong>)</td>
            <td>
              <div class="position-controls" style="min-width:130px">
                <button type="button" ${disabled ? 'disabled' : ''} onclick="stepPhysItem(${s.id},'${esc(it.posKey)}','countedFloor',-1)">−</button>
                <input id="phys-floor-${s.id}-${safeKey}" class="phys-input-countedFloor" data-inv-id="${s.id}" data-pos-key="${esc(it.posKey)}" type="number" min="0" step="1" value="${it.countedFloor}" ${disabled ? 'disabled' : ''}
                  oninput="updatePhysItemSilent(${s.id},'${esc(it.posKey)}','countedFloor',this.value)"
                  onkeydown="handlePhysEnter(event,${s.id},'${esc(it.posKey)}','countedFloor')">
                <button type="button" ${disabled ? 'disabled' : ''} onclick="stepPhysItem(${s.id},'${esc(it.posKey)}','countedFloor',1)">+</button>
              </div>
            </td>
            <td>
              <div class="position-controls" style="min-width:130px">
                <button type="button" ${disabled ? 'disabled' : ''} onclick="stepPhysItem(${s.id},'${esc(it.posKey)}','countedWarehouse',-1)">−</button>
                <input id="phys-wh-${s.id}-${safeKey}" class="phys-input-countedWarehouse" data-inv-id="${s.id}" data-pos-key="${esc(it.posKey)}" type="number" min="0" step="1" value="${it.countedWarehouse}" ${disabled ? 'disabled' : ''}
                  oninput="updatePhysItemSilent(${s.id},'${esc(it.posKey)}','countedWarehouse',this.value)"
                  onkeydown="handlePhysEnter(event,${s.id},'${esc(it.posKey)}','countedWarehouse')">
                <button type="button" ${disabled ? 'disabled' : ''} onclick="stepPhysItem(${s.id},'${esc(it.posKey)}','countedWarehouse',1)">+</button>
              </div>
            </td>
            <td><span id="phys-diff-${s.id}-${safeKey}" class="pill ${diff === 0 ? 'green' : (diff < 0 ? 'red' : 'yellow')}">${diff > 0 ? '+' + diff : diff}</span></td>
            <td><span id="phys-lock-${s.id}-${safeKey}" class="pill ${it.lockedBy ? 'yellow' : ''}">${it.lockedBy ? 'EN USO: ' + esc(it.lockedBy) : 'LIBRE'}</span></td>
            <td>${!isClosed
              ? (lockedOther
                ? `<button type="button" class="btn small secondary" onclick="togglePhysLock(${s.id},'${esc(it.posKey)}',true)">LIBERAR</button>`
                : `<button type="button" class="btn small secondary" onclick="togglePhysLock(${s.id},'${esc(it.posKey)}',false)">${it.lockedBy === curUser ? 'SOLTAR POSICIÓN' : 'BLOQUEAR P/ MÍ'}</button>`)
              : `<button type="button" class="btn small secondary" onclick="requestPhysCorrection(${s.id},'${esc(it.posKey)}')">SOLICITAR CORRECCIÓN</button>`}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>
    ${(s.correctionRequests || []).length ? `<div class="section"><h4>SOLICITUDES DE CORRECCIÓN POST-CIERRE (${pendingReqs.length} PENDIENTES)</h4>
      <div class="tablewrap"><table><thead><tr><th>SKU</th><th>NUEVO PISO</th><th>NUEVA BODEGA</th><th>MOTIVO</th><th>SOLICITANTE</th><th>ESTADO</th><th>AUTORIZACIÓN</th></tr></thead><tbody>${s.correctionRequests.map(r => `<tr>
        <td>${esc(r.sku)}</td><td>${r.newFloor}</td><td>${r.newWarehouse}</td><td>${esc(r.reason)}</td><td>${esc(r.requestedBy)}</td>
        <td><span class="pill ${r.status === 'AUTORIZADA' ? 'green' : 'yellow'}">${esc(r.status)}</span></td>
        <td>${r.status === 'PENDIENTE' ? `<button type="button" class="btn small" onclick="approvePhysCorrection(${s.id},${r.id})">AUTORIZAR</button>` : `POR ${esc(r.approvedBy || '')}`}</td>
      </tr>`).join('')}</tbody></table></div></div>` : ''}
  </div>`;
}

function togglePhysLock(invId, posKey, forceUnlock) {
  const s = db.physicalInventories.find(x => x.id === invId);
  const it = s?.items.find(x => x.posKey === posKey);
  if (!s || !it || up(s.status) === 'CERRADO') return;
  const curUser = up(db.user);
  if (forceUnlock) {
    if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE LIBERAR LA POSICIÓN DE OTRO USUARIO.');
    it.lockedBy = '';
  } else {
    if (it.lockedBy && it.lockedBy !== curUser) return toast(`POSICIÓN BLOQUEADA POR ${it.lockedBy}.`);
    it.lockedBy = it.lockedBy === curUser ? '' : curUser;
  }
  save(); render();
}

function updatePhysItem(invId, posKey, field, rawVal) {
  updatePhysItemSilent(invId, posKey, field, rawVal);
}

function savePhysDraft() { save(); toast('BORRADOR DE INVENTARIO FÍSICO GUARDADO.'); }

function authorizeAndApplyPhysDiffs(invId) {
  if (!isAdmin()) return toast('SE REQUIERE ROL ADMINISTRADOR PARA AUTORIZAR Y APLICAR DIFERENCIAS.');
  const s = db.physicalInventories.find(x => x.id === invId);
  if (!s || s.applied) return;
  s.items.forEach(it => {
    const p = db.products.find(x => x.sku === it.sku);
    if (p) { p.floor = Number(it.countedFloor || 0); p.warehouse = Number(it.countedWarehouse || 0); }
  });
  s.applied = true; s.authorizedBy = up(db.user); s.authorizedAt = new Date().toISOString();
  db.moves.push({ id: Date.now(), type: 'AJUSTE INVENTARIO FÍSICO', detail: `INV. ${s.date} · ${s.dept}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('DIFERENCIAS AUTORIZADAS Y APLICADAS AL SISTEMA.');
}

function closePhysicalInventory(invId) {
  const s = db.physicalInventories.find(x => x.id === invId);
  if (!s) return;
  s.status = 'CERRADO'; s.closedAt = new Date().toISOString(); s.closedBy = up(db.user);
  s.items.forEach(it => { it.lockedBy = ''; });
  save(); render(); toast('INVENTARIO FÍSICO CERRADO Y BLOQUEADO.');
}

function requestPhysCorrection(invId, posKey) {
  const s = db.physicalInventories.find(x => x.id === invId);
  const it = s?.items.find(x => x.posKey === posKey);
  if (!s || !it) return;
  const newFloor = Number(prompt(`NUEVA CANTIDAD EN PISO PARA ${it.sku} (${it.name}):`, it.countedFloor));
  if (!Number.isInteger(newFloor) || newFloor < 0) return toast('CANTIDAD DE PISO INVÁLIDA.');
  const newWarehouse = Number(prompt(`NUEVA CANTIDAD EN BODEGA PARA ${it.sku}:`, it.countedWarehouse));
  if (!Number.isInteger(newWarehouse) || newWarehouse < 0) return toast('CANTIDAD DE BODEGA INVÁLIDA.');
  const reason = up(prompt('MOTIVO DE LA CORRECCIÓN:', 'RECONTEO VERIFICADO'));
  if (!reason) return toast('DEBES INDICAR UN MOTIVO.');
  s.correctionRequests = s.correctionRequests || [];
  s.correctionRequests.push({ id: Date.now(), posKey, sku: it.sku, newFloor, newWarehouse, reason, requestedBy: up(db.user), requestedAt: new Date().toISOString(), status: 'PENDIENTE' });
  save(); render(); toast('SOLICITUD DE CORRECCIÓN REGISTRADA.');
}

function approvePhysCorrection(invId, reqId) {
  if (!isAdmin()) return toast('SOLO EL ADMINISTRADOR PUEDE AUTORIZAR CORRECCIONES.');
  const s = db.physicalInventories.find(x => x.id === invId);
  const req = s?.correctionRequests?.find(r => r.id === reqId);
  const it = s?.items.find(x => x.posKey === req?.posKey);
  if (!s || !req || !it) return;
  it.countedFloor = req.newFloor; it.countedWarehouse = req.newWarehouse;
  req.status = 'AUTORIZADA'; req.approvedBy = up(db.user); req.approvedAt = new Date().toISOString();
  if (s.applied) {
    const p = db.products.find(x => x.sku === it.sku);
    if (p) { p.floor = req.newFloor; p.warehouse = req.newWarehouse; }
  }
  db.moves.push({ id: Date.now(), sku: it.sku, type: 'CORRECCIÓN POST-CIERRE', detail: `INV. ${s.date} · ${req.reason}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('CORRECCIÓN AUTORIZADA Y APLICADA.');
}

function getFilteredReportProducts() {
  return getFilteredProducts(reportFilters);
}

function reports() {
  const depts = getSortedDepts(false);
  const lots = getSortedLots(reportFilters.dept, false);
  const filteredProds = getFilteredReportProducts();

  const shortages = filteredProds.filter(p => p.floor < minOf(p));
  const excesses = filteredProds.filter(p => p.floor > maxOf(p));
  const pendingOrders = [...db.orders].filter(o => {
    const p = db.products.find(x => x.sku === up(o.sku));
    const dept = up(p?.dept || '');
    const lot = up(p?.lot || '');
    const q = up(reportFilters.search);
    if (up(o.status) === 'COMPLETADO') return false;
    if (reportFilters.dept && dept !== reportFilters.dept) return false;
    if (reportFilters.lot && lot !== reportFilters.lot) return false;
    if (q && !up(o.sku).includes(q) && !up(o.name || p?.name || '').includes(q)) return false;
    return true;
  }).sort((a, b) => cmpAlpha(a.name, b.name));

  const intelisisDiffs = filteredProds.map(p => {
    const sysTotal = Number(p.floor || 0) + Number(p.warehouse || 0);
    const hasInt = Object.prototype.hasOwnProperty.call(db.intelisisStock, p.sku);
    const intQty = hasInt ? Number(db.intelisisStock[p.sku] || 0) : sysTotal;
    return { ...p, sysTotal, intQty, diff: sysTotal - intQty, loaded: hasInt };
  }).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || cmpAlpha(a.name, b.name));

  const tabsList = [
    ['stock', `EXISTENCIAS (${filteredProds.length})`],
    ['shortages', `FALTANTES (${shortages.length})`],
    ['excesses', `EXCEDENTES (${excesses.length})`],
    ['resupply', `RESURTIDOS PEND. (${pendingOrders.length})`],
    ['intelisis', `DIF. VS INTELISIS (${intelisisDiffs.filter(x => x.diff !== 0).length})`],
    ['activity', `ACTIVIDAD USUARIOS (${db.moves.length})`],
    ['kardex', `KARDEX (SERVIDOR)`],
    ['nomove', `SIN MOVIMIENTO`],
    ['scores', `PUNTAJES DE ORDEN`]
  ];

  let tabContent = '';
  if (reportTab === 'stock') {
    tabContent = `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>CÓDIGO</th><th>BODEGA</th><th>PISO</th><th>TOTAL</th><th>MÍN / META / MÁX</th><th>SEMÁFORO</th></tr></thead><tbody>${filteredProds.length ? filteredProds.map(p => {
      const s = status(p);
      return `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.name)}</td><td>${esc(p.sku)}</td><td>${p.warehouse}</td><td>${p.floor}</td><td><strong>${p.warehouse + p.floor}</strong></td><td>${minOf(p)} / ${p.goal} / ${maxOf(p)}</td><td><span class="pill ${s[1]}">${s[0]}</span></td></tr>`;
    }).join('') : '<tr><td colspan="9"><div class="empty">NO HAY ARTÍCULOS CON ESOS FILTROS.</div></td></tr>'}</tbody></table></div>`;
  } else if (reportTab === 'shortages') {
    tabContent = shortages.length
      ? `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>SKU</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>PISO</th><th>META</th><th>FALTANTE</th><th>BODEGA</th></tr></thead><tbody>${shortages.map(p => `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.floor}</td><td>${p.goal}</td><td><strong>${resupplyTarget(p) - p.floor}</strong></td><td>${p.warehouse}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">NO HAY FALTANTES EN PISO PARA ESE FILTRO.</div>';
  } else if (reportTab === 'excesses') {
    tabContent = excesses.length
      ? `<div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>SKU</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>PISO</th><th>META</th><th>EXCEDENTE</th><th>BODEGA</th></tr></thead><tbody>${excesses.map(p => `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.floor}</td><td>${p.goal}</td><td><strong>+${p.floor - maxOf(p)}</strong></td><td>${p.warehouse}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">NO HAY EXCEDENTES EN PISO PARA ESE FILTRO.</div>';
  } else if (reportTab === 'resupply') {
    tabContent = pendingOrders.length
      ? `<div class="tablewrap"><table><thead><tr><th>SKU</th><th>ARTÍCULO</th><th>SOLICITADO</th><th>ENTREGADO</th><th>PENDIENTE</th><th>ESTADO</th></tr></thead><tbody>${pendingOrders.map(o => `<tr><td>${esc(o.sku)}</td><td>${esc(o.name)}</td><td>${o.qty}</td><td>${o.delivered}</td><td><strong>${o.qty - o.delivered}</strong></td><td>${esc(o.status)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">NO HAY ÓRDENES DE RESURTIDO PENDIENTES PARA ESE FILTRO.</div>';
  } else if (reportTab === 'intelisis') {
    tabContent = `<div class="notice">IMPORTA UN ARCHIVO EXCEL/CSV DE INTELISIS (COLUMNAS: <strong>SKU</strong> Y <strong>EXISTENCIA</strong>) O EDITA EL TEÓRICO MANUALMENTE PARA COMPARAR CONTRA EL INVENTARIO FÍSICO TOTAL.</div>
      <div class="actions" style="margin-bottom:12px">
        <input id="intelisisFile" type="file" accept=".xlsx,.xls,.csv,.txt">
        <button type="button" class="btn secondary small" onclick="importIntelisisFile()">CARGAR EXISTENCIA INTELISIS</button>
      </div>
      <div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>SKU</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>FÍSICO TOTAL (PISO+BOD)</th><th>TEÓRICO INTELISIS</th><th>DIFERENCIA</th></tr></thead><tbody>${intelisisDiffs.map(p => `<tr>
        <td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td><strong>${p.sysTotal}</strong></td>
        <td><input type="number" min="0" step="1" value="${p.intQty}" style="width:75px;padding:5px" onchange="setIntelisisQty('${esc(p.sku)}',this.value)"></td>
        <td><span class="pill ${p.diff === 0 ? 'green' : (p.diff < 0 ? 'red' : 'yellow')}">${p.diff > 0 ? '+' + p.diff : p.diff}</span></td>
      </tr>`).join('')}</tbody></table></div>`;
  } else if (reportTab === 'nomove') {
    tabContent = window.Alpha ? Alpha.noMovementTab() : '';
  } else if (reportTab === 'scores') {
    tabContent = window.Alpha ? Alpha.scoresTab() : '';
  } else if (reportTab === 'kardex') {
    tabContent = `<div class="notice">KARDEX CENTRAL EN GOOGLE SHEETS: CADA CAMBIO DE EXISTENCIA CON USUARIO, FECHA, UBICACIÓN, EXISTENCIA ANTERIOR Y POSTERIOR. REQUIERE CONEXIÓN. FILTRA POR SKU CON EL BUSCADOR.</div>
      <div class="actions" style="margin-bottom:12px"><button type="button" class="btn secondary small" onclick="loadKardex()">${kardexLoading ? 'CARGANDO…' : 'ACTUALIZAR KARDEX'}</button></div>
      ${kardexRows.length ? `<div class="tablewrap"><table><thead><tr><th>FECHA / HORA</th><th>USUARIO</th><th>SKU</th><th>DESCRIPCIÓN</th><th>UBICACIÓN</th><th>ANTERIOR</th><th>POSTERIOR</th><th>CANT.</th><th>REFERENCIA</th></tr></thead><tbody>${kardexRows.map(r => `<tr><td>${esc((r.at || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(r.user)}</td><td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${esc(r.location)}</td><td>${r.before}</td><td>${r.after}</td><td><strong>${r.qty > 0 ? '+' + r.qty : r.qty}</strong></td><td>${esc(r.ref)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${kardexLoading ? 'CARGANDO…' : 'PRESIONA ACTUALIZAR KARDEX PARA CONSULTAR EL SERVIDOR.'}</div>`}`;
  } else if (reportTab === 'activity') {
    const movs = [...db.moves].filter(m => {
      const q = up(reportFilters.search);
      if (!q) return true;
      return up(m.user).includes(q) || up(m.type).includes(q) || up(m.sku || '').includes(q) || up(m.note || m.detail || '').includes(q);
    }).reverse();
    tabContent = movs.length
      ? `<div class="tablewrap"><table><thead><tr><th>FECHA / HORA</th><th>USUARIO</th><th>ACCIÓN</th><th>SKU</th><th>CANT.</th><th>DETALLE</th></tr></thead><tbody>${movs.map(m => `<tr><td>${esc((m.at || '').replace('T', ' ').slice(0, 19))}</td><td><strong>${esc(up(m.user))}</strong></td><td>${esc(up(m.type))}</td><td>${esc(up(m.sku || '—'))}</td><td>${m.qty ?? '—'}</td><td>${esc(up(m.note || m.detail || ''))}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">SIN ACTIVIDAD REGISTRADA TODAVÍA.</div>';
  }

  return head('REPORTES Y AUDITORÍA', 'FILTRA POR DEPARTAMENTO > LOTE > ARTÍCULO EN ORDEN ALFABÉTICO.') +
    renderScanBar('reports') +
    `<div class="grid">${metric('▥', filteredProds.length, 'ARTÍCULOS FILTRADOS')}${metric('⚠️', shortages.length, 'FALTANTES PISO')}${metric('⚖️', intelisisDiffs.filter(x => x.diff !== 0).length, 'CON DIF. INTELISIS')}${metric('👤', db.moves.length, 'MOVIMIENTOS AUDITADOS')}</div>
    <div class="card section">
      <div class="filterbar">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select onchange="setReportFilter('dept',this.value)"><option value="">TODOS LOS DEPARTAMENTOS</option>${depts.map(d => `<option value="${esc(d)}" ${reportFilters.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select onchange="setReportFilter('lot',this.value)"><option value="">TODOS LOS LOTES</option>${lots.map(l => `<option value="${esc(l.name)}" ${reportFilters.lot === l.name ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(reportFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setReportFilter('search',this.value)"></div>
      </div>
      <div class="tabs">${tabsList.map(([id, label]) => `<button type="button" class="tab-btn ${reportTab === id ? 'active' : ''}" onclick="setReportTab('${id}')">${label}</button>`).join('')}</div>
      <div class="actions" style="margin-bottom:14px">
        <button type="button" class="btn small" onclick="exportReport('xlsx')">EXPORTAR REPORTE ACTUAL (.XLSX)</button>
        <button type="button" class="btn secondary small" onclick="exportReport('csv')">EXPORTAR REPORTE ACTUAL (.CSV)</button>
      </div>
      ${tabContent}
    </div>`;
}

function setReportFilter(key, val) {
  reportFilters[key] = up(val);
  if (key === 'dept') reportFilters.lot = '';
  render();
}
function setReportTab(t) { reportTab = t; render(); if (t === 'kardex' && !kardexRows.length && !kardexLoading) loadKardex(); if (window.Alpha) Alpha.onReportTab(t); }
let kardexRows = [];
let kardexLoading = false;
async function loadKardex() {
  kardexLoading = true; render();
  try { const r = await Sync.api('ledger.list', { sku: reportFilters.search || '', limit: 500 }); kardexRows = r.rows; }
  catch (e) { toast(e.message || 'NO SE PUDO CONSULTAR EL KARDEX.'); }
  kardexLoading = false; render();
}

function setIntelisisQty(sku, val) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) return toast('CANTIDAD INVÁLIDA.');
  db.intelisisStock[up(sku)] = n; save(); render(); toast('EXISTENCIA INTELISIS ACTUALIZADA.');
}

async function importIntelisisFile() {
  const file = document.getElementById('intelisisFile')?.files?.[0];
  if (!file) return toast('SELECCIONA EL ARCHIVO DE INTELISIS (.XLSX O .CSV).');
  const rows = await readTabularFile(file);
  if (rows.length < 2) return toast('EL ARCHIVO NO TIENE DATOS.');
  const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const h = rows[0].map(norm);
  const idxSku = h.findIndex(x => ['sku', 'codigo', 'articulo', 'clave'].includes(x));
  const idxQty = h.findIndex(x => ['existencia', 'intelisis', 'teorico', 'cantidad', 'saldo', 'total'].includes(x));
  if (idxSku < 0 || idxQty < 0) return toast('EL ARCHIVO NECESITA COLUMNAS SKU/CODIGO Y EXISTENCIA/CANTIDAD.');
  let loaded = 0;
  rows.slice(1).forEach(r => {
    const sku = up(r[idxSku]);
    const qty = Number(r[idxQty]);
    if (sku && Number.isFinite(qty) && qty >= 0) { db.intelisisStock[sku] = Math.round(qty); loaded++; }
  });
  save(); render(); toast(`INTELISIS CARGADO: ${loaded} SKUS ACTUALIZADOS.`);
}

function exportReport(fmt) {
  const stamp = new Date().toISOString().slice(0, 10);
  const filteredProds = getFilteredReportProducts();
  let aoa = [];
  let name = `suc301_${reportTab}_${stamp}`;
  if (reportTab === 'stock') aoa = [['DEPARTAMENTO', 'LOTE', 'DESCRIPCIÓN', 'CÓDIGO', 'BODEGA', 'PISO', 'TOTAL', 'META', 'MÍNIMO', 'MÁXIMO', 'SEMÁFORO'], ...filteredProds.map(p => [p.dept, p.lot, p.name, p.sku, p.warehouse, p.floor, p.warehouse + p.floor, p.goal, minOf(p), maxOf(p), status(p)[0]])];
  else if (reportTab === 'shortages') aoa = [['DEPARTAMENTO', 'LOTE', 'SKU', 'DESCRIPCIÓN', 'PISO', 'MÍNIMO', 'META', 'FALTANTE', 'BODEGA'], ...filteredProds.filter(p => p.floor < minOf(p)).map(p => [p.dept, p.lot, p.sku, p.name, p.floor, minOf(p), p.goal, resupplyTarget(p) - p.floor, p.warehouse])];
  else if (reportTab === 'excesses') aoa = [['DEPARTAMENTO', 'LOTE', 'SKU', 'DESCRIPCIÓN', 'PISO', 'MÁXIMO', 'EXCEDENTE', 'BODEGA'], ...filteredProds.filter(p => p.floor > maxOf(p)).map(p => [p.dept, p.lot, p.sku, p.name, p.floor, maxOf(p), p.floor - maxOf(p), p.warehouse])];
  else if (reportTab === 'kardex') aoa = [['FECHA', 'USUARIO', 'SKU', 'DESCRIPCIÓN', 'UBICACIÓN', 'ANTERIOR', 'POSTERIOR', 'CANTIDAD', 'REFERENCIA'], ...kardexRows.map(r => [r.at, r.user, r.sku, r.name, r.location, r.before, r.after, r.qty, r.ref])];
  else if (reportTab === 'resupply') aoa = [['SKU', 'PRODUCTO', 'SOLICITADO', 'ENTREGADO', 'PENDIENTE', 'ESTADO'], ...db.orders.filter(o => up(o.status) !== 'COMPLETADO').map(o => [o.sku, o.name, o.qty, o.delivered, o.qty - o.delivered, o.status])];
  else if (reportTab === 'intelisis') aoa = [['DEPARTAMENTO', 'LOTE', 'SKU', 'DESCRIPCIÓN', 'FÍSICO TOTAL', 'TEÓRICO INTELISIS', 'DIFERENCIA'], ...filteredProds.map(p => {
    const tot = p.floor + p.warehouse;
    const intQ = Object.prototype.hasOwnProperty.call(db.intelisisStock, p.sku) ? Number(db.intelisisStock[p.sku] || 0) : tot;
    return [p.dept, p.lot, p.sku, p.name, tot, intQ, tot - intQ];
  })];
  else if (reportTab === 'activity') aoa = [['FECHA', 'USUARIO', 'ACCIÓN', 'SKU', 'CANTIDAD', 'DETALLE'], ...db.moves.map(m => [m.at, m.user, m.type, m.sku || '', m.qty || '', m.note || m.detail || ''])];

  if (fmt === 'xlsx') exportSheetOrCSV(name, reportTab.toUpperCase(), aoa);
  else download(`${name}.csv`, csv(aoa));
}

function csv(rows) { return rows.map(r => r.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\n'); }
function download(name, text) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

async function readTabularFile(file) {
  const lower = file.name.toLowerCase();
  if ((lower.endsWith('.xlsx') || lower.endsWith('.xls')) && window.XLSX) {
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    return window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
  }
  return parseCSV(await file.text());
}

async function recognizeTableImage(file) {
  if (!window.Tesseract) {
    toast('OCR NO DISPONIBLE EN ESTE MOMENTO; REVISA TU CONEXIÓN O USA CSV/EXCEL.');
    return [];
  }
  ocrBusy = true;
  render();
  toast('LEYENDO TABLA EN IMAGEN CON OCR...');
  try {
    const res = await window.Tesseract.recognize(file, 'spa+eng');
    const words = Array.isArray(res?.data?.words) ? res.data.words : [];
    const parsedFromWords = groupWordsIntoPositionRows(words);
    if (parsedFromWords.length) return parsedFromWords;
    return parseRowsFromOcrText(res?.data?.text || '');
  } catch (e) {
    toast('NO SE PUDO LEER LA IMAGEN; INTENTA CON UNA IMAGEN MÁS NÍTIDA O EDITA MANUALMENTE.');
    return [];
  } finally {
    ocrBusy = false;
  }
}

function groupWordsIntoPositionRows(words) {
  const cleanWords = words
    .map(w => ({
      text: up(w.text || '').replace(/[^A-Z0-9ÁÉÍÓÚÜÑ.\-]/g, ''),
      bbox: w.bbox || { x0: 0, x1: 0, y0: 0, y1: 0 }
    }))
    .filter(w => w.text.length > 0);

  if (!cleanWords.length) return [];

  const lines = [];
  cleanWords.sort((a, b) => ((a.bbox.y0 + a.bbox.y1) / 2) - ((b.bbox.y0 + b.bbox.y1) / 2));
  cleanWords.forEach(w => {
    const cy = (w.bbox.y0 + w.bbox.y1) / 2;
    const h = Math.max(10, (w.bbox.y1 - w.bbox.y0) || 16);
    const line = lines.find(l => Math.abs(l.cy - cy) <= h * 0.65);
    if (line) {
      line.words.push(w);
      line.cy = (line.cy * (line.words.length - 1) + cy) / line.words.length;
    } else {
      lines.push({ cy, words: [w] });
    }
  });

  const rows = [];
  lines.forEach(line => {
    line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const tokens = line.words.map(x => x.text);
    const joined = tokens.join(' ');
    if (joined.includes('POSICION') && joined.includes('SKU')) return;

    const posToken = tokens.find(t => /^\d{1,2}$/.test(t) && Number(t) >= 1 && Number(t) <= 99);
    const skuCandidates = tokens.filter(t => t !== posToken && /[A-Z0-9]{4,}/.test(t));
    const skuToken = skuCandidates.length ? skuCandidates[skuCandidates.length - 1] : '';
    const colorTokens = tokens.filter(t => t !== posToken && t !== skuToken);
    const nameToken = colorTokens.join(' ').trim();

    if (posToken && skuToken) {
      rows.push({
        pos: Number(posToken),
        name: nameToken || `POSICIÓN ${posToken}`,
        sku: skuToken
      });
    }
  });

  return rows.sort((a, b) => a.pos - b.pos);
}

function parseRowsFromOcrText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map(l => up(l)).filter(Boolean);
  const rows = [];
  lines.forEach(line => {
    if (line.includes('POSICIÓN') && line.includes('SKU')) return;
    const parts = line.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return;
    const posMatch = parts[0].match(/^\d{1,2}$/);
    const pos = posMatch ? Number(posMatch[0]) : rows.length + 1;
    const sku = parts[parts.length - 1].replace(/[^A-Z0-9]/g, '');
    const name = parts.slice(posMatch ? 1 : 0, -1).join(' ').trim();
    if (sku.length >= 4 && pos > 0) rows.push({ pos, name: name || `POSICIÓN ${pos}`, sku });
  });
  return rows;
}

async function handleLayoutTableFileChange() {
  const file = document.getElementById('layoutTable')?.files?.[0];
  if (!file) return;
  const isImg = file.type.startsWith('image/') || /\.(png|jpg|jpeg|webp|bmp)$/i.test(file.name);
  if (isImg) {
    const detected = await recognizeTableImage(file);
    layoutTablePreview = detected;
    render();
    toast(detected.length ? `OCR DETECTÓ ${detected.length} POSICIONES. REVISA Y AJUSTA SI HACE FALTA.` : 'NO SE DETECTARON FILAS CLARAS; PUEDES AGREGARLAS ABAJO.');
    return;
  }
  const rows = await readTabularFile(file);
  if (rows.length < 2) return toast('LA TABLA NO CONTIENE FILAS DE DATOS.');
  const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const h = rows[0].map(norm);
  const ip = h.findIndex(x => ['posicion', 'pos', '#'].includes(x));
  const is = h.findIndex(x => ['sku', 'codigo', 'clave'].includes(x));
  const inm = h.findIndex(x => ['color', 'descripcion', 'nombre', 'producto', 'modelo'].includes(x));
  if (ip < 0 || is < 0) return toast('LA TABLA NECESITA COLUMNAS POSICION Y SKU.');
  layoutTablePreview = rows.slice(1)
    .map(r => ({ pos: Number(r[ip]), sku: up(r[is]), name: inm >= 0 ? up(r[inm]) : '' }))
    .filter(x => Number.isInteger(x.pos) && x.pos > 0 && x.sku);
  render();
  toast(`TABLA CARGADA: ${layoutTablePreview.length} POSICIONES EN VISTA PREVIA.`);
}

function updatePreviewRow(idx, field, val) {
  if (!layoutTablePreview[idx]) return;
  if (field === 'pos') layoutTablePreview[idx].pos = Number(val) || (idx + 1);
  else layoutTablePreview[idx][field] = up(val);
}

function addPreviewRow() {
  const nextPos = layoutTablePreview.length ? Math.max(...layoutTablePreview.map(r => Number(r.pos) || 0)) + 1 : 1;
  layoutTablePreview.push({ pos: nextPos, name: '', sku: '' });
  render();
}

function removePreviewRow(idx) {
  layoutTablePreview.splice(idx, 1);
  render();
}

function clearPreviewRows() {
  layoutTablePreview = [];
  render();
}

function getAllLayouts() {
  const list = [];
  db.lots.forEach(l => { (l.layouts || []).forEach(ly => list.push({ lot: l, layout: ly })); });
  return list.sort((a, b) => cmpAlpha(a.layout.name, b.layout.name));
}

function ensureEditorLoaded() {
  const all = getAllLayouts();
  if (!all.length) { editorState.layoutId = null; return null; }
  if (!all.some(x => x.layout.id === editorState.layoutId)) {
    const first = all[0].layout;
    editorState.layoutId = first.id;
    editorState.originalImage = first.originalImage || first.image || '';
    editorState.draftImage = first.image || first.originalImage || '';
    editorState.crop = { ...(first.crop || { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 }) };
    editorState.selectedPos = first.items?.[0]?.pos || 1;
  }
  return all.find(x => x.layout.id === editorState.layoutId)?.layout || null;
}

function openPositionAssignEditor(pos) {
  editorState.selectedPos = Number(pos) || 1;
  editorAssignModalPos = Number(pos) || 1;
  render();
  setTimeout(() => {
    document.getElementById('pinAssignSku')?.focus();
  }, 30);
}

function closePositionAssignEditor() {
  editorAssignModalPos = null;
  render();
}

function fillAssignFromCatalogSku(rawSku) {
  const code = up(rawSku);
  const found = db.products.find(p => up(p.sku) === code);
  if (!found) return;
  const nameEl = document.getElementById('pinAssignName');
  const goalEl = document.getElementById('pinAssignGoal');
  if (nameEl && !nameEl.value.trim()) nameEl.value = found.name;
  if (goalEl) goalEl.value = found.goal ?? 1;
}

function savePinMerchandise(pos, advanceNext = false) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const layout = ensureEditorLoaded();
  const lotInfo = getAllLayouts().find(x => x.layout.id === layout?.id);
  if (!layout || !lotInfo) return toast('NO HAY UN LAYOUT ACTIVO EN EL EDITOR.');

  const sku = up(document.getElementById('pinAssignSku')?.value || '');
  const name = up(document.getElementById('pinAssignName')?.value || `POSICIÓN ${pos}`);
  const goal = Math.max(0, Number(document.getElementById('pinAssignGoal')?.value ?? 1) || 0);

  if (!sku) return toast('ESCRIBE O ESCANEA UN SKU PARA ASIGNAR A ESTA POSICIÓN.');
  const deptProd = db.products.find(p => up(p.sku) === sku); // [ALPHA 1.2] un mueble solo lleva artículos de su departamento
  if (deptProd && up(deptProd.dept) && up(deptProd.dept) !== up(lotInfo.lot.dept)) {
    return toast(`${sku} ES DE ${up(deptProd.dept)}: UN MUEBLE SOLO PUEDE TENER ARTÍCULOS DE ${up(lotInfo.lot.dept)}.`);
  }

  const item = layout.items.find(it => Number(it.pos) === Number(pos));
  if (item) {
    item.sku = sku;
    item.name = name;
  }

  const existingProd = db.products.find(p => up(p.sku) === sku);
  if (existingProd) {
    existingProd.name = name || existingProd.name;
    if (isAdmin()) { // las metas solo las cambia el administrador
      const oldGoal = Number(existingProd.goal);
      if (minOf(existingProd) === oldGoal && maxOf(existingProd) === oldGoal) { existingProd.min = goal; existingProd.max = goal; }
      existingProd.goal = goal;
    }
    if (!existingProd.dept) existingProd.dept = lotInfo.lot.dept;
    if (!existingProd.lot) existingProd.lot = lotInfo.lot.name;
  } else {
    db.products.push({
      sku,
      name,
      dept: lotInfo.lot.dept,
      lot: lotInfo.lot.name,
      goal,
      active: true,
      floor: 0,
      warehouse: 0
    });
  }

  save();
  if (advanceNext) {
    const idx = layout.items.findIndex(it => Number(it.pos) === Number(pos));
    const nextItem = layout.items[(idx + 1) % layout.items.length];
    editorState.selectedPos = nextItem ? nextItem.pos : pos;
    editorAssignModalPos = nextItem ? nextItem.pos : null;
  } else {
    editorAssignModalPos = null;
  }
  render();
  toast(`POSICIÓN ${pos} VINCULADA A ${sku}.`);
}

function admin() {
  if (!adminLoadedOnce && hasModulePermission('admin') && navigator.onLine) { adminLoadedOnce = true; setTimeout(() => { loadUsers(); if (isAdmin()) loadServerConflicts(); }, 0); }
  const activeDepts = getSortedDepts(false);
  const sortedDepts = getSortedDepts(true);
  const sortedLots = getSortedLots('', true);

  if (!addProdDept && activeDepts.length) addProdDept = activeDepts[0];
  const addProdLots = getSortedLots(addProdDept, false);

  if (!layoutCreatorDept && activeDepts.length) layoutCreatorDept = activeDepts[0];
  const layoutCreatorLots = getSortedLots(layoutCreatorDept, false);

  const catalogLots = getSortedLots(catalogFilters.dept, true);
  const filteredCatalog = getFilteredProducts({ ...catalogFilters, includeInactive: true });
  const allLayouts = getAllLayouts();
  const activeEditorLayout = ensureEditorLoaded();
  const c = editorState.crop;

  return head('ADMINISTRACIÓN', 'USUARIOS, IMPORTACIÓN DE CATÁLOGO, METAS, DEPARTAMENTOS, LOTES, LAYOUTS Y RESPALDOS.') +
    renderScanBar('admin') +
    `
    <div class="card"><h3>USUARIOS, PERMISOS POR MÓDULO Y SESIÓN</h3>
      <div class="two">
        <div>
          <h4>CREAR / ACTUALIZAR USUARIO</h4>
          <div class="formrow">
            <div class="field"><label>USUARIO (LOGIN)</label><input id="uUsername" placeholder="EJ. OPERADOR1"></div>
            <div class="field"><label>NOMBRE COMPLETO</label><input id="uFullName" placeholder="EJ. CARLOS PÉREZ"></div>
            <div class="field"><label>CONTRASEÑA TEMPORAL (VACÍO = NO CAMBIAR)</label><input id="uPassword" type="password" autocomplete="new-password" placeholder="EL USUARIO LA CAMBIARÁ AL ENTRAR"></div>
            <div class="field"><label>ROL</label><select id="uRole"><option value="EMPLEADO">EMPLEADO</option><option value="SUPERVISOR">SUPERVISOR (SOLO CONSULTA)</option><option value="ADMIN">ADMINISTRADOR</option></select></div>
          </div>
          <label style="font-size:12px;font-weight:700;color:#46554e">PERMISOS POR MÓDULO:</label>
          <div class="perm-grid">${ALL_MODULES.map(m => `<label class="perm-item"><input type="checkbox" class="u-perm-chk" value="${m}" checked> ${up(m)}</label>`).join('')}</div>
          <button type="button" class="btn small" onclick="saveUserAccount()">GUARDAR USUARIO</button>
        </div>
        <div>
          <h4>USUARIOS REGISTRADOS (${db.users.length}) <button type="button" class="btn small secondary" onclick="loadUsers()">ACTUALIZAR</button></h4>
          <div class="scrollbox">${db.users.map(u => `<div class="row" style="justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e5ece7">
            <div>
              <strong>${esc(u.username)}</strong> · ${esc(u.fullName)} <span class="pill ${u.role === 'ADMIN' ? 'green' : 'yellow'}">${esc(u.role)}</span> ${u.active ? '' : '<span class="pill black">BAJA</span>'} ${u.locked ? '<span class="pill red">BLOQUEADO</span>' : ''} ${u.mustChange ? '<span class="pill">CONTRASEÑA TEMPORAL</span>' : ''}
              <div class="muted" style="font-size:11px">MÓDULOS: ${u.permissions.map(up).join(', ')}</div>
            </div>
            <div class="actions">
              <button type="button" class="btn small secondary" onclick="editUserAccount('${esc(u.id)}')">EDITAR / RESTABLECER</button>
              ${u.id !== Sync.currentUser()?.id ? (u.active ? `<button type="button" class="btn small danger" onclick="toggleUserActive('${esc(u.id)}',false)">DESACTIVAR</button>` : `<button type="button" class="btn small secondary" onclick="toggleUserActive('${esc(u.id)}',true)">REACTIVAR</button>`) : ''}
            </div>
          </div>`).join('')}</div>
        </div>
      </div>
    </div>

    <div class="card section"><h3>IMPORTAR CATÁLOGO DESDE EXCEL / CSV CON VISTA PREVIA</h3>
      <div class="sub">COLUMNAS SOPORTADAS: <strong>SKU</strong>, <strong>DESCRIPCIÓN</strong>, <strong>DEPARTAMENTO</strong>, <strong>LOTE</strong>, <strong>META</strong>, <strong>MÍNIMO</strong>, <strong>MÁXIMO</strong>, <strong>PISO</strong>, <strong>BODEGA</strong>. OPCIONALES PARA ARMAR MUEBLES: <strong>MUEBLE</strong>, <strong>POSICION</strong>, <strong>RESPONSABLE</strong> (USUARIO DEL EMPLEADO).</div>
      <div class="actions" style="margin-top:10px">
        <input id="catalogImportFile" type="file" accept=".xlsx,.xls,.csv,.txt" onchange="previewCatalogImport()">
        ${window.Alpha ? `<div class="actions"><button type="button" class="btn secondary small" onclick="Alpha.exportCatalog()">⬇ EXPORTAR CATÁLOGO (UNA FILA POR ARTÍCULO)</button></div>` : ''}
        <select id="importDuplicateMode" style="padding:8px;border:1px solid #d7e1da;border-radius:8px">
          <option value="update">DUPLICADOS: ACTUALIZAR DATOS EXISTENTES</option>
          <option value="skip">DUPLICADOS: OMITIR SKUS YA EXISTENTES</option>
        </select>
        ${importPreviewRows.length ? `<button type="button" class="btn" onclick="confirmCatalogImport()">CONFIRMAR IMPORTACIÓN (${new Set(importPreviewRows.map(r => r.sku)).size} ARTÍCULOS)</button>` : ''}
      </div>
      ${importPreviewRows.length ? '<div class="notice alpha-warn" style="margin-top:12px">LAS COLUMNAS PISO Y BODEGA DEL ARCHIVO <b>NO SE USAN</b>: LAS EXISTENCIAS SOLO CAMBIAN CON MOVIMIENTOS Y CONTEOS.</div>' : ''}
      ${importPreviewRows.length ? `<div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>ESTADO</th><th>SKU</th><th>DESCRIPCIÓN</th><th>DEPTO.</th><th>LOTE</th><th>META</th><th>MÍN.</th><th>MÁX.</th></tr></thead><tbody>${importPreviewRows.slice(0, 50).map(r => `<tr>
        <td><span class="pill ${r.exists ? 'yellow' : 'green'}">${r.exists ? 'EXISTENTE' : 'NUEVO'}</span></td>
        <td>${esc(r.sku)}</td><td>${esc(r.name)}</td><td>${esc(r.dept)}</td><td>${esc(r.lot)}</td><td>${r.goal}</td><td>${r.min ?? r.goal}</td><td>${r.max ?? r.goal}</td>
      </tr>`).join('')}</tbody></table></div>` : ''}
    </div>

    <div class="two section">
      <div class="card"><h3>AGREGAR PRODUCTO INDIVIDUAL (DEPTO. > LOTE)</h3>
        <div class="field"><label>1. DEPARTAMENTO</label><select id="newDept" onchange="setAddProdDept(this.value)">${activeDepts.map(d => `<option value="${esc(d)}" ${addProdDept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field"><label>2. LOTE (ORDEN ALFABÉTICO)</label><select id="newLot">${addProdLots.length ? addProdLots.map(l => `<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('') : '<option value="">SIN LOTES ACTIVOS EN ESTE DEPTO.</option>'}</select></div>
        <div class="field"><label>3. SKU</label><input id="newSku" placeholder="EJ. 000123"></div>
        <div class="field"><label>4. ARTÍCULO / DESCRIPCIÓN / COLOR</label><input id="newName" placeholder="DESCRIPCIÓN DEL ARTÍCULO"></div>
        <div class="field"><label>META DE PISO</label><input id="newGoal" type="number" min="0" step="1" value="1"></div>
        <button type="button" class="btn" onclick="addProduct()">AGREGAR SKU</button>
      </div>
      <div class="card"><h3>DEPARTAMENTOS, LOTES Y TRASPASOS</h3>
        <div class="field"><label>NUEVO DEPARTAMENTO</label><input id="deptName" placeholder="EJ. MEIWA"></div>
        <button type="button" class="btn secondary" onclick="addDepartment()">AGREGAR DEPARTAMENTO</button>
        <div class="divider"></div>
        <div class="field"><label>DEPARTAMENTO DEL LOTE</label><select id="lotDept">${activeDepts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></div>
        <div class="field"><label>NOMBRE DEL LOTE</label><input id="lotName" placeholder="EJ. SILKY ESTAMPADO 1.10"></div>
        <button type="button" class="btn" onclick="addLot()">CREAR LOTE</button>
        <div class="divider"></div>
        <div class="field"><label>LOTE A TRASPASAR (ORDEN ALFABÉTICO)</label><select id="transferLot">${sortedLots.map(l => `<option value="${esc(l.id)}">${esc(l.name)} · ${esc(l.dept)}</option>`).join('')}</select></div>
        <div class="field"><label>DEPARTAMENTO DESTINO</label><select id="transferTargetDept">${activeDepts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></div>
        <button type="button" class="btn secondary" onclick="transferLot()">REGISTRAR TRASPASO</button>
      </div>
    </div>

    <div class="card section"><h3>CREAR LAYOUT O COMPARTIR MUEBLE</h3>
      <div class="formrow">
        <div class="field"><label>1. DEPARTAMENTO</label><select id="layoutDept" onchange="setLayoutCreatorDept(this.value)">${activeDepts.map(d => `<option value="${esc(d)}" ${layoutCreatorDept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field"><label>2. LOTE DESTINO (ORDEN ALFABÉTICO)</label><select id="layoutLot">${layoutCreatorLots.length ? layoutCreatorLots.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('') : '<option value="">SIN LOTES EN ESTE DEPARTAMENTO</option>'}</select></div>
      </div>
      <div class="formrow">
        <div class="field"><label>TIPO DE MUEBLE / PLANTILLA</label><select id="layoutType"><option value="circular_3x6">CIRCULAR 3X6 (1 A 18 · CENTRADO POR DEFECTO)</option><option value="vertical_ab">VERTICAL LADO A / LADO B</option><option value="custom">PERSONALIZADO / OTRO MUEBLE</option></select></div>
        <div class="field"><label>NOMBRE DEL LAYOUT</label><input id="layoutName" placeholder="EJ. EXHIBIDOR CIRCULAR PRINCIPAL"></div>
      </div>
      <div class="field"><label>ARCHIVO DE HOJA (PDF O IMAGEN OPCIONAL)</label><input id="layoutFile" type="file" accept=".pdf,image/*"></div>
      <div class="field"><label>TABLA DE POSICIONES (IMAGEN OCR, CSV O EXCEL OPCIONAL)</label><input id="layoutTable" type="file" accept=".xlsx,.xls,.csv,.txt,image/*" onchange="handleLayoutTableFileChange()"></div>

      ${ocrBusy ? `<div class="notice">PROCESANDO IMAGEN DE TABLA CON OCR... POR FAVOR ESPERA UNOS SEGUNDOS.</div>` : ''}

      ${layoutTablePreview.length ? `
      <div class="ocr-box">
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
          <strong>VISTA PREVIA EDITABLE DE POSICIONES (${layoutTablePreview.length} FILAS)</strong>
          <div class="actions">
            <button type="button" class="btn small secondary" onclick="addPreviewRow()">+ AGREGAR FILA</button>
            <button type="button" class="btn small danger" onclick="clearPreviewRows()">LIMPIAR</button>
          </div>
        </div>
        <div class="tablewrap">
          <table>
            <thead><tr><th>POSICIÓN</th><th>COLOR / DESCRIPCIÓN</th><th>SKU</th><th>ACCIÓN</th></tr></thead>
            <tbody>${layoutTablePreview.map((r, idx) => `<tr>
              <td style="width:95px"><input type="number" min="1" value="${esc(r.pos)}" onchange="updatePreviewRow(${idx},'pos',this.value)"></td>
              <td><input type="text" value="${esc(r.name)}" onchange="updatePreviewRow(${idx},'name',this.value)"></td>
              <td style="width:170px"><input type="text" value="${esc(r.sku)}" onchange="updatePreviewRow(${idx},'sku',this.value)"></td>
              <td style="width:85px"><button type="button" class="btn small danger" onclick="removePreviewRow(${idx})">QUITAR</button></td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}

      <div class="actions" style="margin-top:12px">
        <button type="button" class="btn" onclick="createLayoutFromFiles()">CREAR LAYOUT</button>
        <button type="button" class="btn secondary" onclick="shareExistingLayoutToLot()">COMPARTIR LAYOUT EXISTENTE AL LOTE</button>
      </div>
    </div>

    <div class="card section"><h3>EDITOR ÚNICO DE IMAGEN Y POSICIONES (TOCA UN CÍRCULO PARA ASIGNAR MERCANCÍA)</h3>
      ${activeEditorLayout ? `
      <div class="formrow">
        <div class="field"><label>LAYOUT A EDITAR</label><select id="editorLayoutSelect" onchange="selectLayoutInEditor(this.value)">${allLayouts.map(({ lot, layout }) => `<option value="${esc(layout.id)}" ${layout.id === activeEditorLayout.id ? 'selected' : ''}>${esc(layout.name)} (${esc(lot.name)})</option>`).join('')}</select></div>
        <div class="field"><label>POSICIÓN SELECCIONADA</label><select id="editorPosSelect" onchange="selectPosInEditor(Number(this.value))">${activeEditorLayout.items.map(it => `<option value="${it.pos}" ${it.pos === editorState.selectedPos ? 'selected' : ''}>POS. ${it.pos} · ${esc(up(it.sku))} (${esc(up(it.side || ''))})</option>`).join('')}</select></div>
      </div>
      <div class="editor-sliders">
        <div class="field"><label>BORDE IZQ. (%): ${c.left}</label><input type="range" min="0" max="45" value="${c.left}" oninput="updateEditorTransform('left',this.value)"></div>
        <div class="field"><label>BORDE SUP. (%): ${c.top}</label><input type="range" min="0" max="45" value="${c.top}" oninput="updateEditorTransform('top',this.value)"></div>
        <div class="field"><label>BORDE DER. (%): ${c.right}</label><input type="range" min="55" max="100" value="${c.right}" oninput="updateEditorTransform('right',this.value)"></div>
        <div class="field"><label>BORDE INF. (%): ${c.bottom}</label><input type="range" min="55" max="100" value="${c.bottom}" oninput="updateEditorTransform('bottom',this.value)"></div>
        <div class="field"><label>ZOOM: ${Number(c.zoom).toFixed(1)}x</label><input type="range" min="1" max="3" step="0.1" value="${c.zoom}" oninput="updateEditorTransform('zoom',this.value)"></div>
        <div class="field"><label>DESPLAZAR X (%): ${c.panX}</label><input type="range" min="-40" max="40" value="${c.panX}" oninput="updateEditorTransform('panX',this.value)"></div>
        <div class="field"><label>DESPLAZAR Y (%): ${c.panY}</label><input type="range" min="-40" max="40" value="${c.panY}" oninput="updateEditorTransform('panY',this.value)"></div>
      </div>
      <div class="editor-toolbar">
        <button type="button" class="btn secondary small" onclick="openPositionAssignEditor(editorState.selectedPos)">ASIGNAR MERCANCÍA A CÍRCULO #${editorState.selectedPos}</button>
        <button type="button" class="btn secondary small" onclick="applyCropToDraft()">APLICAR RECORTE</button>
        <button type="button" class="btn secondary small" onclick="resetCropToOriginal()">RESTABLECER HOJA ORIGINAL</button>
        <button type="button" class="btn small" onclick="saveEditorLayout()">GUARDAR POSICIONES DEL LAYOUT</button>
      </div>
      <div class="editor-toolbar">
        ${activeEditorLayout.type === 'vertical_ab'
          ? `<button type="button" class="btn secondary small" onclick="addLayoutPosition('LADO A')">+ POSICIÓN LADO A</button><button type="button" class="btn secondary small" onclick="addLayoutPosition('LADO B')">+ POSICIÓN LADO B</button>`
          : `<button type="button" class="btn secondary small" onclick="addLayoutPosition('')">+ AGREGAR POSICIÓN</button>`}
        <button type="button" class="btn danger small" onclick="removeLayoutPosition(editorState.selectedPos)">QUITAR POSICIÓN #${editorState.selectedPos}</button>
        <span class="muted">${activeEditorLayout.items.length} POSICIONES${activeEditorLayout.type === 'circular_3x6' ? ' (MÁXIMO 18)' : ''}</span>
      </div>
      <div class="layout-frame" id="editorCanvasFrame"${activeEditorLayout && activeEditorLayout.layoutRatio ? ` style="aspect-ratio:1/${activeEditorLayout.layoutRatio};max-width:min(100%,calc(74vh / ${activeEditorLayout.layoutRatio}))"` : ''} onclick="handleEditorCanvasClick(event)">
        <div class="layout-stage" id="editorStage" style="transform:translate(${c.panX}%,${c.panY}%) scale(${c.zoom});--inv:${1 / (Number(c.zoom) || 1)}">
        <div class="layout-media-layer">
          ${editorState.draftImage ? `<img src="${esc(Sync.imgSrc(editorState.draftImage))}" alt="HOJA LAYOUT">` : ''}
        </div>
        <div class="editor-crop-box" style="left:${c.left}%;top:${c.top}%;width:${Math.max(5, c.right - c.left)}%;height:${Math.max(5, c.bottom - c.top)}%"></div>
        <div class="layout-pins-layer">
          ${activeEditorLayout.items.map(it => `<button type="button" class="layout-auto-pin ${it.pos === editorState.selectedPos ? 'selected' : ''}" style="left:${it.x}%;top:${it.y}%" title="POS. ${it.pos} · ${esc(up(it.sku))} · ${esc(up(it.name))}" onpointerdown="startPinDrag(event,${it.pos})">${esc(String(it.label ? it.label.replace(/^ARRIBA/, 'A').replace(/^CARA /, 'C') : it.pos))}</button>`).join('')}
        </div>
        </div>
      </div>
      ${(() => {
        if (!editorAssignModalPos) return '';
        const curItem = activeEditorLayout.items.find(x => Number(x.pos) === Number(editorAssignModalPos));
        if (!curItem) return '';
        const curProd = db.products.find(p => up(p.sku) === up(curItem.sku));
        return `<div class="ocr-box" style="margin-top:14px">
          <div class="row" style="justify-content:space-between;align-items:center">
            <strong>ASIGNAR MERCANCÍA · CÍRCULO / POSICIÓN #${curItem.pos}</strong>
            <button type="button" class="btn small secondary" onclick="closePositionAssignEditor()">CERRAR</button>
          </div>
          <div class="formrow" style="margin-top:8px">
            <div class="field">
              <label>SKU / CÓDIGO DE BARRAS</label>
              <input id="pinAssignSku" list="catalogSkuSuggestions" type="text" value="${esc(up(curItem.sku).startsWith('PENDIENTE-') ? '' : curItem.sku)}" placeholder="ESCANEA O ESCRIBE SKU..." oninput="fillAssignFromCatalogSku(this.value)">
              <datalist id="catalogSkuSuggestions">${db.products.map(p => `<option value="${esc(p.sku)}">${esc(p.name)}</option>`).join('')}</datalist>
            </div>
            <div class="field">
              <label>NOMBRE / COLOR / DESCRIPCIÓN</label>
              <input id="pinAssignName" type="text" value="${esc(up(curItem.name).startsWith('POSICIÓN ') ? '' : curItem.name)}" placeholder="EJ. ACOLCHADO AZUL MARINO">
            </div>
            <div class="field">
              <label>META DE EXHIBICIÓN (PISO)</label>
              <input id="pinAssignGoal" type="number" min="0" step="1" value="${curProd?.goal ?? 1}">
            </div>
          </div>
          <div class="actions">
            <button type="button" class="btn small" onclick="savePinMerchandise(${curItem.pos}, false)">GUARDAR POSICIÓN</button>
            <button type="button" class="btn small secondary" onclick="savePinMerchandise(${curItem.pos}, true)">GUARDAR Y PASAR AL SIGUIENTE CÍRCULO</button>
          </div>
        </div>`;
      })()}
      ` : '<div class="empty">CREA UN LAYOUT PARA USAR EL EDITOR.</div>'}
    </div>

    <div class="two section">
      <div class="card"><h3>DEPARTAMENTOS (${sortedDepts.length} · A–Z)</h3>
        <div class="scrollbox">${sortedDepts.map(d => `<div class="row" style="justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e5ece7"><span><strong>${esc(d)}</strong> ${(db.inactiveDepts || []).includes(d) ? '<span class="pill black">INACTIVO</span>' : '<span class="pill green">ACTIVO</span>'}</span><div class="actions">${(db.inactiveDepts || []).includes(d) ? `<button type="button" class="btn small secondary" onclick="reactivateDept('${esc(d)}')">REACTIVAR</button>` : `<button type="button" class="btn small secondary" onclick="deactivateDept('${esc(d)}')">DAR DE BAJA</button>`}<button type="button" class="btn small danger" onclick="deleteDept('${esc(d)}')">ELIMINAR</button></div></div>`).join('')}</div>
      </div>
      <div class="card"><h3>LOTES (${sortedLots.length} · A–Z)</h3>
        <div class="scrollbox">${sortedLots.map(l => `<div class="row" style="justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e5ece7"><span><strong>${esc(l.name)}</strong> <small>(${esc(l.dept)})</small> ${l.active === false ? '<span class="pill black">BAJA</span>' : '<span class="pill green">ACTIVO</span>'}</span><div class="actions">${l.active === false ? `<button type="button" class="btn small secondary" onclick="reactivateLot('${esc(l.id)}')">REACTIVAR</button>` : `<button type="button" class="btn small secondary" onclick="deactivateLot('${esc(l.id)}')">DAR DE BAJA</button>`}<button type="button" class="btn small danger" onclick="deleteLot('${esc(l.id)}')">ELIMINAR</button></div></div>`).join('')}</div>
      </div>
    </div>

    <div class="card section"><h3>RESPALDOS MANUALES, PROGRAMADOS Y CONFLICTOS OFFLINE</h3>
      <div class="notice"><strong>RESPALDO AUTOMÁTICO ACTIVO:</strong> ÚLTIMO RESPALDO REGISTRADO: <strong>${esc(db.backupSettings.lastBackupAt || 'AL GUARDAR CAMBIOS')}</strong> · INTERVALO: <strong>${db.backupSettings.intervalMinutes} MIN</strong>.</div>
      <div class="formrow">
        <div class="field"><label>RESPALDO AUTOMÁTICO PROGRAMADO</label><select id="autoBackupEnabled" onchange="updateBackupSettings()"><option value="true" ${db.backupSettings.autoEnabled ? 'selected' : ''}>ACTIVADO</option><option value="false" ${!db.backupSettings.autoEnabled ? 'selected' : ''}>DESACTIVADO</option></select></div>
        <div class="field"><label>FRECUENCIA DE RESPALDO (MINUTOS)</label><input id="autoBackupInterval" type="number" min="5" max="1440" value="${db.backupSettings.intervalMinutes}" onchange="updateBackupSettings()"></div>
        <div class="field"><label>TOTAL DE MODELOS TEÓRICOS ESPERADOS</label><input id="expectedModelsInput" type="number" min="0" step="1" value="${getTheoreticalModelsTarget()}" onchange="updateExpectedModelsTarget(this.value)"></div>
      </div>
      <div class="actions">
        <button type="button" class="btn" onclick="downloadManualBackup()">DESCARGAR RESPALDO COMPLETO (.JSON)</button>
        <input id="restoreBackupFile" type="file" accept=".json">
        <button type="button" class="btn secondary" onclick="restoreManualBackup()">RESTAURAR RESPALDO (.JSON)</button>
        <button type="button" class="btn danger" onclick="resetData()">RESTABLECER CATÁLOGO OFICIAL</button>
        <button type="button" class="btn secondary" onclick="backupToDrive()">RESPALDO EN GOOGLE DRIVE AHORA</button>
      </div>
      <div class="footnote">CONFLICTOS REGISTRADOS SIN SOBRESCRIBIR: ${db.conflicts.length}. SINCRONIZACIÓN: ${esc(Sync.label())}.</div>
      ${serverConflictsTable()}
    </div>

    <div class="card section"><h3>CATÁLOGO (${filteredCatalog.length} DE ${db.products.length} ARTÍCULOS · META EDITABLE SOLO POR ADMIN)</h3>
      <div class="filterbar">
        <div class="field" style="margin:0"><label>1. DEPARTAMENTO</label><select onchange="setCatalogFilter('dept',this.value)"><option value="">TODOS LOS DEPARTAMENTOS</option>${sortedDepts.map(d => `<option value="${esc(d)}" ${catalogFilters.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>2. LOTE</label><select onchange="setCatalogFilter('lot',this.value)"><option value="">TODOS LOS LOTES</option>${catalogLots.map(l => `<option value="${esc(l.name)}" ${catalogFilters.lot === l.name ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>3. BUSCAR ARTÍCULO / SKU</label><input type="text" value="${esc(catalogFilters.search)}" placeholder="NOMBRE O CÓDIGO SKU..." oninput="setCatalogFilter('search',this.value)"></div>
      </div>
      <div class="tablewrap"><table><thead><tr><th>DEPARTAMENTO</th><th>LOTE</th><th>ARTÍCULO / DESCRIPCIÓN</th><th>SKU</th><th>MUEBLES${window.Alpha ? `<br><small>${new Set(db.products.map(p => String(p.sku).replace(/\s+/g, '').replace(/^0+/, ''))).size} ARTÍCULOS · ${Alpha.locCount()} UBICACIONES</small>` : ''}</th><th>META (SEMBRADO)</th><th>MÍN.</th><th>MÁX.</th><th>ACCIÓN</th></tr></thead><tbody>${filteredCatalog.length ? (window.AlphaCatRows ? window.AlphaCatRows(filteredCatalog) : filteredCatalog).map(p => `<tr><td>${esc(p.dept)}</td><td>${esc(p.lot)}</td><td>${esc(p.name)}</td><td>${esc(p.sku)}</td><td>${window.Alpha ? Alpha.whereSku(p.sku) : ''}</td><td><input type="number" min="0" value="${p.goal}" ${isAdmin() ? '' : 'disabled'} style="width:65px;padding:5px" onchange="setGoal('${esc(p.sku)}',this.value)"></td><td><input type="number" min="0" value="${minOf(p)}" ${isAdmin() ? '' : 'disabled'} style="width:60px;padding:5px" onchange="setMinMax('${esc(p.sku)}','min',this.value)"></td><td><input type="number" min="0" value="${maxOf(p)}" ${isAdmin() ? '' : 'disabled'} style="width:60px;padding:5px" onchange="setMinMax('${esc(p.sku)}','max',this.value)"></td><td><div class="actions">${p.active ? `<button type="button" class="btn small danger" onclick="deactivate('${esc(p.sku)}')">DAR DE BAJA</button>` : `<button type="button" class="btn small secondary" onclick="activate('${esc(p.sku)}')">REACTIVAR</button>`}<button type="button" class="btn small danger" onclick="deleteProduct('${esc(p.sku)}')">ELIMINAR</button></div></td></tr>`).join('') : '<tr><td colspan="8"><div class="empty">NO HAY ARTÍCULOS QUE COINCIDAN CON EL FILTRO.</div></td></tr>'}</tbody></table></div>
    </div>`;
}

function setAddProdDept(d) { addProdDept = up(d); render(); }
function setLayoutCreatorDept(d) { layoutCreatorDept = up(d); render(); }
function setCatalogFilter(key, val) {
  catalogFilters[key] = up(val);
  if (key === 'dept') catalogFilters.lot = '';
  render();
}

async function loadUsers() {
  if (!hasModulePermission('admin')) return;
  try { const r = await Sync.api('users.list', {}); db.users = r.users; render(); }
  catch (e) { toast(e.message || 'NO SE PUDO CARGAR LA LISTA DE USUARIOS (REQUIERE CONEXIÓN).'); }
}

function editUserAccount(uid) {
  const u = db.users.find(x => x.id === uid);
  if (!u) return;
  document.getElementById('uUsername').value = u.username;
  document.getElementById('uFullName').value = u.fullName;
  document.getElementById('uPassword').value = '';
  document.getElementById('uRole').value = u.role;
  document.querySelectorAll('.u-perm-chk').forEach(el => { el.checked = u.role === 'ADMIN' || u.permissions.includes(el.value); });
  document.getElementById('uUsername').scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(`EDITANDO ${u.username}. ESCRIBE UNA CONTRASEÑA TEMPORAL SOLO SI QUIERES RESTABLECERLA.`);
}

async function saveUserAccount() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE GESTIONAR USUARIOS.');
  const username = up(document.getElementById('uUsername').value);
  const fullName = up(document.getElementById('uFullName').value || username);
  const password = document.getElementById('uPassword').value.trim();
  const roleSel = up(document.getElementById('uRole').value);
  const role = ['ADMIN', 'SUPERVISOR'].includes(roleSel) ? roleSel : 'EMPLEADO';
  const permissions = role === 'SUPERVISOR' ? ['dashboard'] : Array.from(document.querySelectorAll('.u-perm-chk:checked')).map(el => el.value);
  if (!username) return toast('ESCRIBE EL NOMBRE DE USUARIO.');
  if (!permissions.length) return toast('SELECCIONA AL MENOS UN MÓDULO.');
  try {
    const r = await Sync.api('users.save', { username, fullName, password, role, permissions });
    db.users = r.users; render(); toast(r.message);
  } catch (e) { toast(e.message || 'NO SE PUDO GUARDAR (REQUIERE CONEXIÓN).'); }
}

async function toggleUserActive(uid, active) {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE ACTIVAR/DESACTIVAR USUARIOS.');
  try { const r = await Sync.api('users.setActive', { id: uid, active }); db.users = r.users; render(); toast(r.message); }
  catch (e) { toast(e.message || 'NO SE PUDO ACTUALIZAR (REQUIERE CONEXIÓN).'); }
}

async function previewCatalogImport() {
  const file = document.getElementById('catalogImportFile')?.files?.[0];
  if (!file) return;
  const rows = await readTabularFile(file);
  if (rows.length < 2) return toast('EL ARCHIVO NO CONTIENE FILAS DE DATOS.');
  const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const h = rows[0].map(norm);
  const iSku = h.findIndex(x => ['sku', 'codigo', 'clave', 'articulo'].includes(x));
  const iName = h.findIndex(x => ['descripcion', 'nombre', 'producto', 'color'].includes(x));
  const iDept = h.findIndex(x => ['departamento', 'depto', 'area'].includes(x));
  const iLot = h.findIndex(x => ['lote', 'familia', 'linea'].includes(x));
  const iGoal = h.findIndex(x => ['meta', 'sembrado', 'objetivo'].includes(x));
  const iFloor = h.findIndex(x => ['piso', 'exhibicion'].includes(x));
  const iWh = h.findIndex(x => ['bodega', 'almacen', 'existencia'].includes(x));
  const iMin = h.findIndex(x => ['minimo', 'min'].includes(x));
  const iMax = h.findIndex(x => ['maximo', 'max'].includes(x));
  if (iSku < 0 || iName < 0) return toast('EL ARCHIVO NECESITA AL MENOS COLUMNAS SKU Y DESCRIPCIÓN.');
  const existingSkus = new Set(db.products.map(p => up(p.sku)));

  importPreviewRows = rows.slice(1).map(r => {
    const sku = up(r[iSku]);
    const name = up(r[iName]);
    if (!sku || !name) return null;
    const dept = normalizeDeptName(iDept >= 0 ? r[iDept] : 'BLANCOS');
    const lot = up(iLot >= 0 && r[iLot] ? r[iLot] : 'GENERAL');
    const goal = iGoal >= 0 && Number.isFinite(Number(r[iGoal])) ? Math.max(0, Math.round(Number(r[iGoal]))) : 1;
    const floor = iFloor >= 0 && Number.isFinite(Number(r[iFloor])) ? Math.max(0, Math.round(Number(r[iFloor]))) : 0;
    const warehouse = iWh >= 0 && Number.isFinite(Number(r[iWh])) ? Math.max(0, Math.round(Number(r[iWh]))) : 0;
    const min = iMin >= 0 && r[iMin] !== '' && Number.isFinite(Number(r[iMin])) ? Math.max(0, Math.round(Number(r[iMin]))) : null;
    const max = iMax >= 0 && r[iMax] !== '' && Number.isFinite(Number(r[iMax])) ? Math.max(0, Math.round(Number(r[iMax]))) : null;
    return { sku, name, dept, lot, goal, min, max, floor, warehouse, exists: existingSkus.has(sku) };
  }).filter(Boolean).sort((a, b) => cmpAlpha(a.dept, b.dept) || cmpAlpha(a.lot, b.lot) || cmpAlpha(a.name, b.name));

  render(); toast(`VISTA PREVIA LISTA: ${new Set(importPreviewRows.map(r => r.sku)).size} ARTÍCULOS (SKU ÚNICOS) EN ${importPreviewRows.length} FILAS.`);
}

function confirmCatalogImport() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  if (!importPreviewRows.length) return;
  const mode = document.getElementById('importDuplicateMode')?.value || 'update';
  let added = 0, updated = 0, skipped = 0;

  importPreviewRows.forEach(item => {
    if (!db.dept.includes(item.dept)) db.dept.push(item.dept);
    if (item.lot && !db.lots.some(l => up(l.name) === item.lot && up(l.dept) === item.dept)) { // [CORRECCIÓN E6]
      db.lots.push({ id: slugifyLot(item.dept, item.lot), name: item.lot, dept: item.dept, active: true, transfers: [], layouts: [] });
    }
    const existing = db.products.find(p => up(p.sku) === item.sku);
    if (existing) {
      if (mode === 'skip') { skipped++; return; }
      existing.name = item.name; existing.dept = item.dept; existing.lot = item.lot; existing.goal = item.goal;
      existing.min = item.min ?? item.goal; existing.max = item.max ?? item.goal;
      // [ALPHA 1.5] PISO y BODEGA del archivo NO se usan: las existencias solo cambian con movimientos y conteos
      existing.active = true; updated++;
    } else {
      db.products.push({ sku: item.sku, name: item.name, dept: item.dept, lot: item.lot, goal: item.goal, min: item.min ?? item.goal, max: item.max ?? item.goal, active: true, floor: 0, warehouse: 0 });
      added++;
    }
  });

  db.moves.push({ id: Date.now(), type: 'IMPORTACIÓN CATÁLOGO', detail: `NUEVOS: ${added}, ACTUALIZADOS: ${updated}, OMITIDOS: ${skipped}`, at: new Date().toISOString(), user: up(db.user) });
  importPreviewRows = []; save(); render();
  toast(`IMPORTACIÓN COMPLETADA · NUEVOS: ${added}, ACTUALIZADOS: ${updated}, OMITIDOS: ${skipped}.`);
}

function updateExpectedModelsTarget(val) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) return toast('INGRESA UN NÚMERO ENTERO VÁLIDO DE MODELOS.');
  db.expectedModelsTarget = n;
  save();
  render();
  toast(`TOTAL DE MODELOS TEÓRICOS ACTUALIZADO A ${n}.`);
}

function updateBackupSettings() {
  db.backupSettings.autoEnabled = document.getElementById('autoBackupEnabled').value === 'true';
  db.backupSettings.intervalMinutes = Math.max(5, Number(document.getElementById('autoBackupInterval').value) || 30);
  save(); toast('CONFIGURACIÓN DE RESPALDO ACTUALIZADA.');
}

function downloadManualBackup() {
  save();
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `respaldo_suc301_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click(); URL.revokeObjectURL(url); toast('RESPALDO COMPLETO DESCARGADO.');
}

async function restoreManualBackup() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE RESTAURAR RESPALDOS.');
  const file = document.getElementById('restoreBackupFile')?.files?.[0];
  if (!file) return toast('SELECCIONA UN ARCHIVO .JSON DE RESPALDO.');
  try {
    const parsed = JSON.parse(await file.text());
    if (!confirm('SE RESTAURARÁ EL RESPALDO Y SE SINCRONIZARÁ CON GOOGLE SHEETS PARA TODOS LOS USUARIOS. LOS USUARIOS Y CONTRASEÑAS DEL RESPALDO NO SE IMPORTAN. ¿CONTINUAR?')) return;
    const keepSession = { currentUserId: db.currentUserId, user: db.user, role: db.role, loggedOut: false, users: db.users, backupSettings: db.backupSettings };
    delete parsed.users;
    db = Object.assign(mergeImportedData(parsed), keepSession); save(); render(); toast('RESPALDO RESTAURADO. SINCRONIZANDO CON EL SERVIDOR…');
  } catch (e) { toast('ARCHIVO DE RESPALDO INVÁLIDO.'); }
}

async function backupToDrive() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE CREAR RESPALDOS EN DRIVE.');
  try { const r = await Sync.api('backup.now', {}); toast(r.message); } catch (e) { toast(e.message || 'NO SE PUDO CREAR EL RESPALDO (REQUIERE CONEXIÓN).'); }
}

let adminLoadedOnce = false;
let serverConflicts = [];
async function loadServerConflicts() {
  try { const r = await Sync.api('conflicts.list', {}); serverConflicts = r.rows; render(); } catch (e) { /* sin conexión */ }
}
async function resolveServerConflict(id, action) {
  try { const r = await Sync.api('conflicts.resolve', { id, action }); serverConflicts = r.rows; toast(r.message); Sync.syncNow(); render(); }
  catch (e) { toast(e.message || 'NO SE PUDO RESOLVER (REQUIERE CONEXIÓN).'); }
}
function serverConflictsTable() {
  if (!isAdmin()) return '';
  const pend = serverConflicts.filter(c => c.status === 'PENDIENTE');
  return `<div class="section"><h4>CONFLICTOS DE SINCRONIZACIÓN ENTRE USUARIOS (${pend.length} PENDIENTES) <button type="button" class="btn small secondary" onclick="loadServerConflicts()">ACTUALIZAR</button></h4>
    ${serverConflicts.length ? `<div class="tablewrap"><table><thead><tr><th>FECHA</th><th>USUARIO</th><th>DATO</th><th>CAMPO</th><th>VALOR CONSERVADO</th><th>VALOR DEL USUARIO</th><th>MOTIVO</th><th>ACCIÓN</th></tr></thead><tbody>${serverConflicts.slice(0, 100).map(c => `<tr>
      <td>${esc((c.at || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(c.user)}</td><td>${esc(up(c.col))} · ${esc(c.key)}</td><td>${esc(c.field)}</td>
      <td class="mono-cell">${esc(c.server.slice(0, 80))}</td><td class="mono-cell">${esc(c.local.slice(0, 80))}</td><td>${esc(c.reason)}</td>
      <td>${c.status === 'PENDIENTE' ? `<div class="actions"><button type="button" class="btn small" onclick="resolveServerConflict('${esc(c.id)}','local')">APLICAR VALOR DEL USUARIO</button><button type="button" class="btn small secondary" onclick="resolveServerConflict('${esc(c.id)}','server')">MANTENER</button></div>` : esc(c.resolution)}</td>
    </tr>`).join('')}</tbody></table></div>` : '<div class="empty">SIN CONFLICTOS ENTRE USUARIOS.</div>'}</div>`;
}

function selectLayoutInEditor(layoutId) {
  const found = getAllLayouts().find(x => x.layout.id === layoutId)?.layout;
  if (!found) return;
  editorState.layoutId = found.id; editorState.originalImage = found.originalImage || found.image || '';
  editorState.draftImage = found.image || found.originalImage || '';
  editorState.crop = { ...(found.crop || { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 }) };
  editorState.selectedPos = found.items?.[0]?.pos || 1;
  editorAssignModalPos = null;
  render();
}
function selectPosInEditor(pos) { editorState.selectedPos = Number(pos) || 1; render(); }
function updateEditorTransform(key, val) { editorState.crop[key] = Number(val); render(); }
function handleEditorCanvasClick(ev) {
  if (editorState.draggingPin) { editorState.draggingPin = false; return; }
  const frame = document.getElementById('editorStage') || document.getElementById('editorCanvasFrame'); // [CORRECCIÓN E3]
  const layout = ensureEditorLoaded();
  if (!frame || !layout) return;
  const rect = frame.getBoundingClientRect();
  const x = Math.max(2, Math.min(98, Number((((ev.clientX - rect.left) / rect.width) * 100).toFixed(1))));
  const y = Math.max(2, Math.min(98, Number((((ev.clientY - rect.top) / rect.height) * 100).toFixed(1))));
  const item = layout.items.find(it => it.pos === editorState.selectedPos);
  if (item) { item.x = x; item.y = y; save(); render(); }
}
function startPinDrag(ev, pos) {
  ev.stopPropagation();
  const startX = ev.clientX;
  const startY = ev.clientY;
  let movedDistance = 0;

  editorState.selectedPos = pos; editorState.draggingPin = true;
  const frame = document.getElementById('editorStage') || document.getElementById('editorCanvasFrame'); // [CORRECCIÓN E3]
  const pinEl = ev.currentTarget;
  const layout = ensureEditorLoaded();
  if (!frame || !layout) return;
  const onMove = moveEv => {
    movedDistance = Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY);
    const rect = frame.getBoundingClientRect();
    const x = Math.max(2, Math.min(98, Number((((moveEv.clientX - rect.left) / rect.width) * 100).toFixed(1))));
    const y = Math.max(2, Math.min(98, Number((((moveEv.clientY - rect.top) / rect.height) * 100).toFixed(1))));
    const item = layout.items.find(it => it.pos === pos);
    if (item) { item.x = x; item.y = y; }
    if (pinEl) {
      pinEl.style.left = `${x}%`;
      pinEl.style.top = `${y}%`;
    }
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
    save();
    editorState.draggingPin = false;
    if (movedDistance < 5) {
      openPositionAssignEditor(pos);
    } else {
      render();
    }
  };
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
}
async function applyCropToDraft() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const layout = ensureEditorLoaded();
  if (!layout || !editorState.draftImage) return toast('NO HAY IMAGEN CARGADA PARA RECORTAR.');
  const img = new Image(); img.src = await Sync.resolveImage(editorState.draftImage);
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
  const { left, top, right, bottom } = editorState.crop;
  const sx = Math.max(0, Math.round((left / 100) * img.naturalWidth));
  const sy = Math.max(0, Math.round((top / 100) * img.naturalHeight));
  const sw = Math.max(20, Math.round(((right - left) / 100) * img.naturalWidth));
  const sh = Math.max(20, Math.round(((bottom - top) / 100) * img.naturalHeight));
  const canvas = document.createElement('canvas'); canvas.width = sw; canvas.height = sh;
  canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  editorState.draftImage = canvas.toDataURL('image/jpeg', 0.9);
  editorState.crop = { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 };
  layout.image = editorState.draftImage; layout.crop = { ...editorState.crop };
  save(); render(); toast('RECORTE APLICADO CONSERVANDO LA HOJA ORIGINAL.');
}
function resetCropToOriginal() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const layout = ensureEditorLoaded();
  if (!layout) return;
  const orig = layout.originalImage || editorState.originalImage || layout.image;
  editorState.draftImage = orig; editorState.crop = { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 };
  layout.image = orig; layout.crop = { ...editorState.crop };
  save(); render(); toast('HOJA ORIGINAL RESTABLECIDA.');
}
function addLayoutPosition(side) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO PARA EDITAR LAYOUTS.');
  const layout = ensureEditorLoaded();
  if (!layout) return;
  if (layout.type === 'circular_3x6' && layout.items.length >= 18) return toast('EL MUEBLE CIRCULAR ADMITE MÁXIMO 18 POSICIONES.');
  // Numeración que nunca reutiliza una posición quitada (protege el historial de conteos).
  const pos = Math.max(layout.items.reduce((m, it) => Math.max(m, Number(it.pos) || 0), 0), Number(layout.lastPos) || 0) + 1;
  layout.lastPos = pos;
  const sideTag = side || (layout.type === 'circular_3x6' ? 'CIRCULAR 3X6' : 'GENERAL');
  const sameSide = layout.items.filter(it => up(it.side) === up(sideTag));
  const last = sameSide[sameSide.length - 1];
  const x = last ? Number(last.x) : (up(sideTag) === 'LADO B' ? 72 : (up(sideTag) === 'LADO A' ? 28 : 50));
  const y = last ? Math.min(96, Number(last.y) + 7.6) : 8;
  layout.items.push({ pos, sku: `PENDIENTE-${pos}`, name: `${sideTag} · POS. ${pos}`, x, y, side: sideTag });
  editorState.selectedPos = pos;
  save(); render(); toast(`POSICIÓN ${pos} AGREGADA (${sideTag}). ARRÁSTRALA A SU LUGAR.`);
}
function removeLayoutPosition(pos) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO PARA EDITAR LAYOUTS.');
  const layout = ensureEditorLoaded();
  if (!layout) return;
  if (layout.items.length <= 1) return toast('EL LAYOUT DEBE CONSERVAR AL MENOS UNA POSICIÓN.');
  if (db.counts.some(c => c.layoutId === layout.id && up(c.status) !== 'COMPLETADO' && c.entries?.[pos])) return toast('ESA POSICIÓN TIENE CAPTURA EN UN CONTEO ABIERTO. FINALÍZALO ANTES DE QUITARLA.');
  if (!confirm(`¿QUITAR LA POSICIÓN #${pos} DEL LAYOUT ${layout.name}? LA NUMERACIÓN DE LAS DEMÁS SE CONSERVA.`)) return;
  layout.lastPos = Math.max(Number(layout.lastPos) || 0, ...layout.items.map(it => Number(it.pos) || 0));
  layout.items = layout.items.filter(it => Number(it.pos) !== Number(pos));
  editorState.selectedPos = layout.items[0]?.pos || 1;
  save(); render(); toast(`POSICIÓN ${pos} ELIMINADA.`);
}
function saveEditorLayout() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const layout = ensureEditorLoaded();
  if (!layout) return;
  layout.image = editorState.draftImage || layout.image;
  layout.originalImage = layout.originalImage || layout.image;
  layout.crop = { ...editorState.crop };
  save(); render(); toast('LAYOUT Y MARCADORES GUARDADOS.');
}
async function fileToImageData(file) {
  if (!file) return '';
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    if (!window.pdfjsLib) { toast('VISOR PDF NO DISPONIBLE SIN CONEXIÓN; SUBE UNA IMAGEN O CONÉCTATE.'); return ''; }
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    const pagePdf = await pdf.getPage(1);
    const viewport = pagePdf.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
    await pagePdf.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.9);
  }
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
}
function shareExistingLayoutToLot() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const targetLot = db.lots.find(x => x.id === document.getElementById('layoutLot').value);
  const sourceLayout = ensureEditorLoaded();
  if (!targetLot || !sourceLayout) return toast('SELECCIONA LOTE DESTINO Y UN LAYOUT EXISTENTE.');
  if (targetLot.layouts.some(x => x.id === sourceLayout.id || x.furnitureId === sourceLayout.furnitureId)) return toast('ESE MUEBLE / LAYOUT YA ESTÁ VINCULADO A ESTE LOTE.');
  targetLot.layouts.push({ ...sourceLayout, id: `layout-${Date.now()}`, items: sourceLayout.items.map(it => ({ ...it })) }); // [CORRECCIÓN E4] id propio
  save(); render(); toast(`MUEBLE COMPARTIDO EN ${targetLot.name}.`);
}
function transferLot() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const lotId = document.getElementById('transferLot').value;
  const targetDept = normalizeDeptName(document.getElementById('transferTargetDept').value);
  const lot = db.lots.find(l => l.id === lotId);
  if (!lot) return toast('SELECCIONA UN LOTE VÁLIDO.');
  if (lot.dept === targetDept) return toast('EL LOTE YA PERTENECE A ESE DEPARTAMENTO.');
  if (db.lots.some(l => l.id !== lot.id && up(l.dept) === targetDept && up(l.name) === up(lot.name))) {
    return toast('YA EXISTE UN LOTE CON ESE NOMBRE EN EL DEPARTAMENTO DESTINO.');
  }
  const fromDept = lot.dept;
  lot.dept = targetDept;
  db.products.forEach(p => {
    if (up(p.dept) === up(fromDept) && up(p.lot) === up(lot.name)) {
      p.dept = targetDept;
    }
  });
  const record = { id: Date.now(), lotId: lot.id, lotName: up(lot.name), fromDept: up(fromDept), toDept: up(targetDept), at: new Date().toISOString(), user: up(db.user) };
  lot.transfers = lot.transfers || []; lot.transfers.push(record);
  db.lotTransfers = db.lotTransfers || []; db.lotTransfers.push(record);
  db.moves.push({ id: Date.now() + 1, type: 'TRASPASO DE LOTE', detail: `${up(lot.name)}: ${up(fromDept)} → ${up(targetDept)}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast(`LOTE ${up(lot.name)} TRASPASADO A ${up(targetDept)}.`);
}
function deactivateDept(d) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const name = normalizeDeptName(d);
  db.inactiveDepts = db.inactiveDepts || [];
  if (!db.inactiveDepts.includes(name)) db.inactiveDepts.push(name);
  db.lots.forEach(l => { if (up(l.dept) === name) l.active = false; });
  db.products.forEach(p => { if (up(p.dept) === name) p.active = false; });
  db.moves.push({ id: Date.now(), type: 'BAJA DEPARTAMENTO', detail: name, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast(`DEPARTAMENTO ${name} Y SUS LOTES/ARTÍCULOS DADOS DE BAJA.`);
}
function reactivateDept(d) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const name = normalizeDeptName(d);
  db.inactiveDepts = (db.inactiveDepts || []).filter(x => x !== name);
  db.lots.forEach(l => { if (up(l.dept) === name) l.active = true; });
  db.products.forEach(p => { if (up(p.dept) === name) p.active = true; });
  db.moves.push({ id: Date.now(), type: 'ALTA DEPARTAMENTO', detail: `REACTIVADO: ${name}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast(`DEPARTAMENTO ${name} REACTIVADO.`);
}
function deleteDept(d) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const name = normalizeDeptName(d);
  if (db.lots.some(l => l.dept === name) || db.products.some(p => p.dept === name) || db.counts.some(c => c.dept === name) || (db.lotTransfers || []).some(t => t.fromDept === name || t.toDept === name)) return toast('NO SE PUEDE ELIMINAR: TIENE LOTES, PRODUCTOS O HISTORIAL. USA DAR DE BAJA.');
  db.dept = db.dept.filter(x => x !== name); db.inactiveDepts = (db.inactiveDepts || []).filter(x => x !== name); save(); render(); toast(`DEPARTAMENTO ${name} ELIMINADO.`);
}
function deactivateLot(id) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const l = db.lots.find(x => x.id === id);
  if (l) {
    l.active = false;
    db.products.forEach(p => { if (up(p.dept) === up(l.dept) && up(p.lot) === up(l.name)) p.active = false; });
    db.moves.push({ id: Date.now(), type: 'BAJA LOTE', detail: `${l.name} (${l.dept})`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast(`LOTE ${l.name} Y SUS ARTÍCULOS DADOS DE BAJA.`);
  }
}
function reactivateLot(id) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const l = db.lots.find(x => x.id === id);
  if (l) {
    l.active = true;
    db.inactiveDepts = (db.inactiveDepts || []).filter(x => x !== up(l.dept));
    db.products.forEach(p => { if (up(p.dept) === up(l.dept) && up(p.lot) === up(l.name)) p.active = true; });
    db.moves.push({ id: Date.now(), type: 'ALTA LOTE', detail: `REACTIVADO: ${l.name} (${l.dept})`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast(`LOTE ${l.name} REACTIVADO.`);
  }
}
function deleteLot(id) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const l = db.lots.find(x => x.id === id);
  if (!l) return;
  if (l.layouts.length > 0 || (l.transfers || []).length > 0 || db.products.some(p => up(p.dept) === up(l.dept) && up(p.lot) === up(l.name)) || db.counts.some(c => c.lotId === id)) return toast('NO SE PUEDE ELIMINAR: CONTIENE ARTÍCULOS, LAYOUTS O HISTORIAL. USA DAR DE BAJA.');
  db.lots = db.lots.filter(x => x.id !== id); save(); render(); toast(`LOTE ${l.name} ELIMINADO.`);
}
function addDepartment() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE AGREGAR DEPARTAMENTOS.');
  const d = normalizeDeptName(document.getElementById('deptName').value);
  if (!d) return toast('ESCRIBE EL NOMBRE DEL DEPARTAMENTO.');
  if (db.dept.some(x => up(x) === d)) return toast('ESE DEPARTAMENTO YA EXISTE.');
  db.dept.push(d);
  db.moves.push({ id: Date.now(), type: 'ALTA DEPARTAMENTO', detail: d, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('DEPARTAMENTO AGREGADO.');
}
function addLot() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE CREAR LOTES.');
  const dept = normalizeDeptName(document.getElementById('lotDept').value);
  const name = up(document.getElementById('lotName').value);
  if (!dept) return toast('SELECCIONA UN DEPARTAMENTO.');
  if (!name) return toast('ESCRIBE EL NOMBRE DEL LOTE.');
  if (db.lots.some(l => up(l.dept) === dept && up(l.name) === name)) return toast('ESE LOTE YA EXISTE EN EL DEPARTAMENTO.');
  db.lots.push({ id: slugifyLot(dept, name), name, dept, active: true, transfers: [], layouts: [] });
  db.moves.push({ id: Date.now(), type: 'ALTA LOTE', detail: `${name} · ${dept}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('LOTE CREADO.');
}
function parseCSV(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(x => x.trim());
  return lines.map(line => {
    const a = []; let v = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && line[i + 1] === '"' && q) { v += '"'; i++; }
      else if (c === '"') { q = !q; }
      else if ((c === ',' || c === ';' || c === '\t') && !q) { a.push(v.trim()); v = ''; }
      else { v += c; }
    }
    a.push(v.trim()); return a;
  });
}

async function createLayoutFromFiles() {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const lot = db.lots.find(x => x.id === document.getElementById('layoutLot').value);
  const layoutType = document.getElementById('layoutType').value;
  const name = up(document.getElementById('layoutName').value);
  const mediaFile = document.getElementById('layoutFile').files[0];
  const tableFile = document.getElementById('layoutTable').files[0];
  if (!lot || !name) return toast('SELECCIONA EL LOTE Y ESCRIBE EL NOMBRE DEL LAYOUT.');

  let parsedItems = layoutTablePreview
    .map(r => ({ pos: Number(r.pos), sku: up(r.sku), name: up(r.name) }))
    .filter(x => Number.isInteger(x.pos) && x.pos > 0 && x.sku);

  if (!parsedItems.length && tableFile) {
    const isImg = tableFile.type.startsWith('image/') || /\.(png|jpg|jpeg|webp|bmp)$/i.test(tableFile.name);
    if (isImg) {
      parsedItems = await recognizeTableImage(tableFile);
    } else {
      const rows = await readTabularFile(tableFile);
      if (rows.length >= 2) {
        const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        const h = rows[0].map(norm);
        const ip = h.findIndex(x => ['posicion', 'pos', '#'].includes(x));
        const is = h.findIndex(x => ['sku', 'codigo', 'clave'].includes(x));
        const inm = h.findIndex(x => ['color', 'descripcion', 'nombre', 'producto', 'modelo'].includes(x));
        if (ip >= 0 && is >= 0) {
          parsedItems = rows.slice(1)
            .map(r => ({ pos: Number(r[ip]), sku: up(r[is]), name: inm >= 0 ? up(r[inm]) : '' }))
            .filter(x => Number.isInteger(x.pos) && x.pos > 0 && x.sku);
        }
      }
    }
  }

  const items = buildTemplateItems(layoutType, parsedItems);
  if (window.Alpha) Alpha.fixLayoutSkus(items); // [ALPHA 1.2.1] corrige el 0 y NO crea artículos nuevos (los marca)
  else items.forEach(x => {
    if (x.sku && !x.sku.startsWith('PENDIENTE-')) {
      const p = db.products.find(pr => pr.sku === x.sku);
      if (!p) db.products.push({ sku: x.sku, name: x.name || `PRODUCTO ${x.sku}`, dept: lot.dept, lot: lot.name, goal: 1, active: true, floor: 0, warehouse: 0 });
      else if (x.name && !p.name) p.name = x.name;
    }
  });

  const imageData = await fileToImageData(mediaFile);
  const newLayout = { id: `layout-${Date.now()}`, name, type: layoutType, furnitureId: `MUEBLE-${Date.now()}`, originalImage: imageData, image: imageData, crop: { left: 0, top: 0, right: 100, bottom: 100, zoom: 1, panX: 0, panY: 0 }, items };
  lot.layouts.push(newLayout);
  layoutTablePreview = [];
  editorState.layoutId = newLayout.id; editorState.originalImage = imageData; editorState.draftImage = imageData; editorState.crop = { ...newLayout.crop }; editorState.selectedPos = items[0]?.pos || 1;
  save(); render(); toast('LAYOUT CREADO Y CARGADO EN EL EDITOR.');
}

function addProduct() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE AGREGAR PRODUCTOS AL CATÁLOGO.');
  const sku = up(document.getElementById('newSku').value);
  const name = up(document.getElementById('newName').value);
  const dept = normalizeDeptName(document.getElementById('newDept').value);
  const lot = up(document.getElementById('newLot').value);
  const goal = Number(document.getElementById('newGoal').value);
  if (!sku || !name || !dept || !lot || !Number.isInteger(goal) || goal < 0) return toast('COMPLETA DEPARTAMENTO, LOTE, SKU, DESCRIPCIÓN Y META.');
  if (db.products.some(p => up(p.sku) === sku)) return toast('ESE SKU YA EXISTE.');
  if (!db.dept.includes(dept)) db.dept.push(dept);
  if (!db.lots.some(l => up(l.dept) === dept && up(l.name) === lot)) {
    db.lots.push({ id: slugifyLot(dept, lot), name: lot, dept, active: true, transfers: [], layouts: [] });
  }
  db.products.push({ sku, name, dept, lot, goal, active: true, floor: 0, warehouse: 0 });
  db.moves.push({ id: Date.now(), type: 'ALTA SKU', detail: `${sku} · ${name} (${dept}/${lot})`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast('PRODUCTO AGREGADO AL CATÁLOGO.');
}
function setGoal(sku, v) {
  if (!isAdmin()) return toast('SOLO EL ADMINISTRADOR PUEDE EDITAR LA META.');
  const p = db.products.find(x => x.sku === up(sku));
  const n = Number(v);
  if (!p || !Number.isInteger(n) || n < 0) return toast('META INVÁLIDA.');
  const old = Number(p.goal);
  if (minOf(p) === old && maxOf(p) === old) { p.min = n; p.max = n; } // conserva el comportamiento original si no se configuraron
  p.goal = n; save(); render(); toast('META ACTUALIZADA.');
}
function setMinMax(sku, field, v) {
  if (!isAdmin()) return toast('SOLO EL ADMINISTRADOR PUEDE EDITAR MÍNIMOS Y MÁXIMOS.');
  const p = db.products.find(x => x.sku === up(sku));
  const n = Number(v);
  if (!p || !Number.isInteger(n) || n < 0) return toast('VALOR INVÁLIDO.');
  if (field === 'min' && n > maxOf(p)) return toast('EL MÍNIMO NO PUEDE SER MAYOR QUE EL MÁXIMO.');
  if (field === 'max' && n < minOf(p)) return toast('EL MÁXIMO NO PUEDE SER MENOR QUE EL MÍNIMO.');
  p[field] = n; save(); render(); toast(field === 'min' ? 'MÍNIMO ACTUALIZADO.' : 'MÁXIMO ACTUALIZADO.');
}
function deactivate(sku) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const p = db.products.find(x => x.sku === up(sku));
  if (p) {
    p.active = false;
    db.moves.push({ id: Date.now(), type: 'BAJA SKU', detail: `${p.sku} · ${p.name}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast(`SKU ${p.sku} DADO DE BAJA.`);
  }
}
function activate(sku) {
  if (!hasModulePermission('admin')) return toast('TU USUARIO NO TIENE PERMISO DE ADMINISTRACIÓN.');
  const p = db.products.find(x => x.sku === up(sku));
  if (p) {
    p.active = true;
    db.moves.push({ id: Date.now(), type: 'ALTA SKU', detail: `REACTIVADO: ${p.sku} · ${p.name}`, at: new Date().toISOString(), user: up(db.user) });
    save(); render(); toast(`SKU ${p.sku} REACTIVADO.`);
  }
}
function deleteProduct(sku) {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE ELIMINAR PRODUCTOS.');
  const clean = up(sku);
  const p = db.products.find(x => x.sku === clean);
  if (!p) return;
  if ((p.floor || 0) > 0 || (p.warehouse || 0) > 0) return toast('NO SE PUEDE ELIMINAR CON EXISTENCIA EN PISO O BODEGA. USA DAR DE BAJA.');
  db.products = db.products.filter(x => x.sku !== clean);
  db.moves.push({ id: Date.now(), type: 'ELIMINACIÓN SKU', detail: `${p.sku} · ${p.name}`, at: new Date().toISOString(), user: up(db.user) });
  save(); render(); toast(`SKU ${p.sku} ELIMINADO DEL CATÁLOGO.`);
}
async function resetData() {
  if (!isAdmin()) return toast('SOLO UN ADMINISTRADOR PUEDE RESTABLECER EL CATÁLOGO.');
  // [CORRECCIÓN S6] Antes borraba todo sin confirmar.
  if (!confirm('¿RESTABLECER EL CATÁLOGO OFICIAL (2,089 ARTÍCULOS)? SE REEMPLAZARÁN EXISTENCIAS, METAS, LOTES Y LAYOUTS PARA TODOS LOS USUARIOS. LA BITÁCORA Y EL KARDEX SE CONSERVAN.')) return;
  if (prompt('ESCRIBE RESTABLECER PARA CONFIRMAR:') !== 'RESTABLECER') return toast('OPERACIÓN CANCELADA.');
  const keepSession = { currentUserId: db.currentUserId, user: db.user, role: db.role, loggedOut: false, users: db.users, backupSettings: db.backupSettings, moves: db.moves, conflicts: db.conflicts, lotTransfers: db.lotTransfers };
  db = Object.assign(mergeImportedData({}), keepSession);
  save();
  render();
  toast('CATÁLOGO RESTAURADO AL EXCEL OFICIAL (2,089 ARTÍCULOS).');
}

// [MIGRACIÓN] Arranque: conecta el sistema original con la capa de sincronización.
render();
Sync.attach({
  get: () => db,
  set: v => { db = v; },
  render: () => render(),
  toast: m => toast(m),
  mergeImportedData: d => mergeImportedData(d),
  mergeRules: d => applySuc301Rules(d)
});