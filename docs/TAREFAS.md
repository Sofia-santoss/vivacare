# Registro de tarefas - VivaCare

Responsáveis: **Pessoa A** = Raissa (backend e banco) · **Pessoa B** = Sofia (frontend e documentação).

## Concluidas

| Tarefa | Estado |
|---|---|
| Criação do repositório, clone, `.gitignore` e README inicial | Concluída |
| Estrutura `frontend`, `backend`, `database` e `docs` | Criada |
| Health check do backend | Implementado em `GET /health`; depende de acesso ao PostgreSQL |
| Validações de formulário e acessibilidade básica do fluxo do paciente | Implementadas |
| Contratos e cliente HTTP do frontend para pesquisas e Ouvidoria | Implementados |
| Rotas publicas de leitura, resposta anonima e Ouvidoria | Implementadas e com typecheck; aguardam schema e configuracao do banco |
| Lista administrativa de pesquisas com abertura, cópia de link e QR Code baixável | Implementada na Pessoa B; requer pesquisa ativa e fluxo público operacional |
| Guia de operação do SUPER_ADMIN e roteiro de aceite ponta a ponta | Criado pela Pessoa B |

## Em andamento

| Tarefa | Responsavel | Observacao |
|---|---|---|
| Revisar e promover a proposta de escalas como migration 009 | Pessoa A | A migration oficial 008 já existe. A proposta 009 continua fora do runner; depende da reconciliação operacional, validação em banco descartável, classificação `NOTA` e contagem de manifestações legadas vinculadas |
| Validar o fluxo ponta a ponta no ambiente de teste | A + B | Após compatibilidade do schema e bootstrap da conta administradora |

## Pendentes

- Aprovar o contrato e o schema de alternativas para perguntas `OPCAO`; até lá o campo aceita texto livre.
- Confirmar no Render os segredos SMTP e a entrega real de convites.
- Revisar gestão de perguntas e registrar auditoria transacional das mutações.
- Revisar os fluxos e o desenho final com as referências visuais acordadas.
- Validar o acesso `SUPER_ADMIN` e as jornadas completas após a reconciliação do banco.
- Implementar e integrar indicadores de satisfação e totais agregados da Ouvidoria na TV Wall; endpoint de satisfação depende da migration 009.
- Disponibilizar indicadores agregados por equipe, sem exposição de respostas individuais; requer endpoint backend e objetos de 009.

## Dependências de banco

A proposta `database/proposals/009_escalas_pesquisas.up.sql` ainda não faz parte de `database/migrations`. A versão oficial 008 já está ocupada por `008_manifestacoes_hospital_scope`; a proposta não deve ser aplicada nem promovida antes da reconciliação descrita em `docs/API_PUBLICA_PENDENCIAS.md`. Os limites aprovados para pesquisa e Ouvidoria são 60 requisições por IP a cada 60 segundos, com contadores independentes; a limpeza horária depende do Cron Job separado com identidade MAINT.

## Divisão para concluir a entrega

| Responsável | Trabalho pendente |
|---|---|
| Pessoa A — Raissa (backend/banco) | Reconciliar e auditar o banco exato `vivacare_v2`; revisar com a DBA o histórico 004–008 e a proposta 009; confirmar/aprovisionar roles e grants mínimos; aplicar a migration aprovada no alvo correto; testar a API pública e o bootstrap. Definir no banco versionamento de perguntas e alternativas de `OPCAO`; publicar endpoints agregados de satisfação, NPS por equipe e total de manifestações para Gestão/TV Wall. |
| Pessoa B — Sofia (frontend/documentação) | Configuração de origem/API no Render (confirmada pela equipe); operação do SUPER_ADMIN; criação e ativação de pesquisa e perguntas depois da liberação do schema; distribuição do link/QR implementada na lista de pesquisas; consumir e exibir os endpoints agregados quando forem publicados; validar o fluxo público, estados de erro, Ouvidoria e TV Wall com dados sintéticos; anexar evidências ao relatório de testes e revisar o Figma/pitch. |

Não inserir respostas de pacientes diretamente no banco ou no painel. Validar pelo link público com dados sintéticos; as telas de Gestão e TV Wall devem mostrar apenas os agregados permitidos.
