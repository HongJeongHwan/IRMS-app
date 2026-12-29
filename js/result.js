// REQ-1110 P7 [결과 보내기] 파일 — docs/ai/tasks/REQ-1101-format-plan-bundle.md 9장(irms-inspection-result v1).
// 서버 modules/inspection/mobile_result_import.parse_result_file 가 받는 모양, 시험 자료 tests/fixtures/req1101/result_vectors.json.
//   보내는 파일 = zip(저장만) { irms-record.irmsrec : IRMSREC1 봉투(REQ-889, 당첨 확인 기록과 같은 열쇠), irms-device.json : 기기 서명 }
//   안쪽 zip   = manifest.json · visits/<item_uuid>/visit.json · visits/<item_uuid>/<사진>.jpg · attendance.json(출퇴근 줄, REQ-1141 형식 9-8)
// 평문(안쪽 zip)은 메모리에만 있고 기기에 파일로 남기지 않는다. 브라우저·Node(시험) 둘 다에서 도는 순수 ES 모듈.

import { buildZip } from './zip.js';
import { sealRecord, RECORD_INNER_NAME } from './crypto.js';
import { deviceFile, DEVICE_FILE_NAME } from './device.js';
import { isoLocal, stamp } from './records.js';

export const FORMAT = 'irms-inspection-result';
export const VERSION = 1;
export const PLATFORM = 'ios-pwa';
export const PART_BYTES = 20 * 1024 * 1024;      // DEC-1101-31 — 안드로이드와 같게 20MB 씩
// VISIT_ONLY — 복권 「미점검(방문만)」(REQ-1139, PC REQ-1138): 점검결과가 아니라 방문기록(form·store_photo 만).
export const KINDS = ['NEW', 'EDIT', 'PAIR_JOIN', 'NON_EXECUTION', 'VISIT_ONLY'];
export const KIND_LABELS = { NEW: '새 등록', EDIT: '수정', PAIR_JOIN: '짝 합류', NON_EXECUTION: '미실시', VISIT_ONLY: '미점검(방문)' };
export const PHOTO_NAME = /^[A-Za-z0-9_-]{1,64}\.jpg$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const enc = new TextEncoder();

/** 새 건 uuid(소문자 8-4-4-4-12, v4). */
export function newItemUuid() {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * 건(item) → visit.json 객체(칸 차례는 형식 9-3 예와 같게). item = {uuid, rev, kind, group, baseVisitUuid,
 * work: {plan, label, form, photos: [{field, file}], pair?, nonExecution?, savedAt}}.
 */
export function visitJson(item) {
  const w = item.work || {};
  const out = {
    item_uuid: item.uuid, rev: item.rev || 0, kind: item.kind, form_group: item.group, saved_at: w.savedAt || '',
    plan: w.plan || {}, base_visit_uuid: item.kind === 'EDIT' ? (item.baseVisitUuid || null) : null,
    label: w.label || {}, form: ['NEW', 'EDIT', 'VISIT_ONLY'].includes(item.kind) ? (w.form || {}) : {},
    photos: ['NEW', 'EDIT', 'VISIT_ONLY'].includes(item.kind) ? (w.photos || []).map((p) => ({ field: p.field, file: p.file })) : [],
  };
  if (item.kind === 'PAIR_JOIN') out.pair = { visit_uuid: (w.pair || {}).visit_uuid || '', reason: (w.pair || {}).reason || '' };
  if (item.kind === 'NON_EXECUTION') out.non_execution = { reason: (w.nonExecution || {}).reason || '' };
  return out;
}

/** attendance = 출퇴근 줄 uuid 목록(REQ-1141, 형식 9-8) — 있을 때만 칸을 싣는다(없으면 지금 바이트 그대로). */
export function manifestJson({ created, user, device, app, bundleSeq, items, attendance = null }) {
  const m = { format: FORMAT, version: VERSION, created, user, device, app, bundle_seq: bundleSeq ?? 0, items };
  if (attendance && attendance.length) m.attendance = attendance;
  return m;
}

/** 앱 정보(manifest.app) — 웹앱 판. */
export const appInfo = (versionName, versionCode) => ({ platform: PLATFORM, versionName, versionCode });

/**
 * 안쪽 zip. visits = [{json: visit.json 객체, photos: [{file, bytes}]}] (manifest.items 차례).
 * 사진 이름 규칙에 맞지 않거나 visit.json 에 없는 사진은 넣지 않는다(서버가 파일 통째 거절하므로).
 */
export function innerZip(manifest, visits, date, attendance = null) {
  const files = [{ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest)) }];
  // REQ-1141 출퇴근 줄 — 맨 위 attendance.json {"records":[…]}(manifest.attendance 와 같은 목록).
  if (attendance && attendance.length) files.push({ name: 'attendance.json', data: enc.encode(JSON.stringify({ records: attendance })) });
  for (const v of visits) {
    const id = v.json.item_uuid;
    files.push({ name: `visits/${id}/visit.json`, data: enc.encode(JSON.stringify(v.json)) });
    const used = new Set((v.json.photos || []).map((p) => p.file));
    for (const p of v.photos || []) {
      if (!PHOTO_NAME.test(p.file) || !used.has(p.file)) continue;
      files.push({ name: `visits/${id}/${p.file}`, data: p.bytes });
    }
  }
  return buildZip(files, date, { python: true });
}

