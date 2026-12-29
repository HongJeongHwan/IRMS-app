// REQ-1110 점검 탭 ③ 첫 화면 · ④ 계획 한 건 · ⑧ 대상 고르기 · ⑨ 기록 보기·짝 합류·미실시 · ⑩⑪ 결과 보내기·받은 결과 — 설계 docs/ai/tasks/REQ-1101-app-design.md 4장.
// app.js 가 init(host) 로 부르고, 문(PIN·홈 화면 앱)을 통과한 뒤에만 renderHome/renderSend 를 부른다.

import * as P from './plan.js';
import * as S from './inspect-store.js';
import * as RS from './result.js';
import * as F from './forms.js';
import { openEditor, locate } from './inspect-input.js';
import * as A from './attendance.js';
import * as AS from './attendance-store.js';
import { h, icon, field, screen, notice, emptyState, bizBadge, typeBadge, stBadge, stateBadge, md, mdw, stampText, today, mb, BIZ_LABELS } from './ix.js';

let host = null;          // {toast, confirm, share, refreshCtx(), sendCtx(), onChange(), persisted(), now()}
const V = { plan: null, access: null, items: [], att: A.emptyBook(), month: null, day: 'ALL', sendTab: 'READY', refreshing: false, lastMessage: null };

export function init(h0) { host = h0; }

export async function reload() {
  V.plan = await S.loadPlan();
  V.access = await S.loadAccess();
  V.items = await S.allItems();
  try { V.att = await AS.loadBook(); } catch { V.att = A.emptyBook(); }
  return V;
}

/** 남은 건(보낼 것·보냄·거절됨) — 6-1 ③ 탭을 남겨 둘지. */
// REQ-1141: 출퇴근 줄도 센다(보낼 것 배지·남은 건).
export const pendingCount = () => V.items.filter((i) => ['READY', 'SENT', 'REJECTED', 'OFFICE'].includes(i.state)).length + A.pendingEntries(V.att).length;
export const readyCount = () => V.items.filter((i) => i.state === 'READY').length + A.readyEntries(V.att).length;
export const tabVisible = () => P.tabVisible(V.access, pendingCount());
export const hasPlan = () => !!(V.plan && V.plan.bundle);

/** REQ-1141 출퇴근 「오늘 계획」 — 그날 계획 칸의 장소(업종) 이름. 묶음이 없거나 그날 칸이 없으면 ''. */
export function planLine(day) {
  const b = bundle();
  if (!b) return '';
  const names = P.planUnits(b).filter((u) => u.date === day).map((u) => {
    const v = unitView(u);
    return `${v.title}(${(v.biz || []).map((c) => BIZ_LABELS[c] || c).join('·')})`;
  });
  const uniq = [...new Set(names)];
  return uniq.length > 2 ? `${uniq.slice(0, 2).join(', ')} 외 ${uniq.length - 2}곳` : uniq.join(', ');
}

// ── 계획 칸 → 화면 자료 ────────────────────────────────────────────────────────
const bundle = () => (V.plan ? V.plan.bundle : null);
function targetOf(group, id) {
  const b = bundle();
  return ((b && b.targets && b.targets[group]) || []).find((t) => String(t.target_id) === String(id)) || null;
}
const raceBizLabel = (code) => BIZ_LABELS[code] || code;
const lotteryBiz = (row) => ((row.sells && row.sells.length > 1) ? ['LOTTO', 'TOTO'] : [row.category_id === 'T' ? 'TOTO' : 'LOTTO']);

function unitView(u) {
  const r = u.row;
  if (u.group === 'lottery') {
    return { title: r.store_name, biz: lotteryBiz(r), address: r.address || '', inspector: r.inspector, date: u.date, historyKey: `store:${r.store_id}` };
  }
  const t = targetOf(u.group, r.target_id);
  return { title: r.venue, biz: [u.group === 'casino' ? 'CASINO' : r.business_type_code], address: t ? (t.full_address || t.region_name || '') : '', inspector: r.inspector, date: u.date,
    historyKey: `target:${r.target_id}`, formName: r.form_name || '' };
}

function pairFor(u) {
  const b = bundle();
  return ((b && b.pair_candidates) || []).find((p) => (u.group === 'lottery' ? String(p.legacy_history_id) === String(u.row.history_id)
    : String(p.monthly_plan_id) === String(u.row.monthly_plan_id) && (u.group !== 'casino' || String(p.target_id) === String(u.row.target_id)))) || null;
}

const itemsFor = (key) => V.items.filter((i) => i.planKey === key);
const latestFor = (key) => itemsFor(key).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;

/** 줄 상태 배지(설계 ③ 9가지 + 예정·결재대기). */
function unitBadge(u, it, removed) {
  if (removed) return stBadge('계획에서 빠짐', 'gray');
  if (it) {
    if (it.planLock === 'PLACE_CHANGED') return stBadge('계획 바뀜', 'amber');
    if (it.kind === 'PAIR_JOIN' && it.state !== 'REJECTED' && it.state !== 'OFFICE') return stBadge('같이 점검', 'gray');
    if (it.kind === 'NON_EXECUTION' && ['READY', 'SENT'].includes(it.state)) return stBadge('미실시', 'gray');
    if (it.kind === 'VISIT_ONLY' && ['READY', 'SENT'].includes(it.state)) return stBadge('미점검(방문)', 'gray');  // REQ-1139
    return stateBadge(it.state);
  }
  const change = V.plan.diff && V.plan.diff.changes[u.key];
  if (change && change.change === 'PLACE_CHANGED') return stBadge('계획 바뀜', 'amber');
  if (u.row.plan_status === 'PENDING_APPROVAL') return stBadge('결재대기', 'amber');
  if (u.row.problem) return stBadge('등록 불가', 'red');
  if (u.date > today(host.now())) return stBadge('예정', 'gray');
  if (pairFor(u)) return stBadge('같이 점검', 'gray');
  if (change && change.change === 'DATE_CHANGED') return stBadge('계획 바뀜', 'amber');
  return null;
}

