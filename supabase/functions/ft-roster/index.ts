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
  return { trip, checkpoint };
});
