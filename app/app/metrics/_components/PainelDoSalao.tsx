"use client";

/**
 * Os números do salão no topo de Desempenho: a agenda da Fresha e o funil de quem chamou no WhatsApp,
 * comparados com outro período. A conta mora em `lib/metrics/painel-do-salao.ts`; aqui só se mostra.
 */
import { ArrowDown, ArrowUp } from "@phosphor-icons/react";
import { useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { usePainelDoSalao } from "@/hooks/metrics/usePainelDoSalao";
import {
  diasDoPeriodo,
  MAXIMO_DE_DIAS_DO_PAINEL,
  periodoDoAtalho,
  variacao,
  type Atalho,
  type Comparacao,
  type Periodo,
} from "@/lib/metrics/painel-do-salao";
import { cn } from "@/lib/utils";

import { ErroDoPainel } from "./ErroDoPainel";
import { FunilDoWhatsapp } from "./FunilDoWhatsapp";
import { RecuperadasDoSalao } from "./RecuperadasDoSalao";

interface Numero {
  rotulo: string;
  atual: number | null;
  anterior: number | null;
  formato: (v: number) => string;
  /** Falta e demora: cair é bom. */
  menorEMelhor?: boolean;
  nota?: string;
}

function CartaoDeNumero({ n, comparando, porcento }: { n: Numero; comparando: boolean; porcento: (v: number) => string }) {
  const t = useT();
  const mudou = variacao(n.atual, n.anterior);
  const parado = mudou !== null && Math.abs(mudou) < 0.005;
  const bom = mudou !== null && mudou > 0 !== !!n.menorEMelhor;
  const Seta = mudou !== null && mudou > 0 ? ArrowUp : ArrowDown;
  return (
    <Card>
      <CardContent className="flex h-full flex-col gap-1 p-4">
        <span className="text-sm text-muted-foreground">{n.rotulo}</span>
        <span className="text-2xl font-semibold tabular-nums tracking-tight md:text-3xl">
          {n.atual === null ? "—" : n.formato(n.atual)}
        </span>
        {n.nota ? <span className="text-xs text-muted-foreground">{n.nota}</span> : null}
        {comparando ? (
          <span className="mt-auto flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {n.anterior === null ? (
              t("sem período anterior")
            ) : (
              <>
                {mudou !== null && !parado ? (
                  <span
                    className={cn("inline-flex items-center gap-1 font-medium", bom ? "text-success-fg" : "text-error-fg")}
                  >
                    <Seta size={12} weight="bold" aria-hidden />
                    {porcento(Math.abs(mudou))} <span className="sr-only">{mudou > 0 ? t("a mais") : t("a menos")}</span>
                    {bom ? t("melhorou") : t("piorou")}
                  </span>
                ) : null}
                <span>
                  {t("antes")} {n.formato(n.anterior)}
                </span>
              </>
            )}
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PainelDoSalao({ hoje }: { hoje: string }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const [atalho, setAtalho] = useState<Atalho | "datas">("este_mes");
  const [datas, setDatas] = useState<Periodo>(() => periodoDoAtalho("este_mes", hoje));
  const [comparar, setComparar] = useState<Comparacao>("mes_anterior");
  const periodo = atalho === "datas" ? datas : periodoDoAtalho(atalho, hoje);
  const valido =
    !!periodo.de && !!periodo.ate && periodo.de <= periodo.ate && diasDoPeriodo(periodo.de, periodo.ate) <= MAXIMO_DE_DIAS_DO_PAINEL;
  const { data, isError, isFetching, refetch } = usePainelDoSalao(periodo, comparar, valido);

  const inteiro = (v: number) => new Intl.NumberFormat(idioma).format(v);
  const reais = (v: number) =>
    new Intl.NumberFormat(idioma, { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(v / 100);
  const porcento = (v: number) => new Intl.NumberFormat(idioma, { style: "percent", maximumFractionDigits: 0 }).format(v);
  const porcentoFino = (v: number) =>
    new Intl.NumberFormat(idioma, { style: "percent", maximumFractionDigits: 1 }).format(v);
  const espera = (s: number) => (s < 60 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
  const dia = (d: string) => new Intl.DateTimeFormat(idioma, { timeZone: "UTC", dateStyle: "short" }).format(new Date(`${d}T00:00:00Z`));

  const painel = data?.data;
  const agenda = painel?.agenda;
  const zap = painel?.whatsapp;
  const taxaDeAgenda = (z: NonNullable<typeof zap>["anterior"]) => (z && z.chamaram > 0 ? z.agendaram / z.chamaram : null);
  const notaDoZap =
    zap?.atual.desde && painel && zap.atual.desde > painel.periodo.de
      ? `${t("desde")} ${dia(zap.atual.desde)}`
      : undefined;

  const numeros: Numero[] =
    agenda && zap
      ? [
          { rotulo: t("Valor dos atendimentos"), atual: agenda.atual.valor_centavos, anterior: agenda.anterior?.valor_centavos ?? null, formato: reais },
          { rotulo: t("Atendimentos"), atual: agenda.atual.atendimentos, anterior: agenda.anterior?.atendimentos ?? null, formato: inteiro },
          { rotulo: t("Agendamentos"), atual: agenda.atual.agendamentos, anterior: agenda.anterior?.agendamentos ?? null, formato: inteiro },
          { rotulo: t("Ticket médio"), atual: agenda.atual.ticket_medio_centavos, anterior: agenda.anterior?.ticket_medio_centavos ?? null, formato: reais },
          { rotulo: t("Faltas"), atual: agenda.atual.taxa_de_faltas, anterior: agenda.anterior?.taxa_de_faltas ?? null, formato: porcentoFino, menorEMelhor: true },
          { rotulo: t("Clientes que chamaram"), atual: zap.atual.chamaram, anterior: zap.anterior?.chamaram ?? null, formato: inteiro, nota: notaDoZap },
          { rotulo: t("Tempo até a resposta"), atual: zap.atual.espera_mediana_s, anterior: zap.anterior?.espera_mediana_s ?? null, formato: espera, menorEMelhor: true, nota: notaDoZap },
          { rotulo: t("Chamou e agendou"), atual: taxaDeAgenda(zap.atual), anterior: taxaDeAgenda(zap.anterior), formato: porcento, nota: notaDoZap },
        ]
      : [];

  return (
    <section aria-label={t("Números do salão")} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("Período")}
          <NativeSelect
            value={atalho}
            onChange={(e) => {
              const novo = e.target.value as Atalho | "datas";
              if (novo === "datas") setDatas(periodo);
              setAtalho(novo);
            }}
          >
            <option value="este_mes">{t("Este mês")}</option>
            <option value="mes_passado">{t("Mês passado")}</option>
            <option value="ultimos_7">{t("Últimos 7 dias")}</option>
            <option value="ultimos_30">{t("Últimos 30 dias")}</option>
            <option value="datas">{t("Escolher datas")}</option>
          </NativeSelect>
        </label>
        {atalho === "datas" ? (
          <>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("De")}
              <Input type="date" value={datas.de} onChange={(e) => setDatas((d) => ({ ...d, de: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("Até")}
              <Input type="date" value={datas.ate} onChange={(e) => setDatas((d) => ({ ...d, ate: e.target.value }))} />
            </label>
          </>
        ) : null}
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("Comparar com")}
          <NativeSelect value={comparar} onChange={(e) => setComparar(e.target.value as Comparacao)}>
            <option value="mes_anterior">{t("Mesmos dias do mês anterior")}</option>
            <option value="periodo_anterior">{t("Período logo antes")}</option>
            <option value="ano_anterior">{t("Mesmos dias do ano passado")}</option>
            <option value="nenhuma">{t("Sem comparação")}</option>
          </NativeSelect>
        </label>
        {painel && valido ? (
          <p className="pb-2 text-sm text-muted-foreground" aria-live="polite">
            {dia(painel.periodo.de)} {t("a")} {dia(painel.periodo.ate)}
            {painel.comparado
              ? ` · ${t("antes")}: ${dia(painel.comparado.de)} ${t("a")} ${dia(painel.comparado.ate)}`
              : ""}
          </p>
        ) : null}
      </div>

      {!valido ? (
        <p role="alert" className="text-sm text-destructive">
          {t("Escolha um período de até 92 dias, com o início antes do fim.")}
        </p>
      ) : isError ? (
        <ErroDoPainel
          mensagem={t("Não consegui ler a agenda do salão agora.")}
          tentando={isFetching}
          onRetry={() => void refetch()}
        />
      ) : !painel || !zap ? (
        <div aria-busy="true" aria-label={t("Números do salão")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : (
        <div aria-busy={isFetching} className={cn("flex flex-col gap-4 transition-opacity", isFetching && "opacity-60")}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {numeros.map((n) => (
              <CartaoDeNumero key={n.rotulo} n={n} comparando={painel.comparado !== null} porcento={porcento} />
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("Funil do WhatsApp")}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {t("Clientes que puxaram conversa no período. Quem só respondeu a um lembrete não entra. Parte de quem agendou ainda tem o horário por vir.")}
                {notaDoZap ? ` ${t("Dados")} ${notaDoZap}.` : ""}
              </p>
            </CardHeader>
            <CardContent>
              {zap.atual.chamaram === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nenhuma cliente chamou neste período.")}</p>
              ) : (
                <FunilDoWhatsapp dados={zap.atual} porcento={porcento} />
              )}
            </CardContent>
          </Card>
          <RecuperadasDoSalao dados={painel.recuperadas} reais={reais} />
        </div>
      )}
    </section>
  );
}
