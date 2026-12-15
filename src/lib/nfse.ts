import "server-only";
import type { AvisoAbacate } from "./pagamento-abacate";

/**
 * Nota fiscal de serviço (NFS-e) pelo Asaas, a cada pagamento confirmado na AbacatePay.
 *
 * O caminho: o webhook da AbacatePay libera o Pro e chama `emitirNota`. Ela lê o
 * pagamento do aviso, pega CPF/CNPJ e endereço no NOSSO banco (o aluno informa
 * no /assinar; a empresa, na proposta), cadastra o tomador no Asaas e pede a
 * nota. O Asaas registra na prefeitura e manda o PDF por e-mail.
 * (Os avisos da AbacatePay trazem o CPF mascarado: por isso os dados são nossos.)
 *
 * Idempotência: uma linha por pagamento em `notas_fiscais` (origem = id do
 * checkout ou da cobrança). A nota no Asaas leva a mesma origem em
 * `externalReference`, então, mesmo se o servidor cair entre criar a nota e
 * gravar a linha, a próxima tentativa acha a nota em vez de criar outra.
 *
 * Variáveis de ambiente:
 * - ASAAS_API_KEY: chave da API do Asaas (sandbox ou produção).
 * - ASAAS_URL: https://api-sandbox.asaas.com/v3 (padrão) ou https://api.asaas.com/v3.
 * - NFSE_SERVICO_CODIGO: código do serviço (ex.: 01.05.01). No Emissor Nacional (Rio) vai só
 *   o código, sem o id. Tem prioridade sobre NFSE_SERVICO_ID.
 * - NFSE_SERVICO_ID: id do serviço municipal no Asaas (GET /invoices/municipalServices).
 * - NFSE_SERVICO_NOME: o nome desse serviço.
 * - NFSE_ISS: alíquota de ISS em % (o contador informa).
 * - NFSE_NBS: código NBS do serviço, se a prefeitura exigir (Emissor Nacional).
 */

export const nfseConfigurada = () => Boolean(process.env.ASAAS_API_KEY && (process.env.NFSE_SERVICO_CODIGO || process.env.NFSE_SERVICO_ID));

/** NBS como o Asaas espera: "115062100" (como o contador passa) vira "1.1506.21.00". */
export function formatarNbs(nbs: string | undefined): string | null {
  const d = (nbs ?? "").replace(/\D/g, "");
  return d.length === 9 ? `${d[0]}.${d.slice(1, 5)}.${d.slice(5, 7)}.${d.slice(7)}` : nbs || null;
}

const config = () => ({
  url: process.env.ASAAS_URL || "https://api-sandbox.asaas.com/v3",
  chave: process.env.ASAAS_API_KEY ?? "",
  servicoCodigo: process.env.NFSE_SERVICO_CODIGO || null,
  servicoId: process.env.NFSE_SERVICO_ID ?? "",
  servicoNome: process.env.NFSE_SERVICO_NOME || "Licenciamento de uso de programa de computação",
  iss: Number(process.env.NFSE_ISS || "0"),
  nbs: formatarNbs(process.env.NFSE_NBS),
});

/** Erro devolvido pelo Asaas. 4xx = dado errado (tentar de novo não resolve); 5xx = fora do ar. */
export class ErroAsaas extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
  ) {
    super(`Asaas ${status}: ${mensagem}`);
  }
  get definitivo() {
    return this.status >= 400 && this.status < 500 && this.status !== 429;
  }
}

