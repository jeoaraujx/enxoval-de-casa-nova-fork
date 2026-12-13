import type { Pool } from 'pg';

/**
 * Uso diário do Nino por pessoa: conta pedidos (para o limite do plano) e soma tokens e custo estimado
 * (para saber quanto cada pessoa custa). Nenhum texto de conversa fica guardado aqui.
 */
export async function migrateNino(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS nino_usage_daily (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL,
      requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
      input_tokens bigint NOT NULL DEFAULT 0,
      output_tokens bigint NOT NULL DEFAULT 0,
      cache_read_tokens bigint NOT NULL DEFAULT 0,
      cache_write_tokens bigint NOT NULL DEFAULT 0,
      cost_micros bigint NOT NULL DEFAULT 0,
      proposals integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, day)
    );
    CREATE INDEX IF NOT EXISTS nino_usage_daily_day_idx ON nino_usage_daily(day);
  `);
}
