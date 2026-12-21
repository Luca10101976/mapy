'use strict';
/*
 * Mapy – myšlenkové mapy pro řízení projektů.
 * Jeden statický klient. Data: localStorage (offline) + Supabase RPC (mm_load / mm_save)
 * chráněné tajným klíčem z odkazu. Veškerý uživatelský text jde do DOM přes textContent.
 */
(function () {
  // Veřejný (publishable) klíč projektu. Tabulka je pro něj zavřená, smí volat jen mm_load/mm_save.
  const SUPA_URL = 'https://iadpsfuyecirawrjfrfo.supabase.co';
  const SUPA_KEY = 'sb_publishable__I0ycm9rPb0dZOglU__6Ag_ID51l-NG';

  const LS = { ws: 'mm-ws-v1', meta: 'mm-meta-v1', key: 'mm-key', ui: 'mm-ui-v1' };
  const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
  const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
  // Typy příloh (musí být definované dřív, než se při startu načtou data map).
  const FILE_TYPES = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  };
  const EXT_TYPES = Object.fromEntries(Object.entries(FILE_TYPES).map(([k, v]) => [v, k]));
  EXT_TYPES.jpeg = 'image/jpeg';
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SVGNS = 'http://www.w3.org/2000/svg';

  const STATUSES = [
    { v: '', label: 'Bez stavu' },
    { v: 'todo', label: 'K řešení' },
    { v: 'doing', label: 'Rozpracováno' },
    { v: 'wait', label: 'Čeká' },
    { v: 'block', label: 'Blokováno' },
    { v: 'done', label: 'Hotovo' },
    { v: 'drop', label: 'Vypuštěno' },
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES.map(s => [s.v, s.label]));
  const PRIOS = [
    { v: '', label: 'Bez priority' },
    { v: 'high', label: 'Vysoká' },
    { v: 'mid', label: 'Střední' },
    { v: 'low', label: 'Nízká' },
  ];
  const PRIO_LABEL = Object.fromEntries(PRIOS.map(p => [p.v, p.label]));
  const TAGS = [
    { v: '', label: 'Bez štítku' },
    { v: 'pomucka', label: 'Herní pomůcka' },
    { v: 'kod', label: 'Kód' },
    { v: 'ukol', label: 'Úkol' },
    { v: 'obecne', label: 'Obecné' },
  ];
  const TAG_LABEL = Object.fromEntries(TAGS.map(t => [t.v, t.label]));
  const PRIO_RANK = { high: 0, mid: 1, low: 2, '': 3 };
  const COLORS = [
    { v: 'blue', hex: '#2563eb', soft: '#bfd3fb', label: 'Modrá' },
    { v: 'teal', hex: '#0d9488', soft: '#a7dcd6', label: 'Tyrkysová' },
    { v: 'amber', hex: '#d97706', soft: '#f3d3a6', label: 'Oranžová' },
    { v: 'violet', hex: '#7c3aed', soft: '#d6c6f8', label: 'Fialová' },
    { v: 'green', hex: '#16a34a', soft: '#b5e2c3', label: 'Zelená' },
    { v: 'red', hex: '#dc2626', soft: '#f3c0c0', label: 'Červená' },
    { v: 'slate', hex: '#475569', soft: '#cfd5dd', label: 'Grafitová' },
  ];
  const COLOR = Object.fromEntries(COLORS.map(c => [c.v, c]));
  const NOTE_KINDS = [
    { v: 'verify', label: 'K ověření' },
    { v: 'decide', label: 'K rozhodnutí' },
    { v: 'info', label: 'Poznámka' },
  ];
  const NOTE_LABEL = Object.fromEntries(NOTE_KINDS.map(n => [n.v, n.label]));

  const GAP_X = 96, GAP_Y = 24;

  // ---------------------------------------------------------------- utils
  const $ = (s, r = document) => r.querySelector(s);
  function uid() {
    const b = new Uint8Array(9); crypto.getRandomValues(b);
    return b64url(b);
  }
  function b64url(bytes) {
    let s = ''; for (const x of bytes) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function genKey() { const b = new Uint8Array(24); crypto.getRandomValues(b); return b64url(b); }
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = v => (Number.isFinite(+v) ? +v : 0);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function addDays(s, n) {
    const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtDate(s) {
    if (!DATE_RE.test(s)) return '';
    const [y, m, d] = s.split('-').map(Number);
    const yy = new Date().getFullYear();
    return d + '. ' + m + '.' + (y !== yy ? ' ' + y : '');
  }
  function fmtWhen(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
  }

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'dataset') Object.assign(e.dataset, v);
        else if (k === 'style') Object.assign(e.style, v);
        else if (k === 'value') e.value = v;
        else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'hidden') e[k] = !!v;
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      e.append(c.nodeType ? c : String(c));
    }
    return e;
  }

  const ICONS = {
    menu: 'M4 6h16M4 12h16M4 18h16',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
    redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    chevron: 'M6 9l6 6 6-6',
    close: 'M6 6l12 12M18 6 6 18',
    layout: 'M4 5h6v6H4zM14 5h6v4h-6zM14 13h6v6h-6zM4 15h6v4H4z',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    notes: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    file: 'M6 3h8l4 4v14H6zM14 3v4h4',
    restore: 'M4 12a8 8 0 1 0 3-6.2M4 4v5h5',
    share: 'M12 3v12M7 8l5-5 5 5M5 13v7h14v-7',
    clip: 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
    pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  };
  function icon(name, cls) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', name === 'more' ? '3' : '1.8');
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', ICONS[name] || '');
    s.append(p); return s;
  }

  // ---------------------------------------------------------------- data model
  function newNode(text, extra) {
    return Object.assign({ id: uid(), text: text || '', note: '', status: '', owner: '', cat: '', due: '', prio: '', color: '', collapsed: false, pos: null, children: [] }, extra || {});
  }
  function validPos(p) {
    return p && Number.isFinite(+p.x) && Number.isFinite(+p.y) && Math.abs(p.x) < 1e5 && Math.abs(p.y) < 1e5 ? { x: +p.x, y: +p.y } : null;
  }
  function validPlace(p) {
    if (!p || typeof p !== 'object') return null;
    const lat = +p.lat, lng = +p.lng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { name: str(p.name, 200), lat, lng };
  }
  // Pole, která tato verze aplikace nezná, se zachovají (aby je starší verze při uložení nesmazala).
  function keepUnknown(src, out) {
    for (const k of Object.keys(src)) {
      if (k in out || !/^[a-z][A-Za-z0-9_]{0,30}$/.test(k)) continue;
      const v = src[k];
      if (v === null || ['string', 'number', 'boolean', 'object'].includes(typeof v)) out[k] = v;
    }
  }
  function normNode(n, depth, seen) {
    if (!n || typeof n !== 'object' || depth > 14) return null;
    let id = ID_RE.test(n.id) ? n.id : uid();
    if (seen.has(id)) id = uid();
    seen.add(id);
    const out = {
      id,
      text: str(n.text, 2000),
      note: str(n.note, 20000),
      status: STATUS_LABEL[n.status] !== undefined ? n.status : '',
      owner: str(n.owner, 80),
      cat: str(n.cat, 60),
      due: DATE_RE.test(n.due) ? n.due : '',
      prio: PRIO_LABEL[n.prio] !== undefined ? n.prio : '',
      color: COLOR[n.color] ? n.color : '',
      collapsed: !!n.collapsed,
      pos: validPos(n.pos),
      place: validPlace(n.place),
      files: validFiles(n.files),
      card: depth >= 2 && !!n.card,
      tag: TAG_LABEL[n.tag] !== undefined ? n.tag : '',
      children: [],
    };
    keepUnknown(n, out);
    if (Array.isArray(n.children)) {
      for (const c of n.children.slice(0, 400)) { const x = normNode(c, depth + 1, seen); if (x) out.children.push(x); }
    }
    return out;
  }
  function normMap(m) {
    if (!m || typeof m !== 'object' || !ID_RE.test(m.id)) return null;
    if (m.purged) return { id: m.id, purged: true, updated: num(m.updated) };
    const seen = new Set();
    const out = {
      id: m.id,
      title: str(m.title, 300),
      subtitle: str(m.subtitle, 1000),
      source: str(m.source, 1000),
      root: normNode(m.root, 0, seen) || newNode('Hlavní téma'),
      notes: (Array.isArray(m.notes) ? m.notes : []).slice(0, 50).filter(n => n && typeof n === 'object').map(n => ({
        id: ID_RE.test(n.id) ? n.id : uid(),
        kind: NOTE_LABEL[n.kind] ? n.kind : 'info',
        text: str(n.text, 4000),
      })),
      docs: (Array.isArray(m.docs) ? m.docs : []).slice(0, 40).filter(d => d && typeof d === 'object').map(d => ({
        id: ID_RE.test(d.id) ? d.id : uid(),
        title: str(d.title, 200),
        text: str(d.text, 200000),
        updated: num(d.updated),
      })),
      created: num(m.created) || Date.now(),
      updated: num(m.updated),
      deleted: num(m.deleted),
    };
    keepUnknown(m, out);
    return out;
  }
  function normWs(w) {
    const out = { v: 1, maps: {}, order: [] };
    if (w && typeof w === 'object' && w.maps && typeof w.maps === 'object') {
      for (const id of Object.keys(w.maps)) {
        const m = normMap(w.maps[id]);
        if (m && m.id === id) out.maps[id] = m;
      }
    }
    const ord = w && Array.isArray(w.order) ? w.order : [];
    for (const id of ord) if (out.maps[id] && !out.order.includes(id)) out.order.push(id);
    for (const id of Object.keys(out.maps)) if (!out.order.includes(id)) out.order.push(id);
    return out;
  }
  function mergeWs(a, b) {
    const out = { v: 1, maps: {}, order: [] };
    const ids = [...a.order, ...b.order.filter(id => !a.order.includes(id))];
    for (const id of ids) {
      const x = a.maps[id], y = b.maps[id];
      if (!x) out.maps[id] = y; else if (!y) out.maps[id] = x;
      else out.maps[id] = (y.updated || 0) > (x.updated || 0) ? y : x;
      if (out.maps[id]) out.order.push(id);
    }
    return out;
  }
  function walk(n, fn, depth = 0, parent = null) {
    if (fn(n, depth, parent) === false) return false;
    for (const c of n.children) if (walk(c, fn, depth + 1, n) === false) return false;
  }
  function findNode(root, id) {
    let res = null;
    walk(root, (n, depth, parent) => {
      if (n.id === id) { res = { node: n, parent, depth, index: parent ? parent.children.indexOf(n) : -1 }; return false; }
    });
    return res;
  }
  function isTask(n) { return !!(n.status || n.due || n.owner); }
  function isClosed(n) { return n.status === 'done' || n.status === 'drop'; }
  function isLate(n, today) { return !!(n.due && n.due < today && !isClosed(n)); }
  function mapStats(m) {
    const t = todayStr(); let open = 0, late = 0, done = 0, total = 0;
    walk(m.root, (n, d) => {
      if (d === 0 || !isTask(n)) return;
      total++;
      if (isClosed(n)) done++; else open++;
      if (isLate(n, t)) late++;
    });
    return { open, late, done, total };
  }
  function nextColor(m) {
    const used = m.root.children.map(c => c.color);
    const order = ['blue', 'teal', 'amber', 'violet', 'green', 'red', 'slate'];
    return order.find(c => !used.includes(c)) || order[m.root.children.length % order.length];
  }

  // ---------------------------------------------------------------- templates
  function mk(text, kids, extra) { return newNode(text, Object.assign({ children: (kids || []).map(k => (typeof k === 'string' ? newNode(k) : k)) }, extra || {})); }
  const TEMPLATES = [
    { id: 'blank', name: 'Prázdná mapa', desc: 'Střed a dvě větve. Zbytek doplníte sami.',
      build: () => ({ title: 'Nová mapa', subtitle: '', root: mk('Hlavní téma', [mk('Větev', [], { color: 'blue' }), mk('Větev', [], { color: 'teal' })]), notes: [] }) },
    { id: 'project', name: 'Projekt', desc: 'Cíle, rozsah, harmonogram, tým, rozpočet a rizika.',
      build: () => ({ title: 'Nový projekt', subtitle: 'Přehled projektu na jednu stránku', root: mk('Název projektu', [
        mk('Cíle', ['Hlavní cíl', 'Jak poznáme úspěch'], { color: 'blue' }),
        mk('Rozsah', ['Co je součástí', 'Co součástí není'], { color: 'teal' }),
        mk('Harmonogram', ['Start', 'Milník', 'Předání'], { color: 'amber' }),
        mk('Tým a role', ['Vlastník projektu', 'Realizace'], { color: 'violet' }),
        mk('Rozpočet', ['Odhad nákladů', 'Rezerva'], { color: 'green' }),
        mk('Rizika', ['Riziko a opatření'], { color: 'red' }),
      ], { note: 'Proč projekt děláme, jednou větou.' }), notes: [{ id: uid(), kind: 'decide', text: 'Co je potřeba schválit před startem.' }] }) },
    { id: 'meeting', name: 'Porada', desc: 'Program, rozhodnutí, úkoly s termíny a otevřené otázky.',
      build: () => ({ title: 'Porada ' + fmtDate(todayStr()), subtitle: 'Účastníci:', root: mk('Téma porady', [
        mk('Program', ['Bod 1', 'Bod 2'], { color: 'slate' }),
        mk('Rozhodnutí', [], { color: 'violet' }),
        mk('Úkoly', [mk('Úkol', [], { status: 'todo', due: addDays(todayStr(), 7) })], { color: 'blue' }),
        mk('Otevřené otázky', [], { color: 'amber' }),
      ]), notes: [{ id: uid(), kind: 'info', text: 'Další schůzka:' }] }) },
    { id: 'strategy', name: 'Strategie', desc: 'Vize, cíle, iniciativy, metriky, zdroje a rizika.',
      build: () => ({ title: 'Strategie', subtitle: 'Kam chceme dojít a jak', root: mk('Vize', [
        mk('Cíle na rok', [], { color: 'blue' }),
        mk('Klíčové iniciativy', [], { color: 'teal' }),
        mk('Metriky', [], { color: 'green' }),
        mk('Zdroje a lidé', [], { color: 'violet' }),
        mk('Rizika', [], { color: 'red' }),
        mk('Co nebudeme dělat', [], { color: 'slate' }),
      ]), notes: [] }) },
    { id: 'swot', name: 'SWOT', desc: 'Silné a slabé stránky, příležitosti a hrozby.',
      build: () => ({ title: 'SWOT analýza', subtitle: '', root: mk('Téma', [
        mk('Silné stránky', [], { color: 'green' }),
        mk('Příležitosti', [], { color: 'blue' }),
        mk('Slabé stránky', [], { color: 'amber' }),
        mk('Hrozby', [], { color: 'red' }),
      ]), notes: [{ id: uid(), kind: 'decide', text: 'Co z toho plyne:' }] }) },
    { id: 'decision', name: 'Rozhodnutí', desc: 'Možnosti, kritéria, argumenty a doporučení.',
      build: () => ({ title: 'Rozhodnutí', subtitle: 'Co přesně rozhodujeme a do kdy', root: mk('Otázka k rozhodnutí', [
        mk('Možnosti', ['Varianta A', 'Varianta B'], { color: 'blue' }),
        mk('Kritéria', ['Náklady', 'Čas', 'Dopad'], { color: 'slate' }),
        mk('Pro', [], { color: 'green' }),
        mk('Proti', [], { color: 'red' }),
        mk('Doporučení', [], { color: 'violet' }),
      ]), notes: [{ id: uid(), kind: 'verify', text: 'Co je třeba ověřit, než rozhodneme.' }] }) },
  ];

  // ---------------------------------------------------------------- state
  function loadJSON(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  let ws = normWs(loadJSON(LS.ws, null));
  let meta = Object.assign({ rev: 0, dirty: false }, loadJSON(LS.meta, {}));
  const ui = Object.assign({ currentId: null, view: 'map', showNotes: true, cams: {}, taskFilter: {} }, loadJSON(LS.ui, {}));
  if (!ui.cams || typeof ui.cams !== 'object') ui.cams = {};
  if (!ui.taskFilter || typeof ui.taskFilter !== 'object') ui.taskFilter = {};
  let selected = null;              // { kind: 'node'|'map'|'note'|'source', id }
  let editing = null;               // inline edit state
  let pendingRender = false;
  let lay = null;                   // last layout { boxes, bbox }
  let changeCounter = 0;
  const hist = {};

  // Secret key from link (?k=) or local storage
  let key;
  (function initKey() {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('k');
    const stored = localStorage.getItem(LS.key);
    if (fromUrl && KEY_RE.test(fromUrl)) {
      if (stored && stored !== fromUrl) {
        // Připojení k jinému prostoru: místní mapy se k němu přidají (nic se neztratí).
        meta = { rev: 0, dirty: liveMaps().length > 0 };
      }
      key = fromUrl;
    } else {
      key = stored && KEY_RE.test(stored) ? stored : genKey();
      if (!stored) meta = { rev: 0, dirty: false };
    }
    localStorage.setItem(LS.key, key);
    params.set('k', key);
    history.replaceState(null, '', location.pathname + '?' + params.toString());
  })();

  // Po změně datového formátu (nová pole) si zařízení data znovu stáhne ze serveru,
  // aby starší verze aplikace nepřepsala pole, která ještě neznala.
  const DATA_V = 7;
  if (meta.dv !== DATA_V) { if (!meta.dirty) meta.rev = 0; meta.dv = DATA_V; }

  function liveMaps() { return ws.order.map(id => ws.maps[id]).filter(m => m && !m.purged && !m.deleted); }
  function cur() { const m = ws.maps[ui.currentId]; return m && !m.purged && !m.deleted ? m : null; }
  function saveUi() { try { localStorage.setItem(LS.ui, JSON.stringify(ui)); } catch (e) { /* ignore */ } }
  let uiTimer = 0;
  function saveUiSoon() { clearTimeout(uiTimer); uiTimer = setTimeout(saveUi, 400); }
  function saveLocal() {
    try {
      localStorage.setItem(LS.ws, JSON.stringify(ws));
      localStorage.setItem(LS.meta, JSON.stringify(meta));
    } catch (e) { toast('V zařízení došlo místo pro uložení map.'); }
  }

  // ---------------------------------------------------------------- mutations & undo
  function change(fn, opts, mapId) {
    opts = opts || {};
    const m = mapId ? ws.maps[mapId] : cur();
    if (!m || m.purged) return;
    const h = hist[m.id] || (hist[m.id] = { u: [], r: [], lastKey: null, lastT: 0 });
    const now = Date.now();
    if (!(opts.coalesce && h.lastKey === opts.coalesce && now - h.lastT < 1500)) {
      h.u.push(JSON.stringify(m)); if (h.u.length > 120) h.u.shift();
      h.r.length = 0;
    }
    h.lastKey = opts.coalesce || null; h.lastT = now;
    fn(m);
    m.updated = Date.now();
    commit(opts);
  }
  function commit(opts) {
    opts = opts || {};
    meta.dirty = true; changeCounter++;
    saveLocal(); schedulePush();
    renderSidebar();
    if (!opts.noRender) renderMain();
    updateToolbar();
  }
  function undo() {
    const m = cur(); if (!m) return; const h = hist[m.id]; if (!h || !h.u.length) return;
    h.r.push(JSON.stringify(m));
    const prev = normMap(JSON.parse(h.u.pop())); prev.updated = Date.now();
    ws.maps[m.id] = prev; h.lastKey = null;
    commit(); renderInspector();
  }
  function redo() {
    const m = cur(); if (!m) return; const h = hist[m.id]; if (!h || !h.r.length) return;
    h.u.push(JSON.stringify(m));
    const next = normMap(JSON.parse(h.r.pop())); next.updated = Date.now();
    ws.maps[m.id] = next; h.lastKey = null;
    commit(); renderInspector();
  }

  // ---------------------------------------------------------------- sync
  const sync = { pushing: false, again: false, timer: 0, state: 'idle', retry: 0 };
  async function rpc(fn, body) {
    const r = await fetch(SUPA_URL + '/rest/v1/rpc/' + fn, {
      method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  function setSync(state, text) {
    sync.state = state;
    const s = $('#syncStatus'); if (!s) return;
    s.className = state; $('.txt', s).textContent = text;
  }
  function schedulePush() {
    clearTimeout(sync.timer);
    setSync('busy', 'Ukládám');
    sync.timer = setTimeout(push, 900);
  }
  function applyRemote(data, rev) {
    const remote = normWs(data);
    ws = meta.dirty ? mergeWs(ws, remote) : remote;
    meta.rev = rev;
    saveLocal();
    if (!cur()) ui.currentId = (liveMaps()[0] || {}).id || null;
    renderAllSafe();
  }
  async function push() {
    if (sync.pushing) { sync.again = true; return; }
    if (!navigator.onLine) { setSync('err', 'Offline, uloženo v zařízení'); return; }
    sync.pushing = true;
    try {
      for (let i = 0; i < 5; i++) {
        const startCounter = changeCounter;
        const r = await rpc('mm_save', { p_key: key, p_data: ws, p_base_rev: meta.rev });
        if (r && r.ok) {
          meta.rev = r.rev;
          if (changeCounter === startCounter) meta.dirty = false;
          saveLocal(); setSync('ok', 'Uloženo');
          break;
        }
        if (r && r.reason === 'conflict') { meta.dirty = true; applyRemote(r.data, r.rev); continue; }
        if (r && r.reason === 'rate') { setSync('busy', 'Ukládám později'); setTimeout(push, 30000); break; }
        if (r && r.reason === 'size') { setSync('err', 'Mapy jsou příliš velké'); toast('Mapy jsou na uložení příliš velké. Zkuste některé smazat z koše.'); break; }
        if (r && r.reason === 'full') { setSync('err', 'Úložiště je plné'); break; }
        setSync('err', 'Nepodařilo se uložit'); break;
      }
    } catch (e) {
      setSync('err', navigator.onLine ? 'Nepodařilo se uložit, zkusím znovu' : 'Offline, uloženo v zařízení');
      clearTimeout(sync.timer); sync.timer = setTimeout(push, 15000);
    } finally {
      sync.pushing = false;
      if (sync.again) { sync.again = false; schedulePush(); }
    }
  }
  async function pull() {
    if (sync.pushing || !navigator.onLine) return;
    try {
      const r = await rpc('mm_load', { p_key: key });
      if (!r) { if (liveMaps().length || meta.dirty) { meta.dirty = true; await push(); } else setSync('ok', 'Připraveno'); return; }
      if (r.rev !== meta.rev) {
        applyRemote(r.data, r.rev);
        if (meta.dirty) await push(); else setSync('ok', 'Uloženo');
      } else if (meta.dirty) { await push(); } else setSync('ok', 'Uloženo');
    } catch (e) { setSync('err', navigator.onLine ? 'Server nedostupný' : 'Offline, uloženo v zařízení'); }
  }
  function renderAllSafe() {
    if (editing || isTyping()) { pendingRender = true; renderSidebar(); return; }
    renderAll();
  }
  function isTyping() {
    const a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) && $('#inspector').contains(a);
  }

  // ---------------------------------------------------------------- rendering: shell
  const dom = {};
  function renderAll() {
    pendingRender = false;
    renderSidebar(); renderMain(); renderInspector(); updateToolbar();
  }
  function renderSidebar() {
    const list = dom.mapList; list.replaceChildren();
    const q = dom.search.value.trim().toLowerCase();
    const maps = liveMaps().filter(m => !q || (m.title + ' ' + m.root.text).toLowerCase().includes(q));
    if (!maps.length) list.append(el('div', { class: 'side-empty', text: q ? 'Nic nenalezeno.' : 'Zatím žádné mapy.' }));
    for (const m of maps) {
      const st = mapStats(m);
      const sub = el('span', { class: 's' });
      if (st.total) {
        sub.append(st.open + ' otevřených');
        if (st.late) sub.append(' · ', el('span', { class: 'late', text: st.late + ' po termínu' }));
      } else sub.append('Upraveno ' + fmtWhen(m.updated || m.created));
      list.append(el('button', {
        class: 'map-link' + (m.id === ui.currentId ? ' active' : ''), type: 'button',
        onclick: () => openMap(m.id),
      }, el('span', { class: 't', text: m.title || m.root.text || 'Bez názvu' }), sub));
    }
  }
  function openMap(id, nodeId) {
    if (editing) finishEdit(true);
    ui.currentId = id; ui.view = 'map'; saveUi();
    selected = nodeId ? { kind: 'node', id: nodeId } : null;
    closeSidebar();
    renderAll();
    if (nodeId) centerOn(nodeId);
  }
  function renderMain() {
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.view === ui.view);
    if (!['map', 'tasks', 'route', 'docs'].includes(ui.view)) ui.view = 'map';
    const isMap = ui.view === 'map';
    dom.mapView.hidden = !isMap; dom.tasksView.hidden = ui.view !== 'tasks'; dom.routeView.hidden = ui.view !== 'route'; dom.docsView.hidden = ui.view !== 'docs';
    const m = cur();
    dom.titleBar.textContent = ui.view !== 'tasks' && m ? (m.title || m.root.text || '') : '';
    if (ui.view !== 'route' && rv.map) { rv.map.remove(); rv.map = null; rv.seq++; }
    if (isMap) renderMap(); else if (ui.view === 'tasks') renderTasks(); else if (ui.view === 'docs') renderDocs(); else renderRoute();
  }
  function updateToolbar() {
    const tools = dom.tools; tools.replaceChildren();
    const m = cur();
    if (ui.view !== 'map' || !m) return;
    const h = hist[m.id];
    tools.append(
      btnIcon('undo', 'Zpět (Cmd+Z)', undo, !(h && h.u.length)),
      btnIcon('redo', 'Znovu (Cmd+Shift+Z)', redo, !(h && h.r.length)),
      el('span', { class: 'tool-sep hide-narrow' }),
      el('button', { class: 'btn hide-narrow' + (ui.showNotes ? ' on' : ''), type: 'button', title: 'Zobrazit poznámky u položek',
        onclick: () => { ui.showNotes = !ui.showNotes; saveUi(); renderMap(); updateToolbar(); } }, icon('notes'), 'Poznámky'),
      el('button', { class: 'btn hide-narrow', type: 'button', title: 'Rozmístit větve automaticky', onclick: autoLayout }, icon('layout'), 'Uspořádat'),
      el('span', { class: 'tool-sep hide-narrow' }),
      btnIcon('minus', 'Oddálit', () => zoomBy(1 / 1.2)),
      el('button', { id: 'zoomLabel', type: 'button', title: 'Celá mapa', onclick: fitView, text: Math.round(cam().z * 100) + ' %' }),
      btnIcon('plus', 'Přiblížit', () => zoomBy(1.2)),
      btnIcon('fit', 'Celá mapa', fitView),
      el('span', { class: 'tool-sep' }),
      btnIcon('more', 'Další akce', e => openMapMenu(e.currentTarget)),
    );
  }
  function btnIcon(name, title, fn, disabled) {
    return el('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, disabled: !!disabled, onclick: fn }, icon(name));
  }

  // ---------------------------------------------------------------- rendering: map
  function cam() {
    const id = ui.currentId || '_';
    let c = ui.cams[id];
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) { c = ui.cams[id] = { x: 0, y: 0, z: 1, fresh: true }; }
    return c;
  }
  function applyCam() {
    const c = cam();
    dom.world.style.transform = 'translate(' + c.x + 'px,' + c.y + 'px) scale(' + c.z + ')';
    const zl = $('#zoomLabel'); if (zl) zl.textContent = Math.round(c.z * 100) + ' %';
    saveUiSoon();
  }

  function renderMap() {
    const m = cur();
    dom.nodes.replaceChildren(); dom.links.replaceChildren();
    if (!m) { lay = null; renderEmpty(); return; }
    dom.empty.hidden = true; dom.viewport.hidden = false;

    const head = el('div', { class: 'map-head' + (m.title ? '' : ' ph'), dataset: { kind: 'map' } },
      el('h1', { text: m.title || 'Název mapy' }), m.subtitle ? el('p', { text: m.subtitle }) : null);
    const center = buildCenter(m.root);
    const cards = m.root.children.map(c => ({ node: c, el: buildCard(c) }));
    // Karty vytažené z jiných karet (u položek s příznakem card), v pořadí rodič před potomkem.
    const subs = [];
    const collect = (node, top) => {
      if (node.collapsed) return;
      const rec = x => { for (const c of x.children) { if (c.card) { subs.push({ node: c, top, parentId: node.id, el: buildCard(c, top) }); collect(c, top); } else if (!c.collapsed) rec(c); } };
      rec(node);
    };
    for (const c of m.root.children) collect(c, c);
    const notes = m.notes.length ? el('div', { class: 'notes-bar' }, m.notes.map(n =>
      el('div', { class: 'note-row k-' + n.kind, dataset: { noteId: n.id } }, el('b', { text: NOTE_LABEL[n.kind] }), el('span', { text: n.text || '…' })))) : null;
    const source = m.source ? el('div', { class: 'source-line', dataset: { kind: 'source' }, text: m.source }) : null;

    dom.nodes.append(head, center, ...cards.map(c => c.el), ...subs.map(c => c.el));
    if (notes) dom.nodes.append(notes);
    if (source) dom.nodes.append(source);
    lay = layout(m, { head, center, cards, subs, notes, source });
    drawLinks(m);
    markSelection();
    const c = cam();
    if (c.fresh) { delete c.fresh; fitView(); } else applyCam();
  }

  function place(e, x, y) { e.style.left = x + 'px'; e.style.top = y + 'px'; }
  function layout(m, els) {
    const boxes = new Map();
    const cw = els.center.offsetWidth, ch = els.center.offsetHeight;
    const cx = -cw / 2, cy = -ch / 2;
    place(els.center, cx, cy); boxes.set(m.root.id, { x: cx, y: cy, w: cw, h: ch });

    const ks = els.cards;
    const n = ks.length, nLeft = Math.ceil(n / 2);
    const anyPos = ks.some(k => k.node.pos);
    const cols = { L: [], R: [] };
    ks.forEach((k, i) => {
      k.w = k.el.offsetWidth; k.h = k.el.offsetHeight;
      if (anyPos && k.node.pos) { k.x = k.node.pos.x; k.y = k.node.pos.y; k.done = true; }
      else if (!anyPos) cols[i < nLeft ? 'L' : 'R'].push(k);
    });
    const xL = cx - GAP_X - 320, xR = cx + cw + GAP_X;
    for (const side of ['L', 'R']) {
      const col = cols[side];
      const total = col.reduce((s, k) => s + k.h, 0) + GAP_Y * Math.max(0, col.length - 1);
      let y = -total / 2;
      for (const k of col) { k.x = side === 'L' ? xL : xR; k.y = y; y += k.h + GAP_Y; k.done = true; }
    }
    for (const k of ks) {
      if (k.done) continue;
      const placed = ks.filter(o => o.done);
      const left = placed.filter(o => o.x + o.w / 2 < 0), right = placed.filter(o => o.x + o.w / 2 >= 0);
      const side = left.length < right.length ? 'L' : 'R';
      const arr = side === 'L' ? left : right;
      k.x = side === 'L' ? xL : xR;
      k.y = arr.length ? Math.max(...arr.map(o => o.y + o.h)) + GAP_Y : -k.h / 2;
      k.done = true;
    }
    for (const k of ks) { place(k.el, k.x, k.y); boxes.set(k.node.id, { x: k.x, y: k.y, w: k.w, h: k.h }); }
    const colBottom = new Map();
    // Po vrstvách (nejdřív karty u hlavních větví) a v každé vrstvě shora dolů podle rodiče, aby každá stála u své.
    const subs = els.subs || [];
    const lvl = new Map();
    for (const s of subs) lvl.set(s.node.id, (lvl.get(s.parentId) || 0) + 1);
    const order = [];
    for (let L = 1, cnt = 0; cnt < subs.length && L < 30; L++) {
      const wave = subs.filter(s => lvl.get(s.node.id) === L); cnt += wave.length;
      wave.forEach((s, i) => { s.ord = i; });
      order.push(wave);
    }
    const placeSub = s => {
      const pb = boxes.get(s.parentId); if (!pb) return;
      s.w = s.el.offsetWidth; s.h = s.el.offsetHeight;
      const right = pb.x + pb.w / 2 >= 0;
      let x, y;
      if (s.node.pos) { x = pb.x + s.node.pos.x; y = pb.y + s.node.pos.y; }
      else {
        x = right ? pb.x + pb.w + GAP_X * 0.7 : pb.x - GAP_X * 0.7 - s.w;
        const key = (right ? 'R' : 'L') + Math.round(x / 40);
        y = colBottom.has(key) ? Math.max(pb.y, colBottom.get(key) + GAP_Y) : pb.y;
        colBottom.set(key, y + s.h);
      }
      place(s.el, x, y);
      boxes.set(s.node.id, { x, y, w: s.w, h: s.h, sub: true, parentId: s.parentId, color: s.top.color });
    };
    for (const wave of order) {
      wave.sort((a, b2) => ((boxes.get(a.parentId) || {}).y || 0) - ((boxes.get(b2.parentId) || {}).y || 0) || a.ord - b2.ord);
      wave.forEach(placeSub);
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of boxes.values()) { minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
    const width = Math.max(maxX - minX, 560);
    if (els.notes) {
      els.notes.style.width = width + 'px';
      place(els.notes, minX, maxY + 36);
      maxY = maxY + 36 + els.notes.offsetHeight;
    }
    if (els.source) {
      els.source.style.width = width + 'px';
      place(els.source, minX, maxY + 18);
      maxY = maxY + 18 + els.source.offsetHeight;
    }
    els.head.style.width = Math.min(width, 900) + 'px';
    const hh = els.head.offsetHeight;
    place(els.head, minX, minY - hh - 40);
    minY = minY - hh - 40;
    maxX = Math.max(maxX, minX + width);
    return { boxes, bbox: { minX, minY, maxX, maxY } };
  }
  function drawLinks(m) {
    dom.links.replaceChildren();
    if (!lay) return;
    const c = lay.boxes.get(m.root.id);
    const ccx = c.x + c.w / 2, ccy = c.y + c.h / 2;
    for (const k of m.root.children) {
      const b = lay.boxes.get(k.id); if (!b) continue;
      const right = b.x + b.w / 2 >= ccx;
      const sx = right ? c.x + c.w : c.x;
      const ty = b.y + Math.min(26, b.h / 2);
      const sy = ccy + clamp((ty - ccy) * 0.15, -c.h / 2 + 14, c.h / 2 - 14);
      const ex = right ? b.x : b.x + b.w;
      const dx = (ex - sx) * 0.5;
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', 'M' + sx + ',' + sy + ' C' + (sx + dx) + ',' + sy + ' ' + (ex - dx) + ',' + ty + ' ' + ex + ',' + ty);
      p.setAttribute('stroke', (COLOR[k.color] || COLOR.slate).soft);
      dom.links.append(p);
    }
    for (const b of lay.boxes.values()) {
      if (!b.sub) continue;
      const pb = lay.boxes.get(b.parentId); if (!pb) continue;
      const right = b.x + b.w / 2 >= pb.x + pb.w / 2;
      const sx = right ? pb.x + pb.w : pb.x, sy = pb.y + Math.min(26, pb.h / 2);
      const ex = right ? b.x : b.x + b.w, ty = b.y + Math.min(26, b.h / 2);
      const dx = (ex - sx) * 0.5;
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', 'M' + sx + ',' + sy + ' C' + (sx + dx) + ',' + sy + ' ' + (ex - dx) + ',' + ty + ' ' + ex + ',' + ty);
      p.setAttribute('stroke', (COLOR[b.color] || COLOR.slate).soft);
      dom.links.append(p);
    }
  }
  function buildCenter(root) {
    return el('div', { class: 'center', dataset: { id: root.id } },
      el('div', { class: 'ctext', dataset: { textFor: root.id, ph: 'Hlavní téma' }, text: root.text }),
      root.note ? el('div', { class: 'cnote', text: root.note }) : null,
      el('button', { class: 'add-branch', type: 'button', dataset: { act: 'add-branch' } }, icon('plus'), 'Větev'));
  }
  function metaRow(n, today) {
    const parts = [];
    if (n.status) parts.push(el('span', null, el('i', { class: 'sdot s-' + n.status }), STATUS_LABEL[n.status]));
    if (n.cat) parts.push(el('span', { class: 'cat', text: n.cat }));
    if (n.place) parts.push(el('span', { class: 'place' }, icon('pin'), shortPlace(n.place)));
    if (filesOf(n).length) parts.push(el('span', { class: 'place', title: filesOf(n).map(f => f.name).join(', ') }, icon('clip'), filesLabel(filesOf(n).length)));
    const dl = docsForNode(cur(), n);
    if (dl.length) parts.push(el('span', { class: 'place', title: dl.map(d => d.title).join(', ') }, icon('file'), dl.length === 1 ? 'V podkladu' : 'V podkladech (' + dl.length + ')'));
    if (n.owner) parts.push(el('span', { text: n.owner }));
    if (n.due) parts.push(el('span', { class: isLate(n, today) ? 'late' : '', text: (isLate(n, today) ? 'Po termínu ' : 'Do ') + fmtDate(n.due) }));
    if (n.prio === 'high') parts.push(el('span', { class: 'hi', text: 'Vysoká priorita' }));
    return parts.length ? el('div', { class: 'meta' }, parts) : null;
  }
  function tagRow(n) { return n.tag ? el('div', { class: 'tag-row' }, el('span', { class: 'tag t-' + n.tag, text: TAG_LABEL[n.tag] })) : null; }
  function buildItems(children, depth, today) {
    const ul = el('ul', { class: 'items' });
    for (const n of children) {
      if (n.card) continue; // samostatná karta se kreslí vedle, napojená čárou
      const li = el('li', { class: 'item depth' + depth + (isClosed(n) ? ' done' : '') },
        el('div', { class: 'item-main', dataset: { id: n.id } },
          tagRow(n),
          el('div', { class: 'itext', dataset: { textFor: n.id, ph: 'Napište text' }, text: n.text }),
          ui.showNotes && n.note ? el('div', { class: 'inote', text: n.note }) : null,
          metaRow(n, today)));
      if (n.children.length && !n.collapsed) li.append(buildItems(n.children, depth + 1, today));
      else if (n.children.length && n.collapsed) li.firstChild.append(el('div', { class: 'meta' }, el('span', { text: '+ ' + n.children.length + ' skryté' })));
      ul.append(li);
    }
    return ul;
  }
  function buildCard(n, top) {
    const today = todayStr();
    const col = COLOR[(top || n).color] || COLOR.slate;
    let total = 0, done = 0;
    walk(n, (x, d) => { if (d > 0 && x.status && x.status !== 'drop') { total++; if (x.status === 'done') done++; } });
    const card = el('div', { class: 'card' + (n.card ? ' sub' : '') + (n.collapsed ? ' collapsed' : '') + (n.tag ? ' tagged' : ''), dataset: { id: n.id } },
      n.tag ? el('div', { class: 'card-tags' }, el('span', { class: 'tag t-' + n.tag, text: TAG_LABEL[n.tag] })) : null,
      el('div', { class: 'card-head' },
        el('div', { class: 'ttl', dataset: { textFor: n.id, ph: n.tag ? '' : n.card ? 'Název karty' : 'Název větve' }, text: n.text }),
        n.children.length ? el('button', { class: 'collapse-btn', type: 'button', title: n.collapsed ? 'Rozbalit' : 'Sbalit', dataset: { act: 'collapse' } }, icon('chevron')) : null),
      (ui.showNotes && n.note) || metaRow(n, today) ? el('div', { class: 'card-sub' }, ui.showNotes && n.note ? el('div', { class: 'inote', text: n.note }) : null, metaRow(n, today)) : null,
      total ? el('div', { class: 'progress' }, el('div', { class: 'bar' }, el('i', { style: { width: Math.round(done / total * 100) + '%' } })), done + ' z ' + total + ' hotovo') : null,
      n.children.some(c => !c.card) && !n.collapsed ? buildItems(n.children, 1, today) : null,
      el('div', { class: 'card-foot' },
        el('button', { class: 'add-item', type: 'button', dataset: { act: 'add-item' } }, icon('plus'), 'Položka'),
        el('button', { class: 'add-item add-sub', type: 'button', title: 'Nová karta napojená na tuhle', dataset: { act: 'add-subcard' } }, icon('plus'), 'Větev')));
    card.style.setProperty('--accent', col.hex);
    return card;
  }
  function markSelection() {
    for (const e of dom.nodes.querySelectorAll('.sel-node')) e.classList.remove('sel-node');
    if (!selected) return;
    let t = null;
    if (selected.kind === 'node') {
      t = dom.nodes.querySelector('[data-id="' + CSS.escape(selected.id) + '"]');
    } else if (selected.kind === 'note') t = dom.nodes.querySelector('[data-note-id="' + CSS.escape(selected.id) + '"]');
    else if (selected.kind === 'map') t = dom.nodes.querySelector('.map-head');
    else if (selected.kind === 'source') t = dom.nodes.querySelector('.source-line');
    if (t) t.classList.add('sel-node');
  }
  function renderEmpty() {
    dom.viewport.hidden = true; dom.empty.hidden = false;
    dom.empty.replaceChildren(el('div', { class: 'empty-inner' },
      el('h2', { text: liveMaps().length ? 'Vyberte mapu vlevo nebo založte novou' : 'Založte první mapu' }),
      el('p', { text: 'Začněte prázdnou mapou nebo šablonou. Vše se ukládá automaticky a synchronizuje mezi Macem a iPadem.' }),
      templateGrid()));
  }
  function templateGrid(after) {
    return el('div', { class: 'tpl-grid' }, TEMPLATES.map(t =>
      el('button', { class: 'tpl', type: 'button', onclick: () => { createMap(t); if (after) after(); } }, el('b', { text: t.name }), el('span', { text: t.desc }))));
  }
  function createMap(t) {
    const base = t.build();
    const m = normMap(Object.assign({ id: uid(), created: Date.now(), updated: Date.now(), source: '' }, base));
    ws.maps[m.id] = m; ws.order.unshift(m.id);
    ui.currentId = m.id; ui.view = 'map';
    selected = { kind: 'map' };
    commit({ noRender: true }); saveUi();
    renderAll();
    fitView(); // panel vpravo už je otevřený, mapu vejdeme do zbylého místa
    toast('Mapa založena. Klepnutím na libovolnou část ji upravíte.');
  }

  // ---------------------------------------------------------------- camera
  function zoomTo(px, py, z) {
    const c = cam(); const r = dom.viewport.getBoundingClientRect();
    const x = px - r.left, y = py - r.top;
    z = clamp(z, 0.15, 2.5);
    const wx = (x - c.x) / c.z, wy = (y - c.y) / c.z;
    c.z = z; c.x = x - wx * z; c.y = y - wy * z;
    applyCam();
  }
  function zoomBy(f) { const r = dom.viewport.getBoundingClientRect(); zoomTo(r.left + r.width / 2, r.top + r.height / 2, cam().z * f); }
  function fitView() {
    if (!lay) return;
    const c = cam(); const r = dom.viewport.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const b = lay.bbox; const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const z = clamp(Math.min((r.width - 64) / w, (r.height - 64) / h, 1.1), 0.15, 2.5);
    c.z = z; c.x = (r.width - w * z) / 2 - b.minX * z; c.y = (r.height - h * z) / 2 - b.minY * z;
    applyCam();
  }
  function centerOn(id) {
    if (!lay) return;
    const e = dom.nodes.querySelector('[data-id="' + CSS.escape(id) + '"]'); if (!e) return;
    const c = cam(); const vr = dom.viewport.getBoundingClientRect(); const er = e.getBoundingClientRect();
    c.x += (vr.left + vr.width / 2) - (er.left + er.width / 2);
    c.y += (vr.top + vr.height / 2) - (er.top + er.height / 2);
    applyCam();
  }
  function autoLayout() {
    change(m => { for (const k of m.root.children) k.pos = null; walk(m.root, n => { if (n.card) n.pos = null; }); });
    fitView();
  }

  // ---------------------------------------------------------------- pointer interaction
  const pointers = new Map();
  let gesture = null;
  let suppressClick = false;
  let lastTap = { id: null, t: 0 };

  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('button, input, textarea, select, .editing')) return;
    if (editing) finishEdit(true);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const c = cam();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: c.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, c0: { x: c.x, y: c.y } };
      return;
    }
    if (pointers.size > 2) return;
    const head = e.target.closest('.card-head, .card-tags');
    const card = head && head.closest('.card');
    if (card) gesture = { type: 'drag', id: card.dataset.id, el: card, sx: e.clientX, sy: e.clientY, moved: false, b0: Object.assign({}, lay.boxes.get(card.dataset.id)) };
    else gesture = { type: 'pan', sx: e.clientX, sy: e.clientY, c0: { x: c.x, y: c.y }, moved: false };
  }
  function onPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture) return;
    const c = cam();
    if (gesture.type === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const r = dom.viewport.getBoundingClientRect();
      const z = clamp(gesture.z0 * d / gesture.d0, 0.15, 2.5);
      const wx = (gesture.mx - r.left - gesture.c0.x) / gesture.z0, wy = (gesture.my - r.top - gesture.c0.y) / gesture.z0;
      c.z = z; c.x = mx - r.left - wx * z; c.y = my - r.top - wy * z;
      applyCam(); suppressClick = true;
      return;
    }
    const dx = e.clientX - gesture.sx, dy = e.clientY - gesture.sy;
    if (!gesture.moved && Math.hypot(dx, dy) < 5) return;
    gesture.moved = true; suppressClick = true;
    if (gesture.type === 'pan') {
      dom.viewport.classList.add('panning');
      c.x = gesture.c0.x + dx; c.y = gesture.c0.y + dy; applyCam();
    } else if (gesture.type === 'drag') {
      const b = lay.boxes.get(gesture.id);
      b.x = gesture.b0.x + dx / c.z; b.y = gesture.b0.y + dy / c.z;
      place(gesture.el, b.x, b.y);
      drawLinks(cur());
      // Karta puštěná na jinou kartu (nebo na střed) se k ní přepojí.
      const t = dropTargetAt(e.clientX, e.clientY, gesture.id);
      if (gesture.target !== t) {
        if (gesture.targetEl) gesture.targetEl.classList.remove('drop-target');
        gesture.target = t; gesture.targetEl = t ? dom.nodes.querySelector('.card[data-id="' + CSS.escape(t) + '"], .center[data-id="' + CSS.escape(t) + '"]') : null;
        if (gesture.targetEl) gesture.targetEl.classList.add('drop-target');
      }
    }
  }
  function onPointerUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    dom.viewport.classList.remove('panning');
    const g = gesture;
    if (pointers.size === 0) gesture = null;
    else if (g && g.type === 'pinch') gesture = null;
    if (g && g.targetEl) g.targetEl.classList.remove('drop-target');
    if (g && g.type === 'drag' && g.moved && g.target) { reparentCard(g.id, g.target); }
    else if (g && g.type === 'drag' && g.moved) {
      const boxes = lay.boxes;
      const gb = boxes.get(g.id);
      if (gb && gb.sub) {
        const pb = boxes.get(gb.parentId);
        if (pb) change(m => { const f = findNode(m.root, g.id); if (f) f.node.pos = { x: Math.round(gb.x - pb.x), y: Math.round(gb.y - pb.y) }; });
      } else change(m => { for (const k of m.root.children) { const b = boxes.get(k.id); if (b) k.pos = { x: Math.round(b.x), y: Math.round(b.y) }; } });
    }
    if (suppressClick) setTimeout(() => { suppressClick = false; }, 0);
  }
  function dropTargetAt(x, y, dragId) {
    const m = cur(); if (!m) return null;
    const f = findNode(m.root, dragId); if (!f) return null;
    for (const elx of document.elementsFromPoint(x, y)) {
      const host = elx.closest && elx.closest('.card, .center');
      if (!host || !dom.nodes.contains(host)) continue;
      const tid = host.dataset.id;
      if (tid === dragId) continue;
      if (tid === f.parent.id) return null; // už k ní patří
      if (findNode(f.node, tid)) return null; // nejde přepojit pod vlastní podkartu
      return tid;
    }
    return null;
  }
  // Přesune kartu (s vším, co pod ní je) pod jinou kartu; na střed mapy jako hlavní větev.
  function reparentCard(id, targetId) {
    const m = cur(); if (!m) return;
    const f = findNode(m.root, id); const t = findNode(m.root, targetId);
    if (!f || !t || f.depth === 0 || findNode(f.node, targetId) || f.parent.id === targetId) return;
    change(mm => {
      const g = findNode(mm.root, id); const tt = findNode(mm.root, targetId); if (!g || !tt) return;
      g.parent.children.splice(g.index, 1);
      const n = g.node; n.pos = null;
      if (tt.depth === 0) { n.card = false; if (!COLOR[n.color]) n.color = nextColor(mm); }
      else { n.card = true; tt.node.collapsed = false; }
      tt.node.children.push(n);
    });
    selected = { kind: 'node', id }; markSelection(); renderInspector();
    toast('Karta je napojená na „' + (t.depth === 0 ? 'střed mapy' : (t.node.text || TAG_LABEL[t.node.tag] || 'kartu bez názvu')) + '“.', 'Vrátit', undo);
  }
  function cardTargets(m, id) {
    // Karty, na které jde kartu napojit: střed, hlavní větve a vytažené karty (mimo ni samotnou a její podkarty).
    const f = findNode(m.root, id); const out = [{ id: m.root.id, label: 'Střed mapy (hlavní větev)' }];
    const rec = (n, depth, prefix) => {
      for (const c of n.children) {
        const isCard = depth === 0 || c.card;
        if (c.id === id) continue;
        if (isCard) {
          const label = prefix + (c.text || (c.tag ? TAG_LABEL[c.tag] : 'Bez názvu'));
          out.push({ id: c.id, label }); rec(c, depth + 1, prefix + '\u00a0\u00a0');
        } else rec(c, depth + 1, prefix);
      }
    };
    rec(m.root, 0, '');
    return out.filter(o => !(f && findNode(f.node, o.id)));
  }
  function cardParent(m, id) {
    // Nejbližší nadřazená karta (střed, hlavní větev nebo vytažená karta).
    const f = findNode(m.root, id); if (!f) return null;
    let x = f;
    while (x && x.parent) { const p = findNode(m.root, x.parent.id); if (!p) return null; if (p.depth <= 1 || p.node.card) return p.node.id; x = p; }
    return null;
  }
  function onCanvasClick(e) {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; return; }
    if (e.target.closest('.editing')) return;
    const act = e.target.closest('[data-act]');
    if (act) {
      const host = act.closest('[data-id]');
      const id = host && host.dataset.id;
      if (act.dataset.act === 'add-branch') addChild(cur().root.id);
      else if (act.dataset.act === 'add-item' && id) addChild(id);
      else if (act.dataset.act === 'add-subcard' && id) addChild(id, { card: true });
      else if (act.dataset.act === 'collapse' && id) change(m => { const f = findNode(m.root, id); if (f) f.node.collapsed = !f.node.collapsed; });
      return;
    }
    const noteEl = e.target.closest('[data-note-id]');
    if (noteEl) { select({ kind: 'note', id: noteEl.dataset.noteId }); return; }
    if (e.target.closest('.map-head')) { select({ kind: 'map' }); return; }
    if (e.target.closest('.source-line')) { select({ kind: 'source' }); return; }
    const host = e.target.closest('.item-main, .card, .center');
    if (!host) { select(null); return; }
    const id = host.dataset.id;
    const now = Date.now();
    const onText = e.target.closest('[data-text-for]');
    if (selected && selected.kind === 'node' && selected.id === id && lastTap.id === id && now - lastTap.t < 450 && onText) {
      startEdit(id); lastTap = { id: null, t: 0 }; return;
    }
    lastTap = { id, t: now };
    select({ kind: 'node', id });
  }
  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomTo(e.clientX, e.clientY, cam().z * Math.exp(-e.deltaY * 0.01));
    else { const c = cam(); c.x -= e.deltaX; c.y -= e.deltaY; applyCam(); }
  }
  let gestureZ0 = 1;
  function onGestureStart(e) { e.preventDefault(); gestureZ0 = cam().z; }
  function onGestureChange(e) {
    e.preventDefault();
    if (pointers.size >= 2) return; // iPad: řeší pointer pinch
    zoomTo(e.clientX, e.clientY, gestureZ0 * e.scale);
  }

  // ---------------------------------------------------------------- selection & inline edit
  function select(sel) {
    if (editing) finishEdit(true);
    selected = sel;
    markSelection();
    renderInspector();
  }
  function startEdit(id, isNew) {
    const t = dom.nodes.querySelector('[data-text-for="' + CSS.escape(id) + '"]');
    if (!t) return;
    editing = { id, el: t, isNew: !!isNew };
    try { t.contentEditable = 'plaintext-only'; } catch (e) { t.contentEditable = 'true'; }
    if (t.contentEditable !== 'plaintext-only') t.contentEditable = 'true';
    t.classList.add('editing');
    t.focus({ preventScroll: true });
    revealEditing(t);
    const r = document.createRange(); r.selectNodeContents(t);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    t.addEventListener('keydown', onEditKey);
    t.addEventListener('blur', onEditBlur);
  }
  // Safari při psaní posouvá skrytý posuvník plátna, aby viděl kurzor; to rozhodí celou mapu.
  // Posun proto vracíme na nulu a místo něj posuneme kameru.
  function revealEditing(t) {
    const vr = dom.viewport.getBoundingClientRect();
    const insp = dom.inspector && !dom.inspector.hidden ? dom.inspector.getBoundingClientRect() : null;
    const right = insp && insp.left > vr.left + 200 && insp.left < vr.right ? insp.left : vr.right;
    const r = t.getBoundingClientRect(); const pad = 40; const c = cam();
    let dx = 0, dy = 0;
    if (r.right > right - pad) dx = (right - pad) - r.right;
    if (r.left + dx < vr.left + pad) dx = (vr.left + pad) - r.left;
    if (r.bottom > vr.bottom - pad) dy = (vr.bottom - pad) - r.bottom;
    if (r.top + dy < vr.top + pad) dy = (vr.top + pad) - r.top;
    if (dx || dy) { c.x += dx; c.y += dy; applyCam(); }
  }
  function onViewportScroll() {
    const v = dom.viewport; const sx = v.scrollLeft, sy = v.scrollTop;
    if (!sx && !sy) return;
    v.scrollLeft = 0; v.scrollTop = 0;
    const c = cam(); c.x -= sx; c.y -= sy; applyCam();
  }
  function onEditKey(e) {
    if (e.isComposing) return;
    e.stopPropagation(); // globální zkratky nesmí na stejnou klávesu reagovat podruhé
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const id = editing.id; finishEdit(true); afterEditEnter(id); }
    else if (e.key === 'Tab') { e.preventDefault(); const id = editing.id; finishEdit(true); addChild(id); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
  }
  function afterEditEnter(id) {
    // Enter po psaní nové položky rovnou založí další na stejné úrovni (rychlé psaní seznamů).
    if (lastFinishedNew && lastFinishedNew === id) addSibling(id);
  }
  let lastFinishedNew = null;
  function onEditBlur() { if (editing) finishEdit(true); }
  function finishEdit(save) {
    if (!editing) return;
    const { id, el: t, isNew } = editing;
    editing = null;
    t.removeEventListener('keydown', onEditKey);
    t.removeEventListener('blur', onEditBlur);
    t.contentEditable = 'false'; t.removeAttribute('contenteditable');
    t.classList.remove('editing');
    const text = (t.innerText || t.textContent || '').replace(/\u00a0/g, ' ').replace(/\n+$/, '').trim().slice(0, 2000);
    const m = cur(); const f = m && findNode(m.root, id);
    lastFinishedNew = null;
    if (!f) { renderMain(); return; }
    if (isNew && (!text || !save) && f.depth > 0) {
      // nová prázdná položka se nevytváří
      const h = hist[m.id]; if (h && h.u.length) { h.u.pop(); }
      f.parent.children.splice(f.index, 1); m.updated = Date.now();
      selected = f.parent.id === m.root.id ? null : { kind: 'node', id: f.parent.id };
      commit(); renderInspector();
      return;
    }
    if (save && text !== f.node.text) {
      const oldText = f.node.text;
      change(mm => { const g = findNode(mm.root, id); if (g) g.node.text = text; }, { coalesce: isNew ? 'new:' + id : null });
      if (!isNew && oldText) setTimeout(() => offerDocRename(m.id, oldText, text), 0);
    } else if (pendingRender) renderAll();
    else renderMain();
    if (isNew && text) lastFinishedNew = id;
    renderInspector();
  }
  function addChild(parentId, extra) {
    let newId = null;
    change(m => {
      const f = findNode(m.root, parentId); if (!f) return;
      const n = newNode('', f.depth > 0 ? extra : null);
      if (f.depth === 0) n.color = nextColor(m); else n.cat = f.node.cat;
      f.node.children.push(n); f.node.collapsed = false; newId = n.id;
    }, { coalesce: 'new:x' + Date.now() });
    if (!newId) return;
    selected = { kind: 'node', id: newId };
    markSelection(); renderInspector();
    startEdit(newId, true);
  }
  function addSibling(id) {
    const m = cur(); const f = findNode(m.root, id);
    if (!f || f.depth === 0) { addChild(m.root.id); return; }
    let newId = null;
    change(mm => {
      const g = findNode(mm.root, id); if (!g) return;
      const n = newNode('');
      if (g.depth === 1) n.color = nextColor(mm);
      n.cat = g.node.cat;
      if (g.node.card) n.card = true;
      if (g.node.tag) n.tag = g.node.tag; // další položka v seznamu dostane stejný štítek
      g.parent.children.splice(g.index + 1, 0, n); newId = n.id;
    });
    if (!newId) return;
    selected = { kind: 'node', id: newId };
    markSelection(); renderInspector();
    startEdit(newId, true);
  }
  function deleteNode(id) {
    const m = cur(); const f = findNode(m.root, id);
    if (!f || f.depth === 0) return;
    const label = 'Smazáno' + (f.node.text ? ': „' + f.node.text.slice(0, 40) + '“' : '');
    change(mm => { const g = findNode(mm.root, id); if (g) g.parent.children.splice(g.index, 1); });
    selected = f.parent.id === m.root.id ? null : { kind: 'node', id: f.parent.id };
    markSelection(); renderInspector();
    toast(label, 'Vrátit', undo);
  }
  function moveNode(id, dir) {
    change(m => {
      const f = findNode(m.root, id); if (!f || f.depth === 0) return;
      const j = f.index + dir; if (j < 0 || j >= f.parent.children.length) return;
      const arr = f.parent.children; [arr[f.index], arr[j]] = [arr[j], arr[f.index]];
    });
    renderInspector();
  }
  function indentNode(id, dir) {
    change(m => {
      const f = findNode(m.root, id); if (!f || f.depth === 0) return;
      if (dir > 0) {
        if (f.index === 0) return;
        const prev = f.parent.children[f.index - 1];
        f.parent.children.splice(f.index, 1); prev.children.push(f.node); prev.collapsed = false;
      } else {
        if (f.depth < 2) return;
        const gp = findNode(m.root, f.parent.id);
        f.parent.children.splice(f.index, 1);
        gp.parent.children.splice(gp.index + 1, 0, f.node);
        if (gp.depth === 1 && !f.node.color) f.node.color = nextColor(m);
      }
    });
    renderInspector();
  }

  // ---------------------------------------------------------------- inspector
  function field(label, input) { return el('label', { class: 'field' }, el('span', { class: 'lbl', text: label }), input); }
  function owners() { return distinct('owner'); }
  function cats() { return distinct('cat'); }
  function distinct(k) {
    const s = new Set();
    for (const m of liveMaps()) walk(m.root, n => { if (n[k]) s.add(n[k]); });
    return [...s].sort((a, b) => a.localeCompare(b, 'cs'));
  }
  function renderInspector() {
    const p = dom.inspector;
    const m = cur();
    if (!selected || !m || ui.view !== 'map') { p.hidden = true; p.replaceChildren(); return; }
    const keepScroll = p.scrollTop;
    p.hidden = false; p.replaceChildren();
    const head = (title) => el('div', { class: 'insp-head' }, el('h3', { text: title }), btnIcon('close', 'Zavřít', () => select(null)));

    if (selected.kind === 'map') {
      p.append(head('Mapa'),
        field('Název', el('input', { type: 'text', value: m.title, maxlength: 300, oninput: e => change(mm => { mm.title = e.target.value; }, { coalesce: 'title' }) })),
        field('Podtitul', el('textarea', { value: m.subtitle, maxlength: 1000, oninput: e => change(mm => { mm.subtitle = e.target.value; }, { coalesce: 'subtitle' }) })),
        field('Zdroj nebo poznámka pod čarou', el('textarea', { value: m.source, maxlength: 1000, oninput: e => change(mm => { mm.source = e.target.value; }, { coalesce: 'source' }) })),
        el('div', { class: 'insp-actions' },
          el('button', { class: 'btn outline', type: 'button', onclick: () => addNote('verify') }, 'K ověření'),
          el('button', { class: 'btn outline', type: 'button', onclick: () => addNote('decide') }, 'K rozhodnutí'),
          el('button', { class: 'btn outline wide', type: 'button', onclick: () => addNote('info') }, 'Přidat poznámku')),
        el('div', { class: 'hint', text: 'Poznámky „k ověření“ a „k rozhodnutí“ se zobrazí jako pruh pod mapou.' }));
    } else if (selected.kind === 'source') {
      selected = { kind: 'map' }; renderInspector(); return;
    } else if (selected.kind === 'note') {
      const n = m.notes.find(x => x.id === selected.id);
      if (!n) { selected = null; p.hidden = true; return; }
      p.append(head('Poznámka k mapě'),
        el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'Typ' }), el('div', { class: 'seg' }, NOTE_KINDS.map(k =>
          el('button', { type: 'button', class: n.kind === k.v ? 'on' : '', onclick: () => { change(mm => { const x = mm.notes.find(y => y.id === n.id); if (x) x.kind = k.v; }); renderInspector(); } }, k.label)))),
        field('Text', el('textarea', { class: 'big', value: n.text, maxlength: 4000, oninput: e => change(mm => { const x = mm.notes.find(y => y.id === n.id); if (x) x.text = e.target.value; }, { coalesce: 'note:' + n.id }) })),
        el('div', { class: 'insp-actions' },
          el('button', { class: 'btn outline', type: 'button', onclick: () => moveNote(n.id, -1) }, icon('up'), 'Výš'),
          el('button', { class: 'btn outline', type: 'button', onclick: () => moveNote(n.id, 1) }, icon('down'), 'Níž'),
          el('button', { class: 'btn outline danger wide', type: 'button', onclick: () => { change(mm => { mm.notes = mm.notes.filter(y => y.id !== n.id); }); select(null); } }, icon('trash'), 'Smazat poznámku')));
    } else {
      const f = findNode(m.root, selected.id);
      if (!f) { selected = null; p.hidden = true; return; }
      const n = f.node, id = n.id;
      const set = (k, coalesce) => e => change(mm => { const g = findNode(mm.root, id); if (g) g.node[k] = e.target.value; }, { coalesce: coalesce ? k + ':' + id : null });
      const title = f.depth === 0 ? 'Střed mapy' : f.depth === 1 ? 'Větev' : n.card ? 'Karta' : 'Položka';
      p.append(head(title));
      if (f.depth >= 2) { // ať je vidět, ve které kartě položka je
        const path = []; let x = f; while (x && x.depth > 1) { x = findNode(m.root, x.parent.id); if (x) path.unshift(x.node.text || 'bez názvu'); }
        p.append(el('div', { class: 'insp-path', text: 'V kartě: ' + path.join(' › ') }));
      }
      let textAtFocus = n.text;
      p.append(field(f.depth === 0 ? 'Hlavní téma' : 'Text', el('textarea', { value: n.text, maxlength: 2000, oninput: set('text', true),
        onfocus: e => { textAtFocus = e.target.value; },
        onchange: e => { const nt = e.target.value.trim(); if (f.depth > 0 && textAtFocus && nt && nt !== textAtFocus) offerDocRename(m.id, textAtFocus, nt); textAtFocus = e.target.value; } })));
      p.append(field(f.depth === 0 ? 'Popis pod tématem' : 'Poznámka', el('textarea', { class: 'big', value: n.note, maxlength: 20000, oninput: set('note', true), placeholder: 'Podrobnosti, odkazy, souvislosti' })));
      if (f.depth > 0) {
        p.append(el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'Štítek' }), el('div', { class: 'seg' }, TAGS.map(t =>
          el('button', { type: 'button', class: (n.tag || '') === t.v ? 'on' : '', onclick: () => { change(mm => { const g = findNode(mm.root, id); if (g) g.node.tag = t.v; }); renderInspector(); } },
            t.v ? el('i', { class: 'tdot t-' + t.v }) : null, t.label)))));
        p.append(el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'Stav' }), el('div', { class: 'seg' }, STATUSES.map(s =>
          el('button', { type: 'button', class: n.status === s.v ? 'on' : '', onclick: () => { change(mm => { const g = findNode(mm.root, id); if (g) g.node.status = s.v; }); renderInspector(); } },
            s.v ? el('i', { class: 'sdot s-' + s.v }) : null, s.label)))));
        const dl = el('datalist', { id: 'ownersList' }, owners().map(o => el('option', { value: o })));
        p.append(el('div', { class: 'row2' },
          field('Odpovídá', el('input', { type: 'text', value: n.owner, maxlength: 80, list: 'ownersList', placeholder: 'Jméno', oninput: set('owner', true) })),
          field('Termín', el('input', { type: 'date', value: n.due, onchange: set('due') }))), dl);
        p.append(field('Kategorie (hra nebo projekt)', el('input', { type: 'text', value: n.cat, maxlength: 60, list: 'catsList', placeholder: 'Např. Jednorožec', oninput: set('cat', true) })),
          el('datalist', { id: 'catsList' }, cats().map(o => el('option', { value: o }))));
        p.append(field('Priorita', el('select', { onchange: set('prio') }, PRIOS.map(x => el('option', { value: x.v, selected: n.prio === x.v, text: x.label })))));
      }
      if (f.depth > 0) p.append(filesField(n));
      if (f.depth > 0) p.append(placeField(n));
      if (f.depth > 0) {
        const dl = docsForNode(m, n);
        if (dl.length) p.append(el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'V podkladech' }),
          el('div', { class: 'doc-links' }, dl.map(d => el('button', { class: 'btn outline wide', type: 'button', onclick: () => openDocAt(d.id, linkKey(n.text)) }, icon('file'), d.title)))));
      }
      if (f.depth === 1) {
        p.append(el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'Barva větve' }), el('div', { class: 'swatches' }, COLORS.map(c =>
          el('button', { type: 'button', class: 'swatch' + ((n.color || 'slate') === c.v ? ' on' : ''), title: c.label, 'aria-label': c.label, style: { background: c.hex },
            onclick: () => { change(mm => { const g = findNode(mm.root, id); if (g) g.node.color = c.v; }); renderInspector(); } })))));
      }
      if (f.depth === 1 || n.card) {
        const cur0 = cardParent(m, id);
        p.append(field('Napojit na', el('select', { onchange: e => { if (e.target.value && e.target.value !== cur0) reparentCard(id, e.target.value); } },
          cardTargets(m, id).map(o => el('option', { value: o.id, selected: o.id === cur0, text: o.label })))));
      }
      const acts = el('div', { class: 'insp-actions' });
      if (f.depth === 0) {
        acts.append(el('button', { class: 'btn outline wide', type: 'button', onclick: () => addChild(id) }, icon('plus'), 'Přidat větev'));
      } else {
        acts.append(
          el('button', { class: 'btn outline', type: 'button', onclick: () => addChild(id) }, icon('plus'), 'Podpoložka'),
          el('button', { class: 'btn outline', type: 'button', onclick: () => addSibling(id) }, icon('plus'), f.depth === 1 ? 'Další větev' : 'Další položka'),
          el('button', { class: 'btn outline', type: 'button', disabled: f.index === 0, onclick: () => moveNode(id, -1) }, icon('up'), 'Výš'),
          el('button', { class: 'btn outline', type: 'button', disabled: f.index === f.parent.children.length - 1, onclick: () => moveNode(id, 1) }, icon('down'), 'Níž'));
        if (f.depth >= 2) acts.append(el('button', { class: 'btn outline wide', type: 'button', onclick: () => { change(mm => { const g = findNode(mm.root, id); if (g) { g.node.card = !g.node.card; g.node.pos = null; } }); renderInspector(); } },
          n.card ? 'Vrátit zpátky do karty' : 'Vytáhnout jako samostatnou kartu'));
        if (f.depth >= 2) acts.append(el('button', { class: 'btn outline wide', type: 'button', onclick: () => indentNode(id, -1) }, 'Posunout o úroveň výš'));
        if (f.index > 0 && f.depth >= 1) acts.append(el('button', { class: 'btn outline wide', type: 'button', onclick: () => indentNode(id, 1) }, f.depth === 1 ? 'Vložit do předchozí větve' : 'Vložit pod předchozí'));
        acts.append(el('button', { class: 'btn outline danger wide', type: 'button', onclick: () => deleteNode(id) }, icon('trash'), f.depth === 1 ? 'Smazat větev' : 'Smazat položku'));
      }
      p.append(acts);
      p.append(el('div', { class: 'hint' },
        el('div', null, el('kbd', { text: 'Enter' }), ' další na stejné úrovni  ', el('kbd', { text: 'Tab' }), ' podpoložka'),
        el('div', null, el('kbd', { text: 'Mezerník' }), ' upravit text  ', el('kbd', { text: '⌫' }), ' smazat'),
        el('div', { text: 'Na iPadu text upravíte dvojím klepnutím nebo tady v panelu.' })));
    }
    p.scrollTop = keepScroll;
  }
  function addNote(kind) {
    let id = null;
    change(m => { const n = { id: uid(), kind, text: '' }; m.notes.push(n); id = n.id; });
    select({ kind: 'note', id });
    const ta = $('#inspector textarea'); if (ta) ta.focus();
  }
  function moveNote(id, dir) {
    change(m => { const i = m.notes.findIndex(n => n.id === id); const j = i + dir; if (i < 0 || j < 0 || j >= m.notes.length) return; [m.notes[i], m.notes[j]] = [m.notes[j], m.notes[i]]; });
  }

  // ---------------------------------------------------------------- tasks view
  function renderTasks() {
    const v = dom.tasksView; v.replaceChildren();
    const f = Object.assign({ scope: 'all', status: 'open', owner: '', cat: '', tag: '', q: '', only: 'tasks', kpi: '' }, ui.taskFilter);
    const today = todayStr(), week = addDays(today, 7);
    const rows = [];
    for (const m of liveMaps()) {
      if (f.scope === 'current' && m.id !== ui.currentId) continue;
      walk(m.root, (n, depth, parent) => {
        if (depth === 0) return;
        rows.push({ m, n, depth, path: pathOf(m, n.id) });
      });
    }
    const all = rows.filter(r => isTask(r.n));
    const kOpen = all.filter(r => !isClosed(r.n)).length;
    const kLate = all.filter(r => isLate(r.n, today)).length;
    const kWeek = all.filter(r => r.n.due && !isClosed(r.n) && r.n.due >= today && r.n.due <= week).length;
    const kDone = all.filter(r => r.n.status === 'done').length;
    const setF = patch => { ui.taskFilter = Object.assign({}, f, patch); saveUi(); renderTasks(); };
    const kpi = (k, n, l, cls) => el('button', { type: 'button', class: 'kpi' + (cls ? ' ' + cls : '') + (f.kpi === k ? ' on' : ''), onclick: () => setF({ kpi: f.kpi === k ? '' : k }) },
      el('div', { class: 'n', text: String(n) }), el('div', { class: 'l', text: l }));
    v.append(el('div', { class: 'kpis' },
      kpi('open', kOpen, 'Otevřené úkoly'), kpi('late', kLate, 'Po termínu', kLate ? 'late' : ''), kpi('week', kWeek, 'Termín do 7 dnů'), kpi('done', kDone, 'Hotovo')));

    const ownerList = owners();
    v.append(el('div', { class: 'filters' },
      el('input', { type: 'search', placeholder: 'Hledat v úkolech', value: f.q, oninput: e => { ui.taskFilter = Object.assign({}, f, { q: e.target.value }); saveUiSoon(); renderTaskTable(); } }),
      sel([['all', 'Všechny mapy'], ['current', 'Jen otevřená mapa']], f.scope, x => setF({ scope: x })),
      sel([['open', 'Neuzavřené'], ['all', 'Všechny stavy']].concat(STATUSES.filter(s => s.v).map(s => [s.v, s.label])), f.status, x => setF({ status: x })),
      sel([['', 'Všechny kategorie'], ['-', 'Bez kategorie']].concat(cats().map(o => [o, o])), f.cat, x => setF({ cat: x })),
      sel([['', 'Kdokoli']].concat(ownerList.map(o => [o, o])), f.owner, x => setF({ owner: x })),
      sel([['', 'Všechny štítky']].concat(TAGS.filter(t => t.v).map(t => [t.v, t.label])), f.tag || '', x => setF({ tag: x })),
      sel([['tasks', 'Jen úkoly (stav, osoba nebo termín)'], ['all', 'Všechny položky map']], f.only, x => setF({ only: x }))));
    const tableHost = el('div');
    v.append(tableHost);
    function renderTaskTable() {
      const ff = Object.assign({}, f, ui.taskFilter);
      const q = (ff.q || '').trim().toLowerCase();
      let list = (ff.only === 'all' ? rows : all).filter(r => {
        const n = r.n;
        if (ff.status === 'open' && isClosed(n)) return false;
        if (ff.status !== 'open' && ff.status !== 'all' && n.status !== ff.status) return false;
        if (ff.owner && n.owner !== ff.owner) return false;
        if (ff.tag && n.tag !== ff.tag) return false;
        if (ff.cat === '-' ? n.cat : (ff.cat && n.cat !== ff.cat)) return false;
        if (ff.kpi === 'open' && isClosed(n)) return false;
        if (ff.kpi === 'late' && !isLate(n, today)) return false;
        if (ff.kpi === 'week' && !(n.due && !isClosed(n) && n.due >= today && n.due <= week)) return false;
        if (ff.kpi === 'done' && n.status !== 'done') return false;
        if (q && !(n.text + ' ' + n.note + ' ' + n.owner + ' ' + n.cat + ' ' + r.path.join(' ')).toLowerCase().includes(q)) return false;
        return true;
      });
      list.sort((a, b) => (a.n.due || '9999') < (b.n.due || '9999') ? -1 : (a.n.due || '9999') > (b.n.due || '9999') ? 1 : PRIO_RANK[a.n.prio] - PRIO_RANK[b.n.prio]);
      tableHost.replaceChildren();
      if (!list.length) {
        tableHost.append(el('div', { class: 't-empty', text: all.length ? 'Žádné úkoly neodpovídají filtru.' : 'Zatím tu nejsou žádné úkoly. Položka se stane úkolem, jakmile jí v mapě nastavíte stav, odpovědnou osobu nebo termín.' }));
        return;
      }
      const tb = el('tbody');
      for (const r of list) {
        const n = r.n, mid = r.m.id, id = n.id;
        const upd = (k, val) => { change(mm => { const g = findNode(mm.root, id); if (g) g.node[k] = val; }, { noRender: true }, mid); renderTasks(); };
        tb.append(el('tr', { class: isClosed(n) ? 'done' : '' },
          el('td', null, el('div', { class: 't-text', text: n.text || 'Bez textu', onclick: () => openMap(mid, id) }), el('div', { class: 't-path', text: r.path.join(' › ') })),
          el('td', null, el('input', { type: 'text', value: n.cat, list: 'catsAll', maxlength: 60, placeholder: '—', onchange: e => upd('cat', e.target.value.trim()) })),
          el('td', null, el('select', { onchange: e => upd('status', e.target.value) }, STATUSES.map(s => el('option', { value: s.v, selected: n.status === s.v, text: s.label })))),
          el('td', null, el('input', { type: 'text', value: n.owner, list: 'ownersAll', maxlength: 80, placeholder: '—', onchange: e => upd('owner', e.target.value.trim()) })),
          el('td', { class: isLate(n, today) ? 'late' : '' }, el('input', { type: 'date', value: n.due, onchange: e => upd('due', DATE_RE.test(e.target.value) ? e.target.value : '') })),
          el('td', null, el('select', { onchange: e => upd('prio', e.target.value) }, PRIOS.map(p => el('option', { value: p.v, selected: n.prio === p.v, text: p.label }))))));
      }
      tableHost.append(el('datalist', { id: 'ownersAll' }, ownerList.map(o => el('option', { value: o }))), el('datalist', { id: 'catsAll' }, cats().map(o => el('option', { value: o }))),
        el('table', { class: 'tasks' },
          el('thead', null, el('tr', null, el('th', { text: 'Úkol', style: { width: '38%' } }), el('th', { text: 'Kategorie' }), el('th', { text: 'Stav' }), el('th', { text: 'Odpovídá' }), el('th', { text: 'Termín' }), el('th', { text: 'Priorita' }))),
          tb));
    }
    renderTaskTable();
  }
  function sel(opts, value, onChange) {
    return el('select', { onchange: e => onChange(e.target.value) }, opts.map(([v, l]) => el('option', { value: v, selected: v === value, text: l })));
  }
  function pathOf(m, id) {
    const out = [m.title || m.root.text || 'Mapa'];
    const stack = [];
    (function rec(n) {
      if (n.id === id) return true;
      for (const c of n.children) { stack.push(c.text || '…'); if (rec(c)) return true; stack.pop(); }
      return false;
    })(m.root);
    stack.pop();
    return out.concat(stack);
  }

  // ---------------------------------------------------------------- places & route
  // Mapový podklad: OpenStreetMap (zesvětlený přes CSS). Hledání adres: Nominatim.
  // Pěší trasy: FOSSGIS OSRM (routing.openstreetmap.de). Vše bez klíče; dotazy posíláme jen
  // s původem stránky v hlavičce Referer (tajný klíč z adresy se neposílá).
  const GEO_URL = 'https://nominatim.openstreetmap.org/search';
  const ROUTE_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/';
  const REFERRER = 'strict-origin-when-cross-origin';
  let lastGeo = 0;
  // V mapových podkladech se některá místa jmenují jinak, než jak se jim běžně říká.
  const GEO_SYNONYMS = [[/planet[aá]ri(um|a)/i, 'hvězdárna'], [/observato[rř]/i, 'hvězdárna'], [/\bZ[SŠ]\b/, 'základní škola'], [/\bMŠ\b/, 'mateřská škola']];
  async function geocode(q, near) {
    let list = await geocodeOnce(q, near);
    if (!list.length) {
      let q2 = q; for (const [re, to] of GEO_SYNONYMS) q2 = q2.replace(re, to);
      if (q2 !== q) list = await geocodeOnce(q2, near);
    }
    return list;
  }
  async function geocodeOnce(q, near) {
    const wait = lastGeo + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastGeo = Date.now();
    const prm = { q, format: 'jsonv2', limit: '5', countrycodes: 'cz,sk', 'accept-language': 'cs' };
    if (near) prm.viewbox = [near.lng - 0.15, near.lat + 0.1, near.lng + 0.15, near.lat - 0.1].map(x => x.toFixed(4)).join(','); // přednost výsledkům poblíž ostatních zastávek
    const u = GEO_URL + '?' + new URLSearchParams(prm);
    const r = await fetch(u, { referrerPolicy: REFERRER });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const list = await r.json();
    return (Array.isArray(list) ? list : []).map(x => ({ lat: +x.lat, lng: +x.lon, name: str(x.display_name, 200) }))
      .filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  }
  function shortPlace(p) { return p && p.name ? p.name.split(',').slice(0, 2).join(',').trim() : ''; }
  // Když název začíná číslem („3. Radnice“), zastávka nese to číslo a trasa jde podle něj.
  const OWN_NUM_RE = /^\s*(\d{1,3})\s*[.)]\s+/;
  function ownNum(n) { const mt = String(n.text || '').match(OWN_NUM_RE); return mt ? +mt[1] : null; }
  function stopsOf(m) {
    const out = [];
    walk(m.root, (n, depth, parent) => { if (n.place) out.push({ n, depth, own: ownNum(n), i: out.length, title: n.text || (parent && parent !== m.root && parent.text ? 'Položka v „' + parent.text + '“' : 'Bez názvu') }); });
    out.sort((a, b) => (a.own == null ? 1e6 + a.i : a.own) - (b.own == null ? 1e6 + b.i : b.own));
    const used = new Set(out.filter(s => s.own != null).map(s => s.own));
    let next = 1;
    for (const s of out) {
      if (s.own != null) { s.label = String(s.own); continue; }
      while (used.has(next)) next++;
      s.label = String(next); used.add(next);
    }
    return out;
  }
  function stopNumber(m, id) { const s = stopsOf(m).find(x => x.n.id === id); return s ? s.label : ''; }

  const routeCache = new Map(Object.entries(loadJSON('mm-routes-v1', {})));
  function saveRouteCache() {
    const keys = [...routeCache.keys()];
    while (keys.length > 30) routeCache.delete(keys.shift());
    try { localStorage.setItem('mm-routes-v1', JSON.stringify(Object.fromEntries(routeCache))); } catch (e) { /* ignore */ }
  }
  async function walkingRoute(points) {
    const coords = points.map(p => p.lng.toFixed(6) + ',' + p.lat.toFixed(6)).join(';');
    if (routeCache.has(coords)) return routeCache.get(coords);
    const r = await fetch(ROUTE_URL + coords + '?overview=full&geometries=geojson&steps=false', { referrerPolicy: REFERRER });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (!d || d.code !== 'Ok' || !d.routes || !d.routes[0]) throw new Error('no route');
    const rt = d.routes[0];
    const res = { line: rt.geometry.coordinates.map(c => [c[1], c[0]]), dist: rt.distance, dur: rt.duration, legs: (rt.legs || []).map(l => l.distance) };
    routeCache.set(coords, res); saveRouteCache();
    return res;
  }
  function googleMapsUrl(stops) {
    const pts = stops.map(s => s.n.place.lat.toFixed(6) + ',' + s.n.place.lng.toFixed(6));
    const p = new URLSearchParams({ api: '1', origin: pts[0], destination: pts[pts.length - 1], travelmode: 'walking' });
    if (pts.length > 2) p.set('waypoints', pts.slice(1, -1).join('|'));
    return 'https://www.google.com/maps/dir/?' + p.toString();
  }
  function fmtKm(m) { return m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m / 10) * 10 + ' m'; }
  function fmtMin(s) { const min = Math.round(s / 60); return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min'; }

  let leafletReady = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (leafletReady) return leafletReady;
    leafletReady = new Promise((res, rej) => {
      document.head.append(el('link', { rel: 'stylesheet', href: 'vendor/leaflet/leaflet.css' }));
      const s = el('script', { src: 'vendor/leaflet/leaflet.js' });
      s.onload = () => res(); s.onerror = () => { leafletReady = null; rej(new Error('leaflet')); };
      document.head.append(s);
    });
    return leafletReady;
  }

  const rv = { map: null, layer: null, fitKey: '', placing: null, focus: null, seq: 0 };
  function renderRoute() {
    const v = dom.routeView;
    const m = cur();
    if (!m) { v.replaceChildren(el('div', { class: 't-empty', style: { padding: '24px' }, text: 'Nejdřív vyberte mapu vlevo.' })); rv.map = null; return; }
    const stops = stopsOf(m);
    const missing = m.root.children.filter(c => !c.place);
    const side = el('div', { class: 'route-side' });
    const stats = el('div', { class: 'route-stats', text: stops.length ? stops.length + ' zastávek' : '' });
    side.append(el('h2', { class: 'route-title', text: m.title || m.root.text || 'Trasa' }), stats);
    if (stops.length >= 2) {
      side.append(el('a', { class: 'btn primary block', href: googleMapsUrl(stops.slice(0, 11)), target: '_blank', rel: 'noopener noreferrer',
        onclick: () => { if (stops.length > 11) toast('Google Mapy přijmou nejvýš 11 zastávek, posílám prvních 11.'); } }, 'Otevřít trasu v Google Mapách'));
    }
    if (!stops.length) side.append(el('p', { class: 'route-help', text: 'Zatím tu nejsou žádná místa. Vyberte v mapě položku a v pravém panelu jí najděte místo, nebo ji umístěte níž ze seznamu „Bez místa“.' }));
    const ol = el('ol', { class: 'stops' });
    stops.forEach((s, i) => {
      ol.append(el('li', { class: 'stop', onclick: () => { if (rv.map) rv.map.setView([s.n.place.lat, s.n.place.lng], Math.max(rv.map.getZoom(), 17)); } },
        el('span', { class: 'num', text: s.label }),
        el('span', { class: 'body' }, el('b', { text: s.title }), el('span', { class: 'pl', text: shortPlace(s.n.place) }), el('span', { class: 'leg', dataset: { leg: String(i) } }))));
    });
    side.append(ol);
    if (missing.length) {
      side.append(el('h3', { class: 'route-sub', text: 'Větve bez místa' }));
      for (const n of missing) {
        const placing = rv.placing === n.id;
        side.append(el('div', { class: 'missing' + (placing ? ' on' : '') },
          el('span', { text: n.text || 'Bez názvu' }),
          el('button', { class: 'btn outline', type: 'button', onclick: () => { rv.placing = placing ? null : n.id; renderRoute(); if (!placing) toast('Klepněte do mapy na místo zastávky.'); } }, placing ? 'Zrušit' : 'Umístit')));
      }
    }
    side.append(el('p', { class: 'route-help', text: 'Zastávky jdou podle čísla na začátku názvu (1., 2., …), ostatní podle pořadí v mapě. Špendlík jde přetáhnout na přesné místo. Pěší trasa: OpenStreetMap.' }));
    const holder = el('div', { id: 'routeMap', class: rv.placing ? 'placing' : '' });
    v.replaceChildren(side, holder);

    const seq = ++rv.seq;
    loadLeaflet().then(() => {
      if (seq !== rv.seq || ui.view !== 'route') return;
      const L = window.L;
      if (rv.map) { rv.map.remove(); rv.map = null; }
      const map = L.map(holder, { zoomControl: true, attributionControl: true, tap: false });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, referrerPolicy: REFERRER,
        attribution: '© přispěvatelé OpenStreetMap',
      }).addTo(map);
      rv.map = map;
      map.invalidateSize();
      const layer = L.layerGroup().addTo(map); rv.layer = layer;
      const pts = stops.map(s => [s.n.place.lat, s.n.place.lng]);
      const key = m.id + ':' + pts.length;
      if (pts.length) map.fitBounds(L.latLngBounds(pts), { maxZoom: 17, padding: [40, 40] });
      else map.setView(rv.lastCenter || [49.8, 15.5], rv.lastCenter ? 15 : 7);
      if (rv.lastView && rv.fitKey === key) map.setView(rv.lastView.c, rv.lastView.z);
      rv.fitKey = key;
      map.on('moveend', () => { rv.lastView = { c: map.getCenter(), z: map.getZoom() }; });
      stops.forEach((s, i) => {
        const icon = L.divIcon({ className: 'stop-icon', html: s.label, iconSize: [28, 28], iconAnchor: [14, 14] });
        const mk = L.marker([s.n.place.lat, s.n.place.lng], { icon, draggable: true, keyboard: false }).addTo(layer);
        mk.bindTooltip(el('span', { text: s.own != null ? s.title : s.label + '. ' + s.title }), { direction: 'top', offset: [0, -14] });
        mk.on('dragend', () => {
          const ll = mk.getLatLng(); const id = s.n.id;
          change(mm => { const f = findNode(mm.root, id); if (f && f.node.place) { f.node.place.lat = +ll.lat.toFixed(6); f.node.place.lng = +ll.lng.toFixed(6); } });
        });
      });
      if (rv.focus) {
        const fs = stops.find(s => s.n.id === rv.focus); rv.focus = null;
        if (fs) {
          map.setView([fs.n.place.lat, fs.n.place.lng], 17);
          layer.eachLayer(l => { if (l.getLatLng && l.getLatLng().lat === fs.n.place.lat && l.getLatLng().lng === fs.n.place.lng && l.openTooltip) l.openTooltip(); });
        }
      }
      map.on('click', e => {
        if (!rv.placing) return;
        const id = rv.placing; rv.placing = null;
        rv.focus = id;
        change(mm => { const f = findNode(mm.root, id); if (f) f.node.place = { name: 'Vlastní bod na mapě', lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) }; });
        toast('Místo je uložené.');
      });
      if (pts.length >= 2) {
        stats.textContent = stops.length + ' zastávek · počítám pěší trasu…';
        walkingRoute(stops.map(s => s.n.place)).then(rt => {
          if (seq !== rv.seq) return;
          L.polyline(rt.line, { color: '#2563eb', weight: 4, opacity: 0.85, interactive: false }).addTo(layer);
          stats.textContent = stops.length + ' zastávek · ' + fmtKm(rt.dist) + ' · asi ' + fmtMin(rt.dur) + ' chůze';
          rt.legs.forEach((d, i) => { const e = v.querySelector('[data-leg="' + (i + 1) + '"]'); if (e) e.textContent = fmtKm(d) + ' od předchozí'; });
        }).catch(() => {
          if (seq !== rv.seq) return;
          L.polyline(pts, { color: '#2563eb', weight: 3, opacity: 0.7, dashArray: '6 8', interactive: false }).addTo(layer);
          stats.textContent = stops.length + ' zastávek · pěší trasu se nepodařilo spočítat, ukazuji přímé spojnice';
        });
      }
      setTimeout(() => map.invalidateSize(), 50);
    }).catch(() => { holder.replaceChildren(el('div', { class: 't-empty', style: { padding: '24px' }, text: 'Mapu se nepodařilo načíst. Zkontrolujte připojení k internetu.' })); });
  }

  // Pole „Místo“ v pravém panelu
  // ---------------------------------------------------------------- přílohy (obrázky, PDF, dokumenty)
  // Data souborů leží v samostatné tabulce mm_files; v mapě je u položky jen popis (id, název, typ, velikost).
  const MAX_FILE = 5000000;
  const fileUrls = new Map();
  function filesOf(n) { return Array.isArray(n.files) ? n.files : []; }
  function validFiles(a) {
    if (!Array.isArray(a)) return [];
    return a.slice(0, 30).filter(f => f && ID_RE.test(f.id) && FILE_TYPES[f.mime]).map(f => ({
      id: f.id, name: str(f.name, 200) || 'Příloha', mime: f.mime, size: Math.max(0, num(f.size)),
      w: Math.max(0, num(f.w)) || 0, h: Math.max(0, num(f.h)) || 0,
    }));
  }
  function isImg(f) { return /^image\//.test(f.mime); }
  function filesLabel(k) { return k === 1 ? '1 příloha' : k < 5 ? k + ' přílohy' : k + ' příloh'; }
  function fmtSize(b) { return b >= 1e6 ? (b / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' kB'; }
  function b64ToBlob(b64, mime) {
    const bin = atob(b64); const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: FILE_TYPES[mime] ? mime : 'application/octet-stream' });
  }
  function blobToB64(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
  }
  async function fileUrl(f) {
    if (fileUrls.has(f.id)) return fileUrls.get(f.id);
    let blob = null;
    const ck = new Request(location.origin + location.pathname.replace(/[^/]*$/, '') + '__files/' + f.id);
    try { const c = await caches.open('mapy-files'); const r = await c.match(ck); if (r) blob = await r.blob(); } catch (e) { /* bez cache */ }
    if (!blob) {
      const r = await rpc('mm_file_get', { p_key: key, p_id: f.id });
      if (!r || !r.b64) throw new Error('missing');
      blob = b64ToBlob(r.b64, f.mime);
      try { const c = await caches.open('mapy-files'); await c.put(ck, new Response(blob)); } catch (e) { /* bez cache */ }
    }
    if (blob.type !== f.mime) blob = new Blob([blob], { type: FILE_TYPES[f.mime] ? f.mime : 'application/octet-stream' });
    const u = URL.createObjectURL(blob); fileUrls.set(f.id, u); return u;
  }
  function loadImage(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
  // Fotky se zmenší (nejdelší strana 2400 px), aby se rychle nahrály a nezabíraly místo.
  async function prepareFile(file) {
    let mime = file.type;
    if (!FILE_TYPES[mime]) mime = EXT_TYPES[(file.name.split('.').pop() || '').toLowerCase()] || '';
    const isPhoto = /^image\//.test(file.type) || mime.startsWith('image/');
    if (!FILE_TYPES[mime] && !isPhoto) return { error: 'Tenhle typ souboru neumím uložit: ' + file.name + '. Jde obrázek, PDF, Word, Excel nebo PowerPoint.' };
    let blob = file, w = 0, h = 0;
    let name = file.name || 'priloha';
    if (isPhoto && mime !== 'image/gif') {
      const src = URL.createObjectURL(file);
      try {
        const img = await loadImage(src); w = img.naturalWidth; h = img.naturalHeight;
        const big = Math.max(w, h) > 2400;
        if (big || !FILE_TYPES[mime] || file.size > 1500000) {
          const k = big ? 2400 / Math.max(w, h) : 1; w = Math.round(w * k); h = Math.round(h * k);
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
          blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.86)); mime = 'image/jpeg';
          name = name.replace(/\.[^.]+$/, '') + '.jpg';
        }
      } catch (e) { if (!FILE_TYPES[mime]) return { error: 'Obrázek ' + file.name + ' se nepodařilo načíst.' }; }
      finally { URL.revokeObjectURL(src); }
    }
    if (!blob || blob.size > MAX_FILE) return { error: 'Soubor ' + file.name + ' je větší než 5 MB.' };
    return { blob, mime, name: name.slice(0, 200), w, h };
  }
  async function attachFiles(nodeId, list) {
    const files = [...(list || [])].slice(0, 10);
    if (!files.length) return;
    const mapId = ui.currentId;
    if (!meta.rev) { await push(); if (!meta.rev) { toast('Přílohu jde přidat, až se mapy uloží na server.'); return; } }
    toast(files.length === 1 ? 'Nahrávám přílohu…' : 'Nahrávám přílohy…');
    let ok = 0;
    for (const file of files) {
      const p = await prepareFile(file);
      if (p.error) { toast(p.error); continue; }
      const id = uid();
      let r = null;
      try { r = await rpc('mm_file_put', { p_key: key, p_id: id, p_name: p.name, p_mime: p.mime, p_b64: await blobToB64(p.blob) }); }
      catch (e) { toast(navigator.onLine ? 'Přílohu se nepodařilo nahrát.' : 'Přílohy jde nahrát jen s internetem.'); continue; }
      if (!r || !r.ok) {
        const why = { size: 'Soubor je větší než 5 MB.', type: 'Tenhle typ souboru neumím uložit.', full: 'Místo pro přílohy je plné. Smažte nějaké staré.', rate: 'Moc souborů najednou, zkuste to za minutu.' };
        toast(why[r && r.reason] || 'Přílohu se nepodařilo nahrát.'); continue;
      }
      fileUrls.set(id, URL.createObjectURL(p.blob));
      change(mm => { const g = findNode(mm.root, nodeId); if (g) g.node.files = filesOf(g.node).concat([{ id, name: p.name, mime: p.mime, size: p.blob.size, w: p.w, h: p.h }]); }, null, mapId);
      ok++;
    }
    if (ok) { toast(ok === 1 ? 'Příloha je uložená.' : 'Přílohy jsou uložené.'); renderInspector(); }
  }
  function removeFile(nodeId, fid) {
    change(mm => { const g = findNode(mm.root, nodeId); if (g) g.node.files = filesOf(g.node).filter(f => f.id !== fid); });
    renderInspector(); toast('Příloha je odebraná.', 'Vrátit', undo);
  }
  function fileThumb(f, onOpen) {
    const box = el('button', { class: 'att' + (isImg(f) ? ' img' : ''), type: 'button', title: f.name, onclick: onOpen });
    if (isImg(f)) {
      const im = el('img', { alt: f.name, loading: 'lazy' }); box.append(im);
      fileUrl(f).then(u => { im.src = u; }).catch(() => { box.classList.add('missing'); box.replaceChildren(icon('file'), el('span', { text: 'Nedostupné' })); });
    } else box.append(icon('file'), el('span', { class: 'att-ext', text: FILE_TYPES[f.mime].toUpperCase() }));
    box.append(el('span', { class: 'att-name', text: f.name }));
    return box;
  }
  function filesField(n) {
    const id = n.id; const list = filesOf(n);
    const inp = el('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,.pdf,.docx,.xlsx,.pptx', onchange: e => { attachFiles(id, e.target.files); e.target.value = ''; } });
    const box = el('div', { class: 'field att-field' }, el('span', { class: 'lbl', text: 'Přílohy' }),
      list.length ? el('div', { class: 'att-grid' }, list.map(f => fileThumb(f, () => openFile(id, f)))) : null,
      el('button', { class: 'btn outline wide', type: 'button', onclick: () => inp.click() }, icon('plus'), list.length ? 'Přidat další' : 'Přidat obrázek nebo soubor'), inp,
      list.length ? null : el('div', { class: 'hint', text: 'Sem můžete soubor i přetáhnout nebo vložit obrázek přes Cmd+V.' }));
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drop'); });
    box.addEventListener('dragleave', () => box.classList.remove('drop'));
    box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('drop'); attachFiles(id, e.dataTransfer.files); });
    return box;
  }
  async function saveFile(f) {
    try {
      const u = await fileUrl(f); const blob = await fetch(u).then(r => r.blob());
      const file = new File([blob], f.name, { type: f.mime });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && 'ontouchend' in document) { await navigator.share({ files: [file], title: f.name }); return; }
      const a = el('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove();
    } catch (e) { if (!(e && e.name === 'AbortError')) toast('Soubor se nepodařilo stáhnout.'); }
  }
  function openFile(nodeId, f) {
    if (!isImg(f) && f.mime !== 'application/pdf') { saveFile(f); return; }
    const view = el('div', { class: 'lb-body' }, el('div', { class: 'lb-wait', text: 'Načítám…' }));
    let close = () => {};
    const bar = el('div', { class: 'lb-bar' },
      el('div', { class: 'lb-title' }, el('b', { text: f.name }), el('span', { text: fmtSize(f.size) })),
      el('button', { class: 'btn outline', type: 'button', onclick: () => saveFile(f) }, icon('download'), 'Stáhnout'),
      el('button', { class: 'btn outline', type: 'button', onclick: () => fileUrl(f).then(u => window.open(u, '_blank', 'noopener')) }, 'Otevřít zvlášť'),
      el('button', { class: 'btn outline danger', type: 'button', onclick: () => {
        const c2 = openDialog('Odebrat přílohu?', el('div', { class: 'dlg-body' }, el('p', { text: '„' + f.name + '“ zmizí z položky. Hned potom to jde vrátit tlačítkem Vrátit.' })), [
          { label: 'Nechat' }, { label: 'Odebrat', danger: true, fn: () => { close(); removeFile(nodeId, f.id); } }]);
        return c2;
      } }, icon('trash'), 'Odebrat'),
      btnIcon('close', 'Zavřít', () => close()));
    const lb = el('div', { class: 'lightbox', onclick: e => { if (e.target === lb || e.target === view) close(); } }, bar, view);
    const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.modal')) close(); };
    close = () => { lb.remove(); document.removeEventListener('keydown', onKey); };
    document.body.append(lb); document.addEventListener('keydown', onKey);
    fileUrl(f).then(u => {
      view.replaceChildren(isImg(f) ? el('img', { src: u, alt: f.name }) : el('iframe', { src: u, title: f.name }));
    }).catch(() => view.replaceChildren(el('div', { class: 'lb-wait', text: 'Soubor není dostupný. Možná byl smazán, nebo chybí internet.' })));
  }
  // Úklid na serveru: smaže soubory, na které už žádná mapa neodkazuje (nejvýš jednou denně).
  async function filesGc() {
    try {
      if (!meta.rev || meta.dirty) return;
      const last = +localStorage.getItem('mm-files-gc') || 0;
      if (Date.now() - last < 864e5) return;
      const keep = [];
      for (const id of Object.keys(ws.maps)) { const m = ws.maps[id]; if (m && m.root) walk(m.root, n => { for (const f of filesOf(n)) keep.push(f.id); }); }
      if (keep.length > 2000) return;
      await rpc('mm_file_gc', { p_key: key, p_keep: keep });
      localStorage.setItem('mm-files-gc', String(Date.now()));
    } catch (e) { /* zkusí se příště */ }
  }
  function onPaste(e) {
    const files = e.clipboardData && e.clipboardData.files;
    if (!files || !files.length || editing || ui.view !== 'map' || !selected || selected.kind !== 'node') return;
    const m = cur(); const f = m && findNode(m.root, selected.id); if (!f || f.depth === 0) return;
    e.preventDefault(); attachFiles(f.node.id, files);
  }

  // Přepne na Trasu a ukáže zastávku na mapě (nebo čeká na klepnutí do mapy).
  function showOnRoute(id, placing) {
    if (editing) finishEdit(true);
    ui.view = 'route'; saveUi();
    rv.placing = placing ? id : null; rv.focus = placing ? null : id;
    renderMain(); renderInspector(); updateToolbar();
    if (placing) toast('Klepněte do mapy na místo, kam bod patří.');
  }
  function stopsCenter(m) {
    const st = stopsOf(m); if (!st.length) return null;
    return { lat: st.reduce((a, s) => a + s.n.place.lat, 0) / st.length, lng: st.reduce((a, s) => a + s.n.place.lng, 0) / st.length };
  }
  let geoAlt = null; // další nalezená místa k poslední položce, kdyby první nesedělo
  function setPlace(id, x) {
    change(mm => { const f = findNode(mm.root, id); if (f) f.node.place = { name: x.name, lat: +x.lat.toFixed(6), lng: +x.lng.toFixed(6) }; });
  }
  function placeField(n) {
    const id = n.id;
    const box = el('div', { class: 'field' }, el('span', { class: 'lbl', text: 'Místo na trase' }));
    if (n.place) {
      const m = cur();
      const alts = geoAlt && geoAlt.id === id ? geoAlt.list.filter(x => x.name !== n.place.name || x.lat !== n.place.lat) : [];
      if (alts.length) box.append(el('div', { class: 'geo-alt' }, el('div', { class: 'muted', text: 'Nesedí to? Vyberte jiné nalezené místo:' }),
        alts.map(x => el('button', { type: 'button', class: 'geo-hit', text: x.name, onclick: () => { setPlace(id, x); toast('Místo je změněné.'); showOnRoute(id); } }))));
      box.append(el('div', { class: 'place-box' },
        el('div', null, el('b', { text: 'Zastávka ' + stopNumber(m, id) }), el('div', { class: 'pl', text: n.place.name })),
        el('div', { class: 'place-acts' },
          el('button', { class: 'btn outline', type: 'button', onclick: () => showOnRoute(id) }, 'Ukázat na mapě'),
          el('button', { class: 'btn outline danger', type: 'button', onclick: () => { change(mm => { const f = findNode(mm.root, id); if (f) f.node.place = null; }); renderInspector(); } }, 'Odebrat'))));
      return box;
    }
    const input = el('input', { type: 'text', maxlength: 200, placeholder: 'Adresa nebo název místa' });
    const results = el('div', { class: 'geo-results' });
    const go = async () => {
      const q = input.value.trim(); if (q.length < 3) { toast('Napište adresu nebo název místa.'); return; }
      results.replaceChildren(el('div', { class: 'muted', text: 'Hledám…' }));
      try {
        const list = await geocode(q, stopsCenter(cur()));
        results.replaceChildren();
        if (!list.length) { results.append(el('div', { class: 'muted', text: 'Nic nenalezeno. Zkuste napsat ulici a město, nebo bod umístěte ručně tlačítkem níž.' })); return; }
        // Nejlepší výsledek se uloží hned; ostatní zůstanou v panelu na výběr.
        geoAlt = list.length > 1 ? { id, list } : null;
        setPlace(id, list[0]);
        toast(list.length > 1 ? 'Místo je uložené. Kdyby nesedělo, v panelu jsou další nalezená.' : 'Místo je uložené.');
        showOnRoute(id);
      } catch (e) { results.replaceChildren(el('div', { class: 'muted', text: 'Hledání se nepovedlo. Zkuste to za chvíli.' })); }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    box.append(el('div', { class: 'copy-row' }, input, el('button', { class: 'btn outline', type: 'button', onclick: go }, 'Najít')), results,
      el('button', { class: 'btn outline wide place-manual', type: 'button', onclick: () => showOnRoute(id, true) }, icon('pin'), 'Umístit ručně klepnutím do mapy'));
    return box;
  }

  // ---------------------------------------------------------------- podklady (dokumenty u mapy)
  const dv = { editing: false };
  // Propojení podle názvů: položka mapy <-> nadpis (#, ##, ###) v podkladu se stejným názvem.
  function linkKey(t) {
    return String(t || '').normalize('NFC').toLowerCase().replace(/\*\*/g, '')
      .replace(/[·•|:–—\-]+/g, ' ').replace(/[?!.,;„“”"'()]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const HEAD_RE = /^(#{1,3})\s+(.*)$/;
  function docHeadKeys(m) {
    const out = new Map();
    for (const d of docsOf(m)) {
      for (const line of String(d.text || '').split('\n')) {
        const mt = line.match(HEAD_RE); if (!mt) continue;
        const k = linkKey(mt[2]); if (k.length < 3) continue;
        if (!out.has(k)) out.set(k, []);
        if (!out.get(k).some(x => x.id === d.id)) out.get(k).push({ id: d.id, title: d.title || 'Bez názvu' });
      }
    }
    return out;
  }
  let linkCache = { m: null, upd: -1, keys: new Map() };
  function linkKeys(m) {
    if (!m) return new Map();
    if (linkCache.m !== m.id || linkCache.upd !== m.updated) linkCache = { m: m.id, upd: m.updated, keys: docHeadKeys(m) };
    return linkCache.keys;
  }
  function docsForNode(m, n) { const k = linkKey(n.text); return k.length >= 3 ? (linkKeys(m).get(k) || []) : []; }
  function nodeByKey(m, key) {
    let hit = null;
    walk(m.root, (x, d) => { if (!hit && d > 0 && linkKey(x.text) === key) hit = x; });
    return hit;
  }
  function openDocAt(docId, key) {
    if (editing) finishEdit(true);
    ui.view = 'docs'; ui.docId = docId; dv.editing = false; selected = null; saveUi();
    renderMain(); renderInspector(); updateToolbar();
    requestAnimationFrame(() => {
      const h = dom.docsView.querySelector('[data-k="' + CSS.escape(key) + '"]');
      if (h) { h.scrollIntoView({ block: 'start' }); h.classList.add('flash'); setTimeout(() => h.classList.remove('flash'), 1600); }
    });
  }
  function gotoNode(id) {
    ui.view = 'map'; saveUi();
    const m = cur(); const f = m && findNode(m.root, id);
    if (f) { let p = f.parent; let changed = false; while (p && p !== m.root) { if (p.collapsed) { p.collapsed = false; changed = true; } const g = findNode(m.root, p.id); p = g && g.parent; }
      if (changed) { m.updated = Date.now(); commit({ noRender: true }); } }
    selected = { kind: 'node', id };
    renderMain(); renderInspector(); updateToolbar(); markSelection();
  }
  // Po přejmenování položky nabídne stejnou změnu i v nadpisech podkladů.
  function offerDocRename(mapId, oldText, newText) {
    const m = ws.maps[mapId]; if (!m || m.purged) return;
    const oldKey = linkKey(oldText), newKey = linkKey(newText);
    if (oldKey.length < 3 || !newKey || oldKey === newKey) return;
    const docs = linkKeys(m).get(oldKey); if (!docs || !docs.length) return;
    const names = docs.map(d => '„' + d.title + '“').join(', ');
    openDialog('Přejmenovat i v podkladech?', el('div', { class: 'dlg-body' },
      el('p', { text: 'Tahle část má stejný nadpis i v podkladech: ' + names + '.' }),
      el('p', null, 'Původně: ', el('b', { text: oldText })), el('p', null, 'Nově: ', el('b', { text: newText }))), [
      { label: 'Nechat beze změny' },
      { label: 'Přejmenovat i tam', primary: true, fn: () => {
        change(mm => {
          for (const d of docsOf(mm)) {
            d.text = String(d.text || '').split('\n').map(line => {
              const mt = line.match(HEAD_RE);
              return mt && linkKey(mt[2]) === oldKey ? mt[1] + ' ' + newText : line;
            }).join('\n');
            d.updated = Date.now();
          }
        }, null, mapId);
        toast('Nadpis je přejmenovaný i v podkladech.');
      } },
    ]);
  }
  function docsOf(m) { return Array.isArray(m.docs) ? m.docs : []; }
  // Bezpečné vykreslení jednoduchého Markdownu: jen DOM uzly a textContent, žádné innerHTML.
  function mdInline(text) {
    const out = [];
    const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?"“”])/g;
    let last = 0, mt;
    while ((mt = re.exec(text))) {
      if (mt.index > last) out.push(text.slice(last, mt.index));
      if (mt[1] != null) out.push(el('strong', { text: mt[1] }));
      else {
        const href = mt[3] || mt[4];
        out.push(el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: mt[2] || href }));
      }
      last = re.lastIndex;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }
  function mdRender(src, deco) {
    const root = el('div', { class: 'doc-body' });
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    let list = null, para = [];
    const flush = () => {
      if (para.length) { root.append(el('p', null, mdInline(para.join(' ')))); para = []; }
    };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      let mt;
      if (!line.trim()) { flush(); list = null; continue; }
      if ((mt = line.match(/^(#{1,3})\s+(.*)$/))) {
        flush(); list = null;
        const h = el('h' + (mt[1].length + 1), { dataset: { k: linkKey(mt[2]) } }, mdInline(mt[2]));
        if (deco) { const x = deco(mt[2]); if (x) h.append(x); }
        root.append(h);
      } else if ((mt = line.match(/^>\s?(.*)$/))) {
        flush(); list = null;
        root.append(el('blockquote', null, mdInline(mt[1])));
      } else if ((mt = line.match(/^\s*[-*•]\s+(.*)$/))) {
        flush();
        if (!list) { list = el('ul'); root.append(list); }
        list.append(el('li', null, mdInline(mt[1])));
      } else if (/_{4,}/.test(line)) {
        flush(); list = null;
        root.append(el('p', { class: 'fill' }, mdInline(line.replace(/_{4,}/g, '\u2003'.repeat(3)).trim()), el('span', { class: 'fill-line' })));
      } else {
        list = null; para.push(line.trim());
      }
    }
    flush();
    return root;
  }
  function addDoc(title, text) {
    const m = cur(); if (!m) return;
    if (docsOf(m).length >= 40) { toast('U jedné mapy může být nejvýš 40 podkladů.'); return; }
    const d = { id: uid(), title: str(title, 200), text: str(text, 200000), updated: Date.now() };
    ui.docId = d.id; dv.editing = !text; saveUi();
    change(mm => { mm.docs = docsOf(mm).concat([d]); });
  }
  function importDocFiles(files) {
    const list = Array.from(files || []).slice(0, 10);
    let chain = Promise.resolve();
    for (const f of list) {
      chain = chain.then(() => {
        if (f.size > 400000) { toast('Soubor „' + f.name + '“ je moc velký (nejvýš 400 kB textu).'); return; }
        if (!/\.(txt|md|markdown|text)$/i.test(f.name) && !/^text\//.test(f.type)) { toast('Umím načíst textové soubory (.txt, .md). U Wordu nebo PDF text zkopírujte a vložte.'); return; }
        return f.text().then(t => {
          const lines = t.replace(/\r\n?/g, '\n').split('\n');
          // První řádek souboru je často název – použije se jako titulek a z textu se vynechá.
          const first = (lines[0] || '').replace(/^#+\s*/, '').trim();
          const useFirst = first && first.length <= 120;
          addDoc(useFirst ? first : f.name.replace(/\.[^.]+$/, ''), (useFirst ? lines.slice(1) : lines).join('\n').replace(/^\n+/, ''));
          dv.editing = false; renderMain();
        });
      });
    }
    chain.then(() => { if (list.length) toast(list.length === 1 ? 'Podklad je vložený.' : 'Podklady jsou vložené.'); });
  }
  function renderDocs() {
    const v = dom.docsView;
    const m = cur();
    if (!m) { v.replaceChildren(el('div', { class: 't-empty', style: { padding: '24px' }, text: 'Nejdřív vyberte mapu vlevo.' })); return; }
    // Při psaní se pohled nepřekresluje (synchronizace by jinak vzala kurzor).
    const ae = document.activeElement;
    if (dv.editing && ae && v.contains(ae) && ae.matches('.doc-text-in, .doc-title-in') && v.dataset.map === m.id) return;
    v.dataset.map = m.id;
    const docs = docsOf(m);
    let d = docs.find(x => x.id === ui.docId) || docs[0] || null;
    if (!d) dv.editing = false;
    const fileIn = el('input', { type: 'file', accept: '.txt,.md,.markdown,text/plain,text/markdown', multiple: true, hidden: true,
      onchange: e => { importDocFiles(e.target.files); e.target.value = ''; } });
    const side = el('div', { class: 'docs-side' },
      el('h2', { class: 'route-title', text: 'Podklady' }),
      el('div', { class: 'route-stats', text: m.title || '' }),
      el('div', { class: 'docs-acts' },
        el('button', { class: 'btn primary', type: 'button', onclick: () => addDoc('', '') }, 'Vložit text'),
        el('button', { class: 'btn outline', type: 'button', onclick: () => fileIn.click() }, 'Nahrát soubor'), fileIn));
    const ul = el('ul', { class: 'doc-list' });
    for (const x of docs) {
      ul.append(el('li', { class: 'doc-item' + (d && x.id === d.id ? ' on' : ''), onclick: () => { ui.docId = x.id; dv.editing = false; saveUi(); renderDocs(); } },
        icon('file'), el('span', { text: x.title || 'Bez názvu' })));
    }
    side.append(ul);
    if (!docs.length) side.append(el('p', { class: 'route-help', text: 'Sem patří texty k mapě: scénář, pracovní list, zadání, zápis. Text vložte, nebo nahrajte soubor .txt či .md. Nadpisy (##), tučné písmo (**) a odkazy se zobrazí hezky.' }));
    side.addEventListener('dragover', e => { e.preventDefault(); });
    side.addEventListener('drop', e => { e.preventDefault(); importDocFiles(e.dataTransfer.files); });

    const main = el('div', { class: 'docs-main' });
    if (d) {
      const docId = d.id;
      const upd = (fn, key) => change(mm => { const x = docsOf(mm).find(y => y.id === docId); if (x) { fn(x); x.updated = Date.now(); } }, { coalesce: key + docId, noRender: true });
      const bar = el('div', { class: 'doc-bar' });
      if (dv.editing) {
        bar.append(el('button', { class: 'btn primary', type: 'button', onclick: () => {
          dv.editing = false;
          const x = docsOf(m).find(y => y.id === docId);
          const first = x && !x.title.trim() && (x.text.split('\n').find(l => l.trim()) || '').replace(/^[#>*\-\s]+/, '').replace(/\*\*/g, '').trim();
          if (first) change(mm => { const y = docsOf(mm).find(z => z.id === docId); if (y) y.title = first.slice(0, 120); }); else renderDocs();
        } }, 'Hotovo'));
        main.append(bar,
          el('input', { class: 'doc-title-in', type: 'text', value: d.title, maxlength: 200, placeholder: 'Název podkladu', oninput: e => upd(x => { x.title = e.target.value; }, 'dt') }),
          el('textarea', { class: 'doc-text-in', value: d.text, maxlength: 200000, placeholder: 'Sem vložte nebo napište text…\n\n## Nadpis\n**tučně**\n- odrážka\n> citace', oninput: e => upd(x => { x.text = e.target.value; }, 'dx') }));
      } else {
        bar.append(
          el('button', { class: 'btn outline', type: 'button', onclick: () => { dv.editing = true; renderDocs(); const t = v.querySelector('.doc-text-in'); if (t) t.focus(); } }, 'Upravit'),
          el('button', { class: 'btn outline', type: 'button', onclick: () => {
            const txt = d.title + '\n\n' + d.text;
            (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast('Text je zkopírovaný.'), () => toast('Kopírování se nepovedlo.'));
          } }, 'Kopírovat'),
          el('button', { class: 'btn outline', type: 'button', onclick: () => printDoc() }, 'Tisk'),
          el('span', { class: 'grow' }),
          el('button', { class: 'btn outline danger', type: 'button', onclick: () => {
            if (!confirm('Smazat podklad „' + (d.title || 'Bez názvu') + '“? Vrátit jde jen krokem zpět (Cmd+Z).')) return;
            change(mm => { mm.docs = docsOf(mm).filter(y => y.id !== docId); });
          } }, 'Smazat'));
        const today = todayStr();
        const deco = t => {
          const k = linkKey(t); if (k.length < 3) return null;
          const n = nodeByKey(m, k); if (!n) return null;
          return el('button', { class: 'doc-link', type: 'button', title: 'Ukázat v mapě', onclick: () => gotoNode(n.id) },
            n.status ? el('i', { class: 'sdot s-' + n.status }) : null,
            n.status ? STATUS_LABEL[n.status] : 'V mapě',
            n.due ? el('span', { class: isLate(n, today) ? 'late' : '', text: ' · ' + (isLate(n, today) ? 'po termínu ' : 'do ') + fmtDate(n.due) }) : null,
            n.place ? el('span', { text: ' · na trase' }) : null);
        };
        main.append(bar, el('article', { class: 'doc-read' }, el('h1', { class: 'doc-h1', text: d.title || 'Bez názvu' }), mdRender(d.text, deco)));
      }
    } else {
      main.append(el('div', { class: 't-empty', style: { padding: '30px' }, text: 'Tato mapa zatím nemá žádné podklady.' }));
    }
    v.replaceChildren(side, main);
  }
  function printDoc() {
    document.body.classList.add('print-doc');
    const done = () => { document.body.classList.remove('print-doc'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1500); }, 60);
  }

  // ---------------------------------------------------------------- menus, dialogs, toast
  let openMenuEl = null;
  function closeMenu() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } }
  function openMenu(anchor, items) {
    closeMenu();
    const menu = el('div', { class: 'menu', role: 'menu' }, items.map(it => it === '-' ? el('hr') :
      el('button', { type: 'button', class: it.danger ? 'danger' : '', onclick: () => { closeMenu(); it.fn(); } }, it.icon ? icon(it.icon) : null, it.label)));
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    menu.style.top = (r.bottom + 6) + 'px';
    menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + 'px';
    openMenuEl = menu;
    setTimeout(() => document.addEventListener('pointerdown', function h(e) { if (!menu.contains(e.target)) { closeMenu(); } document.removeEventListener('pointerdown', h, true); }, true), 0);
  }
  function openMapMenu(anchor) {
    const m = cur(); if (!m) return;
    openMenu(anchor, [
      { label: 'Upravit název a podtitul', icon: 'notes', fn: () => select({ kind: 'map' }) },
      { label: 'Přidat poznámku k ověření', icon: 'plus', fn: () => addNote('verify') },
      '-',
      { label: 'Uložit jako PDF', icon: 'file', fn: exportPdf },
      { label: 'Stáhnout jako Markdown', icon: 'download', fn: () => exportMarkdown([m]) },
      { label: 'Duplikovat mapu', icon: 'copy', fn: duplicateMap },
      '-',
      { label: 'Přesunout do koše', icon: 'trash', danger: true, fn: trashMap },
    ]);
  }
  function openDialog(title, body, actions) {
    const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    const modal = el('div', { class: 'modal', onclick: e => { if (e.target === modal) close(); } },
      el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' },
        el('h2', { text: title }), body,
        el('div', { class: 'dialog-actions' }, (actions || [{ label: 'Hotovo', primary: true }]).map(a =>
          el('button', { type: 'button', class: 'btn ' + (a.primary ? 'primary' : a.danger ? 'outline danger' : 'outline'), onclick: () => { if (a.fn && a.fn() === false) return; close(); } }, a.label)))));
    document.body.append(modal);
    document.addEventListener('keydown', onKey);
    return close;
  }
  function toast(text, actLabel, actFn) {
    const t = el('div', { class: 'toast' }, el('span', { text }), actLabel ? el('button', { type: 'button', text: actLabel, onclick: () => { actFn(); t.remove(); } }) : null);
    dom.toast.append(t);
    setTimeout(() => t.remove(), actLabel ? 6000 : 3200);
  }

  function duplicateMap() {
    const m = cur(); if (!m) return;
    const copy = normMap(JSON.parse(JSON.stringify(Object.assign({}, m, { id: uid() }))));
    walk(copy.root, n => { n.id = uid(); });
    copy.title = (m.title || 'Mapa') + ' (kopie)'; copy.created = copy.updated = Date.now();
    ws.maps[copy.id] = copy; ws.order.splice(ws.order.indexOf(m.id) + 1, 0, copy.id);
    ui.currentId = copy.id; selected = null; commit({ noRender: true }); saveUi(); renderAll();
    toast('Mapa zkopírována.');
  }
  function trashMap() {
    const m = cur(); if (!m) return;
    m.deleted = Date.now(); m.updated = Date.now();
    const id = m.id;
    ui.currentId = (liveMaps()[0] || {}).id || null; selected = null;
    commit({ noRender: true }); saveUi(); renderAll();
    toast('Mapa je v koši.', 'Vrátit', () => restoreMap(id));
  }
  function restoreMap(id) {
    const m = ws.maps[id]; if (!m || m.purged) return;
    m.deleted = 0; m.updated = Date.now();
    ui.currentId = id; commit({ noRender: true }); saveUi(); renderAll();
  }
  function openTrash() {
    const del = ws.order.map(id => ws.maps[id]).filter(m => m && !m.purged && m.deleted);
    const body = el('div');
    const fill = () => {
      body.replaceChildren();
      const items = ws.order.map(id => ws.maps[id]).filter(m => m && !m.purged && m.deleted);
      if (!items.length) { body.append(el('p', { class: 'muted', text: 'Koš je prázdný.' })); return; }
      for (const m of items) {
        body.append(el('div', { class: 'trash-row' },
          el('span', { class: 't', text: m.title || m.root.text || 'Bez názvu' }),
          el('span', { class: 'muted', text: fmtWhen(m.deleted) }),
          el('button', { class: 'btn outline', type: 'button', onclick: () => { restoreMap(m.id); fill(); } }, 'Obnovit'),
          el('button', { class: 'btn outline danger', type: 'button', onclick: () => {
            if (!confirm('Smazat mapu „' + (m.title || 'Bez názvu') + '“ natrvalo? Tuto akci nelze vrátit.')) return;
            ws.maps[m.id] = { id: m.id, purged: true, updated: Date.now() };
            commit({ noRender: true }); fill();
          } }, 'Smazat natrvalo')));
      }
    };
    fill();
    openDialog('Koš', el('div', null, el('p', { class: 'muted', text: del.length ? 'Mapy v koši můžete obnovit, nebo smazat natrvalo.' : '' }), body));
  }
  function shareUrl() { return location.origin + location.pathname + '?k=' + encodeURIComponent(key); }
  function openLinkDialog() {
    const url = shareUrl();
    const input = el('input', { type: 'text', value: url, readonly: true, onfocus: e => e.target.select() });
    const joinInput = el('input', { type: 'text', placeholder: 'Vložte odkaz z druhého zařízení' });
    const body = el('div', null,
      el('p', { text: 'Tento soukromý odkaz otevře vaše mapy na dalším zařízení. Kdo ho zná, může mapy číst i upravovat, proto ho posílejte jen sobě, například přes AirDrop.' }),
      el('div', { class: 'copy-row' }, input,
        el('button', { class: 'btn outline', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Odkaz zkopírován.'); } catch (e) { input.select(); document.execCommand('copy'); toast('Odkaz zkopírován.'); } } }, icon('copy'), 'Kopírovat'),
        navigator.share ? el('button', { class: 'btn outline', type: 'button', onclick: () => navigator.share({ title: 'Mapy', url }).catch(() => {}) }, icon('share'), 'Sdílet') : null),
      el('p', { class: 'muted', text: 'Na iPadu: otevřete odkaz v Safari, klepněte na Sdílet a zvolte Přidat na plochu.' }),
      el('p', { class: 'muted', text: 'Na Macu: v Safari zvolte Soubor a Přidat do Docku.' }),
      el('p', { style: { marginTop: '18px' }, text: 'Máte už mapy na jiném zařízení? Vložte jeho odkaz. Mapy z tohoto zařízení se k nim přidají.' }),
      el('div', { class: 'copy-row' }, joinInput,
        el('button', { class: 'btn primary', type: 'button', onclick: () => {
          let k = null;
          try { k = new URL(joinInput.value.trim()).searchParams.get('k'); } catch (e) { k = joinInput.value.trim(); }
          if (!k || !KEY_RE.test(k)) { toast('Odkaz nevypadá správně.'); return; }
          if (k === key) { toast('To je odkaz tohoto zařízení.'); return; }
          location.href = location.pathname + '?k=' + encodeURIComponent(k);
        } }, 'Připojit')));
    openDialog('Propojit iPad a Mac', body);
  }
  function openBackup() {
    const file = el('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async e => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 8e6) { toast('Soubor je příliš velký.'); return; }
      try {
        const data = normWs(JSON.parse(await f.text()));
        const n = Object.keys(data.maps).length;
        if (!n) { toast('V souboru nejsou žádné mapy.'); return; }
        for (const id of Object.keys(data.maps)) data.maps[id].updated = Date.now();
        ws = mergeWs(ws, data);
        if (!cur()) ui.currentId = (liveMaps()[0] || {}).id || null;
        commit({ noRender: true }); renderAll();
        toast('Nahráno map: ' + n + '.');
      } catch (err) { toast('Soubor se nepodařilo načíst.'); }
    } });
    openDialog('Záloha a import', el('div', null,
      el('p', { text: 'Mapy se ukládají automaticky. Zálohu se hodí občas stáhnout pro jistotu.' }),
      el('div', { style: { display: 'grid', gap: '8px', marginTop: '12px' } },
        el('button', { class: 'btn outline', type: 'button', onclick: () => download('mapy-zaloha-' + todayStr() + '.json', JSON.stringify(ws, null, 1), 'application/json') }, icon('download'), 'Stáhnout zálohu všech map'),
        el('button', { class: 'btn outline', type: 'button', onclick: () => exportMarkdown(liveMaps()) }, icon('download'), 'Stáhnout všechny mapy jako Markdown'),
        el('button', { class: 'btn outline', type: 'button', onclick: () => file.click() }, icon('upload'), 'Nahrát zálohu ze souboru'), file)));
  }
  async function download(name, text, type) {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    try {
      const f = new File([blob], name, { type });
      if (navigator.canShare && navigator.canShare({ files: [f] }) && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
        await navigator.share({ files: [f], title: name }); return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function mapToMarkdown(m) {
    const lines = ['# ' + (m.title || m.root.text || 'Mapa')];
    if (m.subtitle) lines.push('', m.subtitle);
    lines.push('', '**' + (m.root.text || 'Hlavní téma') + '**');
    if (m.root.note) lines.push('', m.root.note);
    const metaTxt = n => {
      const p = [];
      if (n.status) p.push(STATUS_LABEL[n.status]);
      if (n.cat) p.push(n.cat);
      if (n.owner) p.push(n.owner);
      if (n.due) p.push('do ' + fmtDate(n.due));
      if (n.prio) p.push('priorita ' + PRIO_LABEL[n.prio].toLowerCase());
      return p.length ? ' _(' + p.join(', ') + ')_' : '';
    };
    for (const b of m.root.children) {
      lines.push('', '## ' + (b.text || 'Větev') + metaTxt(b));
      if (b.note) lines.push('', b.note);
      lines.push('');
      (function rec(list, d) {
        for (const n of list) {
          lines.push('  '.repeat(d) + '- ' + (n.status === 'done' ? '[x] ' : n.status === 'drop' ? '[-] ' : n.status ? '[ ] ' : '') + (n.text || '…') + metaTxt(n));
          if (n.note) lines.push('  '.repeat(d + 1) + n.note.replace(/\n/g, '\n' + '  '.repeat(d + 1)));
          rec(n.children, d + 1);
        }
      })(b.children, 0);
    }
    if (m.notes.length) { lines.push(''); for (const n of m.notes) lines.push('> **' + NOTE_LABEL[n.kind] + ':** ' + n.text); }
    if (m.source) lines.push('', '_' + m.source + '_');
    return lines.join('\n');
  }
  function exportMarkdown(maps) {
    if (!maps.length) return;
    const name = maps.length === 1 ? safeName(maps[0].title || 'mapa') + '.md' : 'mapy-' + todayStr() + '.md';
    download(name, maps.map(mapToMarkdown).join('\n\n---\n\n') + '\n', 'text/markdown');
  }
  function safeName(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'mapa'; }
  function exportPdf() {
    if (!lay) return;
    if (editing) finishEdit(true);
    const prevSel = selected; selected = null; markSelection();
    const W = 1047, H = 718; // A4 na šířku minus okraje, v CSS px
    const b = lay.bbox; const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const z = Math.min(W / w, H / h, 1.4);
    const saved = dom.world.style.transform;
    dom.world.style.transform = 'translate(' + ((W - w * z) / 2 - b.minX * z) + 'px,' + ((H - h * z) / 2 - b.minY * z) + 'px) scale(' + z + ')';
    const restore = () => { dom.world.style.transform = saved; selected = prevSel; markSelection(); window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    setTimeout(() => { window.print(); setTimeout(restore, 1500); }, 60);
  }

  // ---------------------------------------------------------------- sidebar (narrow screens)
  function openSidebar() { $('#app').classList.add('side-open'); $('#scrim').hidden = false; }
  function closeSidebar() { $('#app').classList.remove('side-open'); $('#scrim').hidden = true; }

  // ---------------------------------------------------------------- keyboard
  function onKey(e) {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (document.querySelector('.modal')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (typing) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.2); return; }
    if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); return; }
    if (mod && e.key === '0') { e.preventDefault(); fitView(); return; }
    if (mod && e.key.toLowerCase() === 'p' && ui.view === 'map') { e.preventDefault(); exportPdf(); return; }
    if (ui.view !== 'map' || !cur()) return;
    if (e.key === 'Escape') { select(null); return; }
    if (!selected || selected.kind !== 'node') return;
    const m = cur(); const f = findNode(m.root, selected.id); if (!f) return;
    if (e.key === 'Tab') { e.preventDefault(); if (e.shiftKey) indentNode(f.node.id, -1); else addChild(f.node.id); }
    else if (e.key === 'Enter') { e.preventDefault(); if (f.depth === 0) addChild(f.node.id); else addSibling(f.node.id); }
    else if (e.key === ' ' || e.key === 'F2') { e.preventDefault(); startEdit(f.node.id); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); deleteNode(f.node.id); }
    else if (e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); moveNode(f.node.id, -1); }
    else if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); moveNode(f.node.id, 1); }
    else if (e.key.startsWith('Arrow')) { e.preventDefault(); navigate(f, e.key); }
  }
  function navigate(f, k) {
    const m = cur(); let target = null;
    if (k === 'ArrowUp' && f.depth > 0) target = f.index > 0 ? f.parent.children[f.index - 1] : (f.depth > 1 ? f.parent : null);
    else if (k === 'ArrowDown' && f.depth > 0) target = f.node.children.length && !f.node.collapsed && f.depth > 0 ? f.node.children[0] : f.parent.children[f.index + 1];
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (f.depth === 0) target = m.root.children[k === 'ArrowLeft' ? 0 : Math.ceil(m.root.children.length / 2)] || m.root.children[0];
      else if (f.depth === 1 && lay) {
        const b = lay.boxes.get(f.node.id); const goingOut = (k === 'ArrowLeft') === (b.x + b.w / 2 < 0);
        target = goingOut ? f.node.children[0] : m.root;
      } else if (f.depth > 1) target = k === 'ArrowRight' ? f.node.children[0] : f.parent;
    }
    if (target) { select({ kind: 'node', id: target.id }); }
  }

  // ---------------------------------------------------------------- boot
  function boot() {
    dom.mapList = $('#mapList'); dom.search = $('#mapSearch'); dom.mapView = $('#mapView'); dom.tasksView = $('#tasksView'); dom.routeView = $('#routeView'); dom.docsView = $('#docsView');
    dom.viewport = $('#viewport'); dom.world = $('#world'); dom.nodes = $('#nodes'); dom.links = $('#links');
    dom.empty = $('#emptyState'); dom.inspector = $('#inspector'); dom.tools = $('#mapTools'); dom.titleBar = $('#titleBar'); dom.toast = $('#toast');

    $('#menuBtn').append(icon('menu'));
    $('#menuBtn').addEventListener('click', openSidebar);
    $('#scrim').addEventListener('click', closeSidebar);
    $('#newMapBtn').addEventListener('click', () => { closeSidebar(); const close = openDialog('Nová mapa', templateGrid(() => close()), [{ label: 'Zrušit' }]); });
    $('#linkBtn').addEventListener('click', () => { closeSidebar(); openLinkDialog(); });
    $('#backupBtn').addEventListener('click', () => { closeSidebar(); openBackup(); });
    $('#trashBtn').addEventListener('click', () => { closeSidebar(); openTrash(); });
    dom.search.addEventListener('input', renderSidebar);
    for (const t of document.querySelectorAll('.tab')) t.addEventListener('click', () => {
      if (editing) finishEdit(true);
      ui.view = t.dataset.view; saveUi(); renderMain(); renderInspector(); updateToolbar();
    });

    dom.viewport.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    dom.viewport.addEventListener('click', onCanvasClick);
    dom.viewport.addEventListener('wheel', onWheel, { passive: false });
    dom.viewport.addEventListener('scroll', onViewportScroll);
    dom.viewport.addEventListener('gesturestart', onGestureStart);
    dom.viewport.addEventListener('gesturechange', onGestureChange);
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => { if (lay && cam().z) applyCam(); });

    window.addEventListener('online', () => { if (meta.dirty) push(); else pull(); });
    window.addEventListener('offline', () => setSync('err', 'Offline, uloženo v zařízení'));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });
    window.addEventListener('focus', pull);
    setInterval(() => { if (document.visibilityState === 'visible' && !sync.pushing) pull(); }, 20000);
    window.addEventListener('storage', e => { if (e.key === LS.ws) { ws = normWs(loadJSON(LS.ws, null)); meta = Object.assign({ rev: 0, dirty: false }, loadJSON(LS.meta, {})); renderAllSafe(); } });

    if (!cur()) ui.currentId = (liveMaps()[0] || {}).id || null;
    for (const id of Object.keys(ui.cams)) if (ui.cams[id]) ui.cams[id].fresh = true; // po spuštění vždy celá mapa
    renderAll();
    setSync('busy', 'Načítám');
    pull().then(filesGc);

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
  function bootSafe() { boot(); window.__mapyBooted = true; }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootSafe); else bootSafe();
})();