async function asaas<T>(caminho: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const { url, chave } = config();
  const r = await fetch(`${url}/${caminho}`, {
    method: init?.method ?? "GET",
    headers: { access_token: chave, "Content-Type": "application/json", "User-Agent": "planilhes" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const corpo = (await r.json().catch(() => ({}))) as { errors?: { description?: string }[] };
  if (!r.ok) throw new ErroAsaas(r.status, corpo.errors?.map((e) => e.description).join("; ") || `HTTP ${r.status}`);
  return corpo as T;
}

// ---------------------------------------------------------------------------
// Registro (tabela notas_fiscais). Interface para os testes não precisarem do banco.

export type StatusNota = "pendente" | "emitida" | "sem_dados" | "erro" | "cancelada";
export type LinhaNota = {
  origem: string;
  usuario_id: string | null;
  pagamento: string | null;
  valor: number;
  descricao: string;
  status: StatusNota;
  asaas_cliente: string | null;
  asaas_nota: string | null;
  erro: string | null;
  criado_em?: string;
  /** Emitida no Asaas de produção (false: sandbox). */
  producao?: boolean;
};
export interface RegistroNotas {
  buscar(origem: string): Promise<LinhaNota | null>;
  /** Cria ou atualiza pela origem. */
  salvar(linha: Partial<LinhaNota> & { origem: string }): Promise<void>;
  /** As notas de um pagamento, da mais nova para a mais velha. */
  porPagamento(pagamento: string): Promise<LinhaNota[]>;
}

// ---------------------------------------------------------------------------
// Do aviso da AbacatePay para o pagamento.

const dataBR = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const RODAPE = "Plataforma de exercícios de Excel com correção automática. planilhes.com.br";
const maisMeses = (d: Date, meses: number) => {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + meses);
  return r;
};
const texto = (x: unknown) => (typeof x === "string" && x ? x : null);

/**
 * `origem`: o que identifica a nota (único). `pagamento`: o checkout, para achar
 * a nota quando chega o reembolso. `organizacao`: licença de empresa.
 */
export type Pagamento = { origem: string; usuario: string | null; organizacao: string | null; valor: number; descricao: string; pagamento: string | null };

type DadosPagamento = AvisoAbacate["data"] & {
  checkout?: { id?: string; amount?: number; paidAmount?: number | null } | null;
  payment?: { id?: string; amount?: number; paidAmount?: number | null; createdAt?: string; updatedAt?: string } | null;
};

/** O que foi pago, para a nota. Null quando o aviso não é um pagamento do Pro (ou é de R$ 0, com cupom de 100%). */
export function pagamentoDoAviso(aviso: AvisoAbacate): Pagamento | null {
  const d = aviso.data as DadosPagamento;
  const meta = d.checkout?.metadata ?? {};
  const checkout = texto(d.checkout?.id);
  const quando = new Date(d.payment?.updatedAt ?? d.payment?.createdAt ?? Date.now());

  if (aviso.event === "checkout.completed" && d.checkout?.frequency === "ONE_TIME" && checkout) {
    const valor = (d.checkout.paidAmount ?? d.checkout.amount ?? 0) / 100;
    if (!valor) return null;
    const ate = dataBR(maisMeses(quando, 12));
    const organizacao = texto(meta.organizacao_id);
    if (organizacao)
      return {
        origem: checkout,
        usuario: null,
        organizacao,
        valor,
        pagamento: checkout,
        descricao: `Planilhês Pro para empresas: ${Number(meta.assentos) || "?"} licenças, de ${dataBR(quando)} a ${ate}. ${RODAPE}`,
      };
    if (meta.plano !== "anual") return null;
    return {
      origem: checkout,
      usuario: texto(meta.usuario_id),
      organizacao: null,
      valor,
      pagamento: checkout,
      descricao: `Planilhês Pro anual: 12 meses de acesso, de ${dataBR(quando)} a ${ate}. ${RODAPE}`,
    };
  }

  // Mensal: uma nota por cobrança paga (a cobrança muda a cada mês; o checkout é sempre o da contratação).
  if (aviso.event === "subscription.completed" || aviso.event === "subscription.renewed") {
    const cobranca = texto(d.payment?.id);
    const valor = (d.payment?.paidAmount ?? d.payment?.amount ?? 0) / 100;
    if (!cobranca || !valor) return null;
    return {
      origem: cobranca,
      usuario: texto(meta.usuario_id),
      organizacao: null,
      valor,
      pagamento: checkout,
      descricao: `Assinatura Planilhês Pro mensal, de ${dataBR(quando)} a ${dataBR(maisMeses(quando, 1))}. ${RODAPE}`,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Quem recebe a nota (tomador): dados do nosso banco.

export type Tomador = {
  nome: string;
  cpfCnpj: string;
  email: string | null;
  cep: string;
  endereco: string;
  numero: string;
  complemento: string | null;
  bairro: string | null;
};

/** Acha o tomador do pagamento (aluno: dados_fiscais; empresa: organizacoes). Null se faltar. */
export type BuscarTomador = (p: Pagamento) => Promise<Tomador | null>;

async function clienteNoAsaas(t: Tomador, referencia: string): Promise<string> {
  const dados = {
    name: t.nome,
    cpfCnpj: t.cpfCnpj,
    // O Asaas manda a nota por e-mail a quem tiver endereço (com a razão social e os
    // contatos da empresa), e o notificationDisabled não impede esse envio. Aluno: sem
    // e-mail (baixa a nota em Minha conta); "" apaga o de cadastros antigos. Empresa:
    // o financeiro recebe a nota por e-mail.
    email: t.email ?? "",
    postalCode: t.cep,
    address: t.endereco,
    addressNumber: t.numero,
    complement: t.complemento ?? undefined,
    province: t.bairro ?? undefined,
    externalReference: referencia,
    // Desliga os outros avisos do Asaas (de cobrança); quem paga é a AbacatePay.
    notificationDisabled: true,
  };
  const achados = await asaas<{ data: { id: string }[] }>(`customers?externalReference=${encodeURIComponent(referencia)}&limit=1`);
  const existente = achados.data[0]?.id;
  if (existente) {
    await asaas(`customers/${existente}`, { method: "PUT", body: dados });
    return existente;
  }
  return (await asaas<{ id: string }>("customers", { method: "POST", body: dados })).id;
}

const hojeEmSP = (agora: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);

export type ResultadoNota = "emitida" | "ja_emitida" | "sem_dados" | "erro" | "ignorada" | "modo_misturado";

/** Asaas de produção? (o sandbox tem "sandbox" no endereço) */
export const asaasDeProducao = () => !config().url.includes("sandbox");

/**
 * Emite a nota do pagamento deste aviso. Lança erro só quando vale tentar de
 * novo (Asaas fora do ar): aí o webhook responde 500 e a AbacatePay reenvia.
 * Dado errado (CPF inválido, endereço incompleto) vira status "erro" na tabela,
 * para resolver à mão, sem repetir o aviso para sempre.
 */
export async function emitirNota(
  aviso: AvisoAbacate,
  deps: { registro: RegistroNotas; tomador: BuscarTomador; agora?: Date },
): Promise<ResultadoNota> {
  // Trava: pagamento de teste nunca vira nota real, e pagamento real nunca vira nota de mentira.
  // (AbacatePay no Modo Teste + Asaas de produção emitiria NFS-e de verdade para compras de teste.)
  const producao = aviso.devMode === false;
  if (producao !== asaasDeProducao()) {
    console.error(
      JSON.stringify({ tipo: "nfse_modo_misturado", evento: aviso.id, abacatepay: producao ? "producao" : "teste", asaas: asaasDeProducao() ? "producao" : "sandbox" }),
    );
    return "modo_misturado";
  }
  const p = pagamentoDoAviso(aviso);
  if (!p) return "ignorada";
  const atual = await deps.registro.buscar(p.origem);
  if (atual && atual.status !== "pendente" && atual.status !== "erro") return "ja_emitida";
  if (!atual)
    await deps.registro.salvar({ origem: p.origem, usuario_id: p.usuario, pagamento: p.pagamento, valor: p.valor, descricao: p.descricao, status: "pendente", producao: asaasDeProducao() });

  try {
    const tomador = await deps.tomador(p);
    if (!tomador) {
      await deps.registro.salvar({ origem: p.origem, status: "sem_dados", erro: "Sem CPF/CNPJ ou endereço com CEP (dados_fiscais ou organização)." });
      console.error(JSON.stringify({ tipo: "nfse_sem_dados", origem: p.origem, usuario: p.usuario, organizacao: p.organizacao }));
      return "sem_dados";
    }
    const asaasCliente = await clienteNoAsaas(tomador, p.usuario ?? p.organizacao ?? p.origem);
    await deps.registro.salvar({ origem: p.origem, asaas_cliente: asaasCliente });

    // Nota já criada numa tentativa anterior? (achada pela origem)
    type Nota = { id: string; status: string };
    let nota: Nota | undefined = (await asaas<{ data: Nota[] }>(`invoices?externalReference=${encodeURIComponent(p.origem)}&limit=1`)).data[0];
    const { servicoCodigo, servicoId, servicoNome, iss, nbs } = config();
    nota ??= await asaas<Nota>("invoices", {
      method: "POST",
      body: {
        customer: asaasCliente,
        serviceDescription: p.descricao,
        observations: "Nota emitida automaticamente após a confirmação do pagamento.",
        value: p.valor,
        deductions: 0,
        effectiveDate: hojeEmSP(deps.agora ?? new Date()),
        ...(servicoCodigo ? { municipalServiceCode: servicoCodigo } : { municipalServiceId: servicoId }),
        municipalServiceName: servicoNome.slice(0, 250),
        externalReference: p.origem,
        taxes: { retainIss: false, iss, cofins: 0, csll: 0, inss: 0, ir: 0, pis: 0, ...(nbs ? { nbsCode: nbs } : {}) },
      },
    });
    await deps.registro.salvar({ origem: p.origem, asaas_nota: nota.id });
    // Agendada: pede a emissão agora (sem isso, o Asaas emite na data da nota).
    if (nota.status === "SCHEDULED") await asaas(`invoices/${nota.id}/authorize`, { method: "POST" });
    await deps.registro.salvar({ origem: p.origem, status: "emitida", erro: null });
    console.log(JSON.stringify({ tipo: "nfse_emitida", origem: p.origem, nota: nota.id }));
    return "emitida";
  } catch (e) {
    await deps.registro.salvar({ origem: p.origem, status: "erro", erro: String(e).slice(0, 2000) }).catch(() => {});
    if (e instanceof ErroAsaas && e.definitivo) {
      console.error(JSON.stringify({ tipo: "nfse_erro", origem: p.origem, mensagem: e.message }));
      return "erro";
    }
    throw e;
  }
}

/**
 * Reembolso ou contestação: cancela a nota mais recente daquele checkout.
 * No anual e na empresa é a única; no mensal, é a do último mês (o reembolso
 * vale para a última cobrança, e as notas dos meses anteriores continuam valendo).
 */
export async function cancelarNotas(pagamento: string, registro: RegistroNotas): Promise<number> {
  const linha = (await registro.porPagamento(pagamento)).find((l) => l.status === "emitida" && l.asaas_nota);
  if (!linha) return 0;
  await asaas(`invoices/${linha.asaas_nota}/cancel`, { method: "POST" });
  await registro.salvar({ origem: linha.origem, status: "cancelada" });
  return 1;
}

/** Link do PDF da nota (o Asaas gera depois que a prefeitura autoriza; antes, null). */
export async function pdfDaNota(asaasNota: string): Promise<string | null> {
  const nota = await asaas<{ pdfUrl?: string | null }>(`invoices/${encodeURIComponent(asaasNota)}`);
  return nota.pdfUrl ?? null;
}
