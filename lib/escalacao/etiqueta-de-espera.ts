/**
 * ETIQUETA DE ESPERA — a régua, sem banco e sem rede.
 *
 * A conversa que a assistente passa para a equipe ganha uma etiqueta no WhatsApp Business. A equipe
 * responde pelo celular e tira a etiqueta: a conversa volta ao automático. Quem devolve pelo CRM não
 * precisa tirar nada, a rotina tira.
 *
 * Só há consulta ao WhatsApp quando existe conversa esperando (ou etiqueta para tirar).
 *
 * Etiqueta ausente só vale como "a equipe tirou" depois de ter sido vista na conversa e de faltar em duas
 * leituras seguidas. Erro de leitura, etiqueta que nunca apareceu e etiqueta apagada do aparelho não
 * devolvem ninguém: a assistente responder por cima da equipe é pior que esperar.
 */
export const NOME_DA_ETIQUETA = "Atendente";
/** A chave deste módulo em `conversations.metadata`. */
export const CHAVE_DA_ETIQUETA = "etiqueta_de_espera";
const FALTAS_PARA_DEVOLVER = 2;
/** A equipe pode reescrever o nome no celular, e o WhatsApp recusa duas etiquetas que só diferem nas maiúsculas. */
const mesmoNome = (nome: string) => nome.trim().toLowerCase() === NOME_DA_ETIQUETA.toLowerCase();

export interface MarcaDaEtiqueta {
  em: string;
  /** A etiqueta já foi lida de volta no WhatsApp. */
  vista: boolean;
  faltas: number;
  /** A equipe tirou, mas a devolução foi recusada (contato só de humano): esta espera não é mais vigiada. */
  encerrada?: boolean;
}

export interface ConversaNaEspera {
  id: string;
  /** Endereço no WhatsApp. `null` = desconhecido: não há onde pôr a etiqueta. */
  chatId: string | null;
  esperando: boolean;
  marca: MarcaDaEtiqueta | null;
}

export interface PortasDaEtiqueta {
  agora(): Date;
  /** As que esperam a equipe e as que ainda carregam a marca, de um número. */
  conversas(): Promise<ConversaNaEspera[]>;
  etiquetas(): Promise<{ id: string; nome: string }[]>;
  criarEtiqueta(nome: string): Promise<string>;
  doChat(chatId: string): Promise<string[]>;
  /** Grava a lista INTEIRA de etiquetas da conversa. */
  gravarNoChat(chatId: string, ids: string[]): Promise<void>;
  marcar(conversa: ConversaNaEspera, marca: MarcaDaEtiqueta | null): Promise<void>;
  devolver(conversaId: string): Promise<"devolvida" | "recusada" | "falhou">;
  aoFalhar(conversaId: string, erro: unknown): void;
}

export interface ResultadoDaEtiqueta {
  postas: number;
  tiradas: number;
  devolvidas: number;
  falhas: number;
}

export async function rodarEtiquetaDeEspera(p: PortasDaEtiqueta): Promise<ResultadoDaEtiqueta> {
  const feito: ResultadoDaEtiqueta = { postas: 0, tiradas: 0, devolvidas: 0, falhas: 0 };
  const conversas = (await p.conversas()).filter((c) => c.chatId && !(c.esperando && c.marca?.encerrada));
  if (conversas.length === 0) return feito;

  const existentes = await p.etiquetas();
  let etiqueta = existentes.find((e) => mesmoNome(e.nome))?.id;
  if (!etiqueta && conversas.some((c) => c.esperando)) {
    // Lista vazia é acervo desligado ou ainda sem as etiquetas do celular: o WhatsApp daria à nova o id 1,
    // por cima da que já o usa. Ver infra/etiquetas/ligar.mjs.
    if (existentes.length === 0) return { ...feito, falhas: 1 };
    etiqueta = await p.criarEtiqueta(NOME_DA_ETIQUETA);
    for (const c of conversas) if (c.marca) c.marca = { ...c.marca, vista: false, faltas: 0 };
  }
  const esperando = new Set(conversas.filter((c) => c.esperando).map((c) => c.chatId));

  for (const c of conversas) {
    try {
      const chatId = c.chatId!;
      if (!c.esperando) {
        if (etiqueta && !esperando.has(chatId)) {
          const ids = await p.doChat(chatId);
          if (ids.includes(etiqueta)) {
            await p.gravarNoChat(chatId, ids.filter((id) => id !== etiqueta));
            feito.tiradas++;
          }
        }
        await p.marcar(c, null);
        continue;
      }
      const ids = await p.doChat(chatId);
      if (ids.includes(etiqueta!)) {
        if (!c.marca?.vista || c.marca.faltas > 0) {
          await p.marcar(c, { em: c.marca?.em ?? p.agora().toISOString(), vista: true, faltas: 0 });
        }
      } else if (!c.marca?.vista) {
        await p.gravarNoChat(chatId, [...ids, etiqueta!]);
        const vista = (await p.doChat(chatId)).includes(etiqueta!);
        await p.marcar(c, { em: c.marca?.em ?? p.agora().toISOString(), vista, faltas: 0 });
        if (vista) feito.postas++;
      } else if (c.marca.faltas + 1 < FALTAS_PARA_DEVOLVER) {
        await p.marcar(c, { ...c.marca, faltas: c.marca.faltas + 1 });
      } else {
        const r = await p.devolver(c.id);
        if (r === "falhou") feito.falhas++;
        else await p.marcar(c, r === "devolvida" ? null : { ...c.marca, encerrada: true });
        if (r === "devolvida") feito.devolvidas++;
      }
    } catch (erro) {
      p.aoFalhar(c.id, erro);
      feito.falhas++;
    }
  }
  return feito;
}
