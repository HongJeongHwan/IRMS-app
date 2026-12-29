// REQ-1110 P4 계획 묶음 받기 — docs/ai/tasks/REQ-1101-format-plan-bundle.md 4~6장(서버 modules/common/plan_envelope.py,
// 시험 자료 tests/fixtures/req1101/vectors.json). 안드로이드 PlanEnvelope·PlanBundleVerifier·PlanSync 와 같은 판정.
// 브라우저·Node(시험) 둘 다에서 도는 순수 ES 모듈 — 받기(fetch)·저장은 inspect-store.js.

import * as C from './crypto.js';
import * as D from './device.js';

const subtle = globalThis.crypto.subtle;
const ECDH_P256 = { name: 'ECDH', namedCurve: 'P-256' };

export const MAGIC = 'IRMSPLN1';
export const ALG = 'ECDH-P256/HKDF-SHA256/AES-256-GCM';
export const HKDF_INFO = 'irms-plan-v1';
export const BUNDLE_SCHEMA = 'irms-plan-bundle';
export const SIGNATURE_ALGORITHM = 'ECDSA_P256_SHA256';
export const MAX_HEADER = 1024;
export const MAX_ENVELOPE = 32 * 1024 * 1024;
export const MAX_PLAIN = 64 * 1024 * 1024;
// REQ-1366 B'(형식 2-1·4-1 v2): 계획 풀기 공개키가 서버에 없는 휴대폰 — 바깥은 자료 열쇠, 안쪽은 기기 확인 번호로 만든 열쇠(v=2).
export const DK_ALG = 'AES-256-GCM(DATA-KEY)/PBKDF2-SHA256/AES-256-GCM';
export const DK_SALT = 'irms-plan-dk-v2';
export const DK_KEY_INFO = 'irms-plan-dk-key-v2';
export const DK_NAME_INFO = 'irms-plan-dk-name-v2';
export const DK_ITERATIONS = 200000;

// 화면 문구(형식 6장·안드로이드 PlanRefreshResult 와 같은 글).
export const NOT_PUBLISHED = '아직 올라온 계획이 없습니다(계획 확정 뒤 올라옵니다)';
export const NOT_MINE = '계획 파일이 바뀌었거나 이 휴대폰 것이 아닙니다';
export const VERIFY_FAILED = '계획 파일을 확인하지 못했습니다';
export const TOO_BIG = '계획 파일이 너무 큽니다';
export const NETWORK = '인터넷 연결을 확인해 주세요';
export const GONE = '이 휴대폰의 계획 파일이 사무실에서 내려졌습니다 — 사무실에 확인해 주세요';
export const alreadyCurrent = (seq) => `이미 최신 계획입니다(버전 ${seq})`;

/** 확인 실패(서명·열쇠 id·번호·사용자) — 404 와 다르게 센다(6-1 ④). */
export class PlanError extends Error {
  constructor(message, kind = 'VERIFY') { super(message); this.kind = kind; }
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** 봉투 앞부분 → {header, prefix, body}. 틀리면 PlanError(NOT_MINE). */
export function parseEnvelope(bytes) {
  const b = new Uint8Array(bytes);
  if (b.length > MAX_ENVELOPE) throw new PlanError(TOO_BIG);
  if (b.length < 12 + 16 || C.fromUtf8(b.subarray(0, 8)) !== MAGIC) throw new PlanError(NOT_MINE);
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(8, false);
  if (n < 1 || n > MAX_HEADER || 12 + n + 16 > b.length) throw new PlanError(NOT_MINE);
  let header;
  try { header = JSON.parse(C.fromUtf8(b.subarray(12, 12 + n))); } catch { throw new PlanError(NOT_MINE); }
  const known = header && ((header.v === 1 && header.alg === ALG) || (header.v === 2 && header.alg === DK_ALG));
  if (!known || typeof header.kid !== 'string') throw new PlanError(NOT_MINE);
  return { header, prefix: b.subarray(0, 12 + n), body: b.subarray(12 + n) };
}

/** 봉투 풀기 → 평문(gzip) 바이트. planKey = device.js ensurePlanKey 결과(개인키는 꺼낼 수 없음). */
export async function openEnvelope(bytes, planKey) {
  const { header, prefix, body } = parseEnvelope(bytes);
  const kid = await D.planKeyId(planKey.spki);
  if (header.v !== 1 || header.kid !== kid) throw new PlanError(NOT_MINE);
  let epk;
  let iv;
  try { epk = C.b64Decode(header.epk); iv = C.b64Decode(header.iv); } catch { throw new PlanError(NOT_MINE); }
  if (epk.length !== 65 || epk[0] !== 4 || iv.length !== 12) throw new PlanError(NOT_MINE);
  try {
    const pub = await subtle.importKey('raw', epk, ECDH_P256, false, []);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: pub }, planKey.privateKey, 256);
    const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: C.utf8(HKDF_INFO) }, base,
      { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: prefix, tagLength: 128 }, key, body));
  } catch {
    throw new PlanError(NOT_MINE);
  }
}

