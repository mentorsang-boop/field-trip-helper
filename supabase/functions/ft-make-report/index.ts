import { askClaude } from '../_shared/claude.ts';
import { admin, AppError, serve, verifyStudent } from '../_shared/common.ts';

const PER_DAY = 5;
const DONT_KNOW = ['모르겠어요', '잘 모르겠다', '모르겠다'];

const SYSTEM = `너는 특성화고 학생의 현장체험학습 결과보고서를 대신 정리해 주는 도우미다.
아래 학생이 메모와 인터뷰 문답만 근거로 보고서를 작성한다.

규칙:
- 학생이 말하지 않은 사실, 숫자, 감정은 절대 지어내지 않는다. 느낀 점·문답에 없으면 그 내용은 쓰지 않는다.
- 학생 메모는 뜻을 바꾸지 말고 알맞은 문단(활동 내용·알게 된 점·느낀 점·진로)에 나누어 최대한 살린다.
- "모르겠어요" 답변은 보고서에 넣지 않는다.
- 고등학생이 직접 쓴 것처럼 자연스럽고 쉬운 문장으로 쓴다. 과하게 어른스럽거나 꾸민 표현은 쓰지 않는다.
- 문장은 "~했다", "~였다" 체로 쓴다.
- 각 항목은 2~4문장으로 쓴다. 내용이 부족하면 1문장이어도 된다.
- 반드시 JSON만 출력한다:
  {"activity": string, "learned": string, "feeling": string, "career": string}`;

const fmt = (iso: string | null, opt: Intl.DateTimeFormatOptions) =>
  iso ? new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, ...opt }) : '';

// 문답(텍스트만, 실명 없음)으로 보고서 초안 생성 → reports 저장
serve(async (b) => {
  const st = await verifyStudent(b);
  const { data: trip } = await admin.from('ft_trips').select('title, place, starts_at, ends_at, is_open').eq('id', st.trip_id).single();
  if (!trip!.is_open) throw new AppError(403, '체험이 끝나서 보고서를 새로 만들 수 없어요.');

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const { data: old } = await admin.from('ft_reports').select('gen_count, gen_day').eq('student_id', st.id).maybeSingle();
  const used = old?.gen_day === today ? old.gen_count : 0;
  if (used >= PER_DAY) throw new AppError(429, `보고서는 하루 ${PER_DAY}번까지 만들 수 있어요. 지금 보고서를 고쳐서 써줘.`);

  const { data: qa } = await admin.from('ft_interview').select('kind, question, answer')
    .eq('student_id', st.id).not('answer', 'is', null).order('turn');
  const useful = (qa ?? []).filter((r: any) => !DONT_KNOW.includes(r.answer.trim()));

  // 학생이 미션마다 직접 쓴 느낀 점 (AI 없이도 보고서의 뼈대가 된다)
  const [{ data: ms }, { data: rf }] = await Promise.all([
    admin.from('ft_missions').select('id, sort, title').eq('trip_id', st.trip_id).order('sort'),
    admin.from('ft_reflections').select('mission_id, text').eq('student_id', st.id),
  ]);
  // 미션 순서대로, 마지막에 자유 메모 (title 이 빈 문자열이면 자유 메모)
  const reflections = [
    ...(ms ?? []).map((m: any) => ({ title: m.title, text: (rf ?? []).find((r: any) => r.mission_id === m.id)?.text ?? '' })),
    { title: '', text: (rf ?? []).find((r: any) => r.mission_id == null)?.text ?? '' },
  ].filter((r) => r.text);
  const tag = (r: { title: string; text: string }) => (r.title ? `[${r.title}] ${r.text}` : r.text);

  // AI는 문장을 다듬는 보조일 뿐: 실패하거나 키가 없어도 보고서는 만들어진다
  let out: any = {};
  if (useful.length || reflections.length) {
    const text = `[체험] ${trip!.title} / 장소: ${trip!.place ?? ''}\n\n[학생 메모]\n` +
      (reflections.map((r) => `- ${tag(r)}`).join('\n') || '(없음)') +
      `\n\n[인터뷰 문답]\n` + (useful.map((r: any) => `- 질문: ${r.question} / 답: ${r.answer}`).join('\n') || '(없음)');
    try { out = await askClaude(SYSTEM, [{ type: 'text', text }], 1500); } catch (e) { console.error('AI 보고서 실패, 직접 쓴 글로 대체', e); }
  }
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  // AI 없이 만드는 기본 문단: 학생이 쓴 글을 그대로 모은다
  const final = (qa ?? []).filter((r: any) => r.kind === 'final' && !DONT_KNOW.includes(r.answer.trim()));
  const base = {
    activity: reflections.map(tag).join('\n'), // AI 없이는 학생 메모를 그대로 활동 내용에 모은다
    learned: str(final[1]?.answer) ? `오늘 새로 알게 된 점은 ${str(final[1].answer)}` : '',
    feeling: '',
    career: str(final[0]?.answer) ? `이 일을 직업으로 하는 것에 대해 '${str(final[0].answer)}'라고 생각했다.` : '',
  };

  const date = fmt(trip!.starts_at, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const end = fmt(trip!.ends_at, { hour: '2-digit', minute: '2-digit' });
  const content = {
    overview: `일시: ${date}${end ? ' ~ ' + end : ''}\n장소: ${trip!.place ?? ''}`,
    activity: str(out.activity) || base.activity, learned: str(out.learned) || base.learned,
    feeling: str(out.feeling) || base.feeling, career: str(out.career) || base.career,
    reflections,
    photo_captions: {},
    confirmed: {},
  };

  const now = new Date().toISOString();
  const { error } = await admin.from('ft_reports').upsert({
    student_id: st.id, content, status: 'draft', updated_at: now, submitted_at: null, gen_count: used + 1, gen_day: today,
  }, { onConflict: 'student_id' });
  if (error) throw error;
  return { content, status: 'draft' };
});
