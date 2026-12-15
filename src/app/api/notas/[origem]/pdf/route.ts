import { NextResponse } from "next/server";
import { asaasDeProducao, ErroAsaas, nfseConfigurada, pdfDaNota } from "@/lib/nfse";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { usuarioAtual } from "@/lib/supabase/servidor";

/**
 * Baixar a nota: confere que é do aluno logado e redireciona para o PDF no Asaas
 * (o link é pedido na hora; não guardamos).
 */
export async function GET(request: Request, { params }: RouteContext<"/api/notas/[origem]/pdf">) {
  const { origem } = await params;
  const usuario = await usuarioAtual();
  if (!usuario) return NextResponse.redirect(new URL("/entrar?proximo=/conta", request.url));
  if (!process.env.SUPABASE_SECRET_KEY || !nfseConfigurada()) return texto(503, "As notas fiscais não estão disponíveis agora.");
  const { data } = await supabaseAdmin()
    .from("notas_fiscais")
    .select("asaas_nota")
    .eq("origem", origem)
    .eq("usuario_id", usuario.id)
    .eq("producao", asaasDeProducao())
    .maybeSingle<{ asaas_nota: string | null }>();
  if (!data?.asaas_nota) return texto(404, "Nota não encontrada.");
  try {
    const pdf = await pdfDaNota(data.asaas_nota);
    if (!pdf) return texto(409, "A nota ainda está sendo registrada na prefeitura. Tente de novo em alguns minutos.");
    return NextResponse.redirect(pdf);
  } catch (e) {
    if (e instanceof ErroAsaas && e.status === 404) return texto(404, "Nota não encontrada.");
    console.error(JSON.stringify({ tipo: "erro_pdf_nota", mensagem: String(e) }));
    return texto(502, "Não conseguimos buscar a nota agora. Tente de novo em alguns minutos.");
  }
}

const texto = (status: number, mensagem: string) => new NextResponse(mensagem, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
