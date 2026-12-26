"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { NumeroDaAssistente } from "@/app/api/v1/assistente/route";
import { apiClient } from "@/lib/api/client";

const CHAVE = ["assistente"];
type Estado = { numeros: NumeroDaAssistente[]; pode_mudar: boolean };

export function useAssistente(enabled: boolean) {
  return useQuery({
    queryKey: CHAVE,
    queryFn: async () => (await apiClient.get<{ data: Estado }>("/api/v1/assistente")).data,
    // Outra pessoa pode desligar em outra tela.
    refetchInterval: 60_000,
    enabled,
  });
}

export function useMudarAssistente() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (m: { ligada: boolean; ids?: string[] }) =>
      (await apiClient.patch<{ data: { numeros: NumeroDaAssistente[]; conversas: number } }>("/api/v1/assistente", m)).data,
    onSuccess: ({ numeros }) => cache.setQueryData<Estado>(CHAVE, (v) => v && { ...v, numeros }),
    // Pode ter mudado um número e falhado no outro: a tela mostra o que ficou gravado.
    onError: () => cache.invalidateQueries({ queryKey: CHAVE }),
  });
}