// ── 띠 ─────────────────────────────────────────────────────────────────────
function noticesTop() {
  const out = [];
  const now = host.now();
  if (!host.persisted()) out.push(notice('저장 공간 보호가 꺼져 있습니다'));
  if (V.access && V.access.blocked) out.push(notice(P.GONE, 'red'));
  if (V.access && V.access.verifyFailed) out.push(notice(P.VERIFY_FAILED, 'red'));
  if (V.plan) {
    const days = Math.floor((now.getTime() - V.plan.receivedAt) / 86400000);
    if (days >= P.RULES.STALE_BUNDLE_DAYS) out.push(notice(`받은 지 ${days}일 지남 — 새로 받으세요`));
    const until = V.plan.bundle.head.activated_until;
    if (until) {
      const left = Math.ceil((new Date(until.replace(' ', 'T')).getTime() - now.getTime()) / 86400000);
      if (left < 0) out.push(notice(`등록 기한 지남(${until.slice(5, 10)})`, 'red'));
      else if (left <= P.RULES.REGISTRATION_WARN_DAYS) out.push(notice(`등록 기한 ${until.slice(5, 10)} · ${left}일 남음`));
    }
  }
  const old = V.items.filter((i) => i.state === 'READY' && now.getTime() - (i.readyAt || i.updatedAt || 0) > 86400000).length;
  if (old) out.push(notice(`보낼 것 ${old}건 — 하루 넘게 안 보냄`));
  if (V.lastMessage) out.push(notice(V.lastMessage.text, V.lastMessage.tone, 'info'));
  return out;
}

// ── ③ 첫 화면 ───────────────────────────────────────────────────────────────
export function renderHome(area) {
  const b = bundle();
  if (!b) {
    area.replaceChildren(...noticesTop(), emptyState('아직 올라온 계획이 없습니다',
      h('button', { type: 'button', class: 'btn btn-primary', disabled: V.refreshing || null, onclick: () => refresh() }, '새로 받기')));
    return;
  }
  const now = host.now();
  const thisMonth = today(now).slice(0, 7);
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  const months = [thisMonth, nextMonth];
  if (!months.includes(V.month)) V.month = months[0];
  const units = P.planUnits(b).filter((u) => u.month === V.month);
  const removed = (V.plan.diff ? V.plan.diff.removed : []).filter((u) => u.month === V.month);
  const confirmed = b.head.months.includes(V.month);
  const blocked = V.access && V.access.blocked;

  const counts = { waiting: units.filter((u) => !latestFor(u.key)).length, ready: 0, sent: 0, rejected: 0 };
  for (const i of V.items) {
    if (i.state === 'READY') counts.ready += 1;
    if (i.state === 'SENT') counts.sent += 1;
    if (i.state === 'REJECTED') counts.rejected += 1;
  }
  const summary = h('section', { class: 'ix-group' },
    h('div', { class: 'ix-group-head' }, h('span', { class: 'ix-group-title' }, `${Number(V.month.slice(5))}월 계획`), h('span', { class: 'ix-sub2' }, `${stampText(V.plan.receivedAt)} 받음`)),
    h('div', { class: 'ix-card ix-stats' },
      h('div', {}, h('div', { class: 'v ix-blue' }, counts.waiting), h('div', { class: 'k' }, '점검대기')),
      h('div', {}, h('div', { class: 'v' }, counts.ready), h('div', { class: 'k' }, '보낼 것')),
      h('div', {}, h('div', { class: 'v' }, counts.sent), h('div', { class: 'k' }, '보냄')),
      h('div', {}, h('div', { class: `v ${counts.rejected ? 'ix-red' : ''}` }, counts.rejected), h('div', { class: 'k' }, '거절'))));
  const seg = h('div', { class: 'ix-seg', role: 'tablist' }, months.map((m) => h('button', { type: 'button', role: 'tab', class: m === V.month ? 'on' : '', 'aria-selected': m === V.month ? 'true' : 'false',
    onclick: () => { V.month = m; V.day = 'ALL'; host.onChange(); } }, `${Number(m.slice(5))}월`)));

  const out = [...noticesTop(), summary, seg];
  if (!confirmed) {
    out.push(emptyState(`${Number(V.month.slice(5))}월 계획이 아직 확정되지 않았습니다`));
  } else {
    // 날짜 칩(PC 「M/D(요일) N건」), 지난 날짜에 점검대기가 남으면 빨강.
    const adhoc = V.items.filter((i) => !i.planKey && i.kind === 'NEW' && (i.draft.start || '').slice(0, 7) === V.month);
    const days = [...new Set([...units.map((u) => u.date), ...adhoc.map((i) => i.draft.start.slice(0, 10))])].sort();
    if (V.day !== 'ALL' && !days.includes(V.day)) V.day = 'ALL';
    const t = today(now);
    const chip = (key, label, late) => h('button', { type: 'button', class: `ix-chip ${V.day === key ? 'on' : ''} ${late ? 'late' : ''}`, onclick: () => { V.day = key; host.onChange(); } }, label);
    out.push(h('div', { class: 'ix-chips' }, chip('ALL', `전체 ${units.length + adhoc.length}`, false),
      days.map((day) => {
        const n = units.filter((u) => u.date === day).length + adhoc.filter((i) => i.draft.start.startsWith(day)).length;
        const late = day < t && units.some((u) => u.date === day && !latestFor(u.key));
        return chip(day, `${mdw(day)} ${n}`, late);
      })));
    const showU = units.filter((u) => V.day === 'ALL' || u.date === V.day);
    const showA = adhoc.filter((i) => V.day === 'ALL' || i.draft.start.startsWith(V.day));
    const showR = removed.filter((u) => V.day === 'ALL' || u.date === V.day);
    const anyUnplanned = Object.values(b.head.unplanned || {}).some(Boolean);
    out.push(h('div', { class: 'ix-listhead' }, h('span', { class: 'ix-sub' }, V.day === 'ALL' ? `전체 ${showU.length + showA.length}곳` : `${mdw(V.day)} ${showU.length + showA.length}곳`),
      anyUnplanned && !blocked ? h('button', { type: 'button', class: 'ix-textbtn', onclick: () => openAdhocPick() }, icon('plus'), '비계획(수시) 점검') : null));
    const rows = [
      ...showU.map((u) => unitRow(u, false)),
      ...showA.map((i) => itemRow(i)),
      ...showR.map((u) => unitRow(u, true)),
    ];
    out.push(rows.length ? h('div', { class: 'ix-list' }, rows) : emptyState('이 날 계획이 없습니다'));
    // 등록한 기록(수정용, 묶음 records) — 그 달
    // 묶음 records 는 이번 달과 앞 두 달의 확정 안 된 달 기록 — 달 선택과 상관없이 늦은 날짜부터.
    const recs = (b.records || []).filter((r) => V.day === 'ALL' || r.inspection_date === V.day)
      .sort((x, y) => (x.inspection_date < y.inspection_date ? 1 : -1));
    if (recs.length) {
      out.push(h('h2', { class: 'ix-sec-title' }, '등록한 기록'), h('div', { class: 'ix-list' }, recs.map(recordRow)));
    }
  }
  area.replaceChildren(...out.filter(Boolean));
}

