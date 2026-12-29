// REQ-1141 「출퇴근」 탭(설계 REQ-1136 3-3) — 점검 탭과 같은 ix- 부품. app.js 가 init(host) 하고 문(PIN·홈 화면 앱)을 지난 뒤 render 를 부른다.
// host = {toast(msg, action?), sheet(title, ...nodes), closeSheet(), onChange(), now(), planLine(day), geo()}

import * as A from './attendance.js';
import * as AS from './attendance-store.js';
import { h, stBadge, stateBadge, emptyState, mdw } from './ix.js';

let host = null;
const V = { book: A.emptyBook(), consent: null, busy: null, abort: null, timer: null, asked: false };

export function init(h0) { host = h0; }
export async function reload() {
  try { V.book = await AS.loadBook(); } catch { V.book = A.emptyBook(); }
  try { V.consent = await AS.loadConsent(); } catch { V.consent = null; }
  return V;
}
export const state = () => V;

/** 탭을 열 때 — 동의 전이면 이 열기에 한 번 동의 창. */
export function onOpen() {
  if (!AS.hasConsent(V.consent)) openConsent();
}

export function openConsent() {
  host.sheet(A.CONSENT.title,
    h('p', { class: 'ix-sub2 ix-pre' }, A.CONSENT.text),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn', onclick: () => host.closeSheet() }, '나중에'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        V.consent = await AS.giveConsent(host.now().getTime());
        host.closeSheet();
        host.onChange();
      } }, '동의')));
}

function sideCard(label, entry) {
  const r = entry ? entry.rec : null;
  const loc = r ? A.locationLabel(r.location) : null;
  return h('div', { class: 'ix-card att-card' },
    h('div', { class: 'att-label' }, label),
    h('div', { class: 'att-time' }, r ? A.hmOf(r.device_time) : '--:--'),
    loc ? stBadge(loc.text, loc.tone) : null);
}

function historyRow(d) {
  const inT = d.inEntry ? A.hmOf(d.inEntry.rec.device_time) : '출근 없음';
  const outT = d.outEntry ? A.hmOf(d.outEntry.rec.device_time) : '퇴근 없음';
  return h('div', { class: 'ix-li' },
    h('div', { class: 'main' }, h('div', { class: 'name' }, mdw(d.workDate)), h('div', { class: 'meta' }, `${inT} – ${outT}`)),
    h('div', { class: 'ix-li-side' }, stateBadge(d.state)));
}

export function render(area) {
  const now = host.now().getTime();
  const st = A.dayState(V.book, now);
  const consented = AS.hasConsent(V.consent);
  const undoEntry = A.undoable(V.book, now);
  clearTimeout(V.timer);
  if (undoEntry) V.timer = setTimeout(() => host.onChange(), Math.max(0, undoEntry.createdAt + A.UNDO_MS - now) + 50);

  const plan = host.planLine(st.workDate);
  let main;
  if (V.busy) {
    main = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true }, h('span', { class: 'spinner' }), '위치 잡는 중');
  } else if (st.mode === 'DONE') {
    main = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true }, '오늘 기록을 마쳤습니다');
  } else {
    main = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: !consented || null, onclick: () => press(st.mode) }, st.mode === 'IN' ? '출근' : '퇴근');
  }
  const links = [];
  if (V.busy) links.push(h('button', { type: 'button', class: 'ix-textbtn', onclick: () => { if (V.abort) V.abort.abort(); } }, '위치 없이 기록'));
  else if (undoEntry) links.push(h('button', { type: 'button', class: 'ix-textbtn', onclick: () => undo() }, '되돌리기'));
  if (!consented) links.push(h('button', { type: 'button', class: 'ix-textbtn', onclick: () => openConsent() }, '동의 보기'));

  const group = h('section', { class: 'ix-group att-group' },
    h('div', { class: 'ix-group-head' }, h('span', { class: 'ix-group-title' }, mdw(st.workDate))),
    h('div', { class: 'att-pair' }, sideCard('출근', st.inEntry), sideCard('퇴근', st.outEntry)),
    plan ? h('div', { class: 'att-plan ix-sub2' }, h('span', { class: 'att-plan-k' }, '오늘 계획'), h('span', {}, plan)) : null,
    main,
    links.length ? h('div', { class: 'att-links' }, links) : null);

  const hist = A.history(V.book, now, st.workDate);
  area.replaceChildren(group, h('h2', { class: 'ix-sec-title' }, '지난 기록'),
    hist.length ? h('div', { class: 'ix-list' }, hist.map(historyRow)) : emptyState('지난 기록이 없습니다'));
}

async function press(event) {
  if (V.busy) return;
  V.busy = event;
  V.abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  host.onChange();
  let rec = null;
  try {
    const location = await AS.capture(host.geo(), { now: host.now().getTime(), signal: V.abort ? V.abort.signal : null });
    rec = await AS.record(event, location, host.now().getTime());
  } catch (e) {
    host.toast((e && e.message) || String(e));
  } finally {
    V.busy = null;
    V.abort = null;
  }
  await reload();
  host.onChange();
  if (rec) {
    const loc = rec.location;
    const tail = loc.status === 'UNAVAILABLE' && loc.reason !== A.REASONS.SKIPPED ? ` · 위치 없음(${loc.reason})` : '';
    host.toast(`${A.hmOf(rec.device_time)} ${event === 'IN' ? '출근' : '퇴근'}을 기록했습니다${tail}`, { label: '되돌리기', onclick: () => undo(), ms: 10000 });
  }
}

async function undo() {
  const ok = await AS.undo(host.now().getTime());
  await reload();
  host.onChange();
  host.toast(ok ? '기록을 되돌렸습니다' : '1분이 지나 되돌릴 수 없습니다');
}
