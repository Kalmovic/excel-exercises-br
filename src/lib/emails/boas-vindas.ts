/**
 * E-mail de boas-vindas ao Pro, no visual dos e-mails de login
 * (supabase/templates/). Função pura: recebe os dados e devolve assunto, HTML e texto.
 */
import { EMAIL_CONTATO } from "@/lib/empresa";
import { PRECO, URL_SITE } from "@/lib/site";

export type DadosBoasVindas = {
  plano: "mensal" | "anual";
  /** O vencimento real (sem a folga): "Renova em" no mensal, "Acesso até" no anual. */
  vencimento: Date;
  /** A nota fiscal desta compra foi pedida (fica em Minha conta para baixar). */
  comNota: boolean;
};

const dataBR = (d: Date) => d.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
const fonte = "font-family:Arial,Helvetica,sans-serif;";

const LIBERADO = [
  "A trilha inteira: todas as lições dos módulos, do básico ao PROCV, tabela dinâmica e gráficos",
  "Testes de cada módulo e os certificados, até o de Especialista em Excel",
  "Simulados de teste de vaga, com tempo, como nos processos seletivos",
  "Questões de concurso no estilo das bancas",
  "Prática extra em cada módulo",
];

export function emailBoasVindas({ plano, vencimento, comNota }: DadosBoasVindas) {
  const assunto = "Bem-vindo ao Planilhês Pro";
  const linhaPlano =
    plano === "mensal"
      ? `Plano mensal: renova em ${dataBR(vencimento)}. Você pode cancelar quando quiser em Minha conta.`
      : `Plano anual: acesso até ${dataBR(vencimento)}. Ele não renova sozinho.`;
  const nota = `A nota fiscal desta compra fica pronta em alguns minutos em Minha conta, na seção Notas fiscais, para baixar em PDF.`;
  const garantia = `Você tem ${PRECO.garantiaDias} dias de garantia: se não gostar, escreva para ${EMAIL_CONTATO} e devolvemos o valor.`;

  const texto = [
    "Seu Pro está liberado!",
    "",
    linhaPlano,
    "",
    "O que você já pode fazer:",
    ...LIBERADO.map((l) => `- ${l}`),
    "",
    `Continuar a trilha: ${URL_SITE}/trilha`,
    ...(comNota ? ["", nota, `Minha conta: ${URL_SITE}/conta`] : []),
    "",
    garantia,
    "",
    "Planilhês · exercícios de Excel na prática, em português",
    URL_SITE,
  ].join("\n");

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${assunto}</title>
</head>
<body style="margin:0;padding:0;background:#f7f7f2;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Seu Pro está liberado. ${comNota ? "A nota fiscal fica em Minha conta." : ""}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7f7f2;">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr>
          <td style="padding:0 4px 20px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="36" height="36" align="center" valign="middle" style="width:36px;height:36px;background:#16181d;border-radius:8px;font-family:'Courier New',Courier,monospace;font-size:20px;font-weight:bold;color:#ffd23f;line-height:36px;">=</td>
                <td style="padding-left:10px;${fonte}font-size:20px;font-weight:bold;color:#16181d;">Planilhês</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="background:#ffffff;border:1px solid #e4e4dc;border-radius:16px;padding:32px 28px;">
            <p style="margin:0 0 12px;"><span style="display:inline-block;background:#ffd23f;border-radius:999px;padding:4px 12px;${fonte}font-size:13px;font-weight:bold;color:#16181d;">Pro</span></p>
            <h1 style="margin:0 0 12px;${fonte}font-size:26px;line-height:1.25;color:#16181d;">Seu Pro está liberado!</h1>
            <p style="margin:0 0 20px;${fonte}font-size:16px;line-height:1.5;color:#4a4e57;">${linhaPlano}</p>
            <p style="margin:0 0 8px;${fonte}font-size:15px;font-weight:bold;color:#16181d;">O que você já pode fazer:</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              ${LIBERADO.map(
                (l) => `<tr><td width="22" valign="top" style="width:22px;padding:4px 0;${fonte}font-size:15px;color:#0f766e;font-weight:bold;">✓</td><td style="padding:4px 0;${fonte}font-size:15px;line-height:1.45;color:#4a4e57;">${l}</td></tr>`,
              ).join("\n              ")}
            </table>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;">
              <tr>
                <td style="background:#16181d;border-radius:10px;">
                  <a href="${URL_SITE}/trilha" style="display:inline-block;padding:14px 22px;${fonte}font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">Continuar a trilha →</a>
                </td>
              </tr>
            </table>
            ${
              comNota
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;background:#fff6cc;border-radius:12px;">
              <tr>
                <td style="padding:16px 18px;${fonte}font-size:15px;line-height:1.5;color:#16181d;">
                  <strong>Nota fiscal</strong><br>
                  A nota desta compra fica pronta em alguns minutos em <a href="${URL_SITE}/conta" style="color:#0f766e;font-weight:bold;">Minha conta</a>, na seção <strong>Notas fiscais</strong>, para baixar em PDF.
                </td>
              </tr>
            </table>`
                : ""
            }
          </td>
        </tr>
        <tr>
          <td style="padding:20px 4px 0;${fonte}font-size:13px;line-height:1.5;color:#4a4e57;">
            <p style="margin:0;">${garantia.replace(EMAIL_CONTATO, `<a href="mailto:${EMAIL_CONTATO}" style="color:#0f766e;">${EMAIL_CONTATO}</a>`)}</p>
            <p style="margin:12px 0 0;color:#8a8d94;">Planilhês · exercícios de Excel na prática, em português<br><a href="${URL_SITE}" style="color:#0f766e;text-decoration:none;">planilhes.com.br</a></p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
  return { assunto, html, texto };
}
