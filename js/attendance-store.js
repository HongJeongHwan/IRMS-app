// REQ-1141 출퇴근 기록 보관 — 'vault' 열쇠로 싸서 IndexedDB vault 저장소에(평문을 남기지 않음, inspect-store.js 와 같은 길).
//   'att:book'    = attendance.js 의 책 {lastSeq, lastHash, entries}
//   'att:consent' = {version, at}  동의한 문구 버전·시각
//   'att:fix'     = 마지막으로 잡은 위치 {lat, lng, acc, at} — 10분 안이면 저장 위치(CACHED)로 씀
// io 를 바꿔 끼우면(시험) DB 없이 돈다.

import * as A from './attendance.js';

let io = null;
async function defaultIo() {
  const DB = await import('./db.js');
  return { get: (k) => DB.vaultGet(k), put: (k, v) => DB.vaultPut(k, v) };
}
export function useIo(x) { io = x; }
async function store() { if (!io) io = await defaultIo(); return io; }

// 두 번 빨리 눌러도 줄이 겹치지 않게 쓰기를 한 줄로 세운다.
let chain = Promise.resolve();
function serial(fn) { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; }

export async function loadBook() { return (await (await store()).get('att:book')) || A.emptyBook(); }
const saveBook = async (b) => (await store()).put('att:book', b);
export async function loadConsent() { return (await (await store()).get('att:consent')) || null; }
export const hasConsent = (c) => !!(c && c.version === A.CONSENT.version && c.at);
export async function giveConsent(now = Date.now()) {
  const c = { version: A.CONSENT.version, at: A.kstIso(now) };
  await (await store()).put('att:consent', c);
  return c;
}
export async function loadFix() { return (await (await store()).get('att:fix')) || null; }

/** 위치를 한 번 잡는다(저장 위치 포함). geo = navigator.geolocation. */
export async function capture(geo, { now = Date.now(), signal = null, timeoutMs } = {}) {
  const cache = await loadFix();
  const r = await A.captureLocation(geo, { now, cache, signal, timeoutMs });
  if (r.fix) await (await store()).put('att:fix', r.fix);
  return r.location;
}

/** [출근]·[퇴근] 기록 → 새 줄. */
export function record(event, location, now = Date.now()) {
  return serial(async () => {
    const consent = await loadConsent();
    if (!hasConsent(consent)) throw new Error('출퇴근 기록 동의가 필요합니다.');
    const book = await loadBook();
    const rec = await A.makeRecord(book, { event, now, location, consent });
    await saveBook(A.addRecord(book, rec, now));
    return rec;
  });
}

/** [되돌리기](1분 안) — 지웠으면 true. */
export function undo(now = Date.now()) {
  return serial(async () => {
    const next = A.undoLast(await loadBook(), now);
    if (!next) return false;
    await saveBook(next);
    return true;
  });
}

export function markSent(uuids, now = Date.now()) {
  if (!uuids || !uuids.length) return Promise.resolve();
  return serial(async () => saveBook(A.markSent(await loadBook(), uuids, now)));
}

/** 계획 묶음을 넣을 때(inspect-store.importBundle) — 받은 결과 반영 + 접수됨 30일 지난 줄 지움. 돌려줌 접수된 줄 수. */
export function applyBundle(bundle, now = Date.now()) {
  return serial(async () => {
    const book = await loadBook();
    const { book: next, accepted } = A.applyReceipts(book, (bundle && bundle.attendance_receipts) || [], now);
    const purged = A.purge(next, now);
    if (accepted || purged !== next) await saveBook(purged);
    return accepted;
  });
}
