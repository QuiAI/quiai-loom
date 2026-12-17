//! The native host and tray can outlive the WebView2 browser process.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow, WebviewWindowBuilder};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};

#[derive(Default)]
pub struct Recovery {
    replacing: AtomicBool,
    last_renderer: Mutex<Option<Instant>>,
    last_browser: Mutex<Option<Instant>>,
}

#[derive(Debug, PartialEq)]
enum Action {
    Reload,
    Replace,
    Notify,
    Ignore,
}

impl Recovery {
    fn plan(&self, kind: COREWEBVIEW2_PROCESS_FAILED_KIND, now: Instant) -> Action {
        if self.replacing.load(Ordering::Acquire) {
            return Action::Ignore;
        }
        let (last, action) = match kind {
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => {
                (&self.last_renderer, Action::Reload)
            }
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => {
                (&self.last_browser, Action::Replace)
            }
            // WebView2 handles GPU and utility failures. Never reload a slow but live page.
            _ => return Action::Ignore,
        };
        let mut last = last.lock().unwrap_or_else(|err| err.into_inner());
        if last.is_some_and(|previous| {
            now.saturating_duration_since(previous) < Duration::from_secs(60)
        }) {
            return Action::Notify;
        }
        *last = Some(now);
        action
    }
}

fn notify(app: &AppHandle) {
    super::push_os_notification(
        app,
        "工作台显示异常",
        "请右键点击托盘图标，选择「重新加载工作台」。",
    );
}

pub fn watch(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let registration = window.with_webview(move |webview| {
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            // SAFETY: WebView2 owns the event arguments for this callback on its UI thread.
            unsafe {
                args.ProcessFailedKind(&mut kind)?;
            }
            let action = app.state::<Recovery>().plan(kind, Instant::now());
            if action == Action::Ignore {
                return Ok(());
            }
            eprintln!("[desktop] WebView2 process failure {}: {action:?}", kind.0);
            // Leave the COM callback before dispatching a window operation.
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || match action {
                Action::Reload => {
                    if let Some(window) = app.get_webview_window("main") {
                        if window.reload().is_err() {
                            replace(&app);
                        }
                    }
                }
                Action::Replace => replace(&app),
                Action::Notify => notify(&app),
                Action::Ignore => {}
            });
            Ok(())
        }));
        let mut token = 0;
        // SAFETY: with_webview runs on the controller's thread. The subscription
        // lives with this controller and no raw COM pointer escapes the callback.
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|view| view.add_ProcessFailed(&handler, &mut token))
        };
        if let Err(error) = result {
            eprintln!("[desktop] Cannot observe WebView2 process failures: {error}");
        }
    });
    if let Err(error) = registration {
        eprintln!("[desktop] Cannot register WebView2 recovery: {error}");
    }
}

pub fn replace(app: &AppHandle) {
    let state = app.state::<Recovery>();
    if state.replacing.swap(true, Ordering::AcqRel) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = window.destroy() {
            state.replacing.store(false, Ordering::Release);
            eprintln!("[desktop] Cannot close the failed webview: {error}");
            notify(app);
        }
    } else {
        // A previous recreation failed. The native tray is still usable.
        create_main(app.clone());
    }
}

pub fn on_event(app: &AppHandle, event: RunEvent) {
    // The workbench has a single window. Its label is available again after Destroyed.
    // Never intercept an explicit Quit, update or restart (those have an exit code).
    if let RunEvent::ExitRequested {
        code: None, api, ..
    } = event
    {
        if app.state::<Recovery>().replacing.load(Ordering::Acquire) {
            api.prevent_exit();
            create_main(app.clone());
        }
    }
}

fn create_main(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let config = app.config().app.windows.iter().find(|w| w.label == "main");
        let result = config
            .ok_or_else(|| "missing main window config".to_string())
            .and_then(|config| {
                WebviewWindowBuilder::from_config(&app, config)
                    .and_then(|builder| builder.build())
                    .map_err(|error| error.to_string())
            });
        app.state::<Recovery>()
            .replacing
            .store(false, Ordering::Release);
        match result {
            Ok(window) => watch(&window),
            Err(error) => {
                eprintln!("[desktop] Cannot recreate the workbench: {error}");
                notify(&app);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failures_are_scoped_and_repeated_automatic_recovery_is_bounded() {
        let state = Recovery::default();
        let now = Instant::now();
        let render = COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED;
        let browser = COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
        assert_eq!(
            state.plan(COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED, now),
            Action::Ignore
        );
        assert_eq!(
            state.plan(
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
                now
            ),
            Action::Ignore
        );
        assert_eq!(state.plan(render, now), Action::Reload);
        assert_eq!(state.plan(render, now), Action::Notify);
        assert_eq!(state.plan(browser, now), Action::Replace);
        assert_eq!(state.plan(browser, now), Action::Notify);
        state.replacing.store(true, Ordering::Release);
        assert_eq!(
            state.plan(browser, now + Duration::from_secs(61)),
            Action::Ignore
        );
        state.replacing.store(false, Ordering::Release);
        assert_eq!(
            state.plan(browser, now + Duration::from_secs(61)),
            Action::Replace
        );
    }
}
