import QRCode from 'https://cdn.jsdelivr.net/npm/qrcode@1.5.3/+esm';
import { CONFIG } from '../config.js';
import { callFn, DEMO, h, sb } from './sb.js';

const $ = (id) => document.getElementById(id);
$('ver').textContent = 'v' + CONFIG.version;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 저장 불가 */ } },
};
const LAST = 'ft_last_trip';
const byClass = (a, b) => a.localeCompare(b, 'ko', { numeric: true });
let trip = null, trips = [], students = [], everyone = [], reports = [], roster = [], creating = false, booted = false, delArmed = null;

// ===== 로그인 =====
sb.auth.onAuthStateChange((_e, session) => {
  // 콜백 안에서 바로 DB를 부르면 supabase-js가 멈출 수 있어 한 틱 미룬다
  if (session && !booted) { booted = true; setTimeout(boot, 0); }
  if (!session) { booted = false; $('main').hidden = true; $('login').hidden = false; }
});
$('login').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const s = await callFn('teacher-login', { pin: $('pw').value });
    const { error } = await sb.auth.setSession(s);
    $('login-err').textContent = error ? '로그인하지 못했어요. 다시 해주세요.' : '';
  } catch (err) { $('login-err').textContent = err.message; }
};
$('logout').onclick = () => sb.auth.signOut();

async function loadTrips() {
  const { data } = await sb.from('ft_trips').select('*').order('created_at', { ascending: false });
  trips = data ?? [];
}
async function loadRoster() {
  const { data } = await sb.from('ft_roster').select('*').order('class_no').order('number');
  roster = data ?? [];
}

async function boot() {
  $('login').hidden = true; $('main').hidden = false;
  await Promise.all([loadTrips(), loadRoster()]);
  const last = trips.find((x) => x.id === store.get(LAST));
  last ? await openTrip(last, 'board') : showPage('trips');
}

// ===== 화면 전환: 체험 목록 · 학생 명단(공통) | 현황 · 제출 현황 · 체험 설정(선택한 체험) =====
const TRIP_PAGES = ['attend', 'board', 'chat', 'submit', 'settings'];
$('pages').onclick = (e) => {
  const page = e.target.dataset.page;
  if (!page) return;
  if (creating && page !== 'settings') { creating = false; fillSettings(); } // 만들던 중 다른 탭을 누르면 취소
  showPage(page);
};
function showPage(page) {
  if (TRIP_PAGES.includes(page) && !trip && !creating) { $('trips-msg').textContent = '먼저 체험을 골라 주세요.'; page = 'trips'; }
  for (const b of $('pages').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.page === page);
    b.classList.toggle('off', TRIP_PAGES.includes(b.dataset.page) && !trip);
  }
  for (const p of ['trips', 'roster', ...TRIP_PAGES]) $('page-' + p).hidden = p !== page;
  $('page-close').hidden = page !== 'submit';
  $('page-missions').hidden = page !== 'settings' || creating;
  $('cur-trip').textContent = trip ? `선택한 체험: ${trip.title}` : '';
  if (page === 'trips') renderTrips();
  if (page === 'roster') renderRoster();
  if (page === 'attend') loadAttend();
  if (page === 'board') refresh();
  if (page === 'chat') loadChat();
  if (page === 'submit') loadSubmit();
}

