import { CONFIG } from '../config.js';
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/+esm';
import { callFn, h, hhmm, sb } from './sb.js';

const p = new URLSearchParams(location.search);
let roster;
const tripId = p.get('trip'), cpId = p.get('cp'), token = p.get('t');
const app = document.getElementById('app');
document.getElementById('ver').textContent = 'v' + CONFIG.version;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 저장 불가 */ } },
};
let deviceId = store.get('ft_device');
if (!deviceId) { deviceId = crypto.randomUUID(); store.set('ft_device', deviceId); }
const meKey = `ft_student_${tripId}`;
let me = JSON.parse(store.get(meKey) || 'null'); // { id, name, class_no }

const show = (...nodes) => app.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
const setMe = (s) => {
  me = s;
  store.set(meKey, s ? JSON.stringify(s) : null);
  document.getElementById('who').textContent = s ? `${s.class_no} ${s.name}` : '';
};
const checkSvg = () => {
  const d = document.createElement('div');
  d.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  return d.firstChild;
};

function errorScreen(msg, retry) {
  show(h('div', { class: 'center' },
    h('p', { class: 'q' }, ''), h('p', {}, msg),
    retry && h('button', { class: 'btn', onclick: retry }, '다시 해볼게')));
}

async function start() {
  if (!tripId) return show(h('div', { class: 'center' }, h('p', { class: 'q' }, '선생님이 띄운 QR을 찍어줘')));
  try {
    roster = await callFn('roster', { trip_id: tripId, cp_id: cpId }); // 체험 정보와 체크포인트만 (학생 명단은 받지 않음)
  } catch (e) { return errorScreen(e.message, start); }
  me ? (setMe(me), afterRegistered()) : pickScreen();
}

// ===== 등록 후: 출석 · 사진 · 인터뷰 · 보고서 탭 (출석하면 자유롭게 오감) =====
let status, tab = 'attend';
const ids = () => ({ trip_id: tripId, student_id: me.id, device_id: deviceId });
const attended = () => status.checked.length > 0;
const needsCheckin = () => cpId && token && !status.checked.includes(cpId);
const photoCount = () => status.missions.reduce((n, m) => n + m.photos.length, 0);

async function afterRegistered() {
  try {
    status = await callFn('my-status', ids());
  } catch (e) {
    if (e.status === 403) { setMe(null); return pickScreen(e.message); }
    return errorScreen(e.message, afterRegistered);
  }
  go(attended() && !needsCheckin() ? 'photos' : 'attend');
}

const TABS = ['attend', 'photos', 'interview', 'report'];
function renderTabs() {
  const n = photoCount();
  const done = { attend: attended(), photos: n > 0, interview: status.final_done, report: status.report?.status === 'submitted' };
  const label = { attend: '출석', photos: n ? `사진 ${n}장` : '사진', interview: '인터뷰', report: '보고서' };
  document.querySelectorAll('.steps span').forEach((el, i) => {
    const k = TABS[i], locked = k !== 'attend' && !attended();
    el.className = [tab === k && 'now', done[k] && 'done', locked && 'lock'].filter(Boolean).join(' ');
    el.textContent = label[k];
    el.setAttribute('role', 'tab'); el.tabIndex = 0;
    el.onclick = () => go(locked ? 'attend' : k); // 출석 전에는 출석 탭으로
    el.onkeydown = (e) => { if (e.key === 'Enter') el.onclick(); };
  });
}
function go(k) {
  tab = k;
  renderTabs();
  ({ attend: attendTab, photos: photosTab, interview: interviewTab, report: reportTab })[k]();
  window.scrollTo(0, 0);
}
const redraw = (k) => { renderTabs(); if (tab === k) go(k); }; // 다른 탭으로 옮겨 갔으면 그 화면을 건드리지 않음

