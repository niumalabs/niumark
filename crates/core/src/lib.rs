#[cfg(feature = "local")]
use base64::engine::general_purpose::STANDARD;
#[cfg(feature = "local")]
mod api;
#[cfg(feature = "local")]
mod hooks;
pub mod knowledge;
pub mod memory;
pub mod products;
pub mod search;
pub mod transfer;
pub mod vault;

use aes_gcm::aead::{OsRng, rand_core::RngCore};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, SecondsFormat, TimeDelta, Utc};
#[cfg(feature = "local")]
pub use hooks::{configure_hooks, quote};
#[cfg(feature = "local")]
use rusqlite::{Connection, Params, TransactionBehavior, params};
use serde_json::{Value as V, json};
#[cfg(feature = "local")]
use sha2::{Digest, Sha256};
use std::fmt;
use std::path::Path;
#[cfg(feature = "local")]
use uuid::Uuid;
#[cfg(feature = "local")]
pub use vault::{master_key, migrate};

pub const MODELS: [&str; 2] = ["gpt-6.3-astra", "gpt-6.2-astra"];
pub type Result<T> = std::result::Result<T, Error>;
#[derive(Debug)]
pub struct Error {
    pub status: u16,
    pub message: String,
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}
pub fn err(status: u16, s: &str) -> Error {
    Error {
        status,
        message: s.to_owned(),
    }
}
#[cfg(feature = "local")]
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        #[cfg(debug_assertions)]
        eprintln!("SQL error: {e}");
        let _ = e;
        err(500, "工作区读写失败，请检查数据库与磁盘空间")
    }
}
impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        err(400, "JSON 格式不正确")
    }
}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        err(500, "无法访问文件，请检查路径和权限")
    }
}
fn ensure(ok: bool, status: u16, s: &str) -> Result<()> {
    if ok { Ok(()) } else { Err(err(status, s)) }
}
#[cfg(feature = "local")]
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    OsRng.fill_bytes(&mut b);
    b
}
pub fn token(prefix: &str) -> String {
    format!("{prefix}_{}", URL_SAFE_NO_PAD.encode(random::<32>()))
}
#[cfg(feature = "local")]
fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
pub fn time(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub fn date(v: &V) -> Result<String> {
    DateTime::parse_from_rfc3339(s(v))
        .map(|d| time(d.to_utc()))
        .map_err(|_| err(400, "日期或时区无效"))
}
pub fn s(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
pub fn default<'a>(v: &'a V, fallback: &'a str) -> &'a str {
    if v.is_null() { fallback } else { s(v) }
}
pub fn text(v: &V, max: usize) -> Result<&str> {
    let t = s(v).trim();
    ensure(
        !t.is_empty() && !t.contains('\0') && t.chars().count() <= max,
        400,
        &format!("请填写 1 至 {max} 个字符"),
    )?;
    Ok(t)
}
pub fn line(v: &V, max: usize) -> Result<&str> {
    let t = text(v, max)?;
    ensure(!t.contains(['\r', '\n']), 400, "此字段不能换行")?;
    Ok(t)
}
fn one<'a>(v: &'a str, choices: &[&str]) -> Result<&'a str> {
    ensure(choices.contains(&v), 400, "选项无效")?;
    Ok(v)
}
pub fn limit(v: &V, initial: usize, max: usize) -> Result<usize> {
    if v.is_null() {
        return Ok(initial);
    }
    v.as_u64()
        .filter(|n| *n > 0 && *n <= max as u64)
        .map(|n| n as usize)
        .ok_or(err(400, "数量超出范围"))
}
#[cfg(feature = "local")]
fn rows(db: &Connection, sql: &str, args: impl Params) -> Result<Vec<V>> {
    use rusqlite::types::ValueRef;
    let mut st = db.prepare_cached(sql)?;
    let keys: Vec<_> = st.column_names().iter().map(|k| k.to_string()).collect();
    let mut iter = st.query(args)?;
    let mut result = Vec::new();
    while let Some(row) = iter.next()? {
        let mut data = serde_json::Map::new();
        for (i, key) in keys.iter().enumerate() {
            let val = match row.get_ref(i)? {
                ValueRef::Null => V::Null,
                ValueRef::Integer(n) => json!(n),
                ValueRef::Real(n) => json!(n),
                ValueRef::Text(t) => {
                    json!(std::str::from_utf8(t).map_err(|_| err(500, "无效字符"))?)
                }
                _ => return Err(err(500, "不支持的字段")),
            };
            data.insert(key.to_string(), val);
        }
        result.push(V::Object(data))
    }
    Ok(result)
}
#[cfg(feature = "local")]
fn first(db: &Connection, sql: &str, args: impl Params) -> Result<V> {
    Ok(rows(db, sql, args)?.into_iter().next().unwrap_or_default())
}
pub fn project(v: &V, keys: &[&str]) -> V {
    V::Object(
        keys.iter()
            .filter(|k| v.get(**k).is_some())
            .map(|k| ((*k).into(), v[*k].clone()))
            .collect(),
    )
}

