import { CONFIG } from '../config.js';
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/+esm';
import { callFn, h, sb } from './sb.js';

const p = new URLSearchParams(location.search);
let roster;
const tripId = p.get('trip'); // 학생은 고정 주소로 언제든 들어옴 (출석·위치·시간 제한 없음)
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
  document.getElementById('logout').hidden = !s;
  if (!s) document.querySelector('.steps').hidden = true;
};
function errorScreen(msg, retry) {
  show(h('div', { class: 'center' },
    h('p', { class: 'q' }, ''), h('p', {}, msg),
    retry && h('button', { class: 'btn', onclick: retry }, '다시 해볼게')));
}

async function start() {
  if (!tripId) return show(h('div', { class: 'center' }, h('p', { class: 'q' }, '선생님이 띄운 QR을 찍어줘')));
  try {
    roster = await callFn('roster', { trip_id: tripId }); // 체험 정보와 반 목록만 (학생 이름은 받지 않음)
  } catch (e) { return errorScreen(e.message, start); }
  me ? (setMe(me), afterRegistered()) : pickScreen();
}

// ===== 등록 후: 사진 · 메모 · 보고서 탭 (언제든 자유롭게 오감) =====
let status, tab = 'photos';
const ids = () => ({ trip_id: tripId, student_id: me.id, device_id: deviceId });
const memoCount = () => (status.memo ? 1 : 0) + status.missions.filter((m) => m.reflection).length;
const photoCount = () => status.missions.reduce((n, m) => n + m.photos.length, 0);

async function afterRegistered() {
  try {
    status = await callFn('my-status', ids());
  } catch (e) {
    if (e.status === 403) { setMe(null); return pickScreen(e.message); }
    return errorScreen(e.message, afterRegistered);
  }
  if (!status.safety_at) return safetyScreen();
  go('photos');
  startChat();
}

const TABS = ['photos', 'memo', 'report', 'ask'];
function renderTabs() {
  const n = photoCount();
  const done = { photos: n > 0, memo: !!status.memo || status.missions.some((m) => m.reflection), report: status.report?.status === 'submitted', ask: false };
  const label = { photos: n ? `사진 ${n}장` : '사진', memo: '메모', report: '보고서', ask: '채팅' };
  document.querySelector('.steps').hidden = false;
  document.querySelectorAll('.steps span').forEach((el, i) => {
    const k = TABS[i];
    el.className = [tab === k && 'now', done[k] && 'done'].filter(Boolean).join(' ');
    el.textContent = label[k];
    if (k === 'ask' && unread) el.classList.add('dot');
    el.setAttribute('role', 'tab'); el.tabIndex = 0;
    el.onclick = () => go(k);
    el.onkeydown = (e) => { if (e.key === 'Enter') el.onclick(); };
  });
}
function go(k) {
  tab = k;
  renderTabs();
  ({ photos: photosTab, memo: memoTab, report: reportTab, ask: askTab })[k]();
  if (k === 'ask') markRead();
  window.scrollTo(0, 0);
}
const redraw = (k) => { renderTabs(); if (tab === k) go(k); }; // 다른 탭으로 옮겨 갔으면 그 화면을 건드리지 않음
const todoRow = (title, state, to) => h('button', { class: 'todo', onclick: () => go(to) }, h('b', {}, title), h('span', { class: 'st' }, state));

// 로그아웃: 이 폰의 등록을 서버에서도 풀어야 다른 학생이 이 폰으로, 또는 이 학생이 다른 폰으로 들어올 수 있다
const lo = document.getElementById('logout');
let loArmed = false;
lo.onclick = async () => {
  if (!loArmed) {
    loArmed = true; lo.textContent = '정말 로그아웃?';
    setTimeout(() => { loArmed = false; lo.textContent = '로그아웃'; }, 4000);
    return;
  }
  lo.disabled = true; lo.textContent = '로그아웃 중…';
  try {
    await callFn('register-device', { action: 'logout', ...ids() });
  } catch (e) {
    lo.disabled = false; loArmed = false; lo.textContent = '로그아웃';
    return errorScreen(e.message, () => go(tab));
  }
  for (const k of Object.keys(drafts)) delete drafts[k];
  for (const k of Object.keys(pending)) delete pending[k];
  editing = null; status = null; tab = 'photos'; stopChat();
  setMe(null);
  lo.disabled = false; loArmed = false; lo.textContent = '로그아웃';
  pickScreen();
};

