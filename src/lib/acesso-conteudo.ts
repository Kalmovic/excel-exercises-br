import type { Exercicio } from "@/content/schema";

/**
 * Paywall do Pro.
 *
 * Toda lição tem página pública (/exercicios/<slug>), gerada estática: o Google
 * indexa o título, o enunciado e a tabela de dados de todas, grátis ou Pro.
 * O que é do Pro é a planilha para resolver (com correção, dicas e explicação):
 * na lição Pro, os dados completos do exercício só chegam ao navegador pela rota
 * /api/exercicio/<slug>, que confere a assinatura no servidor. Quem não é Pro
 * vê o enunciado e um convite para assinar (ou para a lição grátis do módulo).
 *
 * Com false, tudo fica aberto (como na fase de testes, antes do Pro à venda).
 */
export const PAYWALL_ATIVO = true;

/** Aberto para quem não assina? */
export const exercicioLiberado = (e: Pick<Exercicio, "plano">) => e.plano === "free" || !PAYWALL_ATIVO;

/** A lição só abre com o Pro (a página existe, mas a planilha é trancada). */
export const exercicioTrancado = (e: Pick<Exercicio, "plano">) => !exercicioLiberado(e);

/**
 * A questão tem página própria em /exercicios/<slug>? As do teste do módulo
 * NÃO: o gabarito delas (solução, valor esperado, alternativa certa) não pode
 * chegar ao navegador. Elas só existem em /teste/<módulo>, sem o gabarito, com
 * a correção no servidor.
 */
export const temPaginaDeExercicio = (e: Pick<Exercicio, "plano" | "teste">) => !e.teste;
