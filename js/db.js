// REQ-875 휴대폰 안 저장소(IndexedDB). 자료 열쇠는 꺼낼 수 없는 CryptoKey 로, 당첨 자료는 받은 암호문 그대로 둔다.
//  kv      : 설정·사용자 연결·마지막 본 시각·기기 id·당첨 자료 요약
//  keys    : key id → CryptoKey(AES-GCM, extractable=false). 'local' = 이 휴대폰의 제미나이 키를 감싸는 열쇠
//  wins    : 'current' → {packageId, generatedAt, keyId, blob(암호문), label, contentId, summary}
//  records : (1판) 기록 id → {id, record, files: {이름: Blob}, sent} — 평문. 2판부터 비어 있다(sealedRecords 로 옮김)
//  sealedRecords : (2판, REQ-1105 P2) 기록 id → vault.js 저장 모양(판매점·사진·판정은 'vault' 열쇠로 싼 것)
//  vault   : (2판) 계획·초안·점검 사진 같은 점검 자료 — id → {iv, data, type?} ('vault' 열쇠로 싼 것)
//  keys 'vault' = 위 둘을 싸는 AES-GCM(extractable=false), 'plan' = 계획 풀기 ECDH(device.js), 'device' = 기기 서명 ECDSA

import * as V from './vault.js';
import { dbNameFor } from './beta.js';

// 시험버전(/beta/, DEC-1101-34 P10)은 같은 출처라 DB 이름을 따로 쓴다 — 정식 웹앱 DB 판을 건드리지 않게.
export const DB_NAME = dbNameFor(typeof location !== 'undefined' ? location.pathname : '');
const DB_VERSION = 2;
let opened = null;

function req(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

export function openDb() {
  if (opened) return opened;
  opened = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      // 판 올림은 저장소를 더하기만 한다(옛 저장소·자료는 그대로 — 옮기기는 migrateRecords 가 열린 뒤에).
      for (const name of ['kv', 'keys', 'wins', 'records', 'sealedRecords', 'vault']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opened;
}

async function tx(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((v) => { result = v; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('저장소 쓰기가 취소되었습니다.'));
  });
}

export const get = (store, key) => tx(store, 'readonly', (s) => req(s.get(key)));
export const put = (store, key, value) => tx(store, 'readwrite', (s) => req(s.put(value, key)));
export const del = (store, key) => tx(store, 'readwrite', (s) => req(s.delete(key)));
export const keys = (store) => tx(store, 'readonly', (s) => req(s.getAllKeys()));
export const all = (store) => tx(store, 'readonly', (s) => req(s.getAll()));

export const kvGet = (k, fallback = null) => get('kv', k).then((v) => (v === undefined ? fallback : v));
export const kvSet = (k, v) => put('kv', k, v);

/** 이 휴대폰 전용 AES-GCM 열쇠(꺼낼 수 없음, 안드로이드 키스토어 대신). 'local' = 제미나이 키, 'vault' = 기록·점검 자료. */
const keyCache = new Map();
function aesKey(id) {
  // 처음 만들 때 두 곳이 동시에 불러도 열쇠가 하나만 생기게 약속(Promise)을 둔다.
  if (!keyCache.has(id)) {
    keyCache.set(id, (async () => {
      let key = await get('keys', id);
      if (!key) {
        key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        await put('keys', id, key);
      }
      return key;
    })().catch((e) => { keyCache.delete(id); throw e; }));
  }
  return keyCache.get(id);
}
const localKey = () => aesKey('local');
const vaultKey = () => aesKey('vault');

export async function sealText(text, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, await localKey(), new TextEncoder().encode(text));
  return { iv, data: new Uint8Array(data) };
}

export async function openText(sealed, aad) {
  if (!sealed) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv, additionalData: new TextEncoder().encode(aad) }, await localKey(), sealed.data);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** 오래 남게 해 달라고 요청(홈 화면에 추가한 웹앱이면 대개 허락). */
export async function askPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* 무시 */ }
  return false;
}

// ── REQ-1105 P2 기록 보관(암호화) ─────────────────────────────────────────────────

/** 1판 평문 기록을 싸서 sealedRecords 로 옮긴다(열 때마다 — 남은 것이 없으면 바로 끝). */
export async function migrateRecords() {
  const key = await vaultKey();
  return V.migratePlainRecords({
    oldIds: () => keys('records'),
    getOld: (id) => get('records', id),
    putNew: (id, stored) => put('sealedRecords', id, stored),
    delOld: (id) => del('records', id),
  }, key);
}

/** 기록 한 건 저장. entry = {id, record, files: {이름: Blob}, sent, bytes, sentAt?, bundle?}. */
export async function putRecord(entry) {
  return put('sealedRecords', entry.id, await V.sealRecordEntry(await vaultKey(), entry));
}

/** 모든 기록 → [{id, sent, sentAt, bundle, bytes, record, fileNames}] (사진은 풀지 않음). 풀리지 않는 건은 건너뜀. */
export async function allRecords() {
  const key = await vaultKey();
  const out = [];
  for (const stored of await all('sealedRecords')) {
    try { out.push(await V.openRecordMeta(key, stored)); } catch { /* 열쇠가 바뀐 건은 보이지 않음 */ }
  }
  return out;
}

/** 한 건의 사진 → {이름: Uint8Array}. */
export async function recordFiles(id) {
  const stored = await get('sealedRecords', id);
  return stored ? V.openRecordFiles(await vaultKey(), stored) : {};
}

export const recordIds = () => keys('sealedRecords');
export const deleteRecord = (id) => del('sealedRecords', id);

/** 보낸 것으로 표시(평문 칸만 고침 — 다시 싸지 않음). */
export async function markRecordSent(id, info) {
  const stored = await get('sealedRecords', id);
  if (!stored) return;
  await put('sealedRecords', id, { ...stored, sent: true, sentAt: info.sentAt, bundle: info.bundle });
}

// 점검 자료(계획·초안·사진) — P4~P7 이 쓴다. id 예: 'plan:current', 'draft:<열쇠>', 'photo:<id>'.
export async function vaultPut(id, value) { return put('vault', id, await V.sealJson(await vaultKey(), value, V.aadFor('vault', id))); }
export async function vaultGet(id) {
  const sealed = await get('vault', id);
  return sealed ? V.openJson(await vaultKey(), sealed, V.aadFor('vault', id)) : null;
}
export async function vaultPutBlob(id, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return put('vault', id, { ...(await V.sealBytes(await vaultKey(), bytes, V.aadFor('vault', id))), type: blob.type || 'application/octet-stream' });
}
export async function vaultGetBlob(id) {
  const sealed = await get('vault', id);
  return sealed ? new Blob([await V.openBytes(await vaultKey(), sealed, V.aadFor('vault', id))], { type: sealed.type }) : null;
}
export const vaultDel = (id) => del('vault', id);
export const vaultIds = async (prefix = '') => (await keys('vault')).filter((k) => String(k).startsWith(prefix));
