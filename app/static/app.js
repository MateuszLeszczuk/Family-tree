const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const FACT_LABELS = {
  given: 'Imię', surname: 'Nazwisko', maiden: 'Nazwisko panieńskie', birth_date: 'Data urodzenia', birth_place: 'Miejsce urodzenia',
  marriage_date: 'Data ślubu', marriage_place: 'Miejsce ślubu', death_date: 'Data śmierci', death_place: 'Miejsce śmierci',
  burial_date: 'Data pochówku', burial_place: 'Miejsce pochówku', father_name: 'Ojciec', mother_name: 'Matka',
};
const RELATION_NAMES = { father: 'ojca', mother: 'matkę', partner: 'partnera', child: 'dziecko', sibling: 'rodzeństwo' };

const state = { people: [], marriages: [], rootId: null, focusId: null, byId: new Map(), items: [], hasKey: false, scale: 1, tx: 0, ty: 0, openId: null };

const ICONS = {
  F: '<circle class="bg" cx="50" cy="50" r="50"/><path class="hair" d="M25 52c0-22 10-33 25-33s25 11 25 33c0 12 2 17 4 22H21c2-5 4-10 4-22z"/><path class="body" d="M16 100c2-20 16-29 34-29s32 9 34 29z"/><circle class="face" cx="50" cy="46" r="17"/>',
  M: '<circle class="bg" cx="50" cy="50" r="50"/><path class="body" d="M12 100c2-23 18-34 38-34s36 11 38 34z"/><circle class="face" cx="50" cy="43" r="18"/><path class="hair" d="M31 41c-1-15 8-23 19-23s20 8 19 23c-5-7-11-9-19-9s-14 2-19 9z"/>',
  C: '<circle class="bg" cx="50" cy="50" r="50"/><path class="body" d="M25 100c1-17 11-26 25-26s24 9 25 26z"/><circle class="face" cx="50" cy="50" r="23"/><path class="hair" d="M32 40c4-13 32-15 36 0-10-5-26-5-36 0z"/>',
  N: '<circle class="bg" cx="50" cy="50" r="50"/><path class="body" d="M14 100c2-23 17-35 36-35s34 12 36 35z"/><circle class="face" cx="50" cy="43" r="18"/>',
};
const icon = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const ring = lines => {
  if (!lines?.length) return '';
  const step = 100 / lines.length;
  return ` style="--ring:conic-gradient(${lines.map((l, i) => `var(--${l.toLowerCase()}) ${i * step}% ${(i + 1) * step}%`).join(',')})"`;
};

const iconKey = p => (p.age !== null && p.age !== undefined && p.age < 18) ? 'C' : (p.sex === 'F' ? 'F' : p.sex === 'M' ? 'M' : 'N');
const avatar = p => `<div class="avatar"${ring(p.lines)}>${p.profile_media_id
  ? `<img src="/media/${p.profile_media_id}/thumb" alt="">`
  : `<svg viewBox="0 0 100 100" aria-hidden="true">${ICONS[iconKey(p)]}</svg>`}</div>`;

function shownName(p) {
  const last = p.married || p.surname || '';
  const main = [p.given, last].filter(Boolean).join(' ') || 'Nieznana osoba';
  return p.maiden && p.maiden !== last ? `${main} (z d. ${p.maiden})` : main;
}
function lifeDates(p) {
  const y = (year, about) => year ? `${about ? 'ok. ' : ''}${year}` : '';
  const a = y(p.birth_year, p.birth_about), b = y(p.death_year, p.death_about);
  return a || b ? `${a || '?'}–${b}` : '';
}
function years(n) {
  const text = String(n).replace('.', ',');
  if (!Number.isInteger(n)) return `${text} roku`;
  if (n === 1) return '1 rok';
  const a = n % 10, b = n % 100;
  return `${text} ${a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? 'lata' : 'lat'}`;
}
function fullDate(rec, prefix = '') {
  const d = rec[prefix + 'day'], m = rec[prefix + 'month'], y = rec[prefix + 'year'];
  if (!d && !m && !y) return '';
  return [d, m ? MONTHS_GEN[m - 1] : '', y].filter(Boolean).join(' ');
}

async function api(url, options = {}) {
  if (options.json !== undefined) {
    options = { ...options, method: options.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.json) };
  }
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(typeof data.detail === 'string' ? data.detail : 'Coś poszło nie tak.');
    error.status = res.status;
    throw error;
  }
  return data;
}
let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
}
const guard = fn => async (...args) => { try { return await fn(...args); } catch (e) { toast(e.message); } };

function ask(text, yes, danger = true) {
  const box = $('#ask');
  $('#ask-text').textContent = text;
  $('#ask-yes').textContent = yes;
  $('#ask-yes').className = danger ? 'danger' : 'primary';
  box.returnValue = '';
  box.showModal();
  $('#ask-no').focus();
  return new Promise(done => { box.onclose = () => done(box.returnValue === 'yes'); });
}

async function reload({ recenter = false } = {}) {
  const data = await api('/api/tree');
  state.people = data.people;
  state.marriages = data.marriages;
  state.rootId = data.root_id;
  state.hasKey = data.has_key;
  state.byId = new Map(data.people.map(p => [p.id, p]));
  if (!state.byId.has(state.focusId)) { state.focusId = data.root_id; recenter = true; }
  renderTree();
  if (recenter) fitTree(0.6);
  if (!$('#view-stats').hidden) renderStats();
  if (!$('#view-calendar').hidden) renderCalendar();
}

function renderTree() {
  const empty = !state.people.length;
  $('#empty').hidden = !empty;
  $('#legend').hidden = $('#zoom').hidden = empty;
  $('#bands').innerHTML = '';
  renderFocusNote();
  const tiles = $('#tiles');
  tiles.innerHTML = '';
  $('#links').innerHTML = '';
  state.items = [];
  if (empty) return;
  const { items, edges } = buildLayout(state.people, state.marriages, state.focusId);
  state.items = items;
  const minX = Math.min(...items.map(i => i.x)), minY = Math.min(...items.map(i => i.y));
  const pad = 60, padLeft = 150;
  for (const it of items) { it.x += padLeft - minX; it.y += pad - minY; }
  const counts = new Map();
  items.forEach(i => counts.set(i.pid, (counts.get(i.pid) || 0) + 1));
  const drawn = new Set(items.map(i => i.pid));
  const fragment = document.createDocumentFragment();
  for (const it of items) fragment.append(tileNode(it, counts.get(it.pid), drawn));
  tiles.append(fragment);
  const width = Math.max(...items.map(i => i.x)) + TILE_W + pad, height = Math.max(...items.map(i => i.y)) + TILE_H + pad;
  const svg = $('#links');
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const lineOf = e => {
    const own = t => state.byId.get(t.pid).lines || [];
    const a = own(e.kind === 'couple' ? e.a : e.child), b = e.kind === 'couple' ? own(e.b) : a;
    return a.length === 1 && b.length === 1 && a[0] === b[0] ? a[0] : '';
  };
  svg.innerHTML = edges.map(e => [lineOf(e), edgePath(e)]).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([line, d]) => `<path class="${line && 'e-' + line}" d="${d}"/>`).join('');
  state.size = { width, height };
  const rows = new Map(items.map(i => [i.gen, i.y]));
  $('#bands').innerHTML = [...rows].map(([gen, y]) => `<div class="band ${gen % 2 ? 'odd' : ''} ${gen ? '' : 'current'}" data-y="${y}"><span>${generationName(gen)}</span></div>`).join('');
  applyTransform();
}

