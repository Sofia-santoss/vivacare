# Guia de fechamento: integração do app e dependências do banco

Este guia separa o trabalho de interface/API já presente no repositório das atividades que precisam ser feitas pela pessoa responsável pelo PostgreSQL. Não executar migrations em produção com base apenas neste roteiro; a DBA deve confirmar o banco, os privilégios e o procedimento autorizado.

## 1. Estado da integração no aplicativo

As telas abaixo já consultam a API do VivaCare. A prioridade é validar o comportamento com o banco preparado, não recriar essas conexões:

- Gestão de setores: listagem, cadastro, edição e ativação/desativação em frontend/src/components/ManagementApiList.tsx e frontend/src/components/ManagementRecordDialog.tsx. A API está em backend/src/setores/routes.ts.
- Gestão de equipes: listagem, cadastro, edição e status nos mesmos componentes de gestão. A API está em backend/src/equipes/routes.ts.
- Indicadores da gestão: NPS, satisfação e NPS por equipe consomem /api/indicadores, /api/indicadores/satisfacao e /api/indicadores/equipes. As consultas usam views agregadas no PostgreSQL e respeitam o escopo de hospital/setor do usuário. Os gráficos apresentam os grupos da página atual; a tabela mantém a paginação.
- TV Wall: frontend/src/ConnectedTvWall.tsx lê as APIs de indicadores e Ouvidoria e atualiza a cada minuto. Exibe somente números agregados.
- Ouvidoria: frontend/src/OmbudsmanWorkspace.tsx usa as rotas protegidas de listagem, classificação, histórico, tentativas de contato e conclusão. A lista também atualiza a cada minuto.
- Pesquisa pública: frontend/src/components/PublicSurveyFlow.tsx carrega pesquisa e envia respostas pela API pública. A pessoa responde uma pergunta por tela; o NPS é enviado ao concluir a pesquisa.

As telas de prévia são somente demonstração. Não usar a prévia para concluir que uma gravação ou consulta real funcionou.

## 2. Trabalho de interface já realizado

- A tela da pesquisa não informa mais “Etapa X de Y”.
- Perguntas opcionais podem ser puladas; as obrigatórias continuam exigindo resposta.
- As telas de NPS, satisfação e equipe mostram barras construídas com os registros retornados pelos endpoints de indicadores.
- A gestão de indicadores refaz a consulta a cada minuto, além de permitir atualização manual.

Arquivos alterados para esses comportamentos:
- frontend/src/components/PublicSurveyFlow.tsx
- frontend/src/index.css
- frontend/src/IndicatorViews.tsx

## 3. Pendências de aplicação que ainda precisam de decisão/desenvolvimento

- Salvamento progressivo: hoje frontend/src/components/PublicSurveyFlow.tsx envia as respostas juntas no envio final do NPS. Se a pessoa fechar a página antes desse envio, as respostas ainda não foram persistidas. Para cumprir salvamento a cada pergunta, será preciso definir uma rota de rascunho/submissão parcial, política de expiração e estrutura persistente com a dupla; isso não está incluído nas propostas 009/010. Não guardar respostas em armazenamento local do navegador como substituto, pois o dispositivo pode ser compartilhado.
- Filtros no painel: os endpoints atuais retornam grupos por setor/data/turno e aplicam o escopo de acesso do usuário, mas aceitam paginação, não filtros escolhidos pela pessoa gestora. Se o aceite exigir selecionar setor, período e turno na interface, isso pede alteração do contrato/API e do frontend; não exige necessariamente migration.
- Recuperação de senha: o link e a tela aparecem, mas a ação ainda informa que a recuperação não está disponível. Para concluir, combinar rota de solicitação, token de uso único/expiração e entrega por e-mail; a tabela ou estrutura de tokens precisa ser aprovada com a dupla.
- Preferências institucionais: a tela Configurações ainda mantém opções localmente. Preferências que precisem persistir entre sessões precisam de contrato/API e armazenamento definidos.

Esses itens devem ser incluídos no plano de aceite se forem requisitos do produto final.

## 4. Trabalho da dupla responsável pelo banco

### Etapa A — Confirmar o banco real e seu histórico

