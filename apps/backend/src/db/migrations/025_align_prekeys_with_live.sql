-- 025: align prekey tables with prekeys-schema.ts / TAD 8.10 and the live database.
-- Safe to run twice.

ALTER TABLE signed_prekeys   ADD COLUMN IF NOT EXISTS key_id integer;
ALTER TABLE one_time_prekeys ADD COLUMN IF NOT EXISTS key_id integer;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='one_time_prekeys' AND column_name='claimed_at')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='one_time_prekeys' AND column_name='consumed_at') THEN
    ALTER TABLE one_time_prekeys RENAME COLUMN claimed_at TO consumed_at;
  END IF;
END $$;

DROP INDEX IF EXISTS signed_prekeys_one_current_per_device_idx;
DROP INDEX IF EXISTS one_time_prekeys_device_claimed_idx;
DROP INDEX IF EXISTS one_time_prekeys_device_key_idx;
ALTER TABLE signed_prekeys DROP COLUMN IF EXISTS replaced_at;

ALTER TABLE signed_prekeys   ALTER COLUMN key_id SET NOT NULL;
ALTER TABLE one_time_prekeys ALTER COLUMN key_id SET NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='signed_prekeys_device_key_unique') THEN
    ALTER TABLE signed_prekeys ADD CONSTRAINT signed_prekeys_device_key_unique UNIQUE (device_id, key_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='one_time_prekeys_device_key_unique') THEN
    ALTER TABLE one_time_prekeys ADD CONSTRAINT one_time_prekeys_device_key_unique UNIQUE (device_id, key_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='signed_prekeys_public_key_format') THEN
    ALTER TABLE signed_prekeys ADD CONSTRAINT signed_prekeys_public_key_format
      CHECK (public_key ~ '^[A-Za-z0-9/+=_-]{40,128}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='signed_prekeys_signature_format') THEN
    ALTER TABLE signed_prekeys ADD CONSTRAINT signed_prekeys_signature_format
      CHECK (signature ~ '^[A-Za-z0-9/+=_-]{40,128}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='one_time_prekeys_public_key_format') THEN
    ALTER TABLE one_time_prekeys ADD CONSTRAINT one_time_prekeys_public_key_format
      CHECK (public_key ~ '^[A-Za-z0-9/+=_-]{40,128}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS one_time_prekeys_device_id_idx ON one_time_prekeys (device_id);
CREATE INDEX IF NOT EXISTS signed_prekeys_device_id_idx   ON signed_prekeys (device_id);
CREATE INDEX IF NOT EXISTS signed_prekeys_created_at_idx  ON signed_prekeys (created_at);
CREATE INDEX IF NOT EXISTS one_time_prekeys_unconsumed_idx
  ON one_time_prekeys (device_id, key_id) WHERE consumed_at IS NULL;
