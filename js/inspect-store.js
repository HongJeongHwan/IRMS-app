// REQ-1110 점검 자료 보관(휴대폰 안, 모두 'vault' 열쇠로 싸서 IndexedDB vault 저장소에) — 안드로이드 InspectionStore 와 같은 상태·규칙.
//   'plan:current' = {bundle, seq, receivedAt, diff}   'plan:access' = 6-1 상태 {hasBundle, gone404Days, blocked, lastTry, verifyFailed}
//   'item:<uuid>'  = 건 하나(설계 5-2 상태)             'photo:<uuid>:<file>' = 점검 사진(JPEG Blob)
// 평문은 저장하지 않는다(db.js vaultPut 이 싼다). 상태: DRAFT(작성 중) → READY(보낼 것) → SENT(보냄) → ACCEPTED(접수됨) | REJECTED(거절됨, 고칠 수 있음) | OFFICE(사무실 확인 필요)

import * as DB from './db.js';
import * as P from './plan.js';
import { newItemUuid } from './result.js';
import * as AS from './attendance-store.js';

export const STATES = ['DRAFT', 'READY', 'SENT', 'ACCEPTED', 'REJECTED', 'OFFICE'];
export const OFFICE_REASONS = { ALREADY_REGISTERED: '이미 등록됨', MONTH_LOCKED: '달 확정', PLAN_CHANGED: '계획에서 빠짐', NOT_ASSIGNEE: '담당자 아님',
  UNPLANNED_OFF: '비계획 등록 꺼짐', SERVER: '서버 오류' };

export async function loadPlan() { return DB.vaultGet('plan:current'); }
export async function loadAccess() { return (await DB.vaultGet('plan:access')) || { hasBundle: false, gone404Days: [], blocked: false, lastTry: 0 }; }
export const saveAccess = (a) => DB.vaultPut('plan:access', a);

