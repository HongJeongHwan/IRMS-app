// REQ-1110 P5·P6 입력 화면 ⑤ 경주류+소싸움 · ⑥ 카지노 · ⑦ 복권류 — PC 등록 화면과 같은 항목·차례(설계 4장 표), 화면만 휴대폰에 맞춤.
// 초안 → 폼 키·확인은 forms.js, 저장은 inspect-store.js. 「작성 중」은 바꿀 때마다 저절로 보관하고 [임시저장] 단추는 두지 않는다(설계 5-2).

import * as F from './forms.js';
import * as S from './inspect-store.js';
import { h, icon, field, select, pills, switchBtn, screen, notice, bizBadge, typeBadge, stBadge, mdw, md } from './ix.js';

const trim = (v) => String(v ?? '').trim();
const PHOTO_MAX = 2048;
const PHOTO_QUALITY = 0.88;

/** 사진 → 긴 변 2048px JPEG 88(EXIF·위치 버림). */
export async function photoJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const scale = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('사진을 저장하지 못했습니다'))), 'image/jpeg', PHOTO_QUALITY));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 위치(참고만, 허용 받을 때만) — 시작·끝 때. 실패하면 null. 보내는 파일에는 싣지 않는다(형식 9장에 칸 없음). */
export function locate() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: Date.now() }),
      () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  });
}

const LOTTERY_BIZ = { L: 'LOTTERY', T: 'SPORTS_TOTO' };

/** 복권 점검표: 그 판매점 것, 없으면(비계획·대체·짝) 같은 업종 점검표(서버가 발행 판으로 다시 확인). */
export function lotteryChecklist(bundle, storeId, categoryId) {
  const all = (bundle.checklists && bundle.checklists.lottery) || {};
  if (all[String(storeId)]) return all[String(storeId)];
  const biz = LOTTERY_BIZ[categoryId] || 'LOTTERY';
  for (const list of Object.values(all)) {
    const same = (list || []).filter((x) => x.business_type_code === biz).map((x) => { const y = { ...x }; delete y.shared_buyer_count; return y; });
    if (same.length) return same;
  }
  return null;
}

/**
 * 입력 화면 열기. ctx = {bundle, toast, confirm(title, text) → Promise<bool>, onClose(changed), now()}.
 * item = 건(작성 중이면 draft 를 이어 씀). readOnly = 보낼 것·보냄·접수됨·기록 보기.
 */
