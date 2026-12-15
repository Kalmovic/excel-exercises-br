-- Em que Asaas a nota foi emitida (sandbox ou produção). Minha conta mostra só as
-- notas do ambiente atual: uma nota do sandbox não existe no Asaas de produção
-- (e o "Baixar PDF" dela dava erro).
alter table public.notas_fiscais add column producao boolean not null default false;
-- Até aqui só houve notas de teste (sandbox): o default false já as descreve.