function generationName(gen) {
  const up = ['Rodzice', 'Dziadkowie', 'Pradziadkowie', 'Prapradziadkowie'], down = ['Dzieci', 'Wnuki', 'Prawnuki', 'Praprawnuki'];
  if (!gen) return esc(state.byId.get(state.focusId).given) || 'To pokolenie';
  return (gen < 0 ? up[-gen - 1] : down[gen - 1]) || `${Math.abs(gen)}. pokolenie ${gen < 0 ? 'wstecz' : 'w przód'}`;
}

function renderFocusNote() {
  const note = $('#focus-note'), p = state.byId.get(state.focusId);
  note.hidden = !p || state.focusId === state.rootId;
  if (note.hidden) return;
  note.innerHTML = `<span>Drzewo osoby: <b>${esc(shownName(p))}</b></span><button>Wróć do osoby głównej</button>`;
  note.querySelector('button').onclick = () => focusTree(state.rootId);
}

function edgePath(e) {
  const midY = t => t.y + TILE_H / 2;
  if (e.kind === 'couple') {
    const [l, r] = e.a.x < e.b.x ? [e.a, e.b] : [e.b, e.a];
    return `M${l.x + TILE_W} ${midY(l)}H${r.x}`;
  }
  const xs = e.parents.map(t => t.x + TILE_W / 2);
  const px = xs.reduce((a, b) => a + b, 0) / xs.length;
  const top = e.parents.length > 1 ? midY(e.parents[0]) : e.parents[0].y + TILE_H;
  const bus = e.child.y - 32, cx = e.child.x + TILE_W / 2, dx = cx - px;
  if (Math.abs(dx) < 1) return `M${px} ${top}V${e.child.y}`;
  const c = Math.min(14, Math.abs(dx) / 2), side = Math.sign(dx);
  return `M${px} ${top}V${bus - c}Q${px} ${bus} ${px + side * c} ${bus}H${cx - side * c}Q${cx} ${bus} ${cx} ${bus + c}V${e.child.y}`;
}

function tileNode(it, count, drawn) {
  const p = state.byId.get(it.pid);
  const el = document.createElement('div');
  const lines = p.lines || [];
  el.className = `tile ${p.tone === 'white' ? 'white' : ''} ${p.tone === 'root' ? 'root' : ''} ${lines.length === 1 ? 'single-' + lines[0] : ''} ${lines.length ? 'line' : ''} ${lines.map(l => 'has-' + l).join(' ')} ${state.openId === p.id ? 'selected' : ''}`;
  el.style.left = `${it.x}px`;
  el.style.top = `${it.y}px`;
  el.tabIndex = 0;
  el.dataset.pid = it.pid;
  const hiddenFamily = [p.father_id, p.mother_id, ...relativesOf(p.id)].some(x => x && !drawn.has(x));
  el.innerHTML = `
    ${avatar(p)}
    <div class="who"><div class="name">${esc(shownName(p))}</div><div class="dates">${esc(lifeDates(p))}</div></div>
    <div class="badges">
      ${count > 1 ? `<button class="badge same" title="Ta osoba występuje w drzewie ${count} razy" aria-label="Ta osoba występuje w drzewie ${count} razy">${icon('twin')}</button>` : ''}
      ${p.duplicates.length ? '<button class="badge dup" title="Możliwa ta sama osoba" aria-label="Możliwa ta sama osoba">?</button>' : ''}
      ${hiddenFamily ? `<button class="badge fam" title="Pokaż rodzinę tej osoby" aria-label="Pokaż rodzinę tej osoby">${icon('family')}</button>` : ''}
    </div>
    <button class="add-menu" aria-label="Dodaj krewnego">${icon('plus')}</button>`;
  el.addEventListener('click', e => {
    if (state.dragged) return;
    const target = e.target.closest('button');
    if (!target) return openPanel(p.id);
    e.stopPropagation();
    if (target.classList.contains('same')) showOccurrences(p.id);
    else if (target.classList.contains('dup')) showCompare(p.id, p.duplicates[0]);
    else if (target.classList.contains('fam')) focusTree(p.id);
    else addMenu(target, p.id);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) openPanel(p.id); });
  return el;
}
function relativesOf(id) {
  const out = [];
  for (const m of state.marriages) { if (m.a_id === id) out.push(m.b_id); if (m.b_id === id) out.push(m.a_id); }
  for (const p of state.people) if (p.father_id === id || p.mother_id === id) out.push(p.id);
  return out;
}
function focusTree(id) { state.focusId = id; renderTree(); centerOn(id); }

function applyTransform() {
  $('#canvas').style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
  $('#zoom-level').textContent = `${Math.round(state.scale * 100)}%`;
  const inset = (ROW_H - TILE_H) / 2;
  for (const band of $('#bands').children) {
    band.style.top = `${state.ty + (band.dataset.y - inset) * state.scale}px`;
    band.style.height = `${ROW_H * state.scale}px`;
  }
}
function fitTree(least = 0.15) {
  if (!state.items.length) return;
  const box = $('#viewport').getBoundingClientRect();
  const scale = Math.min(1, box.width / state.size.width, (box.height - 90) / state.size.height);
  if (scale < least) { state.scale = 1; return centerOn(state.focusId); }
  state.scale = Math.max(0.15, scale);
  state.tx = (box.width - state.size.width * state.scale) / 2;
  state.ty = (box.height - 70 - state.size.height * state.scale) / 2;
  applyTransform();
}
function revealTile(pid) {
  const it = state.items.find(i => i.pid === pid);
  const box = $('#viewport').getBoundingClientRect(), free = box.width - $('#panel').offsetWidth;
  if (!it || free < TILE_W * state.scale) return;
  const right = state.tx + (it.x + TILE_W) * state.scale + 24;
  if (right > free) { state.tx -= right - free; applyTransform(); }
}
function centerOn(pid, item) {
  const it = item || state.items.find(i => i.pid === pid);
  if (!it) return;
  const box = $('#viewport').getBoundingClientRect();
  state.tx = box.width / 2 - (it.x + TILE_W / 2) * state.scale;
  state.ty = box.height / 2 - (it.y + TILE_H / 2) * state.scale;
  applyTransform();
}
function zoomAt(factor, cx, cy) {
  const next = Math.min(2.5, Math.max(0.15, state.scale * factor));
  state.tx = cx - (cx - state.tx) * (next / state.scale);
  state.ty = cy - (cy - state.ty) * (next / state.scale);
  state.scale = next;
  applyTransform();
}
function initPanZoom() {
  const vp = $('#viewport');
  let start = null;
  vp.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    start = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty, moved: false, id: e.pointerId };
    state.dragged = false;
  });
  window.addEventListener('pointermove', e => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    start.moved = state.dragged = true;
    vp.classList.add('dragging');
    state.tx = start.tx + dx;
    state.ty = start.ty + dy;
    applyTransform();
  });
  window.addEventListener('pointerup', () => {
    start = null;
    vp.classList.remove('dragging');
    setTimeout(() => { state.dragged = false; });
  });
  vp.addEventListener('wheel', e => {
    e.preventDefault();
    const box = vp.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - box.left, e.clientY - box.top);
  }, { passive: false });
  const mid = () => { const b = vp.getBoundingClientRect(); return [b.width / 2, b.height / 2]; };
  $('#zoom-in').onclick = () => zoomAt(1.25, ...mid());
  $('#zoom-out').onclick = () => zoomAt(0.8, ...mid());
  $('#zoom-fit').onclick = () => fitTree();
  $('#zoom-center').onclick = () => { state.scale = 1; centerOn(state.focusId); };
}

