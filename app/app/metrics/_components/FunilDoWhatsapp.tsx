"use client";

import { useT } from "@/hooks/i18n/useT";
import type { ResumoDoWhatsapp } from "@/lib/metrics/painel-do-salao";

/** Fatia estreita demais some; o número ao lado continua dizendo o valor certo. */
const LARGURA_MINIMA = 6;

export function FunilDoWhatsapp({ dados, porcento }: { dados: ResumoDoWhatsapp; porcento: (v: number) => string }) {
  const t = useT();
  const etapas = [
    { rotulo: t("Chamaram"), total: dados.chamaram },
    { rotulo: t("Tiveram resposta"), total: dados.respondidas },
    { rotulo: t("Agendaram"), total: dados.agendaram },
    { rotulo: t("Compareceram"), total: dados.compareceram },
  ];
  const topo = Math.max(1, ...etapas.map((e) => e.total));
  const largura = (total: number) => Math.max(LARGURA_MINIMA, (total / topo) * 100);

  return (
    <ol className="flex flex-col gap-0.5">
      {etapas.map((etapa, i) => {
        const cima = largura(etapa.total);
        const baixo = largura(etapas[i + 1]?.total ?? etapa.total);
        const de = (l: number) => `${(100 - l) / 2}%`;
        const ate = (l: number) => `${(100 + l) / 2}%`;
        return (
          <li key={etapa.rotulo} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3 md:grid-cols-[10rem_1fr_11rem]">
            <span className="flex flex-col">
              <span className="text-xl font-semibold tabular-nums leading-tight">{etapa.total}</span>
              <span className="text-xs text-muted-foreground">{etapa.rotulo}</span>
            </span>
            <span
              aria-hidden
              className="h-16 bg-primary"
              style={{
                clipPath: `polygon(${de(cima)} 0, ${ate(cima)} 0, ${ate(Math.min(cima, baixo))} 100%, ${de(Math.min(cima, baixo))} 100%)`,
              }}
            />
            <span className="text-right text-sm tabular-nums">
              {i > 0 && dados.chamaram > 0 ? (
                <>
                  {porcento(etapa.total / dados.chamaram)}
                  <span className="hidden text-muted-foreground md:inline"> {t("de quem chamou")}</span>
                </>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
