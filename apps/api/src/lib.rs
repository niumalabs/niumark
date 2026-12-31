#![forbid(unsafe_code)]
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
};
use niumark_registry::{Error, Registry, Request as Command};
use serde_json::json;
use std::time::Duration;
use tower_http::services::ServeDir;
use uuid::Uuid;

pub fn router(db: Registry, port: u16, assets: &str) -> Router {
    let host = format!("127.0.0.1:{port}");
    Router::new()
        .route("/v1/{operation}", post(handle))
        .nest_service("/review", ServeDir::new(assets))
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(middleware::from_fn_with_state(host, protect))
        .with_state(db)
}

async fn protect(State(host): State<String>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    let mut reply = if headers
        .get(header::HOST)
        .is_some_and(|h| h == host.as_str())
        && headers
            .get(header::ORIGIN)
            .is_none_or(|h| h == format!("http://{host}").as_str())
    {
        tokio::time::timeout(Duration::from_secs(30), next.run(request))
            .await
            .unwrap_or_else(|_| problem(Error::Unavailable))
    } else {
        problem(Error::Forbidden)
    };
    for (key, value) in [
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        ),
    ] {
        reply
            .headers_mut()
            .insert(key, axum::http::HeaderValue::from_static(value));
    }
    reply
}

async fn handle(
    State(db): State<Registry>,
    Path(op): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Command>, JsonRejection>,
) -> Response {
    let Some(key) = headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
    else {
        return problem(Error::Unauthenticated);
    };
    let Ok(Json(command)) = body else {
        return problem(Error::Invalid);
    };
    match db.call(key, &op, command).await {
        Ok(result) => Json(result).into_response(),
        Err(error) => problem(error),
    }
}

fn problem(error: Error) -> Response {
    let (status, code, detail) = match error {
        Error::Invalid => (StatusCode::BAD_REQUEST, "invalid", "请求参数无效"),
        Error::Unauthenticated => (
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
            "请重新获取有效的会话凭据",
        ),
        Error::Forbidden => (StatusCode::FORBIDDEN, "denied", "无权访问此项目或操作"),
        Error::Missing => (StatusCode::NOT_FOUND, "missing", "记录不存在或不可访问"),
        Error::Conflict => (
            StatusCode::CONFLICT,
            "conflict",
            "版本已变化或请求已处理，请刷新核对",
        ),
        Error::Unavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "服务暂不可用，请稍后刷新核对结果",
        ),
    };
    let trace_id = Uuid::new_v4();
    tracing::warn!(%trace_id,code,"request rejected");
    (
        status,
        [(header::CONTENT_TYPE, "application/problem+json")],
        Json(json!({
            "type":"about:blank","title":status.canonical_reason(),"status":status.as_u16(),
            "code":code,"detail":detail,"traceId":trace_id
        })),
    )
        .into_response()
}
