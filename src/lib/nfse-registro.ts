import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BuscarTomador, LinhaNota, RegistroNotas } from "@/lib/nfse";

/** A tabela notas_fiscais (com a chave secreta: o aluno não lê nem escreve). */
export function registroSupabase(admin: SupabaseClient): RegistroNotas {
  const tabela = () => admin.from("notas_fiscais");
  const falhou = (onde: string, erro: { message: string } | null) => {
    if (erro) throw new Error(`notas_fiscais (${onde}): ${erro.message}`);
  };
  return {
    async buscar(origem) {
      const { data, error } = await tabela().select("*").eq("origem", origem).maybeSingle<LinhaNota>();
      falhou("buscar", error);
      return data;
    },
    async salvar({ origem, ...campos }) {
      const agora = new Date().toISOString();
      // Linha nova (com valor e descrição) entra com insert; o resto é update pela origem.
      // Upsert parcial não serve: o Postgres confere os NOT NULL antes de ver o conflito.
      const { error } =
        campos.valor !== undefined
          ? await tabela().upsert({ origem, ...campos, atualizado_em: agora }, { onConflict: "origem", ignoreDuplicates: true })
          : await tabela().update({ ...campos, atualizado_em: agora }).eq("origem", origem);
      falhou("salvar", error);
    },
    async porPagamento(pagamento) {
      const { data, error } = await tabela().select("*").eq("pagamento", pagamento).order("criado_em", { ascending: false }).returns<LinhaNota[]>();
      falhou("porPagamento", error);
      return data ?? [];
    },
  };
}

type Endereco = { documento?: string; cnpj?: string; nome: string; cep: string; logradouro: string; numero: string; complemento: string | null; bairro: string };

/**
 * Tomador da nota a partir do nosso banco: o aluno (dados_fiscais, informados no
 * /assinar) ou a empresa (organizacoes, da proposta).
 */
export function tomadorDoBanco(admin: SupabaseClient): BuscarTomador {
  return async (p) => {
    const consulta = p.organizacao
      ? admin.from("organizacoes").select("nome, cnpj, cep, logradouro, numero, complemento, bairro, email_financeiro").eq("id", p.organizacao)
      : p.usuario
        ? admin.from("dados_fiscais").select("nome, documento, cep, logradouro, numero, complemento, bairro").eq("usuario_id", p.usuario)
        : null;
    if (!consulta) return null;
    const { data, error } = await consulta.maybeSingle<Endereco & { email_financeiro?: string }>();
    if (error) throw new Error(`tomador: ${error.message}`);
    if (!data) return null;
    let email = data.email_financeiro ?? null;
    if (!email && p.usuario) email = (await admin.auth.admin.getUserById(p.usuario)).data.user?.email ?? null;
    return {
      nome: data.nome,
      cpfCnpj: data.documento ?? data.cnpj ?? "",
      email,
      cep: data.cep,
      endereco: data.logradouro,
      numero: data.numero,
      complemento: data.complemento,
      bairro: data.bairro,
    };
  };
}
