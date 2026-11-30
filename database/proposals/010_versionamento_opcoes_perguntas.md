# Proposta 010 — versionamento de perguntas e alternativas

Esta migration ainda nao esta aplicada em producao. Ela depende de validar os grants efetivos e confirmar a estrutura atual do banco `vivacare_v2`.

- Edicoes criam uma nova linha com `versao` incrementada e `pergunta_anterior_id`; a versao anterior fica inativa. Respostas existentes continuam apontando para a pergunta original.
- `OPCAO` usa `pergunta_opcoes`, com valor e ordem por versao. A API publica devolve somente opcoes ativas; o envio valida o valor na lista configurada.
- A tabela nao guarda respostas nem identificadores de pacientes. O texto da alternativa selecionada continua em `resposta_detalhes.resposta_opcao`.
- Aplicar primeiro em copia/staging, conferir que `vivacare_app` so le opcoes e que a role de manutencao tem os grants descritos. Conferir backups e restauracao antes de producao.

Rollback: nao executar `DROP TABLE` nem remover colunas se ja houver respostas ligadas a perguntas versionadas. Planejar rollback como restauracao coordenada com DBA; esta proposta nao inclui down destrutivo.