export const fileName = (code, now, part = 1) => `IRMS-result-${code}-${stamp(now)}${part > 1 ? `-${part}` : ''}.zip`;

/**
 * 보내는 파일 하나. device = {privateKey, spki, fp, code}, planKey = {spki}(있으면 irms-device.json 에 실림).
 * [fixed] = {ephemeralJwk, iv} 시험에서만. 돌려줌 {name, bytes, inner}(inner 는 시험용).
 */
export async function sealResultFile({ manifest, visits, now, name, recordPublicKeyB64, device, planKey = null, fixed = {}, attendance = null }) {
  if (!recordPublicKeyB64) throw new Error('기록 암호화 공개키가 웹앱 설정에 없어 보낼 수 없습니다.');
  if (!device) throw new Error('기기 열쇠가 없어 결과를 보낼 수 없습니다.');
  if (!Number.isInteger(manifest.user)) throw new Error('이 휴대폰에 등록된 IRMS 사용자가 없어 보낼 수 없습니다.');
  const date = new Date(now);
  const inner = innerZip(manifest, visits, date, attendance);
  const envelope = await sealRecord(inner, recordPublicKeyB64, { user: manifest.user, created: manifest.created, name }, fixed);
  const bytes = buildZip([
    { name: RECORD_INNER_NAME, data: envelope },
    { name: DEVICE_FILE_NAME, data: await deviceFile(device, envelope, planKey) },
  ], date, { python: true });
  return { name, bytes, inner, envelope };
}

/** 건 크기(visit.json + 사진)로 20MB 씩 나누기. sized = [{uuid, bytes}] 차례 그대로. 한 건이 한도보다 크면 그 건만 한 묶음. */
export function splitParts(sized, limit = PART_BYTES) {
  const parts = [];
  let cur = [];
  let size = 0;
  for (const s of sized) {
    if (cur.length && size + s.bytes > limit) { parts.push(cur); cur = []; size = 0; }
    cur.push(s.uuid);
    size += s.bytes;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/** 처리 차례(서버와 같음): NEW → EDIT → PAIR_JOIN → NON_EXECUTION → VISIT_ONLY, 같은 일 안에서는 원래 차례. */
export function orderItems(items) {
  return KINDS.flatMap((k) => items.filter((i) => i.kind === k));
}

/**
 * 보낼 건들 → 파일들. items = 「보낼 것」 건, photosOf(item) = [{file, bytes}](기기 안에서 푼 사진).
 * ctx = {user, deviceCode, bundleSeq, app, recordPublicKeyB64, device, planKey, now, attendance?}.
 * ctx.attendance = 보낼 출퇴근 줄(REQ-1141, seq 차례) — attendancePerFile 줄씩 앞 파일부터 싣고, 파일이 모자라면 출퇴근만 든 파일을 더 만든다.
 * 돌려줌 [{name, bytes, itemUuids, attendanceUuids}] + skipped [{uuid, reason}](사진이 빠진 건).
 */
export async function buildResultFiles(items, photosOf, ctx) {
  const prepared = [];
  const skipped = [];
  for (const item of orderItems(items)) {
    const json = visitJson(item);
    const photos = json.photos.length ? await photosOf(item) : [];
    const have = new Set(photos.map((p) => p.file));
    const missing = json.photos.filter((p) => !have.has(p.file));
    if (missing.length) { skipped.push({ uuid: item.uuid, reason: `사진 ${missing.length}장을 찾지 못했습니다` }); continue; }
    const bytes = enc.encode(JSON.stringify(json)).length + photos.reduce((s, p) => s + p.bytes.length, 0);
    prepared.push({ uuid: item.uuid, json, photos, bytes });
  }
  const byId = new Map(prepared.map((p) => [p.uuid, p]));
  const parts = splitParts(prepared);
  const att = [];
  const perFile = ctx.attendancePerFile || 60;
  for (let i = 0; i < (ctx.attendance || []).length; i += perFile) att.push(ctx.attendance.slice(i, i + perFile));
  while (parts.length < att.length) parts.push([]);
  const out = [];
  const created = isoLocal(ctx.now);
  for (let i = 0; i < parts.length; i++) {
    const uuids = parts[i];
    const records = att[i] || [];
    const attendanceUuids = records.map((r) => r.record_uuid);
    const manifest = manifestJson({ created, user: ctx.user, device: ctx.deviceCode, app: ctx.app, bundleSeq: ctx.bundleSeq, items: uuids, attendance: attendanceUuids });
    const name = fileName(ctx.deviceCode, ctx.now, i + 1);
    const file = await sealResultFile({ manifest, visits: uuids.map((u) => byId.get(u)), now: ctx.now, name,
      recordPublicKeyB64: ctx.recordPublicKeyB64, device: ctx.device, planKey: ctx.planKey, attendance: records });
    out.push({ name: file.name, bytes: file.bytes, itemUuids: uuids, attendanceUuids });
  }
  return { files: out, skipped };
}
