import type { Pool } from 'pg';

/**
 * Cabe no meu apê.
 * - `room_spaces`: espaços medidos de cada ambiente (o cômodo inteiro, nichos e portas), em cm com uma casa.
 * - `item_measurements`: medidas do item (1 para 1 com `items`) e onde ele vai ficar. Fica numa tabela própria para não
 *   mexer nas consultas grandes de itens; o app busca tudo de uma vez em GET /api/enxovais/:id/fit.
 * - `measure_reads_daily`: leituras de medidas com IA por pessoa e por dia (limite do plano e custo). Sem texto da página.
 */
export async function migrateFit(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS room_spaces (
      id uuid PRIMARY KEY,
      enxoval_id uuid NOT NULL REFERENCES enxovais(id) ON DELETE CASCADE,
      category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('comodo', 'nicho', 'porta')),
      name text NOT NULL DEFAULT '',
      width_cm numeric(5, 1) CHECK (width_cm IS NULL OR (width_cm >= 1 AND width_cm <= 2000)),
      depth_cm numeric(5, 1) CHECK (depth_cm IS NULL OR (depth_cm >= 1 AND depth_cm <= 2000)),
      height_cm numeric(5, 1) CHECK (height_cm IS NULL OR (height_cm >= 1 AND height_cm <= 2000)),
      sort_order integer NOT NULL DEFAULT 0,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS room_spaces_category_idx ON room_spaces(category_id, sort_order);
    CREATE INDEX IF NOT EXISTS room_spaces_enxoval_idx ON room_spaces(enxoval_id);

    CREATE TABLE IF NOT EXISTS item_measurements (
      item_id uuid PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      width_cm numeric(5, 1) CHECK (width_cm IS NULL OR (width_cm >= 1 AND width_cm <= 2000)),
      height_cm numeric(5, 1) CHECK (height_cm IS NULL OR (height_cm >= 1 AND height_cm <= 2000)),
      depth_cm numeric(5, 1) CHECK (depth_cm IS NULL OR (depth_cm >= 1 AND depth_cm <= 2000)),
      space_id uuid REFERENCES room_spaces(id) ON DELETE SET NULL,
      source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'loja', 'ia')),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS item_measurements_space_idx ON item_measurements(space_id);

    CREATE TABLE IF NOT EXISTS measure_reads_daily (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL,
      requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
      input_tokens bigint NOT NULL DEFAULT 0,
      output_tokens bigint NOT NULL DEFAULT 0,
      cost_micros bigint NOT NULL DEFAULT 0,
      found integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, day)
    );
  `);
}
