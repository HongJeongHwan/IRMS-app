// REQ-1110 점검 화면 작은 부품(설계 2-4) — inspect.js·inspect-input.js 가 같이 쓴다. 클래스는 inspect.css 의 ix-*.

export const $ = (id) => document.getElementById(id);

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  back: [['path', { d: 'm15 18-6-6 6-6' }]],
  more: [['circle', { cx: 12, cy: 5, r: 1 }], ['circle', { cx: 12, cy: 12, r: 1 }], ['circle', { cx: 12, cy: 19, r: 1 }]],
  go: [['path', { d: 'm9 18 6-6-6-6' }]],
  refresh: [['path', { d: 'M3 12a9 9 0 0 1 15-6.7L21 8' }], ['path', { d: 'M21 3v5h-5' }], ['path', { d: 'M21 12a9 9 0 0 1-15 6.7L3 16' }], ['path', { d: 'M8 16H3v5' }]],
  pin: [['path', { d: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z' }], ['circle', { cx: 12, cy: 10, r: 3 }]],
  users: [['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }], ['circle', { cx: 9, cy: 7, r: 4 }], ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }], ['path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }]],
  plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
  alert: [['circle', { cx: 12, cy: 12, r: 10 }], ['line', { x1: 12, x2: 12, y1: 8, y2: 12 }], ['line', { x1: 12, x2: 12.01, y1: 16, y2: 16 }]],
  info: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]],
  history: [['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }], ['path', { d: 'M3 3v5h5' }], ['path', { d: 'M12 7v5l4 2' }]],
  down: [['path', { d: 'm6 9 6 6 6-6' }]],
  up: [['path', { d: 'm18 15-6-6-6 6' }]],
  check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
  camera: [['path', { d: 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z' }], ['circle', { cx: 12, cy: 13, r: 3 }]],
  image: [['rect', { width: 18, height: 18, x: 3, y: 3, rx: 2 }], ['circle', { cx: 9, cy: 9, r: 2 }], ['path', { d: 'm21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21' }]],
  search: [['circle', { cx: 11, cy: 11, r: 8 }], ['path', { d: 'm21 21-4.3-4.3' }]],
  inbox: [['polyline', { points: '22 12 16 12 14 15 10 15 8 12 2 12' }], ['path', { d: 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' }]],
  send: [['path', { d: 'm22 2-7 20-4-9-9-4Z' }], ['path', { d: 'M22 2 11 13' }]],
  calendar: [['rect', { width: 18, height: 18, x: 3, y: 4, rx: 2 }], ['path', { d: 'M16 2v4' }], ['path', { d: 'M8 2v4' }], ['path', { d: 'M3 10h18' }]],
};
export function icon(name, cls = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of ICONS[name] || []) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

// ── 이름·날짜 ─────────────────────────────────────────────────────────────────
export const BIZ_LABELS = { HORSE_RACING: '경마', CYCLE_RACING: '경륜', MOTORBOAT_RACING: '경정', BULLFIGHTING: '소싸움', CASINO: '카지노', LOTTO: '로또', TOTO: '토토' };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
export const md = (day) => (day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : '');
export const mdw = (day) => (day ? `${md(day)}(${DOW[new Date(`${day}T00:00:00`).getDay()]})` : '');
const pad = (n) => String(n).padStart(2, '0');
export const stampText = (ms) => { const d = new Date(ms); return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

// ── 배지 ─────────────────────────────────────────────────────────────────────
export const bizBadge = (code) => h('span', { class: `ix-badge ix-s ${code}` }, BIZ_LABELS[code] || code);
export const typeBadge = (text) => h('span', { class: 'ix-badge' }, text);
export const stBadge = (text, tone) => h('span', { class: `ix-badge ix-st ${tone}` }, text);
export const STATE_BADGE = {
  DRAFT: ['작성 중', 'gray'], READY: ['보낼 것', 'blue'], SENT: ['보냄', 'blue'], ACCEPTED: ['접수됨', 'green'], REJECTED: ['거절됨', 'red'], OFFICE: ['사무실 확인 필요', 'amber'],
};
export const stateBadge = (state) => (STATE_BADGE[state] ? stBadge(...STATE_BADGE[state]) : null);

export function notice(text, tone = 'amber', ic = 'alert') {
  return h('div', { class: `ix-notice ix-n-${tone}`, role: 'status' }, icon(ic), h('span', { class: 'grow' }, text));
}

export function emptyState(text, action = null) {
  return h('div', { class: 'ix-empty' }, h('div', { class: 'circ' }, icon('inbox')), h('p', { class: 't' }, text), action);
}

// ── 입력칸 ────────────────────────────────────────────────────────────────────
/** 이름표 + 칸. opts = {label, req, key, value, placeholder, type, inputmode, maxlength, area, ro, oninput, onblur, cls}. */
export function field(opts) {
  const attrs = { class: 'input', placeholder: opts.placeholder || null, inputmode: opts.inputmode || null, maxlength: opts.maxlength || null,
    readonly: opts.ro || null, disabled: opts.disabled || null, 'data-key': opts.key || null, 'aria-label': opts.label || opts.aria || null };
  const input = opts.area ? h('textarea', { ...attrs, rows: 3 }) : h('input', { ...attrs, type: opts.type || 'text', step: opts.step || null, min: opts.min ?? null, max: opts.max || null });
  input.value = opts.value ?? '';
  if (opts.oninput) input.addEventListener('input', () => opts.oninput(input.value, input));
  if (opts.onblur) input.addEventListener('blur', () => opts.onblur(input.value, input));
  if (!opts.label) return input;
  return h('label', { class: `ix-field ${opts.cls || ''}` }, h('span', { class: 'ix-label' }, opts.label, opts.req ? h('span', { class: 'ix-req' }, '*') : null), input);
}

export function select(opts) {
  const s = h('select', { class: 'input', disabled: opts.disabled || null, 'data-key': opts.key || null, 'aria-label': opts.label || null },
    opts.options.map((o) => h('option', { value: o.value, disabled: o.disabled || null }, o.label)));
  s.value = opts.value ?? '';
  if (opts.onchange) s.addEventListener('change', () => opts.onchange(s.value));
  if (!opts.label) return s;
  return h('label', { class: `ix-field ${opts.cls || ''}` }, h('span', { class: 'ix-label' }, opts.label, opts.req ? h('span', { class: 'ix-req' }, '*') : null), s);
}

/** 고르기 알약(3개 이하). */
export function pills(options, value, onpick, disabled = false) {
  return h('div', { class: 'ix-pick', role: 'radiogroup' }, options.map((o) => h('button', { type: 'button', class: o.value === value ? 'on' : '', disabled: disabled || null,
    role: 'radio', 'aria-checked': o.value === value ? 'true' : 'false', onclick: () => onpick(o.value) }, o.label)));
}

export function switchBtn(on, onchange, disabled = false, label = '') {
  return h('button', { type: 'button', class: `ix-switch ${on ? 'on' : ''}`, role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label, disabled: disabled || null,
    onclick: () => onchange(!on) });
}

/** 들어간 화면 틀 — {el, body, setActions(nodes), close()}. */
export function screen({ title, onBack, menu = null }) {
  const body = h('div', { class: 'ix-body' });
  const actions = h('div', { class: 'ix-actionbar', hidden: true });
  let menuEl = null;
  const toggleMenu = () => {
    if (menuEl) { menuEl.remove(); menuEl = null; return; }
    menuEl = h('div', { class: 'ix-menu', role: 'menu' }, menu().map((m) => h('button', { type: 'button', role: 'menuitem', class: m.red ? 'red' : '',
      onclick: () => { menuEl.remove(); menuEl = null; m.onclick(); } }, m.label)));
    el.append(menuEl);
  };
  const el = h('div', { class: 'ix-screen', role: 'dialog', 'aria-label': title },
    h('header', { class: 'ix-head' },
      h('button', { type: 'button', class: 'ix-iconbtn', 'aria-label': '뒤로', onclick: onBack }, icon('back')),
      h('h1', { class: 'title' }, title),
      menu ? h('button', { type: 'button', class: 'ix-iconbtn', 'aria-label': '더 보기', onclick: toggleMenu }, icon('more')) : null),
    body, actions);
  return {
    el, body,
    setActions(...nodes) { actions.replaceChildren(...nodes.flat().filter(Boolean)); actions.hidden = !actions.childElementCount; },
  };
}
