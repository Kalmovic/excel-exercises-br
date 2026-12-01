import { NextResponse } from "next/server";
import { z } from "zod";
import { ehAdmin } from "@/lib/admin";
import { abacate, abacateConfigurado, abacateEmTeste, clienteAbacate, criarComProduto, produtoDoPlano, semEtapaDeEndereco } from "@/lib/abacatepay";
import { dadosFiscaisSchema, type DadosFiscais } from "@/lib/dados-fiscais";
import { PRECO } from "@/lib/site";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { usuarioAtual } from "@/lib/supabase/servidor";

const pedido = z.object({ plano: z.enum(["mensal", "anual"]), dados: z.unknown() });

type Linha = { status: string; acesso_ate: string | null };

/**
 * Checkout: cria a página de pagamento na AbacatePay e devolve o link dela.
 * - Mensal: checkout de assinatura, no cartão, renova todo mês.
 * - Anual: checkout de pagamento único, Pix ou cartão em até 12x.
 *
 * O aluno NÃO vira Pro aqui: só fica "pendente". Quem libera o acesso é o
 * webhook, quando a AbacatePay avisa que o pagamento foi confirmado.
 */
export async function POST(request: Request) {
  const usuario = await usuarioAtual();
  if (!usuario) return erro(401, "Entre na sua conta para assinar.");
  if (!abacateConfigurado() || !process.env.SUPABASE_SECRET_KEY) return erro(503, "Pagamentos ainda não estão ligados.");
  // Modo Teste: o pagamento é simulado, então só o admin pode assinar.
  if (abacateEmTeste() && !(await ehAdmin())) return erro(503, "Pagamentos ainda não estão ligados.");
  const dados = pedido.safeParse(await request.json().catch(() => null));
  if (!dados.success) return erro(400, "Plano inválido.");
  const { plano } = dados.data;
  const fiscal = dadosFiscaisSchema.safeParse(dados.data.dados);
  if (!fiscal.success) return erro(400, fiscal.error.issues[0]?.message ?? "Confira os dados da nota fiscal.");

  const admin = supabaseAdmin();
  const { data: atual } = await admin.from("assinaturas").select("status, acesso_ate").eq("usuario_id", usuario.id).maybeSingle<Linha>();
  if (atual?.acesso_ate && new Date(atual.acesso_ate) > new Date())
    return erro(409, `Você já é Pro até ${new Date(atual.acesso_ate).toLocaleDateString("pt-BR")}.`);

  try {
    // Dados da nota fiscal: guardados no nosso banco (só o servidor lê).
    const { error: erroFiscal } = await admin
      .from("dados_fiscais")
      .upsert({ usuario_id: usuario.id, ...fiscal.data, atualizado_em: new Date().toISOString() });
    if (erroFiscal) throw new Error(`gravar dados fiscais: ${erroFiscal.message}`);

    // Cliente na AbacatePay com os mesmos dados: o checkout pula a etapa de
    // cadastro. O cliente é único por CPF/CNPJ: se já existe, a API devolve o
    // cadastro existente, atualizado.
    const cliente = (await abacate<{ id: string }>("/customers/create", clienteAbacate(usuario.email ?? "", usuario.id, fiscal.data))).id;

    const origem = new URL(request.url).origin;
    const produto = produtoDoPlano(plano, plano === "mensal" ? PRECO.mensal : PRECO.anual);
    const comum = {
      items: [{ id: produto.externalId, quantity: 1 }],
      customerId: cliente,
      // Único por tentativa: com o mesmo externalId a API devolveria um checkout antigo.
      externalId: `${plano}-${usuario.id}-${Date.now()}`,
      // metadata volta em todo aviso: é por ele que achamos o aluno.
      metadata: { usuario_id: usuario.id, plano },
      returnUrl: `${origem}/pro`,
      completionUrl: `${origem}/conta?pagamento=ok`,
    };
    const checkout =
      plano === "mensal"
        ? await criarComProduto<{ url: string }>(
            "/subscriptions/create",
            // 3 tentativas, a cada 2 dias, antes de cancelar por falta de pagamento.
            { ...comum, methods: ["CARD"], retryPolicy: { maxRetry: 3, retryEvery: 2 } },
            produto,
          )
        : await criarComProduto<{ url: string }>(
            "/checkouts/create",
            { ...comum, methods: ["PIX", "CARD"], card: { maxInstallments: PRECO.parcelasAnual } },
            produto,
          );

    // Com a chave secreta: o aluno não pode escrever na própria assinatura.
    const url = plano === "anual" ? semEtapaDeEndereco(checkout.url) : checkout.url;
    const linha = { usuario_id: usuario.id, plano, status: "pendente", gateway_cliente_id: cliente, fatura_url: url, atualizado_em: new Date().toISOString() };
    let { error } = await admin.from("assinaturas").upsert(linha);
    // Mesmo CPF em duas contas = mesmo cliente na AbacatePay. O aviso acha o aluno
    // pelo metadata do checkout, então dá para seguir sem gravar o cliente.
    if (error?.code === "23505") ({ error } = await admin.from("assinaturas").upsert({ ...linha, gateway_cliente_id: null }));
    if (error) throw new Error(`gravar assinatura: ${error.message}`);
    console.log(JSON.stringify({ tipo: "checkout_criado", plano, usuario: usuario.id }));
    return NextResponse.json({ url });
  } catch (e) {
    console.error(JSON.stringify({ tipo: "erro_checkout", mensagem: String(e) }));
    return erro(502, "Não conseguimos abrir o pagamento agora. Tente de novo em alguns minutos.");
  }
}

/** Os dados da última compra, para o formulário vir preenchido. */
export async function GET() {
  const usuario = await usuarioAtual();
  if (!usuario || !process.env.SUPABASE_SECRET_KEY) return NextResponse.json({ dados: null });
  const { data } = await supabaseAdmin()
    .from("dados_fiscais")
    .select("nome, documento, cep, logradouro, numero, complemento, bairro, cidade, uf")
    .eq("usuario_id", usuario.id)
    .maybeSingle<DadosFiscais>();
  return NextResponse.json({ dados: data ?? null }, { headers: { "Cache-Control": "private, no-store" } });
}

const erro = (status: number, mensagem: string) => NextResponse.json({ erro: mensagem }, { status });