function showOccurrences(pid) {
  const p = state.byId.get(pid);
  const places = state.items.filter(i => i.pid === pid);
  openModal(`<h3>${esc(shownName(p))} występuje ${places.length} razy</h3>
    <p>${esc((p.labels || []).join(', '))}</p>
    ${places.map((it, i) => `<div class="actions split"><span>${esc(it.via)}</span><button data-i="${i}">Przejdź</button></div>`).join('')}
    <div class="actions"><button id="m-close">Zamknij</button></div>`);
  $('#modal-box').querySelectorAll('[data-i]').forEach(b => { b.onclick = () => {
    closeModal();
    const item = places[+b.dataset.i];
    centerOn(pid, item);
    const node = [...document.querySelectorAll(`.tile[data-pid="${pid}"]`)].find(n => parseFloat(n.style.left) === item.x && parseFloat(n.style.top) === item.y);
    if (node) { node.classList.add('located'); setTimeout(() => node.classList.remove('located'), 2500); }
  }; });
  $('#m-close').onclick = closeModal;
}

function addMenu(button, pid) {
  document.querySelector('.menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'menu';
  const r = button.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, innerWidth - 170)}px`;
  menu.style.top = `${Math.min(r.bottom + 4, innerHeight - 200)}px`;
  const labels = { father: 'Dodaj ojca', mother: 'Dodaj matkę', partner: 'Dodaj partnera', child: 'Dodaj dziecko', sibling: 'Dodaj rodzeństwo' };
  menu.innerHTML = Object.entries(labels).map(([k, v]) => `<button data-k="${k}">${v}</button>`).join('');
  menu.onclick = e => { const k = e.target.dataset.k; if (k) { menu.remove(); openAdd(k, pid); } };
  document.body.append(menu);
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }));
}

let modalReturn = null;
function openModal(html, wide = false) {
  if ($('#modal').hidden) modalReturn = document.activeElement;
  const box = $('#modal-box');
  box.className = wide ? 'wide' : '';
  box.innerHTML = html;
  $('#modal').hidden = false;
  for (const el of document.querySelectorAll('header, main, #panel')) el.inert = true;
  const title = box.querySelector('h3');
  title.id = 'modal-title';
  box.setAttribute('aria-labelledby', 'modal-title');
  (box.querySelector('input:not([type=checkbox])') || box).focus();
}
function closeModal() {
  $('#modal').hidden = true;
  $('#modal-box').innerHTML = '';
  for (const el of document.querySelectorAll('header, main, #panel')) el.inert = false;
  if (modalReturn?.isConnected) modalReturn.focus();
}

function dateFields(prefix, rec = {}) {
  return `<div class="date-row">
    <label>Dzień<input type="number" min="1" max="31" name="${prefix}day" value="${esc(rec[prefix + 'day'])}"></label>
    <label>Miesiąc<select name="${prefix}month"><option value=""></option>${MONTHS.map((m, i) => `<option value="${i + 1}" ${rec[prefix + 'month'] === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>Rok<input type="number" min="1" max="2100" name="${prefix}year" value="${esc(rec[prefix + 'year'])}"></label>
    <label class="about"><input type="checkbox" name="${prefix}about" ${rec[prefix + 'about'] ? 'checked' : ''}>około</label>
  </div>`;
}
const placeField = (name, label, value) => `<label class="field">${label}<input name="${name}" value="${esc(value)}"></label>`;

function identityFields(p = {}) {
  const hide = p.sex === 'M' ? 'hidden' : '';
  return `<div class="two">
      <label class="field">Imię<input name="given" value="${esc(p.given)}"></label>
      <label class="field">Nazwisko rodowe<input name="surname" value="${esc(p.surname)}"></label>
    </div>
    <div class="two women" ${hide}>
      <label class="field">Nazwisko panieńskie<input name="maiden" value="${esc(p.maiden)}"></label>
      <label class="field">Nazwisko po mężu<input name="married" value="${esc(p.married)}"></label>
    </div>
    <label class="field">Płeć<select name="sex">
      <option value="" ${!p.sex ? 'selected' : ''}>nieznana</option>
      <option value="F" ${p.sex === 'F' ? 'selected' : ''}>kobieta</option>
      <option value="M" ${p.sex === 'M' ? 'selected' : ''}>mężczyzna</option>
    </select></label>`;
}
function eventFields(p = {}, marriages = '') {
  return `<fieldset><legend>Urodzenie</legend>${dateFields('birth_', p)}${placeField('birth_place', 'Miejsce urodzenia', p.birth_place)}</fieldset>
    ${marriages}
    <fieldset><legend>Śmierć</legend>${dateFields('death_', p)}${placeField('death_place', 'Miejsce śmierci', p.death_place)}</fieldset>
    <fieldset><legend>Pochówek</legend>${dateFields('burial_', p)}${placeField('burial_place', 'Miejsce pochówku', p.burial_place)}</fieldset>`;
}
function wireSex(root) {
  const select = root.querySelector('[name=sex]');
  select.onchange = () => { root.querySelector('.women').hidden = select.value === 'M'; };
}
function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.closest('[data-marriage]')) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