// ---- 출석 탭
function attendTab() {
  if (needsCheckin()) return attendScreen();
  if (!attended()) {
    return show(h('div', { class: 'center' }, h('p', { class: 'q' }, '출석을 먼저 해줘'), h('p', {}, '선생님 화면의 QR을 카메라로 찍으면 출석할 수 있어요.')));
  }
  show(
    h('p', { class: 'q' }, '출석 완료'),
    h('p', { class: 'hint' }, '위의 탭을 눌러 원하는 순서로 오가며 하면 돼요. 다 하지 않아도 돼요.'),
    h('div', { class: 'todos' },
      todoRow('사진 올리기', photoCount() ? `${photoCount()}장 올림` : '아직', 'photos'),
      todoRow('마지막 인터뷰', status.final_done ? '완료' : '아직', 'interview'),
      todoRow('보고서 확인·제출', status.report?.status === 'submitted' ? '제출함' : status.report ? '확인 중' : '아직', 'report')));
}
const todoRow = (title, state, to) => h('button', { class: 'todo', onclick: () => go(to) }, h('b', {}, title), h('span', { class: 'st' }, state));

// 출석하기 버튼 하나
function attendScreen() {
  const btn = h('button', { class: 'btn big', onclick: go2 }, '출석하기');
  const note = h('p', { class: 'err' });
  show(h('div', { class: 'center' },
    h('p', { class: 'hint' }, '지금 체크하는 곳'),
    h('p', { class: 'q' }, `${roster.checkpoint?.name ?? '출석'}`),
    btn, note,
    h('p', { class: 'hint' }, '누르면 위치를 한 번만 확인해요. 위치를 허용하지 않아도 출석돼요.')));

  async function go2() {
    btn.disabled = true; btn.textContent = '위치 확인 중…'; note.textContent = '';
    const pos = await getPosition();
    btn.textContent = '출석하는 중…';
    try {
      const r = await callFn('checkin', { ...ids(), cp_id: cpId, token, lat: pos?.latitude, lng: pos?.longitude });
      doneScreen(r);
    } catch (e) {
      if (e.status === 403) { setMe(null); return pickScreen(e.message); }
      note.textContent = e.message; btn.disabled = false; btn.textContent = '출석하기';
    }
  }
}

// 위치는 이 순간 한 번만. 거부·실패하면 null
function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
  });
}

function doneScreen(r) {
  const icon = h('div', { class: 'check' }, checkSvg());
  if (!status.checked.includes(cpId)) status.checked.push(cpId);
  renderTabs();
  show(h('div', { class: 'center' },
    icon,
    h('p', { class: 'q' }, r.already ? '이미 체크했어요' : `${r.cp_name} 완료!`),
    h('p', { class: 'time' }, hhmm(r.checked_at)),
    r.outside && h('p', { class: 'hint' }, '체험 장소와 조금 떨어져 있어요. 선생님이 확인할 거예요.'),
    h('p', { class: 'hint' }, '이제 위의 탭에서 사진, 인터뷰, 보고서를 자유롭게 오가며 해요.'),
    h('button', { class: 'btn', style: 'margin-top:12px', onclick: () => go('photos') }, '사진 올리러 가기')));
  if (r.outside) icon.classList.add('warn');
}

// ---- 사진 탭: 다 안 찍어도 됨, 올려도 인터뷰가 따라붙지 않음
const MAX_PHOTOS = 2;
const pending = {}; // mission_id → { file, state: 'uploading' | 'failed', msg }
let confirmDel = null;

function photosTab() {
  const closed = !status.trip.is_open;
  show(
    h('p', { class: 'q' }, '오늘의 사진'),
    h('p', { class: 'hint' }, closed ? '체험이 끝나서 사진을 더 올릴 수 없어요.' : '미션마다 1~2장 올려줘. 다 찍지 않아도 되고, 학교에 돌아가서 올려도 돼요.'),
    ...status.missions.map((m) => card(m, closed)),
    h('button', { class: 'btn', onclick: () => go('interview') }, '다음: 마지막 인터뷰'));
}

