import { admin, AppError, serve, verifyStudent } from '../_shared/common.ts';

// 메모 저장 (학생이 직접 쓴 글, AI 사용 없음). mission_id 가 없으면 자유 메모. 빈 글이면 지운다.
serve(async (b) => {
  const st = await verifyStudent(b);
  const { data: trip } = await admin.from('ft_trips').select('is_open').eq('id', st.trip_id).single();
  if (!trip!.is_open) throw new AppError(403, '체험이 끝나서 더 고칠 수 없어요.');

  let missionId: string | null = null;
  if (b.mission_id) {
    const { data: m } = await admin.from('ft_missions').select('id').eq('id', b.mission_id).eq('trip_id', st.trip_id).maybeSingle();
    if (!m) throw new AppError(404, '미션을 찾을 수 없어요.');
    missionId = m.id;
  }
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 2000) : '';

  const q = () => {
    const x = admin.from('ft_reflections');
    return { sel: x.select('id').eq('student_id', st.id), x };
  };
  const find = missionId ? q().sel.eq('mission_id', missionId) : q().sel.is('mission_id', null);
  const { data: old } = await find.maybeSingle();
  if (!text) {
    if (old) await admin.from('ft_reflections').delete().eq('id', old.id);
    return { text: '' };
  }
  const now = new Date().toISOString();
  const { error } = old
    ? await admin.from('ft_reflections').update({ text, updated_at: now }).eq('id', old.id)
    : await admin.from('ft_reflections').insert({ student_id: st.id, mission_id: missionId, text, updated_at: now });
  if (error) throw error;
  return { text };
});
