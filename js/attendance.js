// REQ-1141 출퇴근 기록(아이폰 웹앱) — 설계 docs/ai/tasks/REQ-1136-attendance-design.md 3장, 형식 REQ-1101-format-plan-bundle.md 9-8.
// 화면·저장소와 떨어진 순수 규칙(브라우저·Node 시험 둘 다). 저장은 attendance-store.js 가 'vault' 열쇠로 싸서 한 덩어리로 둔다.
//   책(book) = {lastSeq, lastHash, entries: [{rec, state, createdAt, sentAt?, acceptedAt?}]}
//   rec = attendance.json 줄 하나(칸 차례는 시험 자료 tests/fixtures/req1136/attendance_vectors.json 과 같게)
//   state = READY(보낼 것, 기록하는 즉시) → SENT(보냄) → ACCEPTED(접수됨, 계획 묶음 attendance_receipts)
// 웹앱이 알 수 없는 칸(elapsed_ms·boot_id·auto_time·provider·mock)은 null 로 싣는다(지문 글에서는 빈 글).

export const HASH_PREFIX = 'irms-attendance-v1';
export const UNDO_MS = 60 * 1000;                 // DEC-1136-6 1분 안에만 되돌리기
export const NEXT_DAY_CUTOFF_HOUR = 6;            // DEC-1136-15: 출근한 날 다음 날 06:00(한국 시각) 전의 퇴근만 전날 근무일에 붙임
export const LOCATION_TIMEOUT_MS = 15 * 1000;     // 위치 기다리기 15초
export const CACHE_MS = 10 * 60 * 1000;           // 10분 안에 잡아 둔 위치는 「저장 위치」(CACHED)
export const FRESH_MS = 60 * 1000;                // 브라우저가 돌려준 위치가 이보다 오래면 CACHED
export const KEEP_ACCEPTED_DAYS = 30;             // 접수됨 30일 뒤 휴대폰에서 지움(설계 P4 앱 단계)
export const HISTORY_DAYS = 30;                   // 지난 기록 최근 30일
export const MAX_PER_FILE = 60;                   // attendance.json 64KB·500줄 한도 안(줄 하나 약 0.7KB)
export const LOW_ACCURACY_M = 200;                // 「정확도 낮음」 표시만

// ── 동의 문구(기관 확인 전 임시 — 여기 한 곳만 고친다. 문구를 바꾸면 version 을 올린다) ─────────────
export const CONSENT = {
  version: 1,
  title: '출퇴근 기록 동의',
  text: [
    '[임시 문구 — 기관 확인 전]',
    '· 무엇을: [출근]·[퇴근]을 누른 시각과 그때의 위치(좌표·정확도) 한 번',
    '· 왜: 현장 근무 확인 참고 기록(평가·징계·수당 계산에 쓰지 않음)',
    '· 언제만: 단추를 누를 때만. 따라다니며 위치를 잡지 않습니다',
    '· 어디로: 점검결과 파일에 함께 실어 사무실 IRMS로',
    '· 누가 봄: 본인과 관리자 이상',
  ].join('\n'),
};

export const REASONS = {
  DENIED: '위치 권한이 꺼져 있습니다',
  UNAVAILABLE: '위치를 잡지 못했습니다',
  TIMEOUT: '15초 안에 위치를 잡지 못했습니다',
  NO_API: '이 브라우저에서 위치를 쓸 수 없습니다',
  SKIPPED: '위치 없이 기록',
};

