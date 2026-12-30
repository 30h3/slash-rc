-- At the door. A phone that is signed in and wants in waits here, and a person types the number that it shows on a device that is in already. What the two
-- devices then say to each other passes through here: docs/cloud/protocol.md has what it is, and why nobody can do anything with it here.
--
-- A door is one row, with all that belongs to it. Whoever waits there looks at it about once a second, and Cloudflare counts the rows that are looked at. It
-- is there for ten minutes, or until the phone leaves, is let in, or is signed out.

CREATE TABLE doors (
  id TEXT PRIMARY KEY,           -- random, made by the phone
  signin TEXT NOT NULL UNIQUE REFERENCES signins (hash) ON DELETE CASCADE, -- the phone's: it waits at one door at a time
  until INTEGER NOT NULL,        -- the second it ends
  gone INTEGER NOT NULL DEFAULT 0, -- 1 once the phone has left. What it said last is there for one more minute then
  news INTEGER NOT NULL DEFAULT 0, -- goes up with everything that is written here. If it is what it was, there is nothing new
  visits TEXT NOT NULL DEFAULT '{}' -- who came, and what the two said, in its order: {"<visit>": {"by": …, "visit": ["…"], "door": ["…"]}}. A visit's
                                 -- name is random, made by the device that came. by: that device, by its sign-in's fingerprint or a computer's key
) WITHOUT ROWID;
