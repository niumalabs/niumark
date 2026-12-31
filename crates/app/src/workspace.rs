use super::*;
use std::io::{self, IsTerminal, Read, Write};
pub fn open(create: bool, legacy: Option<PathBuf>) -> Result<Library> {
    let dir = data_dir();
    if !create && !dir.join("niumark.sqlite").is_file() {
        return Err(err(404, "请先在知微初始化本机工作区"));
    }
    std::fs::create_dir_all(&dir)?;
    let key = niumark_core::master_key(&dir)?;
    if let Some(path) = legacy {
        niumark_core::migrate(&path, &dir, &key)?
    }
    Library::open(&dir, &key)
}
pub fn demo() -> Result<Library> {
    let mut db = Library::ephemeral()?;
    let key = db.owner(&username())?;
    let mut projects = vec![];
    for name in ["星河科技", "云帆制造", "个人工作"] {
        projects.push(db.call(&key, "project.create", &json!({"name":name}))?["id"].clone());
    }
    let pid = &projects[0];
    for (op, kind, title, content) in [
        (
            "memory.create",
            "experience",
            "故障复盘的记录顺序",
            "先写影响范围和恢复时间，再整理故障时间线、根因和改进措施。",
        ),
        (
            "memory.create",
            "project",
            "试点环境与上线范围",
            "在测试环境验证服务连续性。生产切换需客户另行确认。",
        ),
        (
            "memory.create",
            "profile",
            "技术文档的写作偏好",
            "使用简体中文，第一次出现技术缩写时写明全称。",
        ),
        (
            "memory.create",
            "project",
            "项目周会与沟通节奏",
            "每周三下午同步本周进展。会后发出决策清单。",
        ),
        (
            "memory.create",
            "experience",
            "验收指标的制定方法",
            "写清测量条件、目标值、实际结果与证据位置。",
        ),
        (
            "memory.create",
            "project",
            "一期架构分析结论",
            "已完成现网架构分析。重点确认数据迁移窗口。",
        ),
        (
            "memory.create",
            "project",
            "客户汇报方案与呈现原则",
            "客户汇报控制在一页，优先展示结论和待决策事项。\n\n先用一句话说明当前进展，再列出需要客户拍板的事项。每项附上建议选项和影响，架构分析细节留在附录。",
        ),
        (
            "handoff.save",
            "handoff",
            "客户汇报方案",
            "已完成架构分析。下一步补充风险及验收指标。",
        ),
        (
            "memory.propose",
            "project",
            "下一轮方案评审范围",
            "优先评审迁移风险。",
        ),
        (
            "memory.propose",
            "experience",
            "性能测试的样本留存",
            "保留原始采样记录。",
        ),
    ] {
        db.call(&key,op,&json!({"projectId":pid,"kind":kind,"title":title,"content":content,"visibility":if kind=="profile"{"external"}else{"internal"}}))?;
    }
    db.call(&key,"grant.create",&json!({"projectId":pid,"agent":"示例助手","channel":"本机演示","model":"示例模型","trust":"internal"}))?;
    db.call(&key,"memory.create",&json!({"projectId":projects[1],"title":"产线改造计划","kind":"project","content":"确认第二条产线的停机时间。"}))?;
    Ok(db)
}
pub fn link(db: &Store, port: u16) -> Result<String> {
    let key = lock(db)?.owner(&username())?;
    Ok(format!("http://127.0.0.1:{port}/#{key}"))
}
pub fn hook(root: &str) {
    let mut stop = false;
    let mut run = || -> Result<V> {
        let event: V = serde_json::from_reader(io::stdin().take(4_000_000))?;
        stop = event["hook_event_name"] == "Stop";
        let mut db = open(false, None)?;
        let key = db.owner(&username())?;
        db.hook(&key, &event, root)
    };
    let output = run().unwrap_or_else(|e| {
        let reason = format!("牛马知微未完成授权读取。{}", e.message);
        if stop {
            json!({"systemMessage":reason})
        } else {
            json!({"decision":"block","reason":reason})
        }
    });
    println!("{output}")
}
fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .collect()
}
pub async fn terminal(args: &[String]) -> Result<()> {
    let opts = |key: &str| {
        args.windows(2)
            .find(|pair| pair[0] == key)
            .map(|pair| pair[1].clone())
    };
    if !args.len().is_multiple_of(2)
        || args
            .chunks(2)
            .any(|a| !matches!(a[0].as_str(), "--project" | "--model" | "--task" | "--cwd"))
    {
        return Err(err(400, "可选参数 --project --model --task --cwd"));
    }
    let mut db = open(false, None)?;
    let key = db.owner(&username())?;
    let cwd = opts("--cwd")
        .map(PathBuf::from)
        .unwrap_or(env::current_dir()?);
    let map = db.call(&key, "project.resolve", &json!({"cwd":cwd}))?;
    let projects = db.call(&key, "workspace.list", &json!({}))?;
    let p = projects["projects"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| match opts("--project") {
            Some(n) => p["name"] == n,
            None => p["id"] == map["projectId"],
        })
        .ok_or(err(404, "请先绑定项目目录，或指定 --project 项目名称"))?;
    let pid = &p["id"];
    if !map.is_null() && map["projectId"] != *pid {
        return Err(err(403, "项目与目录绑定不符"));
    }
    let db = Arc::new(Mutex::new(db));
    let interactive = io::stdin().is_terminal();
    let mut model = opts("--model").unwrap_or(MODELS[0].to_owned());
    let mut last = None;
    if interactive {
        println!(
            "知微 · {}　/切换 模型　/交接 标题　/退出\n任务和授权记忆将发送给 ChatGPT。",
            clean(s(&p["name"]))
        )
    }
    loop {
        let mut input = String::new();
        if interactive {
            print!("[{}] > ", clean(&model));
            io::stdout().flush()?;
            if io::stdin().read_line(&mut input)? == 0 {
                break;
            }
        } else {
            io::stdin().read_to_string(&mut input)?;
        }
        let query = input.trim();
        if query == "/退出" {
            break;
        }
        if let Some(next) = query.strip_prefix("/切换 ") {
            model = next.trim().to_owned();
            last = None;
            if interactive { continue } else { break }
        }
        let grants = lock(&db)?.call(&key, "grant.list", &json!({"projectId":pid}))?;
        let g = grants
            .as_array()
            .unwrap()
            .iter()
            .find(|g| {
                g["agent"] == "Codex"
                    && g["channel"] == "ChatGPT"
                    && g["trust"] == "external"
                    && g["access"] == "read"
                    && g["model"] == model
                    && g["expired"] == false
                    && g["revokedAt"].is_null()
            })
            .ok_or(err(403, "请先在知微的 Codex 任务中授权该模型"))?;
        if interactive && query.starts_with("/交接 ") {
            if let Some(answer) = &last {
                println!("保存上次回复 7 天，允许项目外部模型读取？输入「确认」继续。");
                let mut confirm = String::new();
                io::stdin().read_line(&mut confirm)?;
                if confirm.trim() == "确认" {
                    lock(&db)?.call(&key,"handoff.save",&json!({"projectId":pid,"title":&query["/交接 ".len()..],"content":answer,"visibility":"external","savedFromCodex":model}))?;
                    last = None;
                    println!("交接已保存");
                }
            } else {
                println!("请先完成一次提问。")
            }
            continue;
        }
        let request = json!({"projectId":pid,"model":model,"query":query,"grantId":g["id"],"taskId":opts("--task")});
        let preview = lock(&db)?.call(&key, "memory.preview", &request)?;
        if let Some(choices) = preview["choices"].as_array() {
            for c in choices {
                eprintln!(
                    "{}  {}  --task {}",
                    clean(s(&c["title"])),
                    clean(s(&c["summary"])),
                    clean(s(&c["taskId"]))
                )
            }
            return Err(err(409, "请指定一份交接"));
        }
        let reply = codex::ask(db.clone(), key.clone(), request, Arc::new(codex::Codex)).await?;
        eprintln!(
            "读取 {} 条记忆 {} → 启动 {} {}",
            reply["sources"].as_array().unwrap().len(),
            reply["loadedAt"],
            model,
            reply["launchedAt"]
        );
        println!("{}", clean(s(&reply["answer"])));
        if !interactive {
            break;
        }
        last = Some(reply["answer"].clone());
    }
    Ok(())
}
