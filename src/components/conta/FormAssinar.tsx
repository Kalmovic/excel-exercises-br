"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DadosFiscais } from "@/lib/dados-fiscais";
import { useConta } from "@/lib/conta";
import { PRECO, economiaAnual, reais } from "@/lib/site";

type Plano = "anual" | "mensal";

const PLANOS: Record<Plano, { titulo: string; preco: string; detalhe: string }> = {
  anual: {
    titulo: "Anual",
    preco: `${reais(PRECO.anualPorMes)}/mês`,
    detalhe: `${reais(PRECO.anual)} no Pix ou no cartão em até ${PRECO.parcelasAnual}x. ${economiaAnual()}% a menos que o mensal. 12 meses de acesso.`,
  },
  mensal: {
    titulo: "Mensal",
    preco: `${reais(PRECO.mensal)}/mês`,
    detalhe: "No cartão, renova todo mês. Cancele quando quiser em Minha conta.",
  },
};

const planoDaUrl = () => (new URLSearchParams(window.location.search).get("plano") === "mensal" ? "mensal" : "anual");

export function FormAssinar() {
  const conta = useConta();
  const inicial = useSyncExternalStore(() => () => {}, planoDaUrl, () => "anual" as Plano);
  const [escolhido, setEscolhido] = useState<Plano | null>(null);
  const plano = escolhido ?? inicial;
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Dados da última compra (para não digitar de novo). undefined = ainda carregando.
  const [salvos, setSalvos] = useState<Partial<DadosFiscais> | null | undefined>(undefined);
  const logado = conta.estado === "logado";
  // Voltar do checkout (botão "voltar"): o navegador restaura a página como estava,
  // com o botão em "Preparando…". Ao restaurar, libera o botão de novo.
  useEffect(() => {
    const aoVoltar = (e: PageTransitionEvent) => e.persisted && setEnviando(false);
    window.addEventListener("pageshow", aoVoltar);
    return () => window.removeEventListener("pageshow", aoVoltar);
  }, []);
  useEffect(() => {
    if (!logado) return;
    void fetch("/api/assinatura")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { dados?: DadosFiscais | null } | null) => setSalvos(j?.dados ?? null))
      .catch(() => setSalvos(null));
  }, [logado]);

  if (conta.estado === "carregando") return <p className="text-muted">Carregando…</p>;
  if (conta.estado !== "logado")
    return (
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        <p>Para assinar, entre na sua conta. Ela guarda seu progresso e o seu plano.</p>
        <Link
          href={`/entrar?proximo=${encodeURIComponent(`/assinar?plano=${plano}`)}`}
          className="inline-block rounded-lg bg-ink px-4 py-2.5 font-semibold text-white hover:bg-ink-soft"
          data-testid="entrar-para-assinar"
        >
          Entrar ou criar conta
        </Link>
      </div>
    );

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    const dados = Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement));
    delete dados.plano;
    try {
      const r = await fetch("/api/assinatura", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plano, dados }),
      });
      const json = (await r.json().catch(() => ({}))) as { url?: string; erro?: string };
      if (!r.ok || !json.url) throw new Error(json.erro ?? "Não deu certo agora. Tente de novo.");
      window.location.href = json.url; // página de pagamento da AbacatePay
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="space-y-5" noValidate>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Plano</legend>
        {(Object.keys(PLANOS) as Plano[]).map((p) => (
          <label
            key={p}
            className={`cursor-pointer rounded-xl border-2 bg-white p-4 ${plano === p ? "border-ink" : "border-line hover:border-muted"}`}
          >
            <input type="radio" name="plano" value={p} checked={plano === p} onChange={() => setEscolhido(p)} className="sr-only" />
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{PLANOS[p].titulo}</span>
              <span className="font-display text-xl font-extrabold">{PLANOS[p].preco}</span>
            </span>
            <span className="mt-1 block text-sm text-muted">{PLANOS[p].detalhe}</span>
          </label>
        ))}
      </fieldset>

      {salvos === undefined ? (
        <div className="h-72" aria-hidden />
      ) : (
        <DadosNota salvos={salvos ?? {}} />
      )}

      {erro && (
        <p className="text-sm text-red-700" role="alert">
          {erro}
        </p>
      )}
      <button
        type="submit"
        disabled={enviando}
        className="w-full rounded-lg bg-ink px-4 py-3 font-semibold text-white hover:bg-ink-soft disabled:opacity-50"
        data-testid="ir-para-pagamento"
      >
        {enviando ? "Preparando o pagamento…" : "Ir para o pagamento"}
      </button>
      <p className="text-sm text-muted">
        O pagamento é feito na AbacatePay, com segurança: o Planilhês não vê nem guarda os dados do seu cartão. CPF e endereço servem só para a nota fiscal. Assim que o pagamento for confirmado, o Pro é liberado na sua conta.
        Garantia de {PRECO.garantiaDias} dias: se não gostar, devolvemos o valor.
      </p>
    </form>
  );
}

const campo = "w-full rounded-lg border border-line bg-white px-3 py-2";

function Campo({ nome, rotulo, salvo, className = "", ...resto }: { nome: string; rotulo: string; salvo?: string | null; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="mb-1 block font-medium">{rotulo}</span>
      <input name={nome} defaultValue={salvo ?? ""} className={campo} {...resto} />
    </label>
  );
}

/** CPF/CNPJ e endereço: a nota fiscal exige; o checkout da AbacatePay vem preenchido com eles. */
function DadosNota({ salvos: s }: { salvos: Partial<DadosFiscais> }) {
  return (
    <fieldset className="grid grid-cols-6 gap-3" data-testid="dados-nota">
      <legend className="mb-1 text-sm font-medium">Dados para a nota fiscal</legend>
      <Campo nome="nome" rotulo="Nome completo" salvo={s.nome} autoComplete="name" required className="col-span-6 sm:col-span-4" />
      <Campo nome="documento" rotulo="CPF ou CNPJ" salvo={s.documento} inputMode="numeric" required className="col-span-6 sm:col-span-2" />
      <Campo nome="cep" rotulo="CEP" salvo={s.cep} autoComplete="postal-code" inputMode="numeric" required className="col-span-3 sm:col-span-2" />
      <Campo nome="logradouro" rotulo="Rua" salvo={s.logradouro} autoComplete="address-line1" required className="col-span-6 sm:col-span-4" />
      <Campo nome="numero" rotulo="Número" salvo={s.numero} required className="col-span-2 sm:col-span-1" />
      <Campo nome="complemento" rotulo="Complemento" salvo={s.complemento} autoComplete="address-line2" className="col-span-4 sm:col-span-2" />
      <Campo nome="bairro" rotulo="Bairro" salvo={s.bairro} required className="col-span-6 sm:col-span-3" />
      <Campo nome="cidade" rotulo="Cidade" salvo={s.cidade} autoComplete="address-level2" required className="col-span-4 sm:col-span-4" />
      <Campo nome="uf" rotulo="UF" salvo={s.uf} autoComplete="address-level1" maxLength={2} required className="col-span-2 sm:col-span-2" />
    </fieldset>
  );
}
