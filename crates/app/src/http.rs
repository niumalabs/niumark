use super::*;
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use include_dir::{Dir, include_dir};
use tokio::sync::Semaphore;
#[cfg(feature = "legacy-ui")]
static DIST: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../web-legacy/dist");
#[cfg(not(feature = "legacy-ui"))]
static DIST: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../web/dist-local");
#[derive(Clone)]
pub struct StateData {
    pub db: Store,
    pub port: u16,
    pub demo: bool,
    pub model: Arc<dyn codex::Model>,
    busy: Arc<Semaphore>,
    slots: Arc<Semaphore>,
}
impl StateData {
    pub fn new(db: Store, port: u16, demo: bool) -> Self {
        Self {
            db,
            port,
            demo,
            model: Arc::new(codex::Codex),
            busy: Arc::new(Semaphore::new(1)),
            slots: Arc::new(Semaphore::new(12)),
        }
    }
    pub fn router(self) -> Router {
        Router::new().fallback(handler).with_state(self)
    }
}
async fn handler(State(state): State<StateData>, req: Request) -> Response {
    let mut response = match handle(state, req).await {
        Ok(reply) => reply,
        Err(e) => (
            StatusCode::from_u16(e.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            Json(json!({"error":e.message})),
        )
            .into_response(),
    };
    for (k, v) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "no-referrer"),
        ("x-content-type-options", "nosniff"),
        (
            "content-security-policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
        ),
    ] {
        response
            .headers_mut()
            .insert(k, axum::http::HeaderValue::from_static(v));
    }
    response
}
async fn handle(state: StateData, req: Request) -> Result<Response> {
    let expected = format!("127.0.0.1:{}", state.port);
    let headers = req.headers();
    let h = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    if h("host") != expected
        || (req.headers().contains_key("origin") && h("origin") != format!("http://{expected}"))
    {
        return Err(err(403, "禁止跨站访问"));
    }
    let path = req.uri().path();
    let missing = || err(404, "找不到该接口");
    if req.method() == "GET" {
        if path == "/health" {
            return Ok(Json(json!({"service":"niuMark","demo":state.demo})).into_response());
        }
        let asset = match path {
            "/" => "index.html",
            "/review" | "/review/" => "review/index.html",
            _ => path.trim_start_matches('/'),
        };
        let file = DIST.get_file(asset).ok_or_else(missing)?;
        let mime = match asset.rsplit('.').next() {
            Some("html") => "text/html; charset=utf-8",
            Some("js") => "text/javascript; charset=utf-8",
            Some("css") => "text/css; charset=utf-8",
            Some("svg") => "image/svg+xml",
            _ => return Err(missing()),
        };
        return Ok(([("content-type", mime)], Body::from(file.contents())).into_response());
    }
    let op = path
        .strip_prefix("/v1/")
        .filter(|v| {
            req.method() == "POST"
                && v.len() < 60
                && v.split('.').count() == 2
                && v.bytes().all(|b| b == b'.' || b.is_ascii_lowercase())
        })
        .ok_or_else(missing)?
        .to_owned();
    let key = h("authorization")
        .strip_prefix("Bearer ")
        .ok_or(err(401, "请登录"))?
        .to_owned();
    if !h("content-type").starts_with("application/json") {
        return Err(err(415, "请提交 JSON"));
    }
    if state.demo && op.starts_with("codex.") {
        return Err(err(403, "演示工作区禁止调用真实模型"));
    }
    let _slot = state
        .slots
        .try_acquire()
        .map_err(|_| err(429, "服务繁忙"))?;
    let body = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        to_bytes(req.into_body(), 32 * 1024 * 1024),
    )
    .await
    .map_err(|_| err(408, "请求超时"))?
    .map_err(|_| err(413, "文件超过 32 MiB"))?;
    let p: V = serde_json::from_slice(&body)?;
    let db = state.db;
    let output = if op == "codex.ask" {
        let _guard = state
            .busy
            .try_acquire()
            .map_err(|_| err(409, "已有 Codex 任务正在处理"))?;
        codex::ask(db, key, p, state.model).await?
    } else {
        blocking(move || {
            let mut result = lock(&db)?.call(&key, &op, &p)?;
            if op == "workspace.list" {
                result["demo"] = json!(state.demo);
                result["codexModels"] = if state.demo { json!([]) } else { json!(MODELS) };
                result["hookCommand"] = json!(format!(
                    "{} install-hooks",
                    niumark_core::quote(&env::current_exe()?.to_string_lossy())
                ));
            }
            Ok(result)
        })
        .await?
    };
    Ok(Json(output).into_response())
}
