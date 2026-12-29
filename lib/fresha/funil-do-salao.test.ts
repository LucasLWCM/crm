import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { capacidadesEntreguesAoOperador, FORA_DO_OPERADOR } from "@/lib/agent-engine/agent/entrega-de-capacidade";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools/catalog";
import { createAutomationRuleSchema } from "@/lib/schemas/webhooks";

import {
  automacoesDoFunil,
  ETAPAS_DA_AGENDA,
  ETAPAS_DO_FUNIL,
  ETAPAS_DO_MOTIVO,
  FERRAMENTAS_DA_CONVERSA,
  FERRAMENTAS_DO_OPERADOR,
} from "./funil-do-salao";

describe("funil automático do salão", () => {
  it("o Operador anota o atendimento, e nenhuma etapa tem o passo dele para mover o cartão", () => {
    expect(
      capacidadesEntreguesAoOperador({ operadorLigado: true, ferramentasDoOperador: FERRAMENTAS_DO_OPERADOR }),
    ).toContain("update_lead_state");
    expect(FERRAMENTAS_DA_CONVERSA).not.toContain("crm_move_lead_stage");
    expect(ETAPAS_DO_FUNIL.some((e) => "agent_stage_hint" in e)).toBe(false);
  });

  it("só usa ferramentas que existem e que o Operador pode receber", () => {
    for (const id of [...FERRAMENTAS_DA_CONVERSA, ...FERRAMENTAS_DO_OPERADOR]) expect(VALID_TOOL_IDS).toContain(id);
    for (const id of FERRAMENTAS_DO_OPERADOR) expect(FORA_DO_OPERADOR).not.toContain(id);
  });

  it("toda etapa para onde a agenda ou a leitura manda existe no funil", () => {
    const slugs = ETAPAS_DO_FUNIL.map((e) => e.slug) as string[];
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of [...Object.values(ETAPAS_DA_AGENDA), ...Object.values(ETAPAS_DO_MOTIVO)]) expect(slugs).toContain(s);
  });

  it("só o comparecimento conta como venda, e o cartão nasce em Conversando", () => {
    expect(ETAPAS_DO_FUNIL.filter((e) => "is_won" in e).map((e) => e.slug)).toEqual(["compareceu"]);
    expect([...ETAPAS_DO_FUNIL].sort((a, b) => a.position - b.position)[0]?.slug).toBe("conversando");
  });

  it("a automação do funil é aceita pela mesma régua da tela", () => {
    const funil = randomUUID();
    for (const regra of automacoesDoFunil(funil, () => randomUUID())) {
      const lida = createAutomationRuleSchema.safeParse(regra);
      expect(lida.error?.issues ?? []).toEqual([]);
    }
  });
});
