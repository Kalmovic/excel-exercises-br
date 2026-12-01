import { z } from "zod";
import { UFS, apenasDigitos, cnpjValido, texto } from "./empresas";

/**
 * Dados da nota fiscal do aluno (tomador): CPF ou CNPJ e endereço com CEP.
 * Pedidos no /assinar antes do pagamento. A prefeitura exige o endereço, e a
 * AbacatePay usa os mesmos dados para pular a etapa de cadastro do checkout.
 */

/** CPF com os dois dígitos verificadores certos (11 números, não todos iguais). */
export function cpfValido(valor: string): boolean {
  const d = apenasDigitos(valor);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const digito = (base: string) => {
    const soma = [...base].reduce((s, n, i) => s + Number(n) * (base.length + 1 - i), 0);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = digito(d.slice(0, 9));
  return d.endsWith(`${d1}${digito(d.slice(0, 9) + d1)}`);
}

export const documentoValido = (valor: string) => {
  const d = apenasDigitos(valor);
  return d.length === 11 ? cpfValido(d) : cnpjValido(d);
};

export const dadosFiscaisSchema = z.object({
  nome: texto(2, 160, "Escreva seu nome completo."),
  documento: z.string().transform(apenasDigitos).refine(documentoValido, "CPF ou CNPJ inválido."),
  cep: z
    .string()
    .transform(apenasDigitos)
    .refine((s) => s.length === 8, "CEP com 8 números."),
  logradouro: texto(2, 200, "Escreva a rua."),
  numero: texto(1, 20, "Escreva o número (ou S/N)."),
  complemento: z.string().trim().max(100).optional().transform((s) => s || null),
  bairro: texto(2, 100, "Escreva o bairro."),
  cidade: texto(2, 100, "Escreva a cidade."),
  uf: z
    .string()
    .trim()
    .toUpperCase()
    .refine((s) => UFS.includes(s), "UF inválida."),
});

export type DadosFiscais = z.infer<typeof dadosFiscaisSchema>;

/** "52998224725" -> "529.982.247-25"; CNPJ -> "11.222.333/0001-81". */
export function formatarDocumento(valor: string) {
  const d = apenasDigitos(valor);
  return d.length === 11
    ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
    : d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}
