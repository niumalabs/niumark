-- Run with the schema owner in a single maintenance transaction, before deploying 1.1.
BEGIN;
SET LOCAL search_path=niumark,pg_catalog;
SET LOCAL lock_timeout='5s';
ALTER TABLE projects ADD COLUMN extract boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX project_owner_name ON projects(tenant_id,owner_id,name);
ALTER TABLE credentials
  ADD COLUMN access text NOT NULL DEFAULT 'read' CHECK(access IN ('read','contribute')),
  ADD COLUMN product text, ADD COLUMN origin text,
  ADD CONSTRAINT product_pair CHECK ((product IS NULL AND origin IS NULL) OR
    (project_id IS NOT NULL AND product IN ('NiuMastra','NiuMail','NiuMagi')
    AND product IS NOT NULL AND origin IS NOT NULL AND trust='external'));
ALTER TABLE memories DROP CONSTRAINT memories_kind_check;
ALTER TABLE memories
  ADD COLUMN state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','pending','handoff','superseded')),
  ADD COLUMN layer text NOT NULL DEFAULT 'project' CHECK(layer IN ('personal','series','project','task','session')),
  ADD COLUMN source text NOT NULL DEFAULT '用户确认',
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN task_id text,
  ADD COLUMN ordinal bigint GENERATED ALWAYS AS IDENTITY,
  ADD CONSTRAINT memory_kind CHECK ((kind='handoff' AND state='handoff' AND layer='session' AND task_id IS NOT NULL AND expires_at IS NOT NULL)
    OR (kind IN ('profile','experience','project') AND state<>'handoff' AND layer<>'session' AND task_id IS NULL));
CREATE INDEX latest_task ON memories(tenant_id,project_id,task_id,updated_at DESC,ordinal DESC);
CREATE TABLE versions (
  tenant_id uuid NOT NULL, project_id uuid NOT NULL, memory_id uuid NOT NULL,
  version integer NOT NULL, snapshot jsonb NOT NULL,
  PRIMARY KEY(tenant_id,project_id,memory_id,version),
  FOREIGN KEY(tenant_id,project_id,memory_id) REFERENCES memories ON DELETE CASCADE
);
CREATE TABLE shares (
  tenant_id uuid NOT NULL, project_id uuid NOT NULL, memory_id uuid NOT NULL,
  target uuid NOT NULL, version integer NOT NULL,
  PRIMARY KEY(tenant_id,project_id,memory_id,target),
  FOREIGN KEY(tenant_id,project_id,memory_id) REFERENCES memories ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,target) REFERENCES projects ON DELETE CASCADE
);
CREATE INDEX shared_target ON shares(tenant_id,target);
CREATE TABLE roots (
  tenant_id uuid NOT NULL, owner_id uuid NOT NULL, project_id uuid NOT NULL, path text NOT NULL,
  PRIMARY KEY(tenant_id,owner_id,path),
  FOREIGN KEY(tenant_id,project_id,owner_id) REFERENCES projects(tenant_id,id,owner_id)
);
CREATE TABLE backups (
  tenant_id uuid NOT NULL, project_id uuid NOT NULL, file text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), payload bytea NOT NULL,
  PRIMARY KEY(tenant_id,project_id,file),
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects
);
-- The old service retained only the latest body. Preserve the real version number.
-- DDL takes an exclusive lock until commit. Only the migration owner can backfill.
ALTER TABLE memories NO FORCE ROW LEVEL SECURITY;
UPDATE memories SET created_at=updated_at, layer=CASE WHEN kind='profile' THEN 'personal' ELSE layer END;
INSERT INTO versions SELECT tenant_id,project_id,id,version,jsonb_build_object(
  'version',version,'action','迁移基线','title',title,'content',content,'kind',kind,
  'visibility',visibility,'state',state,'source',source,'layer',layer,'taskId',task_id,
  'updatedAt',updated_at,'createdAt',created_at,'expiresAt',expires_at) FROM memories;
ALTER TABLE memories FORCE ROW LEVEL SECURITY;
DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['versions','shares','roots','backups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format($policy$CREATE POLICY tenant_scope ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)$policy$,rel);
  END LOOP;
END $$;
GRANT SELECT,INSERT ON versions,shares,backups,roots TO niumark_runtime;
GRANT DELETE ON shares,backups,roots TO niumark_runtime;
GRANT INSERT ON projects,credentials TO niumark_runtime;
GRANT UPDATE(extract) ON projects TO niumark_runtime;
COMMIT;
