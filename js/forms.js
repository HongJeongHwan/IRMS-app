// REQ-1110 P5·P6 입력 규칙 — PC 등록 화면(templates/race|casino|lottery/inspection_register.html)과 같은 항목·차례·폼 키·화면 확인 문구.
// 화면은 inspect.js 가 그리고, 여기는 「초안(draft) → PC 폼 키(9-4)」와 「보낼 것에 담기 전 확인」만 — 순수 함수라 Node 시험이 그대로 돈다.
// 판정(계획·담당자·점검일·달 잠금·항목 값)은 서버가 PC 와 같은 submit_inspection 으로 한다(설계 5-1). 여기서 새 판단을 만들지 않는다.
//
// 초안 모양(세 묶음 공통): {group, mode: PLANNED|AD_HOC|SUBSTITUTED|EDIT, start:'YYYY-MM-DDTHH:MM', end:'HH:MM', endAuto,
//   adHocReason, editReason, answers: {항목 id: {...}}, photos: {칸 이름: [사진 이름]}, removed: [뺀 저장 사진 id]} + 묶음별 칸.

const pad = (n) => String(n).padStart(2, '0');
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localMinute = (d) => `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const trim = (v) => String(v ?? '').trim();
const isInt = (v, min = 0) => /^\d+$/.test(trim(v)) && Number(trim(v)) >= min;

// ── 점검 시각(static/js/inspected-at.js 와 같은 규칙) ─────────────────────────────
/** 계획일 + 지금 시각(오늘이면 지금). */
export function defaultStart(planDay, now = new Date()) {
  const today = localDay(now);
  const t = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return planDay && planDay !== today ? `${planDay}T${t}` : localMinute(now);
}

const parseStart = (s) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s || '') ? new Date(`${s}:00`) : null);

/** 시작 + 1시간, 그날 23:59 와 지금을 넘지 않게. 시작보다 늦지 않으면 ''. */
export function defaultEnd(start, now = new Date()) {
  const s = parseStart(start);
  if (!s) return '';
  let e = new Date(s.getTime() + 3600000);
  const dayEnd = new Date(s); dayEnd.setHours(23, 59, 0, 0);
  if (e > dayEnd) e = dayEnd;
  if (e > now) e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  if (!(e > s)) return '';
  return `${pad(e.getHours())}:${pad(e.getMinutes())}`;
}

/** REQ-1260: Root 가 아니면 시각 상자 없이 그날 09:00~18:00(서버도 같은 값으로 덮어씀). 계획·대체는 계획일, 비계획은 고른 날짜. */
export const fixedSpan = (day) => ({ start: `${day}T09:00`, end: '18:00', endAuto: false, fixed: true });

/** 시작·끝 확인 → 문구 또는 null. 카지노만 끝이 시작보다 이르면 다음 날(allowNextDay). fixed(09~18 고정)는 날짜만 본다(REQ-1260). */
export function checkTimes(start, end, { allowNextDay = false, fixed = false } = {}, now = new Date()) {
  const s = parseStart(start);
  if (fixed) return !s ? '점검 날짜를 입력해 주세요.' : start.slice(0, 10) > localDay(now) ? '점검 날짜는 미래일 수 없습니다.' : null;
  if (!s) return '점검 시각을 입력해 주세요.';
  if (s > now) return '실제 점검시각은 미래일 수 없습니다.';
  if (!/^\d{2}:\d{2}$/.test(end || '')) return '점검 종료 시각을 입력해 주세요.';
  let e = new Date(`${start.slice(0, 10)}T${end}:00`);
  if (allowNextDay && e < s) e = new Date(e.getTime() + 86400000);
  if (!(e > s)) return '점검 종료 시각은 시작 시각보다 늦어야 합니다.';
  if (e - s > 86400000) return '점검 종료 시각은 시작부터 24시간 안이어야 합니다.';
  if (e > now) return '점검 종료 시각은 미래일 수 없습니다.';
  return null;
}

// ── 복권 비계획 「함께 나간 점검」 후보(REQ-1260, 웹 REQ-1253·1254 와 같은 기준) ─────────────────
export const LINK_KIND_LABEL = '경주류·외국인카지노 점검';
export const LINK_RECENT_DAYS = 30;
/** 외국인 카지노 = 외국인 점검표(CASINO_FOREIGN…) — 웹 casino_scope.foreign_sector_sql 과 같은 기준(강원랜드는 내국인 점검표라 빠짐). */
export const isForeignCasinoForm = (code) => String(code || '').startsWith('CASINO_FOREIGN');
/** 묶음 머리 is_root(REQ-1260) — 칸이 없는 옛 묶음은 Root 아님. */
export const isRootHead = (head) => !!head && (head.is_root === 1 || head.is_root === true);
const linkKind = (group, formCode) => (group === 'race' ? '경주류 점검' : group === 'casino' && isForeignCasinoForm(formCode) ? '외국인카지노 점검' : null);

/** records = 묶음 records 줄, accepted = 앱에서 접수된 새 등록 [{group, formCode, visitUuid, day, title, business}]. 기간 양 끝 포함, 새것부터. */
export function linkVisits(records, accepted, { from, to }) {
  const inRange = (d0) => !!d0 && (!from || d0 >= from) && (!to || d0 <= to);
  const out = [];
  for (const r of records) {
    const row = r.row || {};
    const kindLabel = linkKind(r.kind, row.form_code);
    // 경주류 완료 줄은 점검일 대신 started_at 을 싣는다.
    const d0 = String(r.inspection_date || row.started_at || '').slice(0, 10);
    if (!kindLabel || !r.visit_uuid || !inRange(d0)) continue;
    const business = r.kind === 'casino' ? '외국인카지노' : row.business_type_name;
    out.push({ visit_uuid: r.visit_uuid, label: `${row.venue}(${business}) · ${d0}`, day: d0, kindLabel, region: row });
  }
  for (const i of accepted) {
    const kindLabel = linkKind(i.group, i.formCode);
    if (!kindLabel || !inRange(i.day) || out.some((o) => o.visit_uuid === i.visitUuid)) continue;
    out.push({ visit_uuid: i.visitUuid, label: `${i.title}(${i.group === 'casino' ? '외국인카지노' : i.business}) · ${i.day}`, day: i.day, kindLabel });
  }
  return out.sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0));
}

/** 처음 기간(최근 30일 ~ 오늘)과 고를 수 있는 범위(휴대폰에 실린 기록의 첫 달 1일 ~ 오늘). */
export function linkRange(records, todayDay) {
  const back = new Date(`${todayDay}T00:00:00`);
  back.setDate(back.getDate() - LINK_RECENT_DAYS);
  const recent = localDay(back);
  const months = records.map((r) => r.month).filter((m) => /^\d{4}-\d{2}$/.test(m || '')).sort();
  const min = months.length ? `${months[0]}-01` : recent;
  return { from: recent > min ? recent : min, to: todayDay, min, max: todayDay };
}

/** 「1319 → 13:19」(static/js/common-ui.js 시각 글자 칸과 같음). blur=true 면 시를 두 자리로. */
export function timeText(value, blur = false) {
  const raw = String(value || '');
  if (blur) {
    const m = /^(\d):(\d{2})$/.exec(raw);
    return m ? `0${m[1]}:${m[2]}` : raw;
  }
  const d = raw.replace(/\D/g, '').slice(0, 4);
  if (d.length < 3) return d;
  const h = Number(d.slice(0, -2));
  const m = Number(d.slice(-2));
  return h < 24 && m < 60 ? `${d.slice(0, -2)}:${d.slice(-2)}` : d;
}

const withMore = (problems) => (problems.length ? { message: problems[0].message + (problems.length > 1 ? ` (외 ${problems.length - 1}건)` : ''), keys: problems.map((p) => p.key) } : null);

function commonHead(d, { allowNextDay = false } = {}, now) {
  if (d.mode === 'AD_HOC' && !trim(d.adHocReason)) return { message: '비계획(수시) 점검 사유를 입력해 주세요.', keys: ['adHocReason'] };
  const t = checkTimes(d.start, d.end, { allowNextDay, fixed: !!d.fixed }, now);
  if (t) return { message: t, keys: [t.includes('종료') ? 'end' : 'start'] };
  return null;
}
const editTail = (d) => (d.mode === 'EDIT' && !trim(d.editReason) ? { message: '수정 사유를 적어 주세요.', keys: ['editReason'] } : null);

export const TYPE_LABELS = { PLANNED: '계획점검', AD_HOC: '비계획(수시)점검', SUBSTITUTED: '대체점검' };
export const CONFIRM_EDIT = '고친 내용을 저장할까요? 저장하면 통계와 보고서에 바로 반영되고, 고치기 전 내용은 「이전 이력」으로 남습니다.';

// ══ 경주류·소싸움(race) ════════════════════════════════════════════════════════
/** 점검표 → 그릴 차례 {groups:[{title, items:[{item, no, countItem}]}], other:[item], facility:[item]}. */
export function raceLayout(checklist) {
  const items = (checklist && checklist.items) || [];
  const codes = new Set(items.map((i) => i.item_code));
  const countFor = {};
  for (const it of items) if (it.result_type !== 'YN' && it.count_for && codes.has(it.count_for)) countFor[it.count_for] = it;
  const groups = [];
  const other = [];
  const facility = [];
  let no = 0;
  for (const it of items) {
    if (it.result_type !== 'YN') { if (!(it.count_for && codes.has(it.count_for))) facility.push(it); continue; }
    if (it.is_other_finding) { other.push(it); continue; }
    no += 1;
    const title = it.category_name || '';
    if (!groups.length || groups[groups.length - 1].title !== title) groups.push({ title, items: [] });
    groups[groups.length - 1].items.push({ item: it, no, countItem: countFor[it.item_code] || null });
  }
  return { groups, other, facility };
}

export const raceRowBlank = (item) => ({ other_kind: '', race_name: '', occurred_time_text: '', location_text: '', method_code: item.default_method || '',
  occurrence_count: '2', terminal_no: '', appearance_text: '', handling_text: '', terminals: [] }); // REQ-1121: 새 적발 줄 총 회수 기본 2(PC 와 같음)

/**
 * REQ-1120 「방법」 고르기 — 고를 수 있는 것은 유인·무인뿐(혼합은 빼고), 발매기 줄이 유인·무인으로 섞이면 혼합이 저절로 정해진다(raceRowDerived).
 * 지금 값이 혼합이면(섞인 발매기 줄 또는 발매기를 나누지 않은 옛 기록) 「혼합」을 그대로 보이게 그 한 칸만 더한다. 보내는 값(method_code)은 PC 와 같다.
 */
export function methodOptions(methods, current) {
  const list = (methods || []).map((m) => ({ value: m.code, label: m.label }));
  const pick = list.filter((m) => m.value !== 'MIXED');
  if (current === 'MIXED') pick.push(list.find((m) => m.value === 'MIXED') || { value: 'MIXED', label: '혼합' });
  return pick;
}

const usedTerminals = (row) => (row.terminals || []).filter((t) => trim(t.no) || trim(t.count));

/** 발매기 줄이 있으면 총 회수 = 회수 합(빈칸은 1), 방법 = 같으면 그 방법·다르면 혼합(PC syncTerminalTotal·syncTerminalMethod). */
export function raceRowDerived(row) {
  const used = (row.terminals || []).filter((t) => trim(t.no) || trim(t.count) || trim(t.time) || trim(t.place));
  if (!used.length) return { total: row.occurrence_count, method: row.method_code, locked: false, methodLocked: false };
  const total = String(used.reduce((s, t) => s + (parseInt(t.count, 10) || 1), 0));
  const methods = [...new Set(used.map((t) => t.method).filter(Boolean))];
  const method = methods.length > 1 ? 'MIXED' : methods.length === 1 ? methods[0] : row.method_code;
  return { total, method, locked: true, methodLocked: methods.length > 0 };
}

function raceRowOut(item, row) {
  const out = {};
  if (item.is_other_finding) out.other_kind = trim(row.other_kind);
  const terminals = usedTerminals(row).map((t) => ({ no: trim(t.no), count: trim(t.count), time: trim(t.time), place: trim(t.place), method: trim(t.method) }));
  const dv = raceRowDerived(row);
  Object.assign(out, {
    race_name: trim(row.race_name), occurred_time_text: trim(row.occurred_time_text), location_text: trim(row.location_text),
    method_code: trim(dv.method), occurrence_count: trim(dv.locked ? dv.total : row.occurrence_count), terminal_no: dv.locked ? '' : trim(row.terminal_no),
    appearance_text: trim(row.appearance_text), handling_text: trim(row.handling_text),
  });
  if (terminals.length) out.terminals = terminals;
  return out;
}

function raceEntry(item, a) {
  if (!a || a.value !== 'Y') return { checklist_item_id: item.checklist_item_id, value: 'N' };
  if (item.simple_text_photo) return { checklist_item_id: item.checklist_item_id, value: 'Y', action: 'FINDING', comment: trim(a.comment), violations: [] };
  const e = { checklist_item_id: item.checklist_item_id, value: 'Y', action: a.action === 'GUIDANCE' ? 'GUIDANCE' : 'FINDING' };
  if (!item.implied_comment) e.comment = trim(a.comment);
  e.violations = (a.rows || []).map((r) => raceRowOut(item, r));
  return e;
}

export function raceResults(d, checklist) {
  const L = raceLayout(checklist);
  const ans = d.answers || {};
  const out = [];
  for (const g of L.groups) {
    for (const { item, countItem } of g.items) {
      out.push(raceEntry(item, ans[item.checklist_item_id]));
      if (countItem) out.push({ checklist_item_id: countItem.checklist_item_id, value: trim((ans[countItem.checklist_item_id] || {}).value) });
    }
  }
  for (const it of L.other) out.push(raceEntry(it, ans[it.checklist_item_id]));
  for (const it of L.facility) out.push({ checklist_item_id: it.checklist_item_id, value: trim((ans[it.checklist_item_id] || {}).value) });
  return out;
}

export function raceValidate(d, checklist, now = new Date()) {
  const head = commonHead(d, {}, now);
  if (head) return head;
  const L = raceLayout(checklist);
  const ans = d.answers || {};
  const problems = [];
  const cards = [...L.groups.flatMap((g) => g.items), ...L.other.map((item) => ({ item, countItem: null }))];
  for (const { item, countItem } of cards) {
    const a = ans[item.checklist_item_id] || {};
    const label = item.is_other_finding ? '기타 지적' : item.item_text;
    const key = `item-${item.checklist_item_id}`;
    if (a.value === 'Y' && !item.simple_text_photo) {
      const rows = a.rows || [];
      let msg = null;
      if (!rows.length) msg = `${label}: 지적 내역을 한 건 이상 입력해 주세요.`;
      else if (item.requires_method && rows.some((r) => !trim(raceRowDerived(r).method))) msg = `${label}: 지적마다 방법(유인·무인)을 골라 주세요.`;
      else if (item.is_other_finding && rows.some((r) => !trim(r.other_kind))) msg = '기타 지적: 지적마다 구분을 골라 주세요.';
      else if (rows.some((r) => usedTerminals(r).some((t) => trim(t.count) && !trim(t.no)))) msg = `${label}: 회수를 적은 발매기 줄에는 발매기번호도 적어 주세요.`;
      else if (rows.some((r) => usedTerminals(r).some((t) => trim(t.count) && !isInt(t.count, 1)))) msg = `${label}: 발매기 회수는 1 이상의 숫자로 적어 주세요.`;
      else if (rows.some((r) => !usedTerminals(r).length && trim(r.occurrence_count) && !isInt(r.occurrence_count, 1))) msg = `${label}: 총 회수는 1 이상의 숫자로 적어 주세요.`;
      if (msg) { problems.push({ key, message: msg }); continue; }
    }
    if (countItem && a.value === 'Y' && !trim((ans[countItem.checklist_item_id] || {}).value)) {
      problems.push({ key, message: `${label}: 위반이면 ${countItem.item_text}를 입력해 주세요.` });
    }
  }
  const more = withMore(problems);
  if (more) return more;
  const numbers = [...L.groups.flatMap((g) => g.items.map((x) => x.countItem).filter(Boolean)), ...L.facility];
  for (const it of numbers) {
    const v = trim((ans[it.checklist_item_id] || {}).value);
    if (v && !isInt(v)) return { message: `${it.item_text}: 0 이상의 정수로 적어 주세요.`, keys: [`item-${it.checklist_item_id}`] };
  }
  return editTail(d);
}

/** 경주류 폼(9-4). ctx = {row(계획 칸)|target(비계획 대상)|record(수정)}. 사진 칸 = photos_<항목 id>(위반 항목만). */
export function raceForm(d, checklist, ctx = {}) {
  const form = {};
  if (d.mode === 'PLANNED') { form.visit_type = 'PLANNED'; form.monthly_plan_id = String(ctx.row.monthly_plan_id); }
  if (d.mode === 'AD_HOC') { form.visit_type = 'AD_HOC'; form.target_id = String(ctx.target.target_id); form.ad_hoc_reason = trim(d.adHocReason); }
  form.results = JSON.stringify(raceResults(d, checklist));
  form.inspected_at = d.start;
  form.inspected_end = d.end;
  if (d.mode === 'EDIT') {
    form.edit_reason = trim(d.editReason);
    if ((d.removed || []).length) form.remove_attachments = JSON.stringify(d.removed);
  }
  return { form, photos: photoFields(d, (id) => (d.answers[id] || {}).value === 'Y', 'photos_') };
}

function photoFields(d, keep, prefix) {
  const out = [];
  for (const [field, files] of Object.entries(d.photos || {})) {
    if (field === 'store_photo') { for (const f of files) out.push({ field, file: f }); continue; }
    const m = /^photos?_(\d+)$/.exec(field);
    if (!m || !keep(Number(m[1]))) continue;
    for (const f of files) out.push({ field: `${prefix}${m[1]}`, file: f });
  }
  return out;
}

/** 수정 열기 — record_for_edit(묶음 records[].edit) → 초안 answers(항목 코드로 찾음, PC 와 같음). */
export function raceDraftFromRecord(edit, checklist) {
  const answers = {};
  const savedPhotos = {};
  for (const it of (checklist && checklist.items) || []) {
    const s = (edit.items || {})[it.item_code];
    if (!s) continue;
    const rows = (s.violations || []).map((v) => {
      const terms = (v.terminals || []).map((t) => ({ no: String(t.no ?? ''), count: String(t.count ?? ''), time: t.time || '', place: t.place || '', method: t.method || '' }));
      return { other_kind: v.other_kind || '', race_name: v.race_name || '', occurred_time_text: v.occurred_time_text || '', location_text: v.location_text || '',
        method_code: v.method_code || '', occurrence_count: String(v.occurrence_count ?? '1'), terminal_no: terms.length === 1 ? terms[0].no : (terms.length ? '' : (v.terminal_no || '')),
        appearance_text: v.appearance_text || '', handling_text: v.handling_text || '', terminals: terms.length > 1 ? terms : [] };
    });
    answers[it.checklist_item_id] = { value: it.result_type === 'YN' ? (s.value || 'N') : String(s.value ?? ''), action: s.action || 'FINDING', comment: s.comment || '', rows };
    if ((s.photos || []).length) savedPhotos[it.checklist_item_id] = s.photos.map((id) => ({ id, name: (s.photo_names || {})[id] || '사진' }));
  }
  return { answers, savedPhotos };
}

// ══ 카지노(casino) ════════════════════════════════════════════════════════════
export const DOMESTIC_FORM = 'CASINO_DOMESTIC_DAILY';
export const TABLE_DUTY = [{ value: '', label: '해당 없음' }, { value: '18시 이후', label: '18시 이후' }];
export const WEEKLY = [
  { key: 'unprocessed_count', label: '미처리 건수' }, { key: 'alarm_count', label: '알람 건수' },
];
export const ENTRY = [
  { key: 'entry_caution_count', label: '주의' }, { key: 'entry_week_count', label: '1주 이상' }, { key: 'entry_month_count', label: '1개월 이상' },
];

export const casinoRowBlank = (item) => ({ category_code: item.fixed_category || '', subtype_code: '', occurred_time_text: '', occurrence_count: '1',
  game_spot_a: '', game_time_a: '', game_spot_b: '', game_time_b: '', location_text: '', violation_summary: '', appearance_text: '', handling_text: '',
  monitor: '', incident_no: '', receiver_name: '', customer_name: '', remark: '' });

export function casinoLayout(checklist) {
  const items = (checklist && checklist.items) || [];
  const yn = [];
  const numbers = [];
  let no = 0;
  for (const it of items) {
    if (it.result_type === 'YN') { no += 1; yn.push({ item: it, no }); } else numbers.push(it);
  }
  const groups = [];
  for (const x of yn) {
    const title = x.item.category_name || '';
    if (!groups.length || groups[groups.length - 1].title !== title) groups.push({ title, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  return { groups, numbers };
}

export const casinoChildren = (checklist, code) => {
  const c = ((checklist && checklist.categories) || []).find((x) => x.code === code);
  return c ? c.children || [] : [];
};
export const isMultiGame = (checklist, row) => !!((checklist && checklist.multi_game_spot_labels) || {})[row.subtype_code];

function casinoRowOut(item, row, checklist) {
  const mg = isMultiGame(checklist, row);
  const out = { category_code: item.fixed_category || trim(row.category_code), subtype_code: trim(row.subtype_code), occurred_time_text: trim(row.occurred_time_text),
    occurrence_count: trim(row.occurrence_count) };
  if (mg) Object.assign(out, { game_spot_a: trim(row.game_spot_a), game_time_a: trim(row.game_time_a), game_spot_b: trim(row.game_spot_b), game_time_b: trim(row.game_time_b) });
  else Object.assign(out, { location_text: trim(row.location_text), violation_summary: trim(row.violation_summary) });
  Object.assign(out, { appearance_text: trim(row.appearance_text), handling_text: trim(row.handling_text), monitor: trim(row.monitor), incident_no: trim(row.incident_no),
    receiver_name: trim(row.receiver_name), customer_name: trim(row.customer_name), remark: trim(row.remark) });
  return out;
}

export function casinoResults(d, checklist) {
  const L = casinoLayout(checklist);
  const ans = d.answers || {};
  const out = [];
  for (const g of L.groups) {
    for (const { item } of g.items) {
      const a = ans[item.checklist_item_id] || {};
      if (a.value !== 'Y') { out.push({ checklist_item_id: item.checklist_item_id, value: 'N' }); continue; }
      out.push({ checklist_item_id: item.checklist_item_id, value: 'Y', action: a.action === 'GUIDANCE' ? 'GUIDANCE' : 'FINDING', comment: trim(a.comment),
        violations: (a.rows || []).map((r) => casinoRowOut(item, r, checklist)) });
    }
  }
  for (const it of L.numbers) out.push({ checklist_item_id: it.checklist_item_id, value: trim((ans[it.checklist_item_id] || {}).value) });
  return out;
}

export function casinoValidate(d, checklist, formCode, now = new Date()) {
  const head = commonHead(d, { allowNextDay: true }, now);
  if (head) return head;
  const L = casinoLayout(checklist);
  const ans = d.answers || {};
  const problems = [];
  for (const g of L.groups) {
    for (const { item } of g.items) {
      const a = ans[item.checklist_item_id] || {};
      if (a.value !== 'Y') continue;
      const rows = a.rows || [];
      const key = `item-${item.checklist_item_id}`;
      const cat = (r) => item.fixed_category || trim(r.category_code);
      const live = (r) => casinoChildren(checklist, cat(r)).filter((c) => !c.retired || c.code === r.subtype_code);
      if (!rows.length) problems.push({ key, message: `${item.item_text}: 지적 내역을 한 건 이상 입력해 주세요.` });
      else if (rows.some((r) => !cat(r))) problems.push({ key, message: `${item.item_text}: 지적마다 위반 분류를 골라 주세요.` });
      else if (rows.some((r) => live(r).length && !trim(r.subtype_code))) problems.push({ key, message: `${item.item_text}: 지적마다 세부 구분을 골라 주세요.` });
    }
  }
  const more = withMore(problems);
  if (more) return more;
  // 칸 제약(PC 는 브라우저 검사 — 같은 한도를 같은 칸 이름으로).
  for (const g of L.groups) {
    for (const { item } of g.items) {
      const a = ans[item.checklist_item_id] || {};
      if (a.value !== 'Y') continue;
      for (const r of a.rows || []) {
        if (trim(r.occurrence_count) && !isInt(r.occurrence_count, 1)) return { message: '횟수: 1 이상의 정수로 적어 주세요.', keys: [`item-${item.checklist_item_id}`] };
        if (trim(r.remark).length > 200) return { message: '비고: 200자까지 적을 수 있습니다.', keys: [`item-${item.checklist_item_id}`] };
      }
    }
  }
  for (const it of L.numbers) {
    const v = trim((ans[it.checklist_item_id] || {}).value);
    if (it.result_type === 'NUMBER' && v && !isInt(v)) return { message: `${it.item_text}: 0 이상의 정수로 적어 주세요.`, keys: [`item-${it.checklist_item_id}`] };
  }
  if (formCode === DOMESTIC_FORM) {
    for (const f of [...WEEKLY, ...ENTRY]) {
      const v = trim((d.casino || {})[f.key]);
      if (v && !(isInt(v) && Number(v) <= 999)) return { message: `${f.label}: 0부터 999까지 적을 수 있습니다.`, keys: [f.key] };
    }
    if (trim((d.casino || {}).member_room_note).length > 200) return { message: '회원실 점검 결과는 200자까지 적을 수 있습니다.', keys: ['member_room_note'] };
  }
  if (trim((d.casino || {}).overall_comment).length > 2000) return { message: '특이사항은 2000자까지 적을 수 있습니다.', keys: ['overall_comment'] };
  return editTail(d);
}

/** 카지노 폼 — 사진 없음(PC 와 같이 받으면 거절). 외국인 점검표면 내국인 전용 칸의 키를 보내지 않는다. */
export function casinoForm(d, checklist, formCode, ctx = {}) {
  const form = {};
  const x = d.casino || {};
  if (d.mode === 'PLANNED') { form.visit_type = 'PLANNED'; form.monthly_plan_id = String(ctx.row.monthly_plan_id); }
  if (d.mode === 'AD_HOC') { form.visit_type = 'AD_HOC'; form.target_id = String(ctx.target.target_id); form.ad_hoc_reason = trim(d.adHocReason); }
  form.results = JSON.stringify(casinoResults(d, checklist));
  form.inspected_at = d.start;
  form.inspected_end = d.end;
  form.table_duty = x.table_duty || '';
  form.overall_comment = trim(x.overall_comment);
  if (formCode === DOMESTIC_FORM) {
    for (const k of ['unprocessed_count', 'alarm_count', 'member_room_note', 'entry_caution_count', 'entry_week_count', 'entry_month_count']) form[k] = trim(x[k]);
  }
  if (d.mode === 'EDIT') form.edit_reason = trim(d.editReason);
  return { form, photos: [] };
}

export function casinoDraftFromRecord(edit, checklist) {
  const answers = {};
  for (const it of (checklist && checklist.items) || []) {
    const s = (edit.items || {})[it.item_code];
    if (!s) continue;
    const rows = (s.violations || []).map((v) => ({ ...casinoRowBlank(it), ...Object.fromEntries(Object.keys(casinoRowBlank(it)).map((k) => [k, v[k] == null ? '' : String(v[k])])) }));
    answers[it.checklist_item_id] = { value: s.value || (it.result_type === 'YN' ? 'N' : ''), action: s.action || 'FINDING', comment: s.comment || '', rows };
  }
  const w = edit.weekly_note || {};
  const s = (v) => (v == null ? '' : String(v));
  return { answers, casino: { table_duty: edit.table_duty || '', overall_comment: edit.overall_comment || '', unprocessed_count: s(w.unprocessed_count), alarm_count: s(w.alarm_count),
    member_room_note: w.member_room_note || '', entry_caution_count: s(w.entry_caution_count), entry_week_count: s(w.entry_week_count), entry_month_count: s(w.entry_month_count) } };
}

// ══ 복권류(lottery) ═══════════════════════════════════════════════════════════
export const AMOUNT_ITEM_CODES = ['LOT-03', 'TOT-02'];
export const isAmountItem = (code) => AMOUNT_ITEM_CODES.includes(trim(code).toUpperCase());
export const SUBSTITUTION_REASONS = [
  { value: '폐업 확인', label: '폐업 확인' }, { value: '장기 휴업/영업 중단', label: '장기 휴업 / 영업 중단' },
  { value: '타 지역 이전', label: '타 지역 이전' }, { value: '대표자 부재/점검 거부', label: '대표자 부재 / 점검 거부' }, { value: '기타', label: '기타 직접 입력' },
];
export const amountDigits = (v) => String(v || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
export const amountWithCommas = (v) => { const d = amountDigits(v); return d ? Number(d).toLocaleString('ko-KR') : ''; };
const businessOf = (item) => (item.business_type_code === 'LOTTERY' ? 'L' : 'T');

/**
 * 그릴 점검표(LOT-Q1: 로또·토토 구매자 칸이 함께면 TOT-N1 뺌). 겸업이면 로또 → 토토 차례, 번호는 업종마다 1부터.
 * own = 이 판매점 점검표 배열, partner = 짝 업종 점검표 배열(겸업 켜짐일 때만).
 */
export function lotteryLayout(own, partner = null) {
  let list = [...(own || [])];
  if (partner) {
    const ownBiz = new Set(list.map((x) => x.business_type_code));
    list = [...list, ...partner.filter((x) => !ownBiz.has(x.business_type_code))];
    list.sort((a, b) => (businessOf(a) === businessOf(b) ? 0 : businessOf(a) === 'L' ? -1 : 1));
  }
  const codes = new Set(list.map((x) => x.item_code));
  if (codes.has('LOT-N1') && codes.has('TOT-N1')) list = list.filter((x) => x.item_code !== 'TOT-N1');
  const sections = [];
  for (const item of list) {
    const biz = partner ? businessOf(item) : '';
    if (!sections.length || sections[sections.length - 1].biz !== biz) sections.push({ biz, items: [] });
    const s = sections[sections.length - 1];
    s.items.push({ item, no: s.items.length + 1 });
  }
  return { sections, items: list };
}

export function lotteryResults(d, layout) {
  const ans = d.answers || {};
  return layout.items.map((item) => {
    const a = ans[item.checklist_id] || {};
    if (item.shared_buyer_count) {
      return { checklist_id: String(item.checklist_id), value: a.value == null || a.value === 'N' ? '' : String(a.value), comment: null, count: null, amount: '', penalty_level: null, follow_up: null, due_date: null };
    }
    const yn = item.checklist_type === 'Y/N';
    const amount = isAmountItem(item.item_code);
    return { checklist_id: String(item.checklist_id), value: yn ? (a.value === 'Y' ? 'Y' : 'N') : trim(a.value), comment: String(a.comment ?? ''),
      count: amount ? null : String(a.count ?? '1'), amount: amount ? amountDigits(a.amount) : '', penalty_level: a.penalty || '지적', follow_up: null, due_date: null };
  });
}

/** 복권 확인(PC 차례 1~9). photosLeft = 저장 간판 사진이 남았나(수정). */
export function lotteryValidate(d, layout, { photosLeft = false } = {}, now = new Date()) {
  if (d.mode === 'SUBSTITUTED' && !d.substitute) return { message: '대체 판매점이 지정되지 않았습니다. [대체 판매점 검색/지정]을 통해 판매점을 선택해주세요.', keys: ['substitute'] };
  if (d.mode === 'SUBSTITUTED' && !substitutionValue(d)) return { message: '대체 점검 사유를 입력해 주세요. 「기타 직접 입력」을 골랐으면 상세 사유를 적어 주세요.', keys: ['substitutionDetail'] };
  if (!((d.photos || {}).store_photo || []).length && !photosLeft) return { message: '판매점 현장 간판/전경 사진은 필수입니다. 사진을 첨부해 주세요.', keys: ['store_photo'] };
  const head = commonHead(d, {}, now);
  if (head) return head;
  const ans = d.answers || {};
  const problems = [];
  for (const s of layout.sections) {
    for (const { item, no } of s.items) {
      if (item.shared_buyer_count) continue;
      const a = ans[item.checklist_id] || {};
      const name = `${no}. ${item.checklist_name}`;
      const key = `item-${item.checklist_id}`;
      if (item.checklist_type !== 'Y/N') {
        if (trim(a.value) === '') problems.push({ key, message: `${name}: 값을 입력해 주세요(없으면 0).` });
        else if (!isInt(a.value)) problems.push({ key, message: `${name}: 0 이상의 정수로 적어 주세요.` });
        continue;
      }
      if (a.value !== 'Y') continue;
      if (isAmountItem(item.item_code)) {
        const v = amountDigits(a.amount);
        if (!v || Number(v) < 1) problems.push({ key, message: `${name}: 판매금액(원)을 숫자로 적어 주세요.` });
        else if (Number(v) > 9999999999) problems.push({ key, message: `${name}: 판매금액(원)이 너무 큽니다.` });
      } else if (!/^\d+$/.test(trim(a.count ?? '1')) || Number(a.count ?? 1) < 1 || Number(a.count ?? 1) > 99) {
        problems.push({ key, message: `${name}: 적발 건수를 1~99 사이의 숫자로 적어 주세요.` });
      }
    }
  }
  return withMore(problems) || editTail(d);
}

export const substitutionValue = (d) => (d.substitutionReason === '기타' ? trim(d.substitutionDetail) : trim(d.substitutionReason));

/** 복권 폼. ctx = {row(배정 줄, 대체면 원래 배정)|store(비계획 판매점)|record(수정 — history)}. */
export function lotteryForm(d, layout, ctx = {}) {
  const form = {};
  if (d.mode === 'PLANNED') Object.assign(form, { visit_type: 'PLANNED', history_id: String(ctx.row.history_id), store_id: String(ctx.row.store_id) });
  if (d.mode === 'EDIT') Object.assign(form, { visit_type: 'PLANNED', history_id: String(ctx.record.history_id), store_id: String(ctx.record.store_id) });
  if (d.mode === 'AD_HOC') Object.assign(form, { visit_type: 'AD_HOC', history_id: 'new', store_id: String(ctx.store.store_id), ad_hoc_reason: trim(d.adHocReason), linked_visit_uuid: d.linkedVisitUuid || '' });
  if (d.mode === 'SUBSTITUTED') {
    Object.assign(form, { visit_type: 'SUBSTITUTED', history_id: 'new', store_id: String(d.substitute.store_id), original_history_id: String(ctx.row.history_id),
      original_store_id: String(ctx.row.store_id), substitution_reason: substitutionValue(d) });
  }
  if (d.jointOn && d.joint) form.joint_store_id = String(d.joint.store_id);
  form.results = JSON.stringify(lotteryResults(d, layout));
  form.inspected_at = d.start;
  form.inspected_end = d.end;
  if (d.mode === 'EDIT') {
    form.edit_reason = trim(d.editReason);
    if ((d.removed || []).length) form.remove_attachments = JSON.stringify(d.removed);
  }
  return { form, photos: photoFields(d, (id) => (d.answers[id] || {}).value === 'Y', 'photo_') };
}

// ── 복권 「미점검(방문만)」(REQ-1139, PC REQ-1138 saveVisitOnly) ─────────────────────────────────
export const VISIT_MEMO_MAX = 500;

/** 미점검 확인 — 점검 시각만 필수, 끝 시각은 적었을 때만 본다. 점검표·사진·사유는 보지 않는다. */
export function lotteryVisitOnlyValidate(d, now = new Date()) {
  const s = parseStart(d.start);
  const fixedProblem = d.fixed && checkTimes(d.start, d.end, { fixed: true }, now);
  if (fixedProblem) return { message: fixedProblem, keys: ['start'] };
  if (!s) return { message: '점검 시각을 입력해 주세요.', keys: ['start'] };
  if (!d.fixed && s > now) return { message: '실제 점검시각은 미래일 수 없습니다.', keys: ['start'] };
  if (trim(d.end) && !d.fixed) {
    const t = checkTimes(d.start, d.end, {}, now);
    if (t) return { message: t, keys: ['end'] };
  }
  // REQ-1187: 미점검도 간판/전경 사진 필수(점검과 같은 문장)
  if (!((d.photos || {}).store_photo || []).length) return { message: '판매점 현장 간판/전경 사진은 필수입니다. 사진을 첨부해 주세요.', keys: ['store_photo'] };
  if (trim(d.visitMemo).length > VISIT_MEMO_MAX) return { message: `메모는 ${VISIT_MEMO_MAX}자까지 적을 수 있습니다.`, keys: ['visitMemo'] };
  return null;
}

/** 미점검 폼(PC 와 같은 키) — 계획 배정이면 history_id, 비계획이면 store_id. 사진은 간판/전경 한 장(필수, REQ-1187). */
export function lotteryVisitOnlyForm(d, ctx = {}) {
  const form = d.mode === 'PLANNED' && ctx.row ? { history_id: String(ctx.row.history_id) } : { store_id: String((ctx.store || ctx.row || {}).store_id || '') };
  Object.assign(form, { inspected_at: d.start, inspected_end: trim(d.end), visit_memo: trim(d.visitMemo) });
  const photos = ((d.photos || {}).store_photo || []).slice(0, 1).map((file) => ({ field: 'store_photo', file }));
  return { form, photos };
}

/** 미점검 확인 창 글(PC 확인 창과 같은 뜻, 계획 배정이면 미실시로 닫힘을 덧붙임). */
export const lotteryVisitOnlyConfirm = (d) => '미점검(방문)으로 보냅니다. 점검결과·통계에는 들어가지 않고 방문기록으로만 남습니다.'
  + (d.mode === 'PLANNED' ? '\n이 계획은 미실시로 닫힙니다.' : '');

/** 복권 확인 창 글(대체·비계획·수정 + 겸업 덧붙임). */
export function lotteryConfirm(d) {
  let t = d.mode === 'SUBSTITUTED' ? `[대체점검] 원래 판매점은 불능 처리되며, [${d.substitute.store_name}] 판매점으로 점검 결과가 등록됩니다. 제출할까요?`
    : d.mode === 'AD_HOC' ? '[비계획 수시점검] 점검 결과를 등록할까요?' : d.mode === 'EDIT' ? CONFIRM_EDIT : '점검 결과를 등록할까요?';
  if (d.jointOn && d.joint) t += `\n겸업 판매점 [${d.joint.store_name}]의 ${d.joint.category_id === 'L' ? '로또' : '토토'} 점검도 함께 기록합니다.`;
  return t;
}

export const raceConfirm = (d) => (d.mode === 'AD_HOC' ? '[비계획 수시점검] 점검 결과를 등록할까요?' : d.mode === 'EDIT' ? CONFIRM_EDIT : '점검 결과를 등록할까요?');

export function lotteryDraftFromRecord(edit) {
  const answers = {};
  for (const x of edit.details || []) {
    answers[x.checklist_id] = { value: x.result_value || 'N', comment: x.inspector_comment || '', penalty: x.penalty_level || '지적',
      count: String(x.violation_count || 1), amount: x.overlimit_amount ? amountWithCommas(x.overlimit_amount) : '' };
  }
  const obj = (edit.history || {}).inspection_result_obj || {};
  return { answers, itemPhotos: obj.item_photos || {}, storePhoto: obj.store_photo || null };
}

/** 겸업 짝 두 줄을 한 줄로(joint_store.collapse_pairs 와 같음). prefer = 'L'|'T'(없으면 로또 줄). */
export function collapsePairs(rows, prefer = 'L') {
  const byId = new Map(rows.map((r) => [String(r.store_id), r]));
  const paired = new Set();
  const dropped = new Set();
  const pref = prefer === 'T' ? 'T' : 'L';
  for (const row of rows) {
    const id = String(row.store_id);
    const pid = row.partner_store_id == null ? null : String(row.partner_store_id);
    if (paired.has(id) || !pid || !byId.has(pid) || paired.has(pid)) continue;
    const partner = byId.get(pid);
    const mutual = String(partner.partner_store_id) === id;
    const keep = mutual ? (row.category_id === pref ? row : partner) : row;
    const drop = keep === row ? partner : row;
    paired.add(id); paired.add(pid); dropped.add(String(drop.store_id));
  }
  return rows.filter((r) => !dropped.has(String(r.store_id)));
}

/** 대체 판매점 후보: 원래 판매점과 같은 시·도·시·군·구, 운영 판매점, 원래 판매점 제외. */
export function substituteCandidates(targets, orig) {
  const a1 = orig.address1 || '';
  const a2 = orig.address2 || '';
  const same = (targets || []).filter((t) => String(t.store_id) !== String(orig.store_id) && (!a1 || ((t.address1 || '') === a1 && (t.address2 || '') === a2)));
  return collapsePairs(same, orig.category_id);
}