function unitRow(u, removed) {
  const v = unitView(u);
  const it = latestFor(u.key);
  const pair = pairFor(u);
  const partner = pair && (pair.candidates || []).find((c) => c.joinable);
  const meta = partner ? h('div', { class: 'meta' }, icon('users'), `${partner.name}과 같이 점검`)
    : v.address ? h('div', { class: 'meta' }, icon('pin'), v.address) : null;
  return h('button', { type: 'button', class: `ix-li ${removed ? 'dim' : ''}`, onclick: () => (removed ? openRemoved(u) : openDetail(u)) },
    h('div', { class: 'main' }, h('div', { class: 'name' }, v.title, v.biz.map(bizBadge)), meta),
    h('div', { class: 'ix-li-side' }, unitBadge(u, it, removed)), icon('go', 'icon go'));
}

function itemRow(i) {
  return h('button', { type: 'button', class: 'ix-li', onclick: () => openItem(i) },
    h('div', { class: 'main' }, h('div', { class: 'name' }, i.meta.title, (i.meta.biz || []).map(bizBadge)),
      h('div', { class: 'meta' }, F.TYPE_LABELS[i.draft.mode] || '', ' · ', mdw(i.draft.start.slice(0, 10)))),
    h('div', { class: 'ix-li-side' }, stateBadge(i.state)), icon('go', 'icon go'));
}

function recordRow(r) {
  const row = r.row || {};
  const biz = r.kind === 'lottery' ? lotteryBiz(row) : [r.kind === 'casino' ? 'CASINO' : row.business_type_code];
  const name = r.kind === 'lottery' ? row.store_name || (r.edit.history || {}).store_name || '' : row.venue;
  const editItem = V.items.find((i) => i.kind === 'EDIT' && i.baseVisitUuid === r.visit_uuid && i.state !== 'ACCEPTED');
  return h('button', { type: 'button', class: 'ix-li', onclick: () => (editItem ? openItem(editItem) : openRecord(r)) },
    h('div', { class: 'main' }, h('div', { class: 'name' }, name, biz.map(bizBadge)), h('div', { class: 'meta' }, `${mdw(r.inspection_date)} 기록`)),
    h('div', { class: 'ix-li-side' }, editItem ? stateBadge(editItem.state) : stBadge('등록됨', 'green')), icon('go', 'icon go'));
}

// ── 건 만들기·열기 ───────────────────────────────────────────────────────────
function editorCtx() {
  return {
    bundle: bundle(), toast: host.toast, confirm: host.confirm, now: () => host.now(),
    onClose: async () => { await reload(); host.onChange(); },
    pickStore: (o) => openStorePick(o),
    raceVisits: (day) => raceVisitsFor(day),
  };
}

function baseDraft(mode, planDay) {
  const start = F.defaultStart(planDay, host.now());
  const d = { mode, start, end: F.defaultEnd(start, host.now()), endAuto: true, adHocReason: '', editReason: '', answers: {}, photos: {}, removed: [], savedAt: Date.now() };
  // REQ-1260: Root 가 아니면 새 기록은 그날 09:00~18:00(시각 상자 없음). [수정]은 저장된 시각 그대로.
  if (mode !== 'EDIT' && !F.isRootHead(bundle() && bundle().head)) Object.assign(d, F.fixedSpan(planDay || today(host.now())));
  return d;
}

function metaForUnit(u) {
  const v = unitView(u);
  const r = u.row;
  const change = V.plan.diff && V.plan.diff.changes[u.key];
  const m = { title: v.title, biz: v.biz, address: v.address, inspector: r.inspector, planDate: u.date, historyKey: v.historyKey, dateChanged: change && change.previousDate };
  if (u.group === 'race') Object.assign(m, { businessCode: r.business_type_code, businessLabel: r.business_type_name || raceBizLabel(r.business_type_code), plan: { monthly_plan_id: r.monthly_plan_id }, source: { row: r } });
  if (u.group === 'casino') Object.assign(m, { formCode: r.form_code, formName: r.form_name, businessLabel: '카지노', plan: { monthly_plan_id: r.monthly_plan_id, target_id: r.target_id }, source: { row: r } });
  if (u.group === 'lottery') Object.assign(m, { store: { ...r, ...((bundle().targets.lottery || []).find((t) => String(t.store_id) === String(r.store_id)) || {}) },
    businessLabel: r.category_id === 'T' ? '토토' : '로또', plan: { history_id: r.history_id }, source: { row: r } });
  return m;
}

async function startUnit(u) {
  const draft = baseDraft('PLANNED', u.date);
  draft.geo = { start: await locate() };
  const item = { planKey: u.key, group: u.group, kind: 'NEW', meta: metaForUnit(u), draft };
  const saved = await S.saveDraft(item);
  await reload();
  openEditor(editorCtx(), saved);
}