// ── 시각(늘 한국 시각 +09:00 — 서버가 IN 의 work_date 를 한국 날짜로 견준다) ─────────────
const KST_MS = 9 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, '0');
function kstParts(ms) {
  const d = new Date(ms + KST_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay() };
}
export function kstIso(ms) {
  const p = kstParts(ms);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}+09:00`;
}
export const kstDate = (ms) => kstIso(ms).slice(0, 10);
export const kstHm = (ms) => kstIso(ms).slice(11, 16);
export const isoMs = (iso) => Date.parse(iso);
export const hmOf = (iso) => kstHm(isoMs(iso));
/** 근무일의 퇴근을 받을 수 있는 끝 시각(다음 날 06:00 한국 시각, ms). 지나면 그 근무일은 「퇴근 없음」으로 닫힌다. */
export function shiftEndMs(workDate) {
  const next = kstDate(Date.parse(`${workDate}T00:00:00+09:00`) + 86400000);
  return Date.parse(`${next}T${pad(NEXT_DAY_CUTOFF_HOUR)}:00:00+09:00`);
}

// ── 지문(형식 9-8: 20칸을 \n 으로, null 은 빈 글, 불은 1/0) ─────────────────────────────
const txt = (v) => (v === null || v === undefined ? '' : String(v));
const flag = (v) => (v === null || v === undefined ? '' : v ? '1' : '0');
export function hashText(rec) {
  const loc = rec.location || {};
  const c = rec.consent || {};
  return [HASH_PREFIX, txt(rec.record_uuid), txt(rec.seq), txt(rec.event), txt(rec.work_date), txt(rec.device_time), txt(rec.elapsed_ms),
    txt(rec.boot_id), flag(rec.auto_time), txt(loc.status), txt(loc.lat_e7), txt(loc.lng_e7), txt(loc.acc_m), txt(loc.fix_time),
    txt(loc.provider), flag(loc.mock), txt(loc.reason), txt(c.version), txt(c.at), txt(rec.prev_hash)].join('\n');
}
export async function sha256Hex(text) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
export const recordHash = (rec) => sha256Hex(hashText(rec));

export function newUuid() {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// ── 위치 ────────────────────────────────────────────────────────────────────
/** 잡은 위치(fix = {lat, lng, acc, at}) → location 칸. status 는 CAPTURED·CACHED. */
export function locationFrom(fix, status) {
  return { status, lat_e7: Math.round(fix.lat * 1e7), lng_e7: Math.round(fix.lng * 1e7), acc_m: fix.acc == null ? null : Math.round(fix.acc),
    fix_time: kstIso(fix.at), provider: null, mock: null, reason: null };
}
export const locationNone = (reason) => ({ status: 'UNAVAILABLE', lat_e7: null, lng_e7: null, acc_m: null, fix_time: null, provider: null, mock: null,
  reason: String(reason || REASONS.UNAVAILABLE).replace(/\s+/g, ' ').slice(0, 200) });

/**
 * 단추를 누를 때 한 번 잡기. geo = navigator.geolocation(없으면 null), cache = 앞서 잡아 둔 {lat,lng,acc,at}|null.
 * 돌려줌 {location, fix(새로 잡았으면 저장해 둘 것)|null}. 권한 거부는 저장 위치를 쓰지 않는다(본인이 끈 것).
 */
export function captureLocation(geo, { now = Date.now(), cache = null, timeoutMs = LOCATION_TIMEOUT_MS, signal = null } = {}) {
  const fromCache = (reason) => (cache && now - cache.at <= CACHE_MS
    ? { location: locationFrom(cache, 'CACHED'), fix: null } : { location: locationNone(reason), fix: null });
  if (!geo || typeof geo.getCurrentPosition !== 'function') return Promise.resolve(fromCache(REASONS.NO_API));
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(guard); resolve(r); } };
    // 브라우저가 timeout 을 지키지 않을 때를 대비한 우리 쪽 한도(조금 더 길게).
    const guard = setTimeout(() => finish(fromCache(REASONS.TIMEOUT)), timeoutMs + 1000);
    if (signal) signal.addEventListener('abort', () => finish({ location: locationNone(REASONS.SKIPPED), fix: null }), { once: true });
    geo.getCurrentPosition((p) => {
      const at = Number.isFinite(p.timestamp) ? p.timestamp : now;
      const fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at };
      finish({ location: locationFrom(fix, now - at > FRESH_MS ? 'CACHED' : 'CAPTURED'), fix: now - at > FRESH_MS ? null : fix });
    }, (err) => {
      const code = err && err.code;
      if (code === 1) finish({ location: locationNone(REASONS.DENIED), fix: null });
      else finish(fromCache(code === 3 ? REASONS.TIMEOUT : REASONS.UNAVAILABLE));
    }, { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: CACHE_MS });
  });
}

// ── 책(기기 안 기록) ─────────────────────────────────────────────────────────
export const emptyBook = () => ({ lastSeq: 0, lastHash: null, entries: [] });
const ins = (b) => b.entries.filter((e) => e.rec.event === 'IN');
const outFor = (b, workDate) => b.entries.find((e) => e.rec.event === 'OUT' && e.rec.work_date === workDate) || null;

/** 지금 누를 단추. {mode: IN|OUT|DONE, workDate, inEntry, outEntry}. 근무일 = 출근한 날, 퇴근은 다음 날 06:00 전까지(DEC-1136-15). */
export function dayState(book, now = Date.now()) {
  const today = kstDate(now);
  const open = ins(book).filter((e) => !outFor(book, e.rec.work_date) && now < shiftEndMs(e.rec.work_date))
    .sort((a, b) => isoMs(b.rec.device_time) - isoMs(a.rec.device_time))[0];
  if (open) return { mode: 'OUT', workDate: open.rec.work_date, inEntry: open, outEntry: null };
  const t = ins(book).find((e) => e.rec.work_date === today);
  if (t) return { mode: 'DONE', workDate: today, inEntry: t, outEntry: outFor(book, today) };
  // 자정 넘긴 퇴근을 마친 뒤(전날 근무일) — 오늘 출근은 열린다.
  return { mode: 'IN', workDate: today, inEntry: null, outEntry: null };
}

/** [출근]·[퇴근] 줄 만들기(지문까지). location 은 captureLocation 의 것, consent = {version, at}. */
export async function makeRecord(book, { event, now = Date.now(), location, consent, uuid = newUuid() }) {
  const st = dayState(book, now);
  if (st.mode === 'DONE') throw new Error('오늘 출근·퇴근을 이미 기록했습니다.');
  if (st.mode !== event) throw new Error(event === 'IN' ? '퇴근을 먼저 기록해야 합니다.' : '출근을 먼저 기록해야 합니다.');
  const rec = {
    record_uuid: uuid, seq: book.lastSeq + 1, event, work_date: event === 'IN' ? kstDate(now) : st.workDate,
    device_time: kstIso(now), elapsed_ms: null, boot_id: null, auto_time: null,
    location, consent: consent ? { version: consent.version, at: consent.at } : null,
    prev_hash: book.lastHash, hash: '',
  };
  rec.hash = await recordHash(rec);
  return rec;
}

/** 책에 넣기(새 책을 돌려줌). */
export function addRecord(book, rec, now = Date.now()) {
  return { lastSeq: rec.seq, lastHash: rec.hash, entries: [...book.entries, { rec, state: 'READY', createdAt: now }] };
}

/** 되돌릴 수 있는 줄 — 맨 마지막 줄이 1분 안이고 아직 보내지 않았을 때만. */
export function undoable(book, now = Date.now()) {
  const last = book.entries.find((e) => e.rec.seq === book.lastSeq);
  if (!last || last.state !== 'READY' || now - last.createdAt > UNDO_MS || now < last.createdAt) return null;
  return last;
}
/** [되돌리기] — 그 줄을 지우고 차례 번호·앞 지문을 되돌린다(다음 줄이 같은 번호를 다시 씀). */
export function undoLast(book, now = Date.now()) {
  const last = undoable(book, now);
  if (!last) return null;
  return { lastSeq: last.rec.seq - 1, lastHash: last.rec.prev_hash, entries: book.entries.filter((e) => e !== last) };
}

export const readyEntries = (book) => book.entries.filter((e) => e.state === 'READY').sort((a, b) => a.rec.seq - b.rec.seq);
export const pendingEntries = (book) => book.entries.filter((e) => e.state === 'READY' || e.state === 'SENT');

export function markSent(book, uuids, now = Date.now()) {
  const set = new Set(uuids);
  return { ...book, entries: book.entries.map((e) => (set.has(e.rec.record_uuid) && e.state === 'READY' ? { ...e, state: 'SENT', sentAt: now } : e)) };
}

/** 계획 묶음 attendance_receipts([{record_uuid, status}]) → 보냄을 접수됨으로. 돌려줌 {book, accepted}. */
export function applyReceipts(book, receipts, now = Date.now()) {
  const ok = new Set((receipts || []).filter((r) => r && (r.status === 'ACCEPTED' || r.status === 'DUPLICATE')).map((r) => r.record_uuid));
  let accepted = 0;
  const entries = book.entries.map((e) => {
    if (!ok.has(e.rec.record_uuid) || e.state === 'ACCEPTED') return e;
    accepted += 1;
    return { ...e, state: 'ACCEPTED', acceptedAt: now };
  });
  return { book: { ...book, entries }, accepted };
}

/** 접수됨 30일 지난 줄 지우기(차례 번호·앞 지문은 책 머리에 남아 이어진다). */
export function purge(book, now = Date.now()) {
  const keep = book.entries.filter((e) => !(e.state === 'ACCEPTED' && e.acceptedAt && now - e.acceptedAt > KEEP_ACCEPTED_DAYS * 86400000));
  return keep.length === book.entries.length ? book : { ...book, entries: keep };
}

/** 지난 기록(오늘 근무일 제외, 최근 30일) — 근무일마다 {workDate, inEntry, outEntry, state}. state 는 가장 덜 간 것. */
export function history(book, now = Date.now(), exceptDate = null) {
  const from = kstDate(now - HISTORY_DAYS * 86400000);
  const days = [...new Set(book.entries.map((e) => e.rec.work_date))].filter((d) => d !== exceptDate && d >= from).sort().reverse();
  const rank = { READY: 0, SENT: 1, ACCEPTED: 2 };
  return days.map((d) => {
    const es = book.entries.filter((e) => e.rec.work_date === d);
    const state = es.reduce((s, e) => (rank[e.state] < rank[s] ? e.state : s), 'ACCEPTED');
    return { workDate: d, inEntry: es.find((e) => e.rec.event === 'IN') || null, outEntry: es.find((e) => e.rec.event === 'OUT') || null, state };
  });
}

/** 결과 파일에 실을 묶음 — 줄을 MAX_PER_FILE 씩(seq 차례). */
export function chunks(records, size = MAX_PER_FILE) {
  const out = [];
  for (let i = 0; i < records.length; i += size) out.push(records.slice(i, i + size));
  return out;
}
export const attendanceJson = (records) => JSON.stringify({ records });

/** 위치 상태 → 화면 문구·색. */
export function locationLabel(loc) {
  if (!loc) return null;
  if (loc.status === 'UNAVAILABLE') return { text: loc.reason === REASONS.SKIPPED ? '위치 없이 기록' : '위치 없음', tone: 'gray' };
  const acc = loc.acc_m == null ? '' : ` ±${loc.acc_m}m`;
  if (loc.status === 'CACHED') return { text: `저장 위치${acc}`, tone: 'amber' };
  return { text: `위치 잡음${acc}`, tone: loc.acc_m != null && loc.acc_m > LOW_ACCURACY_M ? 'amber' : 'green' };
}
