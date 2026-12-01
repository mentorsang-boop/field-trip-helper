import { admin, AppError, serve } from '../_shared/common.ts';

const TAKEN = '이미 다른 폰에서 등록된 학번이에요. 선생님께 말해주세요.';
const NOT_FOUND = '명단에서 찾을 수 없어요. 반·번호와 이름을 다시 확인해 줘. 계속 안 되면 선생님께 말해줘.';

const norm = (v: unknown) => String(v ?? '').normalize('NFC').replace(/\s+/g, '');

// 명단의 반·번호로 학번을 만든다: '3-2' 반 1번 → 30201
function hakbunOf(classNo: string, number: number | null) {
  const m = /^(\d+)\D+(\d+)$/.exec(String(classNo).trim());
  if (!m || number == null) return null;
  return m[1] + m[2].padStart(2, '0') + String(number).padStart(2, '0');
}

// 학생이 입력한 학번(5자리 30201, 4자리 3101도 허용)을 5자리로 맞춘다
function normHakbun(input: unknown) {
  let d = String(input ?? '').replace(/\D/g, '');
  if (d.length === 4) d = d[0] + '0' + d.slice(1);
  return d;
}

// 학번+이름이 명단과 맞는 학생만 이 폰에 묶는다 (한 학생 = 한 기기, 한 기기 = 한 학생)
serve(async ({ action, student_id, trip_id, hakbun, class_no, number, name, device_id }) => {
  // 로그아웃: 이 폰에 묶인 등록을 푼다 (다른 학생이 이 폰을 쓰거나, 이 학생이 다른 폰으로 들어올 수 있게)
  if (action === 'logout') {
    if (!trip_id || !student_id || !device_id) throw new AppError(400, '정보가 부족해요. 다시 눌러줘.');
    await admin.from('ft_students').update({ device_id: null }).eq('id', student_id).eq('trip_id', trip_id).eq('device_id', device_id);
    return { ok: true };
  }
  if (!trip_id || !name || !device_id || (!hakbun && !(class_no && number))) throw new AppError(400, '학번과 이름을 모두 골라 줘.');

  const { data: list } = await admin.from('ft_students').select('id, class_no, number, name, device_id, absent').eq('trip_id', trip_id);
  const want = normHakbun(hakbun);
  const n = Number(number);
  // 드래그로 고른 반·번호를 우선, 없으면 입력한 학번으로 대조
  const s = (list ?? []).find((x) => norm(x.name) === norm(name) &&
    (class_no ? x.class_no === String(class_no) && x.number === n : hakbunOf(x.class_no, x.number) === want));
  if (!s) throw new AppError(404, NOT_FOUND);
  if (s.absent) throw new AppError(403, '오늘 체험 참여 명단에 없어요. 선생님께 말해줘.');

  const done = { ok: true, student_id: s.id, name: s.name, class_no: s.class_no };
  if (s.device_id === device_id) return done;
  if (s.device_id) throw new AppError(409, TAKEN);

  const other = (list ?? []).find((x) => x.device_id === device_id);
  if (other) throw new AppError(409, `이 폰은 이미 ${other.class_no} ${other.name} 학생으로 등록돼 있어요. 선생님께 말해주세요.`);

  // device_id가 비어 있을 때만 묶는다 (두 폰이 동시에 입력해도 하나만 성공)
  const { data: upd } = await admin.from('ft_students').update({ device_id })
    .eq('id', s.id).is('device_id', null).select('id');
  if (!upd?.length) throw new AppError(409, TAKEN);
  return done;
});
