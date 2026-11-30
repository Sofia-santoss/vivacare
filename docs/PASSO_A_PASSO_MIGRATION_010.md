# Passo a passo da migration 010 (Raissa / banco)

**Alvo informado pelo Render:** banco `vivacare_v2` no Aiven. Confirme o nome no painel antes de rodar qualquer SQL. Nao cole senha, URL completa nem certificado no chat ou no GitHub.

## 1. Confirmar estrutura e grants (somente leitura)

No console SQL do Aiven, conectada ao banco usado pelo Render, rode:

```sql
SELECT current_database() AS banco, current_user AS usuario, version() AS postgres;

SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name='perguntas'
ORDER BY ordinal_position;

SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name IN ('perguntas','resposta_detalhes')
ORDER BY table_name, grantee, privilege_type;

SELECT to_regclass('public.schema_migrations') AS ledger;
SELECT to_regclass('public.pergunta_opcoes') AS opcoes_existentes;
SELECT count(*) AS perguntas FROM public.perguntas;
SELECT count(*) AS respostas FROM public.respostas;
```

Anote o resultado localmente e confirme com a Sofia que o alvo é `vivacare_v2`. Se tabela/coluna diferir do esperado, parar e mandar o inventário sem credenciais. Nao inventar registros no ledger: o histórico conhecido das migrations anteriores é parcial.

## 2. Preparar cópia e revisar

1. Fazer backup/snapshot pelo Aiven e confirmar que a equipe sabe restaurá-lo.
2. Aplicar primeiro numa cópia de homologação com schema e dados sintéticos representativos.
3. Abrir `database/proposals/010_versionamento_opcoes_perguntas.up.sql` e comparar cada grant com as roles reais. A proposta pressupõe `vivacare_app` (runtime) e `vivacare_auth_maintenance` (manutenção); se não existirem ou tiverem outro propósito, não executar até o DBA ajustar os grants.
4. Conferir se a proposta 009 já está aplicada: a API pública depende de `finalidade_nota`, `nota_minima`, `nota_maxima` e demais objetos da 009. A 010 não corrige a 503 causada por 009 pendente.

## 3. Aplicar em homologação

Executar o arquivo 010 inteiro na conexão homologada, em uma sessão, e confirmar `COMMIT`. Depois validar:

```sql
SELECT column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name='perguntas'
  AND column_name IN ('versao','pergunta_anterior_id');

SELECT to_regclass('public.pergunta_opcoes') AS tabela;
SELECT grantee, privilege_type FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name='pergunta_opcoes';
```

Testar via app: criar pergunta OPCAO com pelo menos duas alternativas; tentar enviar opção cadastrada e valor inventado; editar texto/alternativas; confirmar que a versão antiga fica inativa e que respostas antigas continuam ligadas ao ID/texto antigos. Fazer tudo com respostas sintéticas. A migration, isoladamente, ainda não habilita o fluxo na aplicação; aguarde a Sofia publicar a versão do backend/frontend que usa os campos novos.

## 4. Produção

Só depois de homologação aprovada: combinar janela, confirmar backup recente/restaurável, conferir novamente `current_database()`, aplicar o mesmo arquivo uma única vez no banco `vivacare_v2`, validar os objetos e acompanhar os logs do Render. Não rodar `npm run migrate` remotamente nem executar migration proposta direto no banco sem o registro/revisão do DBA.

## Comportamento esperado

- Toda edição de pergunta cria novo ID e incrementa `versao`; a pergunta anterior é desativada, preservando FKs das respostas passadas.
- Pergunta OPCAO possui opções ordenadas por versão; o paciente escolhe uma opção, e a API recusa valores fora da lista.
- Versões/opções antigas não devem ser excluídas se houver respostas associadas.
