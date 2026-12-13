import type { Pool } from 'pg';

/**
 * Casa toda com cadeado. `categories.free_slot` marca os cômodos que ocupam as vagas do plano gratuito (abertos para
 * editar); a vaga é guardada, e não deduzida da ordem, para reordenar não trocar qual cômodo está aberto.
 * `enxovais.free_slots_assigned_at` diz que as vagas já foram distribuídas: sem ela (enxoval antigo ou criado no
 * plano pago), a primeira leitura no plano gratuito marca os primeiros cômodos pela ordem.
 */
export async function migrateLockedRooms(pool: Pool) {
  await pool.query(`
    ALTER TABLE categories ADD COLUMN IF NOT EXISTS free_slot boolean NOT NULL DEFAULT false;
    ALTER TABLE enxovais ADD COLUMN IF NOT EXISTS free_slots_assigned_at timestamptz;
    CREATE INDEX IF NOT EXISTS categories_free_slot_idx ON categories(enxoval_id) WHERE free_slot;
  `);
}
