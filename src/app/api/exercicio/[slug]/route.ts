import { NextResponse } from "next/server";
import { exercicioPorSlug } from "@/content";
import { questaoPorSlug } from "@/content/concurso";
import { usuarioEhPro } from "@/lib/acesso";
import { exercicioTrancado, temPaginaDeExercicio } from "@/lib/acesso-conteudo";
import { contasLigadas } from "@/lib/supabase/config";

/**
 * O exercício completo (com o que corrige: solução, valores esperados, dicas e
 * explicação), para a planilha da lição Pro. A página da lição é estática e não
 * leva esses dados; quem resolve pede aqui, e o servidor confere o Pro.
 *
 * Sem contas neste ambiente (dev, testes e2e), não há como assinar: libera.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/exercicio/[slug]">) {
  const { slug } = await params;
  // Lição da trilha ou questão de concurso (as duas usam a mesma planilha).
  const ex = exercicioPorSlug(slug) ?? questaoPorSlug(slug);
  if (!ex || !temPaginaDeExercicio(ex)) return NextResponse.json({ erro: "Exercício não encontrado." }, { status: 404 });
  if (exercicioTrancado(ex) && contasLigadas() && !(await usuarioEhPro()))
    return NextResponse.json({ erro: "Esta lição faz parte do Pro." }, { status: 402 });
  return NextResponse.json({ exercicio: ex }, { headers: { "Cache-Control": "private, no-store" } });
}
