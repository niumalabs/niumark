use super::*;

fn path(value: &Value) -> Result<&str> {
    let root = line(value, 2048)?.trim_end_matches('/');
    required(
        root.starts_with('/')
            && !root
                .split('/')
                .skip(1)
                .any(|p| matches!(p, "" | "." | "..")),
        Error::Invalid,
    )?;
    Ok(root)
}
impl Credential {
    pub(super) async fn session(&self, tx: &mut Tx<'_>, op: &str, p: &Value) -> Result<Value> {
        match op {
            "session.end" => {
                sqlx::query("UPDATE credentials SET revoked_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2")
                    .bind(self.tenant_id).bind(self.id).execute(&mut **tx).await?;
                Ok(json!({"ended":true}))
            }
            "project.resolve" => {
                let hit:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('projectId',project_id,'path',path) FROM roots
                    WHERE tenant_id=$1 AND owner_id=$2 AND starts_with($3||'/',path||'/') ORDER BY length(path) DESC LIMIT 1")
                    .bind(self.tenant_id).bind(self.owner_id).bind(path(&p["cwd"])?).fetch_optional(&mut **tx).await?;
                Ok(hit.unwrap_or_default())
            }
            _ => {
                let projects:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name) FROM projects WHERE tenant_id=$1 AND owner_id=$2 ORDER BY name,id")
                    .bind(self.tenant_id).bind(self.owner_id).fetch_all(&mut **tx).await?;
                Ok(
                    json!({"user":{"id":self.owner_id,"name":"项目所有者"},"projects":projects,"sessionExpiresAt":self.expires_at,"products":products::catalog(),"codexModels":[]}),
                )
            }
        }
    }

    async fn issue(&self, tx: &mut Tx<'_>, pid: Uuid, op: &str, p: &Value) -> Result<Value> {
        let id = Uuid::new_v4();
        let secret = format!("{}.{}", self.tenant_id, core::token("nm"));
        let expires = if p["expiresAt"].is_null() {
            Utc::now() + chrono::TimeDelta::days(90)
        } else {
            s(&p["expiresAt"])
                .parse::<DateTime<Utc>>()
                .map_err(|_| Error::Invalid)?
        };
        required(expires > Utc::now(), Error::Invalid)?;
        let (agent, channel, model, trust, access, product, origin) = if op == "connection.create" {
            let a = products::lookup(s(&p["product"]))?;
            (
                a.id,
                "NiuMark API",
                if a.reads {
                    line(&p["model"], 80)?
                } else {
                    "本地整理"
                },
                "external",
                "contribute",
                Some(a.id),
                Some(line(&p["origin"], 120)?),
            )
        } else {
            let trust = s(&p["trust"]);
            let access = core::default(&p["access"], "read");
            required(
                matches!(trust, "internal" | "external") && matches!(access, "read" | "contribute"),
                Error::Invalid,
            )?;
            (
                line(&p["agent"], 60)?,
                line(&p["channel"], 80)?,
                line(&p["model"], 80)?,
                trust,
                access,
                None,
                None,
            )
        };
        sqlx::query("INSERT INTO credentials(tenant_id,id,owner_id,key_hash,project_id,agent,model,channel,trust,expires_at,access,product,origin)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)")
            .bind(self.tenant_id).bind(id).bind(self.owner_id).bind(Sha256::digest(&secret).to_vec()).bind(pid)
            .bind(agent).bind(model).bind(channel).bind(trust).bind(expires).bind(access).bind(product).bind(origin).execute(&mut **tx).await?;
        self.audit(tx, op, Some(pid), None, None, Some(id)).await?;
        Ok(
            json!({"id":id,"secret":secret,"agent":agent,"model":model,"channel":channel,"origin":origin,"access":access,"trust":trust,"projectId":pid,"expiresAt":expires}),
        )
    }

    pub(super) async fn manage(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        pid: Uuid,
        p: &Value,
    ) -> Result<Value> {
        let t = self.tenant_id;
        let output = match op {
            "grant.list" => {
                let grants:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'projectId',project_id,'agent',agent,'channel',channel,'model',model,
                    'access',access,'trust',trust,'product',product,'origin',origin,'createdAt',created_at,'expiresAt',expires_at,'revokedAt',revoked_at,'expired',expires_at<=now(),
                    'lastLoad',(SELECT max(occurred_at) FROM audit WHERE tenant_id=c.tenant_id AND credential_id=c.id AND event='memory.bootstrap'))
                    FROM credentials c WHERE tenant_id=$1 AND project_id=$2 AND owner_id=$3 ORDER BY created_at DESC")
                    .bind(t).bind(pid).bind(self.owner_id).fetch_all(&mut **tx).await?;
                return Ok(Value::Array(grants));
            }
            "grant.create" | "connection.create" => return self.issue(tx, pid, op, p).await,
            "grant.revoke" => {
                let id = uuid(&p["id"])?;
                let n=sqlx::query("UPDATE credentials SET revoked_at=clock_timestamp() WHERE tenant_id=$1 AND project_id=$2 AND owner_id=$3 AND id=$4 AND revoked_at IS NULL")
                    .bind(t).bind(pid).bind(self.owner_id).bind(id).execute(&mut **tx).await?;
                required(n.rows_affected() == 1, Error::Missing)?;
                self.audit(tx, op, Some(pid), None, None, Some(id)).await?;
                return Ok(json!({"revoked":true}));
            }
            "project.settings" => {
                let roots: Vec<String> = sqlx::query_scalar(
                    "SELECT path FROM roots WHERE tenant_id=$1 AND project_id=$2 ORDER BY path",
                )
                .bind(t)
                .bind(pid)
                .fetch_all(&mut **tx)
                .await?;
                let files:Vec<String>=sqlx::query_scalar("SELECT file FROM backups WHERE tenant_id=$1 AND project_id=$2 ORDER BY created_at DESC").bind(t).bind(pid).fetch_all(&mut **tx).await?;
                let incoming:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',m.id,'name',p.name,'title',m.title,'layer',m.layer,'version',m.version,'visibility',m.visibility)
                    FROM shares h JOIN memories m ON (h.tenant_id,h.project_id,h.memory_id,h.version)=(m.tenant_id,m.project_id,m.id,m.version)
                    JOIN projects p ON (p.tenant_id,p.id)=(m.tenant_id,m.project_id)
                    WHERE h.tenant_id=$1 AND h.target=$2 AND p.owner_id=$3 AND m.state='active' AND (m.expires_at IS NULL OR m.expires_at>now())")
                    .bind(t).bind(pid).bind(self.owner_id).fetch_all(&mut **tx).await?;
                return Ok(
                    json!({"roots":roots,"files":files,"incoming":incoming,"extract":self.automation(tx,pid).await?,"encrypted":true,"backupIssue":false}),
                );
            }
            "project.map" => {
                let root = path(&p["path"])?;
                sqlx::query(
                    "INSERT INTO roots(tenant_id,owner_id,project_id,path) VALUES($1,$2,$3,$4)",
                )
                .bind(t)
                .bind(self.owner_id)
                .bind(pid)
                .bind(root)
                .execute(&mut **tx)
                .await?;
                json!({"path":root})
            }
            "project.unmap" => {
                let n = sqlx::query(
                    "DELETE FROM roots WHERE tenant_id=$1 AND project_id=$2 AND path=$3",
                )
                .bind(t)
                .bind(pid)
                .bind(path(&p["path"])?)
                .execute(&mut **tx)
                .await?;
                required(n.rows_affected() == 1, Error::Missing)?;
                json!({"removed":true})
            }
            "project.automation" => {
                let on = p["extract"].as_bool().ok_or(Error::Invalid)?;
                sqlx::query("UPDATE projects SET extract=$3 WHERE tenant_id=$1 AND id=$2")
                    .bind(t)
                    .bind(pid)
                    .bind(on)
                    .execute(&mut **tx)
                    .await?;
                json!({"extract":on})
            }
            "audit.list" => {
                let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('event',a.event,'at',a.occurred_at,'grantId',coalesce(a.grant_id,c.id),
                    'agent',c.agent,'channel',c.channel,'model',c.model,'detail',jsonb_build_object('id',a.memory_id,'version',a.version))
                    FROM audit a JOIN credentials c ON a.tenant_id=c.tenant_id AND a.credential_id=c.id
                    WHERE a.tenant_id=$1 AND a.project_id=$2 ORDER BY a.occurred_at DESC LIMIT $3")
                    .bind(t).bind(pid).bind(core::limit(&p["limit"],100,200)? as i64).fetch_all(&mut **tx).await?;
                return Ok(Value::Array(rows));
            }
            _ => return Err(Error::Missing),
        };
        self.audit(tx, op, Some(pid), None, None, None).await?;
        Ok(output)
    }

    pub(super) async fn automation(&self, tx: &mut Tx<'_>, pid: Uuid) -> Result<bool> {
        Ok(
            sqlx::query_scalar("SELECT extract FROM projects WHERE tenant_id=$1 AND id=$2")
                .bind(self.tenant_id)
                .bind(pid)
                .fetch_one(&mut **tx)
                .await?,
        )
    }
}
