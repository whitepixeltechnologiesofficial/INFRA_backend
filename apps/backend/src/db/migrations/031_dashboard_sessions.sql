-- S4-B8: Dashboard sessions table
-- Admin Dashboard logins ONLY. Separate from user/device auth sessions.
-- FK to dashboard_admins(id) so dashboard and user auth can never share a session row.

CREATE TABLE IF NOT EXISTS dashboard_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id uuid NOT NULL REFERENCES dashboard_admins(id) ON DELETE CASCADE,
    token_lookup varchar(32) NOT NULL,
    refresh_token_hash varchar(60) NOT NULL,
    refresh_token_expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    ip_address varchar(45),
    user_agent text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dashboard_sessions_admin_id_idx
    ON dashboard_sessions (admin_id);

CREATE INDEX IF NOT EXISTS dashboard_sessions_token_lookup_idx
    ON dashboard_sessions (token_lookup);

CREATE INDEX IF NOT EXISTS dashboard_sessions_revoked_at_idx
    ON dashboard_sessions (revoked_at);