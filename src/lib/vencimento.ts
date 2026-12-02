/**
 * Folga depois do período pago (o Pro continua alguns dias além do vencimento).
 * No mensal, a AbacatePay tenta de novo uma cobrança recusada até 3 vezes, a
 * cada 2 dias (até ~4 dias depois do vencimento): 5 dias cobrem todas as
 * tentativas sem cortar o Pro no meio. O anual não tem novas tentativas.
 *
 * Sem dependências: usado no webhook (servidor) e em Minha conta (navegador).
 */
export const TOLERANCIA_DIAS = { mensal: 5, anual: 3 } as const;
const DIA = 24 * 60 * 60 * 1000;

/**
 * O vencimento de verdade (o fim do período pago), a partir de `acesso_ate`,
 * que já inclui a folga. É o que o aluno vê: "Renova em…", "Acesso até…".
 */
export function vencimentoReal(acessoAte: string, plano: string): Date {
  const folga = plano === "mensal" ? TOLERANCIA_DIAS.mensal : TOLERANCIA_DIAS.anual;
  return new Date(new Date(acessoAte).getTime() - folga * DIA);
}
