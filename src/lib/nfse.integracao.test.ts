/**
 * Teste de ponta a ponta da NFS-e contra o sandbox do Asaas, a partir de um aviso
 * da AbacatePay (Modo Teste) no formato documentado. Não roda na suíte normal
 * (precisa de rede e da chave). Para rodar:
 *
 *   NFSE_INTEGRACAO=1 ASAAS_API_KEY=... NFSE_SERVICO_CODIGO=01.05.01 NFSE_NBS=115062100 NFSE_ISS=2.01 \
 *     npx vitest run src/lib/nfse.integracao.test.ts
 *
 * Emite a nota do anual, espera a prefeitura (simulada) autorizar, repete o
 * aviso (não pode sair outra nota) e cancela, como no reembolso.
 */
import { appendFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { AvisoAbacate } from "./pagamento-abacate";

vi.mock("server-only", () => ({}));
const { cancelarNotas, emitirNota } = await import("./nfse");
type LinhaNota = import("./nfse").LinhaNota;
type Tomador = import("./nfse").Tomador;

const ligado = process.env.NFSE_INTEGRACAO === "1";
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Resumo do teste (o vitest esconde o console): NFSE_RELATORIO=<arquivo>. */
const relatar = (linha: string) => process.env.NFSE_RELATORIO && appendFileSync(process.env.NFSE_RELATORIO, `${linha}\n`);

function cpfValido() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  for (const n of [10, 11]) {
    const r = (d.reduce((s, x, i) => s + x * (n - i), 0) * 10) % 11;
    d.push(r === 10 ? 0 : r);
  }
  return d.join("");
}

async function asaas(caminho: string) {
  const url = process.env.ASAAS_URL || "https://api-sandbox.asaas.com/v3";
  const r = await fetch(`${url}/${caminho}`, { headers: { access_token: process.env.ASAAS_API_KEY ?? "", "User-Agent": "planilhes" } });
  return r.json() as Promise<Record<string, string>>;
}

describe.runIf(ligado)("NFS-e de ponta a ponta (aviso da AbacatePay + Asaas sandbox)", () => {
  it("anual pago → nota autorizada → aviso repetido não duplica → reembolso cancela a nota", { timeout: 240_000 }, async () => {
    const checkout = `bill_teste_${Date.now()}`;
    const usuario = crypto.randomUUID();
    const linhas = new Map<string, LinhaNota>();
    const registro = {
      buscar: async (o: string) => linhas.get(o) ?? null,
      salvar: async ({ origem, ...c }: Partial<LinhaNota> & { origem: string }) => {
        linhas.set(origem, { ...(linhas.get(origem) ?? ({} as LinhaNota)), origem, ...c } as LinhaNota);
      },
      porPagamento: async (p: string) => [...linhas.values()].filter((l) => l.pagamento === p).reverse(),
    };
    // O que o aluno informou no /assinar (tabela dados_fiscais).
    const cpf = cpfValido();
    const tomador: Tomador = {
      nome: "Aluno Teste Planilhês",
      cpfCnpj: cpf,
      email: "aluno-teste@example.com",
      cep: "20040020",
      endereco: "Avenida Rio Branco",
      numero: "1",
      complemento: "sala 101",
      bairro: "Centro",
    };
    // checkout.completed do anual, como a AbacatePay manda no Modo Teste.
    const agora = new Date().toISOString();
    const aviso = {
      id: `log_teste_${Date.now()}`,
      event: "checkout.completed",
      devMode: true,
      data: {
        checkout: { id: checkout, frequency: "ONE_TIME", amount: 23880, paidAmount: 23880, status: "PAID", metadata: { usuario_id: usuario, plano: "anual" } },
        customer: { id: "cust_teste", email: tomador.email, taxId: "529.***.247-**" },
        payment: { createdAt: agora, updatedAt: agora },
      },
    } as unknown as AvisoAbacate;

    // 1. Emite (o tomador vem do nosso banco, não do aviso).
    expect(await emitirNota(aviso, { registro, tomador: async () => tomador })).toBe("emitida");
    const linha = linhas.get(checkout)!;
    expect(linha).toMatchObject({ status: "emitida", valor: 238.8, usuario_id: usuario, pagamento: checkout });
    relatar(`emitida: nota ${linha.asaas_nota}, valor ${linha.valor}, descrição "${linha.descricao}"`);

    // 2. A AbacatePay reenvia o mesmo aviso: nenhuma nota nova.
    expect(await emitirNota(aviso, { registro, tomador: async () => tomador })).toBe("ja_emitida");
    relatar("aviso repetido: ja_emitida (sem nota nova)");

    // 3. A prefeitura (simulada no sandbox) autoriza.
    let nota: Record<string, string> = {};
    for (let i = 0; i < 30 && nota.status !== "AUTHORIZED"; i++) {
      nota = await asaas(`invoices/${linha.asaas_nota}`);
      if (nota.status !== "AUTHORIZED") await espera(4000);
    }
    relatar(`prefeitura: ${nota.status}, número ${nota.number ?? "-"}, PDF ${nota.pdfUrl ?? "-"}`);
    expect(nota.status).toBe("AUTHORIZED");
    expect(nota.externalReference).toBe(checkout);
    const cliente = await asaas(`customers/${nota.customer}`);
    expect(cliente.cpfCnpj).toBe(cpf);
    relatar(`tomador no Asaas: ${cliente.name}, CPF confere, CEP ${cliente.postalCode}`);

    // 4. Reembolso: cancela a nota daquele checkout.
    expect(await cancelarNotas(checkout, registro)).toBe(1);
    let cancelada: Record<string, string> = {};
    for (let i = 0; i < 30 && cancelada.status !== "CANCELED"; i++) {
      cancelada = await asaas(`invoices/${linha.asaas_nota}`);
      if (cancelada.status !== "CANCELED") await espera(4000);
    }
    relatar(`cancelamento: ${cancelada.status}`);
    expect(cancelada.status).toBe("CANCELED");
  });
});
