import "server-only";
import { abacate, criarComProduto, ErroAbacate, semEtapaDeEndereco } from "./abacatepay";
import { centavosPorPessoa, descricaoItem, type Organizacao } from "./empresas";

/**
 * Cobrança da licença de empresa na AbacatePay (venda por proposta).
 *
 * 1. Cliente na AbacatePay com a razão social, o e-mail financeiro, o CNPJ e o
 *    endereço. A NFS-e usa os dados da proposta, guardados no nosso banco.
 * 2. Checkout de pagamento único: Pix, boleto (vence em 15 dias) ou cartão,
 *    N pessoas × preço por pessoa. A AbacatePay não manda o link por e-mail:
 *    o admin copia o link e manda ao financeiro.
 * 3. `metadata.organizacao_id`: é por ele que o webhook (checkout.completed)
 *    acha a organização e libera as vagas.
 *
 * Idempotência: checkout ainda em aberto (PENDING) é reaproveitado; só depois
 * de pago (ou cancelado) sai um novo, que é a renovação. O externalId muda por
 * "geração" (a primeira, ou a seguinte ao último checkout).
 */

export type FaturaGerada = { cliente: string; fatura: string; url: string | null; reaproveitada: boolean };

const PRAZO_BOLETO_DIAS = 15;
const dataDaqui = (dias: number, agora = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(agora.getTime() + dias * 86400000));

function clienteDaOrganizacao(org: Organizacao) {
  return {
    email: org.email_financeiro,
    name: org.nome,
    taxId: org.cnpj,
    zipCode: org.cep,
    address: {
      zipCode: org.cep,
      street: org.logradouro,
      number: org.numero,
      ...(org.complemento ? { complement: org.complemento } : {}),
      neighborhood: org.bairro,
      city: org.cidade,
      state: org.uf,
    },
    metadata: { organizacao_id: org.id },
  };
}

type Checkout = { id: string; url: string; status: string };

export async function gerarFaturaEmpresa(org: Organizacao, agora = new Date()): Promise<FaturaGerada> {
  const cliente = (await abacate<{ id: string }>("/customers/create", clienteDaOrganizacao(org))).id;

  // Checkout anterior ainda sem pagamento: é o mesmo (não manda duas cobranças).
  if (org.gateway_fatura_id) {
    const anterior = await abacate<Checkout>(`/checkouts/get?id=${encodeURIComponent(org.gateway_fatura_id)}`);
    if (anterior.status === "PENDING") return { cliente, fatura: anterior.id, url: semEtapaDeEndereco(anterior.url), reaproveitada: true };
  }

  const preco = centavosPorPessoa(org.preco_por_pessoa_ano);
  const produto = { externalId: `empresas-${preco}`, name: "Planilhês Pro para empresas (1 pessoa, 12 meses)", price: preco, currency: "BRL", description: descricaoItem(1) };
  const corpo = {
    items: [{ id: produto.externalId, quantity: org.assentos }],
    customerId: cliente,
    externalId: `empresa-${org.id}-${org.gateway_fatura_id ?? "primeira"}`,
    metadata: { organizacao_id: org.id, assentos: String(org.assentos) },
    methods: ["PIX", "BOLETO", "CARD"],
    dueDate: dataDaqui(PRAZO_BOLETO_DIAS, agora),
  };
  let checkout: Checkout;
  try {
    checkout = await criarComProduto<Checkout>("/checkouts/create", corpo, produto);
  } catch (e) {
    // Boleto ainda não liberado na conta: segue com Pix e cartão.
    if (!(e instanceof ErroAbacate) || !/BOLETO is not available/i.test(e.message)) throw e;
    const { dueDate: _, ...semBoleto } = corpo;
    void _;
    checkout = await criarComProduto<Checkout>("/checkouts/create", { ...semBoleto, methods: ["PIX", "CARD"] }, produto);
  }
  return { cliente, fatura: checkout.id, url: semEtapaDeEndereco(checkout.url), reaproveitada: false };
}
