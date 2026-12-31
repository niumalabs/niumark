//! Disposable database only. Run via tools/postgres_test.py.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use niumark_registry::Registry;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{Connection, PgConnection};
use tower::ServiceExt;
use uuid::Uuid;

async fn request(app: &Router, key: &str, op: &str, body: Value) -> (u16, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::post(format!("/v1/{op}"))
                .header("Host", "127.0.0.1:39181")
                .header("authorization", format!("Bearer {key}"))
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    assert_eq!(response.headers()["cache-control"], "no-store");
    if status >= 400 {
        assert_eq!(
            response.headers()["content-type"],
            "application/problem+json"
        );
    }
    let v = serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    (status, v)
}

#[tokio::test]
#[ignore = "tools/postgres_test.py creates a clean throwaway PostgreSQL 18 instance"]
async fn isolated_api() -> Result<(), Box<dyn std::error::Error>> {
    let url = std::env::var("NML_TEST_DATABASE_URL")?;
    assert!(
        url.starts_with("postgres://postgres:")
            && url.ends_with("/niumark_test")
            && url.contains("@127.0.0.1:")
    );
    let mut admin = PgConnection::connect(&url).await?;
    sqlx::raw_sql(
        "CREATE ROLE niumark_runtime NOLOGIN; CREATE ROLE nm_test LOGIN IN ROLE niumark_runtime;",
    )
    .execute(&mut admin)
    .await?;
    let password = Uuid::new_v4().to_string();
    sqlx::query("SELECT set_config('test.password',$1,false)")
        .bind(&password)
        .execute(&mut admin)
        .await?;
    sqlx::raw_sql("DO $$ BEGIN EXECUTE format('ALTER ROLE nm_test PASSWORD %L',current_setting('test.password')); END $$;")
      .execute(&mut admin).await?;
    sqlx::raw_sql(include_str!("../../../migrations/0001_registry.sql"))
        .execute(&mut admin)
        .await?;
    sqlx::raw_sql(include_str!("../../../migrations/0002_workspace.sql"))
        .execute(&mut admin)
        .await?;
    let runtime = format!(
        "postgres://nm_test:{password}@{}",
        url.split_once('@').unwrap().1
    );
    assert!(Registry::connect(&url, 1).await.is_err());
    let a = Uuid::new_v4();
    let b = Uuid::new_v4();
    let pid = Uuid::new_v4();
    let other = Uuid::new_v4();
    let uid = Uuid::new_v4();
    let gid = Uuid::new_v4();
    let owner = format!("{a}.{}", Uuid::new_v4());
    let second = format!("{b}.{}", Uuid::new_v4());
    let channel = format!("{a}.{}", Uuid::new_v4());
    for (tenant, project, user) in [(a, pid, uid), (b, pid, uid), (a, other, Uuid::new_v4())] {
        sqlx::query(
            "INSERT INTO niumark.projects(tenant_id,id,owner_id,name) VALUES ($1,$2,$3,'同名项目')",
        )
        .bind(tenant)
        .bind(project)
        .bind(user)
        .execute(&mut admin)
        .await?;
    }
    for (tenant, key) in [(a, &owner), (b, &second)] {
        sqlx::query(
            "INSERT INTO niumark.credentials(tenant_id,id,owner_id,key_hash,expires_at)
            VALUES($1,gen_random_uuid(),$2,$3,now()+interval '1 hour')",
        )
        .bind(tenant)
        .bind(uid)
        .bind(Sha256::digest(key).to_vec())
        .execute(&mut admin)
        .await?;
    }
    sqlx::query("INSERT INTO niumark.credentials(tenant_id,id,owner_id,key_hash,project_id,agent,model,channel,trust,expires_at)
        VALUES($1,$2,$3,$4,$5,'Codex','A','外部','external',now()+interval '1 hour')")
      .bind(a).bind(gid).bind(uid).bind(Sha256::digest(&channel).to_vec()).bind(pid).execute(&mut admin).await?;

    let mut conn = PgConnection::connect(&runtime).await?;
    for tenant in [a, b] {
        let mut tx = conn.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        let ids: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT tenant_id FROM niumark.projects")
            .fetch_all(&mut *tx)
            .await?;
        assert_eq!(ids, [tenant]);
        tx.commit().await?;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM niumark.projects")
            .fetch_one(&mut conn)
            .await?;
        assert_eq!(count, 0);
    }
    let mut tx = conn.begin().await?;
    sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
        .bind(a.to_string())
        .execute(&mut *tx)
        .await?;
    let denied=sqlx::query("INSERT INTO niumark.memories(tenant_id,project_id,id,version,kind,title,content,visibility)
       VALUES ($1,$2,gen_random_uuid(),1,'project','未授权','拒绝','internal')")
      .bind(b).bind(pid).execute(&mut *tx).await.unwrap_err();
    assert_eq!(
        denied.as_database_error().unwrap().code().as_deref(),
        Some("42501")
    );
    tx.rollback().await?;

    let registry = Registry::connect(&runtime, 3).await.unwrap();
    let app = niumark_api::router(registry.clone(), 39181, "../../web/dist");
    macro_rules! call {
        ($token:expr,$op:expr,$params:expr,$expected:expr) => {{
            let (status, v) = request(&app, $token, $op, $params).await;
            assert_eq!(status, $expected, "{}: {v}", $op);
            v
        }};
    }
    let project = json!({"projectId":pid});
    let workspace = call!(&owner, "workspace.list", json!({}), 200);
    assert_eq!(workspace["projects"].as_array().unwrap().len(), 1);
    call!(
        &owner.replace(&a.to_string(), &b.to_string()),
        "workspace.list",
        json!({}),
        401
    );
    call!(&owner, "memory.search", json!({"projectId":other}), 403);
    call!(
        &owner,
        "memory.search",
        json!({"projectId":pid,"tenantId":b}),
        400
    );
    let mid = Uuid::new_v4();
    let draft = json!({"projectId":pid,"operationId":mid,"title":"客户汇报方案","kind":"project","visibility":"external","content":"结论先行"});
    call!(&owner, "memory.create", draft.clone(), 200);
    assert_eq!(
        call!(&owner, "memory.create", draft.clone(), 200)["id"],
        json!(mid)
    );
    let mut changed = draft.clone();
    changed["title"] = json!("变参");
    call!(&owner, "memory.create", changed, 409);
    let mut private = draft.clone();
    private["operationId"] = json!(Uuid::new_v4());
    private["visibility"] = json!("internal");
    private["content"] = json!("不允许外发");
    call!(&owner, "memory.create", private.clone(), 200);
    assert_eq!(
        call!(&second, "memory.search", project.clone(), 200),
        json!([])
    );
    let target = json!({"projectId":pid,"id":mid});
    call!(&second, "memory.get", target.clone(), 404);
    let route =
        json!({"agent":"Codex","model":"A","channel":"外部","projectId":pid,"query":"汇报"});
    call!(&owner, "memory.bootstrap", route.clone(), 403);
    call!(&channel, "grant.list", project.clone(), 403);
    for k in ["model", "channel", "agent", "projectId"] {
        let mut wrong = route.clone();
        wrong[k] = json!(other);
        call!(&channel, "memory.bootstrap", wrong, 403);
    }
    let mut continuation = route.clone();
    continuation["query"] = json!("继续昨天的客户汇报方案。");
    continuation["maxChars"] = json!(2);
    assert_eq!(
        call!(&channel, "memory.bootstrap", continuation, 200)["items"][0]["content"],
        "结论"
    );
    let visible = call!(&channel, "memory.bootstrap", route.clone(), 200);
    assert_eq!(visible["items"].as_array().unwrap().len(), 1);
    assert!(!visible.to_string().contains("不允许外发"));
    if std::env::var("NML_BROWSER_TEST").as_deref() == Ok("1") {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let router = niumark_api::router(registry, port, "../../web/dist");
        let server = tokio::spawn(async move { axum::serve(listener, router).await });
        let fixture = json!({"base":format!("http://127.0.0.1:{port}"),"owner":owner,"channel":channel,"projectId":pid});
        let status = tokio::process::Command::new("node")
            .arg("../../test/postgres-browser.mjs")
            .env_remove("NML_TEST_DATABASE_URL")
            .env_remove("POSTGRES_PASSWORD")
            .env("NML_BROWSER_FIXTURE", fixture.to_string())
            .status()
            .await?;
        server.abort();
        assert!(status.success());
    }
    let mut detail = route.clone();
    detail["id"] = private["operationId"].clone();
    call!(&channel, "memory.get", detail, 404);
    let mut revision = draft.clone();
    revision["id"] = json!(mid);
    revision["version"] = json!(1);
    revision["content"] = json!("一页汇报");
    let (r1, r2) = tokio::join!(
        request(&app, &owner, "memory.update", revision.clone()),
        request(&app, &owner, "memory.update", revision)
    );
    assert!(matches!((r1.0, r2.0), (200, 409) | (409, 200)));
    assert_eq!(
        call!(&channel, "memory.bootstrap", route.clone(), 200)["items"][0]["version"],
        2
    );
    let revoke = json!({"projectId":pid,"id":gid});
    assert!(!call!(&owner, "grant.list", project.clone(), 200)[0]["lastLoad"].is_null());
    call!(&second, "grant.revoke", revoke.clone(), 404);
    call!(&channel, "grant.revoke", revoke.clone(), 403);
    call!(&owner, "grant.revoke", revoke, 200);
    call!(&channel, "memory.bootstrap", route, 401);
    call!(
        &owner,
        "memory.forget",
        json!({"projectId":pid,"id":mid,"version":1}),
        409
    );
    call!(
        &owner,
        "memory.forget",
        json!({"projectId":pid,"id":mid,"version":2}),
        200
    );
    call!(&owner, "memory.create", draft, 409);
    call!(&owner, "memory.get", target, 404);
    // Only synthetic data. Exercise all server-side 1.1 workflows over the HTTP boundary.
    let fresh = call!(&owner, "project.create", json!({"name":"独立项目"}), 200);
    let next = fresh["id"].clone();
    let dest = json!({"projectId":next});
    let bound = json!({"projectId":next,"path":"/sample/repo"});
    call!(&owner, "project.map", bound.clone(), 200);
    assert_eq!(
        call!(
            &owner,
            "project.resolve",
            json!({"cwd":"/sample/repo/src"}),
            200
        ),
        bound
    );
    assert_eq!(
        call!(
            &owner,
            "project.resolve",
            json!({"cwd":"/sample/repo2"}),
            200
        ),
        Value::Null
    );
    call!(&owner, "project.unmap", bound, 200);
    let auto = json!({"projectId":next,"text":"决定将客户汇报控制在一页。","auto":true});
    assert_eq!(
        call!(&owner, "memory.extract", auto.clone(), 200)["created"],
        json!([])
    );
    call!(
        &owner,
        "project.automation",
        json!({"projectId":next,"extract":true}),
        200
    );
    assert_eq!(
        call!(&owner, "memory.extract", auto, 200)["created"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let config = json!({"projectId":next,"agent":"Codex","channel":"验收","model":"B","access":"contribute","trust":"external"});
    let grant = call!(&owner, "grant.create", config.clone(), 200);
    let key = grant["secret"].as_str().unwrap();
    let mut client = config.clone();
    client["query"] = json!("习惯");
    let item = call!(
        &owner,
        "memory.create",
        json!({"projectId":pid,"operationId":Uuid::new_v4(),"kind":"profile","title":"汇报习惯","content":"简洁明确","visibility":"external"}),
        200
    );
    let shared = json!({"projectId":pid,"id":item["id"],"version":1,"targets":[next]});
    call!(&owner, "memory.share", shared.clone(), 200);
    assert_eq!(
        call!(&owner, "memory.inspect", shared.clone(), 200)["targets"],
        json!([next])
    );
    assert_eq!(
        call!(&owner, "project.settings", dest.clone(), 200)["incoming"][0]["title"],
        "汇报习惯"
    );
    assert_eq!(
        call!(key, "memory.bootstrap", client.clone(), 200)["items"][0]["content"],
        "简洁明确"
    );
    assert_eq!(
        call!(
            &owner,
            "memory.preview",
            json!({"projectId":next,"grantId":grant["id"],"query":"习惯"}),
            200
        )["items"][0]["content"],
        "简洁明确"
    );
    call!(
        &owner,
        "memory.update",
        json!({"projectId":pid,"id":item["id"],"version":1,"content":"只写结论"}),
        200
    );
    assert_eq!(call!(key, "memory.search", config.clone(), 200), json!([]));
    call!(
        &owner,
        "memory.restore",
        json!({"projectId":pid,"id":item["id"],"version":2,"targetVersion":1}),
        200
    );
    assert_eq!(
        call!(&owner, "memory.history", shared, 200)[2]["content"],
        "简洁明确"
    );
    client["title"] = json!("客户汇报");
    client["kind"] = json!("project");
    client["content"] = json!("先列决策");
    client["visibility"] = json!("external");
    let proposed = call!(key, "memory.propose", client.clone(), 200);
    let approved = call!(
        &owner,
        "memory.confirm",
        json!({"projectId":next,"id":proposed["id"],"version":1}),
        200
    );
    assert_eq!(approved["visibility"], "internal");
    assert_eq!(call!(key, "memory.search", config.clone(), 200), json!([]));
    let handoff = call!(key, "handoff.save", client.clone(), 200);
    assert!(!handoff["expiresAt"].is_null());
    call!(key, "project.export", config.clone(), 403);
    call!(key, "backup.create", config.clone(), 403);
    let connection = call!(
        &owner,
        "connection.create",
        json!({"projectId":next,"product":"NiuMail","origin":"box"}),
        200
    );
    let secret = connection["secret"].as_str().unwrap();
    let mut product_req = connection.clone();
    product_req["input"] =
        json!({"id":"m001","mailbox":"box","subject":"客户汇报","excerpt":"补充风险及验收指标"});
    product_req["product"] = json!("NiuMail");
    call!(secret, "memory.search", product_req.clone(), 403);
    call!(&owner, "product.preview", product_req.clone(), 200);
    let fact = call!(secret, "product.propose", product_req.clone(), 200);
    assert_eq!(
        call!(secret, "product.propose", product_req.clone(), 200)["duplicate"],
        true
    );
    product_req["input"]["mailbox"] = json!("another");
    call!(secret, "product.propose", product_req, 403);
    let replace = json!({"projectId":next,"id":fact["id"],"version":1,"otherId":approved["id"],"otherVersion":2});
    let replaced = call!(&owner, "memory.replace", replace, 200);
    assert_eq!(replaced["content"], "补充风险及验收指标");
    let md = call!(
        &owner,
        "project.export",
        json!({"projectId":next,"format":"markdown"}),
        200
    );
    assert_eq!(
        call!(
            &owner,
            "memory.import",
            json!({"projectId":next,"markdown":md["markdown"]}),
            200
        )["count"],
        1
    );
    let extra = call!(
        &owner,
        "memory.create",
        json!({"projectId":next,"operationId":Uuid::new_v4(),"kind":"project","title":"详细要求","content":"一页以内","visibility":"internal"}),
        200
    );
    call!(
        &owner,
        "memory.merge",
        json!({"projectId":next,"id":approved["id"],"version":3,"otherId":extra["id"],"otherVersion":1}),
        200
    );
    let backup = call!(
        &owner,
        "project.export",
        json!({"projectId":next,"format":"json"}),
        200
    );
    let copy = call!(
        &owner,
        "project.restore",
        json!({"name":"恢复","backup":backup}),
        200
    );
    assert_eq!(
        call!(&owner, "grant.list", json!({"projectId":copy["id"]}), 200),
        json!([])
    );
    let phrase = Uuid::new_v4();
    let payload = json!({"projectId":next,"password":phrase});
    let file = call!(&owner, "backup.create", payload.clone(), 200);
    call!(
        &owner,
        "backup.restore",
        json!({"projectId":next,"name":"临时恢复","file":file["file"],"password":Uuid::new_v4()}),
        400
    );
    call!(
        &owner,
        "backup.restore",
        json!({"projectId":next,"name":"临时恢复","file":file["file"],"password":phrase}),
        200
    );
    let sealed = call!(&owner, "backup.export", payload, 200);
    let imported = call!(
        &owner,
        "backup.import",
        json!({"name":"便携恢复","data":sealed["data"],"password":phrase}),
        200
    );
    let restored = json!({"projectId":imported["id"],"view":"active","kind":"project"});
    let recovered = call!(&owner, "memory.search", restored, 200);
    assert_eq!(recovered[0]["version"], 4);
    assert_eq!(recovered[0]["content"], "补充风险及验收指标\n\n一页以内");
    call!(
        &owner,
        "grant.revoke",
        json!({"projectId":next,"id":grant["id"]}),
        200
    );
    call!(key, "memory.bootstrap", client, 401);
    let audit = call!(&owner, "audit.list", dest, 200).to_string();
    for hidden in [key, secret, "补充风险及验收指标"] {
        assert!(!audit.contains(hidden));
    }
    call!(&owner, "session.end", json!({}), 200);
    call!(&owner, "workspace.list", json!({}), 401);
    Ok(())
}
