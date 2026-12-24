import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { capacidadesEntreguesAoOperador, FORA_DO_OPERADOR } from "@/lib/agent-engine/agent/entrega-de-capacidade";
import { LEAD_STAGES } from "@/lib/agent-engine/agent/lead-state";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools/catalog";
import { createAutomationRuleSchema } from "@/lib/schemas/webhooks";

import {
  automacoesDoFollowUp,
  CRITERIOS_DAS_ETAPAS,
  ETAPAS_AUTOMATICAS,
  FERRAMENTAS_DA_CONVERSA,
  FERRAMENTAS_DO_OPERADOR,
  PAPEIS_DA_RAVENA,
} from "./funil-do-salao";

describe("funil automático do salão", () => {
  it("o Operador, e não quem conversa, é quem avança a etapa", () => {
    expect(PAPEIS_DA_RAVENA.operator_enabled).toBe(true);
    expect(
      capacidadesEntreguesAoOperador({ operadorLigado: true, ferramentasDoOperador: FERRAMENTAS_DO_OPERADOR }),
    ).toContain("update_lead_state");
    expect(FERRAMENTAS_DA_CONVERSA).not.toContain("crm_move_lead_stage");
  });

  it("só usa ferramentas que existem e que o Operador pode receber", () => {
    for (const id of [...FERRAMENTAS_DA_CONVERSA, ...FERRAMENTAS_DO_OPERADOR]) expect(VALID_TOOL_IDS).toContain(id);
    for (const id of FERRAMENTAS_DO_OPERADOR) expect(FORA_DO_OPERADOR).not.toContain(id);
  });

  it("todo passo do atendimento tem critério escrito, menos a venda: essa vem do comparecimento na Fresha", () => {
    expect([...Object.keys(CRITERIOS_DAS_ETAPAS), "won"].sort()).toEqual([...LEAD_STAGES].sort());
  });

  it("só o comparecimento conta como venda", () => {
    expect(ETAPAS_AUTOMATICAS.filter((e) => e.is_won).map((e) => e.slug)).toEqual(["compareceu"]);
  });

  it("as automações do Follow-up são aceitas pela mesma régua da tela", () => {
    const funil = randomUUID();
    for (const regra of automacoesDoFollowUp(funil, () => randomUUID())) {
      const lida = createAutomationRuleSchema.safeParse(regra);
      expect(lida.error?.issues ?? []).toEqual([]);
    }
  });
});