function openAdd(type, of) {
  const target = of ? state.byId.get(of) : null;
  const preset = { sex: type === 'father' ? 'M' : type === 'mother' ? 'F' : '' };
  const title = target ? `Dodaj ${RELATION_NAMES[type]}: ${shownName(target)}` : 'Dodaj osobę';
  const partners = type === 'child' ? relativesPartners(of) : [];
  openModal(`<h3>${esc(title)}</h3>
    ${target ? `<label class="field">Wybierz kogoś, kto już jest w drzewie<div class="search"><input id="existing" autocomplete="off" placeholder="Wpisz imię lub nazwisko…"><div id="existing-results" class="dropdown" hidden></div></div></label>` : ''}
    <form id="add-form">
      ${identityFields(preset)}
      ${partners.length ? `<label class="field">Drugi rodzic<select name="other_parent"><option value="">nieznany</option>${partners.map((x, i) => `<option value="${x.id}" ${i === 0 ? 'selected' : ''}>${esc(shownName(x))}</option>`).join('')}</select></label>` : ''}
      <fieldset><legend>Urodzenie</legend>${dateFields('birth_')}${placeField('birth_place', 'Miejsce urodzenia', '')}</fieldset>
      <fieldset><legend>Śmierć</legend>${dateFields('death_')}${placeField('death_place', 'Miejsce śmierci', '')}</fieldset>
      <div id="dup-warning"></div>
      <div class="actions"><button class="primary" type="submit">Zapisz</button><button type="button" id="m-close">Anuluj</button></div>
    </form>`);
  const form = $('#add-form');
  wireSex(form);
  $('#m-close').onclick = closeModal;
  let acknowledged = false;
  const save = guard(async () => {
    const data = formData(form);
    const otherParent = data.other_parent;
    delete data.other_parent;
    if (!data.given.trim() && !data.surname.trim()) return toast('Wpisz imię lub nazwisko.');
    if (!acknowledged) {
      const { matches } = await api('/api/check-duplicate', { json: data });
      if (matches.length) {
        acknowledged = true;
        $('#dup-warning').innerHTML = `<div class="warn">W drzewie jest już ktoś o takich danych:
          ${matches.map(m => `<div class="actions split"><span>${esc(m.name)}, ur. ${esc(m.birth_year)}</span>${target ? `<button type="button" data-use="${m.id}">Użyj tej osoby</button>` : ''}</div>`).join('')}
          Kliknij „Zapisz” jeszcze raz, by dodać nową osobę.</div>`;
        form.querySelectorAll('[data-use]').forEach(b => { b.onclick = () => linkExisting(type, of, +b.dataset.use); });
        return;
      }
    }
    const payload = { ...data };
    if (target) payload.relation = { type, of, other_parent: otherParent || null };
    const { id } = await api('/api/persons', { json: payload });
    closeModal();
    await reload();
    if (!state.focusId) state.focusId = id;
    if (state.openId) openPanel(state.openId);
    toast(state.items.some(i => i.pid === id) ? 'Dodano.' : 'Dodano. Osoba jest poza tym widokiem; znajdziesz ją w wyszukiwarce.');
  });
  form.onsubmit = e => { e.preventDefault(); save(); };
  if (target) searchBox($('#existing'), $('#existing-results'), p => linkExisting(type, of, p.id), of);
}
function relativesPartners(id) {
  return state.marriages.flatMap(m => m.a_id === id ? [m.b_id] : m.b_id === id ? [m.a_id] : []).map(x => state.byId.get(x)).filter(Boolean);
}
const linkExisting = guard(async (type, of, personId) => {
  await api('/api/link', { json: { type, of, person_id: personId } });
  closeModal();
  await reload();
  toast('Połączono.');
});

