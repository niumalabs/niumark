use super::*;
#[test]
fn load_write_error_rolls_back_before_return() {
    let mut db = Library::ephemeral().unwrap();
    let key = db.owner("甲").unwrap();
    let pid = db
        .call(&key, "project.create", &json!({"name":"A"}))
        .unwrap()["id"]
        .clone();
    let g = db
        .call(
            &key,
            "codex.enable",
            &json!({"projectId":pid,"model":MODELS[0]}),
        )
        .unwrap();
    db.db.execute_batch("CREATE TRIGGER block_load BEFORE INSERT ON loads BEGIN SELECT RAISE(ABORT,'synthetic'); END").unwrap();
    let result = db.call(
        &key,
        "codex.ask",
        &json!({"query":"汇报","model":MODELS[0],"projectId":pid,"grantId":g["id"]}),
    );
    assert_eq!(result.unwrap_err().status, 500);
    assert_eq!(
        first(&db.db, "SELECT count(*) n FROM loads", []).unwrap()["n"],
        0
    );
}
#[test]
fn yesterday_and_today_choose_different_tasks() {
    let now = Utc::now();
    let a = json!({"kind":"handoff","taskId":"yesterday","id":"a","updatedAt":time(now-TimeDelta::days(1)),"title":"汇报","content":"客户甲"});
    let b = json!({"kind":"handoff","taskId":"today","id":"b","updatedAt":time(now),"title":"汇报","content":"客户乙"});
    for (query, expected) in [("接着做昨天的事", "yesterday"), ("继续今天的事", "today")]
    {
        let data = search::context(
            vec![b.clone(), a.clone()],
            &json!({"query":query}),
            now,
            true,
        )
        .unwrap();
        assert_eq!(data["items"][0]["taskId"], expected);
    }
}
#[test]
fn expired_owner_is_not_an_agent_and_cannot_read() {
    let mut db = Library::ephemeral().unwrap();
    let key = db.owner("甲").unwrap();
    db.db
        .execute("UPDATE sessions SET expiresAt='2000-01-01'", [])
        .unwrap();
    assert_eq!(
        db.call(&key, "workspace.list", &json!({}))
            .unwrap_err()
            .status,
        401
    );
}
#[test]
fn local_embedding_provider_is_bounded_and_finite() {
    let rows = (0..30)
        .map(|n| json!({"title":format!("样本{n}"),"content":"安全复核"}))
        .collect();
    let results = search::ranked(rows, "科研计划安排");
    assert!(results.len() <= 24)
}
