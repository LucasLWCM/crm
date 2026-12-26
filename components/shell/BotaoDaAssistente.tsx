"use client";
import { toast } from "sonner";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useAssistente, useMudarAssistente } from "@/hooks/channels/useAssistente";
import { useT } from "@/hooks/i18n/useT";
import { roleAtLeast } from "@/lib/auth/types";
import { Robot } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** Liga e desliga a Ravena, em todos os números ou em um, de qualquer tela. */
export function BotaoDaAssistente() {
  const t = useT();
  const { activeOrg } = useAuth();
  const { data } = useAssistente(!!activeOrg && roleAtLeast(activeOrg.role, "agent"));
  const mudar = useMudarAssistente();
  if (!data?.numeros.length) return null;

  const { numeros, pode_mudar } = data;
  const ligados = numeros.filter((n) => !n.desligada_em).length;
  const estado = ligados === numeros.length ? "ligada" : ligados === 0 ? "desligada" : "em parte";
  const titulo = {
    ligada: t("Ravena ligada"),
    desligada: t("Ravena desligada"),
    "em parte": t("Ravena ligada em parte"),
  }[estado];

  const trocar = (ligada: boolean, numero?: { id: string; nome: string }) =>
    mudar.mutate(
      { ligada, ...(numero ? { ids: [numero.id] } : {}) },
      {
        onSuccess: ({ conversas }) =>
          toast.success(
            !ligada
              ? numero
                ? t("Ravena desligada no WhatsApp {nome}. Nele, só a equipe responde.").replace("{nome}", numero.nome)
                : t("Ravena desligada. Só a equipe responde.")
              : conversas > 0
                ? t("Ravena ligada. Ela vai conferir as conversas do período ({n}) e retomar o que ficou pendente.").replace("{n}", String(conversas))
                : t("Ravena ligada. Nenhuma conversa ficou para conferir."),
          ),
        onError: () => toast.error(t("Não consegui mudar a Ravena. Confira o botão e tente de novo.")),
      },
    );

  return (
    <Popover>
      <PopoverTrigger
        aria-label={titulo}
        data-testid="botao-da-assistente"
        data-estado={estado}
        className={cn(
          // Abaixo de 360px não cabe: a busca ficaria com 0px (ver `UserMenu`).
          "inline-flex h-11 min-w-11 shrink-0 max-[359px]:hidden items-center justify-center gap-2 rounded-md px-2 text-sm font-medium transition-colors hover:bg-muted lg:h-9 lg:min-w-9",
          estado === "ligada" ? "text-muted-foreground" : "bg-warning-bg text-warning-fg",
        )}
      >
        <Robot size={18} aria-hidden />
        <span className="hidden whitespace-nowrap lg:inline">{titulo}</span>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="w-80 max-w-[calc(100vw-1.5rem)] space-y-3">
        <label className="flex items-center justify-between gap-4">
          <span className="font-medium">{t("Ravena atendendo")}</span>
          <Switch
            aria-label={t("Ravena atendendo")}
            checked={ligados > 0}
            disabled={!pode_mudar || mudar.isPending}
            onCheckedChange={(v) => trocar(v)}
          />
        </label>
        <p className="text-sm text-muted-foreground">
          {ligados > 0
            ? t("Desligue para só a equipe responder. Lembretes, confirmações e a pesquisa continuam saindo.")
            : t("Só a equipe responde. Ao ligar, ela confere as conversas do período, até 24 horas, e retoma o que ficou pendente.")}
        </p>
        {numeros.length > 1 ? (
          <div className="space-y-2 border-t pt-3">
            {numeros.map((n) => (
              <label key={n.id} className="flex items-center justify-between gap-4 text-sm">
                <span className="min-w-0 truncate">WhatsApp {n.nome}</span>
                <Switch
                  aria-label={`WhatsApp ${n.nome}`}
                  checked={!n.desligada_em}
                  disabled={!pode_mudar || mudar.isPending}
                  onCheckedChange={(v) => trocar(v, n)}
                />
              </label>
            ))}
          </div>
        ) : null}
        {pode_mudar ? null : <p className="text-sm text-muted-foreground">{t("Só gerente ou administrador pode mudar.")}</p>}
      </PopoverContent>
    </Popover>
  );
}
