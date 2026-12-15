import "server-only";

/**
 * E-mails do site pelo Resend (API HTTP). Os de login continuam saindo pelo
 * Supabase (SMTP do Resend); estes são os que o próprio site manda.
 *
 * Variável de ambiente (Vercel → Production): RESEND_API_KEY, uma chave
 * "Sending access" restrita ao domínio planilhes.com.br. Sem ela, nada é
 * enviado (o resto do site funciona igual).
 */
export const REMETENTE = "Planilhês <nao-responda@planilhes.com.br>";

export const emailConfigurado = () => Boolean(process.env.RESEND_API_KEY);

export type Email = { para: string; assunto: string; html: string; texto: string; responderPara?: string; chave?: string };

/** Envia; devolve o id do Resend. `chave`: idempotência (o mesmo envio não sai duas vezes). */
export async function enviarEmail(e: Email): Promise<string> {
  const chave = process.env.RESEND_API_KEY;
  if (!chave) throw new Error("RESEND_API_KEY não configurada");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${chave}`,
      "Content-Type": "application/json",
      ...(e.chave ? { "Idempotency-Key": e.chave.slice(0, 256) } : {}),
    },
    body: JSON.stringify({
      from: REMETENTE,
      to: [e.para],
      subject: e.assunto,
      html: e.html,
      text: e.texto,
      ...(e.responderPara ? { reply_to: e.responderPara } : {}),
    }),
  });
  const json = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!r.ok || !json.id) throw new Error(`Resend ${r.status}: ${json.message ?? "sem resposta"}`);
  return json.id;
}
