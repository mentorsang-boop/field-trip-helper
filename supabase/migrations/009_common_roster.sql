-- v1.0.0-rc6 : 학생 명단을 체험과 따로(공통) 한 번만 올리고, 새 체험에는 자동으로 복사
create table ft_roster (
  id uuid primary key default gen_random_uuid(),
  class_no text not null,
  number int,
  name text not null,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index on ft_roster (created_by, class_no, name);

alter table ft_roster enable row level security;
create policy teacher_all on ft_roster for all to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
revoke all on ft_roster from anon;

-- 이미 체험에 들어 있는 명단을 공통 명단으로 옮긴다 (한 번만)
insert into ft_roster (class_no, number, name, created_by)
select distinct on (t.created_by, s.class_no, s.name) s.class_no, s.number, s.name, t.created_by
from ft_students s join ft_trips t on t.id = s.trip_id
on conflict do nothing;
