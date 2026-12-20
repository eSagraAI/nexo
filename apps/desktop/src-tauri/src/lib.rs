use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Error as UpdateError, Update, UpdaterExt};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

/// Servidor local por defecto cuando la app no arranca su propio proceso.
const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:4000";

/// Se pone a true cuando el usuario elige «Salir» para permitir cerrar la ventana.
static QUITTING: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct ServerRuntime {
    child: Mutex<Option<Child>>,
    url: Mutex<String>,
    data_dir: PathBuf,
    managed: AtomicBool,
}

/// Actualización encontrada en la última comprobación, lista para descargar e instalar.
struct PendingUpdate(Mutex<Option<Update>>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    current_version: String,
    version: String,
    notes: Option<String>,
    date: Option<String>,
    size: Option<u64>,
    release_url: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    phase: String,
    downloaded: u64,
    total: Option<u64>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    version: String,
    server_url: String,
    data_dir: String,
    managed_server: bool,
}

fn override_server_url() -> Option<String> {
    std::env::var("NEXO_URL")
        .ok()
        .map(|value| value.trim().trim_end_matches('/').to_string())
        .filter(|value| !value.is_empty())
}

fn server_url() -> String {
    override_server_url().unwrap_or_else(|| DEFAULT_SERVER_URL.to_string())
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

fn wait_reachable(url: &str, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if server_reachable(url) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// Petición HTTP GET sencilla para comprobar el endpoint /api/health local.
fn http_get(url: &str, timeout: Duration) -> Option<(u16, String)> {
    let rest = url.strip_prefix("http://")?;
    let (host_port, path) = match rest.split_once('/') {
        Some((host, tail)) => (host, format!("/{tail}")),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((host, raw_port)) => (host, raw_port.parse::<u16>().ok()?),
        None => (host_port, 80),
    };
    if host.is_empty() {
        return None;
    }
    let target = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let addresses = target.to_socket_addrs().ok()?;
    let mut stream = None;
    for address in addresses {
        if let Ok(connection) = TcpStream::connect_timeout(&address, timeout) {
            stream = Some(connection);
            break;
        }
    }
    let mut stream = stream?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {host_port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut raw = Vec::new();
    let _ = stream.take(8192).read_to_end(&mut raw);
    let response = String::from_utf8_lossy(&raw);
    let (head, body) = response.split_once("\r\n\r\n")?;
    let status = head.split_whitespace().nth(1)?.parse::<u16>().ok()?;
    Some((status, body.to_string()))
}

fn nexo_health(url: &str, timeout: Duration) -> bool {
    let endpoint = format!("{}/api/health", url.trim_end_matches('/'));
    matches!(
        http_get(&endpoint, timeout),
        Some((200, body)) if body.contains("\"name\":\"Nexo\"")
    )
}

fn resolve_data_dir(app: &AppHandle) -> PathBuf {
    if let Ok(value) = std::env::var("NEXO_DATA_DIR") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    #[cfg(target_os = "windows")]
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.trim().is_empty() {
            return PathBuf::from(local).join("NexoData");
        }
    }
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("NexoData")
}

/// Busca el Node y el servidor incluidos como recursos de la app instalada.
fn find_bundled_server(app: &AppHandle) -> Option<(PathBuf, PathBuf, PathBuf)> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        roots.push(dir.join("resources"));
        roots.push(dir);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            roots.push(parent.join("resources"));
            roots.push(parent.to_path_buf());
        }
    }
    roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    let node_name = if cfg!(windows) { "node.exe" } else { "node" };
    for root in roots {
        let node = root.join("server").join(node_name);
        let script = root.join("server").join("dist").join("index.js");
        let web = root.join("web");
        if node.is_file() && script.is_file() && web.join("index.html").is_file() {
            return Some((node, script, web));
        }
    }
    None
}

fn port_is_free(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn pick_server_port() -> u16 {
    if port_is_free(4000) {
        return 4000;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|address| address.port())
        .unwrap_or(4100)
}

fn stop_server_inner(state: &ServerRuntime) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    state.managed.store(false, Ordering::SeqCst);
}

fn stop_server(app: &AppHandle) {
    if let Some(state) = app.try_state::<ServerRuntime>() {
        stop_server_inner(&state);
    }
}