function card(m, closed) {
  const p = pending[m.id];
  const cls = p?.state === 'failed' ? 'fail' : m.photos.length ? 'done' : '';
  return h('div', { class: 'mission ' + cls },
    h('div', { class: 'm-head' },
      h('span', { class: 'emo' }, String(m.sort)),
      h('div', {}, h('b', {}, m.title), h('span', {}, m.guide ?? '')),
      m.photos.length ? h('span', { class: 'tick' }, '완료') : null),
    m.photos.length ? h('div', { class: 'thumbs' }, m.photos.map((ph) =>
      h('div', { class: 'thumb' },
        h('img', { src: ph.url, alt: `${m.title} 사진` }),
        !closed && h('button', { class: 'del', 'aria-label': '사진 지우기', onclick: () => delPhoto(m, ph) }, confirmDel === ph.id ? '지울까?' : '×')))) : null,
    m.err && h('p', { class: 'err' }, m.err),
    p?.state === 'uploading' && h('p', { class: 'hint' }, '사진 올리는 중…'),
    p?.state === 'failed' && h('p', { class: 'err' }, p.msg),
    p?.state === 'failed' && h('button', { class: 'btn danger', onclick: () => upload(m, p.file) }, '다시 올리기'),
    !closed && !p && m.photos.length < MAX_PHOTOS && h('div', { class: 'row' },
      h('button', { class: 'btn', style: 'flex:1', onclick: () => pick(m, true) }, '찍기'),
      h('button', { class: 'btn ghost', style: 'flex:1', onclick: () => pick(m, false) }, '앨범')));
}

function pick(m, camera) {
  const inp = h('input', { type: 'file', accept: 'image/*', capture: camera ? 'environment' : null, hidden: true });
  inp.onchange = () => { const f = inp.files[0]; inp.remove(); if (f) upload(m, f); };
  document.body.append(inp);
  inp.click();
}

async function upload(m, file) {
  pending[m.id] = { file, state: 'uploading' };
  redraw('photos');
  try {
    const small = await imageCompression(file, { maxSizeMB: 1, maxWidthOrHeight: 1600, fileType: 'image/jpeg', useWebWorker: true });
    pending[m.id].file = small;
    const { path, token: t } = await callFn('upload-url', { ...ids(), mission_id: m.id });
    const { error } = await sb.storage.from('ft-photos').uploadToSignedUrl(path, t, small, { contentType: 'image/jpeg' });
    if (error) throw new Error('인터넷이 약해요. 다시 올려줄래?');
    m.photos.push(await callFn('upload-url', { ...ids(), mission_id: m.id, action: 'done', path }));
    delete pending[m.id];
  } catch (e) {
    pending[m.id] = { file: pending[m.id].file, state: 'failed', msg: e.message || '사진을 못 올렸어요. 다시 올려줄래?' };
  }
  redraw('photos');
}

async function delPhoto(m, ph) {
  if (confirmDel !== ph.id) { confirmDel = ph.id; return redraw('photos'); }
  confirmDel = null;
  try {
    await callFn('upload-url', { ...ids(), action: 'delete', photo_id: ph.id });
    m.photos = m.photos.filter((x) => x.id !== ph.id);
  } catch (e) { m.err = e.message; }
  redraw('photos');
  delete m.err;
}

// ---- 인터뷰 탭: 마지막에 한 번 (AI가 올린 사진 전체를 보고 묻고, 마무리 질문 2개)
const chat = { started: false, history: [], item: null, loading: false, err: null, writing: false, draft: '' };

function qaList() {
  const qa = status.qa ?? [];
  if (!qa.length) return h('p', { class: 'hint' }, '아직 인터뷰에서 답한 내용이 없어요.');
  return h('div', { class: 'qa' }, qa.map((x) => h('div', {}, h('p', { class: 'qq' }, x.question), h('p', { class: 'aa' }, x.answer))));
}

