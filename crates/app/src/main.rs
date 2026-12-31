#[cfg(target_os = "macos")]
mod desktop;
use niumark::{Store, http::StateData, lock, workspace};
use niumark_core::{Result, err};
use std::{
    env,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{net::TcpListener, runtime::Runtime};
fn main() {
    // Set process-private defaults before any secondary thread can create files.
    unsafe {
        libc::umask(0o077);
    }
    let args: Vec<_> = env::args().skip(1).collect();
    let mode = args.first().map(String::as_str).unwrap_or("desktop");
    if let Err(e) = run(mode, &args) {
        eprintln!("牛马知微 · {e}");
        #[cfg(target_os = "macos")]
        if mode == "desktop" {
            desktop::alert(&e.message)
        }
        std::process::exit(1)
    }
}
fn run(mode: &str, args: &[String]) -> Result<()> {
    let root = || {
        args.get(1)
            .map(String::as_str)
            .ok_or(err(400, "缺少项目目录"))
    };
    match mode {
        "verify-workspace-copy" => {
            niumark_core::vault::verify_copy(&niumark::data_dir(), std::path::Path::new(root()?))?;
            println!("隔离恢复、加密库完整性、版本历史和项目备份检查通过。");
            return Ok(());
        }
        "hook" => {
            workspace::hook(root()?);
            return Ok(());
        }
        "install-hooks" => {
            let remove = args.get(2).is_some_and(|v| v == "--remove");
            niumark_core::configure_hooks(root()?, remove)?;
            println!(
                "{}",
                if remove {
                    "已移除本项目知微钩子"
                } else {
                    "已合并项目钩子，请在 Codex 中审阅并信任后新建会话。"
                }
            );
            return Ok(());
        }
        "mcp" => return niumark::mcp::run(),
        "migrate" => {
            workspace::open(true, Some(PathBuf::from(root()?)))?;
            println!("迁移已完成，旧文件已保留。");
            return Ok(());
        }
        "version" | "--version" => {
            println!("NiuMark {}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        "codex" | "desktop" | "--smoke-test" | "serve" | "demo" => (),
        _ => {
            return Err(err(
                400,
                "命令可选 desktop、serve、demo、codex、install-hooks、mcp、migrate、verify-workspace-copy",
            ));
        }
    }
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?;
    if mode == "codex" {
        return rt.block_on(workspace::terminal(&args[1..]));
    }
    let demo = mode == "demo";
    let smoke = mode == "--smoke-test";
    if smoke
        && (env::var_os("NIUMARK_DATA").is_none() || env::var_os("NIUMARK_PASSPHRASE").is_none())
    {
        return Err(err(400, "自检需要隔离目录及口令"));
    }
    let port = env::var("NIUMARK_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(if demo { 47832 } else { 47831 });
    let socket = rt
        .block_on(TcpListener::bind(("127.0.0.1", port)))
        .map_err(|_| err(409, "本机端口已占用，请先退出已有的知微服务"))?;
    let port = socket.local_addr()?.port();
    let legacy = env::var_os("NIUMARK_LEGACY")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let legacy = if mode == "desktop" && env::var_os("NIUMARK_DATA").is_none() && legacy.is_none() {
        desktop::legacy()?
    } else {
        legacy
    };
    let db = Arc::new(Mutex::new(if demo {
        workspace::demo()?
    } else {
        workspace::open(true, legacy)?
    }));
    start(&rt, db.clone(), port, demo, socket);
    #[cfg(target_os = "macos")]
    if mode == "desktop" || smoke {
        return desktop::launch(db, port, smoke);
    }
    // A supervisor may stop the service as soon as it reads the first link.
    // Register both handlers under the runtime before announcing readiness.
    let (mut term, mut interrupt) = {
        let _guard = rt.enter();
        use tokio::signal::unix::{SignalKind, signal};
        (
            signal(SignalKind::terminate())?,
            signal(SignalKind::interrupt())?,
        )
    };
    println!("牛马知微 · 私密入口有效 12 小时，请勿转发。按回车获取新入口。");
    println!("{}", workspace::link(&db, port)?);
    std::thread::spawn(move || {
        for line in std::io::stdin().lines() {
            if line.is_err() {
                break;
            }
            if let Ok(link) = workspace::link(&db, port) {
                println!("{link}")
            }
        }
    });
    rt.block_on(async {
        tokio::select! {_=interrupt.recv()=>(),_=term.recv()=>()}
        Ok(())
    })
}
fn start(rt: &Runtime, db: Store, port: u16, demo: bool, socket: TcpListener) {
    let state = StateData::new(db.clone(), port, demo);
    rt.spawn(async move {
        let mut listener = socket;
        loop {
            let server = state.clone().router();
            let handle = tokio::spawn(async move { axum::serve(listener, server).await });
            let _ = handle.await;
            listener = loop {
                tokio::time::sleep(Duration::from_secs(2)).await;
                if let Ok(l) = TcpListener::bind(("127.0.0.1", port)).await {
                    break l;
                }
            };
        }
    });
    if !demo {
        rt.spawn(async move {
            loop {
                let db = db.clone();
                if niumark::blocking(move || lock(&db)?.backup_due())
                    .await
                    .is_err()
                {
                    eprintln!("自动备份检查失败")
                }
                tokio::time::sleep(Duration::from_secs(3600)).await;
            }
        });
    }
}