function searchBox(input, results, onPick, exclude) {
  const norm = s => (s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase();
  input.oninput = () => {
    const q = norm(input.value).trim();
    if (!q) { results.hidden = true; return; }
    const found = state.people.filter(p => p.id !== exclude && norm(shownName(p)).includes(q)).slice(0, 30);
    results.innerHTML = found.map(p => `<button type="button" data-id="${p.id}">${avatar(p)}<span>${esc(shownName(p))}<small>${esc([(p.labels || []).join(', '), lifeDates(p)].filter(Boolean).join(', '))}</small></span></button>`).join('') || '<button type="button" disabled>Brak wyników</button>';
    results.hidden = false;
  };
  input.onkeydown = e => {
    if (e.key === 'Enter' && !results.hidden) { e.preventDefault(); results.querySelector('[data-id]')?.click(); }
    if (e.key === 'ArrowDown' && !results.hidden) { e.preventDefault(); results.querySelector('[data-id]')?.focus(); }
    if (e.key === 'Escape' && !results.hidden) { e.stopPropagation(); results.hidden = true; }
  };
  results.onkeydown = e => {
    if (e.key === 'Escape') { e.stopPropagation(); results.hidden = true; input.focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    (document.activeElement[e.key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling'] || input).focus();
  };
  input.parentElement.addEventListener('focusout', e => { if (!input.parentElement.contains(e.relatedTarget)) results.hidden = true; });
  results.onmousedown = e => e.preventDefault();
  results.onclick = e => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    results.hidden = true;
    input.value = '';
    onPick(state.byId.get(+b.dataset.id));
  };
}

async function openPanel(pid, tab = 'profile') {
  const again = !$('#panel').hidden, samePerson = again && state.openId === pid;
  state.openId = pid;
  const p = state.byId.get(pid);
  const panel = $('#panel');
  const marriages = state.marriages.filter(m => m.a_id === pid || m.b_id === pid);
  const marriageHtml = marriages.length ? marriages.map(m => {
    const other = state.byId.get(m.a_id === pid ? m.b_id : m.a_id);
    return `<fieldset data-marriage="${m.id}"><legend>Ślub z: ${esc(shownName(other))}</legend>${dateFields('', m)}${placeField('place', 'Miejsce ślubu', m.place)}</fieldset>`;
  }).join('') : `<fieldset><legend>Ślub</legend><p class="gap">Brak danych. Dodaj partnera, aby wpisać datę i miejsce ślubu.</p></fieldset>`;
  const father = state.byId.get(p.father_id), mother = state.byId.get(p.mother_id);
  const partners = relativesPartners(pid);
  const children = state.people.filter(c => c.father_id === pid || c.mother_id === pid);
  const relLine = (label, person, type) => `<div class="person"><button data-open="${person.id}">${avatar(person)}<span>${esc(shownName(person))}<small>${[label, esc(lifeDates(person))].filter(Boolean).join(', ')}</small></span></button>
    ${type ? `<button class="icon" data-unlink="${type}" data-other="${person.id}" title="Odłącz" aria-label="Odłącz: ${esc(shownName(person))}">${icon('unlink')}</button>` : ''}</div>`;
  const alone = !father && !mother && !partners.length && !children.length;
  const when = (rec, prefix = '') => { const d = fullDate(rec, prefix); return d && `${rec[prefix + 'about'] ? 'ok. ' : ''}${d}`; };
  const moment = (kind, title, date, place) => date || place ? `<li class="${kind}"><b>${esc(title)}</b><div>${esc([date, place].filter(Boolean).join(', '))}</div></li>` : '';
  const life = [
    moment('birth', 'Urodzenie', when(p, 'birth_'), p.birth_place),
    ...marriages.map(m => moment('marriage', `Ślub: ${shownName(state.byId.get(m.a_id === pid ? m.b_id : m.a_id))}`, when(m), m.place)),
    moment('death', 'Śmierć', when(p, 'death_'), p.death_place),
    moment('death', 'Pochówek', when(p, 'burial_'), p.burial_place),
  ].join('');
  const kinds = [!father && ['father', 'Ojciec'], !mother && ['mother', 'Matka'], ['partner', 'Partner'], ['child', 'Dziecko'], ['sibling', 'Rodzeństwo']].filter(Boolean);
  panel.innerHTML = `
    <div class="panel-head">
      ${avatar(p)}
      <div><h2>${esc(shownName(p))}</h2><div class="kin">${esc((p.labels || []).join(', '))}</div>
      ${lifeDates(p) ? `<div class="note">${esc(lifeDates(p))}${p.age !== null ? `, ${years(p.age)}` : ''}</div>` : ''}</div>
      <button class="close icon" aria-label="Zamknij">${icon('close')}</button>
    </div>
    <div class="panel-tabs" role="tablist">
      <button role="tab" id="tab-profile" data-tab="profile" aria-controls="pane-profile">Profil</button>
      <button role="tab" id="tab-edit" data-tab="edit" aria-controls="person-form">Edycja danych</button>
    </div>
    <div class="panel-body" id="pane-profile" role="tabpanel" aria-labelledby="tab-profile">
      <section><h3 class="section-title">Życie</h3>
        ${life ? `<ol class="life">${life}</ol>` : '<p class="gap">Nie ma jeszcze dat ani miejsc.</p><button data-tab="edit">Uzupełnij dane</button>'}
      </section>
      <section><h3 class="section-title">Rodzina</h3>
        ${alone ? '<p class="gap">Ta osoba nie jest z nikim połączona.</p>' : ''}
        <div class="kinfolk">
          ${father ? relLine('Ojciec', father, 'parent') : ''}${mother ? relLine('Matka', mother, 'parent') : ''}
          ${partners.map(x => relLine('Partner', x, 'partner')).join('')}
          ${children.map(x => relLine('Dziecko', x)).join('')}
        </div>
        <div class="chips" role="group" aria-label="Dodaj krewnego">${kinds.map(([k, v]) => `<button data-add="${k}" aria-label="Dodaj: ${v}">${icon('plus')}${v}</button>`).join('')}</div>
        <details ${alone ? 'open' : ''}><summary>Połącz z osobą z drzewa</summary>
          <div class="two">
            <select id="link-type" aria-label="Rodzaj powiązania"><option value="father">jest ojcem…</option><option value="mother">jest matką…</option><option value="partner">jest partnerem…</option><option value="child">jest dzieckiem…</option></select>
            <div class="search"><input id="link-search" placeholder="Kogo?" autocomplete="off" aria-label="Wyszukaj osobę do połączenia"><div id="link-results" class="dropdown" hidden></div></div>
          </div>
        </details>
      </section>
      <section><h3 class="section-title">Zdjęcia i dokumenty</h3>
        <div id="gallery" class="gallery"></div>
        <button id="add-media" class="wide-button">${icon('plus')}Dodaj zdjęcie lub akt</button>
      </section>
      ${p.notes ? `<section><h3 class="section-title">Notatki</h3><p class="notes">${esc(p.notes)}</p></section>` : ''}
      <section class="actions">
        <button id="show-tree">Pokaż drzewo tej osoby</button>
        ${pid === state.rootId ? '' : '<button id="make-root">Ustaw jako osobę główną</button>'}
      </section>
    </div>
    <form class="panel-body" id="person-form" role="tabpanel" aria-labelledby="tab-edit">
      ${identityFields(p)}
      ${eventFields(p, marriageHtml)}
      <label class="field">Notatki<textarea name="notes" rows="4">${esc(p.notes)}</textarea></label>
      <div class="actions savebar">
        <button class="primary" type="submit">Zapisz</button>
        <button type="button" id="delete" class="danger">Usuń osobę</button>
      </div>
    </form>`;
  panel.classList.toggle('still', again);
  panel.hidden = false;
  const form = $('#person-form');
  wireSex(form);
  const showTab = name => {
    $('#pane-profile').hidden = name !== 'profile';
    form.hidden = name !== 'edit';
    panel.querySelectorAll('[role=tab]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === name));
  };
  showTab(tab);
  panel.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { showTab(b.dataset.tab); panel.scrollTop = 0; }; });
  panel.querySelectorAll('[data-add]').forEach(b => { b.onclick = () => openAdd(b.dataset.add, pid); });
  if (!samePerson) { panel.scrollTop = 0; panel.focus({ preventScroll: true }); }
  document.querySelectorAll('.tile').forEach(t => t.classList.toggle('selected', +t.dataset.pid === pid));
  revealTile(pid);
  panel.querySelector('.close').onclick = closePanel;
  form.onsubmit = guard(async e => {
    e.preventDefault();
    await api(`/api/persons/${pid}`, { method: 'PUT', json: formData(form) });
    for (const box of form.querySelectorAll('[data-marriage]')) {
      const rec = {};
      box.querySelectorAll('input, select').forEach(i => { rec[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      await api(`/api/marriages/${box.dataset.marriage}`, { method: 'PUT', json: rec });
    }
    await reload();
    openPanel(pid);
    toast('Zapisano.');
  });
  if ($('#make-root')) $('#make-root').onclick = guard(async () => {
    await api('/api/root', { json: { id: pid } });
    state.focusId = pid;
    await reload({ recenter: true });
    openPanel(pid);
  });
  $('#show-tree').onclick = () => { closePanel(); focusTree(pid); };
  $('#delete').onclick = guard(async () => {
    if (!await ask(`Usunąć: ${shownName(p)}? Razem z tą osobą znikną jej zdjęcia i akta.`, 'Usuń osobę')) return;
    await api(`/api/persons/${pid}`, { method: 'DELETE' });
    closePanel();
    await reload();
  });
  panel.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => openPanel(+b.dataset.open); });
  panel.querySelectorAll('[data-unlink]').forEach(b => { b.onclick = guard(async () => {
    const other = +b.dataset.other, parent = b.dataset.unlink === 'parent';
    await api('/api/unlink', { json: { type: b.dataset.unlink, a: pid, b: other } });
    await reload();
    openPanel(pid);
    if (!parent) toast('Odłączono.');
  }); });
  searchBox($('#link-search'), $('#link-results'), guard(async other => {
    const kind = $('#link-type').value;
    const map = { father: ['father', other.id, pid], mother: ['mother', other.id, pid], partner: ['partner', other.id, pid], child: ['child', other.id, pid] };
    const [type, of, personId] = map[kind];
    await api('/api/link', { json: { type, of, person_id: personId } });
    await reload();
    openPanel(pid);
  }), pid);
  $('#add-media').onclick = () => { const input = $('#file-media'); input.dataset.pid = pid; input.click(); };
  renderGallery(pid);
}
function closePanel() {
  const tile = document.querySelector('.tile.selected');
  const back = $('#panel').contains(document.activeElement);
  state.openId = null;
  $('#panel').hidden = true;
  document.querySelectorAll('.tile.selected').forEach(t => t.classList.remove('selected'));
  if (back) tile?.focus({ preventScroll: true });
}

async function renderGallery(pid) {
  const media = await api(`/api/persons/${pid}/media`);
  const p = state.byId.get(pid);
  const box = $('#gallery');
  if (!box) return;
  box.innerHTML = media.map(m => {
    const pdf = m.mime === 'application/pdf';
    return `<div class="media">
      <a class="thumb" href="/media/${m.id}" target="_blank" rel="noopener" title="${esc(m.filename)}">${pdf ? 'PDF' : `<img src="/media/${m.id}/thumb" alt="${esc(m.filename)}">`}</a>
      <div class="row">
        <button class="translate" data-act="translate" data-id="${m.id}">${m.translated ? 'Otwórz tłumaczenie' : 'Przetłumacz akt'}</button>
        ${!pdf ? `<button data-act="profile" data-id="${m.id}" ${p.profile_media_id === m.id ? 'disabled' : ''}>${p.profile_media_id === m.id ? 'Zdjęcie profilowe' : 'Ustaw jako profilowe'}</button>` : ''}
        <button class="danger" data-act="remove" data-id="${m.id}">Usuń</button>
      </div></div>`;
  }).join('');
  box.onclick = guard(async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = +b.dataset.id;
    if (b.dataset.act === 'translate') return openRecord(id);
    if (b.dataset.act === 'profile') await api(`/api/media/${id}/profile`, { method: 'POST' });
    if (b.dataset.act === 'remove') {
      if (!await ask('Usunąć ten plik razem z tłumaczeniem?', 'Usuń plik')) return;
      await api(`/api/media/${id}`, { method: 'DELETE' });
    }
    await reload();
    openPanel(pid);
  });
}

const highlight = text => esc(text).replace(/\[\?[^\]]*\]/g, m => `<mark>${m}</mark>`);

async function openRecord(mid) {
  const { media, transcript } = await api(`/api/media/${mid}/transcript`);
  const scan = media.mime === 'application/pdf'
    ? `<iframe src="/media/${mid}" title="${esc(media.filename)}"></iframe>`
    : `<img src="/media/${mid}" alt="${esc(media.filename)}">`;
  openModal(`<h3>Akt: ${esc(media.filename)}</h3>
    <div class="record">
      <div class="scan">${scan}</div>
      <div class="texts" id="record-texts"></div>
    </div>
    <div class="actions"><button id="m-close">Zamknij</button></div>`, true);
  $('#m-close').onclick = closeModal;
  const img = $('.scan img');
  if (img) img.onclick = () => img.classList.toggle('large');
  if (transcript) showTranscript(mid, media.person_id, transcript);
  else runTranslation(mid, media.person_id);
}

const runTranslation = guard(async (mid, pid, overwrite = false) => {
  const box = $('#record-texts');
  if (!state.hasKey) {
    box.innerHTML = '<p class="warn">Do odczytu akt potrzebny jest klucz API. Wklej go w Ustawieniach.</p><button id="go-settings" class="primary">Otwórz Ustawienia</button>';
    $('#go-settings').onclick = openSettings;
    return;
  }
  box.innerHTML = '<div class="spinner">Odczytuję rękopis. Dokładny odczyt trwa zwykle od kilkudziesięciu sekund do kilku minut.</div>';
  try {
    await api(`/api/media/${mid}/translate`, { json: { overwrite } });
  } catch (e) {
    if (e.status === 409 && await ask('Ten tekst był poprawiany ręcznie. Nowe tłumaczenie zastąpi Twoje poprawki.', 'Zastąp poprawki')) {
      return runTranslation(mid, pid, true);
    }
    const { transcript } = await api(`/api/media/${mid}/transcript`);
    if (transcript) showTranscript(mid, pid, transcript);
    else box.innerHTML = `<p class="error">${esc(e.message)}</p><button id="retry">Spróbuj ponownie</button>`;
    const retry = $('#retry');
    if (retry) retry.onclick = () => runTranslation(mid, pid);
    if (e.status !== 409) toast(e.message);
    return;
  }
  const { transcript } = await api(`/api/media/${mid}/transcript`);
  showTranscript(mid, pid, transcript);
  renderGallery(pid);
});

function showTranscript(mid, pid, t) {
  const facts = t.facts || [];
  $('#record-texts').innerHTML = `
    ${t.language ? `<p class="note">Język i pismo: ${esc(t.language)}${t.edited ? '; tekst poprawiony ręcznie' : ''}</p>` : ''}
    <p class="note"><mark>[? sugestia: …]</mark> oznacza fragment nieczytelny, odczytany przypuszczalnie.</p>
    <p class="section-title">Przekład na polski</p>
    <div class="editor" id="ed-polish" contenteditable="plaintext-only" role="textbox" aria-label="Przekład na polski" aria-multiline="true">${highlight(t.polish)}</div>
    <p class="section-title">Odczyt oryginału</p>
    <div class="editor" id="ed-original" contenteditable="plaintext-only" role="textbox" aria-label="Odczyt oryginału" aria-multiline="true">${highlight(t.original)}</div>
    <div class="note" id="save-state">Zmiany zapisują się automatycznie.</div>
    ${facts.length ? `<p class="section-title">Uzupełnij dane osoby</p>
      <div id="facts">${facts.map((f, i) => `<label class="fact"><input type="checkbox" data-i="${i}" ${f.is_guess ? '' : 'checked'}>
        <span>${esc(FACT_LABELS[f.field] || f.field)}: <b>${esc(f.value)}</b></span>${f.is_guess ? '<span class="tag">sugestia</span>' : ''}</label>`).join('')}</div>
      <div class="actions"><button id="apply" class="primary">Uzupełnij dane</button></div>` : ''}
    <div class="actions"><button id="again">Przetłumacz ponownie</button></div>`;
  let timer;
  const write = guard(async () => {
    await api(`/api/media/${mid}/transcript`, { method: 'PUT', json: { original: $('#ed-original').innerText, polish: $('#ed-polish').innerText } });
    $('#save-state').textContent = 'Zapisano.';
  });
  for (const ed of [$('#ed-polish'), $('#ed-original')]) {
    ed.oninput = () => { $('#save-state').textContent = 'Zapisuję…'; clearTimeout(timer); timer = setTimeout(write, 700); };
    ed.onblur = () => { const text = ed.innerText; ed.innerHTML = highlight(text); };
  }
  $('#again').onclick = () => runTranslation(mid, pid);
  const apply = $('#apply');
  if (apply) apply.onclick = guard(async () => {
    const items = [...document.querySelectorAll('#facts input:checked')].map(i => facts[+i.dataset.i]);
    if (!items.length) return toast('Zaznacz dane do wpisania.');
    const { done, skipped } = await api(`/api/media/${mid}/apply`, { json: { items } });
    await reload();
    if (state.openId) openPanel(state.openId);
    toast(skipped.length
      ? `Wpisano: ${done.length}. Pominięto: ${skipped.map(x => FACT_LABELS[x] || x).join(', ')} (pole już zajęte albo brak jednego małżeństwa).`
      : `Wpisano: ${done.length}.`);
  });
}

function showCompare(aId, bId) {
  const a = state.byId.get(aId), b = state.byId.get(bId);
  const col = p => `<div><b>${esc(shownName(p))}</b>
    <p class="note">Urodzenie: ${esc(fullDate(p, 'birth_') || 'brak')} ${esc(p.birth_place)}<br>
    Śmierć: ${esc(fullDate(p, 'death_') || 'brak')} ${esc(p.death_place)}<br>
    Rodzice: ${esc([state.byId.get(p.father_id), state.byId.get(p.mother_id)].filter(Boolean).map(shownName).join(', ') || 'brak')}<br>
    ${esc((p.labels || []).join(', '))}</p></div>`;
  openModal(`<h3>Czy to ta sama osoba?</h3><div class="two">${col(a)}${col(b)}</div>
    <div class="actions"><button class="primary" id="do-merge">Połącz</button><button id="not-same">To różne osoby</button><button id="m-close">Zamknij</button></div>`);
  $('#m-close').onclick = closeModal;
  $('#do-merge').onclick = guard(async () => {
    await api('/api/merge', { json: { keep: aId, drop: bId } });
    closeModal(); closePanel();
    await reload();
    toast('Połączono wpisy.');
  });
  $('#not-same').onclick = guard(async () => {
    await api('/api/not-duplicate', { json: { a: aId, b: bId } });
    closeModal();
    await reload();
  });
}

function openSettings() {
  openModal(`<h3>Ustawienia</h3>
    <p>Klucz API Claude służy do odczytu i tłumaczenia akt. Zostaje tylko na tym komputerze, w folderze <code>dane</code>, i nie trafia do kopii ZIP. Do Anthropic wysyłany jest tylko skan tłumaczonego aktu.</p>
    <p class="note">Stan: ${state.hasKey ? 'klucz zapisany' : 'brak klucza'}. Klucz założysz na console.anthropic.com.</p>
    <label class="field">Klucz API<input id="api-key" type="password" autocomplete="off" placeholder="${state.hasKey ? 'Wklej nowy, aby zastąpić' : 'sk-ant-…'}"></label>
    <div class="actions"><button class="primary" id="save-key">Zapisz</button>${state.hasKey ? '<button id="del-key" class="danger">Usuń klucz</button>' : ''}<button id="m-close">Zamknij</button></div>`);
  $('#m-close').onclick = closeModal;
  const send = guard(async key => { await api('/api/settings/key', { json: { key } }); await reload(); closeModal(); toast('Zapisano ustawienia.'); });
  $('#save-key').onclick = () => { const key = $('#api-key').value.trim(); if (key) send(key); else toast('Wklej klucz.'); };
  const del = $('#del-key');
  if (del) del.onclick = () => send('');
}

const gedcomChosen = guard(async file => {
  const body = new FormData();
  body.append('file', file);
  const info = await api('/api/gedcom/preview', { method: 'POST', body });
  openModal(`<h3>Import GEDCOM: ${esc(file.name)}</h3>
    <p>Osób: <b>${info.people}</b>, rodzin: <b>${info.families}</b>, możliwych duplikatów: <b>${info.duplicates}</b>.</p>
    ${info.existing ? `<p class="warn">W drzewie jest już ${info.existing} os. Dołączenie zachowa je i oznaczy duplikaty do sprawdzenia. „Nowe drzewo” skasuje obecne dane razem ze zdjęciami i aktami.</p>` : ''}
    <div class="actions"><button class="primary" id="g-merge">${info.existing ? 'Dołącz do drzewa' : 'Importuj'}</button>${info.existing ? '<button id="g-new" class="danger">Nowe drzewo</button>' : ''}<button id="m-close">Anuluj</button></div>`);
  $('#m-close').onclick = closeModal;
  const run = guard(async mode => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    const result = await api('/api/gedcom/import', { method: 'POST', body: form });
    closeModal(); closePanel();
    state.focusId = null;
    await reload({ recenter: true });
    toast(`Zaimportowano osób: ${result.people}.`);
  });
  $('#g-merge').onclick = () => run('merge');
  const fresh = $('#g-new');
  if (fresh) fresh.onclick = async () => { if (await ask('Skasować obecne drzewo razem ze zdjęciami i aktami?', 'Skasuj i importuj')) run('new'); };
});

