"use client";

import Link from "next/link";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import type { Exercicio } from "@/content/schema";
import { useAcessoPro } from "@/lib/pro";
import type { Simulado } from "@/content/simulados";
import SimuladorCarregavel from "./SimuladorCarregavel";
import { SimuladoVaga, type Treinos } from "./SimuladoVaga";

type PropsSimulador = Omit<ComponentProps<typeof SimuladorCarregavel>, "exercicio" | "previa">;

/**
 * Lição Pro. A página (estática, indexada pelo Google) já traz o enunciado e a
 * tabela de dados (`previa`). A planilha para resolver só abre para o Pro: o
 * exercício completo vem de /api/exercicio/<slug>, que confere a assinatura.
 */
export function PortaoPro({
  slug,
  previa,
  previaTrancada,
  gratis,
  ...props
}: PropsSimulador & {
  slug: string;
  previa: ReactNode;
  /** A mesma prévia, sem o "Carregando a planilha…" (para quem não é Pro). */
  previaTrancada: ReactNode;
  /** Lição grátis do mesmo módulo, para quem ainda não assina começar por ela. */
  gratis?: { href: string; titulo: string };
}) {
  const acesso = useAcessoPro();
  const [exercicio, setExercicio] = useState<Exercicio | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    if (acesso !== "pro") return;
    let vivo = true;
    fetch(`/api/exercicio/${slug}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ exercicio: Exercicio }>) : Promise.reject(r.status)))
      .then((j) => vivo && setExercicio(j.exercicio))
      .catch(() => vivo && setFalhou(true));
    return () => {
      vivo = false;
    };
  }, [acesso, slug]);

  if (acesso === "gratis")
    return (
      <div className="space-y-4">
        <div className="pointer-events-none max-h-96 overflow-hidden opacity-60 select-none [mask-image:linear-gradient(black_55%,transparent)]" aria-hidden>
          {previaTrancada}
        </div>
        <ConviteDoPro gratis={gratis} />
      </div>
    );
  if (exercicio) return <SimuladorCarregavel exercicio={exercicio} previa={previa} {...props} />;
  if (falhou)
    return (
      <div className="space-y-4">
        {previa}
        <p className="rounded-xl border border-line bg-surface p-4 text-sm" role="alert">
          Não conseguimos abrir a planilha agora. Recarregue a página para tentar de novo.
        </p>
      </div>
    );
  return <>{previa}</>;
}

function ConviteDoPro({ gratis, titulo = "Resolva esta lição na planilha com o Pro" }: { gratis?: { href: string; titulo: string }; titulo?: string }) {
  return (
    <section className="rounded-2xl border-2 border-ink bg-accent-soft p-5 sm:p-6" data-testid="convite-pro">
      <p className="text-sm font-semibold tracking-wide text-muted uppercase">Exclusivo do Pro</p>
      <h2 className="mt-1 font-display text-2xl font-extrabold tracking-tight">{titulo}</h2>
      <p className="mt-2 text-muted">
        Com o Pro você faz a trilha inteira, com correção na hora, dicas e a explicação de cada exercício, além dos testes de módulo e dos certificados.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href="/pro" className="rounded-lg bg-ink px-5 py-3 font-semibold text-white hover:bg-ink-soft" data-testid="convite-seja-pro">
          Conhecer o Pro
        </Link>
        {gratis && (
          <Link href={gratis.href} className="rounded-lg border border-line bg-white px-5 py-3 font-semibold hover:bg-bg" data-testid="convite-gratis">
            Fazer a lição grátis: {gratis.titulo}
          </Link>
        )}
      </div>
      <p className="mt-3 text-sm text-muted">
        Já é Pro?{" "}
        <Link href="/entrar" className="font-medium text-success underline-offset-4 hover:underline">
          Entre na sua conta
        </Link>
        .
      </p>
    </section>
  );
}

/** Simulado de vaga (Pro): a prova só chega ao navegador de quem assina. */
export function PortaoSimulado({ nivel, treinos }: { nivel: string; treinos: Treinos }) {
  const acesso = useAcessoPro();
  const [simulado, setSimulado] = useState<Simulado | null>(null);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    if (acesso !== "pro") return;
    let vivo = true;
    fetch(`/api/simulado/${nivel}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ simulado: Simulado }>) : Promise.reject(r.status)))
      .then((j) => vivo && setSimulado(j.simulado))
      .catch(() => vivo && setFalhou(true));
    return () => {
      vivo = false;
    };
  }, [acesso, nivel]);
  if (acesso === "gratis") return <ConviteDoPro titulo="Faça o simulado com o Pro" />;
  if (simulado) return <SimuladoVaga simulado={simulado} treinos={treinos} />;
  if (falhou)
    return (
      <p className="rounded-xl border border-line bg-surface p-4 text-sm" role="alert">
        Não conseguimos abrir o simulado agora. Recarregue a página para tentar de novo.
      </p>
    );
  return <div className="h-96 animate-pulse rounded-3xl border border-line bg-surface" aria-hidden />;
}

/** Teste do módulo (Pro, menos o do Intro): para quem não assina, o convite no lugar das questões. */
export function PortaoTeste({ pro, children }: { pro: boolean; children: ReactNode }) {
  const acesso = useAcessoPro();
  if (!pro || acesso === "pro") return <>{children}</>;
  if (acesso === "gratis") return <ConviteDoPro titulo="Faça o teste do módulo com o Pro" />;
  return <div className="h-96 animate-pulse rounded-3xl border border-line bg-surface" aria-hidden />;
}
