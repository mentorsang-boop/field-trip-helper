import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import { askClaude } from '../_shared/claude.ts';
import { admin, AppError, serve, verifyStudent } from '../_shared/common.ts';

const MAX_AI = 4;        // AI가 사진을 보고 묻는 질문 수 (인터뷰는 학생당 마지막에 한 번)
const MAX_IMAGES = 4;    // AI에 보내는 사진 수 (미션마다 첫 사진)
const PER_MINUTE = 10;   // 학생 1명당 분당 AI 호출
const FINAL = [
  { question: '오늘 체험한 일을 직업으로 하면 어떨 것 같아?', choices: ['해보고 싶다', '조금 관심 생겼다', '나랑은 안 맞다', '잘 모르겠다'] },
  { question: '오늘 새로 알게 된 거 하나만 말해줘', choices: [] },
];

const SYSTEM = `너는 특성화고 학생의 현장체험학습 결과보고서를 돕는 친근한 인터뷰어다.
학생이 체험하면서 올린 사진들과 미션 정보를 보고, 마지막에 보고서에 쓸 내용을 끌어내는 질문을 한 번에 하나만 한다.

규칙:
- 반말로, 친근하고 짧게 묻는다(질문은 40자 이내).
- 사진에 실제로 보이는 것을 구체적으로 짚어 묻는다. 어느 사진(미션)인지 말해 준다. (예: "'일하는 모습' 사진에 큰 오븐이 보이네! 이건 뭐 하는 기계였어?")
- 질문마다 다른 사진을 고르거나 사진 전체를 아우르는 질문을 한다. 같은 사진만 계속 묻지 않는다.
- 학생이 한 단어로만 답해도 칭찬하고 넘어간다. 다그치거나 길게 쓰라고 하지 않는다.
- 선택지(choices)는 학생이 고르기 쉬운 짧은 표현 2~4개로 만든다. 사진과 미션에 맞게 만든다.
- 사진에서 확실하지 않은 것은 단정하지 말고 "~같은데 맞아?"처럼 묻는다.
- 사람 얼굴, 외모, 신체에 대해 평가하는 질문은 하지 않는다.
- 이미 ${MAX_AI}번 물었거나 보고서에 쓸 내용이 충분하면 done을 true로 한다.
- 반드시 JSON만 출력한다: {"question": string, "choices": string[], "done": boolean}`;

type Row = { id: string; turn: number; kind: string; question: string; choices: string[] | null; answer: string | null };

// 입력: ids + 선택적으로 { interview_id, answer }. 답이 있으면 저장하고 다음 질문을 돌려준다.
// 순서: AI 질문(사진이 있을 때만, 최대 MAX_AI개) → 마무리 질문 2개
serve(async (b) => {
  const st = await verifyStudent(b);
  const { data: trip } = await admin.from('ft_trips').select('is_open').eq('id', st.trip_id).single();
  if (!trip!.is_open) throw new AppError(403, '체험이 끝나서 인터뷰를 할 수 없어요.');

  if (b.interview_id && typeof b.answer === 'string') {
    await admin.from('ft_interview').update({ answer: b.answer.trim().slice(0, 500) || '모르겠어요' })
      .eq('id', b.interview_id).eq('student_id', st.id).is('answer', null);
  }
  return nextTurn(st.id);
});

const pack = (list: Row[], done: boolean, item: Row | null = null) => ({
  done,
  item: item && { id: item.id, turn: item.turn, question: item.question, choices: item.choices ?? [] },
  history: list.filter((r) => r.answer != null).map((r) => ({ question: r.question, answer: r.answer })),
});

async function insert(row: Record<string, unknown>) {
  const { data, error } = await admin.from('ft_interview').insert(row).select('id, turn, kind, question, choices, answer').single();
  if (error) throw error;
  return data as Row;
}

async function nextTurn(studentId: string) {
  const { data } = await admin.from('ft_interview').select('id, turn, kind, question, choices, answer').eq('student_id', studentId).order('turn');
  const list = (data ?? []) as Row[];
  const open = list.find((r) => r.answer == null);
  if (open) return pack(list, false, open);

  const finals = list.filter((r) => r.kind === 'final');
  if (finals.length >= FINAL.length) return pack(list, true);

  // 마무리 질문이 시작되기 전까지는 AI 질문
  if (finals.length === 0 && list.length < MAX_AI) {
    // AI가 안 되면(키 없음·점검 등) 오류를 보이지 않고 바로 마무리 질문으로 넘어간다
    const q = await askAi(studentId, list).catch((e) => { console.error('AI 질문 실패', e); return null; });
    if (q) return pack(list, false, await insert({ student_id: studentId, kind: 'ai', turn: list.length + 1, ...q }));
  }
  const f = FINAL[finals.length];
  return pack(list, false, await insert({ student_id: studentId, kind: 'final', turn: list.length + 1, ...f }));
}

// 사진이 없거나 AI가 충분하다고 하면 null (→ 마무리 질문으로)
async function askAi(studentId: string, list: Row[]) {
  const { data: photos } = await admin.from('ft_photos')
    .select('id, storage_path, missions:ft_missions(sort, title, guide)').eq('student_id', studentId).order('created_at');
  const seen = new Set<number>();
  const picks = (photos ?? []).filter((p: any) => {
    const k = p.missions?.sort;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a: any, b: any) => (a.missions?.sort ?? 0) - (b.missions?.sort ?? 0)).slice(0, MAX_IMAGES);
  if (!picks.length) return null;

  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await admin.from('ft_interview').select('id', { count: 'exact', head: true })
    .eq('student_id', studentId).gte('created_at', since);
  if ((count ?? 0) >= PER_MINUTE) throw new AppError(429, '잠깐만! 조금 있다가 다시 눌러줘.');

  const content: unknown[] = [];
  for (const [i, p] of picks.entries() as Iterable<[number, any]>) {
    const { data: file } = await admin.storage.from('ft-photos').download(p.storage_path);
    if (!file) continue;
    content.push({ type: 'text', text: `사진 ${i + 1}: 미션 '${p.missions.title}' (${p.missions.guide ?? ''})` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: encodeBase64(new Uint8Array(await file.arrayBuffer())) } });
  }
  if (!content.length) return null;

  const history = list.map((r, i) => `${i + 1}. 질문: ${r.question}\n   답: ${r.answer}`).join('\n') || '(아직 없음)';
  content.push({ type: 'text', text: `지금까지 ${list.length}번 물었다. 최대 ${MAX_AI}번.\n\n지금까지 문답:\n${history}\n\n다음 질문 1개를 JSON으로.` });
  const out = await askClaude(SYSTEM, content);

  const question = typeof out.question === 'string' ? out.question.trim().slice(0, 80) : '';
  if ((out.done && list.length > 0) || !question) return null;
  const choices = Array.isArray(out.choices) ? out.choices.filter((c: unknown) => typeof c === 'string').slice(0, 4) : [];
  return { question, choices };
}