export async function allItems() {
  const out = [];
  for (const id of await DB.vaultIds('item:')) {
    try { const it = await DB.vaultGet(id); if (it) out.push(it); } catch { /* 열쇠가 바뀐 건은 보이지 않음 */ }
  }
  return out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
export const getItem = (uuid) => DB.vaultGet(`item:${uuid}`);
export const putItem = (item) => DB.vaultPut(`item:${item.uuid}`, item);

/** 새 건 또는 작성 중·고칠 수 있는 거절 건 덮어쓰기(자동 보관). */
export async function saveDraft(item, now = Date.now()) {
  const old = item.uuid ? await getItem(item.uuid) : null;
  if (old && !['DRAFT', 'REJECTED'].includes(old.state)) throw new Error('보낼 것·보낸 건은 고칠 수 없습니다.');
  const next = { ...old, ...item, uuid: item.uuid || newItemUuid(), state: old && old.state === 'REJECTED' ? 'REJECTED' : 'DRAFT', rev: old ? old.rev || 0 : 0,
    createdAt: old ? old.createdAt : now, updatedAt: now };
  await putItem(next);
  return next;
}

/** 「보낼 것에 담기」 — 거절됨에서 오면 고친 번호 +1(형식 9-3). */
export async function markReady(uuid, now = Date.now()) {
  const it = await getItem(uuid);
  if (!it) return null;
  if (it.planLock) throw new Error(it.planLock === 'REMOVED' ? '계획에서 빠진 건은 보낼 수 없습니다.' : '계획이 바뀌어 확인이 필요합니다.');
  const rev = it.state === 'REJECTED' || it.wasRejected ? (it.rev || 0) + 1 : it.rev || 0;
  const next = { ...it, state: 'READY', rev, wasRejected: false, readyAt: now, updatedAt: now };
  await putItem(next);
  return next;
}
export async function unready(uuid) {
  const it = await getItem(uuid);
  if (it && it.state === 'READY') await putItem({ ...it, state: 'DRAFT', updatedAt: Date.now() });
}
export async function reopenRejected(uuid) {
  const it = await getItem(uuid);
  if (it && it.state === 'REJECTED') await putItem({ ...it, state: 'DRAFT', wasRejected: true, updatedAt: Date.now() });
}
export async function deleteDraft(uuid) {
  const it = await getItem(uuid);
  if (!it || it.state !== 'DRAFT') return;
  for (const id of await DB.vaultIds(`photo:${uuid}:`)) await DB.vaultDel(id);
  await DB.vaultDel(`item:${uuid}`);
}
export async function markSent(uuids, now = Date.now()) {
  for (const u of uuids) {
    const it = await getItem(u);
    if (it && it.state === 'READY') await putItem({ ...it, state: 'SENT', sentAt: now, updatedAt: now });
  }
}

export const putPhoto = (uuid, file, blob) => DB.vaultPutBlob(`photo:${uuid}:${file}`, blob);
export const getPhoto = (uuid, file) => DB.vaultGetBlob(`photo:${uuid}:${file}`);
export const delPhoto = (uuid, file) => DB.vaultDel(`photo:${uuid}:${file}`);
export async function photoBytes(item) {
  const out = [];
  for (const p of (item.work && item.work.photos) || []) {
    const blob = await getPhoto(item.uuid, p.file);
    if (blob && !out.some((x) => x.file === p.file)) out.push({ file: p.file, bytes: new Uint8Array(await blob.arrayBuffer()) });
  }
  return out;
}

/** 받은 결과(5-4) 반영 — 「보냄」 건 가운데 같은 uuid·같은 고친 번호만. */
export function applyReceipt(item, r, now = Date.now()) {
  if (!item || item.state !== 'SENT' || (r.rev ?? 0) !== (item.rev || 0)) return null;
  const receipt = { status: r.status, fixable: !!r.fixable, code: r.code || '', reason: r.reason || '', visitUuid: r.visit_uuid || null, processedAt: r.processed_at || '' };
  const state = r.status === 'ACCEPTED' || r.status === 'DUPLICATE' ? 'ACCEPTED' : r.fixable ? 'REJECTED' : 'OFFICE';
  return { ...item, state, receipt, resultAt: now, updatedAt: now };
}

/** 계획 바뀜(4-5) 잠금 — 보냄·접수됨은 손대지 않는다. */
export function lockFor(item, diff) {
  if (!item.planKey || !['DRAFT', 'READY', 'REJECTED'].includes(item.state) || item.kind === 'EDIT') return item.planLock || null;
  if (diff.removed.some((u) => u.key === item.planKey)) return 'REMOVED';
  const c = diff.changes[item.planKey];
  if (c && c.change === 'PLACE_CHANGED') return 'PLACE_CHANGED';
  return item.planLock === 'PLACE_CHANGED' && c ? 'PLACE_CHANGED' : null;
}

/** 확인된 새 묶음 저장 + 대조 + 받은 결과 반영 → 한 줄 문구. */
export async function importBundle(bundle, now = Date.now()) {
  const prev = await loadPlan();
  const diff = P.diffBundles(prev ? prev.bundle : null, bundle);
  // 앞 묶음에서 이미 바뀜 표시가 있던 칸은 같은 칸이면 표시를 남긴다(날짜 바뀜은 다음 묶음까지).
  await DB.vaultPut('plan:current', { bundle, seq: bundle.head.seq, receivedAt: now, diff });
  let accepted = 0;
  let rejected = 0;
  const receipts = new Map((bundle.receipts || []).map((r) => [r.item_uuid, r]));
  for (const it of await allItems()) {
    let next = it;
    const r = receipts.get(it.uuid);
    if (r) {
      const applied = applyReceipt(it, r, now);
      if (applied) { next = applied; if (applied.state === 'ACCEPTED') accepted += 1; else rejected += 1; }
    }
    const lock = lockFor(next, diff);
    if (lock !== (next.planLock || null)) next = { ...next, planLock: lock };
    if (next !== it) await putItem(next);
  }
  // REQ-1141 출퇴근 줄 받은 결과(attendance_receipts — 줄 uuid 와 「접수됨」만).
  const attAccepted = await AS.applyBundle(bundle, now);
  const lines = P.monthLines(bundle, prev ? diff : null);
  if (accepted || rejected) lines.push(`접수됨 ${accepted} · 거절 ${rejected}`);
  if (attAccepted) lines.push(`출퇴근 접수됨 ${attAccepted}`);
  return lines.join(' / ') || (bundle.head.months.length ? '' : '아직 확정된 계획이 없습니다');
}

/** [이 계획으로 다시 쓰기] — 잠금 풀기. */
export async function acknowledgePlanChange(uuid) {
  const it = await getItem(uuid);
  if (it && it.planLock === 'PLACE_CHANGED') await putItem({ ...it, planLock: null, updatedAt: Date.now() });
}

/** 접수됨 30일 지난 건 지우기(ACCEPTED_KEEP_DAYS). */
export async function purgeAccepted(now = Date.now()) {
  for (const it of await allItems()) {
    if (it.state === 'ACCEPTED' && it.resultAt && now - it.resultAt > P.RULES.ACCEPTED_KEEP_DAYS * 86400000) {
      for (const id of await DB.vaultIds(`photo:${it.uuid}:`)) await DB.vaultDel(id);
      await DB.vaultDel(`item:${it.uuid}`);
    }
  }
}

/**
 * [새로 받기](6장·6-2). ctx = {planKey?, dataKeys?: async () => [P.deriveDataKeyLock 결과 + dataKey], server, expect:{deviceCode,userId,deviceId}, base:'./plan/', fetchFn}.
 * 돌려줌 {kind: IMPORTED|CURRENT|NOT_FOUND|FAILED, message}. 확인 실패는 404 와 다르게 센다.
 */
export async function refresh(ctx, { quiet = false, now = Date.now() } = {}) {
  const access = await loadAccess();
  if (quiet && now - (access.lastTry || 0) < P.RULES.QUIET_FETCH_HOURS * 3600000) return { kind: 'SKIPPED', message: '' };
  const today = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const finish = async (kind, message) => {
    const next = { ...P.nextAccess(access, kind === 'CURRENT' ? 'FAILED' : kind, today), lastTry: now,
      verifyFailed: kind === 'FAILED' && message === P.VERIFY_FAILED ? true : kind === 'IMPORTED' ? false : !!access.verifyFailed };
    if (kind === 'CURRENT') next.verifyFailed = false;
    await saveAccess(next);
    return { kind, message, access: next };
  };
  // 6-2: A 이름(계획 풀기 열쇠가 있으면) 먼저, 404 면 가진 자료 열쇠마다 B' 이름. 처음 404 가 아닌 것을 받는다.
  const get = (name) => (ctx.fetchFn || fetch)(`${ctx.base || './plan/'}${name}`, { cache: 'no-store' });
  let res = null;
  let read = null;
  try {
    if (ctx.planKey) {
      const D = await import('./device.js');
      res = await get(await D.planFileName(ctx.planKey.spki));
      if (res.status !== 404) read = (b, e) => P.readBundle(b, ctx.planKey, ctx.server, e);
    }
    // B' 열쇠는 A 가 없거나 404 일 때만 만든다(자료 열쇠마다 PBKDF2 1초).
    for (const dk of !read && ctx.dataKeys ? await ctx.dataKeys() : []) {
      res = await get(dk.name);
      if (res.status !== 404) { read = (b, e) => P.readBundleDk(b, dk, ctx.server, e); break; }
    }
  } catch {
    return finish('NETWORK', P.NETWORK);
  }
  if (!read) return finish('NOT_FOUND', access.blocked || (access.hasBundle && (access.gone404Days || []).length >= 1) ? P.GONE : P.NOT_PUBLISHED);
  if (!res.ok) return finish('NETWORK', `${P.NETWORK} (응답 ${res.status})`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > P.MAX_ENVELOPE) return finish('FAILED', P.TOO_BIG);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const plan = await loadPlan();
  let bundle;
  try {
    bundle = await read(bytes, { ...ctx.expect, lastSeq: plan ? plan.seq : 0 });
  } catch (e) {
    if (e instanceof P.PlanError && e.kind === 'CURRENT') return finish('CURRENT', e.message);
    return finish('FAILED', e instanceof P.PlanError ? (e.message === P.NOT_MINE ? `${P.VERIFY_FAILED} — ${P.NOT_MINE}` : e.message) : P.VERIFY_FAILED);
  }
  if (bundle.head.scope !== 'FIELD') return finish('FAILED', P.VERIFY_FAILED);
  const line = await importBundle(bundle, now);
  await purgeAccepted(now);
  return finish('IMPORTED', line);
}
