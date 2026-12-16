use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Servidor local que sirve la interfaz y la API de Nexo.
const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:4000";

/// Se pone a true cuando el usuario elige «Salir» para permitir cerrar la ventana.
static QUITTING: AtomicBool = AtomicBool::new(false);

fn server_url() -> String {
    std::env::var("NEXO_URL")
        .ok()
        .map(|value| value.trim().trim_end_matches('/').to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_SERVER_URL.to_string())
}

/// Comprueba que el servidor acepte conexiones TCP en el host y puerto de la URL.
fn server_reachable(url: &str) -> bool {
    let without_scheme = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .unwrap_or(url);
    let host_port = without_scheme.split('/').next().unwrap_or(without_scheme);
    let default_port = if url.starts_with("https://") { 443 } else { 80 };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((host, port)) => match port.parse::<u16>() {
            Ok(port) => (host, port),
            Err(_) => return false,
        },
        None => (host_port, default_port),
    };
    if host.is_empty() {
        return false;
    }
    let target = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let Ok(addresses) = target.to_socket_addrs() else {
        return false;
    };
    addresses.into_iter().any(|address| {
        TcpStream::connect_timeout(&address, Duration::from_millis(700)).is_ok()
    })
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

fn quit(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn emit(app: &AppHandle, event: &str) {
    let _ = app.emit(event, ());
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let nexo = Submenu::with_items(
        app,
        "Nexo",
        true,
        &[
            &MenuItem::with_id(
                app,
                "view-reload",
                "Recargar la ventana",
                true,
                Some("CmdOrCtrl+R"),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "menu-quit", "Salir de Nexo", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    let edit = Submenu::with_items(
        app,
        "Editar",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("Deshacer"))?,
            &PredefinedMenuItem::redo(app, Some("Rehacer"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Cortar"))?,
            &PredefinedMenuItem::copy(app, Some("Copiar"))?,
            &PredefinedMenuItem::paste(app, Some("Pegar"))?,
            &PredefinedMenuItem::select_all(app, Some("Seleccionar todo"))?,
        ],
    )?;

    let go = Submenu::with_items(
        app,
        "Ir",
        true,
        &[
            &MenuItem::with_id(app, "nav-palette", "Buscar o saltar a…", true, None::<&str>)?,
            &MenuItem::with_id(app, "nav-activity", "Actividad", true, None::<&str>)?,
            &MenuItem::with_id(app, "nav-saved", "Mensajes guardados", true, None::<&str>)?,
            &MenuItem::with_id(app, "nav-search", "Buscar en el canal", true, None::<&str>)?,
        ],
    )?;

    let reload_f5 = MenuItem::with_id(app, "view-reload-f5", "Recargar", true, Some("F5"))?;
    let mut view_items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&reload_f5];
    let fullscreen = MenuItem::with_id(
        app,
        "view-fullscreen",
        "Pantalla completa",
        true,
        Some("F11"),
    )?;
    let theme = MenuItem::with_id(
        app,
        "view-theme",
        "Cambiar tema claro u oscuro",
        true,
        None::<&str>,
    )?;
    let density = MenuItem::with_id(
        app,
        "view-density",
        "Alternar modo compacto",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    view_items.push(&fullscreen);
    view_items.push(&separator);
    view_items.push(&theme);
    view_items.push(&density);
    #[cfg(debug_assertions)]
    let devtools = MenuItem::with_id(
        app,
        "view-devtools",
        "Herramientas de desarrollo",
        true,
        Some("F12"),
    )?;
    #[cfg(debug_assertions)]
    view_items.push(&devtools);
    let view = Submenu::with_items(app, "Ver", true, &view_items)?;

    let help = Submenu::with_items(
        app,
        "Ayuda",
        true,
        &[
            &MenuItem::with_id(
                app,
                "help-shortcuts",
                "Atajos de teclado",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "help-about", "Acerca de Nexo", true, None::<&str>)?,
        ],
    )?;

    Menu::with_items(app, &[&nexo, &edit, &go, &view, &help])
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "Abrir Nexo", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "tray-hide", "Ocultar Nexo", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray-quit", "Salir", true, None::<&str>)?;
    let tray_menu = Menu::with_items(
        app,
        &[
            &show,
            &hide,
            &PredefinedMenuItem::separator(app)?,
            &quit_item,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id("nexo-tray")
        .tooltip("Nexo")
        .menu(&tray_menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn show_about(app: &AppHandle) {
    let version = app.package_info().version.to_string();
    app.dialog()
        .message(format!(
            "Nexo {version}\nConversaciones que mueven cosas.\n\nCliente de escritorio open source (AGPL-3.0).\nSe conecta al servidor indicado en NEXO_URL o, por defecto, a {DEFAULT_SERVER_URL}."
        ))
        .title("Acerca de Nexo")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCustom("Cerrar".to_string()))
        .show(|_| {});
}

fn reload_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.location.reload()");
    }
}

fn toggle_fullscreen(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let is_fullscreen = window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(!is_fullscreen);
    }
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        "menu-quit" | "tray-quit" => quit(app),
        "tray-show" => show_main(app),
        "tray-hide" => hide_main(app),
        "view-reload" | "view-reload-f5" => reload_window(app),
        "view-fullscreen" => toggle_fullscreen(app),
        "view-theme" => emit(app, "nexo://toggle-theme"),
        "view-density" => emit(app, "nexo://toggle-density"),
        "nav-palette" => {
            show_main(app);
            emit(app, "nexo://open-palette");
        }
        "nav-activity" => {
            show_main(app);
            emit(app, "nexo://open-activity");
        }
        "nav-saved" => {
            show_main(app);
            emit(app, "nexo://open-saved");
        }
        "nav-search" => {
            show_main(app);
            emit(app, "nexo://open-search");
        }
        "help-shortcuts" => {
            show_main(app);
            emit(app, "nexo://open-shortcuts");
        }
        "help-about" => show_about(app),
        #[cfg(debug_assertions)]
        "view-devtools" => {
            if let Some(window) = app.get_webview_window("main") {
                if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
        }
        _ => {}
    }
}

/// Espera a que el servidor responda, navega a su interfaz y muestra la ventana.
/// Si no está disponible, ofrece reintentar o salir con un diálogo nativo.
fn start_server_watch(app: AppHandle) {
    std::thread::spawn(move || {
        let url = server_url();
        loop {
            if server_reachable(&url) {
                if let Some(window) = app.get_webview_window("main") {
                    if let Ok(parsed) = url.parse() {
                        let _ = window.navigate(parsed);
                    }
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                break;
            }
            let (tx, rx) = mpsc::channel::<bool>();
            let message = format!(
                "No se pudo conectar con el servidor de Nexo en {url}.\n\nArranca el servidor con «pnpm start» en la carpeta del proyecto o define la variable de entorno NEXO_URL con la dirección correcta.\n\nPulsa «Reintentar» para volver a probar o «Salir» para cerrar."
            );
            app.dialog()
                .message(message)
                .title("Nexo")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Reintentar".to_string(),
                    "Salir".to_string(),
                ))
                .show(move |retry| {
                    let _ = tx.send(retry);
                });
            match rx.recv() {
                Ok(true) => continue,
                _ => {
                    QUITTING.store(true, Ordering::SeqCst);
                    app.exit(0);
                    break;
                }
            }
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .on_menu_event(|app, event| handle_menu_event(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let menu = build_app_menu(&handle)?;
            app.set_menu(menu)?;
            build_tray(&handle)?;
            start_server_watch(handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al iniciar Nexo");
}
