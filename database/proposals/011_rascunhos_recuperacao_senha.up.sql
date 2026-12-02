-- Proposta 011: rascunhos anonimos da pesquisa e tokens de redefinicao de senha.
-- Promover para migration oficial somente apos revisar a reconciliacao 001-010.
-- Esta proposta NAO deve ser executada diretamente em producao.

CREATE TABLE public.rascunhos_pesquisa (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  pesquisa_id bigint NOT NULL REFERENCES public.pesquisas(id) ON DELETE CASCADE,
  respostas jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(respostas) = 'object'),
  criado_em timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em timestamptz NOT NULL
);
CREATE INDEX ix_rascunhos_pesquisa_expira ON public.rascunhos_pesquisa(expira_em);
CREATE INDEX ix_rascunhos_pesquisa_id ON public.rascunhos_pesquisa(pesquisa_id);
REVOKE ALL ON TABLE public.rascunhos_pesquisa FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rascunhos_pesquisa TO vivacare_app;
GRANT SELECT (expira_em), DELETE ON TABLE public.rascunhos_pesquisa TO vivacare_auth_maintenance;

CREATE TABLE public.tokens_redefinicao_senha (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  usuario_id bigint NOT NULL UNIQUE REFERENCES public.usuarios(id) ON DELETE CASCADE,
  criado_em timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em timestamptz NOT NULL
);
CREATE INDEX ix_tokens_redefinicao_senha_expira ON public.tokens_redefinicao_senha(expira_em);
REVOKE ALL ON TABLE public.tokens_redefinicao_senha FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tokens_redefinicao_senha TO vivacare_app;
GRANT SELECT (expira_em), DELETE ON TABLE public.tokens_redefinicao_senha TO vivacare_auth_maintenance;

-- A senha de reset deve ser atualizada pelo serviço de autenticação; a conta do app
-- já recebe senha_hash via migration 006. A redefinição também limpa o estado de
-- troca obrigatória, que deve ser autorizado apenas a esse endpoint no desenho final.
GRANT UPDATE (deve_trocar_senha) ON TABLE public.usuarios TO vivacare_app;
