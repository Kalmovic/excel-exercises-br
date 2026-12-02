/**
 * Avisos (webhooks v2) da AbacatePay: conferir se vieram mesmo dela e traduzir
 * cada um numa ação simples para o banco (função registrar_pagamento).
 * Funções puras: fáceis de testar com avisos de exemplo.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type AcaoPagamento =
  | { acao: "ignorar" }
  | { acao: "liberar"; cliente: string | null; usuario: string | null; plano: "mensal" | "anual"; acessoAte: Date; assinatura?: string | null }
  /** Cobrança da licença de empresa (gerada no admin, src/lib/fatura-empresa.ts), paga. */
  | { acao: "liberar_empresa"; organizacao: string; cliente: string | null; fatura: string; pagoEm: Date }
  | { acao: "atrasar" | "cancelar_renovacao" | "reativar"; cliente: string | null; usuario: string | null }
  /** Reembolso ou disputa. `organizacao`: a cobrança era de uma empresa. */
  | { acao: "revogar"; cliente: string | null; usuario: string | null; organizacao: string | null };

/** O envelope de todo aviso. `data` muda por evento; lemos só o que usamos. */
export type AvisoAbacate = {
  id: string;
  event: string;
  devMode?: boolean;
  data: {
    checkout?: { id?: string; frequency?: string; metadata?: Record<string, unknown> | null } | null;
    customer?: { id?: string } | null;
    subscription?: { id?: string; status?: string; cancelPolicy?: string | null; cancelledDueTo?: string | null } | null;
    payment?: { createdAt?: string; updatedAt?: string } | null;
  };
};

/**
 * Chave pública da AbacatePay para a assinatura do corpo (X-Webhook-Signature).
 * É a mesma para todas as contas, publicada na documentação
 * (docs.abacatepay.com/pages/notificacoes/seguranca). Por ser pública, ela só
 * prova que o corpo não mudou no caminho; quem prova a ORIGEM é o secret.
 */
const CHAVE_PUBLICA_ABACATE =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";

/** Comparação em tempo constante: não "vaza" quantos caracteres bateram. */
function iguais(a: string, b: string) {
  const A = Buffer.from(a, "utf8");
  const B = Buffer.from(b, "utf8");
  return A.length === B.length && timingSafeEqual(A, B);
}

export const assinaturaDoCorpo = (corpo: string) => createHmac("sha256", CHAVE_PUBLICA_ABACATE).update(corpo).digest("base64");

/**
 * As duas provas do aviso:
 * 1. o secret (que só nós e a AbacatePay conhecemos) no header ou na URL;
 * 2. a assinatura HMAC do corpo EXATO recebido.
 */
export function avisoAutentico(corpo: string, url: string, headers: Headers, secret: string) {
  const recebido = headers.get("x-webhook-secret") ?? new URL(url).searchParams.get("webhookSecret") ?? "";
  if (!iguais(recebido, secret)) return false;
  return iguais(headers.get("x-webhook-signature") ?? "", assinaturaDoCorpo(corpo));
}

/**
 * Dias de folga depois do período pago. No mensal, a AbacatePay tenta de novo
 * uma cobrança recusada até 3 vezes, a cada 2 dias (até ~4 dias depois do
 * vencimento): 5 dias cobrem todas as tentativas sem cortar o Pro no meio.
 */
const TOLERANCIA_DIAS = 3;
const TOLERANCIA_MENSAL_DIAS = 5;
const DIA = 24 * 60 * 60 * 1000;

function somarMeses(base: Date, meses: number, tolerancia = TOLERANCIA_DIAS) {
  const d = new Date(base);
  d.setUTCMonth(d.getUTCMonth() + meses);
  return new Date(d.getTime() + tolerancia * DIA);
}

const texto = (x: unknown) => (typeof x === "string" && x ? x : null);

export function traduzirEvento(aviso: AvisoAbacate, agora = new Date()): AcaoPagamento {
  const d = aviso.data ?? {};
  const cliente = texto(d.customer?.id);
  const meta = d.checkout?.metadata ?? {};
  const usuario = texto(meta.usuario_id);
  const organizacao = texto(meta.organizacao_id);
  const quando = new Date(d.payment?.updatedAt ?? d.payment?.createdAt ?? agora);
  const quem = { cliente, usuario };

  switch (aviso.event) {
    // Anual: pagamento único (Pix ou cartão parcelado). Cada cobrança de
    // assinatura também gera um checkout.completed; esse é tratado pelos
    // eventos subscription.* e aqui é ignorado.
    // Só libera o que o NOSSO servidor criou: o metadata (aluno e plano, ou a
    // organização) vem do checkout criado em /api/assinatura ou no admin. Um link
    // de pagamento feito no painel não tem esses campos e é ignorado.
    case "checkout.completed": {
      const checkout = texto(d.checkout?.id);
      if (d.checkout?.frequency !== "ONE_TIME" || !checkout) return { acao: "ignorar" };
      if (organizacao) return { acao: "liberar_empresa", organizacao, cliente, fatura: checkout, pagoEm: quando };
      if (meta.plano !== "anual" || !usuario) return { acao: "ignorar" };
      return { acao: "liberar", ...quem, plano: "anual", acessoAte: somarMeses(quando, 12) };
    }

    // Mensal: a contratação e cada renovação paga liberam mais um mês.
    case "subscription.completed":
    case "subscription.renewed":
      if (!usuario) return { acao: "ignorar" }; // só a assinatura criada por /api/assinatura
      return { acao: "liberar", ...quem, plano: "mensal", acessoAte: somarMeses(quando, 1, TOLERANCIA_MENSAL_DIAS), assinatura: texto(d.subscription?.id) };

    // Cobrança recusada: a AbacatePay tenta de novo; o acesso continua até a data paga.
    case "subscription.payment_failed":
      return { acao: "atrasar", ...quem };

    case "subscription.cancelled": {
      const motivo = d.subscription?.cancelledDueTo ?? "";
      // Reembolso pedido pelo cliente ou disputa (chargeback): corta na hora.
      if (motivo === "dispute_opened" || /reembolso/i.test(motivo)) return { acao: "revogar", ...quem, organizacao: null };
      // Os demais (o aluno cancelou pelo nosso botão, tentativas esgotadas...):
      // para de renovar, e o tempo já pago continua valendo.
      return { acao: "cancelar_renovacao", ...quem };
    }

    // Reembolso (garantia de 7 dias) ou disputa perdida: o acesso termina.
    case "checkout.refunded":
    case "checkout.lost":
      return { acao: "revogar", ...quem, organizacao };

    default:
      return { acao: "ignorar" };
  }
}
