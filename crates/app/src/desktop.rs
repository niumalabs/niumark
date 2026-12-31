use base64::{Engine as _, engine::general_purpose::STANDARD};
use niumark::{Store, data_dir, s, workspace};
use niumark_core::{Result, err};
use objc2_service_management::{SMAppService, SMAppServiceStatus};
use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
use serde_json::Value;
use std::{env, path::PathBuf};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopWindowTarget},
    platform::macos::{ActivationPolicy, EventLoopExtMacOS},
    window::{Window, WindowBuilder},
};
use tray_icon::{
    TrayIconBuilder,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
};
use wry::{WebView, WebViewBuilder};

enum Action {
    Menu(String),
    Message(String),
}
type Proxy = tao::event_loop::EventLoopProxy<Action>;
pub fn alert(text: &str) {
    MessageDialog::new()
        .set_title("牛马知微 · NiuMark")
        .set_description(text)
        .show();
}
pub fn legacy() -> Result<Option<PathBuf>> {
    let path = PathBuf::from(env::var_os("HOME").unwrap_or_default())
        .join("SourceCode/niumark/.local/niumark.sqlite");
    if data_dir().join("niumark.sqlite").exists() || !path.is_file() {
        return Ok(None);
    }
    let answer = MessageDialog::new()
        .set_title("发现牛马知微 0.1 工作区")
        .set_description(
            "请先退出旧版。复制会保留原文件，将项目、记忆、历史与已有授权迁移至本机加密工作区。",
        )
        .set_buttons(MessageButtons::YesNoCancelCustom(
            "复制并加密".into(),
            "使用空白工作区".into(),
            "退出".into(),
        ))
        .show();
    match answer {
        MessageDialogResult::Custom(t) if t == "复制并加密" => Ok(Some(path)),
        MessageDialogResult::Custom(t) if t == "使用空白工作区" => Ok(None),
        MessageDialogResult::Yes => Ok(Some(path)),
        MessageDialogResult::No => Ok(None),
        _ => std::process::exit(0),
    }
}
fn toggle(item: &CheckMenuItem) {
    // SMAppService methods run on the AppKit event loop and have no borrowed inputs.
    unsafe {
        let service = SMAppService::mainAppService();
        let result = match service.status() {
            SMAppServiceStatus::Enabled => service.unregisterAndReturnError(),
            SMAppServiceStatus::RequiresApproval => {
                SMAppService::openSystemSettingsLoginItems();
                Ok(())
            }
            _ => service.registerAndReturnError(),
        };
        item.set_checked(service.status() == SMAppServiceStatus::Enabled);
        if result.is_err() {
            alert("无法更改登录项，请确认已安装到应用程序目录，并检查系统设置。")
        }
    }
}
fn show(
    target: &EventLoopWindowTarget<Action>,
    proxy: Proxy,
    db: &Store,
    port: u16,
    smoke: bool,
) -> Result<(WebView, Window)> {
    let window = WindowBuilder::new()
        .with_title("牛马知微 · NiuMark")
        .with_visible(!smoke)
        .with_inner_size(LogicalSize::new(1240.0, 800.0))
        .with_min_inner_size(LogicalSize::new(390.0, 510.0))
        .build(target)
        .map_err(|_| err(500, "窗口初始化失败"))?;
    let origin = format!("http://127.0.0.1:{port}/");
    let link = workspace::link(db, port)?;
    let web = WebViewBuilder::new()
        .with_url(&link)
        .with_incognito(true)
        .with_initialization_script("window.niumarkDesktop = true")
        .with_navigation_handler(move |url| url.starts_with(&origin))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |msg| {
            let _ = proxy.send_event(Action::Message(msg.into_body()));
        })
        .build(&window)
        .map_err(|_| err(500, "无法打开系统 WebView"))?;
    if !smoke {
        window.set_focus()
    }
    Ok((web, window))
}
fn save(msg: &Value) -> Result<()> {
    let name = match s(&msg["format"]) {
        "json" => "NiuMark.json",
        "md" => "NiuMark.md",
        "nmk" => "NiuMark.nmk",
        _ => return Err(err(400, "无效导出类型")),
    };
    if let Some(path) = rfd::FileDialog::new().set_file_name(name).save_file() {
        let data = STANDARD
            .decode(s(&msg["data"]))
            .map_err(|_| err(400, "无效导出文件"))?;
        use std::io::Write;
        let mut f = tempfile::NamedTempFile::new_in(path.parent().ok_or(err(400, "无效路径"))?)?;
        f.write_all(&data)?;
        f.as_file().sync_all()?;
        f.persist(path).map_err(|_| err(500, "无法保存导出文件"))?;
    }
    Ok(())
}
pub fn launch(db: Store, port: u16, smoke: bool) -> Result<()> {
    let mut event_loop = EventLoopBuilder::<Action>::with_user_event().build();
    event_loop.set_activation_policy(ActivationPolicy::Accessory);
    let proxy = event_loop.create_proxy();
    let events = proxy.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        let _ = events.send_event(Action::Menu(event.id.0));
    }));
    let menu = Menu::new();
    // The selector has no input and its retained service lives through this call.
    let enabled =
        !smoke && unsafe { SMAppService::mainAppService().status() == SMAppServiceStatus::Enabled };
    let login = CheckMenuItem::with_id("login", "登录时启动", true, enabled, None);
    menu.append_items(&[
        &MenuItem::with_id("open", "打开记忆中心", true, None),
        &MenuItem::with_id("refresh", "重新打开工作区", true, None),
        &MenuItem::with_id("data", "打开数据目录", true, None),
        &login,
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id("quit", "退出牛马知微", true, None),
    ])
    .map_err(|_| err(500, "菜单初始化失败"))?;
    let appmenu = Menu::new();
    let edit = Submenu::new("编辑", true);
    edit.append_items(&[
        &PredefinedMenuItem::undo(None),
        &PredefinedMenuItem::redo(None),
        &PredefinedMenuItem::cut(None),
        &PredefinedMenuItem::copy(None),
        &PredefinedMenuItem::paste(None),
        &PredefinedMenuItem::select_all(None),
    ])
    .ok();
    appmenu.append(&edit).ok();
    appmenu.init_for_nsapp();
    let tray = TrayIconBuilder::new()
        .with_title("知微")
        .with_tooltip("牛马知微 · NiuMark")
        .with_menu(Box::new(menu))
        .build()
        .map_err(|_| err(500, "菜单栏初始化失败"))?;
    let mut view = None;
    let mut reopened = false;
    if smoke {
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(25));
            eprintln!("窗口启动超时");
            std::process::exit(2)
        });
    }
    event_loop.run(move |event, target, flow| {
        let _keep = (&tray, &appmenu);
        *flow = ControlFlow::Wait;
        let mut open = false;
        match event {
            Event::NewEvents(StartCause::Init) | Event::Reopen { .. } => open = true,
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                view = None;
            }
            Event::UserEvent(Action::Message(message)) => {
                if message == "ready" && smoke {
                    if reopened {
                        println!("NiuMark desktop smoke OK (open, release, reopen)");
                        *flow = ControlFlow::Exit
                    } else {
                        reopened = true;
                        view = None;
                        open = true;
                    }
                }
                if message == "refresh" {
                    view = None;
                    open = true;
                }
                if let Ok(msg) = serde_json::from_str::<Value>(&message)
                    && msg["op"] == "save"
                    && let Err(e) = save(&msg)
                {
                    alert(&e.message)
                }
            }
            Event::UserEvent(Action::Menu(command)) => match command.as_str() {
                "open" => open = true,
                "refresh" => {
                    view = None;
                    open = true
                }
                "data" => {
                    let _ = std::process::Command::new("/usr/bin/open")
                        .arg(data_dir())
                        .spawn();
                }
                "login" => toggle(&login),
                "quit" => *flow = ControlFlow::Exit,
                _ => (),
            },
            _ => (),
        }
        if open {
            if let Some((_, window)) = &view {
                let window: &Window = window;
                window.set_visible(true);
                window.set_focus();
            } else {
                match show(target, proxy.clone(), &db, port, smoke) {
                    Ok(pair) => view = Some(pair),
                    Err(e) => {
                        if smoke {
                            eprintln!("{e}");
                            std::process::exit(2)
                        }
                        alert(&e.message)
                    }
                }
            }
        }
    })
}
