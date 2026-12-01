-- v1.0.0-rc8 : 출발 전 결석 입력. 결석한 학생은 이 체험의 접속·제출·보고서 대상에서 빠진다
alter table ft_students add column absent boolean not null default false;
