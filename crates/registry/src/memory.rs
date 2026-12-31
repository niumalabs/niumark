use super::*;

const PUBLIC: &[&str] = &[
    "id",
    "version",
    "title",
    "content",
    "updatedAt",
    "expiresAt",
    "kind",
];
impl Credential {
    pub(super) async fn visible(
        &self,
        tx: &mut Tx<'_>,
        pid: Uuid,
        id: Option<Uuid>,
    ) -> Result<Vec<Value>> {
        let rows=sqlx::query_scalar("SELECT jsonb_build_object(
            'id',m.id,'version',m.version,'title',m.title,'content',m.content,'kind',m.kind,
            'createdAt',m.created_at,'updatedAt',m.updated_at,'source',m.source,'state',m.state,
            'expiresAt',m.expires_at,'expired',coalesce(m.expires_at<=clock_timestamp(),false),
            'taskId',m.task_id,'layer',m.layer,'visibility',m.visibility,'projectId',m.project_id)
          FROM memories m WHERE m.tenant_id=$1 AND ($3::uuid IS NULL OR m.id=$3)
          AND (($4 AND m.project_id=$2) OR (NOT $4 AND
           (m.project_id=$2 OR (m.layer IN ('series','personal') AND EXISTS (
             SELECT 1 FROM shares sh JOIN projects origin ON origin.tenant_id=sh.tenant_id AND origin.id=sh.project_id
             WHERE sh.tenant_id=m.tenant_id AND sh.project_id=m.project_id AND sh.memory_id=m.id
             AND sh.target=$2 AND sh.version=m.version AND origin.owner_id=$6)))
           AND m.state IN ('active','handoff') AND (m.expires_at IS NULL OR m.expires_at>clock_timestamp())
           AND ($5 OR m.visibility='external')
           AND (m.task_id IS NULL OR NOT EXISTS (SELECT 1 FROM memories n
               WHERE n.tenant_id=m.tenant_id AND n.project_id=m.project_id AND n.task_id=m.task_id
               AND (n.updated_at,n.ordinal)>(m.updated_at,m.ordinal)))))
          ORDER BY m.updated_at DESC,m.ordinal DESC")
          .bind(self.tenant_id).bind(pid).bind(id).bind(self.project_id.is_none())
          .bind(self.trust.as_deref()==Some("internal")).bind(self.owner_id).fetch_all(&mut **tx).await?;
        Ok(rows)
    }

    pub(super) async fn item(&self, tx: &mut Tx<'_>, pid: Uuid, id: Uuid) -> Result<Value> {
        let mut rows = self.visible(tx, pid, Some(id)).await?;
        required(rows.len() == 1, Error::Missing)?;
        rows.pop().ok_or(Error::Missing)
    }

