//! kopi for Windows: a see-through window over the desktop that ignores the mouse, an app window for
//! choosing styles and settings, and a tray menu.

// No console window beside the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt as _, ShortcutState};
use tauri_plugin_opener::OpenerExt as _;

/// Passed by the sign-in entry, so kopi starts quietly in the tray.
const HIDDEN: &str = "--hidden";

const STYLES: [(&str, &str); 11] = [
    ("automatic", "Automatic"),
    ("messages", "Messages"),
    ("river", "Lotus river"),
    ("constellation", "Constellation"),
    ("flight", "Fly-through"),
    ("orbit", "Orbit"),
    ("cut", "Cut sheet"),
    ("rings", "Ring around"),
    ("lens", "Lens stack"),
    ("wall", "Word wall"),
    ("walk", "Map walk"),
];

/// What a shortcut may ask for. "open" is done here; the overlay does the rest.
const ACTIONS: [&str; 6] = ["toggle", "next", "edge", "effects", "maps", "open"];

/// The display chosen for the lyrics. Empty means the main one.
#[derive(Default)]
struct Display(Mutex<String>);

/// How often the app window is checked for being in front.
const FRONT_CHECK: Duration = Duration::from_millis(250);
/// Every so many of those, the overlay is also checked against the displays and the taskbar.
const CHECKS_PER_PLACEMENT: u32 = 8;

#[tauri::command(async)]
fn now_playing() -> Result<Option<kopi_media::Track>, String> {
    kopi_media::now_playing()
}

/// Every program in the Windows media controls, to find out why a song is not seen.
#[tauri::command(async)]
fn media_seen() -> Result<Vec<kopi_media::Seen>, String> {
    kopi_media::seen()
}

/// NetEase's replies cannot be read from the page, so kopi asks for it. Only these two questions.
#[tauri::command(async)]
fn netease_search(query: String) -> Result<String, String> {
    kopi_media::netease::search(&query)
}

#[tauri::command(async)]
fn netease_lyric(id: u64) -> Result<String, String> {
    kopi_media::netease::lyric(id)
}

#[tauri::command(async)]
fn deezer_search(query: String) -> Result<String, String> {
    kopi_media::deezer::search(&query)
}

#[tauri::command(async)]
fn deezer_track(id: u64) -> Result<String, String> {
    kopi_media::deezer::track(id)
}

/// The beat listening in progress, if any.
#[derive(Default)]
struct Ears(Mutex<Option<kopi_beat::Listener>>);

/// Starts or stops listening to the speakers for beats, telling every window as each lands.
#[tauri::command]
fn listen(app: AppHandle, on: bool) {
    let ears = app.state::<Ears>();
    let mut ears = ears.0.lock().expect("the listener");
    if !on {
        *ears = None;
    } else if ears.is_none() {
        let app = app.clone();
        *ears = Some(kopi_beat::listen(move || {
            let _ = app.emit("beat", ());
        }));
    }
}

/// Shows or removes the window that holds the lyrics when they are not over the desktop.
// Async: Windows can freeze if a window is made from a command on the main thread.
#[tauri::command(async)]
fn set_lyrics_window(app: AppHandle, on: bool, on_top: bool) -> Result<(), String> {
    let failed = |error: tauri::Error| error.to_string();
    match (app.get_webview_window("lyrics"), on) {
        (None, true) => {
            WebviewWindowBuilder::new(&app, "lyrics", WebviewUrl::App("lyrics.html".into()))
                .title("kopi lyrics")
                .inner_size(760.0, 480.0)
                .min_inner_size(360.0, 240.0)
                .always_on_top(on_top)
                .build()
                .map_err(failed)?;
            Ok(())
        }
        (Some(window), true) => window.set_always_on_top(on_top).map_err(failed),
        (Some(window), false) => window.destroy().map_err(failed),
        (None, false) => Ok(()),
    }
}

