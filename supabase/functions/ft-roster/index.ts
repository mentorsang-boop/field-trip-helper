import { admin, AppError, serve } from '../_shared/common.ts';

// 학생 첫 화면용: 체험 정보와 체크포인트만. 학생 명단은 내려보내지 않는다.
serve(async ({ trip_id, cp_id }) => {
  const { data: trip } = await admin.from('ft_trips').select('title, place, is_open').eq('id', trip_id).maybeSingle();
  if (!trip) throw new AppError(404, '체험학습을 찾을 수 없어요. QR을 다시 찍어줘.');

  let checkpoint = null;
  if (cp_id) {
    const { data } = await admin.from('ft_checkpoints').select('name, is_active')
      .eq('id', cp_id).eq('trip_id', trip_id).maybeSingle();
    checkpoint = data;
  }
  // 드래그 선택용: 반 목록과 그 반의 마지막 번호만 (학생 이름은 보내지 않음)
  const { data: st } = await admin.from('ft_students').select('class_no, number').eq('trip_id', trip_id);
  const last = new Map<string, number>();
  for (const s of st ?? []) if (s.number != null) last.set(s.class_no, Math.max(last.get(s.class_no) ?? 0, s.number));
  const classes = [...last].map(([class_no, max]) => ({ class_no, max }))
    .sort((a, b) => a.class_no.localeCompare(b.class_no, 'ko', { numeric: true }));
  return { trip, checkpoint, classes };
});
