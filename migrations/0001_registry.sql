-- PostgreSQL 18. Execute as the migration role in a dedicated database.
-- Provision niumark_runtime (NOLOGIN, NOBYPASSRLS) separately.
BEGIN;
CREATE SCHEMA niumark;
REVOKE ALL ON SCHEMA niumark FROM PUBLIC;
SET LOCAL search_path = niumark, pg_catalog;

CREATE TABLE projects (
  tenant_id uuid NOT NULL, id uuid NOT NULL, owner_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, id, owner_id)
);
-- Short-lived owner sessions have no project. Channel credentials are project-bound.
CREATE TABLE credentials (
  tenant_id uuid NOT NULL, id uuid NOT NULL, owner_id uuid NOT NULL,
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  project_id uuid, agent text, model text, channel text, trust text,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (tenant_id,id), UNIQUE (tenant_id,key_hash),
  FOREIGN KEY (tenant_id,project_id,owner_id) REFERENCES projects(tenant_id,id,owner_id),
  CHECK (expires_at > created_at),
  CHECK ((project_id IS NULL AND num_nonnulls(agent,model,channel,trust) = 0)
    OR (project_id IS NOT NULL AND num_nonnulls(agent,model,channel,trust) = 4
    AND agent <> '' AND model <> '' AND channel <> '' AND trust IN ('internal','external')))
);
CREATE INDEX credentials_by_project ON credentials(tenant_id,project_id,owner_id);
CREATE TABLE memories (
  tenant_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  kind text NOT NULL CHECK (kind IN ('profile','project','experience')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 12000),
  visibility text NOT NULL CHECK (visibility IN ('internal','external')),
  updated_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
  PRIMARY KEY (tenant_id,project_id,id),
  FOREIGN KEY (tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
CREATE INDEX by_project_recent ON memories(tenant_id,project_id,updated_at DESC,id DESC);
CREATE TABLE audit (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  credential_id uuid NOT NULL, project_id uuid, event text NOT NULL,
  memory_id uuid, version integer, grant_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,credential_id) REFERENCES credentials(tenant_id,id),
  FOREIGN KEY (tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
-- A forgotten memory cannot be recreated by replaying a previous create command.
CREATE UNIQUE INDEX creation_receipt ON audit(tenant_id,project_id,memory_id)
  WHERE event = 'memory.create';
CREATE INDEX audit_grant ON audit(tenant_id,credential_id,occurred_at DESC);

DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['projects','credentials','memories','audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format($policy$CREATE POLICY tenant_scope ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)$policy$,rel);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA niumark TO niumark_runtime;
GRANT SELECT ON projects,credentials,memories,audit TO niumark_runtime;
GRANT UPDATE (revoked_at) ON credentials TO niumark_runtime;
GRANT INSERT,UPDATE,DELETE ON memories TO niumark_runtime;
GRANT INSERT ON audit TO niumark_runtime;
COMMIT;