/// Downloads the newer version from kopi's releases, checks it, runs its installer and closes kopi.
#[tauri::command(async)]
fn install_update(app: AppHandle, version: String, quietly: bool) -> Result<(), String> {
    let newer = kopi_media::update::numbers(&version)
        > kopi_media::update::numbers(&app.package_info().version.to_string());
    if !newer {
        return Err("That version is not newer than this one.".into());
    }
    let folder = app.path().app_cache_dir().map_err(|error| error.to_string())?.join("update");
    let installer = kopi_media::update::fetch(&version, &folder)?;
    installer.check()?;
    let mut run = std::process::Command::new(installer.path());
    // A progress bar and no questions, then kopi starts again.
    run.args(["/P", "/R", "/UPDATE"]);
    if quietly {
        run.args(["/ARGS", HIDDEN]);
    }
    run.spawn().map_err(|error| error.to_string())?;
    app.exit(0);
    Ok(())
}

/// An installed player's own icon, read from this PC. Empty when there is none to be had.
#[tauri::command(async)]
fn player_icon(player: String) -> tauri::ipc::Response {
    tauri::ipc::Response::new(kopi_media::icon::read(&player))
}

/// The tray's parts that change: the song line and the ticks.
struct Tray {
    song: MenuItem<tauri::Wry>,
    ticks: Vec<CheckMenuItem<tauri::Wry>>,
}