/**
 * 2-1: 자료 열쇠 id·사용자·기기 확인 번호 → {keyId, userId, deviceCode, name, innerKey}. 자료 열쇠 자체는 필요 없다(바깥 풀기에만 씀).
 * innerKey = AES-GCM 풀기 전용(꺼낼 수 없음 — extractable 은 시험만).
 */
export async function deriveDataKeyLock(keyId, userId, deviceCode, { extractable = false } = {}) {
  const base = await subtle.importKey('raw', C.utf8(deviceCode), 'PBKDF2', false, ['deriveBits']);
  const salt = C.utf8(`${DK_SALT}|${keyId}|${userId}`);
  const m = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: DK_ITERATIONS }, base, 256));
  const mac = await subtle.importKey('raw', m, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  m.fill(0);
  const aes = new Uint8Array(await subtle.sign('HMAC', mac, C.utf8(DK_KEY_INFO)));
  const name = `${C.hex(await subtle.sign('HMAC', mac, C.utf8(DK_NAME_INFO))).slice(0, 32)}.enc`;
  const innerKey = await subtle.importKey('raw', aes, { name: 'AES-GCM' }, extractable, ['decrypt']);
  aes.fill(0);
  return { keyId, userId, deviceCode, name, innerKey };
}

/** 4-1 봉투 풀기 → 평문(gzip). dk = deriveDataKeyLock 결과 + dataKey(저장된 자료 열쇠 CryptoKey). */
export async function openEnvelopeDk(bytes, dk) {
  const { header, prefix, body } = parseEnvelope(bytes);
  if (header.v !== 2 || header.kid !== dk.keyId) throw new PlanError(NOT_MINE);
  let iv;
  let iv2;
  try { iv = C.b64Decode(header.iv); iv2 = C.b64Decode(header.iv2); } catch { throw new PlanError(NOT_MINE); }
  if (iv.length !== 12 || iv2.length !== 12) throw new PlanError(NOT_MINE);
  try {
    const inner = await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: prefix, tagLength: 128 }, dk.dataKey, body);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv2, additionalData: prefix, tagLength: 128 }, dk.innerKey, inner));
  } catch {
    throw new PlanError(NOT_MINE);
  }
}

/** gzip 열기(64MB 한도). */
export async function gunzip(bytes, limit = MAX_PLAIN) {
  const b = new Uint8Array(bytes);
  if (!(b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b)) throw new PlanError(VERIFY_FAILED);
  const reader = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw new PlanError(TOO_BIG);
      chunks.push(value);
    }
  } catch (e) {
    throw e instanceof PlanError ? e : new PlanError(VERIFY_FAILED);
  }
  return concat(...chunks);
}

/**
 * 평문 JSON {bundle, signature} → 확인된 bundle. server = C.importServerPublicKey 결과({key, fingerprint}).
 * expect = {planKeyId | dataKeyId(B'), deviceCode, userId, deviceId?, lastSeq?}. 판 번호가 같거나 작으면 PlanError(kind 'CURRENT').
 */
