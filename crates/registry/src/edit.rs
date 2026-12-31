use super::*;
use memory::number;
use niumark_core::memory::{check_expiry, check_version};

fn active(v: &Value) -> bool {
    v["state"] == "active" && v["expired"] == false
}
impl Credential {
    pub(super) async fn create(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        pid: Uuid,
        p: &Value,
    ) -> Result<Value> {
        let owner = self.project_id.is_none();
        if op == "memory.extract" {
            if p["auto"] == true && !self.automation(tx, pid).await? {
                return Ok(json!({"created":[],"skipped":0}));
            }
            let mut items = self.visible(tx, pid, None).await?;
            let mut created = Vec::new();
            let mut skipped = 0;
            for item in knowledge::extract(text(&p["text"], 200000)?) {
                let info = knowledge::compare(&items, &item);
                if !info["duplicate"].is_null() {
                    skipped += 1;
                    continue;
                }
                let mut data = validate(&item, false)?;
                data["state"] = json!("pending");
                data["source"] = json!("用户提炼");
                let row = self
                    .persist(tx, pid, Uuid::new_v4(), &data, op, None)
                    .await?;
                created.push(json!({"id":row["id"],"conflicts":info["conflicts"].as_array().map_or(0,Vec::len)}));
                items.push(row);
            }
            return Ok(json!({"created":created,"skipped":skipped}));
        }
        let hand = op == "handoff.save";
        let mut source = "手动录入".to_owned();
        let mut data = if op.starts_with("product.") {
            let adapter = products::lookup(self.product.as_deref().unwrap_or(s(&p["product"])))?;
            let fact = (adapter.parse)(&p["input"])?;
            required(
                owner || fact["origin"].as_str() == self.origin.as_deref(),
                Error::Forbidden,
            )?;
            if op == "product.preview" {
                return Ok(fact);
            }
            source = format!("{} · {}", adapter.id, s(&fact["ref"]));
            let duplicate:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM memories WHERE tenant_id=$1 AND project_id=$2 AND source=$3 AND content=$4 AND state IN ('active','pending') AND (expires_at IS NULL OR expires_at>now()))")
                .bind(self.tenant_id).bind(pid).bind(&source).bind(s(&fact["content"])).fetch_one(&mut **tx).await?;
            if duplicate {
                return Ok(json!({"duplicate":true}));
            }
            validate(&fact, false)?
        } else {
            validate(p, hand)?
        };
        if !owner {
            data["visibility"] = json!("internal");
            if self.product.is_none() {
                source = format!(
                    "{} / {} / {}",
                    s(&p["agent"]),
                    s(&p["model"]),
                    s(&p["channel"])
                );
            }
        }
        data["source"] = json!(source);
        data["state"] = json!(if hand {
            "handoff"
        } else if op == "memory.create" {
            "active"
        } else {
            "pending"
        });
        if hand {
            data["taskId"] = if !p["taskId"].is_null() {
                let task = line(&p["taskId"], 150)?;
                required(
                    self.visible(tx, pid, None)
                        .await?
                        .iter()
                        .any(|r| r["kind"] == "handoff" && r["taskId"] == task),
                    Error::Forbidden,
                )?;
                json!(task)
            } else if !owner && p["newTask"] != true {
                json!(format!("legacy:{}", s(&data["title"])))
            } else {
                json!(Uuid::new_v4())
            };
            if data["expiresAt"].is_null() {
                data["expiresAt"] = json!(core::time(Utc::now() + chrono::TimeDelta::days(7)))
            }
        }
        check_expiry(Utc::now(), &data)?;
        let mid = if op == "memory.create" {
            let mid = uuid(&p["operationId"])?;
            if let Some(existing) = self.visible(tx, pid, Some(mid)).await?.pop() {
                required(
                    existing["version"] == 1
                        && ["title", "kind", "layer", "content", "visibility"]
                            .iter()
                            .all(|k| existing[*k] == data[*k])
                        && existing["expiresAt"]
                            .as_str()
                            .map(|t| t.parse::<DateTime<Utc>>().ok())
                            == data["expiresAt"]
                                .as_str()
                                .map(|t| t.parse::<DateTime<Utc>>().ok()),
                    Error::Conflict,
                )?;
                return Ok(existing);
            }
            mid
        } else {
            Uuid::new_v4()
        };
        let result = self.persist(tx, pid, mid, &data, op, None).await?;
        Ok(if owner {
            result
        } else {
            project(&result, &["id", "state", "version", "taskId", "expiresAt"])
        })
    }

    async fn history(&self, tx: &mut Tx<'_>, pid: Uuid, mid: Uuid) -> Result<Vec<Value>> {
        Ok(sqlx::query_scalar("SELECT snapshot FROM versions WHERE tenant_id=$1 AND project_id=$2 AND memory_id=$3 ORDER BY version")
            .bind(self.tenant_id).bind(pid).bind(mid).fetch_all(&mut **tx).await?)
    }

    pub(super) async fn edit(
        &self,
        tx: &mut Tx<'_>,
        op: &str,
        pid: Uuid,
        p: &Value,
    ) -> Result<Value> {
        let mid = uuid(&p["id"])?;
        let mut row = self.item(tx, pid, mid).await?;
        if op == "memory.history" {
            return Ok(Value::Array(self.history(tx, pid, mid).await?));
        }
        if op == "memory.inspect" {
            let mut items = self.visible(tx, pid, None).await?;
            items.retain(|item| item["id"] != row["id"]);
            let mut info = knowledge::compare(&items, &row);
            info["related"] = json!(search::related(&items, &row));
            let targets:Vec<Uuid>=sqlx::query_scalar("SELECT target FROM shares WHERE tenant_id=$1 AND project_id=$2 AND memory_id=$3 AND version=$4")
                .bind(self.tenant_id).bind(pid).bind(mid).bind(number(&row)).fetch_all(&mut **tx).await?;
            info["targets"] = json!(targets);
            return Ok(info);
        }
        check_version(&row, &p["version"])?;
        match op {
            "memory.forget" => {
                let n=sqlx::query("DELETE FROM memories WHERE tenant_id=$1 AND project_id=$2 AND id=$3 AND version=$4")
                    .bind(self.tenant_id).bind(pid).bind(mid).bind(number(&row)).execute(&mut **tx).await?;
                required(n.rows_affected() == 1, Error::Conflict)?;
                self.audit(tx, op, Some(pid), Some(mid), number(&row), None)
                    .await?;
                return Ok(json!({"forgotten":true}));
            }
            "memory.share" => {
                required(
                    active(&row) && matches!(s(&row["layer"]), "personal" | "series"),
                    Error::Conflict,
                )?;
                let targets = p["targets"]
                    .as_array()
                    .filter(|a| a.len() <= 200)
                    .ok_or(Error::Invalid)?;
                sqlx::query(
                    "DELETE FROM shares WHERE tenant_id=$1 AND project_id=$2 AND memory_id=$3",
                )
                .bind(self.tenant_id)
                .bind(pid)
                .bind(mid)
                .execute(&mut **tx)
                .await?;
                let mut count = 0;
                for target in targets {
                    let to = uuid(target)?;
                    required(to != pid, Error::Invalid)?;
                    self.owns(tx, to).await?;
                    count+=sqlx::query("INSERT INTO shares(tenant_id,project_id,memory_id,target,version) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING")
                        .bind(self.tenant_id).bind(pid).bind(mid).bind(to).bind(number(&row)).execute(&mut **tx).await?.rows_affected();
                }
                self.audit(tx, op, Some(pid), Some(mid), number(&row), None)
                    .await?;
                return Ok(json!({"count":count}));
            }
            "memory.confirm" => {
                required(
                    row["state"] == "pending" && row["expired"] == false,
                    Error::Conflict,
                )?;
                row["state"] = json!("active");
            }
            "memory.merge" | "memory.replace" => {
                let other = uuid(&p["otherId"])?;
                let mut secondary = self.item(tx, pid, other).await?;
                check_version(&secondary, &p["otherVersion"])?;
                required(mid != other && active(&secondary), Error::Invalid)?;
                let replace = op == "memory.replace";
                required(
                    if replace {
                        row["state"] == "pending" && row["expired"] == false
                    } else {
                        active(&row)
                    },
                    Error::Conflict,
                )?;
                let mut merged = if replace {
                    secondary.clone()
                } else {
                    row.clone()
                };
                if secondary["visibility"] == "internal" || row["visibility"] == "internal" {
                    merged["visibility"] = json!("internal")
                }
                merged["expiresAt"] =
                    core::memory::earlier(&row["expiresAt"], &secondary["expiresAt"]);
                merged["content"] = if replace {
                    row["content"].clone()
                } else {
                    json!(format!(
                        "{}\n\n{}",
                        s(&row["content"]),
                        s(&secondary["content"])
                    ))
                };
                text(&merged["content"], 12000)?;
                let (source, dest) = if replace {
                    secondary = row;
                    (mid, other)
                } else {
                    (other, mid)
                };
                secondary["state"] = json!("superseded");
                self.persist(tx, pid, source, &secondary, op, number(&secondary))
                    .await?;
                return self
                    .persist(tx, pid, dest, &merged, op, number(&merged))
                    .await;
            }
            "memory.update" | "memory.restore" => {
                required(row["state"] != "superseded", Error::Conflict)?;
                let hand = row["kind"] == "handoff";
                if op == "memory.restore" {
                    let old = self
                        .history(tx, pid, mid)
                        .await?
                        .into_iter()
                        .find(|r| r["version"] == p["targetVersion"])
                        .ok_or(Error::Missing)?;
                    for k in ["title", "kind", "content"] {
                        row[k] = old[k].clone()
                    }
                    if old["visibility"] == "internal" {
                        row["visibility"] = json!("internal")
                    }
                } else {
                    for k in [
                        "title",
                        "kind",
                        "content",
                        "visibility",
                        "layer",
                        "expiresAt",
                    ] {
                        if let Some(v) = p.get(k) {
                            row[k] = v.clone()
                        }
                    }
                }
                let clean = validate(&row, hand)?;
                check_expiry(Utc::now(), &clean)?;
                for k in [
                    "title",
                    "kind",
                    "content",
                    "visibility",
                    "layer",
                    "expiresAt",
                ] {
                    row[k] = clean[k].clone()
                }
            }
            _ => return Err(Error::Missing),
        }
        self.persist(tx, pid, mid, &row, op, number(&row)).await
    }
}
