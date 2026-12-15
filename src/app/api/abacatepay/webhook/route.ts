import { after, NextResponse } from "next/server";
import { abacate } from "@/lib/abacatepay";
import { emailConfigurado, enviarEmail } from "@/lib/email";
import { emailBoasVindas } from "@/lib/emails/boas-vindas";
import { EMAIL_CONTATO } from "@/lib/empresa";
import { vencimentoReal } from "@/lib/vencimento";
import { cancelarNotas, emitirNota, nfseConfigurada } from "@/lib/nfse";
import { registroSupabase, tomadorDoBanco } from "@/lib/nfse-registro";
import { avisoAutentico, traduzirEvento, type AvisoAbacate } from "@/lib/pagamento-abacate";
import { supabaseAdmin } from "@/lib/supabase/admin";

/**
 * Avisos da AbacatePay (pagamento, renovação, cancelamento, reembolso), do
 * aluno e da licença de empresa (checkout com metadata.organizacao_id).
 *
 * Segurança: cada aviso traz o secret do webhook (ABACATEPAY_WEBHOOK_SECRET) e
 * a assinatura HMAC do corpo. Sem as duas, respondemos 401 e nada é aplicado.
 *
 * Retentativas: a AbacatePay reenvia quando respondemos 5xx. O id do aviso é o
 * mesmo nos reenvios, e as funções do banco não aplicam o mesmo id duas vezes.
 */
export async function POST(request: Request) {
  const secret = process.env.ABACATEPAY_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ erro: "webhook não configurado" }, { status: 503 });
  const corpo = await request.text(); // o corpo cru: qualquer mudança invalida a assinatura
  if (!avisoAutentico(corpo, request.url, request.headers, secret)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  let aviso: AvisoAbacate;
  try {
    aviso = JSON.parse(corpo) as AvisoAbacate;
    if (!aviso?.id || !aviso.event || typeof aviso.data !== "object") throw new Error();
  } catch {
    return NextResponse.json({ erro: "aviso inválido" }, { status: 400 });
  }

  const traduzida = traduzirEvento(aviso);
  const banco = supabaseAdmin();
  // Trava do Modo Teste: pagamento simulado só libera o Pro para conta de admin.
  // (Com a chave de teste no site, qualquer um poderia clicar em "Simular Pagamento".)
  const recusado = aviso.devMode !== false && traduzida.acao === "liberar" && !(await ehContaAdmin(traduzida.usuario));
  if (recusado) console.error(JSON.stringify({ tipo: "pagamento_teste_recusado", evento: aviso.event, id: aviso.id }));
  const acao = recusado ? ({ acao: "ignorar" } as const) : traduzida;
  const comum = { p_evento_id: aviso.id, p_tipo: aviso.event, p_payload: aviso.data };
  let resultado: string | null = null;
  let error: { message: string } | null = null;

  // Empresa: cobrança paga ativa a organização; reembolso ou disputa cancela.
  // Cliente que não é de empresa ("nao_empresa", sem registrar nada) segue o caminho do aluno.
  let empresa = false;
  if (acao.acao === "liberar_empresa") {
    empresa = true;
    ({ data: resultado, error } = await banco.rpc("registrar_pagamento_empresa", {
      ...comum,
      p_acao: "liberar",
      p_organizacao: acao.organizacao,
      p_cliente: acao.cliente,
      p_fatura: acao.fatura,
      p_pago_em: acao.pagoEm.toISOString(),
    }));
  } else if (acao.acao === "revogar" && (acao.organizacao || acao.cliente)) {
    ({ data: resultado, error } = await banco.rpc("registrar_pagamento_empresa", {
      ...comum,
      p_acao: "cancelar",
      p_organizacao: acao.organizacao,
      p_cliente: acao.cliente,
    }));
    empresa = !error && resultado !== "nao_empresa";
  }
  if (!empresa && !error) {
    const comAluno = acao.acao !== "ignorar" && acao.acao !== "liberar_empresa";
    ({ data: resultado, error } = await banco.rpc("registrar_pagamento", {
      ...comum,
      p_acao: acao.acao === "liberar_empresa" ? "ignorar" : acao.acao,
      p_cliente: comAluno ? acao.cliente : null,
      p_usuario: comAluno ? acao.usuario : null,
      p_plano: acao.acao === "liberar" ? acao.plano : null,
      p_acesso_ate: acao.acao === "liberar" ? acao.acessoAte.toISOString() : null,
      p_assinatura: acao.acao === "liberar" ? (acao.assinatura ?? null) : null,
    }));
  }
  if (error) {
    console.error(JSON.stringify({ tipo: "erro_webhook_abacate", evento: aviso.event, id: aviso.id, mensagem: error.message }));
    return NextResponse.json({ erro: "falha ao aplicar" }, { status: 500 });
  }

  // Reembolso ou disputa do aluno: além de cortar o acesso (no banco), para de cobrar o mensal.
  if (resultado === "aplicado" && !empresa && acao.acao === "revogar") await pararDeCobrar(acao.cliente, acao.usuario);

  // Nota fiscal (NFS-e pelo Asaas). "repetido": a AbacatePay reenviou o aviso,
  // talvez porque a nota falhou da outra vez; emitirNota não emite duas vezes.
  let nota: string | null = null;
  if (nfseConfigurada()) {
    const registro = registroSupabase(banco);
    if ((acao.acao === "liberar" || acao.acao === "liberar_empresa") && (resultado === "aplicado" || resultado === "repetido")) {
      try {
        nota = await emitirNota(aviso, { registro, tomador: tomadorDoBanco(banco) });
      } catch (e) {
        // 500: a AbacatePay reenvia; o acesso já foi liberado e não é aplicado de novo.
        console.error(JSON.stringify({ tipo: "erro_nfse", evento: aviso.event, id: aviso.id, mensagem: String(e) }));
        return NextResponse.json({ erro: "falha ao emitir a nota" }, { status: 500 });
      }
    }
    const checkout = aviso.data.checkout?.id;
    if (acao.acao === "revogar" && resultado === "aplicado" && checkout)
      await cancelarNotas(checkout, registro).catch((e) => console.error(JSON.stringify({ tipo: "erro_cancelar_nfse", mensagem: String(e) })));
  }

  // Boas-vindas ao Pro: só na contratação (o anual pago ou a 1ª cobrança do mensal), não
  // nas renovações. Depois da resposta (after): o e-mail não atrasa nem derruba o aviso.
  const contratacao = aviso.event === "checkout.completed" || aviso.event === "subscription.completed";
  if (acao.acao === "liberar" && resultado === "aplicado" && contratacao && acao.usuario && emailConfigurado()) {
    const { usuario, plano, acessoAte } = acao;
    const comNota = nota === "emitida" || nota === "ja_emitida";
    after(() => mandarBoasVindas(usuario, plano, acessoAte, comNota, aviso.id));
  }

  console.log(JSON.stringify({ tipo: "webhook_abacate", evento: aviso.event, id: aviso.id, acao: acao.acao, empresa, resultado, teste: aviso.devMode }));
  return NextResponse.json({ ok: true, resultado });
}