function interviewTab() {
  if (status.final_done) {
    return show(
      h('p', { class: 'q' }, '인터뷰 끝!'),
      h('p', { class: 'hint' }, '답한 내용은 보고서 미리보기에서도 볼 수 있어요.'),
      qaList(),
      h('button', { class: 'btn', onclick: () => go('report') }, '보고서 보러 가기'));
  }
  if (!status.trip.is_open) return show(h('p', { class: 'hint' }, '체험이 끝나서 인터뷰를 할 수 없어요.'));
  if (!chat.started) {
    const n = photoCount();
    return show(
      h('p', { class: 'q' }, '마지막 인터뷰'),
      h('p', {}, n ? `올린 사진 ${n}장을 보고 AI가 질문해요.` : '올린 사진이 없어서 마무리 질문만 나와요.'),
      h('p', { class: 'hint' }, '한 번에 하나씩 묻고, 보기를 고르거나 짧게 써도 돼요. 모르면 "모르겠어요"를 눌러도 돼요.'),
      !n && h('button', { class: 'btn ghost', onclick: () => go('photos') }, '사진 먼저 올리러 가기'),
      h('button', { class: 'btn', onclick: () => talk() }, status.qa?.length ? '이어서 하기' : '인터뷰 시작'));
  }
  show(h('p', { class: 'q' }, '마지막 인터뷰'), chatBox());
}

async function talk(extra = {}) {
  chat.started = true; chat.loading = true; chat.err = null;
  redraw('interview');
  try {
    const r = await callFn('interview', { ...ids(), ...extra });
    Object.assign(chat, { history: r.history, item: r.item, writing: false, draft: '' });
    status.qa = r.history;
    if (r.done) status.final_done = true;
  } catch (e) { chat.err = e.message; }
  chat.loading = false;
  redraw('interview');
}

function chatBox() {
  const c = chat;
  const say = (text) => talk({ interview_id: c.item.id, answer: text });
  const ready = c.item && !c.loading;
  return h('div', { class: 'chat' },
    c.history.flatMap((x) => [h('div', { class: 'bub ai' }, x.question), h('div', { class: 'bub me' }, x.answer)]),
    c.item && h('div', { class: 'bub ai' }, c.item.question),
    c.loading && h('p', { class: 'hint' }, '질문 생각 중…'),
    c.err && h('p', { class: 'err' }, c.err),
    c.err && !c.item && h('button', { class: 'btn ghost', onclick: () => talk() }, '다시 해볼게'),
    ready && c.writing && h('div', { class: 'write' },
      h('textarea', { rows: 2, placeholder: '짧게 써도 돼!', 'aria-label': '답 쓰기', oninput: (e) => { c.draft = e.target.value; } }, c.draft ?? ''),
      h('p', { class: 'hint' }, '키보드의 마이크 버튼을 누르면 말로 입력돼요'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', style: 'flex:1', onclick: () => c.draft?.trim() && say(c.draft) }, '보내기'),
        h('button', { class: 'btn ghost', style: 'flex:1', onclick: () => { c.writing = false; redraw('interview'); } }, '취소'))),
    ready && !c.writing && h('div', { class: 'choices' },
      c.item.choices.map((t) => h('button', { onclick: () => say(t) }, t)),
      h('button', { class: 'alt', onclick: () => { c.writing = true; redraw('interview'); } }, '직접 쓰기'),
      h('button', { class: 'alt', onclick: () => say('모르겠어요') }, '모르겠어요')));
}

// ---- 보고서 탭: 미리보기 (올린 사진과 답한 내용이 모여 보임, 만들면 문단 확인·제출)
const SECTIONS = [['activity', '활동 내용'], ['learned', '알게 된 점'], ['feeling', '느낀 점'], ['career', '진로와 연결']];
let editing = null;

async function makeReport() {
  show(h('div', { class: 'center' }, h('p', { class: 'q' }, '보고서 쓰는 중…'), h('p', { class: 'hint' }, '30초쯤 걸려요. 다른 탭으로 가도 돼요.')));
  try {
    status.report = await callFn('make-report', ids());
  } catch (e) { return errorScreen(e.message, () => go('report')); }
  redraw('report');
}

async function saveReport(patch) {
  try {
    status.report = await callFn('save-report', { ...ids(), ...patch });
    editing = null;
    redraw('report');
  } catch (e) { reportTab(e.message); }
}

function photoGrid() {
  const shots = status.missions.map((m) => ({ m, ph: m.photos[0] })).filter((x) => x.ph);
  if (!shots.length) return h('p', { class: 'hint' }, '아직 올린 사진이 없어요. 사진 탭에서 올리면 여기에 들어가요.');
  return h('div', { class: 'pgrid' }, shots.map(({ m, ph }) => h('figure', {}, h('img', { src: ph.url, alt: m.title }), h('figcaption', {}, m.title))));
}

