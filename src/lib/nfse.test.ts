import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { cancelarNotas, emitirNota, formatarNbs, pagamentoDoAviso } = await import("./nfse");
type LinhaNota = import("./nfse").LinhaNota;
type Tomador = import("./nfse").Tomador;
type Aviso = import("./pagamento-abacate").AvisoAbacate;

vi.stubEnv("ASAAS_API_KEY", "teste");
vi.stubEnv("NFSE_SERVICO_ID", "429606");
vi.stubEnv("NFSE_ISS", "2");

/** Banco em memória. */
function registroFalso() {
  const linhas = new Map<string, LinhaNota>();
  return {
    linhas,
    buscar: async (o: string) => linhas.get(o) ?? null,
    salvar: async ({ origem, ...c }: Partial<LinhaNota> & { origem: string }) => {
      const a = linhas.get(origem);
      if (!a && c.valor === undefined) return;
      linhas.set(origem, { ...(a ?? ({} as LinhaNota)), origem, ...c } as LinhaNota);
    },
    porPagamento: async (p: string) => [...linhas.values()].filter((l) => l.pagamento === p).reverse(),
  };
}

/** Asaas falso: guarda as chamadas e responde por rota. */
let chamadas: { metodo: string; caminho: string; corpo?: Record<string, unknown> }[] = [];
let respostas: Record<string, () => { status?: number; json: unknown }> = {};
vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => {
  const caminho = url.replace(/^https:\/\/[^/]+\/v3\//, "");
  const metodo = init.method;
  chamadas.push({ metodo, caminho, corpo: init.body ? JSON.parse(init.body) : undefined });
  const chave = `${metodo} ${caminho.split("?")[0]}`;
  const r = (respostas[chave] ?? (() => ({ json: { data: [] } })))();
  return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
});

/** Dados do nosso banco (dados_fiscais / organizacoes). */
const ALUNA: Tomador = {
  nome: "Marta Souza",
  cpfCnpj: "51815915234",
  email: null, // aluno: sem e-mail no Asaas (a nota fica em Minha conta)
  cep: "20040020",
  endereco: "Rua das Flores",
  numero: "123",
  complemento: "apto 201",
  bairro: "Centro",
};
const tomador = (t: Tomador | null = ALUNA) => vi.fn(async () => t);

const PAGO = "2026-11-19T15:00:00.000Z";
const anual = {
  id: "log_1",
  event: "checkout.completed",
  devMode: true,
  data: {
    checkout: { id: "bill_1", frequency: "ONE_TIME", amount: 23880, paidAmount: 23880, metadata: { usuario_id: "u1", plano: "anual" } },
    customer: { id: "cust_1" },
    payment: { createdAt: PAGO, updatedAt: PAGO },
  },
} as unknown as Aviso;
const comCheckout = (aviso: Aviso, extra: object) => ({ ...aviso, data: { ...aviso.data, checkout: { ...aviso.data.checkout, ...extra } } }) as Aviso;