1. Confirmar no painel do serviço publicado qual banco o backend usa. A documentação registra vivacare_v2 como alvo informado pelo Render; conferir o valor atual diretamente no painel.
2. Conectar ao banco confirmado e guardar, fora do Git, o resultado de consultas somente leitura para banco, usuário atual, colunas e grants.
3. Reconciliar com a DBA quais mudanças 001–008 foram aplicadas. A documentação registra aplicações manuais 004–008 e ausência do ledger no banco hospedado. Não preencher ledger retroativamente, não registrar baseline por suposição e não reaplicar essas alterações às cegas.
4. Conferir identidade da aplicação, herança de roles, proprietário e privilégios efetivos. Corrigir somente com decisão da DBA e privilégios mínimos.

Referências: database/migrations/README.md, docs/RECONCILIACAO_MIGRATIONS_AIVEN.md e docs/API_PUBLICA_PENDENCIAS.md.

### Etapa B — Validar e promover a migration 009

A implementação está atualmente como proposta em database/proposals/009_escalas_pesquisas.up.sql. Ela ainda não é descoberta pelo runner. O código da pesquisa pública e os indicadores depende das colunas, associações e views definidas nessa proposta.

1. Comparar o schema e os dados do banco alvo com as premissas descritas em database/proposals/009_escalas_pesquisas.md.
2. Validar a proposta em PostgreSQL descartável. Usar o procedimento protegido documentado em docs/API_PUBLICA_PENDENCIAS.md, incluindo o banco exclusivo vivacare_surveys_test e o comando npm run test:surveys:db executado de backend. Não usar banco de produção ou o banco de outro teste.
3. Resolver qualquer divergência de perguntas NOTA, equipes/escalas, resposta sem turno, manifestações antigas ligadas a respostas e grants. O teste deve parar se a estrutura divergir; não alterar o SQL para ignorar a divergência.
4. Após aprovação da DBA, promover o SQL revisado para um arquivo oficial imutável em database/migrations/009_escalas_pesquisas.up.sql. Atualizar o README do controle de migrations e executar as verificações de cadeia e checksum em uma base descartável.
5. Aplicar no ambiente de homologação e validar antes de planejar produção. O runner local bloqueia alvos remotos e produção; não tentar contornar esse bloqueio. A DBA deve definir o procedimento operacional aprovado para o Aiven, fazer backup restaurável e registrar evidência da aplicação.

### Etapa C — Validar e promover a migration 010

A implementação está atualmente como proposta em database/proposals/010_versionamento_opcoes_perguntas.up.sql. A tela de perguntas e a API já trabalham com versões e alternativas, mas isso precisa existir no banco.

1. Confirmar que a 009 foi reconciliada e está aplicada no ambiente de homologação.
2. Seguir docs/PASSO_A_PASSO_MIGRATION_010.md: confirmar roles e grants, fazer cópia de homologação e testar criação/edição de pergunta OPCAO com respostas sintéticas.
3. Validar que edição cria uma nova versão e preserva as respostas vinculadas à versão anterior; a API deve rejeitar uma alternativa que não esteja cadastrada.
4. Depois da revisão e aprovação, promover a proposta para database/migrations/010_versionamento_opcoes_perguntas.up.sql, atualizar o README de migrations e validar a cadeia/checksum em base descartável.
5. Planejar a aplicação em produção com DBA, backup restaurável e janela controlada. Não rodar a proposta diretamente no Aiven nem usar o runner remoto bloqueado.

### Etapa D — Configuração e teste integrado

Depois de homologação aprovada:

1. Confirmar as variáveis e segredos no ambiente de hospedagem, sem copiá-los para o repositório ou para mensagens.
2. Confirmar que o serviço de API inicia e que o health check verifica banco e schema necessário; SELECT 1 sozinho não prova que as migrations das pesquisas estão completas.
3. Com usuário sintético autorizado, validar cadastro/edição de setor e equipe e confirmar que o escopo de cada perfil impede acesso a setores não atribuídos.
4. Enviar respostas sintéticas por pesquisa pública, incluindo NPS e avaliações setoriais. Conferir que as contagens e médias nos endpoints correspondem às respostas, respeitando a regra de ocultar grupos com menos de três respostas.
5. Validar a atualização da gestão e da TV Wall e conferir que a TV Wall não mostra dados pessoais.
6. Abrir uma manifestação sintética pela Ouvidoria e validar protocolo, classificação, histórico, tentativa de contato e conclusão. Confirmar que ela permanece independente da resposta anônima.
7. Registrar URLs testadas, horário, resultados e erros sem dados pessoais. Repetir a validação depois de qualquer publicação que altere backend ou banco.