/// Shows the song at the top of the tray menu, and ticks what is switched on.
#[tauri::command]
fn tray_state(app: AppHandle, song: String, on: Vec<String>) -> Result<(), String> {
    let tray = app.state::<Tray>();
    // A menu reads "&" as "underline the next letter", and has room for only a short line.
    let line: String = song.chars().take(60).collect::<String>().replace('&', "&&");
    tray.song
        .set_text(if line.is_empty() { "Nothing playing" } else { &line })
        .map_err(|error| error.to_string())?;
    for tick in &tray.ticks {
        let id = tick.id().as_ref();
        tick.set_checked(on.iter().any(|wanted| wanted == id)).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
fn cover(title: String) -> Result<tauri::ipc::Response, String> {
    kopi_media::cover(&title).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
fn control(action: String) -> Result<(), String> {
    kopi_media::control(&action)
}

#[tauri::command]
fn monitors(app: AppHandle) -> Result<Vec<String>, String> {
    let list = app.available_monitors().map_err(|error| error.to_string())?;
    Ok(list.iter().filter_map(|monitor| monitor.name().cloned()).collect())
}

/// Puts the overlay on the named display, or the main one.
#[tauri::command]
fn set_display(app: AppHandle, name: String) -> Result<(), String> {
    *app.state::<Display>().0.lock().expect("the display name") = name;
    place_windows(&app).map_err(|error| error.to_string())
}

/// Shows or removes the window that puts the album cover behind every other window.
// Async: Windows can freeze if a window is made from a command on the main thread.
#[tauri::command(async)]
fn set_wallpaper(app: AppHandle, on: bool) -> Result<(), String> {
    let failed = |error: tauri::Error| error.to_string();
    match (app.get_webview_window("wallpaper"), on) {
        (None, true) => {
            let window = WebviewWindowBuilder::new(&app, "wallpaper", WebviewUrl::App("wallpaper.html".into()))
                .title("kopi cover")
                .decorations(false)
                .shadow(false)
                .always_on_bottom(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(false)
                .focusable(false)
                .visible(false)
                .build()
                .map_err(failed)?;
            window.set_ignore_cursor_events(true).map_err(failed)?;
            place_windows(&app).map_err(failed)?;
            window.show().map_err(failed)
        }
        (Some(window), false) => window.destroy().map_err(failed),
        _ => Ok(()),
    }
}

/// Keeps the screen and the computer from sleeping, or lets them again.
// Not async: Windows ties this to the thread that asks, and the main one lasts as long as kopi.
#[tauri::command]
fn keep_awake(on: bool) {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn SetThreadExecutionState(flags: u32) -> u32;
        }
        const CONTINUOUS: u32 = 0x8000_0000;
        const SYSTEM: u32 = 0x1;
        const DISPLAY: u32 = 0x2;
        // SAFETY: it takes plain flags and only changes this thread's wish to stay awake.
        unsafe { SetThreadExecutionState(if on { CONTINUOUS | SYSTEM | DISPLAY } else { CONTINUOUS }) };
    }
    #[cfg(not(windows))]
    let _ = on;
}

/// Where the app window was before full screen took it to another display, and whether it was
/// maximized.
#[derive(Default)]
struct Moved(Mutex<Option<(PhysicalPosition<i32>, bool)>>);

/// Fills the screen with the app window, or puts it back. With a display chosen in Settings, full
/// screen goes there; otherwise it stays on the display the window is on.
#[tauri::command]
fn full_screen(app: AppHandle, on: bool) -> Result<(), String> {
    let Some(window) = app.get_webview_window("main") else { return Ok(()) };
    fill_screen(&app, &window, on).map_err(|error| error.to_string())
}

fn fill_screen(app: &AppHandle, window: &WebviewWindow, on: bool) -> tauri::Result<()> {
    let moved = app.state::<Moved>();
    let mut moved = moved.0.lock().expect("where the window was");
    if !on {
        window.set_fullscreen(false)?;
        if let Some((position, maximized)) = moved.take() {
            window.set_position(position)?;
            if maximized {
                window.maximize()?;
            }
        }
        return Ok(());
    }
    *moved = None;
    if let Some(target) = chosen_monitor(app)? {
        let here = window.current_monitor()?;
        if here.is_none_or(|here| here.position() != target.position()) {
            let maximized = window.is_maximized()?;
            if maximized {
                // A maximized window does not move.
                window.unmaximize()?;
            }
            *moved = Some((window.outer_position()?, maximized));
            window.set_position(*target.position())?;
        }
    }
    window.set_fullscreen(true)
}

/// The display named in Settings, if one is named and plugged in.
fn chosen_monitor(app: &AppHandle) -> tauri::Result<Option<Monitor>> {
    let name = app.state::<Display>().0.lock().expect("the display name").clone();
    Ok(app
        .available_monitors()?
        .into_iter()
        .find(|monitor| monitor.name().is_some_and(|n| *n == name)))
}

/// Puts the lyrics, and the cover behind them, on the chosen display.
fn place_windows(app: &AppHandle) -> tauri::Result<()> {
    for label in ["overlay", "wallpaper"] {
        if let Some(window) = app.get_webview_window(label) {
            place(app, &window)?;
        }
    }
    Ok(())
}

fn place(app: &AppHandle, window: &WebviewWindow) -> tauri::Result<()> {
    let monitor = match chosen_monitor(app)? {
        Some(monitor) => Some(monitor),
        None => app.primary_monitor()?,
    };
    if let Some(monitor) = monitor {
        // Only the working area: the taskbar and kopi's tray icon always stay in view, so there
        // is always a way to turn lyrics off.
        let area = monitor.work_area();
        if window.outer_position()? != area.position {
            window.set_position(area.position)?;
        }
        // One pixel short, in case the area is the whole screen: a window covering all of it is
        // treated as a full-screen app, which silences notifications.
        let mut size = area.size;
        size.height = size.height.saturating_sub(1);
        if window.inner_size()? != size {
            window.set_size(size)?;
        }
    }
    Ok(())
}

/// Registers the chosen shortcuts, given as (action, keys), or removes them all. Says which could
/// not be taken by kopi.
#[tauri::command]
fn set_shortcuts(app: AppHandle, on: bool, keys: Vec<(String, String)>) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|error| error.to_string())?;
    if !on {
        return Ok(());
    }
    let mut taken = Vec::new();
    for (action, keys) in keys {
        let Some(action) = ACTIONS.into_iter().find(|known| *known == action) else { continue };
        if keys.is_empty() {
            continue;
        }
        let registered = shortcuts.on_shortcut(keys.as_str(), move |app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            if action == "open" {
                show_app(app);
            } else {
                let _ = app.emit_to("overlay", "action", action);
            }
        });
        if registered.is_err() {
            taken.push(keys);
        }
    }
    if taken.is_empty() {
        Ok(())
    } else {
        Err(format!("Another app is already using {}.", taken.join(", ")))
    }
}

