import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Organizacao } from "@/lib/empresas";

// --- dublês: admin, banco (chave secreta) e AbacatePay -----------------------------
const admin = { eh: true };
vi.mock("@/lib/admin", () => ({ ehAdmin: async () => admin.eh }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

const banco = {
  inseridos: [] as object[],
  atualizados: [] as object[],
  org: null as Organizacao | null,
  erroInsert: null as { code: string; message: string } | null,
};
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({
    from: (tabela: string) => {
      expect(tabela).toBe("organizacoes");
      return {
        insert: (linha: object) => {
          banco.inseridos.push(linha);
          return { select: () => ({ single: async () => (banco.erroInsert ? { data: null, error: banco.erroInsert } : { data: { id: "org-novo" }, error: null }) }) };
        },
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: banco.org, error: null }) }) }),
        update: (campos: object) => ({
          eq: async () => {
            banco.atualizados.push(campos);
            return { error: null };
          },
        }),
      };
    },
  }),
}));

// AbacatePay falsa: responde pelo caminho da API (o fetch de verdade não sai daqui).
type Chamada = { rota: string; corpo: Record<string, unknown> | undefined };
const abacate = {
  chamadas: [] as Chamada[],
  anterior: null as { id: string; url: string; status: string } | null,
  produtoExiste: true,
  boleto: true,
  recusar: null as string | null,
};
const resposta = (status: number, data: unknown, error: string | null = null) =>
  new Response(JSON.stringify({ data, success: !error, error }), { status, headers: { "Content-Type": "application/json" } });
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string, init?: RequestInit) => {
    const rota = url.replace("https://api.abacatepay.com/v2", "");
    const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    abacate.chamadas.push({ rota, corpo });
    if (abacate.recusar) return resposta(400, null, abacate.recusar);
    if (rota === "/customers/create") return resposta(200, { id: "cust_org" });
    if (rota.startsWith("/checkouts/get")) return resposta(200, abacate.anterior);
    if (rota === "/products/create") {
      abacate.produtoExiste = true;
      return resposta(200, { id: "prod_1" });
    }
    if (rota === "/checkouts/create") {
      if (!abacate.produtoExiste) return resposta(404, null, `Product ${String((corpo?.items as { id: string }[])[0].id)} not found`);
      if (!abacate.boleto && (corpo?.methods as string[]).includes("BOLETO")) return resposta(400, null, "BOLETO is not available for this store");
      return resposta(200, { id: "bill_novo", url: "https://app.abacatepay.com/pay/bill_novo", status: "PENDING" });
    }
    return resposta(404, null, "rota desconhecida");
  }),
);
vi.stubEnv("ABACATEPAY_API_KEY", "abc_dev_teste");

const { criarProposta, gerarFatura } = await import("./acoes");

const formulario = (dados: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(dados)) f.set(k, v);
  f.set("$ACTION_ID_123", ""); // o Next põe campos assim no FormData
  return f;
};

const PROPOSTA = {
  nome: "Empresa Teste Ltda",
  cnpj: "11.222.333/0001-81",
  email_financeiro: "financeiro@empresa.com.br",
  gestor_email: "gestora@empresa.com.br",
  cep: "20090-003",
  logradouro: "Av. Rio Branco",
  numero: "1",
  complemento: "sala 1001",
  bairro: "Centro",
  cidade: "Rio de Janeiro",
  uf: "RJ",
  assentos: "12",
  preco_por_pessoa_ano: "180",
};

const ORG: Organizacao = {
  id: "8b1f4f9e-6c55-4d4f-9a3e-2f0d7c1b2a10",
  nome: "Empresa Teste Ltda",
  cnpj: "11222333000181",
  email_financeiro: "financeiro@empresa.com.br",
  gestor_email: "gestora@empresa.com.br",
  cep: "20090003",
  logradouro: "Av. Rio Branco",
  numero: "1",
  complemento: "sala 1001",
  bairro: "Centro",
  cidade: "Rio de Janeiro",
  uf: "RJ",
  assentos: 12,
  preco_por_pessoa_ano: 180,
  status: "proposta",
  acesso_ate: null,
  codigo_convite: "0123456789abcdef0123456789abcdef",
  gestor_id: null,
  gateway_cliente_id: null,
  gateway_fatura_id: null,
  fatura_url: null,
  criado_em: "2026-11-25T12:00:00Z",
};

const chamada = (rota: string) => abacate.chamadas.find((c) => c.rota.startsWith(rota));

