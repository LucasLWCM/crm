"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { Comparacao, PainelDoSalao, Periodo } from "@/lib/metrics/painel-do-salao";

export function usePainelDoSalao(periodo: Periodo, comparar: Comparacao, enabled: boolean) {
  const busca = new URLSearchParams({ ...periodo, comparar });
  return useQuery({
    queryKey: ["metrics", "salao", periodo, comparar],
    queryFn: () => apiClient.get<{ data: PainelDoSalao }>(`/api/v1/metrics/salao?${busca}`),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled,
  });
}