function openItem(i) {
  const readOnly = !['DRAFT', 'REJECTED'].includes(i.state) || !!i.planLock && i.planLock === 'REMOVED';
  if (i.kind === 'PAIR_JOIN' || i.kind === 'NON_EXECUTION') { openSimpleItem(i); return; }
  if (i.state === 'REJECTED') { S.reopenRejected(i.uuid).then(async () => { await reload(); openEditor(editorCtx(), await S.getItem(i.uuid)); }); return; }
  openEditor(editorCtx(), i, { readOnly });
}

// ── ④ 계획 한 건 ─────────────────────────────────────────────────────────────
function openDetail(u) {
  const it = latestFor(u.key);
  if (it && it.kind === 'NEW') { openItem(it); return; }
  const v = unitView(u);
  const r = u.row;
  const m = metaForUnit(u);
  const sc = screen({ title: v.title, onBack: () => sc.el.remove() });
  document.body.append(sc.el);
  const pair = pairFor(u);
  const joinable = pair ? (pair.candidates || []).filter((c) => c.joinable) : [];
  const future = u.date > today(host.now());
  const blocked = V.access && V.access.blocked;
  const hist = (bundle().history || {})[v.historyKey];
  const body = [
    h('div', { class: 'ix-badges' }, v.biz.map(bizBadge), typeBadge('계획점검'), v.formName ? typeBadge(v.formName) : null),
    h('div', { class: 'ix-meta' }, `${mdw(u.date)} · ${r.inspector || ''}`),
    v.address ? h('div', { class: 'ix-meta' }, v.address) : null,
    m.dateChanged ? notice(`계획 날짜가 바뀜(${md(m.dateChanged)} → ${md(u.date)})`) : null,
    r.problem ? notice(`등록 불가: ${r.problem}`, 'red') : null,
    r.plan_status === 'PENDING_APPROVAL' ? notice('관리자 결재 대기') : null,
    it ? notice(`${it.kind === 'NON_EXECUTION' ? '미실시 요청' : '짝 합류'} · ${(stateBadge(it.state) || {}).textContent || ''}`, 'gray', 'info') : null,
    joinable.length ? notice(`${joinable.map((c) => c.name).join(', ')}과 같이 점검`, 'blue', 'users') : null,
    hist ? historyList(hist) : null,
  ];
  sc.body.replaceChildren(...body.flat(Infinity).filter(Boolean));
  const canStart = !future && !r.problem && r.plan_status !== 'PENDING_APPROVAL' && !blocked && !it;
  const nonExec = h('button', { type: 'button', class: 'btn sec', disabled: !!it || blocked || null, onclick: () => nonExecSheet(u, () => sc.el.remove()) }, '미실시');
  const primary = joinable.length
    ? h('button', { type: 'button', class: 'btn btn-primary', disabled: !!it || blocked || null, onclick: () => pairSheet(u, pair, () => sc.el.remove()) }, '같이 점검함')
    : h('button', { type: 'button', class: 'btn btn-primary', disabled: !canStart || null, onclick: () => { sc.el.remove(); startUnit(u); } }, future ? `${md(u.date)} 점검 예정` : '점검 시작');
  sc.setActions(nonExec, primary);
}

function historyList(hist) {
  const c = hist.counts || {};
  const chips = [typeBadge(`지난 점검 ${hist.total_visits || 0}회`), c.NOT_STARTED ? stBadge(`미접수 ${c.NOT_STARTED}`, 'gray') : null,
    c.IN_PROGRESS ? stBadge(`조치중 ${c.IN_PROGRESS}`, 'amber') : null, c.COMPLETED ? stBadge(`조치완료 ${c.COMPLETED}`, 'green') : null];
  const rows = (hist.findings || []).map((f) => h('div', { class: 'ix-hist-row' },
    h('div', { class: 'ix-between' }, h('b', {}, f.item), f.status_label ? stBadge(f.status_label, f.status === 'COMPLETED' ? 'green' : f.status === 'IN_PROGRESS' ? 'amber' : 'gray') : null),
    h('div', { class: 'ix-sub' }, [f.visit_date, f.detail].filter(Boolean).join(' · '))));
  return [h('h2', { class: 'ix-sec-title' }, '지난 지적과 조치결과'), h('div', { class: 'ix-badges' }, chips), rows.length ? h('div', {}, rows) : h('p', { class: 'ix-sub' }, '지난 지적이 없습니다')];
}

function openRemoved(u) {
  const items = itemsFor(u.key);
  if (items.length) { openItem(items[0]); return; }
  host.toast('계획에서 빠진 칸입니다.');
}

// ── 바닥 시트 ⑨-2 짝 합류 · ⑨-3 미실시 ─────────────────────────────────────────
function planOf(u) {
  if (u.group === 'race') return { monthly_plan_id: u.row.monthly_plan_id };
  if (u.group === 'casino') return { monthly_plan_id: u.row.monthly_plan_id, target_id: u.row.target_id };
  return { history_id: u.row.history_id };
}

function sheetItem(u, kind, extra) {
  const v = unitView(u);
  return { planKey: u.key, group: u.group, kind, meta: { title: v.title, biz: v.biz, planDate: u.date },
    draft: { mode: kind, start: `${u.date}T00:00`, savedAt: Date.now() },
    work: { plan: { ...planOf(u), ...(extra.plan || {}) }, label: { business: v.biz.map((x) => BIZ_LABELS[x]).join('·'), place: v.title, date: u.date }, form: {}, photos: [],
      savedAt: new Date().toISOString(), ...extra.work } };
}

function nonExecSheet(u, done) {
  let reason = '';
  const input = field({ label: '사유', req: true, area: true, placeholder: '예: 판매점 휴업', oninput: (v) => { reason = v; } });
  host.sheet('미실시', input, h('div', { class: 'ix-sheet-actions' },
    h('button', { type: 'button', class: 'btn sec', onclick: () => host.closeSheet() }, '닫기'),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
      if (!reason.trim()) { host.toast('미실시 요청 사유가 필요합니다.'); return; }
      const saved = await S.saveDraft(sheetItem(u, 'NON_EXECUTION', { work: { nonExecution: { reason: reason.trim() } } }));
      await S.markReady(saved.uuid);
      host.closeSheet(); done(); await reload(); host.onChange(); host.toast('보낼 것에 담았습니다.');
    } }, '미실시 요청')));
}

