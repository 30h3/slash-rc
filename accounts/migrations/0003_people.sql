-- User names, and who is connected with whom. All of it is added: a service that doesn't know of it yet goes on beside it, and takes nothing from it.

ALTER TABLE people ADD COLUMN handle TEXT; -- the user name that they picked, in lower case. None until they do
ALTER TABLE people ADD COLUMN named INTEGER; -- the day they picked it
CREATE UNIQUE INDEX people_handle ON people (handle) WHERE handle IS NOT NULL;

-- Each user name that is in use, or was until lately: nobody else gets it for 90 days. As a fingerprint that only the service can make, because a name is short
-- enough to be guessed from any other. When an account goes, its rows stay behind without a person, whoever deleted it.
CREATE TABLE handles (
  hash TEXT PRIMARY KEY,
  person TEXT REFERENCES people (id) ON DELETE SET NULL, -- whose it is or was. None once their account is deleted
  until INTEGER                  -- the first day on which others can have it. None while it's in use
) WITHOUT ROWID;
CREATE INDEX handles_of ON handles (person) WHERE person IS NOT NULL;

-- The days on which somebody picked a user name, for 90 days. By a fingerprint of the person at GitHub or Apple that only the service can make, so that deleting
-- the account and signing up again doesn't begin the count anew.
CREATE TABLE picked (
  mark TEXT NOT NULL,
  day INTEGER NOT NULL,
  PRIMARY KEY (mark, day)
) WITHOUT ROWID;

-- Somebody asked for a connection, by a name. What became of that, the one who asked doesn't hear, unless it was a yes: then the row goes. It also goes with the
-- account of either, whatever had become of it. The order of the rows is that in which they were asked.
CREATE TABLE requests (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE, -- who asked
  name TEXT NOT NULL,            -- for whom, as they wrote it
  other TEXT REFERENCES people (id) ON DELETE CASCADE, -- who that was then. None if there was nobody
  open INTEGER NOT NULL,         -- 1 if it's shown to that one. 0 if they have said no, or have blocked whoever asks
  since INTEGER NOT NULL,
  PRIMARY KEY (person, name)
);
CREATE INDEX requests_to ON requests (other) WHERE other IS NOT NULL;

-- Somebody said no to somebody, and for 30 days hears nothing more from them. mark: a fingerprint of the other one at GitHub or Apple that only the service can make,
-- another one for each who said no. So it holds also if they take the request back, ask by another name, or sign up anew.
CREATE TABLE refused (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE, -- who said no
  mark TEXT NOT NULL,
  until INTEGER NOT NULL,        -- the first day on which they can ask again
  PRIMARY KEY (person, mark)
) WITHOUT ROWID;

-- Two people who are connected have a row each.
CREATE TABLE connected (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  other TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  id TEXT NOT NULL,              -- random, the same in both rows. Their computers know this connection by it
  since INTEGER NOT NULL,
  PRIMARY KEY (person, other)
) WITHOUT ROWID;
CREATE INDEX connected_to ON connected (other);

-- mark: as above. It is all that is left of the other one once they have deleted their account, so that the block holds when they sign up again.
CREATE TABLE blocked (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE, -- who blocks
  mark TEXT NOT NULL,
  id TEXT NOT NULL,              -- random: what the block is lifted by
  other TEXT REFERENCES people (id) ON DELETE SET NULL,
  name TEXT,                     -- what the other one was called then. None once their account is deleted
  since INTEGER NOT NULL,
  PRIMARY KEY (person, mark)
) WITHOUT ROWID;
CREATE INDEX blocked_to ON blocked (other) WHERE other IS NOT NULL;

-- A guest's door: a phone that waits for one of somebody else's devices. Whose, and none at a door of one's own.
ALTER TABLE doors ADD COLUMN owner TEXT REFERENCES people (id) ON DELETE CASCADE;
CREATE INDEX doors_of ON doors (owner) WHERE owner IS NOT NULL;
