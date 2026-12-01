-- v1.0.0-rc5 : 인터뷰를 사진별이 아니라 마지막에 한 번 (AI 질문 'ai' + 마무리 질문 'final')
alter table ft_interview add column kind text not null default 'ai' check (kind in ('ai', 'final'));
-- 예전에 사진과 상관없이 저장된 마무리 질문은 'final'로
update ft_interview set kind = 'final' where photo_id is null;