fn spawn_bundled_server(app: &AppHandle, state: &ServerRuntime) -> Result<String, String> {
    let (node, script, web) = find_bundled_server(app)
        .ok_or_else(|| "No se encontró el servidor incluido de Nexo.".to_string())?;
    fs::create_dir_all(&state.data_dir).map_err(|error| {
        format!(
            "No se pudo crear la carpeta de datos {}: {error}",
            state.data_dir.display()
        )
    })?;
    let log_path = state.data_dir.join("server.log");
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| {
            format!(
                "No se pudo abrir el registro del servidor {}: {error}",
                log_path.display()
            )
        })?;
    let log_err = log.try_clone().map_err(|error| error.to_string())?;
    let port = pick_server_port();
    let mut command = Command::new(&node);
    command
        .arg(&script)
        .current_dir(
            script
                .parent()
                .and_then(|dist| dist.parent())
                .unwrap_or_else(|| Path::new(".")),
        )
        .env("NEXO_DATA_DIR", &state.data_dir)
        .env("NEXO_WEB_DIST_DIR", &web)
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("NODE_ENV", "production")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    #[cfg(target_os = "windows")]
    command.creation_flags(CREATE_NO_WINDOW);
    let child = command
        .spawn()
        .map_err(|error| format!("No se pudo iniciar el servidor local de Nexo: {error}"))?;
    let url = format!("http://127.0.0.1:{port}");
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }
    if let Ok(mut guard) = state.url.lock() {
        *guard = url.clone();
    }
    state.managed.store(true, Ordering::SeqCst);
    Ok(url)
}

fn ensure_server(app: &AppHandle, state: &ServerRuntime) -> Result<String, String> {
    if let Some(url) = override_server_url() {
        if let Ok(mut guard) = state.url.lock() {
            *guard = url.clone();
        }
        state.managed.store(false, Ordering::SeqCst);
        return Ok(url);
    }
    let default_url = DEFAULT_SERVER_URL.to_string();
    if nexo_health(&default_url, Duration::from_millis(800)) {
        if let Ok(mut guard) = state.url.lock() {
            *guard = default_url.clone();
        }
        state.managed.store(false, Ordering::SeqCst);
        return Ok(default_url);
    }
    let existing = {
        let mut guard = state.child.lock().expect("cerrojo del servidor");
        match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(None) => state.url.lock().ok().map(|value| value.clone()),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    *guard = None;
                    None
                }
            },
            None => None,
        }
    };
    if let Some(url) = existing {
        if nexo_health(&url, Duration::from_millis(800)) {
            return Ok(url);
        }
        stop_server_inner(state);
    }
    if find_bundled_server(app).is_none() {
        return Err(format!(
            "No se encontró el servidor local de Nexo. Arranca el servidor con «pnpm start» en la carpeta del proyecto o define la variable de entorno NEXO_URL con la dirección correcta.\n\nSi estás usando la app instalada, vuelve a instalarla."
        ));
    }
    spawn_bundled_server(app, state)
}

fn wait_for_managed_server(
    state: &ServerRuntime,
    url: &str,
    timeout: Duration,
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    loop {
        if nexo_health(url, Duration::from_millis(700)) {
            return Ok(());
        }
        {
            let mut guard = state.child.lock().expect("cerrojo del servidor");
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    *guard = None;
                    return Err(format!(
                        "El servidor local de Nexo terminó inesperadamente ({status}).\n\nRevisa el registro en {}.",
                        state.data_dir.join("server.log").display()
                    ));
                }
            }
        }
        if Instant::now() >= deadline {
            stop_server_inner(state);
            return Err(format!(
                "El servidor local de Nexo no respondió a tiempo.\n\nRevisa el registro en {}.",
                state.data_dir.join("server.log").display()
            ));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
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
    stop_server(app);
    app.exit(0);
}

