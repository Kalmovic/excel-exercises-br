import "server-only";

/**
 * Cliente mínimo da API v2 da AbacatePay. Só no servidor.
 *
 * Variáveis de ambiente (Vercel → Settings → Environment Variables):
 * - ABACATEPAY_API_KEY: chave de API (abc_dev_... no Modo Teste, abc_prod_... em produção).
 *   A chave decide o ambiente; a URL é a mesma.
 * - ABACATEPAY_WEBHOOK_SECRET: o secret que você escolheu ao criar o webhook.
 *
 * Toda resposta vem no envelope { data, success, error }.
 */
import type { DadosFiscais } from "./dados-fiscais";

const BASE = "https://api.abacatepay.com/v2";

export const abacateConfigurado = () => Boolean(process.env.ABACATEPAY_API_KEY);

/**
 * Chave do Modo Teste? Nele o checkout tem o botão "Simular Pagamento": qualquer
 * um "pagaria" sem pagar. Por isso, com a chave de teste, só o admin assina
 * (aqui e no webhook, que também confere o papel de quem recebe o Pro).
 */
export const abacateEmTeste = () => (process.env.ABACATEPAY_API_KEY ?? "").startsWith("abc_dev_");

export class ErroAbacate extends Error {}

export async function abacate<T>(rota: string, corpo?: unknown): Promise<T> {
  const chave = process.env.ABACATEPAY_API_KEY;
  if (!chave) throw new ErroAbacate("ABACATEPAY_API_KEY não configurada");
  const r = await fetch(BASE + rota, {
    method: corpo === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    cache: "no-store",
  });
  const json = (await r.json().catch(() => null)) as { data?: T; error?: string | null } | null;
  if (!r.ok || !json || json.error || json.data === undefined)
    throw new ErroAbacate(`${rota}: ${r.status} ${json?.error ?? "resposta inválida"}`);
  return json.data;
}

// --- produtos -------------------------------------------------------------------

export type Plano = "mensal" | "anual";

/**
 * Os produtos do Pro. O preço está no externalId: mudar o preço em PRECO cria
 * um produto novo (o antigo fica para as assinaturas que já existem).
 */
export function produtoDoPlano(plano: Plano, reais: number) {
  const centavos = Math.round(reais * 100);
  return plano === "mensal"
    ? { externalId: `pro-mensal-${centavos}`, name: "Planilhês Pro mensal", price: centavos, currency: "BRL", cycle: "MONTHLY" as const }
    : { externalId: `pro-anual-${centavos}`, name: "Planilhês Pro anual (12 meses de acesso)", price: centavos, currency: "BRL" };
}

/**
 * Cria o checkout; se o produto ainda não existe neste ambiente (primeira venda
 * no Modo Teste ou em produção), cria o produto e tenta de novo.
 */
export type Produto = { externalId: string; name: string; price: number; currency: string; cycle?: "MONTHLY"; description?: string };

export async function criarComProduto<T>(rota: string, corpo: object, produto: Produto): Promise<T> {
  try {
    return await abacate<T>(rota, corpo);
  } catch (e) {
    if (!(e instanceof ErroAbacate) || !/product.*not found|no products found/i.test(e.message)) throw e;
    await abacate("/products/create", { description: "Acesso ao Planilhês Pro: trilha completa, testes de módulo, certificados e prática extra.", ...produto });
    return abacate<T>(rota, corpo);
  }
}

/** Cliente na AbacatePay com os dados da nota (o checkout vem preenchido). */
export function clienteAbacate(email: string, usuario: string, d: DadosFiscais) {
  return {
    email,
    name: d.nome,
    taxId: d.documento,
    zipCode: d.cep,
    address: {
      zipCode: d.cep,
      street: d.logradouro,
      number: d.numero,
      ...(d.complemento ? { complement: d.complemento } : {}),
      neighborhood: d.bairro,
      city: d.cidade,
      state: d.uf,
    },
    metadata: { usuario_id: usuario },
  };
}


/**
 * Link do checkout sem a etapa de endereço: já temos o endereço (para a nota
 * fiscal) e ele foi gravado no cliente. Só vale no pagamento único; no checkout
 * de assinatura a AbacatePay ignora a flag e pede o endereço de novo.
 */
export function semEtapaDeEndereco(url: string) {
  const u = new URL(url);
  u.searchParams.set("skip_address", "true");
  return u.toString();
}
