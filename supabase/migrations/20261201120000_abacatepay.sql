-- =============================================================================
-- Troca do Stripe pela AbacatePay.
--
-- As colunas ganham nomes que não dependem do gateway (gateway_*): a próxima
-- troca, se houver, não precisa mexer no banco. A função registrar_pagamento
-- continua recebendo uma AÇÃO simples (o servidor traduz o aviso em
-- src/lib/pagamento-abacate.ts) e só passa a usar as colunas novas.
-- =============================================================================

-- Pendentes do teste com o Stripe (antes do lançamento): não valem mais.
delete from public.assinaturas where status = 'pendente';

alter table public.assinaturas rename column stripe_cliente_id to gateway_cliente_id;
alter table public.assinaturas rename column stripe_assinatura_id to gateway_assinatura_id;

-- Empresas: o cliente e o último checkout (cobrança) na AbacatePay.
alter table public.organizacoes rename column stripe_cliente_id to gateway_cliente_id;
alter table public.organizacoes rename column stripe_fatura_id to gateway_fatura_id;
-- Faturas do Stripe (testes antes do lançamento) não existem na AbacatePay.
update public.organizacoes set gateway_cliente_id = null, gateway_fatura_id = null, fatura_url = null where status = 'proposta';

-- -----------------------------------------------------------------------------
-- Dados para a nota fiscal do aluno (tomador): CPF/CNPJ e endereço com CEP.
-- O aluno informa no /assinar, antes do pagamento. Só o servidor (chave
-- secreta) lê e grava: nenhuma policy, nenhum grant.
-- -----------------------------------------------------------------------------
create table public.dados_fiscais (
  usuario_id uuid primary key references auth.users (id) on delete cascade,
  nome text not null check (char_length(nome) between 2 and 160),
  documento text not null check (documento ~ '^([0-9]{11}|[0-9]{14})$'),
  cep text not null check (cep ~ '^[0-9]{8}$'),
  logradouro text not null check (char_length(logradouro) between 2 and 200),
  numero text not null check (char_length(numero) between 1 and 20),
  complemento text check (char_length(complemento) <= 100),
  bairro text not null check (char_length(bairro) between 2 and 100),
  cidade text not null check (char_length(cidade) between 2 and 100),
  uf text not null check (uf ~ '^[A-Z]{2}$'),
  atualizado_em timestamptz not null default now()
);
alter table public.dados_fiscais enable row level security;
revoke all on public.dados_fiscais from public, anon, authenticated;

