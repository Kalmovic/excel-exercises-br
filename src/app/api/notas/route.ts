import { NextResponse } from "next/server";
import { asaasDeProducao } from "@/lib/nfse";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { usuarioAtual } from "@/lib/supabase/servidor";

export type NotaDoAluno = { origem: string; descricao: string; valor: number; status: "emitida" | "cancelada"; criado_em: string };

/**
 * As notas fiscais do aluno logado, para Minha conta. A tabela notas_fiscais só
 * é lida com a chave secreta; aqui filtramos pelo aluno da sessão.
 */
export async function GET() {
  const usuario = await usuarioAtual();
  if (!usuario || !process.env.SUPABASE_SECRET_KEY) return NextResponse.json({ notas: [] });
  const { data, error } = await supabaseAdmin()
    .from("notas_fiscais")
    .select("origem, descricao, valor, status, criado_em")
    .eq("usuario_id", usuario.id)
    // Só as do Asaas que o site usa agora (as de teste, do sandbox, não abrem em produção).
    .eq("producao", asaasDeProducao())
    .in("status", ["emitida", "cancelada"])
    .order("criado_em", { ascending: false })
    .returns<NotaDoAluno[]>();
  if (error) return NextResponse.json({ notas: [] }, { status: 500 });
  return NextResponse.json({ notas: (data ?? []).map((n) => ({ ...n, valor: Number(n.valor) })) }, { headers: { "Cache-Control": "private, no-store" } });
}