function pairSheet(u, pair, done) {
  const cands = (pair.candidates || []).filter((c) => c.joinable);
  if (!cands.length) { host.toast('짝 점검자의 결과가 아직 사무실에 들어오지 않았습니다'); return; }
  let pick = cands.length === 1 ? cands[0].visit_uuid : null;
  let reason = '';
  const list = h('div');
  const draw = () => list.replaceChildren(...cands.map((c) => h('button', { type: 'button', class: `ix-radio-row ${pick === c.visit_uuid ? 'on' : ''}`, onclick: () => { pick = c.visit_uuid; draw(); } },
    h('span', { class: 'ix-radio' }), h('span', {}, h('b', {}, c.name), h('div', { class: 'ix-sub' }, `${mdw(pair.planned_date)} 등록`)))));
  draw();
  host.sheet('같이 점검한 기록 고르기', list, field({ label: '사유', placeholder: '예: 짝 점검자와 함께 점검', oninput: (v) => { reason = v; } }),
    h('div', { class: 'ix-sheet-actions' },
      h('button', { type: 'button', class: 'btn sec', onclick: () => host.closeSheet() }, '닫기'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        if (!pick) { host.toast('같이 점검한 기록을 골라 주세요.'); return; }
        const saved = await S.saveDraft(sheetItem(u, 'PAIR_JOIN', { plan: { plan_uuid: pair.plan_uuid }, work: { pair: { visit_uuid: pick, reason: reason.trim() } } }));
        await S.markReady(saved.uuid);
        host.closeSheet(); done(); await reload(); host.onChange(); host.toast('보낼 것에 담았습니다.');
      } }, '같이 점검함')));
}

function openSimpleItem(i) {
  const sc = screen({ title: i.meta.title, onBack: () => sc.el.remove(), menu: i.state === 'READY' ? () => [{ label: '보낼 것에서 빼기', onclick: async () => { await S.deleteDraft(i.uuid); await S.unready(i.uuid); await S.deleteDraft(i.uuid); sc.el.remove(); await reload(); host.onChange(); } }] : null });
  document.body.append(sc.el);
  const w = i.work || {};
  sc.body.replaceChildren(...[
    h('div', { class: 'ix-badges' }, (i.meta.biz || []).map(bizBadge), typeBadge(RS.KIND_LABELS[i.kind]), stateBadge(i.state)),
    h('div', { class: 'ix-meta' }, mdw(i.meta.planDate)),
    i.receipt && i.receipt.reason ? notice(i.receipt.reason, i.state === 'REJECTED' ? 'red' : 'amber') : null,
    i.kind === 'NON_EXECUTION' ? field({ label: '사유', area: true, value: (w.nonExecution || {}).reason, ro: true }) : field({ label: '사유', value: (w.pair || {}).reason, ro: true }),
  ].filter(Boolean));
}

// ── ⑨ 등록한 기록 보기 → [수정] ───────────────────────────────────────────────
function openRecord(r) {
  const b = bundle();
  const e = r.edit;
  const row = r.row || {};
  const d = baseDraft('EDIT', r.inspection_date);
  let meta;
  if (r.kind === 'lottery') {
    const hist = e.history || {};
    const conv = F.lotteryDraftFromRecord(e);
    Object.assign(d, { answers: conv.answers, start: row.visit_started_at || `${r.inspection_date}T09:00`, end: row.visit_ended_time || '', endAuto: false,
      savedPhotos: { store_photo: conv.storePhoto ? [{ id: conv.storePhoto, name: (e.photo_names || {})[conv.storePhoto] || '간판 사진' }] : [],
        ...Object.fromEntries(Object.entries(conv.itemPhotos).map(([k, ids]) => [`photo_${k}`, ids.map((id) => ({ id, name: (e.photo_names || {})[id] || '사진' }))])) } });
    if (e.joint_partner) { d.joint = { ...e.joint_partner, basis_note: '겸업 판매점', ownStore: hist.store_id }; d.jointOn = true; }
    const store = { store_id: hist.store_id, store_name: row.store_name || '', category_id: row.category_id || 'L' };
    // 그 기록의 점검표를 그 판매점 점검표로 쓴다(수정은 그 기록 판).
    b.checklists.lottery = { ...(b.checklists.lottery || {}), [String(hist.store_id)]: e.checklist || (b.checklists.lottery || {})[String(hist.store_id)] };
    meta = { title: store.store_name, biz: lotteryBiz(row), address: row.address || '', inspector: hist.inspector, planDate: r.inspection_date, historyKey: `store:${hist.store_id}`,
      store, businessLabel: store.category_id === 'T' ? '토토' : '로또', plan: { history_id: hist.history_id }, source: { record: { history_id: hist.history_id, store_id: hist.store_id } }, visitType: (hist.inspection_result_obj || {}).visit_type };
  } else {
    const code = r.kind === 'race' ? e.business_type_code : e.form_code;
    const cl = r.kind === 'race' ? (b.checklists.race || {})[code] : (b.checklists.casino || {})[code];
    const conv = r.kind === 'race' ? F.raceDraftFromRecord(e, cl) : F.casinoDraftFromRecord(e, cl);
    Object.assign(d, { answers: conv.answers, start: (e.started_at || '').replace(' ', 'T').slice(0, 16), end: e.ended_time || '', endAuto: false });
    if (conv.casino) d.casino = conv.casino;
    if (conv.savedPhotos) d.savedPhotos = Object.fromEntries(Object.entries(conv.savedPhotos).map(([k, v]) => [`photos_${k}`, v]));
    d.countParentsY = Object.entries(e.items || {}).filter(([, s]) => s.value === 'Y').map(([c]) => c);
    meta = { title: e.venue, biz: [r.kind === 'casino' ? 'CASINO' : code], inspector: (e.participants || []).join(', '), planDate: r.inspection_date, historyKey: `target:${e.target_id}`,
      businessCode: r.kind === 'race' ? code : undefined, formCode: r.kind === 'casino' ? code : undefined, formName: e.form_name, visitType: e.visit_type,
      businessLabel: r.kind === 'race' ? e.business_type_name : '카지노', plan: row.monthly_plan_id ? { monthly_plan_id: row.monthly_plan_id } : {}, source: {} };
  }
  const item = { planKey: null, group: r.kind, kind: 'EDIT', baseVisitUuid: r.visit_uuid, meta, draft: d };
  openEditor(editorCtx(), item, { recordView: true });
}

