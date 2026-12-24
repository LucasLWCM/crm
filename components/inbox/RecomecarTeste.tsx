"use client";
/**
 * "Recomeçar teste" (menu ⋯ da conversa): só aparece para número de teste, com o canal em pré-go-live.
 * Item e diálogo são separados porque o menu desmonta ao fechar e levaria o diálogo junto.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { Trash } from "@/lib/ui/icons";

const rota = (id: string) => `/api/v1/conversations/${id}/recomecar-teste`;

export function ItemRecomecarTeste({ conversationId, onAbrir }: { conversationId: string; onAbrir: () => void }) {
  const t = useT();
  const { data } = useQuery({
    queryKey: ["recomecar-teste", conversationId],
    queryFn: () => apiClient.get<{ data: { disponivel: boolean } }>(rota(conversationId)),
    staleTime: 60_000,
  });
  if (!data?.data.disponivel) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-testid="recomecar-teste" onSelect={onAbrir}>
        <Trash size={16} aria-hidden className="mr-2" />
        {t("Recomeçar teste")}
      </DropdownMenuItem>
    </>
  );
}

/** Montado só enquanto aberto. */
export function DialogoRecomecarTeste({ conversationId, onFechar }: { conversationId: string; onFechar: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const recomecar = useMutation({
    mutationFn: () => apiClient.post(rota(conversationId), {}),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      onFechar();
      toast.success(t("Pronto. A próxima mensagem deste número chega como cliente nova."));
      router.push("/app/inbox");
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      void qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    },
  });
  return (
    <AlertDialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Recomeçar este teste do zero?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "Apaga de vez o contato, a conversa, o cartão no funil e o que a IA lembra. Horários marcados na Fresha não são cancelados.",
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={recomecar.isPending}
            onClick={(e) => {
              // Sem isto o diálogo fecha no clique, desmonta e o aviso de sucesso se perde.
              e.preventDefault();
              recomecar.mutate();
            }}
          >
            {t("Apagar e recomeçar")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
