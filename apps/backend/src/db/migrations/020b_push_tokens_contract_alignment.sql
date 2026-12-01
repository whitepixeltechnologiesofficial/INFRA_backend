-- 020b — A3: align push_tokens with the backend contract.
--
-- The backend reads and writes push_tokens.device_id (uuid) and
-- push_tokens.provider ('fcm' | 'apns' | 'web_push'). Some databases were
-- created with an older push_tokens(user_id, platform) shape. This migration
-- does NOT rename those columns in place and does NOT delete any row:
--
--   1. A legacy-shaped public.push_tokens is renamed to
--      public.push_tokens_legacy, with its indexes renamed so the canonical
--      table can be created alongside it.
--   2. A canonical public.push_tokens table is created (or left untouched if
--      it already has the expected shape).
--   3. Legacy rows are copied only when both mappings are valid:
--        platform android -> provider fcm
--        platform ios     -> provider apns
--        platform web     -> provider web_push
--      and a device can be resolved. Unmappable rows remain in the archive.
--   4. public.push_tokens_legacy_reconciliation reports every archived row.
--
-- Safe to run twice: the second run sees the canonical table and is a no-op
-- apart from IF NOT EXISTS / CREATE OR REPLACE guards. No token value is
-- modified or removed.

BEGIN;

-- ── 1. Move a legacy-shaped table aside, preserving every row ─────────────
DO $$
DECLARE
  has_table         boolean := to_regclass('public.push_tokens') IS NOT NULL;
  has_device_id     boolean := false;
  has_provider      boolean := false;
  has_provider_enum boolean := false;
  has_user_id       boolean := false;
  has_platform      boolean := false;
  idx               record;
  new_name          text;
BEGIN
  IF NOT has_table THEN
    RETURN;
  END IF;

  SELECT
    bool_or(column_name = 'device_id'),
    bool_or(column_name = 'provider'),
    bool_or(column_name = 'provider' AND udt_name = 'push_provider'),
    bool_or(column_name = 'user_id'),
    bool_or(column_name = 'platform')
  INTO has_device_id, has_provider, has_provider_enum, has_user_id, has_platform
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'push_tokens';

  -- Canonical means device_id plus the push_provider enum, not merely a
  -- column called provider: an older TEXT provider column must be upgraded.
  IF has_device_id AND has_provider_enum THEN
    RETURN;
  END IF;

  IF NOT (has_user_id OR has_platform OR has_provider) THEN
    RAISE EXCEPTION
      'A3: public.push_tokens has an unrecognised shape (device_id=%, provider=%, user_id=%, platform=%); refusing to guess',
      has_device_id, has_provider, has_user_id, has_platform;
  END IF;

  IF to_regclass('public.push_tokens_legacy') IS NOT NULL THEN
    RAISE EXCEPTION
      'A3: public.push_tokens_legacy already exists and public.push_tokens is still legacy-shaped; refusing to overwrite an archive';
  END IF;

  ALTER TABLE public.push_tokens RENAME TO push_tokens_legacy;

  -- Index names are schema-wide, so free the canonical names before creating
  -- the new table. Constraint names may be reused on a different table.
  FOR idx IN
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'push_tokens_legacy'
      AND indexname LIKE 'push_tokens_%'
  LOOP
    new_name := 'push_tokens_legacy_' || substring(idx.indexname from length('push_tokens_') + 1);
    WHILE to_regclass('public.' || quote_ident(new_name)) IS NOT NULL LOOP
      new_name := new_name || '_old';
    END LOOP;
    EXECUTE format('ALTER INDEX public.%I RENAME TO %I', idx.indexname, new_name);
  END LOOP;
END
$$;

-- ── 2. Canonical enum + table ─────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'push_provider') THEN
    CREATE TYPE public.push_provider AS ENUM ('fcm', 'apns', 'web_push');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.push_tokens (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id  uuid NOT NULL
        CONSTRAINT push_tokens_device_id_fk
        REFERENCES public.devices (id) ON DELETE CASCADE,
    provider   public.push_provider NOT NULL,
    token      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT push_tokens_token_not_empty_chk CHECK (length(token) > 0)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.push_tokens'::regclass
      AND conname = 'push_tokens_device_id_fk'
  ) THEN
    ALTER TABLE public.push_tokens
      ADD CONSTRAINT push_tokens_device_id_fk
      FOREIGN KEY (device_id) REFERENCES public.devices (id) ON DELETE CASCADE
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.push_tokens'::regclass
      AND conname = 'push_tokens_token_not_empty_chk'
  ) THEN
    ALTER TABLE public.push_tokens
      ADD CONSTRAINT push_tokens_token_not_empty_chk CHECK (length(token) > 0)
      NOT VALID;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS push_tokens_device_provider_uidx
    ON public.push_tokens (device_id, provider);
CREATE UNIQUE INDEX IF NOT EXISTS push_tokens_provider_token_uidx
    ON public.push_tokens (provider, token);

