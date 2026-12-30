---
impacto: capacidade_nova
secao: corrigido
titulo: A assistente corrige e repete o pedido que o sistema externo recusou sem gravar
---

Quando um servidor MCP externo recusa uma gravação e declara que nada foi gravado (`nada_gravado: true` no conteúdo estruturado), a assistente recebe o motivo, corrige o pedido e tenta de novo na mesma resposta. Antes ela via só um erro genérico e passava a conversa para a equipe. Falha sem essa declaração continua indo para a equipe, para não gravar em dobro.