export async function verifySigned(json, server, expect) {
  let root;
  try { root = typeof json === 'string' ? JSON.parse(json) : JSON.parse(C.fromUtf8(json)); } catch { throw new PlanError(VERIFY_FAILED); }
  const sig = root && root.signature;
  const bundle = root && root.bundle;
  if (!sig || !bundle || typeof bundle !== 'object') throw new PlanError(VERIFY_FAILED);
  if (sig.algorithm !== SIGNATURE_ALGORITHM || sig.signing_key_fingerprint !== server.fingerprint) throw new PlanError(VERIFY_FAILED);
  let der;
  try { der = C.b64Decode(sig.value); } catch { throw new PlanError(VERIFY_FAILED); }
  let canonical;
  try { canonical = C.canonicalJson(bundle); } catch { throw new PlanError(VERIFY_FAILED); }
  if (!(await C.verifyEcdsa(server, der, C.utf8(canonical)))) throw new PlanError(VERIFY_FAILED);
  if (bundle.schema !== BUNDLE_SCHEMA || bundle.v !== 1) throw new PlanError(VERIFY_FAILED);
  const head = bundle.head || {};
  const lockOk = expect.dataKeyId != null
    ? head.lock === 'DATA_KEY' && head.data_key_id === expect.dataKeyId
    : (head.lock == null || head.lock === 'PLAN_KEY') && head.plan_key_id === expect.planKeyId;
  if (!lockOk || head.device_code !== expect.deviceCode || head.user_id !== expect.userId) {
    throw new PlanError(VERIFY_FAILED);
  }
  if (expect.deviceId != null && head.device_id !== expect.deviceId) throw new PlanError(VERIFY_FAILED);
  if (!Number.isInteger(head.seq) || head.seq < 1) throw new PlanError(VERIFY_FAILED);
  if (expect.lastSeq != null && !(head.seq > expect.lastSeq)) throw new PlanError(alreadyCurrent(expect.lastSeq), 'CURRENT');
  return bundle;
}

/** 봉투 바이트 → 확인된 bundle(6장 2~8). */
export async function readBundle(bytes, planKey, server, expect) {
  const plain = await gunzip(await openEnvelope(bytes, planKey));
  return verifySigned(plain, server, { ...expect, planKeyId: await D.planKeyId(planKey.spki) });
}

/** B' 봉투 바이트 → 확인된 bundle(6-2). */
export async function readBundleDk(bytes, dk, server, expect) {
  const plain = await gunzip(await openEnvelopeDk(bytes, dk));
  return verifySigned(plain, server, { ...expect, planKeyId: undefined, dataKeyId: dk.keyId });
}

// ── 계획 칸(안드로이드 PlanUnitKeys 와 같은 열쇠) ─────────────────────────────────
export const GROUPS = ['race', 'casino', 'lottery'];
export const RACE_LABELS = { HORSE_RACING: '경마', CYCLE_RACING: '경륜', MOTORBOAT_RACING: '경정', BULLFIGHTING: '소싸움' };

export function unitKey(group, row) {
  if (group === 'race') return `RACE:${row.monthly_plan_id}`;
  if (group === 'casino') return `CASINO:${row.monthly_plan_id}:${row.target_id ?? ''}`;
  return `LOTTERY:${row.history_id}`;
}

/** 칸의 날짜·장소·업종(대조와 목록에 씀). */
export function unitFacts(group, row) {
  if (group === 'lottery') {
    return { date: String(row.inspection_date || '').slice(0, 10), place: String(row.store_id ?? ''), business: row.category_id === 'T' ? 'TOTO' : 'LOTTO',
      name: row.store_name || '', address: row.address || '' };
  }
  return { date: String(row.plan_date || '').slice(0, 10), place: String(row.target_id ?? ''), business: row.business_type_code || (group === 'casino' ? 'CASINO' : ''),
    name: row.venue || '', address: '' };
}

/** 묶음 → [{key, group, month, row, ...facts}] (달 → 업종 묶음 차례). */
export function planUnits(bundle) {
  const out = [];
  for (const m of (bundle && bundle.months) || []) {
    for (const group of GROUPS) {
      for (const row of m[group] || []) out.push({ key: unitKey(group, row), group, month: m.month, row, confirm: m.confirm, ...unitFacts(group, row) });
    }
  }
  return out;
}

