-- Sessao explicitamente read-only: todas as instrucoes abaixo sao SELECTs de catalogo.
BEGIN TRANSACTION READ ONLY;

-- Diagnóstico somente leitura para a base vivacare_v2.
-- Executar com a mesma identidade usada pelo serviço do Render, se a DBA puder fazê-lo
-- sem revelar nem copiar credenciais. Não concede privilégios nem altera dados/schema.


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
SELECT name, to_regclass(format('public.%I', name)) IS NOT NULL AS object_exists
  FROM unnest(ARRAY[
    'respostas_escalas', 'submissoes_pesquisa_idempotencia', 'submissoes_publicas_limites_ip',
    'pergunta_opcoes', 'rascunhos_pesquisa',
    'tokens_redefinicao_senha', 'vw_indicadores_nps_equipe_dia_turno',
    'vw_indicadores_satisfacao_setor_dia_turno'
  ]) AS expected(name)
 ORDER BY name;

ROLLBACK;
-- Diagnostico de runtime VivaCare para PostgreSQL/Aiven.
-- Estritamente somente leitura: execute conectado ao banco vivacare_v2.
-- Nao executa migrations e nao presume que qualquer objeto exista.

-- 1. Identidade efetiva, banco, schema e membership da role da aplicacao.
SELECT current_database() AS banco,
       current_user AS usuario_efetivo,
       session_user AS usuario_sessao,
       current_schema() AS schema_atual,
       current_setting('server_version') AS versao_postgresql,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_schema_privilege('vivacare_app', 'public', 'USAGE') END AS app_public_usage,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_schema_privilege('vivacare_app', 'public', 'CREATE') END AS app_public_create;

SELECT r.rolname AS role,
       r.rolcanlogin AS pode_login,
       r.rolsuper AS superuser,
       r.rolinherit AS herda_privilegios,
       m.rolname AS membro_de,
       am.admin_option
FROM pg_roles r
LEFT JOIN pg_auth_members am ON am.member = r.oid
LEFT JOIN pg_roles m ON m.oid = am.roleid
WHERE r.rolname IN ('vivacare_app', 'vivacare_auth_maintenance', 'avnadmin')
ORDER BY r.rolname, m.rolname;

-- 2. Objetos public.* presentes; inclui tipo, owner e existencia de RLS.
SELECT n.nspname AS schema_name,
       c.relname AS objeto,
       c.relkind AS tipo,
       pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_habilitado,
       c.relforcerowsecurity AS rls_forcado
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
ORDER BY c.relkind, c.relname;

-- 3. Privilégios efetivos da role de runtime em tabelas/views/sequences.
SELECT n.nspname AS schema_name,
       c.relname AS objeto,
       c.relkind AS tipo,
       privilege.privilegio,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_table_privilege('vivacare_app', c.oid, privilege.privilegio) END AS permitido
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS privilege(privilegio)
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm')
ORDER BY c.relname, privilege.privilegio;

-- Privilégios efetivos sobre sequences (nextval/currval requer USAGE ou SELECT).
SELECT n.nspname AS schema_name,
       c.relname AS sequence,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_sequence_privilege('vivacare_app', c.oid, 'USAGE') END AS usage,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_sequence_privilege('vivacare_app', c.oid, 'SELECT') END AS can_select,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vivacare_app')
            THEN has_sequence_privilege('vivacare_app', c.oid, 'UPDATE') END AS can_update
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY c.relname;

-- 4. Objetos/colunas de runtime prioritários. Ausência aparece como existe=false.
WITH esperados(tabela, coluna) AS (
  VALUES
    ('hospitais', 'id'), ('setores', 'id'), ('setores', 'hospital_id'),
    ('equipes', 'id'), ('equipes', 'setor_id'), ('equipes', 'ativa'),
    ('turnos', 'id'), ('turnos', 'hora_inicio'), ('turnos', 'hora_fim'), ('turnos', 'ativo'),
    ('usuarios', 'id'), ('usuarios', 'hospital_id'), ('usuarios', 'senha_hash'),
    ('usuarios', 'deve_trocar_senha'), ('usuario_setores', 'usuario_id'), ('usuario_setores', 'setor_id'),
    ('perfis', 'id'), ('perfis', 'codigo'), ('permissoes', 'codigo'),
    ('perfis_permissoes', 'perfil_id'), ('perfis_permissoes', 'permissao_codigo'),
    ('sessoes', 'token_hash'), ('sessoes', 'usuario_id'), ('sessoes', 'expira_em'), ('sessoes', 'revogada_em'), ('eventos_auditoria', 'id'),
    ('login_bloqueios', 'chave_hash'), ('login_bloqueios', 'tentativas_falhas'),
    ('login_limites_ip', 'chave_hash'), ('login_limites_ip', 'solicitacoes'),
    ('pesquisas', 'id'), ('pesquisas', 'setor_id'), ('pesquisas', 'ativa'), ('pesquisas', 'codigo_publico'),
    ('perguntas', 'id'), ('perguntas', 'pesquisa_id'), ('perguntas', 'tipo_resposta'),
    ('perguntas', 'finalidade_nota'), ('perguntas', 'nota_minima'), ('perguntas', 'nota_maxima'),
    ('perguntas', 'versao'), ('perguntas', 'pergunta_anterior_id'),
    ('respostas', 'id'), ('respostas', 'pesquisa_id'), ('respostas', 'turno_id'), ('respostas', 'nota_nps'),
    ('resposta_detalhes', 'pergunta_id'), ('resposta_detalhes', 'resposta_nota'),
    ('respostas_escalas', 'resposta_id'), ('respostas_escalas', 'resultado'),
    ('membros_escala', 'id'), ('membros_escala', 'escala_id'), ('membros_escala', 'usuario_id'),
    ('membros_escala', 'funcao_na_escala'), ('membros_escala', 'removido_em'), ('membros_escala', 'removido_por_usuario_id'),
    ('escalas_trabalho', 'id'), ('escalas_trabalho', 'equipe_id'), ('escalas_trabalho', 'turno_id'),
    ('escalas_trabalho', 'data_trabalho'), ('escalas_trabalho', 'status'), ('escalas_trabalho', 'observacoes'),
    ('submissoes_pesquisa_idempotencia', 'chave_hash'), ('submissoes_pesquisa_idempotencia', 'payload_hash'),
    ('submissoes_publicas_limites_ip', 'chave_hash'),
    ('vw_indicadores_nps_setor_dia_turno', 'nps'),
    ('vw_indicadores_satisfacao_setor_dia_turno', 'media_satisfacao'),
    ('vw_indicadores_nps_equipe_dia_turno', 'equipe_id'),
    ('manifestacoes', 'id'), ('manifestacoes', 'hospital_id'), ('manifestacoes', 'resposta_id'),
    ('escalas', 'id'), ('escala_profissionais', 'escala_id'),
    ('rascunhos_pesquisa', 'token_hash'), ('rascunhos_pesquisa', 'respostas'),
    ('tokens_redefinicao_senha', 'token_hash'), ('tokens_redefinicao_senha', 'usuario_id'),
    ('pergunta_opcoes', 'pergunta_id'), ('pergunta_opcoes', 'valor')
)
SELECT e.tabela,
       e.coluna,
       (c.oid IS NOT NULL) AS tabela_existe,
       (a.attnum IS NOT NULL) AS coluna_existe,
       CASE WHEN a.attnum IS NOT NULL THEN format_type(a.atttypid, a.atttypmod) END AS tipo_coluna,
       CASE WHEN a.attnum IS NOT NULL THEN NOT a.attnotnull END AS aceita_null
