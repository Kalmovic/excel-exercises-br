import { beforeEach, describe, expect, it, vi } from "vitest";
import { assinaturaDoCorpo } from "@/lib/pagamento-abacate";

const SECRET = "secret_de_teste_com_mais_de_32_caracteres";
const rpc = vi.fn();
const papel = { atual: "admin" };
const abacate = vi.fn(async () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({
    rpc,
    from: (tabela: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: tabela === "perfis" ? { papel: papel.atual } : { gateway_assinatura_id: "subs_1" } }) }),
      }),
    }),
  }),
}));
vi.mock("@/lib/abacatepay", () => ({ abacate }));

const enviar = (aviso: object, { secret = SECRET, mexer }: { secret?: string; mexer?: (c: string) => string } = {}) => {
  const corpo = JSON.stringify(aviso);
  return new Request("https://planilhes.com.br/api/abacatepay/webhook", {
    method: "POST",
    headers: { "x-webhook-secret": secret, "x-webhook-signature": assinaturaDoCorpo(corpo) },
    body: mexer ? mexer(corpo) : corpo,
  });
};
const anualPago = {
  id: "log_1",
  event: "checkout.completed",
  devMode: true,
  data: { checkout: { id: "bill_1", frequency: "ONE_TIME", metadata: { usuario_id: "u1", plano: "anual" } }, customer: { id: "cust_1" }, payment: { createdAt: new Date().toISOString() } },
};

describe("webhook da AbacatePay", async () => {
  vi.stubEnv("ABACATEPAY_WEBHOOK_SECRET", SECRET);
  const { POST } = await import("./route");
  beforeEach(() => {
    rpc.mockReset();
    papel.atual = "admin";
    abacate.mockClear();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("sem secret, com secret errado ou corpo alterado: 401 e nada no banco", async () => {
    expect((await POST(new Request("https://x", { method: "POST", body: JSON.stringify(anualPago) }))).status).toBe(401);
    expect((await POST(enviar(anualPago, { secret: "outro" }))).status).toBe(401);
    expect((await POST(enviar(anualPago, { mexer: (c) => c.replace('"u1"', '"atacante"') }))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("aviso válido: vira a ação no banco", async () => {
    rpc.mockResolvedValue({ data: "aplicado", error: null });
    expect((await POST(enviar(anualPago))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "registrar_pagamento",
      expect.objectContaining({ p_evento_id: "log_1", p_acao: "liberar", p_cliente: "cust_1", p_usuario: "u1", p_plano: "anual" }),
    );
    expect(abacate).not.toHaveBeenCalled();
  });

  it("Modo Teste: pagamento simulado de quem não é admin não libera o Pro", async () => {
    rpc.mockResolvedValue({ data: "ignorado", error: null });
    papel.atual = "aluno";
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await POST(enviar(anualPago))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("registrar_pagamento", expect.objectContaining({ p_acao: "ignorar" }));
    // Em produção (devMode false), libera normalmente.
    rpc.mockClear();
    await POST(enviar({ ...anualPago, id: "log_prod", devMode: false }));
    expect(rpc).toHaveBeenCalledWith("registrar_pagamento", expect.objectContaining({ p_acao: "liberar" }));
  });

  it("reembolso do aluno: não é empresa, revoga no banco e cancela a assinatura na AbacatePay", async () => {
    rpc.mockImplementation(async (f: string) => ({ data: f === "registrar_pagamento_empresa" ? "nao_empresa" : "aplicado", error: null }));
    await POST(enviar({ ...anualPago, id: "log_2", event: "checkout.refunded" }));
    expect(rpc).toHaveBeenCalledWith("registrar_pagamento", expect.objectContaining({ p_acao: "revogar", p_usuario: "u1" }));
    expect(abacate).toHaveBeenCalledWith("/subscriptions/cancel", { id: "subs_1" });
  });

  it("cobrança de empresa paga: ativa a organização (sem passar pelo aluno)", async () => {
    rpc.mockResolvedValue({ data: "aplicado", error: null });
    const org = { ...anualPago, id: "log_org", data: { ...anualPago.data, checkout: { id: "bill_org", frequency: "ONE_TIME", metadata: { organizacao_id: "org-1" } } } };
    expect((await POST(enviar(org))).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("registrar_pagamento_empresa", expect.objectContaining({ p_acao: "liberar", p_organizacao: "org-1", p_fatura: "bill_org" }));
  });

  it("reembolso da empresa: cancela a organização e não mexe em assinatura de aluno", async () => {
    rpc.mockResolvedValue({ data: "aplicado", error: null });
    const org = { ...anualPago, id: "log_ref", event: "checkout.refunded", data: { ...anualPago.data, checkout: { id: "bill_org", metadata: { organizacao_id: "org-1" } } } };
    await POST(enviar(org));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("registrar_pagamento_empresa", expect.objectContaining({ p_acao: "cancelar", p_organizacao: "org-1" }));
    expect(abacate).not.toHaveBeenCalled();
  });

  it("aviso repetido: não cancela de novo", async () => {
    rpc.mockImplementation(async (f: string) => ({ data: f === "registrar_pagamento_empresa" ? "nao_empresa" : "repetido", error: null }));
    await POST(enviar({ ...anualPago, id: "log_2", event: "checkout.refunded" }));
    expect(abacate).not.toHaveBeenCalled();
  });

  it("erro no banco: 500 (a AbacatePay reenvia)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "caiu" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await POST(enviar(anualPago))).status).toBe(500);
  });
});
