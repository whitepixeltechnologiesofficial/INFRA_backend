-- ============================================================
-- 028: contact_matches (Sprint 4, card S4-B5)
--
-- Web's New Chat shows the contacts the PHONE already synced
-- (design lock: no browser Contacts permission, no invite on Web).
-- When the phone matches its hashed address book
-- (POST /api/v1/contacts/match), the backend keeps WHICH registered
-- users matched — user ids only. Web reads this list with
-- POST /api/v1/contacts/synced.
--
-- What is NOT stored (TAD §14.5): no phone numbers, no address-book
-- names, no hashes of contacts who are not on Sealine.
--
-- Also removes contact_hashes.contact_name, a column added by hand
-- on 5 Dec that stored address-book names on the server (not allowed
-- by TAD §14.5).
--
-- Safe to run twice.
-- ============================================================
BEGIN;
CREATE TABLE IF NOT EXISTS public.contact_matches (
owner_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE
CASCADE,
matched_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE
CASCADE,
created_at timestamptz NOT NULL DEFAULT now(),
PRIMARY KEY (owner_user_id, matched_user_id),
CONSTRAINT contact_matches_not_self CHECK (owner_user_id <> matched_user_id)
);
-- "Who has me in their contacts" lookups (account deletion, future features).
CREATE INDEX IF NOT EXISTS idx_contact_matches_matched_user_id
ON public.contact_matches (matched_user_id);
ALTER TABLE public.contact_hashes DROP COLUMN IF EXISTS contact_name;
COMMIT;