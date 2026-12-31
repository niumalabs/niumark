use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use niumark_core::transfer::{markdown, parse_md, restore_entry};

async fn decrypt(payload: Vec<u8>, p: &Value) -> Result<Value> {
    let pass = s(&p["password"]).to_owned();
    Ok(
        tokio::task::spawn_blocking(move || core::vault::unseal(&payload, &pass))
            .await
            .map_err(|_| Error::Unavailable)??,
    )
}

impl Credential {
    pub(super) async fn new_project(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        p: &Value,
        local: Option<Value>,
    ) -> Result<Value> {
        let pid = Uuid::new_v4();
        let name = line(&p["name"], 64)?;
        sqlx::query("INSERT INTO projects(tenant_id,id,owner_id,name) VALUES($1,$2,$3,$4)")
            .bind(self.tenant_id)
            .bind(pid)
            .bind(self.owner_id)
            .bind(name)
            .execute(&mut **tx)
            .await?;
        if op != "project.create" {
            let backup = match local {
                Some(v) => v,
                None if op == "backup.import" => {
                    decrypt(
                        STANDARD
                            .decode(text(&p["data"], 32_000_000)?)
                            .map_err(|_| Error::Invalid)?,
                        p,
                    )
                    .await?
                }
                _ => p["backup"].clone(),
            };
            required(backup["format"] == "niumark/1", Error::Invalid)?;
            for record in backup["records"].as_array().ok_or(Error::Invalid)? {
                let history = record
                    .as_array()
                    .filter(|v| !v.is_empty())
                    .ok_or(Error::Invalid)?;
                let mid = Uuid::new_v4();
                for (i, h) in history.iter().enumerate().rev() {
                    let mut d = restore_entry(i, h)?;
                    let action = line(&h["action"], 60)?;
                    d["version"] = json!(i + 1);
                    d["action"] = json!(action);
                    if i + 1 == history.len() {
                        self.persist(tx, pid, mid, &d, "恢复记录", None).await?;
                    } else {
                        self.snapshot(tx, pid, mid, &d).await?;
                    }
                }
            }
        }
        self.audit(tx, op, Some(pid), None, None, None).await?;
        Ok(json!({"id":pid,"name":name}))
    }

    async fn export(&self, tx: &mut Tx<'_>, pid: Uuid) -> Result<Value> {
        let mut records:Vec<Value>=sqlx::query_scalar("SELECT jsonb_agg(v.snapshot ORDER BY v.version) FROM versions v
           JOIN memories m ON (m.tenant_id,m.project_id,m.id)=(v.tenant_id,v.project_id,v.memory_id)
           WHERE v.tenant_id=$1 AND v.project_id=$2 GROUP BY v.memory_id,m.ordinal ORDER BY m.ordinal")
           .bind(self.tenant_id).bind(pid).fetch_all(&mut **tx).await?;
        // Legacy installations may have only the latest revision. Never invent historical content.
        for row in &mut records {
            for (i, h) in row
                .as_array_mut()
                .ok_or(Error::Unavailable)?
                .iter_mut()
                .enumerate()
            {
                if h["version"] != i + 1 {
                    h["sourceVersion"] = h["version"].clone();
                    h["version"] = json!(i + 1)
                }
            }
        }
        Ok(json!({"format":"niumark/1","exportedAt":Utc::now(),"records":records}))
    }

    pub(super) async fn transfer(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        pid: Uuid,
        p: &Value,
    ) -> Result<Value> {
        self.audit(tx, op, Some(pid), None, None, None).await?;
        match op {
            "memory.import" => {
                let entries = parse_md(&p["markdown"])?;
                for item in &entries {
                    let mut d = validate(item, false)?;
                    d["state"] = json!("pending");
                    d["source"] = json!("Markdown 导入");
                    self.persist(tx, pid, Uuid::new_v4(), &d, op, None).await?;
                }
                Ok(json!({"count":entries.len()}))
            }
            "project.export" => match s(&p["format"]) {
                "json" => self.export(tx, pid).await,
                "markdown" => Ok(markdown(self.visible(tx, pid, None).await?)),
                _ => Err(Error::Invalid),
            },
            "backup.restore" => {
                let bytes: Vec<u8> = sqlx::query_scalar(
                    "SELECT payload FROM backups WHERE tenant_id=$1 AND project_id=$2 AND file=$3",
                )
                .bind(self.tenant_id)
                .bind(pid)
                .bind(line(&p["file"], 150)?)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or(Error::Missing)?;
                self.new_project(tx, op, p, Some(decrypt(bytes, p).await?))
                    .await
            }
            _ => {
                let data = self.export(tx, pid).await?;
                let pass = s(&p["password"]).to_owned();
                let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
                    let bytes = core::vault::seal(&data, &pass)?;
                    required(
                        core::vault::unseal(&bytes, &pass)? == data,
                        Error::Unavailable,
                    )?;
                    Ok(bytes)
                })
                .await
                .map_err(|_| Error::Unavailable)??;
                if op == "backup.export" {
                    return Ok(json!({"data":STANDARD.encode(bytes)}));
                }
                let file = format!(
                    "{}-{}.nmk",
                    Utc::now().format("%Y%m%d-%H%M%S"),
                    Uuid::new_v4()
                );
                sqlx::query(
                    "INSERT INTO backups(tenant_id,project_id,file,payload) VALUES($1,$2,$3,$4)",
                )
                .bind(self.tenant_id)
                .bind(pid)
                .bind(&file)
                .bind(bytes)
                .execute(&mut **tx)
                .await?;
                sqlx::query("DELETE FROM backups WHERE tenant_id=$1 AND project_id=$2 AND file IN
                 (SELECT file FROM backups WHERE tenant_id=$1 AND project_id=$2 ORDER BY created_at DESC OFFSET 14)")
                    .bind(self.tenant_id).bind(pid).execute(&mut **tx).await?;
                Ok(json!({"file":file}))
            }
        }
    }
}
