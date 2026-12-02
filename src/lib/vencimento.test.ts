import { describe, expect, it } from "vitest";
import { traduzirEvento } from "./pagamento-abacate";
import { vencimentoReal } from "./vencimento";

describe("vencimento real (sem a folga)", () => {
  const pago = "2026-11-17T12:00:00.000Z";
  const liberar = (event: string, checkout: object) => {
    const r = traduzirEvento({ id: "log", event, data: { customer: { id: "c" }, payment: { createdAt: pago }, subscription: { id: "s" }, checkout } as never });
    return r.acao === "liberar" ? r.acessoAte.toISOString() : "";
  };

  it("mensal: o dia em que renova (1 mês depois do pagamento)", () => {
    const ate = liberar("subscription.renewed", { frequency: "SUBSCRIPTION", metadata: { usuario_id: "u" } });
    expect(vencimentoReal(ate, "mensal").toISOString().slice(0, 10)).toBe("2026-12-17");
  });

  it("anual: 12 meses depois do pagamento", () => {
    const ate = liberar("checkout.completed", { id: "b", frequency: "ONE_TIME", metadata: { usuario_id: "u", plano: "anual" } });
    expect(vencimentoReal(ate, "anual").toISOString().slice(0, 10)).toBe("2027-11-17");
  });
});
