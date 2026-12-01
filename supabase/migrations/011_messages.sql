-- v1.0.0-rc8 : 교사 공지(전체)와 학생 문의·교사 답장(1:1)
create table ft_messages (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references ft_trips(id) on delete cascade,
  student_id uuid references ft_students(id) on delete cascade, -- 공지는 null(전체)
  sender text not null check (sender in ('teacher', 'student')),
  kind text not null check (kind in ('notice', 'chat')),
  sender_name text check (char_length(sender_name) <= 20), -- 교사가 이름표를 붙여 보낼 때(예: 김선생님)
  to_teacher text check (char_length(to_teacher) <= 20), -- 학생이 질문을 보낼 선생님 이름(비우면 아무 선생님)
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index on ft_messages (trip_id, created_at);
create index on ft_messages (student_id, created_at);

alter table ft_messages enable row level security;
revoke all on ft_messages from anon;
create policy teacher_all on ft_messages for all to authenticated
  using (exists (select 1 from ft_trips t where t.id = ft_messages.trip_id and t.created_by = auth.uid()))
  with check (exists (select 1 from ft_trips t where t.id = ft_messages.trip_id and t.created_by = auth.uid()));