async function renderStats() {
  const s = await api('/api/stats');
  const person = (id, text) => `<button class="link" data-open="${id}">${esc(text)}</button>`;
  const most = Math.max(s.women.value || 0, s.men.value || 0, 1);
  const avg = (title, a) => `<div class="average"><span>${title}</span><div class="track">${a.value ? `<div class="fill" style="width:${a.value / most * 68}%"></div>` : ''}<strong>${a.value ? years(a.value) : 'Brak danych'}</strong></div><div class="note">Liczba osób: ${a.count}</div></div>`;
  const rank = (list, value, name, from, to) => list.length ? `<ol class="rank">${list.map((x, i) => `<li><span>${i + 1}.</span><div>${name(x)}<div class="note">${x[from]}–${x[to]}</div></div><strong>${years(x[value])}</strong><div class="bar"><i style="width:${x[value] / (list[0][value] || 1) * 100}%"></i></div></li>`).join('')}</ol>` : '<p class="gap">Brak danych. Uzupełnij daty, aby zobaczyć ranking.</p>';
  const el = $('#view-stats');
  el.innerHTML = `<div class="stats"><h2 class="page-title">Średnia długość życia</h2>
    <div class="averages">${avg('Kobiety', s.women)}${avg('Mężczyźni', s.men)}</div>
    <div class="ranks">
      <section><h3>Najstarsze osoby</h3>
        ${rank(s.oldest, 'age', p => person(p.id, p.name), 'birth_year', 'death_year')}
        <p class="note">Uwzględniono osób: ${s.aged_count}. Liczą się osoby z rokiem urodzenia i śmierci.</p></section>
      <section><h3>Najdłuższe małżeństwa</h3>
        ${rank(s.marriages, 'years', m => `${person(m.a_id, m.a_name)} i ${person(m.b_id, m.b_name)}`, 'from', 'to')}
        <p class="note">Uwzględniono małżeństw: ${s.marriages_count}. Liczą się śluby z rokiem i obie daty śmierci.</p></section>
    </div></div>`;
  wireOpen(el);
}
function wireOpen(el) {
  el.onclick = e => { const b = e.target.closest('[data-open]'); if (b) openPanel(+b.dataset.open); };
}

