import type { Pool } from 'pg';

/**
 * "Da assinatura à chave": previsão das chaves por enxoval e as etapas da entrega.
 * O mês de uma etapa do catálogo nunca é gravado (sai da previsão); só o mês escolhido à mão (`month_override`,
 * sempre o dia 1). Assim, mudar a previsão recalcula sozinho as etapas que a pessoa não moveu.
 */
export async function migrateHandover(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS enxoval_handover (
      enxoval_id uuid PRIMARY KEY REFERENCES enxovais(id) ON DELETE CASCADE,
      keys_expected_on date,
      off_plan boolean,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS handover_steps (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      enxoval_id uuid NOT NULL REFERENCES enxovais(id) ON DELETE CASCADE,
      step_key text,
      title text,
      month_override date,
      done_at timestamptz,
      hidden boolean NOT NULL DEFAULT false,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT handover_steps_kind_check CHECK ((step_key IS NULL) = (title IS NOT NULL)),
      CONSTRAINT handover_steps_title_check CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 80),
      CONSTRAINT handover_steps_month_check CHECK (month_override IS NULL OR EXTRACT(DAY FROM month_override) = 1),
      CONSTRAINT handover_steps_custom_month_check CHECK (step_key IS NOT NULL OR month_override IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS handover_steps_enxoval_key_idx ON handover_steps(enxoval_id, step_key) WHERE step_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS handover_steps_enxoval_idx ON handover_steps(enxoval_id, created_at);
  `);
}
