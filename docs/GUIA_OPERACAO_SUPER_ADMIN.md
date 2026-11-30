# Guia de operação do VivaCare para SUPER_ADMIN

Este guia descreve o que a pessoa administradora pode configurar pela interface e o que depende da responsável pelo banco. A conta SUPER_ADMIN administra dados da instituição pela API; ela não aplica migrations nem corrige o schema do PostgreSQL.

## Antes de cadastrar uma pesquisa

1. Entre no frontend publicado com a conta SUPER_ADMIN.
2. Em **Setores**, confirme que Recepção, Triagem, Enfermagem e Médico existem e estão ativos.
3. Em **Turnos**, cadastre os horários usados pelo hospital. Em **Equipes** e **Escalas**, relacione equipe, setor, turno e data quando o hospital já tiver esses dados definidos.
4. Em **Pesquisas**, crie uma pesquisa para o setor correto. Ela começa inativa.
5. Em **Perguntas**, associe perguntas à pesquisa, ordene as etapas e marque as obrigatórias. Revise a pesquisa antes de ativá-la.
6. Ative a pesquisa. Na lista, use **Abrir** para conferir o fluxo, **Copiar link** para compartilhá-lo ou **QR Code** para exibir e baixar o código.

O link usa o `codigo_publico` da pesquisa, no formato `https://vivacare-frontend1.onrender.com/pesquisa/<codigo-publico>`. O QR Code é gerado localmente no frontend e aponta para esse mesmo link. Confira a URL num celular antes de imprimir/distribuir o QR.

## Limitações atuais

- A rota pública depende do schema da proposta de escalas 009. No estado verificado em 28/11/2026, ela respondia `503 PUBLIC_SURVEY_UNAVAILABLE`; o teste de conexão do banco não garante que as tabelas, colunas, views e permissões estejam presentes.
- A criação de novas perguntas `NOTA` está bloqueada até a migration aprovada e a configuração de finalidade/faixa. As perguntas `OPCAO` ainda não têm uma lista de alternativas; o valor é texto livre.
- Indicadores de NPS são agregados por setor, dia e turno. Grupos com menos de três respostas não aparecem. Não existe consulta de respostas individuais no painel, para preservar o anonimato.
- A TV Wall carrega NPS, satisfação, NPS por equipe e contagem agregada da Ouvidoria pela API; atualiza a cada minuto. Satisfação e NPS por equipe dependem das views da migration 009. Contagens de um ou dois chamados são suprimidas.
- A Ouvidoria exige uma manifestação enviada com consentimento. Uma lista vazia significa que não há manifestações visíveis para a conta/hospital ou que a consulta falhou; confira a mensagem de erro da tela.

## Teste de aceite após a correção do banco

Use dados sintéticos e um setor de teste aprovado pelo hospital:

1. Confirme com a DBA que o serviço web aponta para o banco auditado, que as migrations foram reconciliadas e que a proposta 009 foi aprovada e aplicada pelo procedimento autorizado.
2. Cadastre e ative uma pesquisa; copie o link mostrado na lista.
3. Abra o link em uma janela anônima de navegador. A pesquisa pública não pede login.
4. Envie uma resposta sintética e confirme a tela de conclusão.
5. Envie respostas suficientes para que o grupo de privacidade alcance três respostas; então confira o NPS na Gestão e na TV Wall.
6. Envie uma manifestação de teste com consentimento; confira o protocolo na Ouvidoria e registre contato/status/conclusão.
7. Confira que a TV Wall só mostra números agregados e não exibe nome, telefone, protocolo, relato ou resposta individual.

Não use pacientes reais para validar a implantação. Não coloque credenciais, contatos ou relatos de teste no Git.