const calState = { year: new Date().getFullYear(), month: new Date().getMonth() + 1, kinds: { birth: true, death: true, marriage: true } };
async function renderCalendar() {
  const { year, month, kinds } = calState;
  const data = await api(`/api/calendar?year=${year}&month=${month}`);
  const events = data.events.filter(e => kinds[e.kind]);
  const first = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const days = new Date(year, month, 0).getDate();
  const now = new Date();
  const cells = [...Array(first).fill('<div class="day off"></div>')];
  for (let d = 1; d <= days; d++) {
    const today = now.getFullYear() === year && now.getMonth() + 1 === month && now.getDate() === d;
    const own = events.filter(e => e.day === d);
    const chips = own.slice(0, 3).map(e => `<button class="chip ${e.kind}" data-open="${e.ids[0]}" title="${esc(e.text)}">${esc(e.text.split(': ').slice(1).join(': ') || e.text)}</button>`).join('');
    cells.push(`<div class="day ${today ? 'today' : ''}"><span class="num">${d}</span>${chips}${own.length > 3 ? `<span class="note">+${own.length - 3}</span>` : ''}</div>`);
  }
  while (cells.length % 7) cells.push('<div class="day off"></div>');
  const el = $('#view-calendar');
  el.innerHTML = `<div class="calendar"><div class="cal-head">
      <h2 class="page-title">${MONTHS[month - 1]} ${year}</h2>
      <button id="cal-today">Dzisiaj</button>
      <button id="cal-prev" class="icon" aria-label="Poprzedni miesiąc">${icon('prev')}</button>
      <button id="cal-next" class="icon" aria-label="Następny miesiąc">${icon('next')}</button>
      <select id="cal-month" aria-label="Miesiąc">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === month ? 'selected' : ''}>${m}</option>`).join('')}</select>
      <input id="cal-year" type="number" min="1" max="9999" value="${year}" aria-label="Rok">
    </div>
    <div class="cal-filter">
      ${[['birth', 'Urodziny'], ['death', 'Rocznice śmierci'], ['marriage', 'Rocznice ślubu']].map(([k, v]) => `<label><input type="checkbox" data-kind="${k}" ${kinds[k] ? 'checked' : ''}><span class="dot ${k}"></span>${v}</label>`).join('')}
    </div>
    <div class="cal-body">
      <div class="grid">${['pon', 'wt', 'śr', 'czw', 'pt', 'sob', 'nd'].map(d => `<div class="dow">${d}</div>`).join('')}${cells.join('')}</div>
      <div class="events"><h3>Rocznice w tym miesiącu</h3>
        ${events.map(e => `<div class="event"><span class="dot ${e.kind}"></span><button class="link" data-open="${e.ids[0]}">${esc(e.text)}</button><div class="note">${e.day} ${MONTHS_GEN[month - 1]}</div></div>`).join('') || '<p class="note">Brak rocznic w tym miesiącu.</p>'}
        ${data.skipped ? `<p class="note">Pominięto daty bez dnia lub miesiąca: ${data.skipped}.</p>` : ''}
      </div>
    </div></div>`;
  $('#cal-today').onclick = () => { calState.year = now.getFullYear(); calState.month = now.getMonth() + 1; renderCalendar(); };
  const go = delta => { const d = new Date(year, month - 1 + delta, 1); calState.year = d.getFullYear(); calState.month = d.getMonth() + 1; renderCalendar(); };
  $('#cal-prev').onclick = () => go(-1);
  $('#cal-next').onclick = () => go(1);
  $('#cal-month').onchange = e => { calState.month = +e.target.value; renderCalendar(); };
  $('#cal-year').onchange = e => { if (+e.target.value) { calState.year = +e.target.value; renderCalendar(); } };
  el.querySelectorAll('[data-kind]').forEach(c => { c.onchange = () => { kinds[c.dataset.kind] = c.checked; renderCalendar(); }; });
  wireOpen(el);
}

function switchView(name) {
  document.querySelectorAll('.tab').forEach(t => {
    const on = t.dataset.view === name;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  for (const v of ['tree', 'stats', 'calendar']) $(`#view-${v}`).hidden = v !== name;
  if (name === 'stats') guard(renderStats)();
  if (name === 'calendar') guard(renderCalendar)();
}

