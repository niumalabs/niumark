use super::*;
use regex::Regex;
use std::{path::PathBuf, sync::LazyLock};
use unicode_normalization::UnicodeNormalization;

pub fn canonical(v: &V) -> Result<PathBuf> {
    let input = Path::new(line(v, 2048)?);
    ensure(input.is_absolute(), 400, "请填写本机项目的绝对目录")?;
    let path = input
        .canonicalize()
        .map_err(|_| err(400, "项目目录不存在或无法访问"))?;
    ensure(
        path.is_dir() && path.parent().is_some(),
        400,
        "请选择具体的项目目录",
    )?;
    Ok(path)
}
fn norm(s: &str) -> String {
    s.nfkc()
        .filter(|c| !c.is_whitespace() && !"，。,.！!；;：:、*".contains(*c))
        .collect::<String>()
        .to_lowercase()
}
pub fn compare(rows: &[V], item: &V) -> V {
    let similar: Vec<_> = rows
        .iter()
        .filter(|r| matches!(s(&r["state"]), "active" | "pending") && r["expired"] == false)
        .collect();
    let title = norm(s(&item["title"]));
    let content = norm(s(&item["content"]));
    let duplicate = similar
        .iter()
        .find(|r| norm(s(&r["content"])) == content)
        .map(|r| s(&r["id"]));
    let conflicts = similar
        .iter()
        .filter(|r| norm(s(&r["title"])) == title && r["id"].as_str() != duplicate)
        .map(|r| project(r, &["id", "version", "title", "content"]))
        .collect::<Vec<_>>();
    json!({"duplicate":duplicate,"conflicts":conflicts})
}
static SECRET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)密钥|令牌|密码|api.?key|password|bearer\s|sk-[a-z0-9]|nm_|owner_").unwrap()
});
fn matches_any(s: &str, list: &str) -> bool {
    list.split('|').any(|v| s.contains(v))
}
pub fn extract(input: &str) -> Vec<V> {
    let mut items = Vec::new();
    for part in input.split_inclusive(['\n', '。', '！', '？', '；']) {
        let content = part
            .trim()
            .trim_start_matches(['#', '>', '*', '•', '-'])
            .trim();
        if !(5..=1200).contains(&content.chars().count()) || SECRET.is_match(content) {
            continue;
        }
        let kind = if matches_any(content, "偏好|习惯|喜欢|写作风格|我希望|以后都|默认使用")
        {
            "profile"
        } else if matches_any(content, "解决方法|修复|经验|排查|最佳实践|根因|解决方案")
        {
            "experience"
        } else if matches_any(
            content,
            "已决定|确定|决定|决策|结论|采用|要求|约定|必须|控制在|不得|优先|已完成|下一步|待补|已确认",
        ) {
            "project"
        } else {
            continue;
        };
        let title = content
            .split(['：', ':', '，', '。', '；', '、'])
            .next()
            .filter(|t| !t.is_empty())
            .unwrap_or("项目记录")
            .chars()
            .take(36)
            .collect::<String>();
        let layer = if kind == "profile" {
            "personal"
        } else if matches_any(content, "已完成|下一步|待补") {
            "task"
        } else {
            "project"
        };
        items.push(json!({"kind":kind,"layer":layer,"title":title,"content":content}));
        if items.len() == 12 {
            break;
        }
    }
    items
}
#[cfg(feature = "local")]
impl Tx<'_> {
    pub(super) fn resolve(&self, uid: &str, cwd: &V) -> Result<V> {
        for dir in canonical(cwd)?.ancestors() {
            let hit = self.get(
                "SELECT path,projectId FROM roots WHERE userId=? AND path=?",
                [uid, &dir.to_string_lossy()],
            )?;
            if !hit.is_null() {
                return Ok(hit);
            }
            if dir.join(".git").exists() {
                break;
            }
        }
        Ok(V::Null)
    }
    pub(super) fn inspect(&self, pid: &str, row: &V) -> Result<V> {
        let mut data = self.visible(pid, &V::Null, None)?;
        data.retain(|v| v["id"] != row["id"]);
        let mut out = compare(&data, row);
        out["related"] = json!(search::related(&data, row));
        out["targets"] = json!(
            self.rows(
                "SELECT target FROM shares WHERE memoryId=? AND version=?",
                params![s(&row["id"]), row["version"].as_i64()]
            )?
            .iter()
            .map(|r| &r["target"])
            .collect::<Vec<_>>()
        );
        Ok(out)
    }
    fn automation(&self, pid: &str) -> Result<bool> {
        Ok(self.get("SELECT extract FROM settings WHERE projectId=?", [pid])?["extract"] == 1)
    }
    pub(super) fn manage(&self, pid: &str, uid: &str, op: &str, p: &V) -> Result<V> {
        let mut detail = json!({});
        let result = match op {
            "project.settings" => {
                let roots = self.rows("SELECT path FROM roots WHERE projectId=?", [pid])?;
                let incoming=self.rows("SELECT m.id,m.title,m.content,m.kind,m.layer,m.visibility,m.version,p.name FROM shares s JOIN memories m ON m.id=s.memoryId JOIN projects p ON m.projectId=p.id WHERE s.target=? AND s.version=m.version AND m.state='active' AND (m.expiresAt IS NULL OR m.expiresAt>?)",[pid,&self.now])?;
                let connections=self.rows("SELECT c.* FROM connections c JOIN grants g ON c.grantId=g.id WHERE g.projectId=? AND g.revokedAt IS NULL AND (g.expiresAt IS NULL OR g.expiresAt>?)",[pid,&self.now])?;
                let files = self
                    .backups
                    .map(|b| b.list(pid))
                    .transpose()?
                    .unwrap_or_default();
                return Ok(
                    json!({"roots":roots.iter().map(|r|&r["path"]).collect::<Vec<_>>(),"extract":self.automation(pid)?,"incoming":incoming,"connections":connections,"encrypted":self.backups.is_some(),"files":files,"backupIssue":self.backup_issue}),
                );
            }
            "project.map" => {
                let path = canonical(&p["path"])?.to_string_lossy().into_owned();
                ensure(
                    self.exec(
                        "INSERT OR IGNORE INTO roots VALUES(?,?,?)",
                        [uid, &path, pid],
                    )? == 1,
                    409,
                    "目录已绑定，请先解除原绑定",
                )?;
                json!({"path":path})
            }
            "project.unmap" => {
                ensure(
                    self.exec(
                        "DELETE FROM roots WHERE projectId=? AND path=?",
                        [pid, line(&p["path"], 2048)?],
                    )? == 1,
                    404,
                    "未找到绑定",
                )?;
                json!({"removed":true})
            }
            "project.automation" => {
                let on = p["extract"].as_bool().ok_or(err(400, "缺少开关状态"))?;
                self.exec(
                    "INSERT OR REPLACE INTO settings VALUES(?,?)",
                    params![pid, on],
                )?;
                detail = json!({"enabled":on});
                json!({"extract":on})
            }
            "memory.extract" => {
                let auto = p["auto"] == true;
                if auto && !self.automation(pid)? {
                    return Ok(json!({"created":[],"skipped":0}));
                }
                let mut rows = self.visible(pid, &V::Null, None)?;
                let mut created = Vec::new();
                let mut skipped = 0;
                for item in extract(text(&p["text"], 200000)?) {
                    let found = compare(&rows, &item);
                    if !found["duplicate"].is_null() {
                        skipped += 1;
                        continue;
                    }
                    let mut d = memory::validate(&item, false)?;
                    d["source"] = json!(if auto {
                        "Codex · 本地自动提炼"
                    } else {
                        "本地提炼"
                    });
                    d["state"] = json!("pending");
                    let row = self.insert(pid, &d, "创建")?;
                    created.push(json!({"id":row["id"],"conflicts":found["conflicts"].as_array().unwrap().len()}));
                    rows.push(row)
                }
                detail = json!({"count":created.len()});
                json!({"created":created,"skipped":skipped})
            }
            "audit.list" => {
                let mut data=self.rows("SELECT a.*,g.agent,g.channel,g.model FROM audit a LEFT JOIN grants g ON a.grantId=g.id WHERE a.projectId=? ORDER BY seq DESC LIMIT 200",[pid])?;
                for row in &mut data {
                    let mut d: V = serde_json::from_str(s(&row["detail"]))?;
                    if let Some(items) = d["items"].as_array_mut() {
                        for item in items {
                            let m=self.get("SELECT title FROM memories m WHERE m.id=?1 AND m.version=?2 AND (m.projectId=?3 OR ((m.expiresAt IS NULL OR m.expiresAt>?4) AND EXISTS(SELECT 1 FROM shares WHERE memoryId=m.id AND version=m.version AND target=?3)))",params![s(&item["id"]),item["version"].as_i64(),pid,self.now])?;
                            item["title"] = json!(default(&m["title"], "已变更或不可用"));
                        }
                    }
                    row["detail"] = d;
                }
                return Ok(V::Array(data));
            }
            _ => return Err(err(404, "操作不存在")),
        };
        self.log(pid, op, &V::Null, detail)?;
        Ok(result)
    }
}
