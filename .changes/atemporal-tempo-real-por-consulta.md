---
impacto: capacidade_nova
secao: adicionado
titulo: Telas atualizadas por leitura periódica, para quem usa o menor plano do Supabase
---

Com `TEMPO_REAL_MODO=consulta` no `.env`, a tela deixa de assinar o canal de mudanças do Supabase e pergunta a cada 6 segundos o que mudou. O canal lê o banco cerca de 10 vezes por segundo enquanto houver uma tela aberta; no menor plano isso tomava 65% do tempo do banco e as conversas passavam do tempo limite. Vazio, tudo segue como antes.