-- ── 3. Copy only rows whose legacy values map unambiguously ───────────────
DO $$
BEGIN
  IF to_regclass('public.push_tokens_legacy') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE $copy$
    INSERT INTO public.push_tokens
      (id, device_id, provider, token, created_at, updated_at)
    SELECT
      COALESCE(
        CASE
          WHEN to_jsonb(a) ->> 'id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (to_jsonb(a) ->> 'id')::uuid
        END,
        gen_random_uuid()
      ),
      COALESCE(
        CASE
          WHEN to_jsonb(a) ->> 'device_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (to_jsonb(a) ->> 'device_id')::uuid
        END,
        (
          SELECT d.id
          FROM public.devices d
          WHERE d.user_id::text = to_jsonb(a) ->> 'user_id'
          ORDER BY d.linked_at DESC NULLS LAST, d.id
          LIMIT 1
        )
      ) AS device_id,
      CASE
        WHEN lower(to_jsonb(a) ->> 'provider') IN ('fcm', 'apns', 'web_push')
          THEN (to_jsonb(a) ->> 'provider')::public.push_provider
        WHEN lower(to_jsonb(a) ->> 'platform') = 'android' THEN 'fcm'::public.push_provider
        WHEN lower(to_jsonb(a) ->> 'platform') = 'ios' THEN 'apns'::public.push_provider
        WHEN lower(to_jsonb(a) ->> 'platform') = 'web' THEN 'web_push'::public.push_provider
        ELSE NULL
      END AS provider,
      to_jsonb(a) ->> 'token' AS token,
      COALESCE((to_jsonb(a) ->> 'created_at')::timestamptz, now()),
      COALESCE(
        (to_jsonb(a) ->> 'updated_at')::timestamptz,
        (to_jsonb(a) ->> 'created_at')::timestamptz,
        now()
      )
    FROM public.push_tokens_legacy a
    WHERE to_jsonb(a) ->> 'token' IS NOT NULL
      AND length(to_jsonb(a) ->> 'token') > 0
      AND (
        CASE
          WHEN lower(to_jsonb(a) ->> 'provider') IN ('fcm', 'apns', 'web_push') THEN true
          WHEN lower(to_jsonb(a) ->> 'platform') IN ('android', 'ios', 'web') THEN true
          ELSE false
        END
      )
      AND COALESCE(
        CASE
          WHEN to_jsonb(a) ->> 'device_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (to_jsonb(a) ->> 'device_id')::uuid
        END,
        (
          SELECT d.id
          FROM public.devices d
          WHERE d.user_id::text = to_jsonb(a) ->> 'user_id'
          ORDER BY d.linked_at DESC NULLS LAST, d.id
          LIMIT 1
        )
      ) IS NOT NULL
    ON CONFLICT DO NOTHING
  $copy$;
END
$$;

-- ── 4. Operator-facing archive report (no token values are exposed) ──────
DROP VIEW IF EXISTS public.push_tokens_legacy_reconciliation;

DO $$
BEGIN
  IF to_regclass('public.push_tokens_legacy') IS NULL THEN
    CREATE VIEW public.push_tokens_legacy_reconciliation AS
      SELECT
        NULL::text AS legacy_id,
        NULL::text AS user_id,
        NULL::text AS device_id,
        NULL::text AS platform,
        NULL::text AS provider,
        NULL::text AS reconciliation_reason
      WHERE false;
  ELSE
    EXECUTE $view$
      CREATE VIEW public.push_tokens_legacy_reconciliation AS
      SELECT
        to_jsonb(a) ->> 'id' AS legacy_id,
        to_jsonb(a) ->> 'user_id' AS user_id,
        to_jsonb(a) ->> 'device_id' AS device_id,
        to_jsonb(a) ->> 'platform' AS platform,
        to_jsonb(a) ->> 'provider' AS provider,
        CASE
          WHEN to_jsonb(a) ->> 'token' IS NULL
            OR length(to_jsonb(a) ->> 'token') = 0 THEN 'empty_token'
          WHEN lower(to_jsonb(a) ->> 'provider') IN ('fcm', 'apns', 'web_push') THEN
            CASE
              WHEN to_jsonb(a) ->> 'device_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                AND EXISTS (
                  SELECT 1 FROM public.devices d
                  WHERE d.id::text = to_jsonb(a) ->> 'device_id'
                ) THEN 'mapped'
              ELSE 'no_matching_device'
            END
          WHEN lower(to_jsonb(a) ->> 'platform') IN ('android', 'ios', 'web') THEN
            CASE
              WHEN EXISTS (
                SELECT 1 FROM public.devices d
                WHERE d.user_id::text = to_jsonb(a) ->> 'user_id'
              ) THEN 'mapped'
              ELSE 'no_matching_device'
            END
          ELSE 'unmapped_provider_or_platform'
        END AS reconciliation_reason
      FROM public.push_tokens_legacy a
    $view$;
  END IF;
END
$$;

COMMIT;
