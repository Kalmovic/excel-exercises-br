import { beforeEach, describe, expect, it, vi } from "vitest";

const pro = { atual: false };
vi.mock("@/lib/acesso", () => ({ usuarioEhPro: async () => pro.atual }));
vi.mock("@/lib/supabase/config", () => ({ contasLigadas: () => true }));

const { GET } = await import("./route");
const pedir = (slug: string) => GET(new Request(`http://x/api/exercicio/${slug}`), { params: Promise.resolve({ slug }) } as never);

describe("exercício completo só para o Pro", () => {
  beforeEach(() => {
    pro.atual = false;
  });

  it("lição Pro: 402 para quem não assina (a resposta não sai do servidor)", async () => {
    const r = await pedir("somase-total-da-ana");
    expect(r.status).toBe(402);
    expect(JSON.stringify(await r.json())).not.toContain("SOMASE(");
  });

  it("lição Pro com Pro: 200 com o exercício completo", async () => {
    pro.atual = true;
    const r = await pedir("somase-total-da-ana");
    expect(r.status).toBe(200);
    expect(((await r.json()) as { exercicio: { slug: string } }).exercicio.slug).toBe("somase-total-da-ana");
  });

  it("1º exercício do módulo: grátis para todos; questão do teste do módulo: não existe aqui", async () => {
    expect((await pedir("cont-valores-vendas")).status).toBe(200);
    expect((await pedir("teste-fundamentos-1")).status).toBe(404);
  });
});
