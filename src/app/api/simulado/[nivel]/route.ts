import { NextResponse } from "next/server";
import { simuladoPorSlug } from "@/content/simulados";
import { usuarioEhPro } from "@/lib/acesso";
import { PAYWALL_ATIVO } from "@/lib/acesso-conteudo";
import { contasLigadas } from "@/lib/supabase/config";

/**
 * As tarefas do simulado (com o que corrige), só para o Pro. A página é
 * estática; a prova chega por aqui. A explicação das tarefas não vai: o
 * resultado leva à lição da trilha, sem dar a resposta.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/simulado/[nivel]">) {
  const s = simuladoPorSlug((await params).nivel);
  if (!s) return NextResponse.json({ erro: "Simulado não encontrado." }, { status: 404 });
  if (PAYWALL_ATIVO && contasLigadas() && !(await usuarioEhPro()))
    return NextResponse.json({ erro: "O simulado faz parte do Pro." }, { status: 402 });
  const simulado = { ...s, questoes: s.questoes.map((q) => ({ ...q, explicacao: [] })) };
  return NextResponse.json({ simulado }, { headers: { "Cache-Control": "private, no-store" } });
}
