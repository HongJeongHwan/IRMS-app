// REQ-1114 P10 시험버전 웹앱(/beta/) — 설계 docs/ai/tasks/REQ-1101-app-inspection-input-logic.md 9-1 (2).
// 같은 파일을 Pages /IRMS-app/beta/ 에 올려 쓰고, 길(pathname)로 시험버전인지 가른다. 시험버전은 DB 이름·서비스 워커 범위·캐시·manifest 를 따로 쓴다.
// 점검 기능은 서버가 서명한 등록 QR(irmsdev:v1)의 t=1(시험버전 사용자 = 관리자 이상)일 때만 연다. 받은 계획 묶음 머리 head.t 가 있으면 그것을 따른다
// (등록 뒤 역할이 바뀌면 [새로 받기] 때 따름). 브라우저·Node(시험) 둘 다에서 도는 순수 ES 모듈.

export const BETA_SEGMENT = /\/beta\//;
export const BAND_TEXT = '시험버전';
export const LOCKED_TEXT = '시험버전은 관리자만 씁니다';
export const DB_NAME = 'irms-wincheck';
export const BETA_DB_NAME = 'irms-wincheck-beta';

/** 이 길이 시험버전인가(/IRMS-app/beta/…). */
export const isBetaPath = (pathname) => BETA_SEGMENT.test(String(pathname || ''));
export const isBeta = () => typeof location !== 'undefined' && isBetaPath(location.pathname);
export const dbNameFor = (pathname) => (isBetaPath(pathname) ? BETA_DB_NAME : DB_NAME);

/** 시험버전 사용자인가 — 받은 묶음 머리 t 가 있으면 그것, 없으면 확인된 등록 QR 의 t. 둘 다 없으면 아니다. */
export function pilotUser({ activation = null, head = null } = {}) {
  if (head && (head.t === 0 || head.t === 1)) return head.t === 1;
  return !!(activation && activation.t === 1);
}

/** 시험버전에서 점검 기능을 막을까. 정식 길에서는 늘 false(정식 웹앱 동작 그대로). */
export const betaLocked = ({ beta, activation, head }) => !!beta && !pilotUser({ activation, head });

/**
 * 당첨 자료(data/)·계획 파일(plan/)은 맨 위 폴더에만 있다(올리기 도구가 beta/ 아래에 두지 않음 — pages_publish.check_beta_folder).
 * 시험버전(/beta/)은 한 칸 위를 본다. 정식은 base 그대로.
 */
export function sharedBase(pathname, base) {
  const b = String(base || '');
  return isBetaPath(pathname) && b.startsWith('./') ? `../${b.slice(2)}` : b;
}
