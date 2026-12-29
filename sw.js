// REQ-875 서비스 워커 — 앱 파일을 미리 받아 두어 현장(인터넷이 약한 곳)에서도 열리게 한다.
// 새 버전을 올리면 VERSION 이 바뀌어 새 워커가 「대기」 → 화면 띠 「새 버전이 있습니다 [새로 고침]」 → SKIP_WAITING → 다시 열림.
// 당첨 자료(data/)와 제미나이는 캐시하지 않는다(늘 네트워크, 자료는 앱이 IndexedDB 에 암호문으로 둔다).
const VERSION = '1.2.5';
// REQ-1114 P10: 시험버전(/IRMS-app/beta/)은 같은 출처라 캐시 이름을 따로 쓰고, 정식 워커는 /beta/ 아래를 건드리지 않는다
// (정식 범위 /IRMS-app/ 이 /beta/ 를 품으므로 — 서로 캐시를 지우거나 정식 index.html 을 시험버전에 내주지 않게).
const BETA = /\/beta\//.test(self.location.pathname);
const BETA_PREFIX = 'irms-wincheck-beta-';
const PREFIX = BETA ? BETA_PREFIX : 'irms-wincheck-';
const CACHE = `${PREFIX}${VERSION}`;
const FILES = [
  './', './index.html', './app.css', './manifest.webmanifest',
  './js/app.js', './js/config.js', './js/crypto.js', './js/wins.js', './js/binding.js', './js/gemini.js', './js/db.js', './js/records.js', './js/zip.js', './js/device.js',
  './js/vault.js', './js/applock.js', './js/plan.js', './js/result.js', './js/forms.js', './js/ix.js', './js/inspect.js', './js/inspect-input.js', './js/inspect-store.js', './js/beta.js', './js/attendance.js', './js/attendance-store.js', './js/attendance-view.js', './inspect.css',
  './fonts/PretendardGOV-Regular.subset.woff2', './fonts/PretendardGOV-Medium.subset.woff2', './fonts/PretendardGOV-SemiBold.subset.woff2', './fonts/PretendardGOV-Bold.subset.woff2',
  './vendor/jsQR.js', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE && (BETA || !k.startsWith(BETA_PREFIX))).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!BETA && url.pathname.includes('/beta/')) return; // 시험버전 길은 시험버전 워커(또는 네트워크)가 맡는다
  if (url.pathname.includes('/data/') || url.pathname.includes('/plan/')) return; // 당첨 자료·계획 파일은 늘 네트워크
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
