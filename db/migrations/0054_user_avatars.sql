-- 0054: profile photos (owner, 2026-12-13: a big round photo on My accounts, changed from "Edit profile").
-- One photo per customer, kept in the database: a small JPEG the browser made (at most 512 x 512, 200 KB), checked
-- again here from its bytes, with camera data (location, device) removed before it is saved. Replacing the photo
-- overwrites the row; removing it deletes the row (the customer's own choice, nothing to keep).
CREATE TABLE user_avatars (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime = 'image/jpeg'),
  data        bytea NOT NULL CHECK (octet_length(data) BETWEEN 128 AND 204800),
  width       integer NOT NULL CHECK (width BETWEEN 64 AND 512),
  height      integer NOT NULL CHECK (height BETWEEN 64 AND 512),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