function reportTab(msg) {
  const r = status.report, c = r?.content, conf = { ...(c?.confirmed ?? {}) };
  const closed = !status.trip.is_open, sent = r?.status === 'submitted';
  const left = SECTIONS.filter(([k]) => !conf[k]).length;

  const para = ([k, label]) => {
    if (editing === k) {
      const ta = h('textarea', { rows: 5, 'aria-label': label + ' 고치기' }, c[k] ?? '');
      return h('div', { class: 'para' }, h('h4', {}, label + ' · 고치는 중'), ta,
        h('div', { class: 'acts' },
          h('button', { class: 'ok', onclick: () => saveReport({ [k]: ta.value, confirmed: { ...conf, [k]: true } }) }, '저장'),
          h('button', { class: 'edit', onclick: () => { editing = null; reportTab(); } }, '취소')));
    }
    return h('div', { class: 'para' + (conf[k] ? ' ok' : '') },
      h('h4', {}, label, conf[k] ? h('span', {}, '확인') : null),
      h('p', {}, c[k] || '(이 부분은 인터뷰에 내용이 없어요. 고칠래요를 눌러 한 줄 써도 돼요.)'),
      !closed && h('div', { class: 'acts' },
        !conf[k] && h('button', { class: 'ok', onclick: () => saveReport({ confirmed: { ...conf, [k]: true } }) }, '맞아요'),
        h('button', { class: 'edit', onclick: () => { editing = k; reportTab(); } }, '고칠래요')));
  };

  const guide = h('div', { class: 'guide' },
    h('b', {}, '보고서 미리보기'),
    h('p', {}, '내가 올린 사진과 인터뷰에서 답한 내용이 아래 보고서에 이렇게 모여요. 사진과 인터뷰를 다 채우지 않아도 되지만, 채울수록 보고서가 풍성해져요.'),
    h('div', { class: 'todos' },
      todoRow('사진', photoCount() ? `${photoCount()}장 올림` : '아직', 'photos'),
      todoRow('마지막 인터뷰', status.final_done ? '완료' : '아직', 'interview'),
      todoRow('보고서', sent ? '제출함' : r ? '확인 중' : '아직 안 만듦', 'report')));

  show(
    guide,
    h('div', { class: 'paper' },
      h('h3', {}, '현장체험학습 결과보고서'),
      h('p', { class: 'hint' }, `${me.class_no} ${me.name}`),
      h('div', { class: 'para ok' }, h('h4', {}, '체험 개요'),
        h('p', { style: 'white-space:pre-line' }, c?.overview ?? `체험: ${status.trip.title}${status.trip.place ? '\n장소: ' + status.trip.place : ''}`)),
      r ? SECTIONS.map(para) : [h('h4', { class: 'sub' }, '내가 답한 내용'), qaList()],
      h('h4', { class: 'sub' }, '내가 올린 사진'),
      photoGrid(),
      r && h('details', {}, h('summary', {}, '내가 답한 내용 다시 보기'), qaList())),
    msg && h('p', { class: 'err' }, msg),
    r
      ? [!sent && !closed && h('button', { class: 'btn', disabled: left > 0, onclick: () => saveReport({ submit: true }) }, left ? `제출하기 (${left}개 남음)` : '제출하기'),
         sent && h('p', { class: 'hint' }, closed ? '제출했어요. 체험이 끝나서 더 고칠 수 없어요.' : '제출했어요. 체험이 끝나기 전까지는 고칠 수 있어요.'),
         !closed && h('button', { class: 'btn ghost', onclick: makeReport }, '처음부터 다시 만들기')]
      : [closed ? h('p', { class: 'hint' }, '체험이 끝나서 보고서를 만들 수 없어요.')
          : [!status.final_done && h('p', { class: 'hint' }, '인터뷰를 먼저 하면 보고서 내용이 더 채워져요. 지금 만들어도 돼요.'),
             h('button', { class: 'btn', onclick: makeReport }, '보고서 만들기')]]);
}


