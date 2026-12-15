-- ============================================================
-- 029: device_otp_verifications (OTPmethod onboarding)
--
-- Replaces the reverse-SMS round-trip for the "OTPmethod" login method.
-- The app and the backend derive the SAME 6-digit code from a one-time
-- challenge plus the phone number:
--
--   code = first 6 digits of SHA-256(challenge + ":" + phoneNumber)
--
-- The backend stores only HMAC-SHA256(code). The app sends the code to
-- POST /onboarding/otp/confirm; a matching hash logs the user in and the
-- row is deleted.
--
-- One row per attempt.
--   code_hash        HMAC-SHA256 of the 6-digit code (raw code never stored)
--   status           pending -> verified -> consumed
--                    pending -> failed   (5 wrong codes)
--                    pending -> expired  (5 minutes passed)
--
-- Safe to run twice.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.device_otp_verifications (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_number  varchar(20) NOT NULL,
    code_hash     text        NOT NULL,
    platform      public.platform NOT NULL,
    status        varchar(20) NOT NULL DEFAULT 'pending',
    attempts      integer     NOT NULL DEFAULT 0,
    locked_until  timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz NOT NULL,
    verified_at   timestamptz,
    CONSTRAINT device_otp_verifications_status_check
        CHECK (status IN ('pending', 'verified', 'consumed', 'failed', 'expired')),
    CONSTRAINT device_otp_verifications_platform_check
        CHECK (platform IN ('android', 'ios'))
);

CREATE INDEX IF NOT EXISTS device_otp_verifications_phone_number_idx
    ON public.device_otp_verifications (phone_number);

CREATE INDEX IF NOT EXISTS device_otp_verifications_expires_at_idx
    ON public.device_otp_verifications (expires_at);

COMMIT;
