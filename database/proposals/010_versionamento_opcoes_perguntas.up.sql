-- Proposta 010: aplicar somente depois de confirmar o estado real do banco.
-- Cada edicao gera outra linha de pergunta; respostas antigas continuam ligadas
-- ao texto original pelo FK resposta_detalhes.pergunta_id.
BEGIN;

ALTER TABLE public.perguntas
  ADD COLUMN IF NOT EXISTS versao integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS pergunta_anterior_id bigint NULL
    REFERENCES public.perguntas(id) ON DELETE RESTRICT;

DO $$ BEGIN
  ALTER TABLE public.perguntas ADD CONSTRAINT ck_perguntas_versao_positiva CHECK (versao > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.pergunta_opcoes (
  id bigserial PRIMARY KEY,
  pergunta_id bigint NOT NULL REFERENCES public.perguntas(id) ON DELETE RESTRICT,
  valor varchar(200) NOT NULL,
  ordem integer NOT NULL CHECK (ordem BETWEEN 1 AND 100),
  ativa boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_pergunta_opcao_valor UNIQUE (pergunta_id, valor),
  CONSTRAINT uq_pergunta_opcao_ordem UNIQUE (pergunta_id, ordem)
);

CREATE INDEX IF NOT EXISTS idx_perguntas_versao_anterior
  ON public.perguntas(pergunta_anterior_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perguntas_versao_anterior_unica
  ON public.perguntas(pergunta_anterior_id) WHERE pergunta_anterior_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pergunta_opcoes_ativas
  ON public.pergunta_opcoes(pergunta_id, ordem) WHERE ativa = true;

-- As opcoes sao configuracao, nao conteudo livre. O app nao pode reescreve-las
-- sem passar pelo fluxo auditado de gestao de perguntas.
GRANT SELECT ON public.pergunta_opcoes TO vivacare_app;
GRANT INSERT ON public.pergunta_opcoes TO vivacare_app;
GRANT USAGE, SELECT ON SEQUENCE public.pergunta_opcoes_id_seq TO vivacare_app;
GRANT INSERT, UPDATE ON public.pergunta_opcoes TO vivacare_auth_maintenance;
GRANT USAGE, SELECT ON SEQUENCE public.pergunta_opcoes_id_seq TO vivacare_auth_maintenance;
GRANT SELECT (versao, pergunta_anterior_id), UPDATE (versao, pergunta_anterior_id)
  ON public.perguntas TO vivacare_auth_maintenance;
GRANT SELECT (versao, pergunta_anterior_id), INSERT (versao, pergunta_anterior_id)
  ON public.perguntas TO vivacare_app;

COMMIT;
