"use client";

import { useEffect, useState } from "react";
import { useConta } from "./conta";
import { supabaseNavegador } from "./supabase/navegador";

/**
 * O aluno é Pro? Pergunta ao banco pela função tem_acesso_pro (assinatura em
 * dia ou licença de empresa). Uma pergunta por aluno e por carregamento da
 * página, dividida entre todos os componentes que precisam da resposta.
 */
const respostas = new Map<string, Promise<boolean>>();

function perguntar(id: string) {
  if (!respostas.has(id))
    respostas.set(
      id,
      Promise.resolve(supabaseNavegador()?.rpc("tem_acesso_pro"))
        .then((r) => r?.data === true)
        .catch(() => false),
    );
  return respostas.get(id)!;
}

/**
 * - "carregando": ainda não sabemos (sessão ou resposta do banco a caminho);
 * - "pro": assinante (ou contas desligadas neste ambiente: sem contas não há
 *   como assinar, então nada fica trancado; é o caso do dev e dos testes e2e);
 * - "gratis": visitante ou aluno sem o Pro.
 */
export type AcessoPro = "carregando" | "pro" | "gratis";

export function useAcessoPro(): AcessoPro {
  const conta = useConta();
  const id = conta.estado === "logado" ? conta.id : null;
  const [resposta, setResposta] = useState<{ id: string; pro: boolean } | null>(null);
  useEffect(() => {
    if (!id) return;
    let vivo = true;
    void perguntar(id).then((pro) => vivo && setResposta({ id, pro }));
    return () => {
      vivo = false;
    };
  }, [id]);
  if (conta.estado === "desligada") return "pro";
  if (conta.estado === "carregando") return "carregando";
  if (!id) return "gratis";
  if (resposta?.id !== id) return "carregando";
  return resposta.pro ? "pro" : "gratis";
}

/** Atalho para o cabeçalho: true só quando já sabemos que é Pro (com contas ligadas). */
export function useEhPro(): boolean {
  const conta = useConta();
  return useAcessoPro() === "pro" && conta.estado === "logado";
}
