"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { PainelInferior } from "@/components/site/PainelInferior";
import * as progresso from "@/lib/progresso";
import { useAcessoPro } from "@/lib/pro";

export type ModuloLateral = {
  slug: string;
  numero: number;
  titulo: string;
  licoes: { slug: string; titulo: string; versao: number; pro: boolean }[];
};

const lerTudo = () => JSON.stringify(progresso.lerTudo());

/**
 * A trilha ao lado do exercício: todos os módulos e lições, com o que já foi
 * feito e o cadeado das lições Pro (para quem não assina). Quem cai numa lição
 * trancada vê na hora onde está a lição grátis do módulo.
 * Telas grandes: coluna fixa à esquerda. Celular: botão que abre a lista num painel.
 */
export function TrilhaLateral({ modulos, atual, moduloAtual }: { modulos: ModuloLateral[]; atual: string; moduloAtual: string }) {
  const [aberto, setAberto] = useState(false);
  const m = modulos.find((x) => x.slug === moduloAtual);
  return (
    <>
      <aside
        className="hidden max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-3 lg:sticky lg:top-4 lg:block lg:self-start"
        aria-label="Trilha"
        data-testid="trilha-lateral"
      >
        <Lista modulos={modulos} atual={atual} moduloAtual={moduloAtual} />
      </aside>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-left text-sm font-medium lg:hidden"
        data-testid="abrir-trilha"
      >
        <span aria-hidden>☰</span>
        <span className="min-w-0 flex-1 truncate">{m ? `Módulo ${m.numero}: ${m.titulo}` : "Trilha"}</span>
        <span className="shrink-0 text-success">Ver lições</span>
      </button>
      {aberto && (
        <PainelInferior titulo="Trilha" aoFechar={() => setAberto(false)}>
          <Lista modulos={modulos} atual={atual} moduloAtual={moduloAtual} />
        </PainelInferior>
      )}
    </>
  );
}

function Lista({ modulos, atual, moduloAtual }: { modulos: ModuloLateral[]; atual: string; moduloAtual: string }) {
  const bruto = useSyncExternalStore(progresso.assinar, lerTudo, () => "{}");
  const tudo = JSON.parse(bruto) as Record<string, progresso.ProgressoExercicio>;
  const acesso = useAcessoPro();
  const trancado = acesso === "gratis";
  const feita = (l: ModuloLateral["licoes"][number]) => tudo[l.slug]?.versao === l.versao && tudo[l.slug]?.status === "concluido";

  return (
    <ol className="space-y-1 text-sm">
      {modulos.map((m) => {
        const feitas = m.licoes.filter(feita).length;
        return (
          <li key={m.slug}>
            <details open={m.slug === moduloAtual} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 font-semibold hover:bg-bg">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ink font-mono text-xs text-accent">{m.numero}</span>
                <span className="min-w-0 flex-1 truncate">{m.titulo}</span>
                <span className="text-xs font-normal text-muted">
                  {feitas}/{m.licoes.length}
                </span>
              </summary>
              <ol className="mt-0.5 mb-2 ml-3 space-y-0.5 border-l border-line pl-2">
                {m.licoes.map((l, i) => {
                  const eAtual = l.slug === atual;
                  const cadeado = l.pro && trancado;
                  return (
                    <li key={l.slug}>
                      <Link
                        href={`/exercicios/${l.slug}`}
                        aria-current={eAtual ? "page" : undefined}
                        className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${eAtual ? "bg-accent-soft font-semibold text-ink" : "text-ink hover:bg-bg"}`}
                        data-testid="licao-lateral"
                      >
                        <span
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${
                            feita(l) ? "bg-success text-white" : "border border-line text-muted"
                          }`}
                          aria-label={feita(l) ? "feita" : undefined}
                        >
                          {feita(l) ? "✓" : i + 1}
                        </span>
                        <span className={`min-w-0 flex-1 truncate ${cadeado ? "text-muted" : ""}`}>{l.titulo}</span>
                        {cadeado ? (
                          <span className="text-xs" aria-label="Pro" title="Lição do Pro">
                            🔒
                          </span>
                        ) : !l.pro && trancado ? (
                          <span className="rounded bg-success-bg px-1 text-[10px] font-semibold text-success">grátis</span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
