import { NextResponse } from "next/server";
import { abacate } from "@/lib/abacatepay";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { usuarioAtual } from "@/lib/supabase/servidor";

/**
 * Cancela a renovação do mensal. Na AbacatePay o cancelamento pela API vale na
 * hora (nenhuma cobrança nova), mas aqui o tempo já pago continua valendo:
 * o acesso vai até `acesso_ate`, que não muda.
 */
export async function POST() {
  const usuario = await usuarioAtual();
  if (!usuario) return NextResponse.json({ erro: "Entre na sua conta." }, { status: 401 });
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("assinaturas")
    .select("gateway_assinatura_id, acesso_ate")
    .eq("usuario_id", usuario.id)
    .maybeSingle<{ gateway_assinatura_id: string | null; acesso_ate: string | null }>();
  if (!data?.gateway_assinatura_id) return NextResponse.json({ erro: "Não há renovação automática para cancelar." }, { status: 400 });
  try {
    await abacate("/subscriptions/cancel", { id: data.gateway_assinatura_id });
  } catch (e) {
    // Já cancelada lá (ex.: tentativas de cobrança esgotadas): segue e marca aqui.
    if (!/not active/i.test(String(e))) {
      console.error(JSON.stringify({ tipo: "erro_cancelar", mensagem: String(e) }));
      return NextResponse.json({ erro: "Não deu certo agora. Tente de novo em alguns minutos." }, { status: 502 });
    }
  }
  // O webhook (subscription.cancelled) também marca; aqui já mostramos na hora.
  await admin.from("assinaturas").update({ status: "cancelada", atualizado_em: new Date().toISOString() }).eq("usuario_id", usuario.id);
  return NextResponse.json({ acesso_ate: data.acesso_ate });
}