// ── ⑧ 비계획(수시) 점검 대상 고르기 ─────────────────────────────────────────────
function openAdhocPick() {
  const b = bundle();
  const on = b.head.unplanned || {};
  const sc = screen({ title: '비계획(수시) 점검', onBack: () => sc.el.remove() });
  document.body.append(sc.el);
  const groups = [on.race && 'race', on.casino && 'casino', on.lottery && 'lottery'].filter(Boolean);
  let group = groups[0];
  let q = '';
  const listEl = h('div', { class: 'ix-list' });
  const draw = () => {
    if (group === 'lottery') { sc.el.remove(); lotteryAdhoc(); return; }
    const rows = (b.targets[group] || []).filter((t) => !q || [t.target_name, t.full_address, t.region_name, t.operator_name].some((x) => String(x || '').includes(q)));
    listEl.replaceChildren(...(rows.length ? rows.slice(0, 100).map((t) => h('button', { type: 'button', class: 'ix-li', onclick: () => { sc.el.remove(); startAdhoc(group, t); } },
      h('div', { class: 'main' }, h('div', { class: 'name' }, t.target_name, bizBadge(group === 'casino' ? 'CASINO' : t.business_type_code)),
        h('div', { class: 'meta' }, icon('pin'), t.full_address || t.region_name || '')), icon('go', 'icon go'))) : [emptyState(group === 'casino' ? '검색된 영업장이 없습니다.' : '검색된 점검 장소가 없습니다.')]));
  };
  const tabs = h('div', { class: 'ix-chips' }, groups.map((gname) => h('button', { type: 'button', class: `ix-chip ${gname === group ? 'on' : ''}`,
    onclick: () => { group = gname; tabs.querySelectorAll('.ix-chip').forEach((c, k) => c.classList.toggle('on', groups[k] === gname)); draw(); } },
    { race: '경주류·소싸움', casino: '카지노', lottery: '복권류' }[gname])));
  const search = h('div', { class: 'ix-search' }, icon('search'), field({ placeholder: '지점명·주소·운영기관 (예: 광명, 청도)', aria: '검색', oninput: (v) => { q = v.trim(); draw(); } }));
  sc.body.replaceChildren(groups.length > 1 ? tabs : null, search, listEl);
  draw();
}

function startAdhoc(group, t) {
  const d = baseDraft('AD_HOC', today(host.now()));
  const code = group === 'casino' ? 'CASINO' : t.business_type_code;
  const meta = { title: t.target_name, biz: [code], address: t.full_address || t.region_name || '', inspector: bundle().head.user_name, historyKey: `target:${t.target_id}`,
    businessCode: group === 'race' ? t.business_type_code : undefined, formCode: group === 'casino' ? t.form_code : undefined,
    formName: group === 'casino' ? t.business_type_name : undefined, businessLabel: group === 'casino' ? '카지노' : t.business_type_name, plan: {}, source: { target: t } };
  locate().then((g) => { d.geo = { start: g }; });
  openEditor(editorCtx(), { planKey: null, group, kind: 'NEW', meta, draft: d });
}

/** 함께 나간 경주류·외국인카지노 후보(REQ-1260): 묶음 기록 + 앱에서 접수된 건 — 그날(day) 또는 기간(from~to, 양 끝 포함). 규칙은 forms.js linkVisits. */
function raceVisitsFor(day, from, to) {
  const b = bundle();
  const accepted = V.items.filter((i) => i.state === 'ACCEPTED' && i.receipt && i.receipt.visitUuid)
    .map((i) => ({ group: i.group, formCode: i.meta.formCode, visitUuid: i.receipt.visitUuid, day: (i.draft.start || '').slice(0, 10), title: i.meta.title, business: i.meta.businessLabel }));
  return F.linkVisits(b.records || [], accepted, day ? { from: day, to: day } : { from, to });
}

function lotteryAdhoc() {
  const b = bundle();
  const sc = screen({ title: '비계획(수시) 점검', onBack: () => sc.el.remove() });
  document.body.append(sc.el);
  let linked = null;
  // REQ-1260: 처음 기간은 최근 30일(웹 REQ-1162 와 같음), 고를 수 있는 날은 휴대폰에 실린 기록의 첫 달 1일 ~ 오늘.
  const range = F.linkRange(b.records || [], today(host.now()));
  let from = range.from;
  let to = range.to;
  const dateField = (label, value, set) => field({ label, type: 'date', value, min: range.min, max: range.max, oninput: (v) => { if (v) { set(v); step1(); } } });
  const step1 = () => {
    const visits = raceVisitsFor(null, from, to);
    sc.body.replaceChildren(h('h2', { class: 'ix-sec-title' }, `함께 나간 ${F.LINK_KIND_LABEL}`),
      h('div', { class: 'ix-time' }, dateField('시작일', from, (v) => { from = v; }), h('span', { class: 'tilde' }, '~'), dateField('종료일', to, (v) => { to = v; })),
      visits.length ? h('div', {}, visits.map((v) => h('button', { type: 'button', class: 'ix-radio-row', onclick: () => { linked = v; step2(); } },
        h('span', { class: 'ix-radio' }), h('span', {}, v.label))))
        : from > to ? notice('시작일이 종료일보다 늦습니다.') : notice(`${from} ~ ${to} 안에 등록한 ${F.LINK_KIND_LABEL}이 없습니다`, 'gray', 'info'),
      h('button', { type: 'button', class: 'ix-textbtn', onclick: () => { linked = null; step2(); } }, '잇지 않고 판매점 고르기'));
  };
  const step2 = () => {
    sc.el.remove();
    openStorePick({ title: '비계획(수시) 점검', rows: F.collapsePairs(b.targets.lottery || [], 'L'), collapse: false, single: false, linked,
      onPick: async (stores) => {
        let first = null;
        for (const s of stores) {
          const d = baseDraft('AD_HOC', linked ? linked.day : today(host.now()));
          if (linked) { d.linkedVisitUuid = linked.visit_uuid; d.linkedLabel = linked.label; d.adHocReason = `${linked.kindLabel}(${linked.label.split('(')[0]}, ${linked.day})과 함께 나간 복권 판매점 점검`; }
          const meta = { title: s.store_name, biz: lotteryBiz(s), address: s.full_address || '', inspector: b.head.user_name, historyKey: `store:${s.store_id}`, store: s,
            businessLabel: s.category_id === 'T' ? '토토' : '로또', plan: {}, source: { store: s } };
          const saved = await S.saveDraft({ planKey: null, group: 'lottery', kind: 'NEW', meta, draft: d });
          first = first || saved;
        }
        await reload(); host.onChange();
        if (first) openEditor(editorCtx(), first);
      } });
  };
  step1();
}