// ① 반·번호는 손가락으로 드래그해서 고르고, 이름은 직접 입력 (서버가 명단과 대조)
const ROW = 48; // 휠 한 칸 높이(px), style.css의 .wheel 과 같아야 함

// 세로로 드래그하면 가운데 칸에 멈추는 선택 휠
function wheel(label, onPick) {
  const list = h('div', { class: 'list', tabindex: 0, role: 'listbox', 'aria-label': label });
  const el = h('div', { class: 'wheel' }, h('span', { class: 'lab' }, label), h('div', { class: 'box' }, h('div', { class: 'band' }), list));
  let items = [], idx = 0, timer;
  const mark = () => [...list.children].forEach((c, i) => c.classList.toggle('on', i === idx));
  function set(arr, to = 0) {
    items = arr; idx = Math.max(0, Math.min(to, arr.length - 1));
    list.replaceChildren(...arr.map((t, i) => h('div', { role: 'option', onclick: () => list.scrollTo({ top: i * ROW, behavior: 'smooth' }) }, t)));
    mark();
    requestAnimationFrame(() => { list.scrollTop = idx * ROW; });
  }
  list.addEventListener('scroll', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const i = Math.max(0, Math.min(items.length - 1, Math.round(list.scrollTop / ROW)));
      if (i !== idx) { idx = i; mark(); onPick(i); }
    }, 60);
  });
  return { el, set, get index() { return idx; } };
}

function pickScreen(msg) {
  const classes = roster.classes ?? [];
  if (!classes.length) {
    return show(h('div', { class: 'center' }, h('p', { class: 'q' }, '명단이 아직 없어요'), h('p', {}, '선생님께 말해줘.')));
  }
  const nm = h('input', { id: 'nm', autocomplete: 'off', placeholder: '이름을 입력해 줘', 'aria-label': '이름' });
  const note = h('p', { class: 'err' }, msg ?? '');
  const btn = h('button', { class: 'btn', type: 'submit' }, '확인');
  const mine = h('p', { class: 'hakline' });

  const cur = () => ({ class_no: classes[clsWheel.index].class_no, number: numWheel.index + 1 });
  // 학번 5자리(3학년 2반 1번 = 30201). 반 이름이 '3-2' 꼴이 아니면 반·번호로 보여줌
  const hakbun = ({ class_no, number }) => {
    const m = /^(\d+)\D+(\d+)$/.exec(class_no);
    return m ? m[1] + m[2].padStart(2, '0') + String(number).padStart(2, '0') : `${class_no} ${number}번`;
  };
  const refresh = () => { mine.replaceChildren('내 학번  ', h('b', {}, hakbun(cur()))); };
  const numbersFor = (i) => Array.from({ length: classes[i].max }, (_, k) => k + 1);

  const clsWheel = wheel('반', (i) => { numWheel.set(numbersFor(i), numWheel.index); refresh(); });
  const numWheel = wheel('번호', refresh);
  clsWheel.set(classes.map((c) => c.class_no));
  numWheel.set(numbersFor(0));
  refresh();

  async function submit(e) {
    e.preventDefault();
    if (!nm.value.trim()) { note.textContent = '이름을 입력해 줘.'; return nm.focus(); }
    btn.disabled = true; btn.textContent = '확인하는 중…'; note.textContent = '';
    try {
      const r = await callFn('register-device', { trip_id: tripId, ...cur(), name: nm.value, device_id: deviceId });
      setMe({ id: r.student_id, name: r.name, class_no: r.class_no });
      afterRegistered();
    } catch (err) {
      note.textContent = err.message; btn.disabled = false; btn.textContent = '확인';
    }
  }

  show(
    h('p', { class: 'q' }, '내 반과 번호를', h('br'), '위아래로 밀어서 골라 줘'),
    h('div', { class: 'wheels' }, clsWheel.el, numWheel.el),
    mine,
    h('form', { class: 'idform', onsubmit: submit }, h('label', {}, '이름', nm), note, btn));
}

start();
