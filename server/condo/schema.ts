import type { Pool } from 'pg';
import { migrateCondoFloorPlans } from './floorPlans.ts';

/**
 * Meu condomínio. O empreendimento tem id estável (uuid) para outras partes do app se ligarem a ele depois
 * (ex.: medidas da planta compartilhadas entre moradores). Nenhuma tabela guarda e-mail ou nome da conta:
 * só o apelido que a pessoa escolheu, e bloco/unidade privados (nunca mostrados a outros).
 */
export async function migrateCondo(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS condos (
      id uuid PRIMARY KEY,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
      city text CHECK (city IS NULL OR char_length(city) <= 60),
      state text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
      invite_code text NOT NULL UNIQUE CHECK (invite_code ~ '^[A-Z2-9]{8}$'),
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS condo_members (
      condo_id uuid NOT NULL REFERENCES condos(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role text NOT NULL DEFAULT 'member' CHECK (role IN ('organizer', 'member')),
      nickname text CHECK (nickname IS NULL OR char_length(nickname) <= 30),
      block text CHECK (block IS NULL OR char_length(block) <= 20),
      unit text CHECK (unit IS NULL OR char_length(unit) <= 20),
      joined_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (condo_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS condo_members_user_idx ON condo_members(user_id);

    CREATE TABLE IF NOT EXISTS condo_recommendations (
      id uuid PRIMARY KEY,
      condo_id uuid NOT NULL REFERENCES condos(id) ON DELETE CASCADE,
      -- Nulo quando a pessoa saiu do empreendimento ou apagou a conta: a indicação fica, como "Vizinho(a)".
      author_id uuid REFERENCES users(id) ON DELETE SET NULL,
      service text NOT NULL,
      provider_name text NOT NULL CHECK (char_length(provider_name) BETWEEN 1 AND 80),
      contact text CHECK (contact IS NULL OR char_length(contact) <= 120),
      contact_authorized boolean NOT NULL DEFAULT false,
      rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 500),
      price_range text,
      hidden_at timestamptz,
      hidden_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (contact IS NULL OR contact_authorized)
    );
    CREATE INDEX IF NOT EXISTS condo_recommendations_condo_idx ON condo_recommendations(condo_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS condo_endorsements (
      id uuid PRIMARY KEY,
      recommendation_id uuid NOT NULL REFERENCES condo_recommendations(id) ON DELETE CASCADE,
      user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 200),
      hidden_at timestamptz,
      hidden_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (recommendation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS condo_interest_lists (
      id uuid PRIMARY KEY,
      condo_id uuid NOT NULL REFERENCES condos(id) ON DELETE CASCADE,
      author_id uuid REFERENCES users(id) ON DELETE SET NULL,
      title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
      description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
      service text NOT NULL,
      closed_at timestamptz,
      hidden_at timestamptz,
      hidden_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS condo_interest_lists_condo_idx ON condo_interest_lists(condo_id, created_at DESC);

    -- Quem marcou interesse. Só a contagem sai do servidor; a própria pessoa sabe se marcou.
    CREATE TABLE IF NOT EXISTS condo_interests (
      list_id uuid NOT NULL REFERENCES condo_interest_lists(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (list_id, user_id)
    );

    -- Denúncias para a equipe. Sem tela de admin por enquanto: a tabela e o log bastam.
    CREATE TABLE IF NOT EXISTS condo_reports (
      id uuid PRIMARY KEY,
      condo_id uuid NOT NULL REFERENCES condos(id) ON DELETE CASCADE,
      reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
      target_type text NOT NULL CHECK (target_type IN ('recommendation', 'endorsement', 'list')),
      target_id uuid NOT NULL,
      reason text NOT NULL,
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (reporter_id, target_type, target_id)
    );
    CREATE INDEX IF NOT EXISTS condo_reports_open_idx ON condo_reports(created_at) WHERE status = 'open';
  `);
  // Medidas da planta compartilhadas entre moradores (server/condo/floorPlans.ts).
  await migrateCondoFloorPlans(pool);
}
