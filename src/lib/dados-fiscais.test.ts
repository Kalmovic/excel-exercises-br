import { describe, expect, it } from "vitest";
import { cpfValido, dadosFiscaisSchema, documentoValido, formatarDocumento } from "./dados-fiscais";

describe("dados fiscais do aluno", () => {
  it("CPF: confere os dígitos verificadores", () => {
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("111.444.777-35")).toBe(true);
    expect(cpfValido("529.982.247-24")).toBe(false);
    expect(cpfValido("111.111.111-11")).toBe(false);
    expect(cpfValido("123")).toBe(false);
  });

  it("aceita CPF ou CNPJ e formata", () => {
    expect(documentoValido("11.222.333/0001-81")).toBe(true);
    expect(documentoValido("11.222.333/0001-82")).toBe(false);
    expect(formatarDocumento("52998224725")).toBe("529.982.247-25");
    expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81");
  });

  it("formulário: limpa máscaras e diz o que falta", () => {
    const ok = dadosFiscaisSchema.safeParse({
      nome: " Maria Santos ",
      documento: "529.982.247-25",
      cep: "20040-002",
      logradouro: "Av. Rio Branco",
      numero: "1",
      bairro: "Centro",
      cidade: "Rio de Janeiro",
      uf: "rj",
    });
    expect(ok.success && ok.data).toMatchObject({ nome: "Maria Santos", documento: "52998224725", cep: "20040002", uf: "RJ", complemento: null });
    const ruim = dadosFiscaisSchema.safeParse({ nome: "M", documento: "1", cep: "1", logradouro: "", numero: "", bairro: "", cidade: "", uf: "XX" });
    expect(ruim.success).toBe(false);
  });
});