// ===== 체험 목록: 만들기 · 열기 · 삭제 =====
async function renderTrips() {
  await loadTrips();
  const [s, r] = await Promise.all([sb.from('ft_students').select('id, trip_id, absent'), sb.from('ft_reports').select('student_id, status')]);
  const going = (s.data ?? []).filter((x) => !x.absent);
  const tripOf = new Map(going.map((x) => [x.id, x.trip_id]));
  const stat = {};
  for (const x of going) (stat[x.trip_id] ??= { n: 0, sent: 0 }).n++;
  for (const x of r.data ?? []) if (x.status === 'submitted' && tripOf.has(x.student_id)) stat[tripOf.get(x.student_id)].sent++;
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }) : '날짜 미정';
  $('trip-list').replaceChildren(...(trips.length ? trips.map((t) => {
    const st = stat[t.id] ?? { n: 0, sent: 0 }, armed = delArmed === t.id;
    return h('div', { class: 'trip' + (trip?.id === t.id ? ' cur' : '') },
      h('div', { class: 'ti' }, h('b', {}, t.title),
        h('span', { class: 'hint' }, `${t.place ?? '장소 미정'} · ${day(t.starts_at)} · 참여 ${st.n}명 · 제출 ${st.sent}명${t.is_open ? '' : ' · 종료됨'}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: () => openTrip(t, 'board') }, '열기'),
        h('button', { class: 'btn small ' + (armed ? 'danger' : 'ghost'), onclick: () => { if (armed) removeTrip(t); else { delArmed = t.id; renderTrips(); } } },
          armed ? '정말 삭제 (되돌릴 수 없어요)' : '삭제'),
        armed && h('button', { class: 'btn small ghost', onclick: () => { delArmed = null; renderTrips(); } }, '취소')));
  }) : [h('p', { class: 'hint' }, '아직 체험이 없어요. 위의 "+ 새 체험"을 눌러 만들어 주세요.')]));
}
// 새 체험은 바로 만들지 않고, 체험 설정을 채워 저장하면 그때 만들어진다
$('new-trip').onclick = () => { creating = true; fillSettings({}); showPage('settings'); };

async function removeTrip(t) {
  const { data: st } = await sb.from('ft_students').select('id').eq('trip_id', t.id);
  const ids = (st ?? []).map((s) => s.id);
  if (ids.length) {
    const { data: ph } = await sb.from('ft_photos').select('storage_path').in('student_id', ids);
    const paths = (ph ?? []).map((x) => x.storage_path);
    for (let i = 0; i < paths.length; i += 100) await sb.storage.from('ft-photos').remove(paths.slice(i, i + 100));
  }
  await sb.from('ft_trips').delete().eq('id', t.id);
  delArmed = null;
  if (trip?.id === t.id) { trip = null; students = []; reports = []; store.set(LAST, null); }
  showPage('trips');
}

async function openTrip(t, page = 'board') {
  trip = t; creating = false; delArmed = null; msgs = [];
  store.set(LAST, t.id);
  $('trips-msg').textContent = '';
  fillSettings();
  await syncTripStudents(t.id); // 공통 명단을 이 체험에 자동으로 넣는다
  await loadMissions();
  showPage(page);
}

// 공통 명단에 있는데 이 체험에 아직 없는 학생만 추가 (이미 있는 학생의 접속·진행 기록은 건드리지 않음)
async function syncTripStudents(tripId) {
  if (!roster.length) return;
  const { data: have } = await sb.from('ft_students').select('class_no, name').eq('trip_id', tripId);
  const seen = new Set((have ?? []).map((s) => s.class_no + '|' + s.name));
  const add = roster.filter((r) => !seen.has(r.class_no + '|' + r.name)).map((r) => ({ trip_id: tripId, class_no: r.class_no, number: r.number, name: r.name }));
  if (add.length) await sb.from('ft_students').insert(add);
}

// ===== 현황: 학생 접속 주소(QR) + 반별 진행 칸 =====
async function loadStudents() {
  if (!trip) return;
  const s = await sb.from('ft_students').select('id, class_no, number, name, device_id, absent, safety_at').eq('trip_id', trip.id).order('class_no').order('number');
  everyone = s.data ?? [];
  students = everyone.filter((x) => !x.absent); // 현황·제출·보고서는 오늘 참여하는 학생만
  const ids = students.map((x) => x.id);
  const r = ids.length ? await sb.from('ft_reports').select('student_id, status, submitted_at').in('student_id', ids) : { data: [] };
  reports = r.data ?? [];
}
async function refresh() {
  if (!trip || $('page-board').hidden) return;
  await loadStudents();
  render();
}
setInterval(refresh, 5000);

const studentLink = () => {
  const u = new URL(CONFIG.studentPage ?? 'index.html', location.href);
  u.search = new URLSearchParams({ trip: trip.id });
  return u.href;
};

function statusOf(st) {
  const rp = reports.find((x) => x.student_id === st.id);
  if (rp?.status === 'submitted') return { cls: 'ok', sub: '제출' };
  if (st.device_id) return { cls: 'go', sub: rp ? '작성 중' : '접속' };
  return { cls: 'idle', sub: '아직' };
}

function render() {
  const link = studentLink();
  if ($('stu-link').value !== link) { $('stu-link').value = link; QRCode.toCanvas($('qr-small'), link, { width: 160, margin: 1 }); }
  const joined = students.filter((s) => s.device_id).length, sent = students.filter((s) => statusOf(s).cls === 'ok').length;
  $('count').replaceChildren(String(joined), h('small', {}, ` / ${students.length}명 접속 · 안전교육 ${students.filter((s) => s.safety_at).length}명 · 제출 ${sent}명`));
  if (!students.length) {
    $('board').replaceChildren(h('div', { class: 'missing' }, '학생 명단이 없어요. ',
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); showPage('roster'); } }, '"학생 명단" 탭에서 한 번만 올리면 모든 체험에 쓰여요.')));
    return;
  }
  $('board').replaceChildren(...[...new Set(students.map((s) => s.class_no))].sort(byClass).map((k) => {
    const list = students.filter((s) => s.class_no === k);
    return h('div', { class: 'cls' }, h('h3', {}, `${k} · ${list.length}명`),
      h('div', { class: 'grid' }, list.map((s) => {
        const st = statusOf(s);
        return h('button', { class: 'st ' + st.cls, onclick: () => openStudent(s) }, s.name, h('small', {}, st.sub));
      })));
  }));
}

$('link-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('stu-link').value); $('link-copy').textContent = '복사했어요'; }
  catch { $('stu-link').select(); $('link-copy').textContent = '선택됨: 직접 복사해 주세요'; }
  setTimeout(() => { $('link-copy').textContent = '주소 복사'; }, 2000);
};
$('qr-open').onclick = async () => {
  $('qr-title').textContent = trip.title;
  $('qr-url').textContent = studentLink();
  $('qr-view').hidden = false;
  await QRCode.toCanvas($('qr-canvas'), studentLink(), { width: Math.max(Math.min(innerWidth - 64, innerHeight - 220, 640), 200), margin: 1 });
};
$('qr-close').onclick = () => { $('qr-view').hidden = true; };

// 학생 칸 → 기기 초기화
// ===== 출발 전 명단: 결석 입력 =====
async function loadAttend() { await loadStudents(); renderAttend(); }
function renderAttend() {
  const out = everyone.filter((s) => s.absent).length;
  $('att-count').replaceChildren(String(everyone.length - out), h('small', {}, ` / ${everyone.length}명 참여 · 결석 ${out}명`));
  $('att-reset').hidden = !out;
  if (!everyone.length) { $('att-list').replaceChildren(h('p', { class: 'hint' }, '학생 명단이 없어요. "학생 명단" 탭에서 먼저 올려 주세요.')); return; }
  $('att-list').replaceChildren(...[...new Set(everyone.map((s) => s.class_no))].sort(byClass).map((k) => {
    const list = everyone.filter((s) => s.class_no === k), n = list.filter((s) => !s.absent).length;
    return h('div', { class: 'cls' }, h('h3', {}, `${k} · 참여 ${n}/${list.length}명`),
      h('div', { class: 'grid' }, list.map((s) => h('button', { class: 'st ' + (s.absent ? 'abs' : 'ok'), 'aria-pressed': String(!!s.absent), onclick: async () => {
        s.absent = !s.absent; renderAttend();
        await sb.from('ft_students').update({ absent: s.absent }).eq('id', s.id);
      } }, s.name, h('small', {}, s.absent ? '결석' : '참여')))));
  }));
}
$('att-reset').onclick = async () => {
  await sb.from('ft_students').update({ absent: false }).eq('trip_id', trip.id);
  everyone.forEach((s) => { s.absent = false; }); renderAttend();
};

// ===== 공지 · 학생 채팅 =====
const NAME = 'ft_teacher_name'; // 선생님 이름표는 이 브라우저에 기억
const TEACHERS = CONFIG.teachers;
let picked = store.get(NAME);
if (!TEACHERS.includes(picked)) picked = null;
const myName = () => (picked ? `${picked} 선생님` : null);
function renderNames() {
  $('notice-names').replaceChildren(...TEACHERS.map((n) => h('button', { type: 'button', class: 'chip' + (picked === n ? ' on' : ''), 'aria-pressed': String(picked === n),
    onclick: () => { picked = picked === n ? null : n; store.set(NAME, picked); renderNames(); if (!$('page-chat').hidden) renderChat(); } }, picked === n ? `✓ ${n}` : n)));
}
renderNames();
$('only-mine').onchange = (e) => { onlyMine = e.target.checked; renderChat(); };
let msgs = [], replyDraft = {}, noticeDel = null;
const when = (iso) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const nameOf = (id) => { const s = everyone.find((x) => x.id === id); return s ? `${s.class_no} ${s.number ?? ''}번 ${s.name}` : '(알 수 없는 학생)'; };

// 학생별로 마지막 말이 학생이면 "답변 대기"
let onlyMine = false;
// 마지막 학생 글이 "내게" 또는 "아무 선생님께" 온 것인지
const forMe = (t) => { const last = [...t.list].reverse().find((m) => m.sender === 'student'); return !picked || !last?.to_teacher || last.to_teacher === `${picked} 선생님`; };
function threads() {
  const by = new Map();
  for (const m of msgs.filter((x) => x.kind === 'chat')) (by.get(m.student_id) ?? by.set(m.student_id, []).get(m.student_id)).push(m);
  return [...by.entries()].map(([id, list]) => ({ id, list, waiting: list[list.length - 1].sender === 'student' }))
    .sort((a, b) => (b.waiting - a.waiting) || (a.list[a.list.length - 1].created_at < b.list[b.list.length - 1].created_at ? 1 : -1));
}
function badge() {
  const n = threads().filter((t) => t.waiting).length;
  $('chat-tab').textContent = n ? `공지·문의 (${n})` : '공지·문의';
}
async function loadChat() {
  if (!trip) return;
  if (!everyone.length) await loadStudents();
  const { data } = await sb.from('ft_messages').select('*').eq('trip_id', trip.id).order('created_at');
  const sig = (a) => a.length + ':' + (a[a.length - 1]?.id ?? '');
  const changed = sig(data ?? []) !== sig(msgs);
  msgs = data ?? [];
  badge();
  if (!$('page-chat').hidden && changed) renderChat();
}
function renderChat() {
  const focus = document.activeElement?.dataset?.reply; // 답장을 쓰는 중이면 다시 그려도 그 칸을 유지
  const notices = msgs.filter((m) => m.kind === 'notice').reverse();
  $('notice-list').replaceChildren(...notices.map((m) => h('div', { class: 'msgrow' },
    h('div', {}, h('span', { class: 'hint' }, `${m.sender_name ?? '선생님'} · ${when(m.created_at)}`), h('p', {}, m.body)),
    h('button', { class: 'btn small ' + (noticeDel === m.id ? 'danger' : 'ghost'), onclick: async () => {
      if (noticeDel !== m.id) { noticeDel = m.id; return renderChat(); }
      noticeDel = null; await sb.from('ft_messages').delete().eq('id', m.id); loadChat();
    } }, noticeDel === m.id ? '정말 삭제' : '삭제'))));
  const th = threads().filter((t) => !onlyMine || forMe(t));
  $('ask-list').replaceChildren(...(th.length ? th.map((t) => {
    const ta = h('textarea', { rows: 2, 'data-reply': t.id, placeholder: '답장 쓰기', oninput: (e) => { replyDraft[t.id] = e.target.value; } }, replyDraft[t.id] ?? '');
    const send = h('button', { class: 'btn small', onclick: async () => {
      const body = (replyDraft[t.id] ?? '').trim();
      if (!body) return;
      send.disabled = true;
      await sb.from('ft_messages').insert({ trip_id: trip.id, student_id: t.id, sender: 'teacher', sender_name: myName(), kind: 'chat', body });
      delete replyDraft[t.id]; loadChat();
    } }, '답장');
    if (focus === t.id) setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    return h('div', { class: 'thread' },
      h('div', { class: 'row' }, h('b', {}, nameOf(t.id)), t.waiting ? h('span', { class: 'tag warn' }, '답변 대기') : h('span', { class: 'tag ok' }, '답변함')),
      t.list.map((m) => h('div', { class: 'tmsg ' + m.sender }, h('span', { class: 'hint' }, `${m.sender === 'student' ? '학생' + (m.to_teacher ? ' → ' + m.to_teacher : '') : (m.sender_name ?? '나')} · ${when(m.created_at)}`), h('p', {}, m.body))),
      ta, h('div', { class: 'row' }, send));
  }) : [h('p', { class: 'hint' }, '아직 학생 문의가 없어요.')]));
}
$('notice-send').onclick = async () => {
  const body = $('notice-text').value.trim();
  if (!body || !trip) return;
  $('notice-send').disabled = true;
  const { error } = await sb.from('ft_messages').insert({ trip_id: trip.id, student_id: null, sender: 'teacher', sender_name: myName(), kind: 'notice', body });
  $('notice-send').disabled = false;
  $('notice-msg').textContent = error ? '보내지 못했어요: ' + error.message : '보냈어요.';
  if (!error) { $('notice-text').value = ''; loadChat(); }
};
// 열어 둔 동안 새 문의가 오는지 주기적으로 확인 (다른 화면에서도 탭의 숫자가 바뀜)
(async function chatLoop() {
  if (trip && !document.hidden && !$('main').hidden) await loadChat().catch(() => {});
  setTimeout(chatLoop, $('page-chat').hidden ? 12000 : 3000);
})();

let selected;
function openStudent(s) {
  selected = s;
  const st = statusOf(s);
  $('stu-name').textContent = `${s.class_no} ${s.number ?? ''}번 ${s.name}`;
  $('stu-info').textContent = `${st.sub === '제출' ? '보고서 제출함' : st.sub === '작성 중' ? '보고서 작성 중' : s.device_id ? '접속함' : '아직 접속 안 함'} · ${s.device_id ? '폰 등록됨' : '등록된 폰 없음'}`;
  $('stu-reset').hidden = !s.device_id;
  $('stu-dialog').showModal();
}
$('stu-reset').onclick = async () => { await sb.from('ft_students').update({ device_id: null }).eq('id', selected.id); $('stu-dialog').close(); refresh(); };
$('stu-close').onclick = () => $('stu-dialog').close();

// ===== 제출 현황 · CSV · 체험 종료 =====
let summary = [];
async function loadSubmit() {
  renderOpen();
  await loadStudents();
  const ids = students.map((s) => s.id), missionCount = missions.length;
  if (!ids.length) { $('sub-table').textContent = '학생 명단이 없어요. "학생 명단" 탭에서 먼저 올려 주세요.'; $('sub-summary').textContent = ''; summary = []; return; }
  const [ph, iv, rf] = await Promise.all([
    sb.from('ft_photos').select('student_id').in('student_id', ids),
    sb.from('ft_interview').select('student_id').eq('kind', 'final').not('answer', 'is', null).in('student_id', ids),
    sb.from('ft_reflections').select('student_id').in('student_id', ids),
  ]);
  summary = students.map((s) => ({
    s,
    photos: (ph.data ?? []).filter((x) => x.student_id === s.id).length,
    notes: (rf.data ?? []).filter((x) => x.student_id === s.id).length,
    final: (iv.data ?? []).filter((x) => x.student_id === s.id).length >= 2,
    report: reports.find((x) => x.student_id === s.id),
  }));
  const sent = summary.filter((x) => x.report?.status === 'submitted').length;
  $('sub-summary').textContent = `보고서 제출 ${sent}/${students.length}명 · 작성 중 ${summary.filter((x) => x.report && x.report.status !== 'submitted').length}명`;
  const tag = (cls, t) => h('span', { class: 'tag ' + cls }, t);
  $('sub-table').replaceChildren(h('table', {},
    h('tr', {}, ['반', '번호', '이름', '접속', '안전교육', '사진', '메모', '보고서', ''].map((t) => h('th', {}, t))),
    summary.map((x) => h('tr', {},
      h('td', {}, x.s.class_no), h('td', {}, x.s.number ?? ''), h('td', {}, x.s.name),
      h('td', {}, x.s.device_id ? tag('ok', '접속') : tag('miss', '아직')),
      h('td', {}, x.s.safety_at ? tag('ok', '동의') : tag('miss', '아직')),
      h('td', {}, `${x.photos}장`),
      h('td', {}, `${x.notes}개`),
      h('td', {}, x.report?.status === 'submitted' ? tag('ok', '제출') : x.report ? tag('warn', '작성 중') : tag('miss', '없음')),
      h('td', {}, x.report ? h('a', { href: `report.html?student=${x.s.id}`, target: DEMO ? null : '_blank' }, '보기') : '')))));
}
$('sub-refresh').onclick = loadSubmit;
// 데모(공유 페이지)에서는 새 창이 막힐 수 있어 같은 창에서 연다
$('print-all').onclick = () => (DEMO ? location.assign(`report.html?trip=${trip.id}`) : window.open(`report.html?trip=${trip.id}`, '_blank'));

$('csv').onclick = async () => {
  if (!summary.length) await loadSubmit();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['반', '번호', '이름', '접속', '안전교육 동의', '사진 수', '메모 수', '보고서', '제출 시각'];
  const lines = summary.map((x) => [
    x.s.class_no, x.s.number, x.s.name, x.s.device_id ? '접속' : '', x.s.safety_at ? new Date(x.s.safety_at).toLocaleString('ko-KR') : '', x.photos, x.notes,
    x.report?.status === 'submitted' ? '제출' : x.report ? '작성 중' : '',
    x.report?.submitted_at ? new Date(x.report.submitted_at).toLocaleString('ko-KR') : '',
  ]);
  const csv = '﻿' + [head, ...lines].map((r) => r.map(esc).join(',')).join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `${trip.title}_제출현황.csv` });
  document.body.append(a); a.click(); a.remove();
};

function renderOpen() {
  $('open-state').textContent = trip.is_open ? '지금은 학생이 사진·메모·보고서를 고칠 수 있어요.' : '체험이 종료되어 학생이 더 고칠 수 없어요.';
  $('open-toggle').textContent = trip.is_open ? '체험 종료 (학생 수정 잠금)' : '다시 열기';
  $('open-toggle').className = 'btn small ' + (trip.is_open ? 'danger' : '');
  delete $('open-toggle').dataset.armed;
}
$('open-toggle').onclick = async () => {
  const btn = $('open-toggle');
  if (trip.is_open && !btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = '한 번 더 누르면 종료돼요'; return; }
  const { error } = await sb.from('ft_trips').update({ is_open: !trip.is_open }).eq('id', trip.id);
  if (!error) trip.is_open = !trip.is_open;
  renderOpen();
};

// ===== 학생 명단 (모든 체험 공통, 한 번만) =====
// 반이 옆으로 나란히 붙은 표: 윗줄에 '호텔조리1 … 호텔조리2 …'처럼 반 이름이 같은 간격으로 있고,
// 각 반 칸이 [반, 번호, 이름, 성별] 순서. 담임 이름 줄과 빈 번호 줄은 건너뛴다.
function parseBlocks(rows) {
  for (const head of rows.slice(0, 5)) {
    const pos = head.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
    if (pos.length < 2 || head.some((c) => /^\d+$/.test(c) || c.includes('이름'))) continue;
    const gap = pos[1] - pos[0];
    if (gap < 3 || !pos.every((p, i) => i === 0 || p - pos[i - 1] === gap)) continue;
    const out = [];
    for (const row of rows) {
      if (row === head) continue;
      for (const p of pos) {
        if (/^\d+$/.test(row[p + 1] ?? '') && row[p + 2]) out.push({ class_no: head[p], number: parseInt(row[p + 1], 10), name: row[p + 2] });
      }
    }
    if (out.length) return out;
  }
  return null;
}

function parseRoster(rows) {
  rows = rows.map((r) => r.map((c) => String(c ?? '').trim())).filter((r) => r.some(Boolean));
  const blocks = parseBlocks(rows);
  if (blocks) return blocks;
  const find = (r, words) => r.findIndex((c) => words.some((w) => c.replace(/\s/g, '').includes(w)));
  const hi = rows.slice(0, 10).findIndex((r) => find(r, ['이름', '성명']) >= 0);
  let col;
  if (hi >= 0) {
    const r = rows[hi];
    col = { grade: find(r, ['학년']), cls: r.findIndex((c) => /^(학급|반)$|반$/.test(c.replace(/\s/g, '')) && !c.includes('번')), num: find(r, ['번호']), id: find(r, ['학번']), name: find(r, ['이름', '성명']) };
    rows = rows.slice(hi + 1);
  } else {
    col = rows[0]?.length >= 3 ? { grade: -1, cls: 0, num: 1, id: -1, name: 2 } : { grade: -1, cls: 0, num: -1, id: -1, name: 1 };
  }
  const at = (r, i) => (i >= 0 ? r[i] ?? '' : '');
  return rows.map((r) => {
    const name = at(r, col.name);
    let grade = at(r, col.grade).replace(/학년$/, ''), cls = at(r, col.cls).replace(/반$/, ''), num = at(r, col.num);
    const id = at(r, col.id).replace(/\D/g, '');
    if (id.length === 5 && !cls) { grade = id[0]; cls = String(+id.slice(1, 3)); num = num || String(+id.slice(3)); } // 학번 30101 → 3-1 1번
    const class_no = grade && cls && !cls.includes('-') ? `${grade}-${cls}` : cls;
    const n = parseInt(num, 10);
    return name && class_no ? { class_no, number: Number.isNaN(n) ? null : n, name } : null;
  }).filter(Boolean);
}

async function addRoster(list) {
  if (!list.length) {
    $('roster-msg').className = 'err';
    $('roster-msg').textContent = "이름을 찾지 못했어요. 첫 줄에 '반', '번호', '이름'(또는 '학번', '이름') 머리글이 있는지 확인해 주세요.";
    return;
  }
  const seen = new Set(roster.map((r) => r.class_no + '|' + r.name));
  const fresh = list.filter((r) => !seen.has(r.class_no + '|' + r.name) && seen.add(r.class_no + '|' + r.name));
  $('roster-msg').className = '';
  if (!fresh.length) { $('roster-msg').textContent = `${list.length}명 모두 이미 공통 명단에 있어요.`; return; }
  const { error } = await sb.from('ft_roster').insert(fresh);
  if (error) { $('roster-msg').className = 'err'; $('roster-msg').textContent = '등록하지 못했어요: ' + error.message; return; }
  await loadRoster(); await loadTrips();
  for (const t of trips) await syncTripStudents(t.id); // 이미 있는 체험에도 반영
  const per = Object.entries(fresh.reduce((a, r) => ((a[r.class_no] = (a[r.class_no] ?? 0) + 1), a), {})).map(([c, n]) => `${c} ${n}명`).join(', ');
  $('roster-msg').textContent = `${fresh.length}명을 공통 명단에 올렸어요 (${per}).` + (trips.length ? ` 체험 ${trips.length}개에도 반영했어요.` : '') + (list.length > fresh.length ? ` 이미 있던 ${list.length - fresh.length}명은 건너뛰었어요.` : '');
  $('roster-text').value = '';
  renderRoster();
}

async function readRosterFile(f) {
  if (!f) return;
  $('roster-msg').className = ''; $('roster-msg').textContent = `${f.name} 읽는 중…`;
  try {
    let rows;
    if (/\.xlsx?$/i.test(f.name)) {
      const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
      const wb = XLSX.read(await f.arrayBuffer());
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    } else {
      rows = (await f.text()).split(/\r?\n/).map((l) => l.split(/\t|,/));
    }
    await addRoster(parseRoster(rows));
  } catch (e) {
    $('roster-msg').className = 'err'; $('roster-msg').textContent = '파일을 읽지 못했어요: ' + e.message;
  }
}
$('roster-file').onchange = (e) => { readRosterFile(e.target.files[0]); e.target.value = ''; };
$('roster-drop').ondragover = (e) => { e.preventDefault(); $('roster-drop').classList.add('over'); };
$('roster-drop').ondragleave = () => $('roster-drop').classList.remove('over');
$('roster-drop').ondrop = (e) => { e.preventDefault(); $('roster-drop').classList.remove('over'); readRosterFile(e.dataTransfer.files[0]); };
$('roster-add').onclick = () => addRoster(parseRoster($('roster-text').value.split(/\r?\n/).map((l) => l.split(/\t|,/))));

function renderRoster() {
  const classes = [...new Set(roster.map((s) => s.class_no))].sort(byClass);
  $('roster-list').replaceChildren(
    h('p', { class: 'hint' }, roster.length ? `공통 명단 ${roster.length}명 (모든 체험에 자동으로 들어가요)` : '아직 명단이 없어요. 위에서 엑셀 파일을 한 번만 올려 주세요.'),
    ...classes.map((c) => {
      const list = roster.filter((s) => s.class_no === c);
      return h('p', {}, h('b', {}, `${c} (${list.length}명) `), list.map((s) => `${s.number ?? ''} ${s.name}`).join(' · '));
    }));
  $('roster-clear').hidden = !roster.length;
  $('roster-clear').textContent = '공통 명단 지우기';
  delete $('roster-clear').dataset.armed;
}
$('roster-clear').onclick = async () => {
  const btn = $('roster-clear');
  if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = '한 번 더 누르면 공통 명단이 지워져요 (각 체험에 이미 들어간 학생은 그대로예요)'; return; }
  await sb.from('ft_roster').delete().in('id', roster.map((r) => r.id));
  $('roster-msg').className = ''; $('roster-msg').textContent = '공통 명단을 지웠어요.';
  await loadRoster();
  renderRoster();
};

// ===== 미션 카드 편집 =====
let missions = [], removedMissions = [];
async function loadMissions() {
  const { data } = await sb.from('ft_missions').select('*').eq('trip_id', trip.id).order('sort');
  missions = data ?? []; removedMissions = [];
  renderMissions();
}
function renderMissions() {
  $('mission-list').replaceChildren(...missions.map((m, i) => h('div', { class: 'mrow' },
    h('input', { value: m.emoji ?? '', 'aria-label': '이모지', class: 'emoji-in', oninput: (e) => { m.emoji = e.target.value; } }),
    h('input', { value: m.title ?? '', placeholder: '미션 이름', 'aria-label': '미션 이름', oninput: (e) => { m.title = e.target.value; } }),
    h('input', { value: m.guide ?? '', placeholder: '학생에게 보일 안내 문구', 'aria-label': '안내 문구', oninput: (e) => { m.guide = e.target.value; } }),
    h('button', { class: 'btn ghost small', onclick: () => { missions.splice(i, 1); if (m.id) removedMissions.push(m); renderMissions(); } }, '지우기'))));
}
$('mission-add').onclick = () => { missions.push({ emoji: '', title: '', guide: '' }); renderMissions(); };
$('mission-save').onclick = async () => {
  if (missions.some((m) => !m.title.trim())) { $('mission-msg').textContent = '미션 이름이 비어 있어요.'; return; }
  for (const m of removedMissions) {
    const { data: ph } = await sb.from('ft_photos').select('storage_path').eq('mission_id', m.id);
    if (ph?.length) await sb.storage.from('ft-photos').remove(ph.map((x) => x.storage_path));
    await sb.from('ft_missions').delete().eq('id', m.id);
  }
  for (const [i, m] of missions.entries()) {
    const row = { sort: i + 1, emoji: m.emoji || '', title: m.title.trim(), guide: m.guide?.trim() || null, report_section: m.report_section || m.title.trim() };
    if (m.id) await sb.from('ft_missions').update(row).eq('id', m.id);
    else await sb.from('ft_missions').insert({ ...row, trip_id: trip.id });
  }
  $('mission-msg').textContent = `미션 ${missions.length}개 저장했어요.`;
  loadMissions();
};

// ===== 체험 설정 (제목·장소 이름·시간) =====
const toLocal = (iso) => iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const F = () => $('page-settings').elements;

function fillSettings(t = trip ?? {}) {
  const f = F();
  for (const k of ['title', 'place']) f[k].value = t[k] ?? '';
  f.starts_at.value = toLocal(t.starts_at);
  f.ends_at.value = toLocal(t.ends_at);
  $('settings-msg').textContent = '';
  $('settings-title').textContent = creating ? '새 체험 만들기' : '체험 설정';
  $('settings-save').textContent = creating ? '체험 만들기' : '저장';
  $('settings-cancel').hidden = !creating;
}
$('settings-cancel').onclick = () => { creating = false; fillSettings(); showPage(trip ? 'settings' : 'trips'); };

$('page-settings').onsubmit = async (e) => {
  e.preventDefault();
  const f = F();
  const patch = {
    title: f.title.value.trim(), place: f.place.value.trim() || null,
    starts_at: f.starts_at.value ? new Date(f.starts_at.value).toISOString() : null,
    ends_at: f.ends_at.value ? new Date(f.ends_at.value).toISOString() : null,
  };
  if (creating) {
    const { data, error } = await sb.from('ft_trips').insert(patch).select().single();
    if (error) { $('settings-msg').textContent = '만들지 못했어요: ' + error.message; return; }
    creating = false;
    await loadTrips();
    await openTrip(trips.find((x) => x.id === data.id) ?? data, 'board'); // 공통 명단이 자동으로 들어감
    return;
  }
  const { error } = await sb.from('ft_trips').update(patch).eq('id', trip.id);
  $('settings-msg').textContent = error ? '저장하지 못했어요: ' + error.message : '저장했어요.';
  if (!error) { Object.assign(trip, patch); $('cur-trip').textContent = `선택한 체험: ${trip.title}`; }
};
