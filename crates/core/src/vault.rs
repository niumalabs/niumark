use super::*;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use scrypt::{Params as Kdf, scrypt};
#[cfg(feature = "local")]
use std::{fs, io::Write, path::PathBuf};
#[cfg(feature = "local")]
use tempfile::NamedTempFile;
use zeroize::Zeroizing;
const MARKER: &[u8] = b"NiuMark1";
#[cfg(feature = "local")]
const FILE: &str = "niumark.sqlite";

#[cfg(feature = "local")]
pub fn master_key(dir: &Path) -> Result<Zeroizing<String>> {
    if let Ok(pass) = std::env::var("NIUMARK_PASSPHRASE") {
        check_password(&pass)?;
        return Ok(Zeroizing::new(pass));
    }
    #[cfg(target_os = "macos")]
    {
        use security_framework::passwords::{get_generic_password, set_generic_password};
        let service = "NiuMark.workspace";
        let account = digest(&dir.canonicalize()?.to_string_lossy());
        let denied = err(403, "钥匙串不可用，无法解锁原工作区");
        match get_generic_password(service, &account) {
            Ok(bytes) => Ok(Zeroizing::new(
                String::from_utf8(bytes).map_err(|_| denied)?,
            )),
            Err(e)
                if e.code() == -25300
                    && !dir.join(FILE).exists()
                    && !dir.join("backups").exists() =>
            {
                let key = Zeroizing::new(token("vault"));
                set_generic_password(service, &account, key.as_bytes())
                    .map_err(|_| err(403, "无法保存钥匙串密钥"))?;
                ensure(
                    get_generic_password(service, &account).map_err(|_| denied)? == key.as_bytes(),
                    403,
                    "无法复核钥匙串密钥",
                )?;
                Ok(key)
            }
            _ => Err(denied),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = dir;
        Err(err(403, "请配置 NIUMARK_PASSPHRASE"))
    }
}
fn check_password(p: &str) -> Result<()> {
    ensure(
        (12..=512).contains(&p.chars().count()) && !p.contains('\0'),
        400,
        "口令应为 12 至 512 个字符",
    )
}
#[cfg(feature = "local")]
fn keyed(file: &Path, secret: &str) -> Result<Connection> {
    check_password(secret)?;
    let conn = Connection::open(file)?;
    conn.pragma_update(None, "key", secret)?;
    let version: String = conn.pragma_query_value(None, "cipher_version", |r| r.get(0))?;
    ensure(!version.is_empty(), 500, "缺少 SQLCipher，拒绝明文启动")?;
    conn.execute_batch(
        "PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF; SELECT count(*) FROM sqlite_master;",
    )
    .map_err(|_| err(403, "无法打开加密工作区，请检查密钥或先迁移旧库"))?;
    Ok(conn)
}
#[cfg(feature = "local")]
pub(super) fn connect(dir: &Path, secret: &str) -> Result<Connection> {
    fs::create_dir_all(dir)?;
    keyed(&dir.join(FILE), secret)
}
// Copy six known tables only. Never execute DDL or triggers from an imported database.
#[cfg(feature = "local")]
pub fn migrate(file: &Path, dir: &Path, secret: &str) -> Result<()> {
    let target = dir.join(FILE);
    ensure(!target.exists(), 409, "禁止覆盖已有工作区")?;
    fs::create_dir_all(dir)?;
    let mut old = Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    old.execute_batch("PRAGMA trusted_schema=OFF")?;
    let snapshot = old.transaction()?;
    verify(&snapshot)?;
    ensure(
        first(
            &snapshot,
            "SELECT 1 FROM pragma_table_info('memories') WHERE name='layer'",
            [],
        )?
        .is_null(),
        400,
        "仅支持 0.1 旧库迁移",
    )?;
    let tmp = NamedTempFile::new_in(dir)?;
    {
        let mut db = keyed(tmp.path(), secret)?;
        db.execute_batch(include_str!("schema.sql"))?;
        db.execute_batch("PRAGMA journal_mode=DELETE")?;
        let tx = db.transaction()?;
        for table in [
            "users", "projects", "grants", "memories", "versions", "loads",
        ] {
            let cols = tx
                .prepare(&format!("SELECT * FROM {table} LIMIT 0"))?
                .column_names()
                .join(",");
            let mut select =
                snapshot.prepare(&format!("SELECT {cols} FROM {table} ORDER BY rowid"))?;
            let n = select.column_count();
            let vars = vec!["?"; n].join(",");
            let mut insert = tx.prepare(&format!("INSERT INTO {table}({cols}) VALUES({vars})"))?;
            let mut iter = select.query([])?;
            while let Some(row) = iter.next()? {
                let values = (0..n)
                    .map(|i| row.get::<_, rusqlite::types::Value>(i))
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                insert.execute(rusqlite::params_from_iter(values))?;
            }
        }
        tx.commit()?;
        verify(&db)?;
    }
    snapshot.commit()?;
    tmp.persist_noclobber(target)
        .map_err(|_| err(409, "无法安装迁移副本，禁止覆盖"))?;
    Ok(())
}
#[cfg(feature = "local")]
fn verify(db: &Connection) -> Result<()> {
    ensure(
        db.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok"
            && first(db, "PRAGMA foreign_key_check", [])?.is_null(),
        400,
        "数据库完整性检查失败",
    )
}
/// Validate an offline copy with the original workspace key. Only a temporary
/// duplicate is opened, so WAL recovery cannot modify the supplied archive.
#[cfg(feature = "local")]
pub fn verify_copy(original: &Path, copy: &Path) -> Result<()> {
    ensure(
        original.join(FILE).is_file()
            && copy.join(FILE).is_file()
            && original.canonicalize()? != copy.canonicalize()?,
        400,
        "请选择独立的离线工作区备份",
    )?;
    let key = master_key(original)?;
    let scratch = tempfile::tempdir()?;
    for suffix in ["", "-wal", "-journal"] {
        let name = format!("{FILE}{suffix}");
        let source = copy.join(&name);
        if source.is_file() {
            fs::copy(source, scratch.path().join(name))?;
        }
    }
    let db = connect(scratch.path(), &key)?;
    verify(&db)?;
    ensure(db.query_row("PRAGMA integrity_check",[],|r|r.get::<_,String>(0))?=="ok"
       && first(&db,"PRAGMA cipher_integrity_check",[])?.is_null()
       && first(&db,"SELECT 1 FROM memories m WHERE NOT EXISTS (SELECT 1 FROM versions v WHERE v.memoryId=m.id AND v.version=m.version) LIMIT 1",[])?.is_null(),
       400,"工作区备份未通过完整性检查")?;
    drop(db);
    let restored = Library::open(scratch.path(), &key)?;
    for row in rows(&restored.db, "SELECT id FROM projects", [])? {
        let _ = transfer::export(&restored.db, s(&row["id"]), &time(Utc::now()))?;
    }
    let folder = copy.join("backups");
    if folder.is_dir() {
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            if entry.file_type()?.is_file()
                && entry.path().extension().is_some_and(|ext| ext == "nmk")
            {
                let archive = unseal(&fs::read(entry.path())?, &key)?;
                ensure(
                    archive["format"] == "niumark/1" && archive["records"].is_array(),
                    400,
                    "项目备份格式无效",
                )?;
            }
        }
    }
    Ok(())
}
fn cipher(pass: &str, salt: &[u8]) -> Result<Aes256Gcm> {
    check_password(pass)?;
    let mut key = Zeroizing::new([0u8; 32]);
    let params = Kdf::new(15, 8, 1, 32).map_err(|_| err(500, "备份参数错误"))?;
    scrypt(pass.as_bytes(), salt, &params, &mut *key).map_err(|_| err(500, "密钥派生失败"))?;
    Ok(Aes256Gcm::new((&*key).into()))
}
pub fn seal(data: &V, pass: &str) -> Result<Vec<u8>> {
    let salt = random::<16>();
    let iv = random::<12>();
    let encrypted = cipher(pass, &salt)?
        .encrypt(Nonce::from_slice(&iv), serde_json::to_vec(data)?.as_slice())
        .map_err(|_| err(500, "加密失败"))?;
    Ok([MARKER, &salt, &iv, &encrypted].concat())
}
pub fn unseal(blob: &[u8], pass: &str) -> Result<V> {
    ensure(
        blob.len() > 52 && blob.starts_with(MARKER),
        400,
        "不是知微加密备份",
    )?;
    let bytes = cipher(pass, &blob[8..24])?
        .decrypt(Nonce::from_slice(&blob[24..36]), &blob[36..])
        .map_err(|_| err(400, "口令不正确或文件已损坏"))?;
    Ok(serde_json::from_slice(&bytes)?)
}
#[cfg(feature = "local")]
pub(super) struct Backups {
    dir: PathBuf,
    secret: Zeroizing<String>,
}
#[cfg(feature = "local")]
impl Backups {
    pub fn new(dir: &Path, secret: &str) -> Result<Self> {
        let folder = dir.join("backups");
        fs::create_dir_all(&folder)?;
        Ok(Self {
            dir: folder,
            secret: Zeroizing::new(secret.into()),
        })
    }
    pub fn list(&self, pid: &str) -> Result<Vec<String>> {
        let mut files = Vec::new();
        let prefix = format!("{pid}-");
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_file()
                && name.strip_prefix(&prefix).is_some_and(|f| {
                    f.len() == 54
                        && f.ends_with(".nmk")
                        && f.get(..13).is_some_and(|n| n.parse::<i64>().is_ok())
                        && f.get(14..50).is_some_and(|x| Uuid::parse_str(x).is_ok())
                })
            {
                files.push(name)
            }
        }
        files.sort_unstable_by(|a, b| b.cmp(a));
        Ok(files)
    }
    pub fn read(&self, pid: &str, file: &str) -> Result<V> {
        ensure(
            self.list(pid)?.iter().any(|f| f == file),
            404,
            "未找到项目备份",
        )?;
        unseal(&fs::read(self.dir.join(file))?, &self.secret)
    }
    pub fn create(&self, pid: &str, data: &V) -> Result<V> {
        ensure(Uuid::parse_str(pid).is_ok(), 400, "项目编号无效")?;
        let name = format!("{pid}-{}-{}.nmk", Utc::now().timestamp_millis(), id());
        let mut tmp = NamedTempFile::new_in(&self.dir)?;
        tmp.write_all(&seal(data, &self.secret)?)?;
        tmp.as_file().sync_all()?;
        ensure(
            unseal(&fs::read(tmp.path())?, &self.secret)? == *data,
            500,
            "备份回读失败",
        )?;
        tmp.persist_noclobber(self.dir.join(&name))
            .map_err(|_| err(500, "保存备份失败"))?;
        for old in self.list(pid)?.iter().skip(14) {
            fs::remove_file(self.dir.join(old))?;
        }
        Ok(json!({"file":name}))
    }
}
#[cfg(feature = "local")]
impl Library {
    pub fn backup_due(&mut self) -> Result<()> {
        self.backup_issue = true;
        if let Some(backups) = &self.backups {
            let mut failed = false;
            for row in rows(&self.db, "SELECT DISTINCT projectId FROM memories", [])? {
                let pid = s(&row["projectId"]);
                let recent = backups
                    .list(pid)?
                    .first()
                    .and_then(|f| f[pid.len() + 1..pid.len() + 14].parse::<i64>().ok())
                    .is_some_and(|n| Utc::now().timestamp_millis() - n < 86_400_000);
                if recent {
                    continue;
                }
                let tx = self.db.unchecked_transaction()?;
                let data = transfer::export(&tx, pid, &time(Utc::now()))?;
                tx.commit()?;
                if backups.create(pid, &data).is_err() {
                    failed = true;
                }
            }
            self.backup_issue = failed;
        } else {
            self.backup_issue = false
        }
        Ok(())
    }
}