function init() {
  document.querySelectorAll('.tab').forEach(t => { t.onclick = () => switchView(t.dataset.view); });
  $('#add-person').onclick = () => openAdd();
  $('#empty-add').onclick = () => openAdd();
  $('#empty-import').onclick = () => $('#file-gedcom').click();
  $('#more-menu').addEventListener('click', e => { if (e.target.closest('button, a')) $('#more-menu').hidePopover(); });
  $('#theme').onclick = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  };
  $('#legend').onclick = e => {
    const b = e.target.closest('[data-line]');
    if (!b) return;
    const on = b.getAttribute('aria-pressed') !== 'true';
    $('#legend').querySelectorAll('[data-line]').forEach(x => x.setAttribute('aria-pressed', x === b && on));
    if (on) $('#canvas').dataset.hl = b.dataset.line; else delete $('#canvas').dataset.hl;
  };
  $('#settings').onclick = openSettings;
  $('#import-gedcom').onclick = () => $('#file-gedcom').click();
  $('#restore').onclick = () => $('#file-restore').click();
  $('#file-gedcom').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) gedcomChosen(f); };
  $('#file-restore').onchange = guard(async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !await ask('Wczytanie kopii zastąpi całe obecne drzewo.', 'Wczytaj kopię')) return;
    const body = new FormData();
    body.append('file', file);
    await api('/api/restore', { method: 'POST', body });
    closePanel();
    state.focusId = null;
    await reload({ recenter: true });
    toast('Wczytano kopię.');
  });
  $('#file-media').onchange = guard(async e => {
    const pid = +e.target.dataset.pid;
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      const body = new FormData();
      body.append('file', file);
      await api(`/api/persons/${pid}/media`, { method: 'POST', body });
    }
    await reload();
    openPanel(pid);
  });
  $('#modal').onclick = e => { if (e.target === $('#modal')) closeModal(); };
  document.addEventListener('keydown', e => {
    if (e.key === '/' && $('#modal').hidden && !$('#ask').open && !e.target.closest('input, textarea, select, [contenteditable]')) {
      e.preventDefault();
      return $('#search').focus();
    }
    if (e.key !== 'Escape' || $('#ask').open) return;
    if (!$('#modal').hidden) closeModal();
    else closePanel();
  });
  searchBox($('#search'), $('#search-results'), p => {
    switchView('tree');
    if (!state.items.some(i => i.pid === p.id)) focusTree(p.id);
    else centerOn(p.id);
    openPanel(p.id);
  });
  initPanZoom();
  guard(reload)({ recenter: true });
}
init();