    pub(super) async fn read(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        pid: Uuid,
        p: &Value,
    ) -> Result<Value> {
        if op == "memory.preview" {
            let grant:Credential=sqlx::query_as("SELECT tenant_id,id,owner_id,project_id,agent,model,channel,trust,access,product,origin,expires_at
             FROM credentials WHERE tenant_id=$1 AND owner_id=$2 AND project_id=$3 AND id=$4
             AND revoked_at IS NULL AND created_at<=clock_timestamp() AND expires_at>clock_timestamp() FOR SHARE")
             .bind(self.tenant_id).bind(self.owner_id).bind(pid).bind(uuid(&p["grantId"])?)
             .fetch_optional(&mut **tx).await?.ok_or(Error::Forbidden)?;
            if let Some(product) = &grant.product {
                required(products::lookup(product)?.reads, Error::Forbidden)?
            }
            return grant.context(tx, pid, p, true).await;
        }
        if op == "memory.bootstrap" {
            return self.context(tx, pid, p, false).await;
        }
        let owner = self.project_id.is_none();
        if op == "memory.get" {
            let mid = uuid(&p["id"])?;
            let item = self.item(tx, pid, mid).await?;
            self.audit(tx, op, Some(pid), Some(mid), number(&item), None)
                .await?;
            return Ok(if owner { item } else { project(&item, PUBLIC) });
        }
        let mut items = self.visible(tx, pid, None).await?;
        let query = s(&p["query"]).trim();
        required(query.chars().count() <= 1000, Error::Invalid)?;
        items.retain(|row| core::memory::matches_view(row, p));
        let mut rows = search::ranked(items, query);
        if !p["after"].is_null() {
            let idx = rows
                .iter()
                .position(|row| row["id"] == p["after"])
                .ok_or(Error::Conflict)?;
            rows.drain(..=idx);
        }
        rows.truncate(core::limit(&p["limit"], 20, 100)?);
        self.audit(tx, op, Some(pid), None, None, None).await?;
        if !owner {
            for row in &mut rows {
                *row = project(row, PUBLIC)
            }
        }
        Ok(Value::Array(rows))
    }

    async fn context(&self, tx: &mut Tx<'_>, pid: Uuid, p: &Value, preview: bool) -> Result<Value> {
        let rows = self.visible(tx, pid, None).await?;
        let mut out = search::context(rows, p, Utc::now(), true)?;
        if preview {
            let stats:Value=sqlx::query_scalar("SELECT jsonb_build_object(
              'inactive',count(*) FILTER(WHERE state NOT IN ('active','handoff')),
              'expired',count(*) FILTER(WHERE state IN ('active','handoff') AND expires_at<=now()),
              'private',count(*) FILTER(WHERE state IN ('active','handoff') AND visibility='internal' AND $3 AND (expires_at IS NULL OR expires_at>now())))
              FROM memories WHERE tenant_id=$1 AND project_id=$2")
              .bind(self.tenant_id).bind(pid).bind(self.trust.as_deref()==Some("external")).fetch_one(&mut **tx).await?;
            out["excluded"] = stats;
        } else {
            required(out["choices"].is_null(), Error::Conflict)?;
            let items = out["items"].as_array().ok_or(Error::Unavailable)?;
            if items.is_empty() {
                self.audit(tx, "memory.bootstrap", Some(pid), None, None, None)
                    .await?
            }
            for row in items {
                self.audit(
                    tx,
                    "memory.bootstrap",
                    Some(pid),
                    Some(uuid(&row["id"])?),
                    number(row),
                    None,
                )
                .await?;
            }
        }
        out["projectId"] = json!(pid);
        out["agent"] = json!(self.agent);
        out["model"] = json!(self.model);
        out["channel"] = json!(self.channel);
        out["loadedAt"] = json!(Utc::now());
        Ok(out)
    }

    pub(super) async fn persist(
        &self,
        tx: &mut Tx<'_>,
        pid: Uuid,
        mid: Uuid,
        data: &Value,
        action: &str,
        old: Option<i32>,
    ) -> Result<Value> {
        let version = old.map_or_else(|| number(data).unwrap_or(1), |v| v + 1);
        let updated = if old.is_none() {
            data["updatedAt"].as_str()
        } else {
            None
        };
        let saved=sqlx::query("INSERT INTO memories (tenant_id,project_id,id,version,title,kind,content,visibility,expires_at,layer,state,task_id,source,created_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::text::timestamptz,$10,$11,$12,$13,coalesce($14::text::timestamptz,clock_timestamp()),coalesce($15::text::timestamptz,clock_timestamp()))
         ON CONFLICT(tenant_id,project_id,id) DO UPDATE SET
            version=excluded.version,title=excluded.title,kind=excluded.kind,content=excluded.content,
            visibility=excluded.visibility,expires_at=excluded.expires_at,layer=excluded.layer,state=excluded.state,
            updated_at=excluded.updated_at,source=excluded.source,task_id=excluded.task_id
         WHERE memories.version=$16")
         .bind(self.tenant_id).bind(pid).bind(mid).bind(version).bind(s(&data["title"])).bind(s(&data["kind"]))
         .bind(s(&data["content"])).bind(s(&data["visibility"])).bind(data["expiresAt"].as_str())
         .bind(s(&data["layer"])).bind(s(&data["state"])).bind(data["taskId"].as_str()).bind(s(&data["source"]))
         .bind(data["createdAt"].as_str()).bind(updated).bind(old).execute(&mut **tx).await?;
        required(saved.rows_affected() == 1, Error::Conflict)?;
        sqlx::query("DELETE FROM shares WHERE tenant_id=$1 AND project_id=$2 AND memory_id=$3")
            .bind(self.tenant_id)
            .bind(pid)
            .bind(mid)
            .execute(&mut **tx)
            .await?;
        let mut snapshot = project(
            data,
            &[
                "kind",
                "state",
                "source",
                "title",
                "content",
                "layer",
                "visibility",
                "expiresAt",
                "taskId",
            ],
        );
        let (created,modified):(DateTime<Utc>,DateTime<Utc>)=sqlx::query_as("SELECT created_at,updated_at FROM memories WHERE tenant_id=$1 AND project_id=$2 AND id=$3")
            .bind(self.tenant_id).bind(pid).bind(mid).fetch_one(&mut **tx).await?;
        snapshot["createdAt"] = json!(created);
        snapshot["updatedAt"] = json!(modified);
        snapshot["version"] = json!(version);
        snapshot["action"] = json!(if old.is_none() {
            data["action"].as_str().unwrap_or(action)
        } else {
            action
        });
        self.snapshot(tx, pid, mid, &snapshot).await?;
        self.audit(tx, action, Some(pid), Some(mid), Some(version), None)
            .await?;
        snapshot["id"] = json!(mid);
        snapshot["expired"] = json!(
            data["expiresAt"]
                .as_str()
                .and_then(|t| t.parse::<DateTime<Utc>>().ok())
                .is_some_and(|t| t <= Utc::now())
        );
        Ok(snapshot)
    }

    pub(super) async fn snapshot(
        &self,
        tx: &mut Tx<'_>,
        pid: Uuid,
        mid: Uuid,
        data: &Value,
    ) -> Result<()> {
        sqlx::query("INSERT INTO versions(tenant_id,project_id,memory_id,version,snapshot) VALUES($1,$2,$3,$4,$5)")
         .bind(self.tenant_id).bind(pid).bind(mid).bind(number(data).ok_or(Error::Invalid)?).bind(data)
         .execute(&mut **tx).await?;
        Ok(())
    }
}
pub(super) fn number(row: &Value) -> Option<i32> {
    row["version"].as_i64().and_then(|v| i32::try_from(v).ok())
}
