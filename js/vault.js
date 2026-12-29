// REQ-1105 P2 휴대폰 안 보관 암호화 — 기록·사진·(앞으로) 계획·초안을 꺼낼 수 없는 AES-GCM 열쇠로 싸서 IndexedDB 에 둔다.
// 열쇠는 db.js 가 keys 저장소에 'vault'(extractable=false)로 둔다. 여기는 열쇠를 받아 싸고 푸는 순수 함수만 — 브라우저·Node(시험) 둘 다.
//  · 싼 것 = {iv: Uint8Array(12), data: ArrayBuffer} — AAD 는 「irms-vault/1|<종류>|<id>[|<이름>]」(다른 칸에 옮겨 붙이면 풀리지 않게)
//  · 기록 한 건(저장 모양) = {v:1, id, sent, sentAt, bundle, bytes, body: 싼 record JSON, files: {이름: {iv, data, type}}}
//    목록·보낸 표시에 쓰는 id·sent·bytes 만 평문이고, 판매점·사진·판정은 모두 싼 쪽에 있다.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const VAULT_VERSION = 1;
export const aadFor = (kind, id, name = null) => enc.encode(`irms-vault/${VAULT_VERSION}|${kind}|${id}${name == null ? '' : `|${name}`}`);

export async function newVaultKey() {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealBytes(key, bytes, aad) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bytes);
  return { iv, data };
}

/** 풀기 — 열쇠·AAD 가 다르거나 고쳐졌으면 예외. */
export async function openBytes(key, sealed, aad) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv, additionalData: aad }, key, sealed.data));
}

export const sealJson = (key, value, aad) => sealBytes(key, enc.encode(JSON.stringify(value)), aad);
export const openJson = async (key, sealed, aad) => JSON.parse(dec.decode(await openBytes(key, sealed, aad)));

const toBytes = async (v) => {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (v && typeof v.arrayBuffer === 'function') return new Uint8Array(await v.arrayBuffer());
  throw new TypeError('사진 자료가 아닙니다');
};

/** 평문 기록 {id, record, files:{이름: Blob|Uint8Array}, sent, sentAt?, bundle?, bytes} → 저장 모양. */
export async function sealRecordEntry(key, entry) {
  const files = {};
  for (const [name, blob] of Object.entries(entry.files || {})) {
    const sealed = await sealBytes(key, await toBytes(blob), aadFor('records', entry.id, name));
    files[name] = { ...sealed, type: (blob && blob.type) || 'image/jpeg' };
  }
  const out = { v: VAULT_VERSION, id: entry.id, sent: !!entry.sent, bytes: entry.bytes || 0, body: await sealJson(key, entry.record, aadFor('records', entry.id)), files };
  if (entry.sentAt) out.sentAt = entry.sentAt;
  if (entry.bundle) out.bundle = entry.bundle;
  return out;
}

/** 저장 모양 → {id, sent, sentAt, bundle, bytes, record, fileNames}. 사진은 풀지 않는다(목록용). */
export async function openRecordMeta(key, stored) {
  return {
    id: stored.id, sent: !!stored.sent, sentAt: stored.sentAt ?? null, bundle: stored.bundle ?? null, bytes: stored.bytes || 0,
    record: await openJson(key, stored.body, aadFor('records', stored.id)), fileNames: Object.keys(stored.files || {}),
  };
}

/** 저장 모양의 사진들 → {이름: Uint8Array}. */
export async function openRecordFiles(key, stored) {
  const out = {};
  for (const [name, sealed] of Object.entries(stored.files || {})) out[name] = await openBytes(key, sealed, aadFor('records', stored.id, name));
  return out;
}

export const isPlainRecord = (v) => !!v && typeof v === 'object' && v.record && typeof v.record === 'object' && !v.body;

/**
 * DB 1판(평문 records 저장소) → 2판(sealedRecords) 옮기기. 한 건씩 「싸서 새 곳에 쓰고 → 옛 것을 지운다」 —
 * 도중에 멈춰도 옛 것이 남아 다음에 다시 옮긴다(같은 id 는 덮어씀). 사용자 자료를 잃지 않는다.
 * io = {oldIds(), getOld(id), putNew(id, stored), delOld(id)}. 돌려줌: {moved, skipped}.
 */
export async function migratePlainRecords(io, key) {
  let moved = 0;
  let skipped = 0;
  for (const id of await io.oldIds()) {
    const old = await io.getOld(id);
    if (!isPlainRecord(old)) { skipped += 1; continue; }
    const stored = await sealRecordEntry(key, { ...old, id: old.id || id });
    // 쓴 것을 다시 풀어 보아 맞을 때만 옛 것을 지운다.
    const check = await openRecordMeta(key, stored);
    if (JSON.stringify(check.record) !== JSON.stringify(old.record)) throw new Error('기록을 옮기다 확인에 실패했습니다');
    await io.putNew(stored.id, stored);
    await io.delOld(id);
    moved += 1;
  }
  return { moved, skipped };
}
