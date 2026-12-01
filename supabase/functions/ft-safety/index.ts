import { admin, serve, verifyStudent } from '../_shared/common.ts';

// 안전교육 동의: 동의한 시각을 한 번만 기록한다
serve(async (b) => {
  const st = await verifyStudent(b);
  await admin.from('ft_students').update({ safety_at: new Date().toISOString() }).eq('id', st.id).is('safety_at', null);
  const { data } = await admin.from('ft_students').select('safety_at').eq('id', st.id).single();
  return { safety_at: data!.safety_at };
});
