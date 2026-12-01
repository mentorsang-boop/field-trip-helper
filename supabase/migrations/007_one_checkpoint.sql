-- v1.0.0-rc5 : 출결은 '현장 도착' 하나만 사용 (새 체험은 하나만 만들고, 기존 체험의 '출발'·'해산'은 삭제)
create or replace function ft_on_trip_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into ft_trip_secrets (trip_id) values (new.id);
  insert into ft_checkpoints (trip_id, name, sort) values (new.id, '현장 도착', 1);
  insert into ft_missions (trip_id, sort, emoji, title, guide, report_section) values
    (new.id, 1, '📍', '도착한 곳', '도착해서 처음 본 장소를 찍어요', '장소 소개'),
    (new.id, 2, '🔧', '일하는 모습', '장비, 작업 과정, 일하는 사람을 찍어요', '활동 내용'),
    (new.id, 3, '⭐', '기억에 남는 장면', '오늘 가장 인상 깊은 순간', '느낀 점'),
    (new.id, 4, '🙋', '직접 해본 것', '내가 직접 만져보거나 해본 것을 찍어요', '체험 활동');
  return new;
end $$;

delete from ft_checkpoints where name in ('출발', '해산');