async function pararDeCobrar(cliente: string | null, usuario: string | null) {
  const consulta = supabaseAdmin().from("assinaturas").select("gateway_assinatura_id");
  const { data } = await (usuario ? consulta.eq("usuario_id", usuario) : consulta.eq("gateway_cliente_id", cliente ?? "")).maybeSingle<{
    gateway_assinatura_id: string | null;
  }>();
  if (!data?.gateway_assinatura_id) return;
  await abacate("/subscriptions/cancel", { id: data.gateway_assinatura_id }).catch((e) =>
    // Já cancelada (o reembolso pelo portal ou a disputa cancelam sozinhos): tudo bem.
    console.error(JSON.stringify({ tipo: "erro_cancelar_apos_reembolso", mensagem: String(e) })),
  );
}

async function ehContaAdmin(usuario: string | null) {
  if (!usuario) return false;
  const { data } = await supabaseAdmin().from("perfis").select("papel").eq("id", usuario).maybeSingle<{ papel: string }>();
  return data?.papel === "admin";
}

async function mandarBoasVindas(usuario: string, plano: "mensal" | "anual", acessoAte: Date, comNota: boolean, aviso: string) {
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(usuario);
    const para = data.user?.email;
    if (!para) return;
    const e = emailBoasVindas({ plano, vencimento: vencimentoReal(acessoAte.toISOString(), plano), comNota });
    // Idempotency-Key: se a AbacatePay reenviar o aviso, o Resend não manda de novo.
    const id = await enviarEmail({ para, assunto: e.assunto, html: e.html, texto: e.texto, responderPara: EMAIL_CONTATO, chave: `boas-vindas-${aviso}` });
    console.log(JSON.stringify({ tipo: "email_boas_vindas", aviso, id, comNota }));
  } catch (e) {
    console.error(JSON.stringify({ tipo: "erro_email_boas_vindas", aviso, mensagem: String(e) }));
  }
}
