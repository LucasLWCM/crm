---
impacto: capacidade_nova
secao: adicionado
titulo: Agenda da Fresha no atendimento, funil pela agenda e leitura de fotos de cabelo
---

- **Agenda da Fresha:** o agente consulta horários, agenda, remarca e cancela pelo serviço `fresha-api`. Falta de dado da cliente não impede o agendamento.
- **Horário mais próximo:** a consulta da agenda já diz a próxima vaga, mesmo quando o dia pedido está cheio ou fechado.
- **Duas ou mais pessoas juntas:** quem agenda para si e para a filha, a mãe ou a irmã recebe um horário para cada, de meia em meia hora; cada uma tem cadastro próprio, no mesmo telefone, e o seu agendamento.
- **Salão aberto ou fechado:** antes de passar a conversa para a equipe, o agente consulta os bloqueios da agenda e avisa quando ela volta. Feriado e recesso não precisam de cadastro.
- **Funil pela agenda:** o cron `fresha-funil` move o cartão quando a cliente marca, comparece, falta ou cancela. Avaliação e teste de mechas realizados vão para Orçamento pendente.
- **Conversões (Facebook):** a tela voltou a Configurações. O Lead sai no agendamento e a Compra, no comparecimento.
- **Fotos:** a foto continua visível para o agente quando a pergunta chega em outra mensagem, e a descrição distingue mechas, coloração completa, raiz e cabelo natural.
- **Agendador:** 26 rotinas de módulos removidos deixaram de ser chamadas.
- **Ordem da conversa:** com o relógio do servidor atrasado, a resposta era gravada antes da pergunta e o agente lia a conversa fora de ordem. A mensagem enviada agora nunca fica antes da última da conversa.
- **Custo:** a conversa, o resumo interno, o clima da conversa e o Operador do salão passam a usar um modelo mais barato.
- **Promessa sem encaminhar:** a trava agora reconhece "vou repassar seu caso para a nossa equipe" e segura a frase até a conversa ser mesmo encaminhada. O teste do agente usa a mesma trava.
- **Emoji cortado:** um emoji partido no resumo de uma ferramenta fazia o provedor recusar a chamada inteira.
- **Dia de meio expediente:** a consulta de salão aberto informa como ficam a manhã e a tarde do dia perguntado.
- **Recomeçar teste:** no menu da conversa, gerente e dono apagam o contato de um número de teste para começar do zero. Só existe com o canal em modo de teste.
- **Links no WhatsApp:** o link vai limpo e sem prévia. Antes a cliente podia receber `[localização](https://…)` e uma prévia quebrada.
- **Pausa da Shirley:** no máximo 3 atendimentos dela de meia em meia hora; o próximo começa 1 hora depois do início do terceiro. Tratamento, detox, finalização, teste de mechas, avaliação e coloração de raiz, que a equipe faz, ficam fora da conta.
- **Horário passado pela equipe:** quando uma pessoa oferece dia e hora na conversa, a Ravena agenda esse horário, mesmo fora do ritmo da Shirley. O CRM informa à agenda as horas que a equipe escreveu; ocupado ou bloqueado vai para a equipe, sem oferecer outro.
- **Penteado e maquiagem:** a Ravena sempre passa para a equipe; a agenda recusa marcar, remarcar ou cancelar esses serviços pela IA.
- **Devolver ao automático:** a Ravena responde na hora à mensagem que ficou pendente.
