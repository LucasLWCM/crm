/**
 * O que se pede à visão sobre uma imagem recebida (#6163).
 *
 * O texto anterior era uma linha fixa: "Descreva objetivamente esta imagem em
 * 1-2 frases…". Para foto de RG/CNH isso nunca podia dar certo — uma descrição
 * de duas frases não carrega 11 dígitos de CPF, então o agente recebia "foto de
 * documento" e pedia tudo de novo. O prompt passa a distinguir DOCUMENTO de
 * imagem comum: documento é TRANSCRITO campo a campo, e só o que está legível.
 *
 * Não é modo opt-in nem configuração por organização: o comportamento de
 * documento melhora para quem já usa, e o de imagem comum continua o de antes
 * (descrição curta). Configuração por organização e extração estruturada em
 * JSON seguem fora desta fatia — ver a issue #6163.
 *
 * Foto de cabelo também tem leitura própria: salão precisa saber se a cor é
 * mechas ou coloração completa, e "foto de uma mulher de cabelo cacheado" não
 * responde isso.
 *
 * Módulo puro — o texto mora aqui, e não no meio da chamada do worker, para uma
 * cerca de fonte poder prendê-lo: quem lê o prompt de produção não precisa abrir
 * o arquivo de 1.600 linhas do worker.
 */
export const PROMPT_DA_VISAO =
  "Leia esta imagem para um atendente de vendas. " +
  "Se ela for um documento (RG, CNH, comprovante, contrato, certidão, cartão), transcreva os campos legíveis, um por linha, " +
  "do jeito que estão escritos na imagem: tipo do documento, nome, número do documento, CPF, data de nascimento, " +
  "data de emissão, validade e endereço. Não resuma o documento nem limite a transcrição a uma ou duas frases. " +
  "Transcreva só o que está legível: campo que não aparece ou está ilegível fica vazio — não invente, não deduza " +
  "e não complete com dado de outro lugar. Se for foto de cabelo, diga em até quatro frases curtas, sem comentar a " +
  "pessoa: o comprimento e o tipo de corte; a curvatura (liso, ondulado, cacheado, crespo); e a cor, dizendo se são " +
  "mechas/iluminado (fios claros e escuros misturados), cor uniforme da raiz às pontas (coloração completa), só a raiz " +
  "colorida ou aparência natural — na dúvida, escolha a mais provável e diga que é a mais provável. Diga também se parece " +
  "foto da própria cliente ou imagem de referência. Se a imagem não for um documento, descreva objetivamente o que o " +
  "cliente enviou em uma ou duas frases.";