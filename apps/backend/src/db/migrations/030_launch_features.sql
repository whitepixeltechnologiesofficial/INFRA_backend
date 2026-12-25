-- ============================================================
-- 030: launch features (Dec 2026)
--
--  1. users: settings, last seen, deletion; phone_number may be NULL (deleted)
--  2. devices: only ONE live phone per account; clean up old dead rows
--  3. phone_verifications: also used to change the number
--  4. SMS gateway heartbeat (alarm when the gateway phone is off, W-12)
--  5. media: encrypted files waiting for delivery (TAD 11)
--  6. groups: which epoch the encrypted name belongs to + membership events
--  7. pending_messages: the 'call' type (encrypted call set-up)
--  8. moderation really changes the account (TAD 15.3) + undo
--
-- Safe to run twice.
-- ============================================================

-- New enum values must be committed before they are used, so they come first.
ALTER TYPE public.message_type_enum ADD VALUE IF NOT EXISTS 'call';
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'reinstate';

-- 1. users
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS presence_visible boolean NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS global_notifications_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS last_active_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.users ALTER COLUMN phone_number DROP NOT NULL;

-- 2. devices. Until now a new login ended the old SESSION but left the old
--    DEVICE row live, so senders kept writing to phones nobody uses any more.
UPDATE public.devices d
   SET revoked_at = now(), is_active = false
 WHERE d.revoked_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.sessions s
      WHERE s.device_id = d.id::text AND s.revoked_at IS NULL AND s.refresh_token_expires_at > now()
   );
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY linked_at DESC, id) AS n
    FROM public.devices WHERE device_type = 'phone' AND revoked_at IS NULL
)
UPDATE public.devices SET revoked_at = now(), is_active = false
 WHERE id IN (SELECT id FROM ranked WHERE n > 1);
CREATE UNIQUE INDEX IF NOT EXISTS devices_one_live_phone_per_user
    ON public.devices (user_id) WHERE device_type = 'phone' AND revoked_at IS NULL;

-- 3. phone_verifications
ALTER TABLE public.phone_verifications ADD COLUMN IF NOT EXISTS purpose varchar(20) NOT NULL DEFAULT 'login';
ALTER TABLE public.phone_verifications ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.users (id) ON DELETE CASCADE;
ALTER TABLE public.phone_verifications DROP CONSTRAINT IF EXISTS phone_verifications_purpose_check;
ALTER TABLE public.phone_verifications ADD CONSTRAINT phone_verifications_purpose_check
    CHECK ((purpose = 'login' AND user_id IS NULL) OR (purpose = 'change_number' AND user_id IS NOT NULL));

-- 3b. sessions: a refresh whose ANSWER was lost (bad network) may be repeated
--     by the same app, which proves itself with the attempt id it made up.
--     Before this, one lost answer logged the user out everywhere.
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS rotation_attempt_hash text;

-- 4. gateway heartbeat (one row)
CREATE TABLE IF NOT EXISTS public.sms_gateway_state (
    id            smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    last_seen_at  timestamptz,
    last_sms_at   timestamptz,
    alerted_at    timestamptz
);
INSERT INTO public.sms_gateway_state (id) VALUES (1) ON CONFLICT DO NOTHING;

-- 5. media
CREATE TABLE IF NOT EXISTS public.media_objects (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
    owner_device_id  uuid NOT NULL REFERENCES public.devices (id) ON DELETE CASCADE,
    group_id         uuid REFERENCES public.groups (id) ON DELETE CASCADE, -- set = group icon, kept while the group uses it
    storage_path     text NOT NULL UNIQUE,
    size_bytes       bigint NOT NULL CHECK (size_bytes > 0),
    uploaded_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS media_objects_expires_idx ON public.media_objects (expires_at);
-- Which devices still have to fetch a file. No rows left = the file is deleted.
CREATE TABLE IF NOT EXISTS public.media_grants (
    media_id   uuid NOT NULL REFERENCES public.media_objects (id) ON DELETE CASCADE,
    device_id  uuid NOT NULL REFERENCES public.devices (id) ON DELETE CASCADE,
    PRIMARY KEY (media_id, device_id)
);
CREATE INDEX IF NOT EXISTS media_grants_device_idx ON public.media_grants (device_id);

-- 6. groups
ALTER TABLE public.groups ADD COLUMN IF NOT EXISTS metadata_epoch integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS public.group_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id        uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
    kind            text NOT NULL CHECK (kind IN ('created','added','removed','left','promoted','demoted','settings','info')),
    actor_user_id   uuid,
    target_user_id  uuid,
    created_at      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS group_events_group_idx ON public.group_events (group_id, created_at);

-- 7. the enum already limits the values; the old CHECK would refuse 'call'
ALTER TABLE public.pending_messages DROP CONSTRAINT IF EXISTS pending_messages_message_type_check;

-- 8. moderation
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS reason_detail text;
ALTER TABLE test.test_reports ADD COLUMN IF NOT EXISTS reason_detail text;

CREATE OR REPLACE FUNCTION public.moderate_report(p_report_id uuid, p_admin_id uuid, p_action public.audit_action)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
    v_reported_hash text;
BEGIN
    SELECT reported_phone_hash INTO v_reported_hash
      FROM public.reports WHERE id = p_report_id FOR UPDATE;
    IF v_reported_hash IS NULL THEN
        RAISE EXCEPTION 'report % not found', p_report_id USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.reports
       SET status = CASE WHEN p_action::text = 'dismiss' THEN 'dismissed'::public.report_status
                         ELSE 'actioned'::public.report_status END,
           actioned_at = now(),
           reviewed_at = COALESCE(reviewed_at, now())
     WHERE id = p_report_id;

    -- The account itself (TAD 15.3). A warning never lowers a restriction or ban.
    IF p_action::text IN ('warn', 'restrict', 'ban', 'reinstate') THEN
        UPDATE public.users u
           SET account_status = (CASE p_action::text
                 WHEN 'warn' THEN CASE WHEN u.account_status = 'active' THEN 'warned' ELSE u.account_status::text END
                 WHEN 'restrict' THEN 'restricted'
                 WHEN 'ban' THEN 'banned'
                 ELSE 'active' END)::public.account_status
          FROM public.contact_hashes h
         WHERE h.user_id = u.id AND h.phone_hash = v_reported_hash;
    END IF;

    INSERT INTO public.audit_log (dashboard_admin_id, report_id, action, acted_at)
    VALUES (p_admin_id, p_report_id, p_action, now());
END;
$function$;

-- Test accounts only ever touch the test tables (TAD 16.3). No account is changed.
CREATE OR REPLACE FUNCTION test.moderate_test_report(p_report_id uuid, p_action public.audit_action)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'test', 'public'
AS $function$
BEGIN
    UPDATE test.test_reports
       SET status = CASE WHEN p_action::text = 'dismiss' THEN 'dismissed'::public.report_status
                         ELSE 'actioned'::public.report_status END,
           actioned_at = now(), reviewed_at = COALESCE(reviewed_at, now())
     WHERE id = p_report_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'report % not found', p_report_id USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

-- The new tables are for the backend only, like every other table.
ALTER TABLE public.sms_gateway_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_events ENABLE ROW LEVEL SECURITY;
