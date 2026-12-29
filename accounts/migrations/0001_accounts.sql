-- All that the account service keeps. A day is a whole number of days since 1970, and never finer. Of a sign-in, a code, a claim and a link
-- there is only the fingerprint (SHA-256), so whoever reads this can use none of them. docs/accounts.md says what each column is for, and
-- accounts/test/kept.test.mjs that the page "What we keep about you" leaves out none.

CREATE TABLE people (
  id TEXT PRIMARY KEY,           -- random, and only used in here
  by TEXT NOT NULL,              -- who vouches for them: github
  who TEXT NOT NULL,             -- their number there, which stays when they change their name
  name TEXT NOT NULL,            -- their name there, as of the last sign-in
  ticket TEXT NOT NULL UNIQUE,   -- a number that stands for them in their passes, and all that the relay knows them by. Made from by and who with a
                                 -- secret of the service's, so it is the same after they delete the account and sign up again
  since INTEGER NOT NULL,        -- the day they signed up
  last INTEGER NOT NULL,         -- the last day they signed in, or one of their computers got a pass
  until INTEGER,                 -- the last day they may use Cloud, if there is one
  UNIQUE (by, who)
) WITHOUT ROWID;

CREATE TABLE computers (
  key TEXT PRIMARY KEY,          -- the public key that this computer made for its account
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  since INTEGER NOT NULL,
  last INTEGER NOT NULL          -- the day it last got a pass
) WITHOUT ROWID;
CREATE INDEX computers_of ON computers (person);

CREATE TABLE signins (
  hash TEXT PRIMARY KEY,
  person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  what TEXT NOT NULL,            -- web: a browser. ios: the iPhone app
  since INTEGER NOT NULL,
  last INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX signins_of ON signins (person);

-- What is good once, and for ten minutes at most.
CREATE TABLE once (
  hash TEXT PRIMARY KEY,
  what TEXT NOT NULL,            -- code: brings the app its sign-in. claim: adds a computer. ask: a computer's link that was used. state: a used way back from GitHub
  person TEXT REFERENCES people (id) ON DELETE CASCADE, -- whose it is. A used ask: whose the computer became, none for a no
  data TEXT,                     -- code: the app's challenge
  until INTEGER NOT NULL         -- the second it ends
) WITHOUT ROWID;
CREATE INDEX once_of ON once (person) WHERE person IS NOT NULL;
