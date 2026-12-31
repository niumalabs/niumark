use super::*;
use std::{
    io::{BufRead, Read},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
};
const SPECS: [(&str, &[&str], &str); 5] = [
    ("memory.bootstrap", &["query"], "读取本轮已授权背景"),
    ("memory.search", &["query"], "检索项目记忆"),
    ("memory.get", &["id"], "读取记忆详情"),
    (
        "memory.propose",
        &["title", "content", "kind"],
        "提交待确认候选",
    ),
    ("handoff.save", &["title", "content"], "保存内部临时交接"),
];
fn handle(db: &mut Library, route: &V, msg: &V) -> Result<V> {
    let p = &msg["params"];
    match s(&msg["method"]) {
        "initialize" => {
            let version = match s(&p["protocolVersion"]) {
                v @ ("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25") => v,
                _ => "2025-06-18",
            };
            Ok(
                json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"NiuMark","version":env!("CARGO_PKG_VERSION")}}),
            )
        }
        "ping" => Ok(json!({})),
        "tools/list" => {
            let tools=SPECS.iter().map(|(name,required,description)|{
    let mut fields=json!({});
    for k in *required{fields[*k]=if *k=="kind"{json!({"type":"string","enum":["project","profile","experience"]})}else{json!({"type":"string"})};}
    json!({"name":name,"description":description,"inputSchema":{"type":"object","additionalProperties":false,"required":required,"properties":fields}})
   }).collect::<Vec<_>>();
            Ok(json!({"tools":tools}))
        }
        "tools/call" => {
            let bad = || err(400, "不允许该工具或参数");
            let (op, required, _) = SPECS.iter().find(|t| p["name"] == t.0).ok_or_else(bad)?;
            let args = &p["arguments"];
            if args.as_object().is_none_or(|o| o.len() != required.len())
                || !required.iter().all(|k| args[*k].is_string())
            {
                return Err(bad());
            }
            let result = db.mcp_call(route, op, args)?;
            Ok(json!({"content":[{"type":"text","text":result.to_string()}]}))
        }
        _ => Err(err(404, "未知方法")),
    }
}
pub fn run() -> Result<()> {
    let path = env::var_os("NIUMARK_ROUTE_FILE").ok_or(err(400, "请指定 NIUMARK_ROUTE_FILE"))?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let stat = file.metadata()?;
    // getuid takes no arguments and returns the real uid for the current process.
    if !stat.is_file() || stat.mode() & 0o077 != 0 || stat.uid() != unsafe { libc::getuid() } {
        return Err(err(403, "接入文件必须由当前用户独占，权限为 600"));
    }
    let route: V = serde_json::from_reader(file.take(65536))?;
    let mut db = workspace::open(false, None)?;
    for line in std::io::stdin().lock().lines() {
        let msg: V = serde_json::from_str(&line?).unwrap_or_default();
        if msg.get("id").is_none() && !msg.is_null() {
            continue;
        }
        let mut response = json!({"jsonrpc":"2.0","id":msg["id"]});
        match handle(&mut db, &route, &msg) {
            Ok(result) => response["result"] = result,
            Err(e) => {
                response["error"] =
                    json!({"code":if e.status==404{-32601}else{-32602},"message":e.message})
            }
        }
        println!("{response}")
    }
    Ok(())
}
