use super::*;
#[cfg(feature = "local")]
pub(super) fn history(db: &Connection, mid: &str) -> Result<Vec<V>> {
    rows(
        db,
        "SELECT action,snapshot FROM versions WHERE memoryId=? ORDER BY version",
        [mid],
    )?
    .iter()
    .map(|r| {
        let mut v: V = serde_json::from_str(s(&r["snapshot"]))?;
        ensure(v.is_object(), 400, "无效历史")?;
        v["action"] = r["action"].clone();
        if v["layer"].is_null() {
            v["layer"] = json!(match s(&v["kind"]) {
                "profile" => "personal",
                "handoff" => "session",
                _ => "project",
            })
        }
        if v.get("taskId").is_none() {
            v["taskId"] = if v["kind"] == "handoff" {
                json!(format!("legacy:{}", s(&v["title"])))
            } else {
                V::Null
            }
        }
        Ok(v)
    })
    .collect()
}
#[cfg(feature = "local")]
pub(super) fn export(db: &Connection, pid: &str, at: &str) -> Result<V> {
    let records = rows(
        db,
        "SELECT id FROM memories WHERE projectId=? ORDER BY rowid",
        [pid],
    )?
    .iter()
    .map(|r| history(db, s(&r["id"])))
    .collect::<Result<Vec<_>>>()?;
    Ok(json!({"format":"niumark/1","exportedAt":at,"records":records}))
}
const NAMES: [(&str, &str); 3] = [
    ("profile", "个人画像"),
    ("project", "项目记忆"),
    ("experience", "经验记忆"),
];
pub fn markdown(data: Vec<V>) -> V {
    let mut md = String::from("# NiuMark\n");
    for row in data
        .iter()
        .filter(|v| v["state"] == "active" && v["expired"] == false)
    {
        let kind = NAMES
            .iter()
            .find(|(key, _)| row["kind"] == *key)
            .map(|t| t.1)
            .unwrap_or("项目记忆");
        md += &format!(
            "\n## {}\n类型：{kind}\n有效期：{}\n\n> {}\n",
            s(&row["title"]),
            default(&row["expiresAt"], "长期"),
            s(&row["content"]).replace('\n', "\n> ")
        );
    }
    json!({"markdown":md})
}
pub fn parse_md(v: &V) -> Result<Vec<V>> {
    let normalized = text(v, 8_000_000)?
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let (head, body) = normalized.split_once('\n').unwrap_or((&normalized, ""));
    if !matches!(head, "# NiuMark" | "# niuMark") {
        return Ok(vec![
            json!({"title":head.trim_start_matches('#').trim(),"content":if body.trim().is_empty(){head}else{body},"kind":"project"}),
        ]);
    }
    let mut out = Vec::new();
    for block in normalized.split("\n## ").skip(1) {
        let mut lines = block.trim_end().lines();
        let title = lines.next().unwrap_or("");
        let label = lines
            .next()
            .unwrap_or("")
            .strip_prefix("类型：")
            .unwrap_or("");
        let kind = NAMES
            .iter()
            .find(|t| t.1 == label)
            .ok_or(err(400, "类型无效"))?
            .0;
        let until = lines
            .next()
            .and_then(|l| l.strip_prefix("有效期："))
            .ok_or(err(400, "有效期无效"))?;
        ensure(lines.next() == Some(""), 400, "Markdown 格式不正确")?;
        let content = lines
            .map(|l| l.strip_prefix("> ").ok_or(err(400, "引用格式无效")))
            .collect::<Result<Vec<_>>>()?
            .join("\n");
        out.push(json!({"title":title,"kind":kind,"content":content,"expiresAt":(until!="长期").then_some(until)}));
    }
    ensure(!out.is_empty(), 400, "文件中没有可导入的记忆")?;
    Ok(out)
}

#[cfg(feature = "local")]
impl Tx<'_> {
    pub(super) fn new_project(&self, uid: &str, op: &str, p: &V, local: Option<V>) -> Result<V> {
        let name = line(&p["name"], 64)?;
        let pid = id();
        ensure(
            self.exec(
                "INSERT OR IGNORE INTO projects VALUES(?,?,?)",
                [&pid, uid, name],
            )? == 1,
            409,
            "项目名称已存在",
        )?;
        if op != "project.create" {
            let backup = match local {
                Some(v) => v,
                None if op == "backup.import" => vault::unseal(
                    &STANDARD
                        .decode(text(&p["data"], 32_000_000)?)
                        .map_err(|_| err(400, "备份损坏"))?,
                    s(&p["password"]),
                )?,
                _ => p["backup"].clone(),
            };
            ensure(backup["format"] == "niumark/1", 400, "备份格式无效")?;
            for versions in backup["records"].as_array().ok_or(err(400, "无效备份"))? {
                let mut row = V::Null;
                for (i, h) in versions
                    .as_array()
                    .filter(|a| !a.is_empty())
                    .ok_or(err(400, "缺少版本历史"))?
                    .iter()
                    .enumerate()
                {
                    let d = restore_entry(i, h)?;
                    let action = line(&h["action"], 60)?;
                    row = if i == 0 {
                        self.insert(&pid, &d, action)?
                    } else {
                        self.change(&row, &d, action)?
                    };
                }
            }
        }
        self.log(&pid, op, &V::Null, json!({}))?;
        Ok(json!({"id":pid,"name":name}))
    }
    pub(super) fn transfer(&self, pid: &str, uid: &str, op: &str, p: &V) -> Result<V> {
        let backup = || export(self.db, pid, &self.now);
        match op {
            "project.export" => match s(&p["format"]) {
                "markdown" => Ok(markdown(self.visible(pid, &V::Null, None)?)),
                "json" => backup(),
                _ => Err(err(400, "请选择导出格式")),
            },
            "memory.import" => {
                let entries = parse_md(&p["markdown"])?;
                for v in &entries {
                    let mut d = memory::validate(v, false)?;
                    d["state"] = json!("pending");
                    d["source"] = json!("Markdown 导入");
                    self.insert(pid, &d, "创建")?;
                }
                Ok(json!({"count":entries.len()}))
            }
            "backup.export" => {
                Ok(json!({"data":STANDARD.encode(vault::seal(&backup()?,s(&p["password"]))?)}))
            }
            _ => {
                let backups = self.backups.ok_or(err(403, "请打开正式工作区"))?;
                if op == "backup.create" {
                    let out = backups.create(pid, &backup()?)?;
                    self.log(pid, op, &V::Null, json!({}))?;
                    Ok(out)
                } else {
                    self.new_project(uid, op, p, Some(backups.read(pid, s(&p["file"]))?))
                }
            }
        }
    }
}

pub fn restore_entry(i: usize, h: &V) -> Result<V> {
    let state = one(
        s(&h["state"]),
        &["active", "pending", "handoff", "superseded"],
    )?;
    let hand = state == "handoff";
    ensure(
        h["version"] == i + 1 && hand == (h["kind"] == "handoff"),
        400,
        "版本或交接无效",
    )?;
    let mut d = memory::validate(h, hand)?;
    d["state"] = json!(state);
    d["source"] = json!(line(&h["source"], 250)?);
    d["updatedAt"] = json!(date(&h["updatedAt"])?);
    d["createdAt"] = json!(date(&h["createdAt"])?);
    if hand {
        ensure(!d["expiresAt"].is_null(), 400, "交接缺少有效期")?;
        d["taskId"] = if h["taskId"].is_null() {
            json!(format!("legacy:{}", s(&h["title"])))
        } else {
            json!(line(&h["taskId"], 150)?)
        };
    }
    Ok(d)
}
