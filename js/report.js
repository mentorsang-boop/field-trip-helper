import { h, sb } from './sb.js';

// report.html?student=ID (한 명) 또는 report.html?trip=ID (전체, 학생마다 페이지 나눔)
const p = new URLSearchParams(location.search);
const pages = document.getElementById('pages');
const info = document.getElementById('info');
document.getElementById('print').onclick = () => window.print();

const SECTIONS = [['activity', '활동 내용'], ['learned', '알게 된 점'], ['feeling', '느낀 점'], ['career', '진로와 연결']];
const msg = (t) => { info.textContent = ''; pages.replaceChildren(h('div', { class: 'msg' }, t)); };

async function main() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return msg('교사 화면(teacher.html)에서 로그인한 뒤 다시 열어주세요.');

  let q = sb.from('ft_students').select('id, class_no, number, name, absent, trips:ft_trips(title, place)').eq('absent', false);
  q = p.get('student') ? q.eq('id', p.get('student')) : q.eq('trip_id', p.get('trip')).order('class_no').order('number');
  const { data: students } = await q;
  if (!students?.length) return msg('학생을 찾을 수 없어요.');

  const ids = students.map((s) => s.id);
  const [{ data: reports }, { data: photos }] = await Promise.all([
    sb.from('ft_reports').select('student_id, content, status').in('student_id', ids),
    sb.from('ft_photos').select('id, student_id, storage_path, created_at, missions:ft_missions(sort, title)').in('student_id', ids).order('created_at'),
  ]);

  const urls = {};
  const paths = (photos ?? []).map((x) => x.storage_path);
  for (let i = 0; i < paths.length; i += 100) {
    const { data } = await sb.storage.from('ft-photos').createSignedUrls(paths.slice(i, i + 100), 3600);
    data?.forEach((d) => { if (d.signedUrl) urls[d.path] = d.signedUrl; });
  }

  const withReport = students.filter((s) => reports?.some((r) => r.student_id === s.id));
  if (!withReport.length) return msg('아직 만들어진 보고서가 없어요.');
  pages.replaceChildren(...withReport.map((s) => page(s, reports.find((r) => r.student_id === s.id), photos ?? [], urls)));
  await Promise.all([...pages.querySelectorAll('img[data-src]')].map(shrink)); // 사진을 작게 줄여 넣어 PDF가 가볍게
  pages.querySelectorAll('.page').forEach(fit);
  info.textContent = `${withReport.length}명 · 사진 ${(bytes / 1024).toFixed(0)}KB` + (students.length > withReport.length ? ` (보고서 없는 ${students.length - withReport.length}명 제외)` : '');
}

// 사진은 긴 변 720px, JPEG 72% 로 줄여서 쓴다 (원본 1MB급 → 약 60KB). 학생 1명 보고서가 3MB를 넘지 않도록 사진 4장으로 제한
let bytes = 0;
async function shrink(img) {
  try {
    const blob = await (await fetch(img.dataset.src)).blob();
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const out = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.72));
    bytes += out.size;
    img.src = URL.createObjectURL(out);
  } catch { img.src = img.dataset.src; } // 줄이지 못하면 원본이라도 보여줌
}

// 한 장(A4)에 들어갈 때까지 글자·사진 크기를 조금씩 줄인다
function fit(el) {
  for (let s = 1; s >= 0.5; s -= 0.04) {
    el.style.setProperty('--s', s.toFixed(2));
    if (el.scrollHeight <= el.clientHeight) return;
  }
}

function page(s, r, photos, urls) {
  const c = r.content ?? {};
  // 미션마다 첫 사진 1장씩, 최대 4장
  const seen = new Set();
  const picks = photos.filter((x) => x.student_id === s.id)
    .sort((a, b) => (a.missions?.sort ?? 0) - (b.missions?.sort ?? 0))
    .filter((x) => !seen.has(x.missions?.sort) && seen.add(x.missions?.sort))
    .slice(0, 4);

  return h('section', { class: 'page' },
    h('h1', {}, '현장체험학습 결과보고서'),
    h('table', { class: 'meta' },
      h('tr', {}, h('th', {}, '학생'), h('td', {}, `${s.class_no} ${s.number ?? ''}번 ${s.name}`), h('th', {}, '제출'), h('td', {}, r.status === 'submitted' ? '제출함' : '작성 중')),
      h('tr', {}, h('th', {}, '체험명'), h('td', { colspan: 3 }, s.trips?.title ?? '')),
      h('tr', {}, h('th', {}, '개요'), h('td', { colspan: 3 }, h('p', {}, c.overview ?? '')))),
    SECTIONS.map(([k, label]) => [h('h2', {}, label), c[k] ? h('p', {}, c[k]) : h('p', { class: 'empty' }, '(내용 없음)')]),
    picks.length ? h('div', { class: 'photos' }, picks.map((x) =>
      h('figure', {}, h('img', { 'data-src': urls[x.storage_path], alt: x.missions?.title ?? '사진' }),
        h('figcaption', {}, c.photo_captions?.[x.id] || x.missions?.title || '')))) : null);
}

main().catch((e) => msg('불러오지 못했어요: ' + e.message));
