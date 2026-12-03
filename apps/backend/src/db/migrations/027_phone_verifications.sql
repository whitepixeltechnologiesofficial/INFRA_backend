-- ============================================================
-- 027: phone_verifications (Sprint 4, card S4-B1)
--
-- Reverse-SMS number verification replaces the OTP flow.
-- The user's phone SENDS an SMS ("SEALINE VERIFY <code>") to our
-- gateway number. The gateway forwards it to the backend, which
-- checks the code AND that the sender number is the number the
-- user typed.
--
-- One row per verification attempt.
--   code_hash        HMAC-SHA256 of the 8-character code (raw code never stored)
--   poll_token_hash  SHA-256 of the secret the app uses to ask for the result
--   status           pending -> verified -> consumed
--                    pending -> failed   (3 SMS from a wrong number)
--                    pending -> expired  (10 minutes passed)
--
-- otp_verifications and sms_outbox are NOT dropped here. They stay
-- unused until the TAD is updated.
--
-- Safe to run twice.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.phone_verifications (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_number     varchar(20) NOT NULL,
    code_hash        text        NOT NULL,
    poll_token_hash  text        NOT NULL,
    platform         public.platform NOT NULL,
    status           varchar(20) NOT NULL DEFAULT 'pending',
    mismatch_count   integer     NOT NULL DEFAULT 0,
    locked_until     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    verified_at      timestamptz,
    CONSTRAINT phone_verifications_status_check
        CHECK (status IN ('pending', 'verified', 'consumed', 'failed', 'expired')),
    CONSTRAINT phone_verifications_platform_check
        CHECK (platform IN ('android', 'ios'))
);

CREATE INDEX IF NOT EXISTS phone_verifications_phone_number_idx
    ON public.phone_verifications (phone_number);

CREATE INDEX IF NOT EXISTS phone_verifications_expires_at_idx
    ON public.phone_verifications (expires_at);

-- Only one PENDING row may hold a given code.
CREATE UNIQUE INDEX IF NOT EXISTS phone_verifications_pending_code_uidx
    ON public.phone_verifications (code_hash)
    WHERE status = 'pending';

COMMIT;
