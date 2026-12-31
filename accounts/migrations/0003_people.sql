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

-- Somebody asked for a connection, by a name. What became of that, the one who asked doesn't hear, unless it was a yes: then the row goes.
CREATE TABLE requests (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE, -- who asked
  name TEXT NOT NULL,            -- for whom, as they wrote it
  other TEXT REFERENCES people (id) ON DELETE SET NULL, -- who that was then. None if there was nobody, or they said no or have blocked this person
  no INTEGER NOT NULL DEFAULT 0, -- 1 once they said no. The same request doesn't come back to them then
  since INTEGER NOT NULL,
  PRIMARY KEY (person, name)
) WITHOUT ROWID;
CREATE INDEX requests_to ON requests (other) WHERE other IS NOT NULL;

-- Two people who are connected have a row each.
CREATE TABLE connected (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  other TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  id TEXT NOT NULL,              -- random, the same in both rows. Their computers know this connection by it
  since INTEGER NOT NULL,
  PRIMARY KEY (person, other)
) WITHOUT ROWID;
CREATE INDEX connected_to ON connected (other);

CREATE TABLE blocked (
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  other TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  name TEXT NOT NULL,            -- what the other one was called then
  since INTEGER NOT NULL,
  PRIMARY KEY (person, other)
) WITHOUT ROWID;
CREATE INDEX blocked_to ON blocked (other);

-- A guest's door: a phone that waits for one of somebody else's devices. Whose, and none at a door of one's own.
ALTER TABLE doors ADD COLUMN owner TEXT REFERENCES people (id) ON DELETE CASCADE;
CREATE INDEX doors_of ON doors (owner) WHERE owner IS NOT NULL;