describe("NFS-e pelo Asaas", () => {
  beforeEach(() => {
    chamadas = [];
    respostas = {
      "POST customers": () => ({ json: { id: "cus_asaas_1" } }),
      "POST invoices": () => ({ json: { id: "inv_1", status: "SCHEDULED" } }),
      "POST invoices/inv_1/authorize": () => ({ json: { id: "inv_1", status: "SYNCHRONIZED" } }),
    };
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("do aviso para o pagamento: só o que o nosso servidor criou", () => {
    expect(pagamentoDoAviso(anual)).toMatchObject({ origem: "bill_1", pagamento: "bill_1", usuario: "u1", valor: 238.8 });
    expect(pagamentoDoAviso(comCheckout(anual, { metadata: null }))).toBeNull(); // link avulso do painel
    expect(pagamentoDoAviso(comCheckout(anual, { frequency: "SUBSCRIPTION" }))).toBeNull(); // cobrança do mensal: vem pelo subscription.*
    expect(pagamentoDoAviso({ ...anual, event: "checkout.refunded" })).toBeNull();
  });

  it("anual pago: cadastra o aluno, cria a nota com a origem e pede a emissão", async () => {
    const registro = registroFalso();
    expect(await emitirNota(anual, { registro, tomador: tomador(), agora: new Date("2026-11-19T15:00:00Z") })).toBe("emitida");
    const nota = chamadas.find((c) => c.metodo === "POST" && c.caminho === "invoices")!.corpo!;
    expect(nota).toMatchObject({ customer: "cus_asaas_1", value: 238.8, externalReference: "bill_1", municipalServiceId: "429606", effectiveDate: "2026-11-19" });
    expect(nota.taxes).toMatchObject({ iss: 2, retainIss: false });
    expect(nota.taxes).not.toHaveProperty("nbsCode"); // só vai quando NFSE_NBS existe
    expect(nota.serviceDescription).toContain("de 19/11/2026 a 19/11/2027");
    expect(chamadas.some((c) => c.caminho === "invoices/inv_1/authorize")).toBe(true);
    expect(registro.linhas.get("bill_1")).toMatchObject({ status: "emitida", asaas_nota: "inv_1", pagamento: "bill_1", usuario_id: "u1", producao: false });
    // Sem e-mail do Asaas (sai com a razão social): a nota fica em Minha conta.
    expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "customers")!.corpo).toMatchObject({ notificationDisabled: true, email: "" });
  });

  it("aviso repetido depois de emitida: não chama o Asaas de novo", async () => {
    const registro = registroFalso();
    await emitirNota(anual, { registro, tomador: tomador() });
    chamadas = [];
    expect(await emitirNota(anual, { registro, tomador: tomador() })).toBe("ja_emitida");
    expect(chamadas).toEqual([]);
  });

  it("caiu entre criar a nota e gravar: na nova tentativa acha a nota pela origem e não cria outra", async () => {
    const registro = registroFalso();
    respostas["GET invoices"] = () => ({ json: { data: [{ id: "inv_velha", status: "AUTHORIZED" }] } });
    expect(await emitirNota(anual, { registro, tomador: tomador() })).toBe("emitida");
    expect(chamadas.some((c) => c.metodo === "POST" && c.caminho === "invoices")).toBe(false);
    expect(chamadas.some((c) => c.caminho.endsWith("/authorize"))).toBe(false); // já autorizada
    expect(registro.linhas.get("bill_1")?.asaas_nota).toBe("inv_velha");
  });

  it("aluno já cadastrado no Asaas: atualiza os dados em vez de duplicar", async () => {
    respostas["GET customers"] = () => ({ json: { data: [{ id: "cus_asaas_9" }] } });
    respostas["PUT customers/cus_asaas_9"] = () => ({ json: { id: "cus_asaas_9" } });
    await emitirNota(anual, { registro: registroFalso(), tomador: tomador() });
    expect(chamadas.some((c) => c.metodo === "POST" && c.caminho === "customers")).toBe(false);
    expect(chamadas.find((c) => c.caminho === "invoices" && c.metodo === "POST")!.corpo!.customer).toBe("cus_asaas_9");
  });

  it("sem dados fiscais no banco: marca sem_dados e não chama o Asaas", async () => {
    const registro = registroFalso();
    expect(await emitirNota(anual, { registro, tomador: tomador(null) })).toBe("sem_dados");
    expect(chamadas).toEqual([]);
    expect(registro.linhas.get("bill_1")?.status).toBe("sem_dados");
  });

  it("dado recusado pelo Asaas (400): status erro, sem repetir; Asaas fora do ar (503): lança para a AbacatePay reenviar", async () => {
    const registro = registroFalso();
    respostas["POST invoices/inv_1/authorize"] = () => ({ status: 400, json: { errors: [{ description: "CEP do cliente é inválido." }] } });
    expect(await emitirNota(anual, { registro, tomador: tomador() })).toBe("erro");
    expect(registro.linhas.get("bill_1")).toMatchObject({ status: "erro", erro: expect.stringContaining("CEP do cliente é inválido") });

    respostas["POST customers"] = () => ({ status: 503, json: {} });
    await expect(emitirNota(comCheckout(anual, { id: "bill_2" }), { registro, tomador: tomador() })).rejects.toThrow("Asaas 503");
  });

  it("mensal: uma nota por cobrança paga, com o período; o checkout da contratação para achar no reembolso", async () => {
    const registro = registroFalso();
    const renovada = {
      id: "log_2",
      event: "subscription.renewed",
      devMode: true,
      data: {
        subscription: { id: "subs_1", status: "ACTIVE" },
        checkout: { id: "bill_sub", frequency: "SUBSCRIPTION", metadata: { usuario_id: "u1", plano: "mensal" } },
        customer: { id: "cust_1" },
        payment: { id: "card_2", amount: 3490, paidAmount: 3490, createdAt: PAGO, updatedAt: PAGO },
      },
    } as unknown as Aviso;
    const t = tomador();
    expect(await emitirNota(renovada, { registro, tomador: t })).toBe("emitida");
    expect(t).toHaveBeenCalledWith(expect.objectContaining({ usuario: "u1", organizacao: null }));
    const nota = chamadas.find((c) => c.metodo === "POST" && c.caminho === "invoices")!.corpo!;
    expect(nota).toMatchObject({ value: 34.9, externalReference: "card_2" });
    expect(nota.serviceDescription).toContain("mensal, de 19/11/2026 a 19/12/2026");
    expect(registro.linhas.get("card_2")?.pagamento).toBe("bill_sub");
  });

  it("cupom de 100% (R$ 0): não emite nota", async () => {
    const gratis = comCheckout(anual, { amount: 0, paidAmount: 0 });
    expect(await emitirNota(gratis, { registro: registroFalso(), tomador: tomador() })).toBe("ignorada");
  });

  it("reembolso: cancela a nota emitida daquele checkout", async () => {
    const registro = registroFalso();
    await emitirNota(anual, { registro, tomador: tomador() });
    respostas["POST invoices/inv_1/cancel"] = () => ({ json: { id: "inv_1", status: "CANCELLATION_PENDING" } });
    expect(await cancelarNotas("bill_1", registro)).toBe(1);
    expect(registro.linhas.get("bill_1")?.status).toBe("cancelada");
    expect(await cancelarNotas("bill_1", registro)).toBe(0);
  });

  it("reembolso no mensal: cancela só a nota do último mês", async () => {
    const registro = registroFalso();
    await registro.salvar({ origem: "card_1", pagamento: "bill_sub", valor: 34.9, descricao: "nov", status: "emitida", asaas_nota: "inv_nov" });
    await registro.salvar({ origem: "card_2", pagamento: "bill_sub", valor: 34.9, descricao: "dez", status: "emitida", asaas_nota: "inv_dez" });
    respostas["POST invoices/inv_dez/cancel"] = () => ({ json: {} });
    expect(await cancelarNotas("bill_sub", registro)).toBe(1);
    expect(registro.linhas.get("card_2")?.status).toBe("cancelada");
    expect(registro.linhas.get("card_1")?.status).toBe("emitida");
  });

  it("com NFSE_SERVICO_CODIGO (Emissor Nacional): manda só o código, sem o id; NBS quando existe", async () => {
    vi.stubEnv("NFSE_SERVICO_CODIGO", "01.05.01");
    vi.stubEnv("NFSE_NBS", "115062100");
    await emitirNota(anual, { registro: registroFalso(), tomador: tomador() });
    const nota = chamadas.find((c) => c.metodo === "POST" && c.caminho === "invoices")!.corpo!;
    expect(nota.municipalServiceCode).toBe("01.05.01");
    expect(nota).not.toHaveProperty("municipalServiceId");
    expect(nota.taxes).toMatchObject({ nbsCode: "1.1506.21.00" });
    expect(formatarNbs("1.1506.21.00")).toBe("1.1506.21.00");
    expect(formatarNbs(undefined)).toBeNull();
    vi.stubEnv("NFSE_SERVICO_CODIGO", "");
    vi.stubEnv("NFSE_NBS", "");
  });

  it("trava de modo: AbacatePay de teste com Asaas de produção (e o contrário) não emite nada", async () => {
    vi.stubEnv("ASAAS_URL", "https://api.asaas.com/v3");
    expect(await emitirNota({ ...anual, devMode: true }, { registro: registroFalso(), tomador: tomador() })).toBe("modo_misturado");
    expect(await emitirNota({ ...anual, devMode: false }, { registro: registroFalso(), tomador: tomador() })).toBe("emitida");
    vi.stubEnv("ASAAS_URL", "");
    chamadas = [];
    expect(await emitirNota({ ...anual, devMode: false }, { registro: registroFalso(), tomador: tomador() })).toBe("modo_misturado");
    expect(chamadas).toEqual([]); // nem chegou a chamar o Asaas
  });

  it("licença de empresa: nota para o CNPJ da empresa, com bairro, licenças e período de 12 meses", async () => {
    const empresa: Tomador = { nome: "Empresa Teste Ltda", cpfCnpj: "11222333000181", email: "financeiro@empresa.com.br", cep: "20090003", endereco: "Av. Rio Branco", numero: "1", complemento: "sala 1001", bairro: "Centro" };
    const paga = comCheckout({ ...anual, id: "log_org", data: { ...anual.data, payment: { createdAt: "2026-11-25T15:00:00.000Z" } } } as Aviso, {
      id: "bill_org",
      amount: 90000,
      paidAmount: 90000,
      metadata: { organizacao_id: "org-1", assentos: "5" },
    });
    const registro = registroFalso();
    const t = tomador(empresa);
    expect(await emitirNota(paga, { registro, tomador: t })).toBe("emitida");
    expect(t).toHaveBeenCalledWith(expect.objectContaining({ organizacao: "org-1", usuario: null }));
    const cliente = chamadas.find((c) => c.caminho === "customers" && c.metodo === "POST")!.corpo!;
    expect(cliente).toMatchObject({ email: "financeiro@empresa.com.br", name: "Empresa Teste Ltda", cpfCnpj: "11222333000181", address: "Av. Rio Branco", addressNumber: "1", province: "Centro", externalReference: "org-1" });
    const nota = chamadas.find((c) => c.caminho === "invoices" && c.metodo === "POST")!.corpo!;
    expect(nota).toMatchObject({ value: 900, externalReference: "bill_org" });
    expect(nota.serviceDescription).toContain("Planilhês Pro para empresas: 5 licenças, de 25/11/2026 a 25/11/2027");
    expect(registro.linhas.get("bill_org")).toMatchObject({ usuario_id: null, pagamento: "bill_org", status: "emitida" });
  });
});
