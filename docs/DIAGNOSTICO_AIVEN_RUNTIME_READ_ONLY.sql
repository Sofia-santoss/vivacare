-- Diagnóstico somente leitura para a base vivacare_v2.
-- Executar com a mesma identidade usada pelo serviço do Render, se a DBA puder fazê-lo
-- sem revelar nem copiar credenciais. Não concede privilégios nem altera dados/schema.

BEGIN TRANSACTION READ ONLY;

-- 1) Confirme banco e identidade efetivas da sessão da aplicação.
SELECT current_database() AS database_name,
       session_user AS login_role,
       current_user AS effective_role,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN pg_has_role(session_user, 'vivacare_app', 'USAGE') ELSE false END AS login_inherits_app_role,
       has_schema_privilege(current_user, 'public', 'USAGE') AS schema_usage,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_schema_privilege('vivacare_app', 'public', 'USAGE') ELSE false END AS app_role_schema_usage,
       to_regclass('public.vivacare_schema_migrations') IS NOT NULL AS migration_ledger_exists;

-- 2) Permissões efetivas do current_user nos módulos que hoje falham.
-- Uma linha ausente indica objeto ausente; false indica privilégio efetivo ausente.
SELECT c.relname AS object_name,
       pg_get_userbyid(c.relowner) AS owner_name,
       has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
       has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
       has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
       has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_table_privilege('vivacare_app', c.oid, 'SELECT') ELSE false END AS app_role_can_select,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_table_privilege('vivacare_app', c.oid, 'INSERT') ELSE false END AS app_role_can_insert,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_table_privilege('vivacare_app', c.oid, 'UPDATE') ELSE false END AS app_role_can_update,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_table_privilege('vivacare_app', c.oid, 'DELETE') ELSE false END AS app_role_can_delete
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r','p','v','m')
   AND c.relname IN (
     'permissoes','perfis','perfis_permissoes','hospitais','usuarios','usuario_setores',
     'setores','equipes','turnos','escalas_trabalho','membros_escala','eventos_auditoria',
     'pesquisas','perguntas','pergunta_opcoes','respostas','resposta_detalhes',
     'respostas_escalas','manifestacoes','historico_manifestacoes'
   )
 ORDER BY c.relname;

-- 3) Privilégios efetivos sobre sequências usadas em INSERT.
SELECT c.relname AS sequence_name,
       pg_get_userbyid(c.relowner) AS owner_name,
       has_sequence_privilege(current_user, c.oid, 'USAGE') AS can_use,
       has_sequence_privilege(current_user, c.oid, 'SELECT') AS can_read,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app') THEN has_sequence_privilege('vivacare_app', c.oid, 'USAGE') ELSE false END AS app_role_can_use
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'S'
   AND c.relname IN (
     'eventos_auditoria_id_seq','setores_id_seq','equipes_id_seq','turnos_id_seq',
     'escalas_trabalho_id_seq','membros_escala_id_seq','usuarios_id_seq',
     'pesquisas_id_seq','perguntas_id_seq','respostas_id_seq','resposta_detalhes_id_seq',
     'manifestacoes_id_seq','historico_manifestacoes_id_seq'
   )
 ORDER BY c.relname;

-- 4) Dependências de schema requeridas pelas rotas públicas e administrativas.
SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND (table_name, column_name) IN (
     ('perguntas','finalidade_nota'), ('perguntas','nota_minima'), ('perguntas','nota_maxima'),
     ('perguntas','versao'), ('perguntas','pergunta_anterior_id'), ('respostas','turno_id'), ('respostas','equipe_id'),
     ('pergunta_opcoes','pergunta_id'), ('pergunta_opcoes','valor'), ('pergunta_opcoes','ordem'),
     ('usuario_setores','usuario_id'), ('usuario_setores','setor_id'),
     ('escalas_trabalho','setor_id'), ('escalas_trabalho','equipe_id'), ('escalas_trabalho','turno_id')
   )
 ORDER BY table_name, column_name;

-- 5) Perfis e permissões cadastrados; não retorna usuários nem dados de pesquisas.
SELECT CASE WHEN to_regclass('public.perfis_permissoes') IS NOT NULL
            THEN has_table_privilege(current_user, 'public.perfis_permissoes', 'SELECT') ELSE false END AS can_read_profile_permissions,
       CASE WHEN to_regclass('public.permissoes') IS NOT NULL
            THEN has_table_privilege(current_user, 'public.permissoes', 'SELECT') ELSE false END AS can_read_permissions_catalog;

-- 6) Estado estrutural das propostas 009–011. Isto não determina se é seguro promovê-las;
-- comparar com o histórico operacional e revisar a migration completa antes de qualquer DDL.
SELECT name, to_regclass(format('public.%I', name)) IS NOT NULL AS exists
  FROM unnest(ARRAY[
    'respostas_escalas', 'submissoes_pesquisa_idempotencia', 'submissoes_publicas_limites_ip',
    'pergunta_opcoes', 'rascunhos_pesquisa',
    'tokens_redefinicao_senha', 'vw_indicadores_nps_equipe_dia_turno',
    'vw_indicadores_satisfacao_setor_dia_turno'
  ]) AS expected(name)
 ORDER BY name;

ROLLBACK;
