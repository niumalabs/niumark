use super::*;
pub(super) const TRUST: &[&str] = &["internal", "external"];
const LAYERS: &[&str] = &["personal", "series", "project", "task"];

pub fn validate(data: &V, handoff: bool) -> Result<V> {
    let kind = if handoff {
        "handoff"
    } else {
        one(s(&data["kind"]), &["profile", "experience", "project"])?
    };
    let layer = if handoff {
        "session"
    } else {
        one(
            default(
                &data["layer"],
                if kind == "profile" {
                    "personal"
                } else {
                    "project"
                },
            ),
            LAYERS,
        )?
    };
    let expires = if data["expiresAt"].is_null() {
        None
    } else {
        Some(date(&data["expiresAt"])?)
    };
    let content = text(&data["content"], 12000)?
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    Ok(
        json!({"title":line(&data["title"],120)?,"kind":kind,"content":content,
 "visibility":one(default(&data["visibility"],"internal"),TRUST)?,"layer":layer,"expiresAt":expires}),
    )
}
pub fn earlier(a: &V, b: &V) -> V {
    if a.is_null() || (!b.is_null() && s(b) < s(a)) {
        b.clone()
    } else {
        a.clone()
    }
}
pub fn check_version(row: &V, version: &V) -> Result<()> {
    ensure(row["version"] == *version, 409, "记录已变更，请刷新后重试")
}
pub fn view(mut row: V, now: &str) -> V {
    row["expired"] = json!(row["expiresAt"].as_str().is_some_and(|x| x <= now));
    row
}

