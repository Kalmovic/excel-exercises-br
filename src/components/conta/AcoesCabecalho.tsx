"use client";

import Link from "next/link";
import { useEffect } from "react";
import { MenuCelular } from "@/components/marca/MenuCelular";
import { LinkRastreado } from "@/components/site/LinkRastreado";
import { iniciarConta, useConta } from "@/lib/conta";
import { useEhPro } from "@/lib/pro";

type Item = { href: string; rotulo: string };

/** Navegação do cabeçalho (telas largas). Para o Pro, sem "Preços". */
export function NavCabecalho({ nav }: { nav: Item[] }) {
  const pro = useEhPro();
  return (
    <nav className="hidden items-center gap-6 text-sm font-medium whitespace-nowrap lg:flex">
      {nav
        .filter((n) => !(pro && n.href === "/#precos"))
        .map((n) => (
          <Link key={n.href} href={n.href} className="text-ink hover:text-muted">
            {n.rotulo}
          </Link>
        ))}
    </nav>
  );
}

/**
 * Lado direito do cabeçalho. Muda com quem está vendo:
 * - visitante: "Entrar" e "Começar grátis";
 * - aluno logado: "Continuar a trilha", "Seja Pro" e o avatar (Minha conta);
 * - Pro: "Continuar a trilha" e o avatar com o selo Pro (sem "Preços").
 * Também liga a conta (sessão e sincronização) em todas as páginas.
 */
export function AcoesCabecalho({ nav }: { nav: Item[] }) {
  const conta = useConta();
  useEffect(iniciarConta, []);
  const logado = conta.estado === "logado";
  const pro = useEhPro();

  if (!logado)
    return (
      <div className="flex items-center gap-3 text-sm font-medium sm:gap-4">
        <Link href="/entrar" className="hidden text-ink hover:text-muted sm:inline" data-testid="botao-conta">
          Entrar
        </Link>
        <LinkRastreado
          href="/trilha"
          className="rounded-lg bg-ink px-4 py-2 whitespace-nowrap text-white hover:bg-ink-soft"
          evento={{ nome: "cta_landing", local: "cabecalho" }}
        >
          Começar grátis
        </LinkRastreado>
        <MenuCelular itens={[...nav, { href: "/entrar", rotulo: "Entrar" }]} />
      </div>
    );

  const inicial = (conta.email[0] ?? "?").toUpperCase();
  const itensMenu = [...nav.filter((n) => !(pro && n.href === "/#precos")), ...(pro ? [] : [{ href: "/pro", rotulo: "Seja Pro" }]), { href: "/conta", rotulo: "Minha conta" }];
  return (
    <div className="flex items-center gap-3 text-sm font-medium sm:gap-4">
      {!pro && (
        <Link href="/pro" className="hidden font-semibold whitespace-nowrap text-success hover:underline xl:inline" data-testid="seja-pro">
          Seja Pro
        </Link>
      )}
      <Link href="/trilha" className="hidden rounded-lg bg-ink px-4 py-2 whitespace-nowrap text-white hover:bg-ink-soft sm:inline-block">
        Continuar a trilha
      </Link>
      <Link
        href="/conta"
        className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink font-display font-bold text-accent ring-2 ring-transparent hover:ring-accent"
        aria-label={pro ? "Minha conta (Pro)" : "Minha conta"}
        title={conta.email}
        data-testid="botao-conta"
      >
        {inicial}
        {pro && (
          <span className="absolute -right-2 -bottom-1 rounded-full bg-accent px-1.5 text-[10px] leading-4 font-bold text-ink ring-2 ring-bg" data-testid="selo-pro">
            Pro
          </span>
        )}
      </Link>
      <MenuCelular itens={itensMenu} />
    </div>
  );
}
