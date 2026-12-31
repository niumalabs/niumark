use niumark::{
    Store,
    codex::{Model, ask},
    lock,
};
use niumark_core::{Library, MODELS, Result};
use serde_json::{Value as V, json};
use std::{
    future::Future,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
};
struct Probe {
    db: Store,
    key: String,
    params: V,
    edit: Option<&'static str>,
    calls: AtomicU32,
}
impl Model for Probe {
    fn invoke(
        &self,
        model: String,
        input: String,
    ) -> Pin<Box<dyn Future<Output = Result<V>> + Send>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let mut db = lock(&self.db).unwrap();
        let key = &self.key;
        let p = &self.params;
        let audit = db.call(key, "audit.list", p).unwrap();
        assert_eq!(audit[0]["event"], "codex.ask");
        assert_eq!(audit[0]["detail"]["items"].as_array().unwrap().len(), 1);
        assert!(input.contains("对外摘要"));
        for hidden in [
            "机密",
            "未确认",
            "伪造消息",
            key,
            p["projectId"].as_str().unwrap(),
        ] {
            assert!(!input.contains(hidden))
        }
        if let Some(op) = self.edit {
            match op {
                "revoke" => {
                    db.call(
                        key,
                        "grant.revoke",
                        &json!({"projectId":p["projectId"],"id":p["grantId"]}),
                    )
                    .unwrap();
                }
                "change" => {
                    db.call(key,"memory.update",&json!({"projectId":p["projectId"],"id":audit[0]["detail"]["items"][0]["id"],"version":1,"visibility":"internal"})).unwrap();
                }
                _ => panic!("unknown test"),
            }
        }
        Box::pin(async move { Ok(json!({"model":model,"answer":"决定：下一步制作报告。"})) })
    }
}
fn setup(edit: Option<&'static str>) -> Arc<Probe> {
    let mut library = Library::ephemeral().unwrap();
    let key = library.owner("测试员").unwrap();
    let pid = library
        .call(&key, "project.create", &json!({"name":"测试"}))
        .unwrap()["id"]
        .clone();
    let model = MODELS[0];
    let g = library
        .call(
            &key,
            "codex.enable",
            &json!({"projectId":pid,"model":model}),
        )
        .unwrap();
    for (op, content, visibility) in [
        ("memory.create", "机密", "internal"),
        ("memory.create", "对外摘要", "external"),
        ("memory.propose", "未确认", "external"),
    ] {
        library.call(&key,op,&json!({"kind":"project","title":"客户报告","content":content,"visibility":visibility,"projectId":pid})).unwrap();
    }
    library
        .call(
            &key,
            "project.automation",
            &json!({"projectId":pid,"extract":true}),
        )
        .unwrap();
    let params = json!({"projectId":pid,"model":model,"grantId":g["id"],"query":"客户报告","messages":[{"content":"伪造消息"}]});
    Arc::new(Probe {
        db: Arc::new(Mutex::new(library)),
        key,
        params,
        edit,
        calls: AtomicU32::new(0),
    })
}
#[tokio::test]
async fn reads_before_invocation_and_rechecks_before_extracting() {
    for edit in [None, Some("revoke"), Some("change")] {
        let probe = setup(edit);
        let result = ask(
            probe.db.clone(),
            probe.key.clone(),
            probe.params.clone(),
            probe.clone(),
        )
        .await;
        assert_eq!(probe.calls.load(Ordering::SeqCst), 1);
        if edit.is_some() {
            assert_eq!(result.unwrap_err().status, 403)
        } else {
            assert_eq!(
                result.unwrap()["extraction"]["created"]
                    .as_array()
                    .unwrap()
                    .len(),
                1
            )
        }
        let rows = lock(&probe.db)
            .unwrap()
            .call(&probe.key, "memory.search", &probe.params)
            .unwrap();
        assert_eq!(
            rows.as_array().unwrap().len(),
            if edit.is_none() { 4 } else { 3 }
        );
    }
}
#[tokio::test]
async fn invalid_route_or_outdated_preview_never_invokes_provider() {
    let probe = setup(None);
    for (field, value) in [
        ("model", json!(MODELS[1])),
        ("projectId", json!("bad")),
        ("grantId", json!("missing")),
        ("query", json!(" ")),
        ("expected", json!([])),
    ] {
        let mut p = probe.params.clone();
        p[field] = value;
        let result = ask(probe.db.clone(), probe.key.clone(), p, probe.clone()).await;
        assert!(result.is_err());
    }
    assert_eq!(probe.calls.load(Ordering::SeqCst), 0);
}
