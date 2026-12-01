-- v1.0.0-rc8 : 새 체험에 기본 미션을 만들지 않음(교사가 직접 만듦). 메모는 미션 없이도 쓸 수 있는 자유 메모 지원
create or replace function ft_on_trip_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into ft_trip_secrets (trip_id) values (new.id);
  insert into ft_checkpoints (trip_id, name, sort) values (new.id, '현장 도착', 1);
  return new;
end $$;

-- 메모: mission_id 가 null 이면 그 학생의 자유 메모(학생당 1개)
alter table ft_reflections drop constraint ft_reflections_pkey;
alter table ft_reflections add column id uuid primary key default gen_random_uuid();
alter table ft_reflections alter column mission_id drop not null;
create unique index ft_reflections_mission on ft_reflections (student_id, mission_id) where mission_id is not null;
create unique index ft_reflections_free on ft_reflections (student_id) where mission_id is null;