#[tauri::command]
fn autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(|error| error.to_string())
}

#[tauri::command]
fn version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Puts the app window away, to show the lyrics on the desktop.
#[tauri::command]
fn step_aside(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.minimize();
        let _ = app.emit_to("overlay", "browsing", false);
        let _ = app.emit("covering", false);
    }
}

/// Opens kopi's releases page. The address is fixed here, so the page cannot ask for another.
#[tauri::command]
fn open_downloads(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url("https://github.com/amnotpopichu/kopi/releases", None::<&str>)
        .map_err(|error| error.to_string())
}

/// Whether the app window is the one being used.
///
/// Asked of Windows itself: its focus events are unreliable for a window holding a web view, and
/// one missed event would leave the lyrics hidden.
fn app_in_front(app: &AppHandle) -> bool {
    app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false)
            && !window.is_minimized().unwrap_or(false)
            && is_foreground(&window)
    })
}

#[cfg(windows)]
fn is_foreground(window: &WebviewWindow) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> *mut std::ffi::c_void;
    }
    // SAFETY: it takes nothing and only returns a handle, which is compared and never used.
    window.hwnd().is_ok_and(|own| own.0 == unsafe { GetForegroundWindow() })
}

#[cfg(not(windows))]
fn is_foreground(window: &WebviewWindow) -> bool {
    window.is_focused().unwrap_or(false)
}

/// Whether the app window is on the display that shows the lyrics. Says yes if Windows cannot tell,
/// so the lyrics never cover the window.
fn on_lyrics_display(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else { return false };
    let lyrics = match chosen_monitor(app) {
        Ok(Some(monitor)) => Some(monitor),
        _ => app.primary_monitor().ok().flatten(),
    };
    match (window.current_monitor(), lyrics) {
        (Ok(Some(here)), Some(lyrics)) => here.position() == lyrics.position(),
        _ => true,
    }
}