describe("admin → empresas", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_teste");
  beforeEach(() => {
    admin.eh = true;
    banco.inseridos = [];
    banco.atualizados = [];
    banco.org = { ...ORG };
    banco.erroInsert = null;
    abacate.chamadas = [];
    abacate.anterior = null;
    abacate.produtoExiste = true;
    abacate.boleto = true;
    abacate.recusar = null;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("sem ser admin: nada é gravado nem cobrado", async () => {
    admin.eh = false;
    expect(await criarProposta({ ok: false }, formulario(PROPOSTA))).toEqual({ ok: false, erro: "Só o admin." });
    expect(await gerarFatura({ ok: false }, formulario({ id: ORG.id }))).toEqual({ ok: false, erro: "Só o admin." });
    expect(banco.inseridos).toEqual([]);
    expect(abacate.chamadas).toEqual([]);
  });

  it("criar proposta: valida e grava a organização limpa (sem os campos do Next)", async () => {
    expect(await criarProposta({ ok: false }, formulario(PROPOSTA))).toEqual({ ok: true, id: "org-novo" });
    expect(banco.inseridos[0]).toEqual({
      nome: "Empresa Teste Ltda",
      cnpj: "11222333000181",
      email_financeiro: "financeiro@empresa.com.br",
      gestor_email: "gestora@empresa.com.br",
      cep: "20090003",
      logradouro: "Av. Rio Branco",
      numero: "1",
      complemento: "sala 1001",
      bairro: "Centro",
      cidade: "Rio de Janeiro",
      uf: "RJ",
      assentos: 12,
      preco_por_pessoa_ano: 180,
    });
  });

  it("criar proposta: menos de 5 pessoas ou erro no banco viram mensagem", async () => {
    expect(await criarProposta({ ok: false }, formulario({ ...PROPOSTA, assentos: "3" }))).toMatchObject({ ok: false, erro: "Mínimo de 5 pessoas." });
    banco.erroInsert = { code: "23514", message: "check" };
    expect((await criarProposta({ ok: false }, formulario(PROPOSTA))).erro).toBe("Não foi possível gravar a proposta.");
  });

  it("gerar cobrança: cliente com CNPJ e endereço, checkout N × preço com Pix, boleto em 15 dias e cartão", async () => {
    abacate.produtoExiste = false;
    const r = await gerarFatura({ ok: false }, formulario({ id: ORG.id }));
    expect(r).toEqual({ ok: true, url: "https://app.abacatepay.com/pay/bill_novo?skip_address=true", reaproveitada: false });

    expect(chamada("/customers/create")!.corpo).toMatchObject({
      name: "Empresa Teste Ltda",
      email: "financeiro@empresa.com.br",
      taxId: "11222333000181",
      address: { street: "Av. Rio Branco", number: "1", complement: "sala 1001", neighborhood: "Centro", city: "Rio de Janeiro", state: "RJ", zipCode: "20090003" },
      metadata: { organizacao_id: ORG.id },
    });
    // Primeira cobrança com esse preço: cria o produto e tenta de novo.
    expect(chamada("/products/create")!.corpo).toMatchObject({ externalId: "empresas-18000", price: 18000, currency: "BRL" });
    const checkouts = abacate.chamadas.filter((c) => c.rota === "/checkouts/create");
    expect(checkouts).toHaveLength(2);
    expect(checkouts[1].corpo).toMatchObject({
      items: [{ id: "empresas-18000", quantity: 12 }],
      customerId: "cust_org",
      externalId: `empresa-${ORG.id}-primeira`,
      metadata: { organizacao_id: ORG.id, assentos: "12" },
      methods: ["PIX", "BOLETO", "CARD"],
    });
    expect(checkouts[1].corpo?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(banco.atualizados[0]).toMatchObject({ gateway_cliente_id: "cust_org", gateway_fatura_id: "bill_novo", fatura_url: "https://app.abacatepay.com/pay/bill_novo?skip_address=true" });
  });

  it("cobrança em aberto: reaproveita a mesma (não cobra duas vezes)", async () => {
    banco.org = { ...ORG, gateway_cliente_id: "cust_org", gateway_fatura_id: "bill_aberto" };
    abacate.anterior = { id: "bill_aberto", url: "https://app.abacatepay.com/pay/bill_aberto", status: "PENDING" };
    expect(await gerarFatura({ ok: false }, formulario({ id: ORG.id }))).toEqual({ ok: true, url: "https://app.abacatepay.com/pay/bill_aberto?skip_address=true", reaproveitada: true });
    expect(chamada("/checkouts/get")!.rota).toBe("/checkouts/get?id=bill_aberto");
    expect(chamada("/checkouts/create")).toBeUndefined();
  });

  it("renovação (cobrança anterior paga): nova cobrança com outro externalId", async () => {
    banco.org = { ...ORG, status: "ativa", gateway_cliente_id: "cust_org", gateway_fatura_id: "bill_pago" };
    abacate.anterior = { id: "bill_pago", url: "https://app.abacatepay.com/pay/bill_pago", status: "PAID" };
    expect((await gerarFatura({ ok: false }, formulario({ id: ORG.id }))).ok).toBe(true);
    expect(chamada("/checkouts/create")!.corpo).toMatchObject({ externalId: `empresa-${ORG.id}-bill_pago` });
  });

  it("boleto ainda não liberado na conta: segue com Pix e cartão", async () => {
    abacate.boleto = false;
    expect((await gerarFatura({ ok: false }, formulario({ id: ORG.id }))).ok).toBe(true);
    const ultimo = abacate.chamadas.filter((c) => c.rota === "/checkouts/create").at(-1)!;
    expect(ultimo.corpo).toMatchObject({ methods: ["PIX", "CARD"] });
    expect(ultimo.corpo).not.toHaveProperty("dueDate");
  });

  it("organização cancelada, id inválido ou AbacatePay recusando: mensagem, sem gravar", async () => {
    banco.org = { ...ORG, status: "cancelada" };
    expect((await gerarFatura({ ok: false }, formulario({ id: ORG.id }))).erro).toContain("cancelada");
    expect((await gerarFatura({ ok: false }, formulario({ id: "x" }))).erro).toBe("Organização inválida.");
    banco.org = { ...ORG };
    abacate.recusar = "Invalid taxId";
    const r = await gerarFatura({ ok: false }, formulario({ id: ORG.id }));
    expect(r.ok).toBe(false);
    expect(r.erro).toContain("A AbacatePay recusou:");
    expect(r.erro).toContain("Invalid taxId");
    expect(banco.atualizados).toEqual([]);
  });
});
