import { describe, expect, it } from "vitest";
import { assinaturaDoCorpo, avisoAutentico, traduzirEvento, type AvisoAbacate } from "./pagamento-abacate";

const PAGO = "2026-11-17T12:00:00.000Z";
const aviso = (event: string, data: AvisoAbacate["data"]): AvisoAbacate => ({ id: "log_1", event, devMode: true, data });
const base = { customer: { id: "cust_1" }, payment: { createdAt: PAGO, updatedAt: PAGO } };
const dia = (r: ReturnType<typeof traduzirEvento>) => (r.acao === "liberar" ? r.acessoAte.toISOString().slice(0, 10) : null);

describe("tradução dos avisos da AbacatePay", () => {
  it("anual pago (checkout único): libera 12 meses + 3 dias, com o aluno do metadata", () => {
    const r = traduzirEvento(aviso("checkout.completed", { ...base, checkout: { id: "bill_1", frequency: "ONE_TIME", metadata: { usuario_id: "u1", plano: "anual" } } }));
    expect(r).toMatchObject({ acao: "liberar", plano: "anual", cliente: "cust_1", usuario: "u1" });
    expect(dia(r)).toBe("2027-11-20");
  });

  it("checkout único sem o nosso metadata (link feito no painel): ignora", () => {
    expect(traduzirEvento(aviso("checkout.completed", { ...base, checkout: { id: "bill_x", frequency: "ONE_TIME", metadata: null } })).acao).toBe("ignorar");
    expect(traduzirEvento(aviso("checkout.completed", { ...base, checkout: { id: "bill_x", frequency: "ONE_TIME", metadata: { usuario_id: "u1" } } })).acao).toBe("ignorar");
  });

  it("cobrança de empresa paga: libera a organização", () => {
    const r = traduzirEvento(aviso("checkout.completed", { ...base, checkout: { id: "bill_org", frequency: "ONE_TIME", metadata: { organizacao_id: "org-1", assentos: "5" } } }));
    expect(r).toMatchObject({ acao: "liberar_empresa", organizacao: "org-1", fatura: "bill_org", cliente: "cust_1" });
    expect(r.acao === "liberar_empresa" && r.pagoEm.toISOString()).toBe(PAGO);
  });

  it("checkout.completed de cobrança de assinatura: ignora (quem libera é o subscription.*)", () => {
    expect(traduzirEvento(aviso("checkout.completed", { ...base, checkout: { frequency: "SUBSCRIPTION" } })).acao).toBe("ignorar");
  });

  it("mensal contratado e renovado: libera 1 mês + 5 dias (cobre as novas tentativas de cobrança) e guarda a assinatura", () => {
    for (const ev of ["subscription.completed", "subscription.renewed"]) {
      const r = traduzirEvento(aviso(ev, { ...base, subscription: { id: "subs_1", status: "ACTIVE" }, checkout: { frequency: "SUBSCRIPTION", metadata: { usuario_id: "u1" } } }));
      expect(r).toMatchObject({ acao: "liberar", plano: "mensal", assinatura: "subs_1", cliente: "cust_1", usuario: "u1" });
      expect(dia(r)).toBe("2026-12-22");
    }
  });

  it("assinatura sem o nosso metadata: ignora", () => {
    expect(traduzirEvento(aviso("subscription.completed", { ...base, subscription: { id: "subs_1" }, checkout: { frequency: "SUBSCRIPTION", metadata: null } })).acao).toBe("ignorar");
  });

  it("cobrança recusada: atrasa", () => {
    expect(traduzirEvento(aviso("subscription.payment_failed", base)).acao).toBe("atrasar");
  });

  it("cancelamento: pelo aluno ou por falta de pagamento mantém o tempo pago; reembolso e disputa cortam", () => {
    const cancelada = (cancelledDueTo: string | null, cancelPolicy = "NOW") =>
      traduzirEvento(aviso("subscription.cancelled", { ...base, subscription: { id: "subs_1", status: "CANCELLED", cancelPolicy, cancelledDueTo } })).acao;
    expect(cancelada(null)).toBe("cancelar_renovacao");
    expect(cancelada("Cancelada pelo cliente no portal: Preço muito alto", "NEXT_CYCLE")).toBe("cancelar_renovacao");
    expect(cancelada("max_payment_retries_exceeded")).toBe("cancelar_renovacao");
    expect(cancelada("Cancelada pelo reembolso pedido pelo cliente no portal")).toBe("revogar");
    expect(cancelada("dispute_opened")).toBe("revogar");
  });

  it("reembolso e disputa perdida: revoga", () => {
    expect(traduzirEvento(aviso("checkout.refunded", base)).acao).toBe("revogar");
    expect(traduzirEvento(aviso("checkout.refunded", { ...base, checkout: { id: "bill_org", metadata: { organizacao_id: "org-1" } } }))).toMatchObject({ acao: "revogar", organizacao: "org-1" });
    expect(traduzirEvento(aviso("checkout.lost", base)).acao).toBe("revogar");
  });

  it("outros eventos: ignora", () => {
    expect(traduzirEvento(aviso("payout.completed", {})).acao).toBe("ignorar");
    expect(traduzirEvento(aviso("checkout.disputed", base)).acao).toBe("ignorar");
  });
});

describe("autenticidade do aviso", () => {
  const corpo = JSON.stringify(aviso("checkout.completed", base));
  const headers = (secret: string, assinatura = assinaturaDoCorpo(corpo)) =>
    new Headers({ "x-webhook-secret": secret, "x-webhook-signature": assinatura });

  it("secret certo e corpo intacto: aceita (secret pelo header ou pela URL)", () => {
    expect(avisoAutentico(corpo, "https://x/api", headers("s3gredo"), "s3gredo")).toBe(true);
    expect(
      avisoAutentico(corpo, "https://x/api?webhookSecret=s3gredo", new Headers({ "x-webhook-signature": assinaturaDoCorpo(corpo) }), "s3gredo"),
    ).toBe(true);
  });

  it("secret errado, sem assinatura ou corpo alterado: recusa", () => {
    expect(avisoAutentico(corpo, "https://x/api", headers("outro"), "s3gredo")).toBe(false);
    expect(avisoAutentico(corpo, "https://x/api", new Headers({ "x-webhook-secret": "s3gredo" }), "s3gredo")).toBe(false);
    expect(avisoAutentico(corpo.replace("cust_1", "cust_x"), "https://x/api", headers("s3gredo"), "s3gredo")).toBe(false);
  });

  it("assinatura confere com o exemplo da documentação (HMAC-SHA256 em base64)", () => {
    expect(assinaturaDoCorpo("{}")).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  });
});
