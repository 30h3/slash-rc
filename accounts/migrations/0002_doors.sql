-- At the door. A phone that is signed in and wants in waits here, and a person types the number that it shows on a device that is in already. What the two
-- devices then say to each other passes through here: docs/cloud/protocol.md has what it is, and why nobody can do anything with it here. All of it goes
-- with the door, which is there for ten minutes, or until the phone leaves, is let in, or is signed out.

CREATE TABLE doors (
  id TEXT PRIMARY KEY,           -- random, made by the phone
  signin TEXT NOT NULL UNIQUE REFERENCES signins (hash) ON DELETE CASCADE, -- the phone's: it waits at one door at a time
  until INTEGER NOT NULL         -- the second it ends
) WITHOUT ROWID;

CREATE TABLE visits (
  id TEXT PRIMARY KEY,           -- random, made by the device that comes to the door
  door TEXT NOT NULL REFERENCES doors (id) ON DELETE CASCADE,
  signin TEXT REFERENCES signins (hash) ON DELETE CASCADE,   -- which device that is: another phone, by its sign-in
  computer TEXT REFERENCES computers (key) ON DELETE CASCADE -- or a computer, by its key
) WITHOUT ROWID;
CREATE INDEX visits_to ON visits (door);

CREATE TABLE said (
  visit TEXT NOT NULL REFERENCES visits (id) ON DELETE CASCADE,
  side TEXT NOT NULL,            -- who said it: visit, the device that came, or door, the phone
  n INTEGER NOT NULL,            -- how much that one had said before
  text TEXT NOT NULL,
  PRIMARY KEY (visit, side, n)
) WITHOUT ROWID;