/**
 * 앞 묶음과 견주기(설계 4-5). 돌려줌 {changes: {key: {change, previousDate?}}, removed: [앞 묶음에만 있는 칸]}.
 * change = SAME · NEW · DATE_CHANGED · PLACE_CHANGED. 빠진 칸은 removed 에(그 칸의 초안을 「계획에서 빠짐」으로).
 * 앞 묶음이 없으면 모두 SAME(처음 받음 — 「바뀐 것」으로 세지 않음).
 */
export function diffBundles(prev, next) {
  const before = new Map(planUnits(prev).map((u) => [u.key, u]));
  const changes = {};
  for (const u of planUnits(next)) {
    const p = before.get(u.key);
    if (!prev) changes[u.key] = { change: 'SAME' };
    else if (!p) changes[u.key] = { change: 'NEW' };
    else if (p.place !== u.place || p.business !== u.business) changes[u.key] = { change: 'PLACE_CHANGED' };
    else if (p.date !== u.date) changes[u.key] = { change: 'DATE_CHANGED', previousDate: p.date };
    else changes[u.key] = { change: 'SAME' };
    before.delete(u.key);
  }
  // 앞 묶음에 있던 달이 새 묶음 범위(이번 달·다음 달) 밖으로 나간 것은 「빠짐」이 아니다.
  const months = new Set(((next && next.head && next.head.months) || []));
  const removed = [...before.values()].filter((u) => months.has(u.month));
  return { changes, removed };
}

/** 「12월 계획: 점검 18건 · 바뀐 것 2건 · 빠진 것 1건」 */
export function monthLines(bundle, diff) {
  const lines = [];
  for (const m of (bundle && bundle.months) || []) {
    const units = planUnits({ months: [m] });
    const changed = units.filter((u) => diff && diff.changes[u.key] && diff.changes[u.key].change !== 'SAME').length;
    const removed = diff ? diff.removed.filter((u) => u.month === m.month).length : 0;
    let t = `${Number(m.month.slice(5))}월 계획: 점검 ${units.length}건`;
    if (changed) t += ` · 바뀐 것 ${changed}건`;
    if (removed) t += ` · 빠진 것 ${removed}건`;
    lines.push(t);
  }
  return lines;
}

// ── 6-1 점검 탭 보이기 · 404 셈 ───────────────────────────────────────────────
/** 받기 결과를 상태에 반영. state = {hasBundle, gone404Days: ['YYYY-MM-DD'], blocked}. kind = 'IMPORTED'|'NOT_FOUND'|'FAILED'. */
export function nextAccess(state, kind, today) {
  const s = { hasBundle: !!state.hasBundle, gone404Days: [...(state.gone404Days || [])], blocked: !!state.blocked };
  if (kind === 'IMPORTED') return { hasBundle: true, gone404Days: [], blocked: false };
  if (kind === 'NOT_FOUND' && s.hasBundle) {
    if (!s.gone404Days.includes(today)) s.gone404Days.push(today);
    s.gone404Days = s.gone404Days.slice(-2);
    if (s.gone404Days.length >= 2) s.blocked = true;
  }
  return s;
}

/** 탭: 묶음이 있고 막히지 않았으면 보임. 막혔어도 남은 건(보낼 것·보냄·거절됨)이 있으면 보임(보내기·받은 결과만). */
export function tabVisible(access, pendingCount) {
  if (!access || !access.hasBundle) return false;
  if (!access.blocked) return true;
  return pendingCount > 0;
}

// ── 숫자(DEC-1101-31) ─────────────────────────────────────────────────────────
export const RULES = { REGISTRATION_WARN_DAYS: 14, STALE_BUNDLE_DAYS: 7, NOT_ACCEPTED_DAYS: 2, PART_BYTES: 20 * 1024 * 1024, QUIET_FETCH_HOURS: 6, ACCEPTED_KEEP_DAYS: 30 };