/** 판매점 고르기(대체·짝·비계획) — 검색칸 「판매점명 또는 도로명」, single 이면 하나. */
function openStorePick({ title, rows, single, onPick, region }) {
  const sc = screen({ title, onBack: () => sc.el.remove() });
  document.body.append(sc.el);
  let q = '';
  const chosen = new Set();
  const listEl = h('div');
  const btn = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, onclick: () => { sc.el.remove(); onPick(rows.filter((r) => chosen.has(String(r.store_id)))); } }, '선택한 0곳으로 시작');
  const draw = () => {
    const shown = rows.filter((r) => !q || [r.store_name, r.full_address, String(r.store_id)].some((x) => String(x || '').includes(q))).slice(0, 80);
    listEl.replaceChildren(...(shown.length ? shown.map((r) => h('button', { type: 'button', class: `ix-radio-row ${chosen.has(String(r.store_id)) ? 'on' : ''}`, onclick: () => {
      if (single) { sc.el.remove(); onPick([r]); return; }
      const k = String(r.store_id);
      if (chosen.has(k)) chosen.delete(k); else chosen.add(k);
      btn.disabled = !chosen.size; btn.textContent = `선택한 ${chosen.size}곳으로 시작`; draw();
    } }, h('span', { class: single ? 'ix-radio' : 'ix-check' }, single ? null : icon('check')),
      h('span', {}, h('span', { class: 'ix-row' }, h('b', {}, r.store_name), lotteryBiz(r).map(bizBadge)), h('div', { class: 'ix-sub' }, `${r.store_id} · ${r.full_address || ''}`)))) : [emptyState('검색된 판매점이 없습니다')]));
  };
  sc.body.replaceChildren(
    h('div', { class: 'ix-search' }, icon('search'), field({ placeholder: region ? `${region.address1 || ''} ${region.address2 || ''} 판매점명 또는 도로명`.trim() : '판매점명 또는 도로명', aria: '검색', oninput: (v) => { q = v.trim(); draw(); } })), listEl);
  if (!single) sc.setActions(btn);
  draw();
}

// ── [새로 받기] ───────────────────────────────────────────────────────────────
export async function refresh({ quiet = false } = {}) {
  const ctx = host.refreshCtx();
  if (!ctx) { if (!quiet) host.toast('휴대폰 등록을 먼저 해 주세요.'); return null; }
  if (V.refreshing) return null;
  V.refreshing = true;
  host.onChange();
  let r;
  try {
    r = await S.refresh(ctx, { quiet, now: host.now().getTime() });
  } catch (e) {
    r = { kind: 'FAILED', message: (e && e.message) || P.VERIFY_FAILED };
  } finally {
    V.refreshing = false;
  }
  await reload();
  if (!quiet && r.kind !== 'SKIPPED') {
    V.lastMessage = { text: r.message || (r.kind === 'IMPORTED' ? '새 계획을 넣었습니다' : ''), tone: r.kind === 'IMPORTED' || r.kind === 'CURRENT' ? 'gray' : 'red' };
    if (!V.lastMessage.text) V.lastMessage = null;
  }
  host.onChange();
  return r;
}
export const isRefreshing = () => V.refreshing;

// ── ⑩ 결과 보내기 · ⑪ 받은 결과 ──────────────────────────────────────────────
const SEND_CHIPS = [['READY', '보낼 것'], ['SENT', '보냄'], ['REJECTED', '거절'], ['ACCEPTED', '접수됨']];
let sizeCache = { key: '', bytes: 0 };

async function readySize(items) {
  const key = items.map((i) => `${i.uuid}:${i.updatedAt}`).join('|');
  if (sizeCache.key === key) return sizeCache.bytes;
  let bytes = 0;
  for (const i of items) {
    bytes += new TextEncoder().encode(JSON.stringify(RS.visitJson(i))).length;
    for (const p of await S.photoBytes(i)) bytes += p.bytes.length;
  }
  sizeCache = { key, bytes };
  return bytes;
}

