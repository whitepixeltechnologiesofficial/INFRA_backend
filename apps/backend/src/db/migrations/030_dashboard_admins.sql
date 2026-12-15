-- S4-B8: Dashboard admins table
-- Separate from end-user auth; admins never share credentials or session space with regular users.

CREATE TABLE IF NOT EXISTS dashboard_admins (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email varchar(256) NOT NULL,
    password_hash text NOT NULL,
    role varchar(32) NOT NULL DEFAULT 'admin',
    is_test_account boolean NOT NULL DEFAULT false,
    owner_reset_token_hash text,
    owner_reset_token_expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS dashboard_admins_email_key
    ON dashboard_admins (lower(email));