create or replace function public.registrar_pagamento(
  p_evento_id text,
  p_tipo text,
  p_payload jsonb,
  p_acao text,                     -- liberar | atrasar | cancelar_renovacao | reativar | revogar | ignorar
  p_cliente text default null,     -- id do cliente no gateway (AbacatePay: cust_...)
  p_usuario uuid default null,     -- quando o aviso traz o aluno (metadata gravado no checkout)
  p_plano text default null,       -- mensal | anual (só em "liberar")
  p_acesso_ate timestamptz default null,
  p_assinatura text default null   -- id da assinatura no gateway (AbacatePay: subs_...)
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid;
begin
  if p_evento_id is null or p_tipo is null or p_acao is null then
    raise exception 'aviso sem id, tipo ou ação';
  end if;

  -- 1. Idempotência: o mesmo aviso nunca é aplicado duas vezes.
  insert into public.eventos_pagamento (id, tipo, payload) values (p_evento_id, p_tipo, p_payload)
    on conflict (id) do nothing;
  if exists (select 1 from public.eventos_pagamento where id = p_evento_id and processado_em is not null) then
    return 'repetido';
  end if;
  if p_acao = 'ignorar' then
    update public.eventos_pagamento set processado_em = now() where id = p_evento_id;
    return 'ignorado';
  end if;

  -- 2. De quem é: o aluno do aviso ou, se não vier, o dono do cliente no gateway.
  v_usuario := coalesce(p_usuario, (select usuario_id from public.assinaturas where gateway_cliente_id = p_cliente));
  if v_usuario is null or not exists (select 1 from auth.users where id = v_usuario) then
    update public.eventos_pagamento set processado_em = now(), erro = 'aluno não encontrado' where id = p_evento_id;
    return 'desconhecido';
  end if;
  perform 1 from public.assinaturas where usuario_id = v_usuario for update;

  -- 3. A ação.
  if p_acao = 'liberar' then
    if p_acesso_ate is null then raise exception 'liberar sem data'; end if;
    insert into public.assinaturas as a (usuario_id, plano, status, acesso_ate, gateway_cliente_id, gateway_assinatura_id)
      values (v_usuario, coalesce(p_plano, 'mensal'), 'ativa', p_acesso_ate, p_cliente, p_assinatura)
    on conflict (usuario_id) do update set
      plano = coalesce(p_plano, a.plano),
      status = 'ativa',
      -- greatest: aviso repetido ou fora de ordem nunca encurta o acesso.
      acesso_ate = greatest(coalesce(a.acesso_ate, excluded.acesso_ate), excluded.acesso_ate),
      gateway_cliente_id = coalesce(a.gateway_cliente_id, excluded.gateway_cliente_id),
      gateway_assinatura_id = coalesce(excluded.gateway_assinatura_id, a.gateway_assinatura_id),
      fatura_url = null,
      atualizado_em = now();
  elsif p_acao = 'atrasar' then
    update public.assinaturas set status = 'atrasada', atualizado_em = now()
      where usuario_id = v_usuario and status <> 'cancelada';
  elsif p_acao = 'cancelar_renovacao' then
    -- O período já pago continua valendo até acesso_ate.
    update public.assinaturas set status = 'cancelada', atualizado_em = now() where usuario_id = v_usuario;
  elsif p_acao = 'reativar' then
    update public.assinaturas set status = 'ativa', atualizado_em = now()
      where usuario_id = v_usuario and status = 'cancelada' and acesso_ate > now();
  elsif p_acao = 'revogar' then
    -- Reembolso (garantia de 7 dias) ou disputa: acesso termina agora.
    update public.assinaturas
      set status = 'cancelada', acesso_ate = least(coalesce(acesso_ate, now()), now()), atualizado_em = now()
      where usuario_id = v_usuario;
  else
    raise exception 'ação desconhecida: %', p_acao;
  end if;

  update public.eventos_pagamento set processado_em = now() where id = p_evento_id;
  return 'aplicado';
end;
$$;

revoke execute on function public.registrar_pagamento(text, text, jsonb, text, text, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.registrar_pagamento(text, text, jsonb, text, text, uuid, text, timestamptz, text) to service_role;

-- Empresas: a mesma função, com a coluna nova.
create or replace function public.registrar_pagamento_empresa(
  p_evento_id text,
  p_tipo text,
  p_payload jsonb,
  p_acao text,
  p_organizacao uuid default null,
  p_cliente text default null,
  p_fatura text default null,
  p_pago_em timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizacoes%rowtype;
  v_base timestamptz;
begin
  if p_evento_id is null or p_tipo is null or p_acao not in ('liberar', 'cancelar') then
    raise exception 'aviso sem id, tipo ou ação válida';
  end if;

  if p_acao = 'cancelar' then
    select * into v_org from public.organizacoes
      where (p_organizacao is not null and id = p_organizacao) or (p_cliente is not null and gateway_cliente_id = p_cliente)
      limit 1 for update;
    if not found then return 'nao_empresa'; end if;
  end if;

  insert into public.eventos_pagamento (id, tipo, payload) values (p_evento_id, p_tipo, p_payload)
    on conflict (id) do nothing;
  if exists (select 1 from public.eventos_pagamento where id = p_evento_id and processado_em is not null) then
    return 'repetido';
  end if;

  if p_acao = 'liberar' then
    if p_organizacao is null or p_fatura is null or p_pago_em is null then raise exception 'liberar sem organização, fatura ou data'; end if;
    select * into v_org from public.organizacoes where id = p_organizacao for update;
    if not found then
      update public.eventos_pagamento set processado_em = now(), erro = 'organização não encontrada' where id = p_evento_id;
      return 'desconhecido';
    end if;
    if v_org.ultima_fatura_paga = p_fatura then
      update public.eventos_pagamento set processado_em = now() where id = p_evento_id;
      return 'repetido';
    end if;
    v_base := case
      when v_org.status = 'ativa' and v_org.acesso_ate > p_pago_em then v_org.acesso_ate - interval '3 days'
      else p_pago_em
    end;
    update public.organizacoes set
      status = 'ativa',
      acesso_ate = greatest(v_base, p_pago_em) + interval '12 months' + interval '3 days',
      ultima_fatura_paga = p_fatura,
      gateway_cliente_id = coalesce(gateway_cliente_id, p_cliente),
      fatura_url = null,
      atualizado_em = now()
      where id = v_org.id;
  else
    update public.organizacoes set
      status = 'cancelada',
      acesso_ate = least(coalesce(acesso_ate, now()), now()),
      atualizado_em = now()
      where id = v_org.id;
  end if;

  update public.eventos_pagamento set processado_em = now() where id = p_evento_id;
  return 'aplicado';
end;
$$;

revoke execute on function public.registrar_pagamento_empresa(text, text, jsonb, text, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.registrar_pagamento_empresa(text, text, jsonb, text, uuid, text, text, timestamptz) to service_role;
