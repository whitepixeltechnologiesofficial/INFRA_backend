-- ============================================================
-- 026: push_tokens uses `platform`, as TAD 6.8 says (A3 follow-up)
--
-- TAD 6.8: push_tokens(device_id, token, platform, updated_at).
-- Older builds of 021 / 020b created a `provider` column
-- (enum fcm / apns / web_push). This converts such a table IN PLACE:
--
--   fcm      -> android
--   apns     -> ios
--   web_push -> web
--
-- No row is deleted. If two rows share one device (allowed by the
-- old device+provider rule), the migration stops instead of
-- guessing which one to keep.
--
-- Also removes what 020b left behind: the reconciliation view, and
-- the push_tokens_legacy archive ONLY if it is empty.
--
-- Safe to run twice.
-- ============================================================

BEGIN;

DO $$
DECLARE
    has_provider boolean;
    has_platform boolean;
    dup          bigint;
BEGIN
    IF to_regclass('public.push_tokens') IS NULL THEN
        RETURN;
    END IF;

    SELECT bool_or(column_name = 'provider'), bool_or(column_name = 'platform')
      INTO has_provider, has_platform
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'push_tokens';

    IF NOT has_provider THEN
        RETURN;                                   -- already converted
    END IF;

    SELECT count(*) INTO dup FROM (
        SELECT device_id FROM public.push_tokens
        GROUP BY device_id HAVING count(*) > 1
    ) d;
    IF dup > 0 THEN
        RAISE EXCEPTION '026: % device(s) have more than one push token; fix by hand first', dup;
    END IF;

    IF NOT has_platform THEN
        ALTER TABLE public.push_tokens ADD COLUMN platform text;
    END IF;

    UPDATE public.push_tokens
       SET platform = CASE provider::text
                          WHEN 'fcm'      THEN 'android'
                          WHEN 'apns'     THEN 'ios'
                          WHEN 'web_push' THEN 'web'
                      END
     WHERE platform IS NULL;

    ALTER TABLE public.push_tokens ALTER COLUMN platform SET NOT NULL;

    DROP INDEX IF EXISTS public.push_tokens_device_provider_uidx;
    DROP INDEX IF EXISTS public.push_tokens_provider_token_uidx;
    ALTER TABLE public.push_tokens DROP COLUMN provider;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.push_tokens') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.push_tokens'::regclass
           AND conname = 'push_tokens_platform_chk'
    ) THEN
        ALTER TABLE public.push_tokens
            ADD CONSTRAINT push_tokens_platform_chk
            CHECK (platform IN ('android', 'ios', 'web'));
    END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS push_tokens_device_uidx
    ON public.push_tokens (device_id);
CREATE UNIQUE INDEX IF NOT EXISTS push_tokens_token_uidx
    ON public.push_tokens (token);

-- The provider enum is no longer used by any column.
DROP TYPE IF EXISTS public.push_provider;

-- 020b leftovers.
DROP VIEW IF EXISTS public.push_tokens_legacy_reconciliation;
DO $$
DECLARE
    n bigint;
BEGIN
    IF to_regclass('public.push_tokens_legacy') IS NOT NULL THEN
        SELECT count(*) INTO n FROM public.push_tokens_legacy;
        IF n = 0 THEN
            DROP TABLE public.push_tokens_legacy;
        ELSE
            RAISE NOTICE '026: push_tokens_legacy kept (% row(s)); review by hand', n;
        END IF;
    END IF;
END
$$;

COMMIT;