// ---- 안전교육: QR로 들어와 이름을 확인한 직후, 끝까지 읽고 동의해야 다음으로 (동의 시각은 서버에 기록)
const SAFETY = [
  ['이동과 집합', ['인솔 선생님의 지시를 따르고, 집합 시간과 장소를 꼭 지킨다.', '혼자 떨어져 다니지 않는다. 이동할 때는 짝이나 모둠과 함께 다닌다.', '도로와 횡단보도에서는 좌우를 살피고 신호를 지킨다.', '버스에서는 안전벨트를 매고, 달리는 중에 일어서거나 돌아다니지 않는다.', '버스에서 내릴 때는 뒤에서 오는 차를 확인하고, 내린 물건이 없는지 살핀다.']],
  ['현장 견학과 체험', ['설명을 끝까지 듣고, 안내하는 분의 지시를 따른다.', '허락 없이 기계, 장비, 도구를 만지거나 작동하지 않는다.', '칼, 불, 뜨거운 물, 전기 설비 가까이에서는 특히 조심하고 장난치지 않는다.', '미끄러운 바닥, 계단, 문턱에서는 뛰지 않는다.', '정해진 구역 밖으로 나가거나 출입 금지 장소에 들어가지 않는다.', '현장에서 정한 복장과 안전 수칙(앞치마, 모자, 안전화 등)을 지킨다.']],
  ['사진 촬영과 개인정보', ['사진은 촬영이 허락된 곳에서만 찍는다.', '다른 사람의 얼굴이 나온 사진은 그 사람에게 허락을 받는다.', '찍은 사진은 보고서에만 쓰고, SNS나 단체 대화방에 올리지 않는다.', '현장에서 본 내부 자료와 거래처 정보는 밖으로 알리지 않는다.']],
  ['건강과 응급 상황', ['몸이 좋지 않거나 다쳤을 때는 참지 말고 바로 선생님께 알린다.', '알레르기나 지병이 있다면 미리 선생님께 알린다.', '물을 자주 마시고, 무리하게 움직이지 않는다.', '위급할 때는 119에 신고하고 곧바로 인솔 선생님께 알린다.']],
  ['휴대폰과 생활 예절', ['걸으면서 휴대폰을 보지 않는다. 입력은 멈춰서 안전한 곳에서 한다.', '현장 직원과 다른 학생을 존중하고, 큰 소리로 떠들지 않는다.', '흡연, 음주, 위험한 장난은 하지 않는다.', '쓰레기는 되가져오거나 정해진 곳에 버린다.', '문제가 생기면 혼자 해결하려 하지 말고 선생님께 말한다.']],
];

