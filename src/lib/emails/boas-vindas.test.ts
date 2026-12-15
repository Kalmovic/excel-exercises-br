import { describe, expect, it } from "vitest";
import { URL_SITE } from "@/lib/site";
import { emailBoasVindas } from "./boas-vindas";

const vencimento = new Date("2027-12-15T12:00:00Z");

describe("e-mail de boas-vindas ao Pro", () => {
  it("anual com nota: data de acesso, o que libera, onde baixar a nota e a garantia", () => {
    const e = emailBoasVindas({ plano: "anual", vencimento, comNota: true });
    expect(e.assunto).toBe("Bem-vindo ao Planilhês Pro");
    for (const t of [e.texto, e.html]) {
      expect(t).toContain("acesso até 15 de dezembro de 2027");
      expect(t).toContain("Notas fiscais");
      expect(t).toContain("7 dias de garantia");
      expect(t).toContain(`${URL_SITE}/trilha`);
    }
  });

  it("mensal: data de renovação; sem nota (NFS-e desligada), não fala de nota", () => {
    const e = emailBoasVindas({ plano: "mensal", vencimento, comNota: false });
    expect(e.texto).toContain("renova em 15 de dezembro de 2027");
    expect(e.texto).not.toContain("Notas fiscais");
    expect(e.html).not.toContain("Notas fiscais");
  });
});