/// Brings up the app window, making it first if it was closed. A closed window is thrown away, so
/// its web view takes no memory while kopi sits in the tray.
fn show_app(app: &AppHandle) {
    let app = app.clone();
    // Its own thread: Windows can freeze if a window is made while an event is being handled.
    std::thread::spawn(move || {
        let window = app.get_webview_window("main").or_else(|| {
            let settings = app.config().app.windows.iter().find(|window| window.label == "main")?;
            // Two requests at once: the second fails to build and finds the first's window.
            WebviewWindowBuilder::from_config(&app, settings)
                .and_then(|builder| builder.build())
                .ok()
                .or_else(|| app.get_webview_window("main"))
        });
        if let Some(window) = window {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    });
}

fn main() {
    tauri::Builder::default()
        // Opening kopi again brings up the window of the copy already running.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_app(app)))
        .plugin(tauri_plugin_autostart::Builder::new().args([HIDDEN]).build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .manage(Display::default())
        .manage(Moved::default())
        .manage(Ears::default())
        .invoke_handler(tauri::generate_handler![
            now_playing, media_seen, netease_search, netease_lyric, deezer_search, deezer_track, listen, set_lyrics_window, install_update, player_icon, tray_state, cover, control, monitors, set_display, set_shortcuts, autostart, set_autostart,
            version, open_downloads, step_aside, set_wallpaper, full_screen,
            keep_awake
        ])
        .on_window_event(|window, event| {
            // Only the window's own close button asks; kopi removing it does not.
            if window.label() == "lyrics" {
                if let WindowEvent::CloseRequested { .. } = event {
                    let _ = window.app_handle().emit_to("overlay", "action", "window-closed");
                }
            }
            if window.label() != "main" {
                return;
            }
            // Closing the app window leaves kopi running in the tray, through the lyrics window.
            if let WindowEvent::Destroyed = event {
                let _ = window.app_handle().emit_to("overlay", "browsing", false);
                let _ = window.app_handle().emit("covering", false);
                // It may have closed while recording a shortcut, with the shortcuts taken off.
                let _ = window.app_handle().emit_to("overlay", "shortcuts", ());
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            place_windows(&handle)?;
            let overlay = app.get_webview_window("overlay").expect("the overlay window");
            overlay.set_ignore_cursor_events(true)?;
            overlay.show()?;

            let watched = handle.clone();
            std::thread::spawn(move || {
                for check in 1u32.. {
                    std::thread::sleep(FRONT_CHECK);
                    // The lyrics step aside while the app window is being used on their display,
                    // so they never cover it. Said every time, so no window can miss it.
                    let front = app_in_front(&watched);
                    let _ = watched.emit_to("overlay", "browsing", front);
                    let _ = watched.emit("covering", front && on_lyrics_display(&watched));
                    // Displays are unplugged and resized, and the taskbar moves, with no event to
                    // say so. A display caught mid-change is tried again at the next check.
                    if check % CHECKS_PER_PLACEMENT == 0 {
                        let _ = place_windows(&watched);
                    }
                }
            });

            // The overlay ticks these to match the settings as soon as it starts.
            let tick = |id: &str, name: &str| CheckMenuItem::with_id(app, id, name, true, false, None::<&str>);
            let mut styles = Vec::new();
            for (id, name) in STYLES {
                styles.push(tick(id, name)?);
            }
            let song = MenuItem::with_id(app, "song", "Nothing playing", false, None::<&str>)?;
            let shown = tick("toggle", "Show lyrics")?;
            let switches = [
                tick("edge", "Edge light")?,
                tick("effects", "Word effects")?,
                tick("maps", "Map cards")?,
                tick("awake", "Keep screen on")?,
                tick("cover", "Cover wallpaper")?,
            ];
            let ticks = styles.iter().chain(&switches).chain([&shown]).cloned().collect();
            let styles: Vec<&dyn tauri::menu::IsMenuItem<_>> =
                styles.iter().map(|item| item as &dyn tauri::menu::IsMenuItem<_>).collect();
            let switches: Vec<&dyn tauri::menu::IsMenuItem<_>> =
                switches.iter().map(|item| item as &dyn tauri::menu::IsMenuItem<_>).collect();
            let menu = Menu::with_items(
                app,
                &[
                    &song,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "open", "Open kopi", true, None::<&str>)?,
                    &shown,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "play", "Play or pause", true, None::<&str>)?,
                    &MenuItem::with_id(app, "skip", "Next song", true, None::<&str>)?,
                    &MenuItem::with_id(app, "back", "Previous song", true, None::<&str>)?,
                    &PredefinedMenuItem::separator(app)?,
                    &Submenu::with_items(app, "Switch on or off", true, &switches)?,
                    &Submenu::with_items(app, "Style", true, &styles)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "quit", "Quit kopi", true, None::<&str>)?,
                ],
            )?;
            app.manage(Tray { song, ticks });
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("an app icon").clone())
                .tooltip("kopi")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_app(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_app(app),
                    "quit" => app.exit(0),
                    action => {
                        let _ = app.emit_to("overlay", "action", action);
                    }
                })
                .build(app)?;

            if !std::env::args().any(|argument| argument == HIDDEN) {
                show_app(&handle);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("kopi could not start");
}
