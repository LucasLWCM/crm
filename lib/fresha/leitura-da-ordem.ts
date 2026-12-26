import { z } from "zod";

import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import { lerComIa } from "./leitura-com-ia";
import type { Pedido } from "./ordens-do-gerente";

/** Traduz a frase da gerência em campos. Não decide nada: quem acha as clientes é a agenda, e a prévia pede o "sim". */
const esquema = z.object({
  tipo: z.enum(["agenda", "desmarcar", "adiantar", "reabrir", "outro"]),
  dia: z.string().nullable(),
  ate_dia: z.string().nullable(),
  de: z.string().nullable(),
  ate: z.string().nullable(),
  cliente: z.string().nullable(),
  hora_da_cliente: z.string().nullable(),
  novo_dia: z.string().nullable(),
  nova_hora: z.string().nullable(),
  explicacao: z.string().nullable(),
  outra_profissional: z.boolean(),
});

const INSTRUCOES = `Você traduz em campos o pedido que a gerência de um salão mandou pelo WhatsApp sobre a agenda da Shirley. Quem escreve pode ser a própria Shirley ("minha agenda" é a dela). O texto pode ser a transcrição de um áudio.

tipo:
- agenda: quer ver quem está marcada.
- desmarcar: quer cancelar uma cliente ou um período.
- adiantar: quer perguntar a UMA cliente se ela pode vir em outro dia ou horário (adiantar, antecipar, atrasar, passar para).
- reabrir: quer voltar a oferecer um dia que tinha fechado.
- outro: qualquer outra coisa, inclusive marcar cliente nova, mudar várias clientes de horário, preço, ou frase que não dá para entender.

Datas em AAAA-MM-DD e horas em HH:MM de 24 horas ("2 da tarde" = 14:00; "4 horas" = 16:00, porque o salão abre às 9h). Use null em tudo o que ela não disse: nunca invente dia, hora, nome ou motivo.
- dia: o dia da agenda ou do horário marcado. "hoje", "amanhã" e dias da semana saem da lista de próximos dias; dia da semana é o primeiro da lista com esse nome.
- ate_dia: só em agenda, quando ela pede mais de um dia ("esta semana").
- de e ate: o período. Manhã = 00:00 a 12:00; tarde = 12:00 a 23:59; "a partir das 15h" = de 15:00; "até as 15h" = ate 15:00. Dia inteiro = null nos dois.
- cliente: só o nome da cliente, quando ela fala de uma cliente. Várias clientes ou "todas" = null.
- hora_da_cliente: a hora marcada hoje da cliente de quem ela fala ("a das 16h").
- novo_dia e nova_hora: só em adiantar, para quando ela quer passar a cliente.
- explicacao: o motivo que ela deu, reescrito em uma ou duas frases curtas e gentis para a cliente ler, em português do Brasil, sem saudação, sem pedir desculpas e sem repetir o horário, sem dizer que vai desmarcar e sem fazer pergunta. Quem assina a mensagem é a Ravena, assistente do salão: nunca escreva em primeira pessoa; o que aconteceu com quem pediu, aconteceu com "a Shirley". Doença, hospital ou assunto íntimo vira "um imprevisto de saúde" ou "um imprevisto pessoal", sem detalhes. Não acrescente nada que ela não disse. Se ela pedir um texto específico, use o texto dela. Sem motivo = null.
- outra_profissional: true se o pedido é sobre a agenda da Maju, da Ana ou de outra profissional que não a Shirley.

Se houver um pedido anterior, a mensagem o corrige ou completa: devolva o pedido inteiro, mantendo o que ela não mudou. Se a mensagem for claramente outro pedido, ignore o anterior.`;

/** A IA erra conta de calendário: os próximos dias vão prontos. */
const proximosDias = (agora: Date) =>
  Array.from({ length: 14 }, (_, i) => {
    const dia = new Date(agora.getTime() + i * 86_400_000);
    return `${dia.toLocaleDateString("pt-BR", { timeZone: FUSO_DO_SALAO, weekday: "long" })} ${dia.toLocaleDateString("sv-SE", { timeZone: FUSO_DO_SALAO })}`;
  }).join(", ");

export const lerOrdem = (organizationId: string, conversationId: string | null, texto: string, anterior: Pedido | null, agora: Date): Promise<Pedido | null> =>
  lerComIa({
    organizationId,
    conversationId,
    esquema,
    instrucoes: INSTRUCOES,
    pedido: [
      `Agora em Campo Grande: ${agora.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO }).slice(0, 16)}, ${agora.toLocaleDateString("pt-BR", { timeZone: FUSO_DO_SALAO, weekday: "long" })}.`,
      `Próximos dias: ${proximosDias(agora)}.`,
      ...(anterior ? [`Pedido anterior: ${JSON.stringify(anterior)}`] : []),
      `<mensagem>${texto.slice(0, 2000)}</mensagem>`,
    ].join("\n"),
    quem: "ordens-do-gerente",
  });
