-- ============================================================
-- 029: dashboard admin token version (Sprint 4, card S4-B8)
--
-- Sign-out must revoke the 8-hour dashboard token on the server, not
-- only clear it in the browser. Every admin token now carries a `ver`
-- claim. `POST /api/v1/admin/logout` increments this column, so all
-- tokens minted with the old version are rejected immediately.
--
-- Existing admins start at 0, so tokens issued before this migration
-- (without `ver`) are treated as version 0 and keep working until they
-- expire or the admin signs out.
--
-- Safe to run twice.
-- ============================================================
BEGIN;
ALTER TABLE public.dashboard_admins
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
COMMIT;