#[cfg(feature = "local")]
impl Tx<'_> {
    // A newer handoff supersedes the previous task even if the new text is private.
    // Scope and expiration are evaluated before ranking or embeddings.
    pub(super) fn visible(&self, pid: &str, g: &V, id: Option<&str>) -> Result<Vec<V>> {
        let data = if g.is_null() {
            self.rows("SELECT * FROM memories WHERE projectId=? AND (?2 IS NULL OR id=?2) ORDER BY updatedAt DESC,rowid DESC",params![pid,id])?
        } else {
            self.rows("SELECT m.* FROM memories m WHERE
    (projectId=?1 OR (layer IN ('series','personal') AND EXISTS(SELECT 1 FROM shares s WHERE s.target=?1 AND s.memoryId=m.id AND s.version=m.version)))
    AND (?2 IS NULL OR id=?2) AND state IN ('active','handoff')
    AND (expiresAt IS NULL OR expiresAt>?3) AND (?4='internal' OR visibility='external')
    AND (taskId IS NULL OR NOT EXISTS(SELECT 1 FROM memories n WHERE n.projectId=m.projectId AND n.taskId=m.taskId
      AND (n.updatedAt,n.rowid)>(m.updatedAt,m.rowid)))
    ORDER BY updatedAt DESC,rowid DESC",params![pid,id,self.now,s(&g["trust"])])?
        };
        Ok(data.into_iter().map(|r| view(r, &self.now)).collect())
    }
    pub(super) fn read(&self, pid: &str, g: &V, id: &V) -> Result<V> {
        self.visible(pid, g, Some(line(id, 100)?))?
            .pop()
            .ok_or(err(404, "记忆不存在或不可访问"))
    }
    fn record(&self, pid: &str, item: &str, action: &str) -> Result<V> {
        let row = self.read(pid, &V::Null, &json!(item))?;
        let snapshot = project(
            &row,
            &[
                "version",
                "createdAt",
                "updatedAt",
                "kind",
                "state",
                "visibility",
                "title",
                "content",
                "source",
                "expiresAt",
                "layer",
                "taskId",
            ],
        );
        self.exec(
            "INSERT INTO versions VALUES(?,?,?,?)",
            params![item, row["version"].as_i64(), action, snapshot.to_string()],
        )?;
        self.log(pid, action, &V::Null, project(&row, &["id", "version"]))?;
        Ok(row)
    }
    pub(super) fn insert(&self, pid: &str, d: &V, action: &str) -> Result<V> {
        let item = id();
        self.exec("INSERT INTO memories (id,projectId,version,createdAt,updatedAt,kind,state,visibility,title,content,source,expiresAt,layer,taskId)
    VALUES (?,?,1,?,?,?,?,?,?,?,?,?,?,?)",params![item,pid,default(&d["createdAt"],&self.now),default(&d["updatedAt"],&self.now),
    s(&d["kind"]),s(&d["state"]),s(&d["visibility"]),s(&d["title"]),s(&d["content"]),s(&d["source"]),d["expiresAt"].as_str(),s(&d["layer"]),d["taskId"].as_str()])?;
        self.record(pid, &item, action)
    }
    pub(super) fn change(&self, row: &V, patch: &V, action: &str) -> Result<V> {
        let mut n = row.clone();
        n.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        let mid = s(&row["id"]);
        self.exec("UPDATE memories SET version=version+1,updatedAt=?,kind=?,state=?,visibility=?,title=?,content=?,expiresAt=?,layer=?,source=?,taskId=? WHERE id=?",
   params![default(&patch["updatedAt"],&self.now),s(&n["kind"]),s(&n["state"]),s(&n["visibility"]),s(&n["title"]),s(&n["content"]),n["expiresAt"].as_str(),s(&n["layer"]),s(&n["source"]),n["taskId"].as_str(),mid])?;
        self.exec("DELETE FROM shares WHERE memoryId=?", [mid])?;
        self.record(s(&row["projectId"]), mid, action)
    }
    pub(super) fn create(&self, pid: &str, g: &V, op: &str, p: &V) -> Result<V> {
        let hand = op == "handoff.save";
        let mut d = validate(p, hand)?;
        if !g.is_null() {
            d["visibility"] = json!("internal");
        }
        d["state"] = json!(if hand {
            "handoff"
        } else if op == "memory.propose" {
            "pending"
        } else {
            "active"
        });
        d["source"] = if !g.is_null() {
            json!(format!(
                "{} / {} / {}",
                s(&g["agent"]),
                s(&g["model"]),
                s(&g["channel"])
            ))
        } else if !p["savedFromCodex"].is_null() {
            json!(format!(
                "用户保存 · Codex / {}",
                one(s(&p["savedFromCodex"]), &MODELS)?
            ))
        } else {
            json!("手动录入")
        };
        if hand {
            d["taskId"] = if !p["taskId"].is_null() {
                let task = line(&p["taskId"], 150)?;
                ensure(
                    self.visible(pid, g, None)?
                        .iter()
                        .any(|i| i["kind"] == "handoff" && i["taskId"] == task),
                    403,
                    "原交接不可读取",
                )?;
                json!(task)
            } else if !g.is_null() && p["newTask"] != true {
                json!(format!("legacy:{}", s(&d["title"])))
            } else {
                json!(id())
            };
            if d["expiresAt"].is_null() {
                d["expiresAt"] = json!(time(self.ts + TimeDelta::days(7)))
            }
        }
        check_expiry(self.ts, &d)?;
        let row = self.insert(pid, &d, "创建")?;
        if g.is_null() {
            return Ok(row);
        }
        self.log(pid, op, g, project(&row, &["id"]))?;
        Ok(project(
            &row,
            &["id", "state", "version", "expiresAt", "taskId"],
        ))
    }
    pub(super) fn edit(&self, pid: &str, uid: &str, op: &str, p: &V) -> Result<V> {
        let row = self.read(pid, &V::Null, &p["id"])?;
        let mid = s(&row["id"]);
        if op == "memory.history" {
            return Ok(json!(transfer::history(self.db, mid)?));
        }
        if op == "memory.inspect" {
            return self.inspect(pid, &row);
        }
        check_version(&row, &p["version"])?;
        let active = |r: &V| r["state"] == "active" && r["expired"] == false;
        match op {
            "memory.forget" => {
                self.exec("DELETE FROM memories WHERE id=?", [mid])?;
                self.log(pid, op, &V::Null, json!({"id":mid}))?;
                Ok(json!({"forgotten":true}))
            }
            "memory.share" => {
                ensure(
                    active(&row) && matches!(s(&row["layer"]), "personal" | "series"),
                    409,
                    "仅可共享当前有效的系列或个人记忆",
                )?;
                let targets = p["targets"]
                    .as_array()
                    .filter(|a| a.len() <= 200)
                    .ok_or(err(400, "请选择目标项目"))?;
                self.exec("DELETE FROM shares WHERE memoryId=?", [mid])?;
                let mut count = 0;
                for target in targets {
                    let to = line(target, 100)?;
                    ensure(
                        to != pid && self.owns(uid, to)?,
                        403,
                        "共享目标不属于当前用户",
                    )?;
                    count += self.exec(
                        "INSERT OR IGNORE INTO shares VALUES(?,?,?)",
                        params![mid, to, row["version"].as_i64()],
                    )?;
                }
                let out = json!({"count":count});
                self.log(pid, op, &V::Null, out.clone())?;
                Ok(out)
            }
            "memory.confirm" => {
                ensure(
                    row["state"] == "pending" && row["expired"] == false,
                    409,
                    "仅未过期的候选可以确认",
                )?;
                self.change(&row, &json!({"state":"active"}), "用户确认")
            }
            "memory.replace" | "memory.merge" => {
                let other = self.read(pid, &V::Null, &p["otherId"])?;
                check_version(&other, &p["otherVersion"])?;
                let mut patch = json!({"visibility":if row["visibility"]=="internal"||other["visibility"]=="internal"{"internal"}else{"external"},
       "expiresAt":earlier(&row["expiresAt"],&other["expiresAt"])});
                if op == "memory.replace" {
                    ensure(
                        row["state"] == "pending" && row["expired"] == false && active(&other),
                        409,
                        "请重新核对候选与原记录",
                    )?;
                    patch["content"] = row["content"].clone();
                    self.change(&row, &json!({"state":"superseded"}), "已采纳到现有记忆")?;
                    return self.change(&other, &patch, "采纳候选");
                }
                ensure(
                    active(&row) && active(&other) && row["id"] != other["id"],
                    400,
                    "只能合并两条有效的长期记忆",
                )?;
                patch["content"] = json!(format!(
                    "{}\n\n{}",
                    s(&row["content"]),
                    s(&other["content"])
                ));
                text(&patch["content"], 12000)?;
                self.change(&other, &json!({"state":"superseded"}), "已并入其他记忆")?;
                self.change(&row, &patch, "合并")
            }
            "memory.update" | "memory.restore" => {
                ensure(row["state"] != "superseded", 409, "已合并的来源记录只读")?;
                let mut data = row.clone();
                let restore = op == "memory.restore";
                if restore {
                    let old = transfer::history(self.db, mid)?
                        .into_iter()
                        .find(|v| v["version"] == p["targetVersion"])
                        .ok_or(err(404, "版本不存在"))?;
                    for k in ["title", "content", "kind"] {
                        data[k] = old[k].clone()
                    }
                    if old["visibility"] == "internal" {
                        data["visibility"] = json!("internal")
                    }
                } else {
                    data.as_object_mut()
                        .unwrap()
                        .extend(p.as_object().unwrap().clone())
                }
                let patch = validate(&data, row["kind"] == "handoff")?;
                check_expiry(self.ts, &patch)?;
                self.change(&row, &patch, if restore { "恢复版本" } else { "编辑" })
            }
            _ => Err(err(404, "操作不存在")),
        }
    }
}

pub fn check_expiry(ts: DateTime<Utc>, d: &V) -> Result<()> {
    if d["kind"] == "handoff" {
        ensure(
            d["expiresAt"]
                .as_str()
                .is_some_and(|v| v <= time(ts + TimeDelta::days(30)).as_str()),
            400,
            "交接须设定 30 天内的有效期",
        )?;
    }
    ensure(
        d["expiresAt"]
            .as_str()
            .is_none_or(|v| v > time(ts).as_str()),
        400,
        "到期时间应晚于当前时间",
    )
}

pub fn matches_view(row: &V, p: &V) -> bool {
    let archived = row["expired"] == true || row["state"] == "superseded";
    (p["kind"].is_null() || row["kind"] == p["kind"])
        && match s(&p["view"]) {
            "active" => !archived && row["state"] != "pending",
            "pending" => !archived && row["state"] == "pending",
            "archive" => archived,
            _ => true,
        }
}