export function openEditor(ctx, item, { readOnly = false, recordView = false } = {}) {
  const B = ctx.bundle;
  const d = item.draft;
  const g = item.group;
  let locked = readOnly || recordView;
  let dirty = false;
  let saveTimer = null;
  let errorKeys = [];
  const thumbs = new Map();

  const meta = item.meta || {};
  const root = F.isRootHead(B && B.head);
  // REQ-1260: 이 버전 전에 만든 작성 중 새 건도 Root 가 아니면 그날 09:00~18:00 으로 맞춘다.
  if (!root && !d.fixed && d.mode !== 'EDIT' && item.state === 'DRAFT' && d.start) Object.assign(d, F.fixedSpan(d.start.slice(0, 10)));
  const sc = screen({
    title: meta.title || '',
    onBack: () => close(),
    menu: () => menuItems(),
  });
  document.body.append(sc.el);
  document.body.classList.add('ix-open');

  function menuItems() {
    const out = [];
    if (item.state === 'READY') out.push({ label: '보낼 것에서 빼기', onclick: async () => { await S.unready(item.uuid); item.state = 'DRAFT'; locked = false; ctx.toast('작성 중으로 되돌렸습니다.'); render(); } });
    if (item.state === 'DRAFT' && item.createdAt) out.push({ label: '지우기', red: true, onclick: async () => {
      if (!(await ctx.confirm('지우기', '작성 중인 내용과 사진을 지울까요?'))) return;
      await S.deleteDraft(item.uuid); close(true);
    } });
    if (item.planLock === 'PLACE_CHANGED') out.push({ label: '이 계획으로 다시 쓰기', onclick: async () => { await S.acknowledgePlanChange(item.uuid); item.planLock = null; render(); } });
    if (!out.length) out.push({ label: '닫기', onclick: () => close() });
    return out;
  }

  function close(changed = dirty) {
    clearTimeout(saveTimer);
    const finish = () => { for (const u of thumbs.values()) URL.revokeObjectURL(u); sc.el.remove(); document.body.classList.remove('ix-open'); ctx.onClose(changed); };
    if (!locked && dirty) saveNow().finally(finish); else finish();
  }

  async function saveNow() {
    if (locked) return;
    try {
      const saved = await S.saveDraft({ ...item, draft: d, work: null });
      Object.assign(item, saved);
    } catch (e) { ctx.toast(e.message); }
  }
  function changed(rerender = false) {
    dirty = true;
    d.savedAt = Date.now();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 600);
    if (rerender) render();
  }

  // ── 점검표 ────────────────────────────────────────────────────────────────
  function checklist() {
    if (g === 'race') return (B.checklists.race || {})[meta.businessCode] || null;
    if (g === 'casino') return (B.checklists.casino || {})[meta.formCode] || null;
    const store = d.mode === 'SUBSTITUTED' && d.substitute ? d.substitute : meta.store;
    return store ? lotteryChecklist(B, store.store_id, store.category_id) : null;
  }
  /** 겸업 함께 점검 점검표 — 묶음 checklists.lottery_joint(REQ-1113, PC joint_store_id 그대로)가 그 짝이면 그것, 아니면 같은 업종 점검표로 대신. */
  function jointChecklist() {
    const store = d.mode === 'SUBSTITUTED' && d.substitute ? d.substitute : meta.store;
    if (!d.joint || !store) return null;
    const bundled = ((B.checklists && B.checklists.lottery_joint) || {})[String(store.store_id)];
    const desc = (B.joint || {})[String(store.store_id)];
    if (bundled && desc && String(desc.store_id) === String(d.joint.store_id)) {
      const ownBiz = store.category_id === 'T' ? 'SPORTS_TOTO' : 'LOTTERY';
      return { own: bundled.filter((x) => x.business_type_code === ownBiz), partner: bundled.filter((x) => x.business_type_code !== ownBiz) };
    }
    const partner = lotteryChecklist(B, d.joint.store_id, d.joint.category_id);
    return partner ? { own: checklist() || [], partner } : null;
  }
  function lotteryLayoutNow() {
    const j = d.jointOn && d.joint ? jointChecklist() : null;
    return j ? F.lotteryLayout(j.own, j.partner) : F.lotteryLayout(checklist() || [], null);
  }
  const problemFor = () => {
    const sec = g === 'race' ? `checklists.race.${meta.businessCode}` : g === 'casino' ? `checklists.casino.${meta.formCode}` : `checklists.lottery.${meta.store && meta.store.store_id}`;
    const p = (B.problems || []).find((x) => x.section === sec);
    return p ? p.message : null;
  };

  // ── 공통 조각 ──────────────────────────────────────────────────────────────
  const bind = (obj, key, opts = {}) => field({ ...opts, value: obj[key] ?? '', disabled: locked || opts.disabled, key: opts.key,
    oninput: (v, el) => { obj[key] = opts.time ? F.timeText(v) : v; if (opts.time && el.value !== obj[key]) el.value = obj[key]; if (opts.after) opts.after(); changed(false); },
    onblur: opts.time ? (v, el) => { obj[key] = F.timeText(v, true); el.value = obj[key]; } : null });
  const timeOpts = { inputmode: 'numeric', maxlength: 5, time: true };

  function header() {
    const typeText = d.mode === 'EDIT' ? F.TYPE_LABELS[meta.visitType] || '계획점검' : F.TYPE_LABELS[d.mode] || '';
    const sub = d.mode === 'AD_HOC' ? `비계획(수시) 점검 · ${d.start ? mdw(d.start.slice(0, 10)) : '-'}` : `${mdw(meta.planDate || (d.start || '').slice(0, 10))} · ${meta.inspector || ''}`;
    return [
      h('div', { class: 'ix-badges' }, (meta.biz || []).map(bizBadge), typeText ? typeBadge(typeText) : null, meta.formName ? typeBadge(meta.formName) : null,
        h('span', { class: 'ix-sub' }, sub)),
      meta.address ? h('div', { class: 'ix-meta' }, meta.address) : null,
    ];
  }

  function statusBars() {
    const out = [];
    if (item.planLock === 'REMOVED') out.push(notice('계획에서 빠짐', 'amber'));
    if (item.planLock === 'PLACE_CHANGED') out.push(notice('계획이 바뀜 — 확인 필요', 'amber'));
    if (meta.dateChanged) out.push(notice(`계획 날짜가 바뀜(${md(meta.dateChanged)} → ${md(meta.planDate)})`, 'amber'));
    if (item.state === 'REJECTED' && item.receipt) out.push(notice(item.receipt.reason || '거절됨', 'red'));
    if (recordView && locked) out.push(notice('등록된 기록입니다', 'gray', 'info'));
    else if (readOnly) out.push(notice(item.state === 'READY' ? '보낼 것에 담긴 건입니다' : item.state === 'SENT' ? '보낸 건입니다' : '접수된 건입니다', 'gray', 'info'));
    const p = problemFor();
    if (p) out.push(notice(p, 'red'));
    return out;
  }

  function editBox() {
    if (d.mode !== 'EDIT' || locked) return null;
    return h('div', { class: 'ix-group' }, h('div', { class: 'ix-group-title' }, '수정 중'),
      bind(d, 'editReason', { label: '수정 사유', req: true, placeholder: '고친 내용과 이유', maxlength: 500, key: 'editReason', area: true }));
  }

  let histOpen = false;
  function historyBox() {
    const hist = (B.history || {})[meta.historyKey];
    if (!hist) return null;
    const c = hist.counts || {};
    const parts = [`지난 점검 ${hist.total_visits || (hist.visits || []).length}회`];
    if (c.NOT_STARTED) parts.push(`미접수 ${c.NOT_STARTED}`);
    if (c.IN_PROGRESS) parts.push(`조치중 ${c.IN_PROGRESS}`);
    if (c.COMPLETED) parts.push(`조치완료 ${c.COMPLETED}`);
    const head = h('button', { type: 'button', class: 'ix-collapse', 'aria-expanded': histOpen ? 'true' : 'false', onclick: () => { histOpen = !histOpen; render(); } },
      icon('history'), h('span', { class: 't' }, '지난 지적과 조치결과', h('span', { class: 'ix-sub' }, parts.join(' · '))), icon(histOpen ? 'up' : 'down'));
    if (!histOpen) return head;
    const rows = (hist.findings || []).map((f) => h('div', { class: 'ix-hist-row' },
      h('div', { class: 'ix-between' }, h('b', {}, f.item), f.status_label ? h('span', { class: `ix-badge ix-st ${f.status === 'COMPLETED' ? 'green' : f.status === 'IN_PROGRESS' ? 'amber' : 'gray'}` }, f.status_label) : null),
      h('div', { class: 'ix-sub' }, [f.visit_date, f.business, f.detail].filter(Boolean).join(' · '))));
    const visits = (hist.visits || []).map((v) => h('div', { class: 'ix-hist-row' },
      h('div', { class: 'ix-between' }, h('b', {}, `${v.date} · ${v.visit_type || ''}`), h('span', { class: 'ix-sub' }, `지적 ${v.finding_count || 0} · 계도 ${v.guidance_count || 0}`)),
      (v.main_items || []).length ? h('div', { class: 'ix-sub' }, v.main_items.map((m) => m.text).join(', ')) : null));
    return [head, h('div', { class: 'ix-hist' }, rows.length ? rows : visits.length ? visits : h('div', { class: 'ix-hist-row ix-sub' }, '지난 지적이 없습니다'))];
  }

  function timeBox() {
    const startDay = (d.start || '').slice(0, 10);
    // REQ-1260: 시각 상자는 Root 에게만. 나머지는 그날 09:00~18:00 — 비계획만 날짜 칸, 계획·대체는 계획일, [수정]은 저장된 시각 그대로.
    if (!root) {
      if (!(d.fixed && d.mode === 'AD_HOC')) return null;
      const day = h('input', { type: 'date', max: F.localDay(ctx.now()), disabled: locked || null, 'data-key': 'start', 'aria-label': '점검 날짜' });
      day.value = startDay;
      day.addEventListener('change', () => { if (!day.value) return; Object.assign(d, F.fixedSpan(day.value)); changed(true); });
      return [h('h2', { class: 'ix-sec-title' }, '점검 날짜', h('span', { class: 'ix-req' }, '*')),
        h('label', { class: `ix-timebox ${errorKeys.includes('start') ? 'ix-invalid' : ''}` }, h('span', { class: 't' }, mdw(startDay)), day)];
    }
    const sync = () => { if (d.endAuto !== false) d.end = F.defaultEnd(d.start, ctx.now()); render(); };
    const nextDay = g === 'casino' && d.end && d.start && d.end < d.start.slice(11, 16);
    const endDay = nextDay ? (() => { const x = new Date(`${startDay}T00:00:00`); x.setDate(x.getDate() + 1); return F.localDay(x); })() : startDay;
    // 보이는 칸(작은 날짜 + 큰 시각, 설계 ⑤ 6) 위에 투명한 날짜·시각 고르기를 겹친다 — 누르면 휴대폰 고르기가 뜬다.
    const box = (input, day, time, label) => h('label', { class: `ix-timebox ${errorKeys.includes(input.dataset.key) ? 'ix-invalid' : ''}` },
      h('span', { class: 'd' }, day ? mdw(day) : label), h('span', { class: `t ${time ? '' : 'ph'}` }, time || '시각 고르기'), input);
    const start = h('input', { type: 'datetime-local', step: 60, max: `${F.localDay(ctx.now())}T23:59`, disabled: locked || null, 'data-key': 'start', 'aria-label': '점검 시작' });
    start.value = d.start || '';
    start.addEventListener('change', () => { if (!start.value) return; d.start = start.value; changed(false); sync(); });
    const end = h('input', { type: 'time', step: 60, disabled: locked || null, 'data-key': 'end', 'aria-label': '점검 끝' });
    end.value = d.end || '';
    end.addEventListener('change', () => { d.end = end.value; d.endAuto = false; changed(true); });
    return [h('h2', { class: 'ix-sec-title' }, '점검 시각', h('span', { class: 'ix-req' }, '*')),
      h('div', { class: 'ix-time' }, box(start, startDay, (d.start || '').slice(11, 16), '시작'), h('span', { class: 'tilde' }, '~'),
        box(end, d.end ? endDay : '', d.end, nextDay ? '다음 날' : '끝'))];
  }

  function ynCtl(a, onPick, labels = ['N 양호', 'Y 위반']) {
    return h('div', { class: 'ix-yn', role: 'radiogroup' },
      h('button', { type: 'button', class: a.value !== 'Y' ? 'n-on' : '', disabled: locked || null, 'aria-pressed': a.value !== 'Y' ? 'true' : 'false', onclick: () => onPick('N') }, labels[0]),
      h('button', { type: 'button', class: a.value === 'Y' ? 'y-on' : '', disabled: locked || null, 'aria-pressed': a.value === 'Y' ? 'true' : 'false', onclick: () => onPick('Y') }, labels[1]));
  }

  // ── 사진 ────────────────────────────────────────────────────────────────────
  // REQ-1134: label 이 '' 이면 이름표 없음(경주류 — PC 처럼 「사진 (선택)」 없앰), pickLabel = 고르기 칸 이름(경주류 「사진 선택」).
  function photoBox(fieldName, { label = '사진 (선택)', one = false, req = false, pickLabel = '고르기' } = {}) {
    const names = (d.photos[fieldName] || []);
    const saved = ((d.savedPhotos || {})[fieldName] || []).filter((p) => !(d.removed || []).includes(p.id));
    const wrap = h('div', { class: 'ix-photos', 'data-key': fieldName });
    for (const p of saved) {
      wrap.append(h('div', { class: 'ix-ph saved' }, p.name || '저장된 사진',
        locked ? null : h('button', { type: 'button', class: 'x', 'aria-label': '사진 빼기', onclick: () => { d.removed = [...(d.removed || []), p.id]; changed(true); } }, h('span', {}, icon('x')))));
    }
    for (const name of names) {
      const img = h('img', { alt: '' });
      const key = `${item.uuid}:${name}`;
      if (thumbs.has(key)) img.src = thumbs.get(key);
      else S.getPhoto(item.uuid, name).then((b) => { if (b) { const u = URL.createObjectURL(b); thumbs.set(key, u); img.src = u; } }).catch(() => {});
      wrap.append(h('div', { class: 'ix-ph' }, img, locked ? null : h('button', { type: 'button', class: 'x', 'aria-label': '사진 지우기', onclick: async () => {
        d.photos[fieldName] = names.filter((n) => n !== name);
        await S.delPhoto(item.uuid, name).catch(() => {});
        changed(true);
      } }, h('span', {}, icon('x')))));
    }
    const full = one && (names.length + saved.length) >= 1;
    if (!locked && !full) {
      const add = (capture) => {
        const input = h('input', { type: 'file', accept: 'image/*', capture: capture ? 'environment' : null, multiple: one || capture ? null : true, 'aria-label': capture ? '찍기' : pickLabel });
        input.addEventListener('change', async () => {
          const files = [...input.files];
          input.value = '';
          for (const f of files.slice(0, one ? 1 : 20)) {
            try {
              const blob = await photoJpeg(f);
              d.photoSeq = (d.photoSeq || 0) + 1;
              const name = `p${d.photoSeq}.jpg`;
              if (!item.createdAt) await saveNow();
              await S.putPhoto(item.uuid, name, blob);
              d.photos[fieldName] = [...(d.photos[fieldName] || []), name];
            } catch (e) { ctx.toast(`사진을 넣지 못했습니다: ${(e && e.message) || e}`); }
          }
          changed(true);
        });
        return h('label', { class: 'ix-ph-add' }, icon(capture ? 'camera' : 'image'), capture ? '찍기' : pickLabel, input);
      };
      wrap.append(add(true), add(false));
    }
    if (locked && !names.length && !saved.length) return null;
    return h('div', { class: 'ix-field' }, label ? h('span', { class: 'ix-label' }, label, req ? h('span', { class: 'ix-req' }, '*') : null) : null, wrap);
  }

  // ══ 경주류 ═══════════════════════════════════════════════════════════════
  function raceRow(item0, a, row, i) {
    const methods = checklist().methods || [];
    const dv = F.raceRowDerived(row);
    const re = () => changed(true);
    const terms = row.terminals || [];
    const terminalBlock = terms.map((t, k) => h('div', { class: 'ix-trow' },
      h('div', { class: 'ix-trow-head' }, `발매기 ${k + 1}`, locked ? null : h('button', { type: 'button', class: 'ix-textbtn red', onclick: () => { row.terminals.splice(k, 1); re(); } }, '빼기')),
      h('div', { class: 'ix-grid2' }, bind(t, 'no', { label: '발매기번호', placeholder: '예: A-12' }), bind(t, 'count', { label: '회수', placeholder: '예: 2', inputmode: 'numeric', after: () => render() })),
      h('div', { class: 'ix-grid2' }, bind(t, 'time', { label: '시각', placeholder: '예: 1555 → 15:55', ...timeOpts }), bind(t, 'place', { label: '장소', placeholder: '예: 2층' })),
      h('div', { class: 'ix-field' }, h('span', { class: 'ix-label' }, '방법'), pills(F.methodOptions(methods, t.method), t.method, (v) => { t.method = v; re(); }, locked))));
    const addTerminal = () => {
      row.terminals = row.terminals || [];
      if (!row.terminals.length && trim(row.terminal_no)) {
        row.terminals.push({ no: row.terminal_no, count: trim(row.occurrence_count) || '1', time: row.occurred_time_text, place: row.location_text, method: row.method_code });
        row.terminal_no = '';
      }
      row.terminals.push({ no: '', count: '', time: row.occurred_time_text, place: row.location_text, method: row.method_code });
      re();
    };
    return h('div', { class: 'ix-vrow' },
      h('div', { class: 'ix-vrow-head' }, `연번 : ${i + 1}`, locked ? null : h('button', { type: 'button', class: 'ix-textbtn red', onclick: () => { a.rows.splice(i, 1); re(); } }, '이 지적 빼기')),
      item0.is_other_finding ? select({ label: '구분', req: true, value: row.other_kind, disabled: locked, options: [{ value: '', label: '구분 선택' }, ...(checklist().other_kinds || []).map((k) => ({ value: k, label: k }))],
        onchange: (v) => { row.other_kind = v; changed(false); } }) : null,
      bind(row, 'race_name', { label: '경주명', placeholder: '예: 서울 5경주' }),
      h('div', { class: 'ix-grid2' }, bind(row, 'occurred_time_text', { label: '시각', placeholder: '예: 1319 → 13:19', ...timeOpts }), bind(row, 'location_text', { label: '장소', placeholder: '예: 3층 12번 창구' })),
      h('div', { class: 'ix-field' }, h('span', { class: 'ix-label' }, '방법', item0.requires_method ? h('span', { class: 'ix-req' }, '*') : null),
        pills(F.methodOptions(methods, dv.method), dv.method, (v) => { row.method_code = v; re(); }, locked || dv.methodLocked)),
      h('div', { class: 'ix-grid2' },
        dv.locked ? field({ label: '총 회수', value: dv.total, ro: true }) : bind(row, 'occurrence_count', { label: '총 회수', inputmode: 'numeric', maxlength: 4 }),
        terms.length ? null : bind(row, 'terminal_no', { label: '발매기번호', placeholder: '예: A-12' })),
      h('div', { class: 'ix-grid2' }, bind(row, 'appearance_text', { label: '인상착의' }), bind(row, 'handling_text', { label: '조치 내용', placeholder: '예: 퇴장 조치' })),
      terminalBlock,
      locked ? null : h('button', { type: 'button', class: 'ix-addbtn', onclick: addTerminal }, icon('plus'), '발매기 추가'));
  }

  function raceViolation(it, a, countItem) {
    if (it.simple_text_photo) {
      return h('div', { class: 'ix-vblock' }, bind(a, 'comment', { label: '위반사항', placeholder: '비우면 항목 이름을 씁니다' }), photoBox(`photos_${it.checklist_item_id}`, { label: '', pickLabel: '사진 선택' }));
    }
    a.rows = a.rows || [];
    return h('div', { class: 'ix-vblock' },
      h('div', { class: 'ix-field' }, h('span', { class: 'ix-label' }, '조치 구분'),
        pills([{ value: 'FINDING', label: '지적' }, { value: 'GUIDANCE', label: '계도' }], a.action || 'FINDING', (v) => { a.action = v; changed(true); }, locked)),
      it.implied_comment ? h('div', { class: 'ix-auto' }, icon('check'), `${it.implied_comment} 자동 기록`)
        : bind(a, 'comment', { label: '위반 내용', placeholder: '비우면 항목 이름을 씁니다' }),
      countItem ? bind(d.answers[countItem.checklist_item_id] ||= { value: '' }, 'value', { label: countItem.item_text, req: true, inputmode: 'numeric', placeholder: '양호면 비워 둘 수 있음' }) : null,
      a.rows.map((r, i) => raceRow(it, a, r, i)),
      // REQ-1134(DEC-1130-2, PC REQ-1130): [+ 지적 추가] 위아래 16, 사진은 이름표 없이 [사진 선택].
      locked ? null : h('button', { type: 'button', class: 'ix-addbtn ix-addbtn-finding', onclick: () => { a.rows.push(F.raceRowBlank(it)); changed(true); } }, icon('plus'), '지적 추가'),
      photoBox(`photos_${it.checklist_item_id}`, { label: '', pickLabel: '사진 선택' }));
  }

  function raceItem(it, no, countItem) {
    const a = d.answers[it.checklist_item_id] ||= { value: 'N', action: 'FINDING', comment: '', rows: [] };
    const pick = (v) => { a.value = v; if (v === 'Y' && !it.simple_text_photo && !(a.rows || []).length) a.rows = [F.raceRowBlank(it)]; changed(true); };
    const countOnly = countItem && !d.countParentsY?.includes(it.item_code);
    const cls = `ix-item ${errorKeys.includes(`item-${it.checklist_item_id}`) ? 'ix-invalid' : ''}`;
    if (countOnly) {
      const c = d.answers[countItem.checklist_item_id] ||= { value: '' };
      return h('div', { class: cls, 'data-key': `item-${it.checklist_item_id}` },
        h('div', { class: 'q' }, h('span', { class: 'no' }, `${no}.`), h('span', { class: 'txt' }, it.item_text)),
        h('div', { class: 'ix-inline' }, h('span', { class: 'lab ix-sub' }, countItem.item_text),
          field({ value: c.value, inputmode: 'numeric', placeholder: '숫자', disabled: locked, aria: countItem.item_text, oninput: (v) => { c.value = v; changed(false); } }), h('span', { class: 'unit' }, '경주')));
    }
    return h('div', { class: cls, 'data-key': `item-${it.checklist_item_id}` },
      h('div', { class: 'q' }, h('span', { class: 'no' }, `${no}.`), h('span', { class: 'txt' }, it.item_text)),
      h('div', { class: 'ctl' }, ynCtl(a, pick)),
      a.value === 'Y' ? raceViolation(it, a, countItem) : null);
  }

  function raceBody() {
    const L = F.raceLayout(checklist());
    const out = [h('h2', { class: 'ix-sec-title' }, '현장점검표')];
    let no = 0;
    for (const grp of L.groups) {
      if (grp.title) out.push(h('h3', { class: 'ix-grp-title' }, grp.title));
      for (const x of grp.items) { no = x.no; out.push(raceItem(x.item, x.no, x.countItem)); }
    }
    for (const it of L.other) {
      const a = d.answers[it.checklist_item_id] ||= { value: 'N', action: 'FINDING', comment: '', rows: [] };
      const pick = (v) => { a.value = v; if (v === 'Y' && !(a.rows || []).length) a.rows = [F.raceRowBlank(it)]; changed(true); };
      out.push(h('h2', { class: 'ix-sec-title' }, '기타 지적'),
        h('div', { class: `ix-item ${errorKeys.includes(`item-${it.checklist_item_id}`) ? 'ix-invalid' : ''}`, 'data-key': `item-${it.checklist_item_id}` },
          h('div', { class: 'q' }, h('span', { class: 'txt' }, '점검표 외 기타 지적이 있었습니까?')),
          h('div', { class: 'ctl' }, ynCtl(a, pick, ['없음', '있음'])),
          a.value === 'Y' ? raceViolation(it, a, null) : null));
    }
    if (L.facility.length) {
      out.push(h('h2', { class: 'ix-sec-title' }, '시설 현황'));
      for (const it of L.facility) {
        const a = d.answers[it.checklist_item_id] ||= { value: '' };
        out.push(h('div', { class: 'ix-inline', 'data-key': `item-${it.checklist_item_id}` }, h('span', { class: 'lab' }, it.item_text),
          field({ value: a.value, inputmode: 'numeric', placeholder: '비워 둘 수 있음', disabled: locked, aria: it.item_text, oninput: (v) => { a.value = v; changed(false); } })));
      }
    }
    void no;
    return out;
  }

  // ══ 카지노 ═══════════════════════════════════════════════════════════════
  function casinoRow(it, a, row, i) {
    const cl = checklist();
    const cats = (cl.categories || []).filter((c) => !it.fixed_category || c.code === it.fixed_category);
    const cat = it.fixed_category || row.category_code;
    const kids = F.casinoChildren(cl, cat).filter((c) => !c.retired || c.code === row.subtype_code);
    const labels = (cl.multi_game_spot_labels || {})[row.subtype_code];
    return h('div', { class: 'ix-vrow' },
      h('div', { class: 'ix-vrow-head' }, `연번 : ${i + 1}`, locked ? null : h('button', { type: 'button', class: 'ix-textbtn red', onclick: () => { a.rows.splice(i, 1); changed(true); } }, '이 지적 빼기')),
      h('div', { class: 'ix-grid2' },
        select({ label: '위반 분류', req: true, value: cat, disabled: locked || !!it.fixed_category,
          options: [...(it.fixed_category ? [] : [{ value: '', label: '분류 선택' }]), ...cats.map((c) => ({ value: c.code, label: c.name }))],
          onchange: (v) => { row.category_code = v; row.subtype_code = ''; changed(true); } }),
        select({ label: '세부 구분', req: kids.length > 0, value: row.subtype_code, disabled: locked || !kids.length,
          options: kids.length ? [{ value: '', label: '세부 구분 선택' }, ...kids.map((c) => ({ value: c.code, label: c.name }))] : [{ value: '', label: '(세부 구분 없음)' }],
          onchange: (v) => { row.subtype_code = v; changed(true); } })),
      h('div', { class: 'ix-grid2' }, bind(row, 'occurred_time_text', { label: '접수 시각', placeholder: '예: 2014 → 20:14', ...timeOpts }),
        bind(row, 'occurrence_count', { label: '횟수', inputmode: 'numeric' })),
      labels ? [
        h('div', { class: 'ix-grid2' }, bind(row, 'game_spot_a', { label: `${labels[0]} 위치`, placeholder: '예: 슬롯 B구역 12번', maxlength: 100 }), bind(row, 'game_time_a', { label: `${labels[0]} 시간`, placeholder: '예: 20:14~20:40', maxlength: 40 })),
        h('div', { class: 'ix-grid2' }, bind(row, 'game_spot_b', { label: `${labels[1]} 위치`, placeholder: '예: 바카라 7번 테이블', maxlength: 100 }), bind(row, 'game_time_b', { label: `${labels[1]} 시간`, placeholder: '예: 20:20~20:45', maxlength: 40 })),
      ] : [bind(row, 'location_text', { label: '장소', placeholder: '예: 테이블게임장 3구역' }), bind(row, 'violation_summary', { label: '적발 내용', placeholder: '비우면 위반 내용을 씁니다' })],
      bind(row, 'appearance_text', { label: '인상착의' }), bind(row, 'handling_text', { label: '조치', placeholder: '예: 퇴장 조치, 현장 계도' }),
      bind(row, 'monitor', { label: '모니터', placeholder: '예: CCTV-12' }),
      h('div', { class: 'ix-grid3' }, bind(row, 'incident_no', { label: '사건번호' }), bind(row, 'receiver_name', { label: '접수자' }), bind(row, 'customer_name', { label: '고객명' })),
      bind(row, 'remark', { label: '비고 (선택)', placeholder: '필요할 때만 적습니다', maxlength: 200 }));
  }

  function casinoBody() {
    const cl = checklist();
    const L = F.casinoLayout(cl);
    const x = d.casino ||= {};
    const out = [h('h2', { class: 'ix-sec-title' }, '점검표')];
    for (const grp of L.groups) {
      if (grp.title) out.push(h('h3', { class: 'ix-grp-title' }, grp.title));
      for (const { item: it, no } of grp.items) {
        const a = d.answers[it.checklist_item_id] ||= { value: 'N', action: 'FINDING', comment: '', rows: [] };
        const pick = (v) => { a.value = v; if (v === 'Y' && !(a.rows || []).length) a.rows = [F.casinoRowBlank(it)]; changed(true); };
        out.push(h('div', { class: `ix-item ${errorKeys.includes(`item-${it.checklist_item_id}`) ? 'ix-invalid' : ''}`, 'data-key': `item-${it.checklist_item_id}` },
          h('div', { class: 'q' }, h('span', { class: 'no' }, `${no}.`), h('span', { class: 'txt' }, it.item_text)),
          h('div', { class: 'ctl' }, ynCtl(a, pick)),
          a.value === 'Y' ? h('div', { class: 'ix-vblock' },
            h('div', { class: 'ix-field' }, h('span', { class: 'ix-label' }, '조치 구분'),
              pills([{ value: 'FINDING', label: '지적' }, { value: 'GUIDANCE', label: '계도' }], a.action || 'FINDING', (v) => { a.action = v; changed(true); }, locked)),
            bind(a, 'comment', { label: '위반 내용', placeholder: '비우면 항목 이름을 씁니다' }),
            (a.rows || []).map((r, i) => casinoRow(it, a, r, i)),
            locked ? null : h('button', { type: 'button', class: 'ix-addbtn', onclick: () => { a.rows.push(F.casinoRowBlank(it)); changed(true); } }, icon('plus'), '지적 추가')) : null));
      }
    }
    if (L.numbers.length) {
      out.push(h('h2', { class: 'ix-sec-title' }, '입장객·현황 숫자'));
      for (const it of L.numbers) {
        const a = d.answers[it.checklist_item_id] ||= { value: '' };
        out.push(it.result_type === 'TEXT'
          ? h('div', { 'data-key': `item-${it.checklist_item_id}` }, bind(a, 'value', { label: it.item_text, area: true, maxlength: 1000, placeholder: '비워 둘 수 있음' }))
          : h('div', { class: 'ix-inline', 'data-key': `item-${it.checklist_item_id}` }, h('span', { class: 'lab' }, it.item_text),
            field({ value: a.value, inputmode: 'numeric', placeholder: '비워 둘 수 있음', disabled: locked, aria: it.item_text, oninput: (v) => { a.value = v; changed(false); } })));
      }
    }
    out.push(h('h2', { class: 'ix-sec-title' }, '테이블 근무'), pills(F.TABLE_DUTY, x.table_duty || '', (v) => { x.table_duty = v; changed(true); }, locked));
    out.push(h('h2', { class: 'ix-sec-title' }, '특이사항'), bind(x, 'overall_comment', { area: true, maxlength: 2000, placeholder: '예: 영업장 내 공사로 3구역 일부 통제', key: 'overall_comment', aria: '특이사항' }));
    if (meta.formCode === F.DOMESTIC_FORM) {
      const num = (f) => h('div', { class: 'ix-inline', 'data-key': f.key }, h('span', { class: 'lab' }, f.label),
        field({ value: x[f.key] || '', inputmode: 'numeric', placeholder: '비워 둘 수 있음', disabled: locked, aria: f.label, oninput: (v) => { x[f.key] = v; changed(false); updateSum(); } }));
      const sumEl = field({ value: '', ro: true, aria: '소계' });
      const updateSum = () => { const v = F.ENTRY.map((f) => trim(x[f.key])); sumEl.value = v.every((s) => !s) ? '-' : String(v.reduce((s, n) => s + (parseInt(n, 10) || 0), 0)); };
      updateSum();
      out.push(h('h2', { class: 'ix-sec-title' }, '강원랜드 주간보고서 항목'), F.WEEKLY.map(num),
        bind(x, 'member_room_note', { label: '회원실 점검 결과', placeholder: '예: 특이 사항 없음', maxlength: 200, key: 'member_room_note' }),
        h('h2', { class: 'ix-sec-title' }, '출입제한 조치'), F.ENTRY.map(num), h('div', { class: 'ix-inline' }, h('span', { class: 'lab' }, '소계'), sumEl));
    }
    return out;
  }

  // ══ 복권류 ═══════════════════════════════════════════════════════════════
  const actualStore = () => (d.mode === 'SUBSTITUTED' && d.substitute ? d.substitute : meta.store);
  function jointInfo() {
    const store = actualStore();
    if (!store) return null;
    const own = store.category_id;
    const partnerCat = own === 'L' ? 'T' : 'L';
    if (d.joint && String(d.joint.ownStore) === String(store.store_id)) return { own, partnerCat };
    const desc = (B.joint || {})[String(store.store_id)];
    if (desc) d.joint = { ...desc, ownStore: store.store_id };
    else if (store.partner_store_id) {
      const t = (B.targets.lottery || []).find((x) => String(x.store_id) === String(store.partner_store_id));
      d.joint = { store_id: store.partner_store_id, store_name: store.partner_store_name || (t && t.store_name) || '', category_id: partnerCat, full_address: t ? t.full_address : '',
        basis: store.partner_basis || 'MASTER', basis_note: store.partner_basis === 'ADDRESS' ? '같은 주소의 판매점' : '기준정보의 겸업 판매점', already_recorded: null, ownStore: store.store_id };
    } else d.joint = null;
    if (d.jointOn == null) d.jointOn = !!(d.joint && !d.joint.already_recorded);
    return { own, partnerCat };
  }

  function jointBox() {
    const info = jointInfo();
    if (!info) return null;
    const partnerLabel = info.partnerCat === 'T' ? '토토' : '로또';
    const p = d.joint;
    const partnerList = p ? jointChecklist() : null;
    const blocked = !!(p && p.already_recorded && !d.jointOn);
    const toggle = (on) => {
      if (on && !p) { pickJointPartner(info); return; }
      if (on && p.already_recorded) { ctx.toast('그날 짝 판매점 점검기록이 이미 있어 함께 등록할 수 없습니다.'); return; }
      d.jointOn = on; changed(true);
    };
    const card = p
      ? [h('div', { class: 'ix-between' }, h('b', {}, p.store_name), blocked ? stBadge('그날 기록 있음', 'amber') : typeBadge(p.basis_note || '겸업 판매점')),
        h('div', { class: 'ix-sub' }, `${partnerLabel} ${p.store_id}`), p.full_address ? h('div', { class: 'ix-sub' }, p.full_address) : null]
      : [h('div', { class: 'ix-sub2' }, '겸업 짝 없음')];
    return [
      h('h2', { class: 'ix-sec-title' }, '겸업', h('span', { class: 'sp' }), h('span', { class: 'ix-sub2' }, `${partnerLabel}도 판매`),
        switchBtn(!!d.jointOn, toggle, locked || blocked || d.mode === 'EDIT', `${partnerLabel}도 판매`)),
      h('div', { class: 'ix-card' }, card,
        !locked && d.mode !== 'EDIT' && (!p || p.basis !== 'MASTER') ? h('button', { type: 'button', class: 'ix-textbtn', onclick: () => pickJointPartner(info) }, p ? '다른 판매점 고르기' : '짝 판매점 고르기') : null),
      d.jointOn && p && !partnerList ? notice('짝 판매점 점검표 없음', 'red') : null,
    ];
  }

  function pickJointPartner(info) {
    const store = actualStore();
    const t = (B.targets.lottery || []).find((x) => String(x.store_id) === String(store.store_id)) || store;
    const rows = (B.targets.lottery || []).filter((x) => x.category_id === info.partnerCat && (!t.address1 || (x.address1 === t.address1 && (x.address2 || '') === (t.address2 || ''))));
    ctx.pickStore({ title: '짝 판매점 고르기', rows, collapse: false, single: true,
      onPick: ([r]) => {
        const same = (r.full_address || '') === (t.full_address || '');
        d.joint = { store_id: r.store_id, store_name: r.store_name, category_id: r.category_id, full_address: r.full_address, basis: same ? 'ADDRESS' : 'MANUAL',
          basis_note: same ? '같은 주소의 판매점' : '점검자가 고른 판매점', already_recorded: null, ownStore: store.store_id };
        d.jointOn = true;
        ctx.toast(`[${r.store_name}] 판매점과 함께 등록합니다.`);
        changed(true);
      } });
  }

  // 점검 여부(REQ-1139, PC REQ-1138 performedBar): 기본 점검. 미점검(방문만)이면 점검표·겸업·비계획 사유·대체점검을 막고
  // 점검 시각·간판/전경 사진(선택)·메모(선택)만 연다. 보내면 결과 파일의 새 종류 VISIT_ONLY 가 된다.
  const visitOnly = () => g === 'lottery' && d.performed === false && d.mode !== 'EDIT';
  function performedBox() {
    if (d.mode === 'EDIT' || (locked && !visitOnly())) return null;
    const pick = (on) => {
      if (locked || (d.performed !== false) === on) return;
      d.performed = on;
      if (!on && d.mode === 'SUBSTITUTED') { d.mode = 'PLANNED'; d.joint = null; d.jointOn = null; }  // 미점검에는 대체점검이 없다
      changed(true);
    };
    const chip = (on, label) => h('button', { type: 'button', class: `ix-chip ${(d.performed !== false) === on ? 'on' : ''}`, disabled: locked || null,
      'aria-pressed': (d.performed !== false) === on ? 'true' : 'false', onclick: () => pick(on) }, label);
    return [h('h2', { class: 'ix-sec-title' }, '점검 여부'), h('div', { class: 'ix-chips' }, chip(true, '점검'), chip(false, '미점검(방문만)')),
      visitOnly() ? bind(d, 'visitMemo', { label: '메모', key: 'visitMemo', maxlength: F.VISIT_MEMO_MAX, placeholder: '예: 대표자 부재로 점검하지 못함' }) : null];
  }

  /** 미점검이면 [build] 가 그리는 칸을 잠근 채로 그린다(PC applyPerformedLock). */
  const inspectionOnly = (build) => {
    if (!visitOnly() || locked) return build();
    locked = true;
    try { return build(); } finally { locked = false; }
  };

  function lotteryTypeBox() {
    if (d.mode === 'EDIT') return null;
    if (d.mode === 'AD_HOC') {
      const opts = [{ value: '', label: '잇지 않음 (복권류만 점검)' }, ...(ctx.raceVisits((d.start || '').slice(0, 10)) || []).map((v) => ({ value: v.visit_uuid, label: v.label }))];
      if (d.linkedVisitUuid && !opts.some((o) => o.value === d.linkedVisitUuid)) opts.push({ value: d.linkedVisitUuid, label: d.linkedLabel || `고른 ${F.LINK_KIND_LABEL}` });
      return [h('h2', { class: 'ix-sec-title' }, '점검 유형'), h('div', { class: 'ix-chips' }, h('button', { type: 'button', class: 'ix-chip on' }, '비계획(수시)점검')),
        bind(d, 'adHocReason', { label: '점검 사유', req: true, placeholder: '비계획(수시) 점검 사유를 입력하세요 (예: 민원 접수에 따른 현장 확인)', key: 'adHocReason' }),
        select({ label: `함께 나간 ${F.LINK_KIND_LABEL}`, value: d.linkedVisitUuid || '', disabled: locked, options: opts, onchange: (v) => {
          d.linkedVisitUuid = v;
          const o = opts.find((x) => x.value === v);
          d.linkedLabel = o ? o.label : '';
          changed(true);
        } })];
    }
    const chip = (mode, label) => h('button', { type: 'button', class: `ix-chip ${d.mode === mode ? 'on' : ''}`, disabled: locked || null,
      onclick: () => { if (d.mode !== mode) { d.mode = mode; d.joint = null; d.jointOn = null; changed(true); } } }, label);
    const out = [h('h2', { class: 'ix-sec-title' }, '점검 유형'), h('div', { class: 'ix-chips' }, chip('PLANNED', '계획점검 (정상)'), chip('SUBSTITUTED', '대체점검 전환'))];
    if (d.mode === 'SUBSTITUTED') {
      d.substitutionReason = d.substitutionReason || '폐업 확인';
      out.push(select({ label: '점검 불능 사유', req: true, value: d.substitutionReason, disabled: locked, options: F.SUBSTITUTION_REASONS,
        onchange: (v) => { d.substitutionReason = v; changed(true); } }));
      out.push(bind(d, 'substitutionDetail', { label: '상세 사유', key: 'substitutionDetail', disabled: d.substitutionReason !== '기타',
        placeholder: d.substitutionReason === '기타' ? '상세 사유를 입력하세요 (예: 8월 말 폐업 안내문 부착 확인)' : '기타를 고르면 직접 입력합니다' }));
      out.push(h('div', { class: 'ix-field', 'data-key': 'substitute' }, h('span', { class: 'ix-label' }, '대체 판매점', h('span', { class: 'ix-req' }, '*')),
        d.substitute ? h('div', { class: 'ix-card' }, h('b', {}, d.substitute.store_name), h('div', { class: 'ix-sub' }, `${d.substitute.store_id} · ${d.substitute.full_address || ''}`))
          : notice('대체 판매점 미지정', 'gray', 'info'),
        locked ? null : h('button', { type: 'button', class: 'ix-textbtn', onclick: () => {
          const orig = (B.targets.lottery || []).find((x) => String(x.store_id) === String(meta.store.store_id)) || meta.store;
          ctx.pickStore({ title: '대체 판매점 고르기', rows: F.substituteCandidates(B.targets.lottery, orig), collapse: false, single: true, region: orig,
            onPick: ([r]) => { d.substitute = r; d.joint = null; d.jointOn = null; ctx.toast(`대체 판매점으로 [${r.store_name}]이(가) 지정되었습니다.`); changed(true); } });
        } }, '대체 판매점 고르기')));
    }
    return out;
  }

  function lotteryItem(it, no) {
    const a = d.answers[it.checklist_id] ||= { value: it.checklist_type === 'Y/N' ? 'N' : '', comment: '', count: '1', amount: '', penalty: '지적' };
    const cls = `ix-item ${errorKeys.includes(`item-${it.checklist_id}`) ? 'ix-invalid' : ''}`;
    const q = h('div', { class: 'q' }, h('span', { class: 'no' }, `${no}.`), h('span', { class: 'txt' }, it.checklist_name));
    if (it.shared_buyer_count) {
      const s = it.shared_buyer_count;
      return h('div', { class: cls }, q, h('div', { class: 'ix-auto' }, icon('info'), `${s.note} (${s.store_name || '로또 판매점'} ${s.buyer_count}명)`));
    }
    const penalty = it.level === '지적'
      ? select({ value: a.penalty || '지적', disabled: locked, options: [{ value: '지적', label: '지적' }, { value: '계도', label: '계도' }], onchange: (v) => { a.penalty = v; changed(false); }, label: null })
      : typeBadge('계도');
    if (penalty.tagName === 'SELECT') penalty.setAttribute('aria-label', '처분');
    const ctl = it.checklist_type === 'Y/N'
      ? h('div', { class: 'ctl' }, penalty, ynCtl(a, (v) => { a.value = v; changed(true); }))
      : h('div', { class: 'ix-inline' }, h('span', { class: 'lab ix-sub' }, '구매자 수'), field({ value: a.value, inputmode: 'numeric', placeholder: '숫자 입력', disabled: locked, aria: it.checklist_name,
        oninput: (v) => { a.value = v; changed(false); } }), h('span', { class: 'unit' }, '명'));
    const amount = F.isAmountItem(it.item_code);
    const amountField = () => field({ label: '판매금액(원)', req: true, value: a.amount, inputmode: 'numeric', placeholder: '예: 300,000', disabled: locked,
      oninput: (v, el) => { a.amount = F.amountWithCommas(v); el.value = a.amount; changed(false); } });
    // PC 차례(REQ-1117 DEC-1101-37, PC amount-note-row·안드로이드 51e1fa3d 와 같음): Y/N → (초과판매 항목이고 위반이면) 판매금액(원)*
    // → 특이사항(비고)(모든 항목 늘, 위반 묶음 밖) → 위반 묶음(초과판매 아닌 항목의 적발 건수 · 증빙 사진).
    const violation = a.value === 'Y' && it.checklist_type === 'Y/N';
    return h('div', { class: cls, 'data-key': `item-${it.checklist_id}` }, q, ctl,
      violation && amount ? amountField() : null,
      bind(a, 'comment', { label: '특이사항(비고)', placeholder: amount ? '예: 1회 15만원·총 2회' : null }),
      violation ? h('div', { class: 'ix-vblock' },
        amount ? null : bind(a, 'count', { label: '적발 건수', req: true, inputmode: 'numeric' }),
        photoBox(`photo_${it.checklist_id}`, { label: '위반 증빙 사진 (선택)' })) : null);
  }

  function lotteryBody() {
    const L = lotteryLayoutNow();
    const own = actualStore();
    const out = [];
    out.push(photoBox('store_photo', { label: '판매점 현장 간판/전경 사진', one: true, req: true }));
    out.push(inspectionOnly(() => L.sections.map((sec) => {
      const name = sec.biz ? (sec.biz === own.category_id ? own.store_name : d.joint.store_name) : '';
      return [h('h2', { class: 'ix-sec-title' }, sec.biz ? `${sec.biz === 'L' ? '로또' : '토토'} 점검 항목 · ${name}` : '점검표'),
        sec.items.map(({ item: it, no }) => lotteryItem(it, no))];
    })));
    return out;
  }

  // ── 그리기 ─────────────────────────────────────────────────────────────────
  function render() {
    const scrollTop = sc.body.scrollTop;
    const cl = checklist();
    const body = [statusBars(), header(), editBox(), historyBox()];
    if (g === 'lottery') body.push(performedBox(), inspectionOnly(lotteryTypeBox));
    if (d.mode === 'AD_HOC' && g !== 'lottery') body.push(bind(d, 'adHocReason', { label: '비계획(수시) 점검 사유', req: true, key: 'adHocReason', placeholder: '비계획(수시) 점검 사유를 입력하세요 (예: 민원 접수에 따른 현장 확인)' }));
    body.push(timeBox());
    if (g === 'lottery') body.push(inspectionOnly(jointBox));
    if (!cl) body.push(notice('점검표 없음', 'red'));
    else body.push(g === 'race' ? raceBody() : g === 'casino' ? casinoBody() : lotteryBody());
    sc.body.replaceChildren(...[body].flat(Infinity).filter(Boolean));
    sc.body.scrollTop = scrollTop;
    actions();
  }

  function actions() {
    if (recordView && locked) {
      sc.setActions(h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { locked = false; recordView = false; d.mode = 'EDIT'; render(); } }, '수정'));
      return;
    }
    if (locked) { sc.setActions(); return; }
    const ok = h('button', { type: 'button', class: 'btn btn-primary', disabled: !checklist() || !!problemFor() || item.planLock || null, onclick: submit }, '보낼 것에 담기');
    sc.setActions(d.mode === 'EDIT' ? h('button', { type: 'button', class: 'btn sec', onclick: async () => {
      if (item.createdAt && item.state === 'DRAFT') await S.deleteDraft(item.uuid);
      close(true);
    } }, '수정 취소') : null, ok);
  }

  function showProblem(p) {
    errorKeys = p.keys || [];
    render();
    ctx.toast(p.message);
    const first = sc.body.querySelector(`[data-key="${errorKeys[0]}"]`);
    if (first) {
      first.scrollIntoView({ block: 'center' });
      if (first.matches('input,textarea,select')) first.classList.add('ix-invalid');
    }
  }

  async function submit() {
    const now = ctx.now();
    const cl = checklist();
    let p;
    let built;
    let confirmText;
    if (g === 'race') { p = F.raceValidate(d, cl, now); confirmText = F.raceConfirm(d); }
    else if (g === 'casino') { p = F.casinoValidate(d, cl, meta.formCode, now); confirmText = F.raceConfirm(d); }
    else if (visitOnly()) { p = F.lotteryVisitOnlyValidate(d, now); confirmText = F.lotteryVisitOnlyConfirm(d); }
    else {
      const L = lotteryLayoutNow();
      const photosLeft = !!(d.savedPhotos && (d.savedPhotos.store_photo || []).some((x) => !(d.removed || []).includes(x.id)));
      p = F.lotteryValidate(d, L, { photosLeft }, now);
      confirmText = F.lotteryConfirm(d);
    }
    if (p) { showProblem(p); return; }
    errorKeys = [];
    if (!(await ctx.confirm('보낼 것에 담을까요?', confirmText))) return;
    if (g === 'race') built = F.raceForm(d, cl, meta.source || {});
    else if (g === 'casino') built = F.casinoForm(d, cl, meta.formCode, meta.source || {});
    else if (visitOnly()) built = F.lotteryVisitOnlyForm(d, meta.source || {});
    else built = F.lotteryForm(d, lotteryLayoutNow(), meta.source || {});
    const store = g === 'lottery' ? actualStore() : null;
    const label = { business: meta.businessLabel || '', place: store ? store.store_name : meta.title, date: d.start.slice(0, 10) };
    const plan = { ...(meta.plan || {}) };
    if (g === 'lottery' && d.mode === 'SUBSTITUTED') delete plan.history_id; // 폼 history_id='new' 와 어긋나지 않게(형식 9-3 계획 번호 대조)
    d.geo = { ...(d.geo || {}), end: await locate() };
    const work = { plan, label, form: built.form, photos: built.photos, savedAt: new Date(d.savedAt || Date.now()).toISOString() };
    try {
      const kind = visitOnly() ? 'VISIT_ONLY' : item.kind === 'VISIT_ONLY' ? 'NEW' : (item.kind || 'NEW');
      const saved = await S.saveDraft({ ...item, draft: d, work, kind });
      await S.markReady(saved.uuid);
      dirty = false;
      locked = true;
      ctx.toast('보낼 것에 담았습니다.');
      close(true);
    } catch (e) { ctx.toast(e.message); }
  }

  render();
  return { close };
}