## 5. Critério de conclusão

O trabalho pode ser considerado integrado quando os endpoints públicos de pesquisa respondem sem 503, uma submissão sintética é persistida, os indicadores refletem essa submissão, as operações de setores/equipes respeitam os perfis, a Ouvidoria completa seu ciclo independente e a TV Wall apresenta apenas agregados atualizados.

## 6. Implementações adicionadas depois deste guia

As pendências descritas na seção 3 foram parcialmente implementadas no código da aplicação. O banco e os serviços de e-mail ainda precisam das ações listadas abaixo; os endpoints novos não devem ser considerados ativos em produção antes delas.

### Salvamento progressivo de pesquisa

- Ao começar uma pesquisa, a API cria um token aleatório e persiste somente seu SHA-256. Ao avançar de pergunta, a resposta é gravada no rascunho, sem incluir nome ou contato. Uma pergunta opcional pode ser removida do rascunho.
- O rascunho expira em 24 horas. Ao enviar o NPS, a submissão final segue o fluxo anônimo existente e o rascunho é removido.
- Rotas: `POST /api/public/pesquisas/:codigo/rascunhos` e `PUT /api/public/pesquisas/:codigo/rascunhos/:perguntaId`, com o token no header `X-Survey-Draft-Token`.
- O token permanece em memória na página. O rascunho fica protegido no banco, mas não há retomada automática se a pessoa fechar/recarregar a página; para retomar, será preciso desenhar um mecanismo sem identificar o paciente.

### Redefinição de senha

- As rotas `POST /api/auth/password-reset/request` e `/complete` enviam link genérico, protegem contra enumeração de e-mail, aceitam token de uso único por 30 minutos, guardam apenas hash e revogam sessões existentes após a troca.
- A entrega depende do SMTP existente: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` e `USER_INVITE_FROM`. Defina `USER_PASSWORD_RESET_URL_BASE` para a URL pública `/redefinir-senha`; sua origem precisa estar em `AUTH_ALLOWED_ORIGINS` e produção exige HTTPS.
- O front-end contém o formulário de solicitação e a tela para definir a senha pelo link.

### Migration proposta 011 e ações da dupla

O código usa `database/proposals/011_rascunhos_recuperacao_senha.up.sql`. É uma proposta e ainda não é migration oficial. A dupla deve:

1. Conferir o schema real e a sequência oficial. Reconciliar 001–008 antes de qualquer aplicação e validar 009, 010 e 011 em uma cópia descartável/homologação; 011 depende das tabelas de pesquisa/perguntas já estabelecidas por 009/010 e das tabelas de autenticação de 001/006.
2. Revisar tabelas, FKs, índices e privilégios de `rascunhos_pesquisa` e `tokens_redefinicao_senha`, incluindo a role `vivacare_auth_maintenance`. Confirmar `vivacare_app` com as permissões de senha/sessão usadas pela redefinição.
3. Após aprovação da DBA, promover a proposta a migration oficial imutável 011, registrar checksum pelo procedimento oficial e aplicar primeiro em homologação. Não executar o SQL de proposta diretamente no Aiven/produção.
4. Provisionar SMTP e a URL HTTPS do link no ambiente do backend. Não colocar senhas SMTP em Git.
5. Atualizar o job MAINT `cleanupPublicSubmissionLimits`: agora ele também remove rascunhos e tokens expirados e exige os grants restritos da 011. Só executar esse código depois da migration e dos grants serem aprovados.
6. Validar em homologação: rascunho persiste ao avançar, não aparece em indicadores antes do NPS, envio final o remove, token expirado é recusado; solicitação de reset não revela se o e-mail existe, link funciona uma vez e revoga sessão antiga. Fazer tudo com contas/respostas sintéticas.

### Preferências

“Atualização automática” e “Exibir TV Wall” agora persistem em `localStorage` deste navegador e controlam indicadores, Ouvidoria e TV Wall. São preferências pessoais do dispositivo; não exigem migration. Preferências compartilhadas pelo hospital exigem endpoint e tabela próprios, ainda fora deste escopo.
