PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, userId TEXT REFERENCES users(id) NOT NULL, name TEXT NOT NULL,
  UNIQUE(userId, name)
) STRICT;
CREATE TABLE IF NOT EXISTS grants (
  id TEXT PRIMARY KEY, projectId TEXT REFERENCES projects(id) NOT NULL,
  agent TEXT NOT NULL, channel TEXT NOT NULL, model TEXT NOT NULL,
  trust TEXT NOT NULL CHECK(trust IN ('internal','external')),
  access TEXT NOT NULL CHECK(access IN ('read','contribute')),
  keyHash TEXT UNIQUE NOT NULL, createdAt TEXT NOT NULL, revokedAt TEXT, expiresAt TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS grant_project ON grants(projectId);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, projectId TEXT REFERENCES projects(id) NOT NULL,
  version INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('profile','project','experience','handoff')),
  state TEXT NOT NULL CHECK(state IN ('active','pending','handoff','superseded')),
  visibility TEXT NOT NULL CHECK(visibility IN ('internal','external')),
  title TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL, expiresAt TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS memory_project ON memories(projectId, updatedAt DESC);
CREATE TABLE IF NOT EXISTS versions (
  memoryId TEXT REFERENCES memories(id) ON DELETE CASCADE NOT NULL,
  version INTEGER NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL,
  PRIMARY KEY(memoryId, version)
) STRICT;
CREATE TABLE IF NOT EXISTS loads (
  id INTEGER PRIMARY KEY, grantId TEXT REFERENCES grants(id) NOT NULL,
  loadedAt TEXT NOT NULL, itemCount INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS load_grant ON loads(grantId,loadedAt);
