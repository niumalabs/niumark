#![forbid(unsafe_code)]
use niumark_registry::Registry;
use std::env;
use tokio::net::TcpListener;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().json().init();
    let url = env::var("NIUMARK_DATABASE_URL").map_err(|_| "缺少独立的 NIUMARK_DATABASE_URL")?;
    let db = Registry::connect(&url, 8)
        .await
        .map_err(|_| "请检查 PostgreSQL 18、版本化迁移和受限运行角色")?;
    let port = env::var("NIUMARK_API_PORT")
        .unwrap_or_else(|_| "39181".into())
        .parse::<u16>()?;
    let listener = TcpListener::bind(("127.0.0.1", port)).await?;
    let port = listener.local_addr()?.port();
    tracing::info!(port, "NiuMark /review/ ready");
    axum::serve(listener, niumark_api::router(db, port, "web/dist"))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
