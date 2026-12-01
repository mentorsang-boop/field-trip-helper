-- v1.0.0-rc9 : 학생이 QR로 들어오면 안전교육을 읽고 동의해야 진행 (동의 시각 기록)
alter table ft_students add column safety_at timestamptz;