fn emit(app: &AppHandle, event: &str) {
    let _ = app.emit(event, ());
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let version = app.package_info().version.to_string();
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

    let about_label = format!("Acerca de Nexo {version}");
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
            &MenuItem::with_id(
                app,
                "help-check-updates",
                "Buscar actualizaciones",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "help-about", &about_label, true, None::<&str>)?,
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
    let details = app
        .try_state::<ServerRuntime>()
        .map(|state| {
            let url = state
                .url
                .lock()
                .map(|value| value.clone())
                .unwrap_or_default();
            let url = if url.is_empty() { server_url() } else { url };
            let mode = if state.managed.load(Ordering::SeqCst) {
                "Servidor local incluido"
            } else {
                "Servidor conectado"
            };
            format!("{mode}: {url}\nDatos: {}", state.data_dir.display())
        })
        .unwrap_or_else(|| format!("Servidor: {}", server_url()));
    app.dialog()
        .message(format!(
            "Nexo {version}\nConversaciones que mueven cosas.\n\nApp de escritorio open source (AGPL-3.0).\n{details}"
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
        "help-check-updates" => {
            show_main(app);
            emit(app, "nexo://check-updates");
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

fn show_loaded_window(app: &AppHandle, url: &str) {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(parsed) = url.parse() {
            let _ = window.navigate(parsed);
        }
        let _ = window.set_title(&format!("Nexo {}", app.package_info().version));
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Arranca el servidor incluido si hace falta, reutiliza uno existente en el puerto
/// por defecto y navega a la interfaz cuando está lista.
fn start_server_watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        let result = {
            let state = app.state::<ServerRuntime>();
            match ensure_server(&app, &state) {
                Ok(url) => {
                    if override_server_url().is_some() {
                        if wait_reachable(&url, Duration::from_secs(8)) {
                            Ok(url)
                        } else {
                            Err(format!(
                                "No se pudo conectar con el servidor de Nexo en {url}.\n\nArranca el servidor con «pnpm start» en la carpeta del proyecto o define la variable de entorno NEXO_URL con la dirección correcta."
                            ))
                        }
                    } else if state.managed.load(Ordering::SeqCst) {
                        wait_for_managed_server(&state, &url, Duration::from_secs(30))
                            .map(|()| url)
                    } else {
                        Ok(url)
                    }
                }
                Err(message) => Err(message),
            }
        };
        match result {
            Ok(url) => {
                if let Some(state) = app.try_state::<ServerRuntime>() {
                    if let Ok(mut guard) = state.url.lock() {
                        *guard = url.clone();
                    }
                }
                show_loaded_window(&app, &url);
                break;
            }
            Err(message) => {
                if let Some(state) = app.try_state::<ServerRuntime>() {
                    stop_server_inner(&state);
                }
                let (tx, rx) = mpsc::channel::<bool>();
                let full = format!(
                    "{message}\n\nPulsa «Reintentar» para volver a probar o «Salir» para cerrar."
                );
                app.dialog()
                    .message(full)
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
        }
    });
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut output = Vec::with_capacity(input.len() * 3 / 4);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        if byte == b'=' || byte == b'\n' || byte == b'\r' {
            continue;
        }
        let value = match byte {
            b'A'..=b'Z' => (byte - b'A') as u32,
            b'a'..=b'z' => (byte - b'a' + 26) as u32,
            b'0'..=b'9' => (byte - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("Los datos de la descarga no son válidos.".to_string()),
        };
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            output.push(((buffer >> bits) & 0xff) as u8);
            buffer &= if bits == 0 { 0 } else { (1 << bits) - 1 };
        }
    }
    Ok(output)
}

fn sanitize_file_name(input: &str) -> String {
    let base = input.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|character| {
            if character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
            {
                '_'
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "nexo-descarga".to_string()
    } else {
        trimmed
    }
}

fn launch_external(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn desktop_info(app: AppHandle, state: State<'_, ServerRuntime>) -> DesktopInfo {
    let mut url = state
        .url
        .lock()
        .map(|value| value.clone())
        .unwrap_or_default();
    if url.is_empty() {
        url = server_url();
    }
    DesktopInfo {
        version: app.package_info().version.to_string(),
        server_url: url,
        data_dir: state.data_dir.to_string_lossy().into_owned(),
        managed_server: state.managed.load(Ordering::SeqCst),
    }
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let allowed = trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("mailto:");
    if !allowed || trimmed.chars().any(|character| character.is_control() || character == '"') {
        return Err("Enlace no permitido.".to_string());
    }
    launch_external(trimmed)
}

#[tauri::command]
async fn pick_save_path(app: AppHandle, default_name: String) -> Option<String> {
    let name = sanitize_file_name(&default_name);
    let (tx, rx) = mpsc::channel();
    let mut dialog = app.dialog().file();
    if let Ok(downloads) = app.path().download_dir() {
        if downloads.is_dir() {
            dialog = dialog.set_directory(downloads);
        }
    }
    dialog.set_file_name(name).save_file(move |path| {
        let _ = tx.send(path);
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten()
        .and_then(|file| file.into_path().ok())
        .map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
fn write_download_chunk(path: String, chunk: String, append: bool) -> Result<(), String> {
    let bytes = if chunk.is_empty() {
        Vec::new()
    } else {
        decode_base64(&chunk)?
    };
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&path)
        .map_err(|error| format!("No se pudo guardar el archivo: {error}"))?;
    file.write_all(&bytes)
        .map_err(|error| format!("No se pudo escribir el archivo: {error}"))?;
    Ok(())
}

#[tauri::command]
fn desktop_quit(app: AppHandle) {
    quit(&app);
}

fn check_update_error(error: &UpdateError) -> String {
    match error {
        UpdateError::Reqwest(_) | UpdateError::Network(_) => {
            "No se pudo conectar con GitHub. Comprueba tu conexión a Internet y vuelve a intentarlo."
                .to_string()
        }
        UpdateError::Minisign(_)
        | UpdateError::Base64(_)
        | UpdateError::SignatureUtf8(_)
        | UpdateError::SignedVersionMismatch { .. }
        | UpdateError::MissingSignedVersion => {
            "La firma de la actualización no es válida. No se ha instalado nada.".to_string()
        }
        UpdateError::TargetNotFound(_)
        | UpdateError::TargetsNotFound(_)
        | UpdateError::UnsupportedArch
        | UpdateError::UnsupportedOs => {
            "Esta actualización no está disponible para tu sistema.".to_string()
        }
        _ => "No se pudo comprobar si hay una versión nueva. Inténtalo de nuevo más tarde."
            .to_string(),
    }
}

fn install_update_error(error: &UpdateError) -> String {
    match error {
        UpdateError::Reqwest(_) | UpdateError::Network(_) => {
            "Se interrumpió la descarga de la actualización. Comprueba tu conexión a Internet y vuelve a intentarlo."
                .to_string()
        }
        UpdateError::Minisign(_)
        | UpdateError::Base64(_)
        | UpdateError::SignatureUtf8(_)
        | UpdateError::SignedVersionMismatch { .. }
        | UpdateError::MissingSignedVersion => {
            "La firma de la actualización no es válida. No se ha instalado nada.".to_string()
        }
        UpdateError::Io(_) | UpdateError::PreviousAppNotRestored(_) => {
            "No se pudo instalar la actualización. Cierra otras ventanas de Nexo y vuelve a intentarlo."
                .to_string()
        }
        _ => "No se pudo instalar la actualización. Vuelve a intentarlo más tarde.".to_string(),
    }
}

/// Comprueba si hay una versión nueva en GitHub Releases y guarda la actualización pendiente.
#[tauri::command]
async fn desktop_update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let app_before_exit = app.clone();
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(25))
        .on_before_exit(move || {
            stop_server(&app_before_exit);
        })
        .build()
        .map_err(|error| check_update_error(&error))?;
    let update = match updater.check().await {
        Ok(update) => update,
        // Un 404 (todavía sin latest.json) equivale a no tener actualizaciones publicadas.
        Err(UpdateError::ReleaseNotFound) => None,
        Err(error) => return Err(check_update_error(&error)),
    };
    let Some(update) = update else {
        if let Ok(mut pending) = app.state::<PendingUpdate>().0.lock() {
            *pending = None;
        }
        return Ok(None);
    };
    let size = update
        .raw_json
        .get("platforms")
        .and_then(|platforms| platforms.get(&update.target))
        .and_then(|platform| platform.get("size"))
        .and_then(|value| value.as_u64());
    let info = UpdateInfo {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        notes: update.body.clone(),
        date: update.date.map(|date| date.to_string()),
        size,
        release_url: format!(
            "https://github.com/eSagraAI/nexo/releases/tag/v{}",
            update.version
        ),
    };
    let state = app.state::<PendingUpdate>();
    let mut pending = state
        .0
        .lock()
        .map_err(|_| "No se pudo preparar la actualización.".to_string())?;
    *pending = Some(update);
    Ok(Some(info))
}

fn emit_update_progress(app: &AppHandle, phase: &str, downloaded: u64, total: Option<u64>) {
    let _ = app.emit(
        "nexo://update-progress",
        UpdateProgress {
            phase: phase.to_string(),
            downloaded,
            total,
        },
    );
}

/// Descarga, verifica la firma e instala la actualización pendiente. En Windows, el
/// instalador NSIS se ejecuta en silencio y vuelve a abrir Nexo al terminar.
#[tauri::command]
async fn desktop_update_install(app: AppHandle) -> Result<(), String> {
    let update = {
        let state = app.state::<PendingUpdate>();
        let mut pending = state
            .0
            .lock()
            .map_err(|_| "No se pudo preparar la actualización.".to_string())?;
        pending.take()
    }
    .ok_or_else(|| "No hay ninguna actualización pendiente. Vuelve a buscar actualizaciones.".to_string())?;
    let progress_app = app.clone();
    let install_app = app.clone();
    let mut downloaded = 0u64;
    let result = update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                emit_update_progress(&progress_app, "downloading", downloaded, content_length);
            },
            move || {
                emit_update_progress(&install_app, "installing", downloaded, None);
            },
        )
        .await;
    match result {
        Ok(()) => app.restart(),
        Err(error) => Err(install_update_error(&error)),
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            open_external,
            pick_save_path,
            write_download_chunk,
            desktop_quit,
            desktop_update_check,
            desktop_update_install
        ])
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
            let data_dir = resolve_data_dir(&handle);
            let _ = fs::create_dir_all(&data_dir);
            app.manage(ServerRuntime {
                child: Mutex::new(None),
                url: Mutex::new(String::new()),
                data_dir,
                managed: AtomicBool::new(false),
            });
            app.manage(PendingUpdate(Mutex::new(None)));
            let menu = build_app_menu(&handle)?;
            app.set_menu(menu)?;
            build_tray(&handle)?;
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.set_title(&format!("Nexo {}", handle.package_info().version));
            }
            start_server_watch(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error al iniciar Nexo");
    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            stop_server(app_handle);
        }
    });
}
