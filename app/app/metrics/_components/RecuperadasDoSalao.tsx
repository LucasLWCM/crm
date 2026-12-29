"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import type { ResumoDasRecuperadas } from "@/lib/metrics/recuperadas";

export function RecuperadasDoSalao({ dados, reais }: { dados: ResumoDasRecuperadas; reais: (v: number) => string }) {
  const t = useT();
  const numeros = [
    { rotulo: t("Receberam mensagem"), valor: String(dados.chamadas) },
    { rotulo: t("Agendaram depois"), valor: String(dados.agendaram) },
    { rotulo: t("Valor desses horários"), valor: reais(dados.valor_centavos) },
  ];
  const motivos = [
    { rotulo: t("Parou de responder"), total: dados.por_motivo.parou },
    { rotulo: t("Só perguntou preço"), total: dados.por_motivo.preco },
    { rotulo: t("Vai agendar depois"), total: dados.por_motivo.depois },
  ].filter((m) => m.total > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("Recuperadas pelo follow-up")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t("Clientes que não tinham agendado, receberam nossa mensagem e agendaram em até 15 dias.")}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {dados.chamadas + dados.agendaram === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhuma mensagem de follow-up neste período.")}</p>
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-3">
              {numeros.map((n) => (
                <div key={n.rotulo} className="flex flex-col gap-1">
                  <dt className="text-sm text-muted-foreground">{n.rotulo}</dt>
                  <dd className="text-2xl font-semibold tabular-nums tracking-tight">{n.valor}</dd>
                </div>
              ))}
            </dl>
            {motivos.length > 0 ? (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {motivos.map((m) => (
                  <li key={m.rotulo}>{`${m.rotulo}: ${m.total}`}</li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