#[cfg(feature = "local")]
pub struct Library {
    db: Connection,
    backups: Option<vault::Backups>,
    backup_issue: bool,
}
#[cfg(feature = "local")]
struct Tx<'a> {
    db: &'a Connection,
    now: String,
    ts: DateTime<Utc>,
    backups: Option<&'a vault::Backups>,
    backup_issue: bool,
}
#[cfg(feature = "local")]
impl Library {
    pub fn ephemeral() -> Result<Self> {
        Self::init(Connection::open_in_memory()?, None)
    }
    pub fn open(dir: &Path, secret: &str) -> Result<Self> {
        let db = vault::connect(dir, secret)?;
        Self::init(db, Some(vault::Backups::new(dir, secret)?))
    }
    fn init(db: Connection, backups: Option<vault::Backups>) -> Result<Self> {
        let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        ensure(version <= 1, 409, "工作区版本较新，请使用相应版本的知微")?;
        db.execute_batch(include_str!("schema.sql"))?;
        let tx = db.unchecked_transaction()?;
        if first(
            &tx,
            "SELECT 1 FROM pragma_table_info('memories') WHERE name='layer'",
            [],
        )?
        .is_null()
        {
            tx.execute_batch(
                "ALTER TABLE memories ADD COLUMN layer TEXT NOT NULL DEFAULT 'project';
     ALTER TABLE memories ADD COLUMN taskId TEXT;
     UPDATE memories SET layer='personal' WHERE kind='profile';
     UPDATE memories SET layer='session',taskId='legacy:'||title WHERE kind='handoff';",
            )?;
        }
        tx.execute_batch("CREATE INDEX IF NOT EXISTS task_latest ON memories(projectId,taskId,updatedAt DESC); PRAGMA user_version=1;")?;
        tx.commit()?;
        Ok(Self {
            db,
            backups,
            backup_issue: false,
        })
    }
    pub fn owner(&self, name: &str) -> Result<String> {
        let now = Utc::now();
        let name = name.trim();
        ensure(
            !name.is_empty() && name.chars().count() <= 60,
            400,
            "用户名称无效",
        )?;
        self.db
            .execute("DELETE FROM sessions WHERE expiresAt<=?", [time(now)])?;
        self.db.execute(
            "INSERT OR IGNORE INTO users VALUES(?,?)",
            params![id(), name],
        )?;
        let key = token("owner");
        self.db.execute(
            "INSERT INTO sessions SELECT ?,id,? FROM users WHERE name=?",
            params![digest(&key), time(now + TimeDelta::hours(12)), name],
        )?;
        Ok(key)
    }
    pub fn call(&mut self, key: &str, op: &str, p: &V) -> Result<V> {
        self.run(key, op, p, |tx, hash| tx.dispatch(hash, op, p))
    }
    fn run(
        &mut self,
        key: &str,
        op: &str,
        p: &V,
        action: impl FnOnce(&Tx, &str) -> Result<V>,
    ) -> Result<V> {
        ensure(p.is_object(), 400, "需要 JSON 对象")?;
        ensure(!key.is_empty() && key.len() < 200, 401, "请使用有效凭据")?;
        let hash = digest(key);
        let t = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let ts = Utc::now();
        let tx = Tx {
            db: &t,
            now: time(ts),
            ts,
            backups: self.backups.as_ref(),
            backup_issue: self.backup_issue,
        };
        match action(&tx, &hash) {
            Ok(value) => {
                t.commit()?;
                Ok(value)
            }
            Err(e) => {
                t.rollback()?;
                if matches!(e.status, 401 | 403 | 409) {
                    let row = first(
                        &self.db,
                        "SELECT projectId,id FROM grants WHERE keyHash=? UNION ALL SELECT p.id,NULL FROM projects p JOIN sessions o ON p.userId=o.userId WHERE o.hash=? AND p.id=?",
                        params![hash, hash, s(&p["projectId"])],
                    )?;
                    if !row.is_null() {
                        let method = if op.len() <= 50
                            && op.bytes().all(|b| b.is_ascii_lowercase() || b == b'.')
                        {
                            op
                        } else {
                            "unknown"
                        };
                        audit(
                            &self.db,
                            s(&row["projectId"]),
                            &time(ts),
                            "denied",
                            row["id"].as_str(),
                            json!({"method":method,"status":e.status}),
                        )?;
                    }
                }
                Err(e)
            }
        }
    }
}
#[cfg(feature = "local")]
fn audit(
    db: &Connection,
    pid: &str,
    at: &str,
    event: &str,
    gid: Option<&str>,
    details: V,
) -> Result<()> {
    db.execute(
        "INSERT INTO audit(projectId,at,event,grantId,detail) VALUES(?,?,?,?,?)",
        params![pid, at, event, gid, details.to_string()],
    )?;
    db.execute("DELETE FROM audit WHERE projectId=? AND seq <= (SELECT seq FROM audit WHERE projectId=? ORDER BY seq DESC LIMIT 1 OFFSET 2000)",[pid,pid])?;
    Ok(())
}
#[cfg(feature = "local")]
impl Tx<'_> {
    fn log(&self, pid: &str, op: &str, g: &V, detail: V) -> Result<()> {
        audit(self.db, pid, &self.now, op, g["id"].as_str(), detail)
    }
    fn get(&self, sql: &str, args: impl Params) -> Result<V> {
        first(self.db, sql, args)
    }
    fn rows(&self, sql: &str, args: impl Params) -> Result<Vec<V>> {
        rows(self.db, sql, args)
    }
    fn exec(&self, sql: &str, args: impl Params) -> Result<usize> {
        Ok(self.db.execute(sql, args)?)
    }
}

#[cfg(feature = "local")]
#[cfg(test)]
mod tests;
