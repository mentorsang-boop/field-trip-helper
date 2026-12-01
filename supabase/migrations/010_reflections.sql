-- v1.0.0-rc7 : 미션마다 학생이 직접 쓰는 느낀 점 (AI 없이도 보고서가 만들어지도록)
create table ft_reflections (
  student_id uuid not null references ft_students(id) on delete cascade,
  mission_id uuid not null references ft_missions(id) on delete cascade,
  text text not null,
  updated_at timestamptz not null default now(),
  primary key (student_id, mission_id)
);
alter table ft_reflections enable row level security;
revoke all on ft_reflections from anon;
create policy teacher_read on ft_reflections for select to authenticated
  using (exists (select 1 from ft_students s join ft_trips t on t.id = s.trip_id
                 where s.id = ft_reflections.student_id and t.created_by = auth.uid()));