export function renderSend(area) {
  const attOf = (st) => V.att.entries.filter((e) => e.state === st);
  const count = (st) => V.items.filter((i) => (st === 'REJECTED' ? ['REJECTED', 'OFFICE'].includes(i.state) : i.state === st)).length + attOf(st).length;
  const ready = V.items.filter((i) => i.state === 'READY');
  const attReady = attOf('READY');
  const sizeEl = h('span', { class: 'ix-sub2' }, '');
  const sendBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: !(ready.length + attReady.length) || null, onclick: () => sendNow(sendBtn) }, '결과 보내기');
  if (ready.length) readySize(ready).then((bytes) => { const n = Math.max(1, Math.ceil(bytes / RS.PART_BYTES)); sizeEl.textContent = `파일 ${n}개 · ${mb(bytes)}`; });
  const out = [];
  const results = V.items.filter((i) => ['ACCEPTED', 'REJECTED', 'OFFICE'].includes(i.state) && i.resultAt);
  if (results.length) {
    const last = Math.max(...results.map((i) => i.resultAt));
    out.push(notice(`결과 확인 ${stampText(last)} · 접수됨 ${count('ACCEPTED')} · 거절 ${count('REJECTED')}`, 'gray', 'info'));
  }
  out.push(h('section', { class: 'ix-group' }, h('div', { class: 'ix-group-head' }, h('span', { class: 'ix-group-title' }, `${ready.length + attReady.length}건`), sizeEl), sendBtn));
  out.push(h('div', { class: 'ix-chips' }, SEND_CHIPS.map(([k, label]) => h('button', { type: 'button', class: `ix-chip ${V.sendTab === k ? 'on' : ''}`,
    onclick: () => { V.sendTab = k; host.onChange(); } }, `${label} ${count(k)}`))));
  const list = V.items.filter((i) => (V.sendTab === 'REJECTED' ? ['REJECTED', 'OFFICE'].includes(i.state) : i.state === V.sendTab))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const attList = V.sendTab === 'REJECTED' ? [] : attOf(V.sendTab).sort((a, b) => b.rec.seq - a.rec.seq);
  if (!list.length && !attList.length) out.push(emptyState({ READY: '보낼 것이 없습니다', SENT: '보낸 건이 없습니다', REJECTED: '거절된 건이 없습니다', ACCEPTED: '접수된 건이 없습니다' }[V.sendTab]));
  else if (V.sendTab === 'REJECTED') out.push(h('div', { class: 'ix-stack' }, list.map(rejectCard)));
  else out.push(h('div', { class: 'ix-list' }, list.map(sendRow), attList.map(attSendRow)));
  area.replaceChildren(...out);
}

/** 출퇴근 줄(REQ-1141) — 눌러 들어갈 곳이 없어 줄만. */
function attSendRow(e) {
  const r = e.rec;
  return h('div', { class: 'ix-li' },
    h('div', { class: 'main' }, h('div', { class: 'name' }, `${r.event === 'IN' ? '출근' : '퇴근'} ${A.hmOf(r.device_time)}`), h('div', { class: 'meta' }, `출퇴근 · ${mdw(r.work_date)}`)),
    h('div', { class: 'ix-li-side' }, stateBadge(e.state)));
}

function kindLine(i) {
  const day = mdw((i.work && i.work.label && i.work.label.date) || (i.draft.start || '').slice(0, 10));
  if (i.kind === 'EDIT') return `수정 · ${day} 기록`;
  if (i.kind === 'NEW') { const n = ((i.work && i.work.photos) || []).length; return `새 등록${n ? ` · 사진 ${n}장` : ''} · ${day}`; }
  return `${RS.KIND_LABELS[i.kind]} · ${day}`;
}

function sendRow(i) {
  const days = i.state === 'SENT' && i.sentAt ? Math.floor((host.now().getTime() - i.sentAt) / 86400000) : 0;
  return h('button', { type: 'button', class: 'ix-li', onclick: () => openItem(i) },
    h('div', { class: 'main' }, h('div', { class: 'name' }, i.meta.title, (i.meta.biz || []).map(bizBadge)), h('div', { class: 'meta' }, kindLine(i))),
    h('div', { class: 'ix-li-side' }, days >= P.RULES.NOT_ACCEPTED_DAYS ? stBadge(`${days}일째 접수 안 됨`, 'amber') : stateBadge(i.state)), icon('go', 'icon go'));
}

function rejectCard(i) {
  const r = i.receipt || {};
  return h('div', { class: 'ix-card ix-stack' },
    h('div', { class: 'ix-between' }, h('span', { class: 'ix-row' }, h('b', {}, i.meta.title), (i.meta.biz || []).map(bizBadge)),
      i.state === 'OFFICE' ? stBadge('사무실 확인 필요', 'amber') : stBadge('거절됨', 'red')),
    h('div', { class: 'ix-sub' }, kindLine(i)),
    i.state === 'OFFICE' ? h('div', { class: 'ix-sub2' }, S.OFFICE_REASONS[r.code] || r.reason || '')
      : notice(r.reason || '거절됨', 'red'),
    i.state === 'REJECTED' ? h('button', { type: 'button', class: 'btn btn-block', onclick: () => openItem(i) }, '고쳐서 다시 보내기') : null,
    i.state === 'OFFICE' && r.reason ? h('div', { class: 'ix-sub' }, r.reason) : null);
}

async function sendNow(btn) {
  const ctx = host.sendCtx();
  if (!ctx) { host.toast('휴대폰 등록을 먼저 해 주세요.'); return; }
  const ready = V.items.filter((i) => i.state === 'READY');
  const attendance = A.readyEntries(V.att).map((e) => e.rec);
  if (!ready.length && !attendance.length) return;
  btn.disabled = true;
  try {
    const { files, skipped } = await RS.buildResultFiles(ready, (i) => S.photoBytes(i), { ...ctx, bundleSeq: V.plan ? V.plan.seq : 0, now: host.now().getTime(),
      attendance, attendancePerFile: A.MAX_PER_FILE });
    for (const s of skipped) host.toast(`${(ready.find((i) => i.uuid === s.uuid) || { meta: {} }).meta.title}: ${s.reason}`);
    for (const f of files) {
      const how = await host.share(f.name, f.bytes, 'application/zip');
      if (how === 'cancelled') { host.toast('보내기를 취소했습니다.'); break; }
      await S.markSent(f.itemUuids, Date.now());
      await AS.markSent(f.attendanceUuids, Date.now());
    }
  } catch (e) {
    host.toast(`결과 파일을 만들지 못했습니다: ${(e && e.message) || e}`);
  }
  await reload();
  host.onChange();
}

/** 시험·진단용 — 지금 보이는 상태. */
export const state = () => V;