FROM esperados e
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = e.tabela AND c.relkind IN ('r', 'p', 'v', 'm')
LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = e.coluna AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY e.tabela, e.coluna;

-- 5. Estruturas das propostas 009, 010 e 011, somente quando presentes.
SELECT c.relname AS objeto_proposta,
       a.attname AS coluna,
       format_type(a.atttypid, a.atttypmod) AS tipo,
       a.attnotnull AS not_null,
       pg_get_expr(d.adbin, d.adrelid) AS default_expr
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
WHERE c.relname IN (
  'escalas', 'escalas_trabalho', 'membros_escala', 'escala_profissionais', 'pesquisa_setores', 'pesquisa_turnos',
  'respostas', 'resposta_detalhes', 'respostas_escalas', 'submissoes_pesquisa_idempotencia',
  'submissoes_publicas_limites_ip', 'pergunta_opcoes', 'login_bloqueios', 'login_limites_ip',
  'vw_indicadores_nps_setor_dia_turno', 'vw_indicadores_satisfacao_setor_dia_turno',
  'vw_indicadores_nps_equipe_dia_turno',
  'rascunhos_pesquisa', 'tokens_redefinicao_senha'
)
ORDER BY c.relname, a.attnum;

-- Constraints e índices relacionados às propostas e ao runtime.
SELECT c.relname AS tabela,
       con.conname AS constraint_name,
       con.contype AS tipo,
       pg_get_constraintdef(con.oid, true) AS definicao
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('perguntas', 'pergunta_opcoes', 'pesquisas', 'escalas', 'escalas_trabalho', 'membros_escala',
                    'escala_profissionais', 'respostas', 'resposta_detalhes', 'respostas_escalas',
                    'submissoes_pesquisa_idempotencia', 'submissoes_publicas_limites_ip', 'manifestacoes', 'rascunhos_pesquisa',
                    'tokens_redefinicao_senha', 'login_bloqueios', 'login_limites_ip',
                    'vw_indicadores_nps_setor_dia_turno', 'vw_indicadores_satisfacao_setor_dia_turno',
                    'vw_indicadores_nps_equipe_dia_turno')
ORDER BY c.relname, con.conname;

SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('perguntas', 'pergunta_opcoes', 'pesquisas', 'escalas', 'escalas_trabalho', 'membros_escala',
                    'escala_profissionais', 'respostas', 'resposta_detalhes', 'respostas_escalas',
                    'submissoes_pesquisa_idempotencia', 'submissoes_publicas_limites_ip', 'manifestacoes', 'rascunhos_pesquisa',
                    'tokens_redefinicao_senha', 'login_bloqueios', 'login_limites_ip')
ORDER BY tablename, indexname;

-- 6. Estado de tabelas de referência e de ledger, sem ler dados pessoais.
-- reltuples é uma estimativa de catálogo (não uma contagem exata).
WITH esperadas(tabela) AS (
  VALUES ('hospitais'), ('perfis'), ('permissoes'), ('perfis_permissoes'),
         ('setores'), ('equipes'), ('usuarios'), ('pesquisas'), ('perguntas'),
         ('manifestacoes'), ('vivacare_schema_migrations')
)
SELECT e.tabela,
       (c.oid IS NOT NULL) AS existe,
       CASE WHEN c.oid IS NOT NULL THEN GREATEST(c.reltuples, 0)::bigint END AS linhas_estimadas,
       CASE WHEN c.oid IS NOT NULL THEN pg_get_userbyid(c.relowner) END AS owner
FROM esperadas e
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = e.tabela AND c.relkind IN ('r', 'p')
ORDER BY e.tabela;

-- Os dados de referência (perfis, permissões e hospitais) não são consultados
-- por nome de tabela aqui para que o arquivo completo continue executável
-- quando alguma tabela ainda não existir. Use os resultados de existência acima
-- antes de consultar seus valores em uma sessão de diagnóstico separada.
