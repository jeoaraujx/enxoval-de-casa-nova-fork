import type { Pool } from 'pg';

/**
 * Chá com cotas. Roda depois de `migrateHousewarming` (usa as tabelas e a função de aviso dele).
 *
 * - `housewarming_quota_splits`: um presente do Chá dividido em cotas. O preço é guardado na hora da divisão: se o
 *   item mudar de preço depois, quem já reservou continua pagando o combinado.
 * - `housewarming_reservations.quotas` e `.amount_cents`: a reserva de cotas usa a mesma tabela das reservas (mesma
 *   caixa de recados, mesma leitura e o mesmo "Liberar reserva"). A reserva do item inteiro (quotas nulo) continua
 *   única por item; reservas de cotas podem ser várias.
 */
export async function migrateHousewarmingQuotas(pool: Pool) {
  await pool.query(`
    ALTER TABLE housewarming_reservations ADD COLUMN IF NOT EXISTS quotas smallint CHECK (quotas IS NULL OR quotas BETWEEN 1 AND 20);
    ALTER TABLE housewarming_reservations ADD COLUMN IF NOT EXISTS amount_cents integer CHECK (amount_cents IS NULL OR amount_cents > 0);
    CREATE UNIQUE INDEX IF NOT EXISTS housewarming_one_full_reservation_idx ON housewarming_reservations(item_id)
      WHERE cancelled_at IS NULL AND quotas IS NULL;
    DROP INDEX IF EXISTS housewarming_one_reservation_idx;
    CREATE INDEX IF NOT EXISTS housewarming_quota_reservations_idx ON housewarming_reservations(item_id)
      WHERE cancelled_at IS NULL AND quotas IS NOT NULL;
    CREATE TABLE IF NOT EXISTS housewarming_quota_splits (
      item_id uuid PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      list_id uuid NOT NULL REFERENCES housewarming_lists(id) ON DELETE CASCADE,
      total_cents integer NOT NULL CHECK (total_cents > 0),
      quota_count smallint NOT NULL CHECK (quota_count BETWEEN 2 AND 20),
      quota_value_cents integer NOT NULL CHECK (quota_value_cents >= 1000),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (quota_value_cents::bigint * (quota_count - 1) < total_cents AND total_cents <= quota_value_cents::bigint * quota_count)
    );
    CREATE INDEX IF NOT EXISTS housewarming_quota_splits_list_idx ON housewarming_quota_splits(list_id);
    DROP TRIGGER IF EXISTS housewarming_quota_split_changed ON housewarming_quota_splits;
    CREATE TRIGGER housewarming_quota_split_changed AFTER INSERT OR UPDATE OR DELETE ON housewarming_quota_splits
      FOR EACH ROW EXECUTE FUNCTION housewarming_notify_change();
  `);
}
