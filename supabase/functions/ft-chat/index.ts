import { admin, AppError, serve, verifyStudent } from '../_shared/common.ts';

const PER_MINUTE = 6; // 학생 1명당 분당 질문 수

// 학생 화면: 공지(전체) + 내 문의·선생님 답장을 돌려준다. text가 있으면 질문을 먼저 저장한다.
serve(async (b) => {
  const st = await verifyStudent(b);

  if (typeof b.text === 'string') {
    const body = b.text.trim().slice(0, 300);
    if (!body) throw new AppError(400, '내용을 써줘.');
    const { data: trip } = await admin.from('ft_trips').select('is_open').eq('id', st.trip_id).single();
    if (!trip!.is_open) throw new AppError(403, '체험이 끝나서 더 보낼 수 없어요.');
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await admin.from('ft_messages').select('id', { count: 'exact', head: true })
      .eq('student_id', st.id).eq('sender', 'student').gte('created_at', since);
    if ((count ?? 0) >= PER_MINUTE) throw new AppError(429, '잠깐만! 조금 있다가 다시 보내줘.');
    const { error } = await admin.from('ft_messages').insert({ trip_id: st.trip_id, student_id: st.id, sender: 'student', kind: 'chat', body, to_teacher: typeof b.to === 'string' && b.to.trim() ? b.to.trim().slice(0, 20) : null });
    if (error) throw error;
  }

  const { data } = await admin.from('ft_messages').select('id, sender, sender_name, to_teacher, kind, body, created_at')
    .eq('trip_id', st.trip_id).or(`student_id.is.null,student_id.eq.${st.id}`)
    .order('created_at', { ascending: false }).limit(60);
  return { messages: (data ?? []).reverse() };
});
