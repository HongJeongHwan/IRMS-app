// REQ-1105 P3 앱 잠금 PIN — 안드로이드 security/AppLockManager.kt 와 같은 규칙.
//  · PIN 숫자 6자리, 소금 32바이트, PBKDF2-HMAC-SHA256 210,000회, 32바이트(256비트) — 같은 PIN·소금이면 안드로이드와 같은 바이트
//  · 5회 틀리면 15분 잠김(틀린 횟수는 그때 0으로), 화면을 떠난 지 5분이 지나면 다시 잠김
//  · 점검 기능은 PIN 잠금이 켜져 있어야 열린다(inspectionGate)
// 저장: io = {get(): 상태|null, set(상태)} (db.js kv 'appLock'). 상태 = {salt, hash(base64), failed, lockedUntil, backgroundedAt}.
// 브라우저·Node(시험) 둘 다에서 도는 순수 ES 모듈.

const subtle = globalThis.crypto.subtle;

export const PIN_LENGTH = 6;
export const SALT_BYTES = 32;
export const PBKDF2_ITERATIONS = 210_000;
export const HASH_BITS = 256;
export const INACTIVITY_MINUTES = 5;
export const MAX_FAILURES = 5;
export const LOCKOUT_MS = 15 * 60_000;
export const KV_KEY = 'appLock';

export const MSG_FORMAT = 'PIN은 숫자 6자리여야 합니다.';
export const MSG_CONFIRM = 'PIN 확인 값이 일치하지 않습니다.';
export const MSG_NEW_FORMAT = '새 PIN은 숫자 6자리여야 합니다.';
export const MSG_NEW_CONFIRM = '새 PIN 확인 값이 일치하지 않습니다.';
export const MSG_SAME = '지금 PIN과 다른 번호를 입력해 주세요.';
export const wrongPinMessage = (left) => `PIN이 일치하지 않습니다. ${left}회 남았습니다.`;
export function lockedMessage(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `PIN 입력이 잠겼습니다. ${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초 후 다시 시도해 주세요.`;
}

export class PinError extends Error {}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const isValidPin = (pin) => typeof pin === 'string' && pin.length === PIN_LENGTH && /^[0-9]+$/.test(pin);

/** PBKDF2-HMAC-SHA256(PIN, 소금, 210,000회) → 32바이트. */
export async function derivePinHash(pin, salt, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, HASH_BITS));
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * 점검 탭에 무엇을 보이나.
 *  HIDDEN    — 현장 사용자가 아님(서명된 계획 묶음 머리에서 온 값, 기본 숨김)
 *  HOME_ONLY — 사파리 탭(홈 화면 앱이 아님) → ⑭ 세 단계 안내
 *  NEED_PIN  — 앱 잠금 PIN 이 아직 없음 → PIN 설정
 *  LOCKED    — PIN 은 있으나 잠김
 *  OPEN      — 점검 기능을 연다
 */
export function inspectionGate({ fieldUser, standalone, pinConfigured, unlocked, betaLocked = false }) {
  if (!fieldUser) return 'HIDDEN';
  if (betaLocked) return 'BETA_LOCKED'; // REQ-1114 P10: 시험버전(/beta/)인데 등록 QR t=1 이 아님 — 정식 길에서는 늘 false
  if (!standalone) return 'HOME_ONLY';
  if (!pinConfigured) return 'NEED_PIN';
  if (!unlocked) return 'LOCKED';
  return 'OPEN';
}

export class AppLock {
  constructor(io, { now = () => Date.now(), iterations = PBKDF2_ITERATIONS } = {}) {
    this.io = io;
    this.now = now;
    this.iterations = iterations;
    this.unlocked = false;
  }

  async state() { return (await this.io.get()) || {}; }

  async isConfigured() {
    const s = await this.state();
    return !!(s.salt && s.hash);
  }

  /** 처음 PIN 설정(맞으면 바로 풀린 상태). 틀리면 PinError(화면 문구). */
  async configure(pin, confirmation) {
    if (!isValidPin(pin)) throw new PinError(MSG_FORMAT);
    if (pin !== confirmation) throw new PinError(MSG_CONFIRM);
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const hash = await derivePinHash(pin, salt, this.iterations);
    await this.io.set({ salt: b64(salt), hash: b64(hash), failed: 0, lockedUntil: 0, backgroundedAt: 0 });
    this.unlocked = true;
  }

  async remainingLockout() {
    const s = await this.state();
    return Math.max(0, (s.lockedUntil || 0) - this.now());
  }

  /** 돌려줌: {ok:true} | {ok:false, left:n} | {ok:false, lockedMs}. */
  async unlock(pin) {
    const s = await this.state();
    const now = this.now();
    if ((s.lockedUntil || 0) > now) return { ok: false, lockedMs: s.lockedUntil - now };
    let match = false;
    if (isValidPin(pin) && s.salt && s.hash) match = sameBytes(await derivePinHash(pin, unb64(s.salt), this.iterations), unb64(s.hash));
    if (!match) {
      const failed = (s.failed || 0) + 1;
      if (failed >= MAX_FAILURES) {
        await this.io.set({ ...s, failed: 0, lockedUntil: now + LOCKOUT_MS });
        return { ok: false, lockedMs: LOCKOUT_MS };
      }
      await this.io.set({ ...s, failed });
      return { ok: false, left: MAX_FAILURES - failed };
    }
    await this.io.set({ ...s, failed: 0, lockedUntil: 0, backgroundedAt: 0 });
    this.unlocked = true;
    return { ok: true };
  }

  /** 설정 › PIN 바꾸기 — 지금 PIN 은 unlock 으로 확인(틀리면 같은 실패 횟수에 들어감). */
  async change(current, next, confirmation) {
    if (!isValidPin(next)) throw new PinError(MSG_NEW_FORMAT);
    if (next !== confirmation) throw new PinError(MSG_NEW_CONFIRM);
    if (next === current) throw new PinError(MSG_SAME);
    const r = await this.unlock(current);
    if (!r.ok) return r;
    await this.configure(next, confirmation);
    return { ok: true };
  }

  lock() { this.unlocked = false; }

  async onBackgrounded() {
    if (!this.unlocked) return;
    await this.io.set({ ...(await this.state()), backgroundedAt: this.now() });
  }

  /** 돌아왔을 때 — 잠가야 하면 true. */
  async onForegrounded() {
    const s = await this.state();
    const at = s.backgroundedAt || 0;
    if (at) await this.io.set({ ...s, backgroundedAt: 0 });
    if (!this.unlocked || at <= 0) return !this.unlocked;
    const elapsed = this.now() - at;
    if (elapsed < 0 || elapsed >= INACTIVITY_MINUTES * 60_000) {
      this.lock();
      return true;
    }
    return false;
  }
}
