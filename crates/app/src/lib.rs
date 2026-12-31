pub mod codex;
pub mod http;
pub mod mcp;
pub mod workspace;
use niumark_core::{Library, MODELS, Result, err};
use serde_json::{Value as V, json};
use std::{
    env,
    path::PathBuf,
    sync::{Arc, Mutex},
};

pub type Store = Arc<Mutex<Library>>;
pub fn data_dir() -> PathBuf {
    env::var_os("NIUMARK_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = PathBuf::from(env::var_os("HOME").expect("HOME"));
            if cfg!(target_os = "macos") {
                home.join("Library/Application Support/NiuMark")
            } else {
                home.join(".local/share/niumark")
            }
        })
}
pub fn username() -> String {
    env::var("NIUMARK_USER").unwrap_or_else(|_| "本地用户".into())
}
pub fn s(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
pub fn lock(db: &Store) -> Result<std::sync::MutexGuard<'_, Library>> {
    db.lock()
        .map_err(|_| err(500, "工作区暂时不可用，请重启知微"))
}
pub async fn blocking<T: Send + 'static>(
    action: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(action)
        .await
        .map_err(|_| err(500, "后台任务中断，请重试"))?
}