function safetyScreen() {
  document.querySelector('.steps').hidden = true;
  const end = h('div', { class: 'sf-end', 'aria-hidden': 'true' });
  const chk = h('input', { type: 'checkbox', id: 'sf-ok', disabled: true });
  const startBtn = h('button', { class: 'btn', disabled: true }, '동의하고 시작하기');
  const hint = h('p', { class: 'hint' }, '끝까지 내려서 다 읽으면 동의할 수 있어요.');
  const err = h('p', { class: 'err' });
  const unlock = () => { chk.disabled = false; hint.textContent = '다 읽었어요. 아래에 체크하면 시작할 수 있어요.'; };
  if ('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if (es.some((e) => e.isIntersecting)) { unlock(); o.disconnect(); } }).observe(end);
  else unlock();
  chk.onchange = () => { startBtn.disabled = !chk.checked; };
  startBtn.onclick = async () => {
    startBtn.disabled = true; startBtn.textContent = '저장 중…'; err.textContent = '';
    try { status.safety_at = (await callFn('safety', ids())).safety_at; } catch (e) {
      err.textContent = e.message; startBtn.disabled = false; startBtn.textContent = '동의하고 시작하기'; return;
    }
    go('photos'); startChat();
  };
  show(
    h('p', { class: 'q' }, '안전교육'),
    h('p', { class: 'hint' }, '현장체험학습을 시작하기 전에 꼭 읽어 줘. 끝까지 읽고 동의해야 다음으로 넘어가요.'),
    ...SAFETY.map(([title, items], i) => h('div', { class: 'sf' }, h('h3', {}, `${i + 1}. ${title}`), h('ul', {}, items.map((t) => h('li', {}, t))))),
    end,
    hint,
    h('label', { class: 'sf-agree' }, chk, ' 위 안전 수칙을 모두 읽었고, 지키겠습니다.'),
    err, startBtn);
}

// ---- 문의 탭 + 공지: 선생님 공지는 팝업, 질문은 1:1 (10초마다 새 글 확인)
let askTo = '', cmsgs = [], cTimer = null, cGen = 0, unread = false, askDraft = '', askErr = '';
const seenKey = (k) => `ft_${k}_${tripId}`;
const tsOf = (arr) => arr.reduce((a, m) => (m.created_at > a ? m.created_at : a), '');

async function pollChat(text) {  // text 가 있으면 askTo 선생님께 보냄
  if (!me || !status) return;
  try {
    cmsgs = (await callFn('chat', { ...ids(), ...(text != null ? { text, to: askTo } : {}) })).messages;
    askErr = '';
  } catch (e) { if (text != null) { askErr = e.message; throw e; } return; }
  const notice = cmsgs.filter((m) => m.kind === 'notice');
  const seenN = store.get(seenKey('notice')) ?? '';
  const fresh = notice.filter((m) => m.created_at > seenN);
  if (fresh.length) { store.set(seenKey('notice'), tsOf(fresh)); popNotice(fresh[fresh.length - 1]); }
  const replies = cmsgs.filter((m) => m.kind === 'chat' && m.sender === 'teacher');
  unread = tab !== 'ask' && tsOf(replies) > (store.get(seenKey('read')) ?? '');
  if (tab === 'ask') { markRead(); paintAsk(); } else renderTabs();
}
// 채팅 화면을 보는 중에는 3초, 다른 화면에서는 10초마다 새 글을 확인 (공지 팝업·새 답장 표시용)
function startChat() {
  stopChat();
  const gen = cGen;
  const tick = async () => { if (!document.hidden) await pollChat(); if (gen === cGen) cTimer = setTimeout(tick, tab === 'ask' ? 3000 : 10000); };
  tick();
}
function stopChat() { cGen++; clearTimeout(cTimer); cmsgs = []; unread = false; }
function markRead() { store.set(seenKey('read'), tsOf(cmsgs.filter((m) => m.sender === 'teacher'))); unread = false; renderTabs(); }

function popNotice(m) {
  document.querySelector('.notice-pop')?.remove();
  const pop = h('div', { class: 'notice-pop', role: 'alertdialog', 'aria-label': '선생님 공지' },
    h('div', { class: 'box' }, h('b', {}, `[${m.sender_name ?? '선생님'}] 공지`), h('p', {}, m.body), h('button', { class: 'btn', onclick: () => pop.remove() }, '확인했어요')));
  document.body.append(pop);
}

function paintAsk() {
  const box = document.getElementById('msgs');
  if (!box) return;
  const hm = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  box.replaceChildren(...(cmsgs.length ? cmsgs.map((m) => h('div', { class: 'bub ' + (m.kind === 'notice' ? 'notice' : m.sender === 'student' ? 'me' : 'ai') },
    h('small', {}, (m.kind === 'notice' ? `[${m.sender_name ?? '선생님'}] 공지` : m.sender === 'student' ? '나' + (m.to_teacher ? ' → ' + m.to_teacher : '') : (m.sender_name ?? '선생님')) + ' · ' + hm(m.created_at)), m.body))
    : [h('p', { class: 'hint' }, '아직 공지나 대화가 없어요. 궁금한 게 있으면 아래에 써서 보내 줘.')]));
}
function askTab() {
  const closed = !status.trip.is_open;
  const ta = h('textarea', { rows: 2, maxlength: 300, placeholder: '선생님께 보낼 말을 써줘', 'aria-label': '질문 쓰기', oninput: (e) => { askDraft = e.target.value; } }, askDraft);
  const err = h('p', { class: 'err' }, askErr);
  const who = h('div', { class: 'chips', role: 'group', 'aria-label': '받는 선생님' });
  const paintWho = () => who.replaceChildren(h('span', { class: 'hint' }, '받는 선생님'), ...['', ...(CONFIG.teachers ?? [])].map((n) => h('button', { type: 'button', class: 'chip' + (askTo === (n && n + ' 선생님') ? ' on' : ''),
    onclick: () => { askTo = n && n + ' 선생님'; paintWho(); } }, n || '아무 선생님')));
  paintWho();
  const btn = h('button', { class: 'btn', onclick: async () => {
    if (!askDraft.trim()) return;
    btn.disabled = true; err.textContent = '';
    try { await pollChat(askDraft); askDraft = ''; ta.value = ''; } catch (e) { err.textContent = e.message; }
    btn.disabled = false;
  } }, '보내기');
  show(
    h('p', { class: 'q' }, '공지 · 선생님과 채팅'),
    h('p', { class: 'hint' }, '선생님 공지가 여기에 모여요. 쓴 글은 선생님께만 가고, 답은 이 화면에 바로 떠요.'),
    h('div', { class: 'chat', id: 'msgs' }),
    closed ? h('p', { class: 'hint' }, '체험이 끝나서 더 보낼 수 없어요.') : [who, ta, err, btn]);
  paintAsk();
}

// ---- 사진 탭: 다 안 찍어도 됨, 메모는 메모 탭에서
const MAX_PHOTOS = 2;
const pending = {}; // mission_id → { file, state: 'uploading' | 'failed', msg }
let confirmDel = null;

function photosTab() {
  const closed = !status.trip.is_open;
  show(
    h('p', { class: 'q' }, '오늘의 사진'),
    h('p', { class: 'hint' }, closed ? '체험이 끝나서 더 올리거나 쓸 수 없어요.' : '미션마다 사진을 1~2장 올려줘. 다 찍지 않아도 되고, 학교에 돌아가서 올려도 돼요.'),
    ...(status.missions.length ? status.missions.map((m) => card(m, closed)) : [h('p', { class: 'hint' }, '선생님이 아직 사진 미션을 만들지 않았어요. 메모만 써도 돼요.')]),
    h('button', { class: 'btn', onclick: () => go('memo') }, '다음: 메모 쓰기'));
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

// 메모 탭: 보고서에 쓸 거리를 적어 두는 곳 (AI 없이 학생이 직접 쓴 글이 보고서의 바탕이 됨)
const drafts = {}; // 'free' 또는 mission_id → 쓰는 중인 글 (다른 탭에 갔다 와도 유지)

// m: 미션 또는 자유 메모({ id: 'free', title, text })
function memoCard(m, closed) {
  const key = m.id, saved = m.reflection ?? '';
  const cur = drafts[key] ?? saved;
  const note = h('p', { class: m.rerr ? 'err' : 'hint' }, m.rerr || (saved && cur.trim() === saved.trim() ? '저장됐어요' : ''));
  const btn = h('button', { class: 'btn', disabled: cur.trim() === saved.trim() || null, onclick: () => saveReflect(m, btn) }, '메모 저장');
  const ta = h('textarea', { rows: m.id === 'free' ? 5 : 3, 'aria-label': `${m.title} 메모`, placeholder: '메모', disabled: closed || null, oninput: (e) => {
    drafts[key] = e.target.value; m.rerr = null;
    const d = e.target.value.trim() !== saved.trim();
    btn.disabled = !d; note.className = 'hint';
    note.textContent = d ? '저장을 눌러야 저장돼요' : '저장됐어요';
  } }, cur);
  return h('div', { class: 'mission ' + (saved ? 'done' : '') },
    h('div', { class: 'm-head' }, h('div', {}, h('b', {}, m.title)), saved ? h('span', { class: 'tick' }, '메모함') : null),
    ta, note, !closed && btn);
}

function memoTab() {
  const closed = !status.trip.is_open;
  const cards = [{ id: 'free', title: '오늘의 메모', reflection: status.memo ?? '' }, ...status.missions];
  const n = cards.filter((m) => m.reflection).length;
  show(
    h('p', { class: 'q' }, '메모'),
    h('p', { class: 'hint' }, closed ? '체험이 끝나서 더 쓸 수 없어요.' : `보고 듣고 해본 것, 느낀 점을 편하게 적어 둬요. 여기 적은 메모가 보고서에 들어가요. (${n}개 씀)`),
    ...cards.map((m) => memoCard(m, closed)),
    h('button', { class: 'btn', onclick: () => go('report') }, '다음: 보고서 보기'));
}

async function saveReflect(m, btn) {
  btn.disabled = true; btn.textContent = '저장 중…';
  try {
    const r = await callFn('reflect', { ...ids(), mission_id: m.id === 'free' ? null : m.id, text: drafts[m.id] });
    if (m.id === 'free') status.memo = r.text; else m.reflection = r.text;
    delete drafts[m.id]; m.rerr = null;
  } catch (e) { m.rerr = e.message || '저장하지 못했어요. 다시 눌러줘.'; }
  redraw('memo');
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

// ---- 보고서 탭: 미리보기 (올린 사진과 답한 내용이 모여 보임, 만들면 문단 확인·제출)
const SECTIONS = [['activity', '활동 내용'], ['learned', '알게 된 점'], ['feeling', '느낀 점'], ['career', '진로와 연결']];
// 비어 있는 문단에 보이는 쓰기 힌트 (메모에 없던 부분은 여기서 직접 한두 줄 쓰면 돼요)
const EMPTY = {
  activity: '(비어 있어요) 오늘 무엇을 보고 해봤는지 적어 보세요. 예: ~를 봤다, ~를 직접 해봤다.',
  learned: '(비어 있어요) 새로 알게 된 점을 적어 보세요. 예: ~는 ~라는 걸 알게 됐다.',
  feeling: '(비어 있어요) 그때 어떤 느낌이었는지 적어 보세요. 예: 신기했다, 생각보다 힘들었다.',
  career: '(비어 있어요) 내 진로와 이어 보세요. 예: 이 일을 하려면 ~가 필요할 것 같다.',
};
let editing = null;

// 보고서는 메모와 이어져 있다: 메모를 고치면 "활동 내용"이 바로 따라 바뀌고,
// 직접 고친 문단(custom)과 제출한 보고서는 그대로 둔다. 보고서 줄(row)은 처음 열 때 자동으로 만든다.
const memoItems = () => [
  ...status.missions.filter((m) => m.reflection).map((m) => ({ title: m.title, text: m.reflection })),
  ...(status.memo ? [{ title: '', text: status.memo }] : []),
];
const autoActivity = () => memoItems().map((x) => (x.title ? `[${x.title}] ${x.text}` : x.text)).join('\n');

async function ensureReport() {
  show(h('div', { class: 'center' }, h('p', { class: 'q' }, '보고서 준비 중…'), h('p', { class: 'hint' }, '내 메모를 보고서로 옮기고 있어요.')));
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

// 보고서 미리보기: 미션별 사진과 내가 쓴 느낀 점
function missionNotes() {
  const rows = [...(status.memo ? [{ title: '오늘의 메모', photos: [], reflection: status.memo }] : []), ...status.missions.filter((m) => m.photos.length || m.reflection)];
  if (!rows.length) return h('p', { class: 'hint' }, '아직 올린 사진이나 메모가 없어요. 사진·메모 탭에서 채워 줘.');
  return h('div', { class: 'notes' }, rows.map((m) => h('div', { class: 'note' },
    m.photos[0] && h('img', { src: m.photos[0].url, alt: m.title }),
    h('div', {}, h('b', {}, m.title), h('p', {}, m.reflection || '(메모를 아직 안 썼어요)')))));
}

function photoGrid() {
  const shots = status.missions.map((m) => ({ m, ph: m.photos[0] })).filter((x) => x.ph);
  if (!shots.length) return h('p', { class: 'hint' }, '아직 올린 사진이 없어요. 사진 탭에서 올리면 여기에 들어가요.');
  return h('div', { class: 'pgrid' }, shots.map(({ m, ph }) => h('figure', {}, h('img', { src: ph.url, alt: m.title }), h('figcaption', {}, m.title))));
}

function reportTab(msg) {
  const r = status.report, closed = !status.trip.is_open, sent = r?.status === 'submitted';
  if (!r && !closed) return ensureReport();
  const c = r?.content ?? {}, custom = c.custom ?? {};
  // 화면에 보이는 문단: 활동 내용은 (직접 고치지 않았고 제출 전이면) 지금 메모에서 바로 만든다
  const shown = (k) => (k === 'activity' && !sent && !custom.activity ? autoActivity() : (c[k] ?? ''));
  const conf = Object.fromEntries(SECTIONS.map(([k]) => [k, !!c.confirmed?.[k] && (c[k] ?? '') === shown(k)])); // 메모가 바뀌면 다시 확인
  const left = SECTIONS.filter(([k]) => !conf[k]).length;
  const items = memoItems();

  const para = ([k, label]) => {
    if (editing === k) {
      const ta = h('textarea', { rows: 5, 'aria-label': label + ' 고치기' }, shown(k));
      return h('div', { class: 'para' }, h('h4', {}, label + ' · 고치는 중'), ta,
        items.length ? h('div', { class: 'pick' }, h('span', { class: 'hint' }, '내 메모 넣기'), items.map((x) =>
          h('button', { type: 'button', class: 'chip', onclick: () => { ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + x.text; ta.focus(); } },
            (x.title ? x.title + ': ' : '') + (x.text.length > 14 ? x.text.slice(0, 14) + '…' : x.text)))) : null,
        h('div', { class: 'acts' },
          h('button', { class: 'ok', onclick: () => saveReport({ [k]: ta.value, custom: { ...custom, [k]: true }, confirmed: { ...conf, [k]: true } }) }, '저장'),
          h('button', { class: 'edit', onclick: () => { editing = null; reportTab(); } }, '취소')));
    }
    const text = shown(k);
    return h('div', { class: 'para' + (conf[k] ? ' ok' : '') },
      h('h4', {}, label, conf[k] ? h('span', {}, '확인') : null),
      h('p', { style: 'white-space:pre-line' }, text || EMPTY[k]),
      k === 'activity' && !sent && !custom.activity && text && h('p', { class: 'hint' }, '메모에서 자동으로 채워져요. 메모를 고치면 여기도 바뀌어요.'),
      !text && !closed && items.length > 0 && h('p', { class: 'hint' }, '고칠래요를 누르면 내 메모를 가져다 쓸 수 있어요.'),
      !closed && h('div', { class: 'acts' },
        !conf[k] && text && h('button', { class: 'ok', onclick: () => saveReport({ [k]: text, confirmed: { ...conf, [k]: true } }) }, '맞아요'),
        h('button', { class: 'edit', onclick: () => { editing = k; reportTab(); } }, '고칠래요'),
        k === 'activity' && custom.activity && h('button', { class: 'edit', onclick: () => saveReport({ activity: autoActivity(), custom: { ...custom, activity: false }, confirmed: { ...conf, activity: false } }) }, '메모대로 되돌리기')));
  };

  const guide = h('div', { class: 'guide' },
    h('b', {}, '보고서 미리보기'),
    h('p', {}, '내가 쓴 메모와 올린 사진이 아래 보고서에 바로 들어가요. 메모를 고치면 활동 내용도 따라 바뀌어요. 다른 문단은 고칠래요를 눌러 내 메모를 가져다 쓰거나 직접 써요.'),
    h('div', { class: 'todos' },
      todoRow('사진', photoCount() ? `${photoCount()}장 올림` : '아직', 'photos'),
      todoRow('메모', `${memoCount()}개 씀`, 'memo'),
      todoRow('보고서', sent ? '제출함' : left ? `확인 ${SECTIONS.length - left}/${SECTIONS.length}` : '확인 끝', 'report')));

  show(
    guide,
    h('div', { class: 'paper' },
      h('h3', {}, '현장체험학습 결과보고서'),
      h('p', { class: 'hint' }, `${me.class_no} ${me.name}`),
      h('div', { class: 'para ok' }, h('h4', {}, '체험 개요'),
        h('p', { style: 'white-space:pre-line' }, c.overview ?? `체험: ${status.trip.title}${status.trip.place ? '\n장소: ' + status.trip.place : ''}`)),
      SECTIONS.map(para),
      h('h4', { class: 'sub' }, '미션별 사진과 메모'),
      missionNotes()),
    msg && h('p', { class: 'err' }, msg),
    !sent && !closed && h('button', { class: 'btn', disabled: left > 0, onclick: () => saveReport({ submit: true }) }, left ? `제출하기 (${left}개 남음)` : '제출하기'),
    sent && h('p', { class: 'hint' }, closed ? '제출했어요. 체험이 끝나서 더 고칠 수 없어요.' : '제출했어요. 체험이 끝나기 전까지는 고칠 수 있어요.'));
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
