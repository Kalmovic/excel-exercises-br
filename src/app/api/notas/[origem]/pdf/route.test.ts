import { beforeEach, describe, expect, it, vi } from "vitest";

const sessao = { usuario: { id: "u1" } as { id: string } | null };
const linha = { atual: { asaas_nota: "inv_1" } as { asaas_nota: string } | null };
const filtros: [string, string][] = [];
vi.mock("@/lib/supabase/servidor", () => ({ usuarioAtual: async () => sessao.usuario }));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => {
    const q = {
      select: () => q,
      eq: (c: string, v: string) => (filtros.push([c, v]), q),
      maybeSingle: async () => ({ data: linha.atual }),
    };
    return { from: () => q };
  },
}));
vi.mock("@/lib/nfse", () => ({ nfseConfigurada: () => true, asaasDeProducao: () => false, ErroAsaas: class extends Error {}, pdfDaNota: async () => "https://sandbox.asaas.com/pdf/1" }));

const { GET } = await import("./route");
const pedir = () => GET(new Request("https://planilhes.com.br/api/notas/bill_1/pdf"), { params: Promise.resolve({ origem: "bill_1" }) } as never);

describe("baixar a nota", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "x");
  beforeEach(() => {
    sessao.usuario = { id: "u1" };
    linha.atual = { asaas_nota: "inv_1" };
    filtros.length = 0;
  });

  it("dono da nota: vai para o PDF; a busca filtra pelo aluno da sessão", async () => {
    const r = await pedir();
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("https://sandbox.asaas.com/pdf/1");
    expect(filtros).toContainEqual(["usuario_id", "u1"]);
    // Só notas do Asaas em uso (sandbox aqui): uma do outro ambiente não é achada.
    expect(filtros).toContainEqual(["producao", false]);
  });

  it("nota de outra pessoa (não achada para este aluno): 404; sem login: vai entrar", async () => {
    linha.atual = null;
    expect((await pedir()).status).toBe(404);
    sessao.usuario = null;
    expect((await pedir()).headers.get("location")).toContain("/entrar");
  });
});
