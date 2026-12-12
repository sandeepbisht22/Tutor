// Tutor's browser: a web view inside the main window, in the Web pane beside
// the chat and the note.
//
//   - It is a second webview of the main window, labelled "browser". The page
//     places it over an empty box in the Web pane (browser_place) and hides it
//     when the pane is hidden or a dialog is open (browser_hide).
//   - It only ever shows web pages. Tutor's own commands are open to any
//     webview showing Tutor's own address, so the browser must never load it:
//     see `allowed`. Tutor's permissions are also granted by webview label
//     (capabilities/default.json), so they do not reach this one.
//   - It tells the page where it is (address, title, loading) with the
//     "browser-state" event, and browser_read returns the page's text, or the
//     part the student selected, for the chat.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Runtime, Url, Webview, WebviewBuilder,
    WebviewUrl,
};
use tokio::sync::oneshot;

const LABEL: &str = "browser";
const STATE_EVENT: &str = "browser-state";
const READ_TIMEOUT: Duration = Duration::from_secs(8);
/// What Tutor keeps of a page, in characters, whatever the page's own script returns.
const MAX_TEXT: usize = 200_000;
const MAX_TITLE: usize = 300;

/// WebKit's own user agent has no browser name, and some sites (Google
/// among them) then serve a reduced page. This is Safari's.
#[cfg(target_os = "macos")]
const USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

/// Reads the page in the page itself: what the student selected, or else the
/// main part of the page (or all of it when that part is small), as rendered.
/// It returns a JSON string, which serializes the same way on every system.
const READ_SCRIPT: &str = r#"(() => {
  try {
    const selected = String(window.getSelection ? window.getSelection() : "").trim();
    let text = selected;
    if (!text) {
      const body = document.body ? document.body.innerText : "";
      const articles = document.querySelectorAll("article");
      const main = document.querySelector("main, [role=main]") || (articles.length === 1 ? articles[0] : null);
      const mainText = main ? main.innerText : "";
      text = mainText.trim().length >= 400 ? mainText : body;
    }
    text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 200000);
    return JSON.stringify({ title: document.title || "", text, selection: selected !== "" });
  } catch (error) {
    return JSON.stringify({ error: String(error) });
  }
})()"#;

/// Where the browser is, sent to the page as it changes. Only the fields that changed are set.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserState {
    url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    loading: Option<bool>,
}

/// A page as the chat receives it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageText {
    url: String,
    title: String,
    text: String,
    selection: bool,
}

#[derive(Deserialize)]
struct ReadResult {
    #[serde(default)]
    title: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    selection: bool,
    error: Option<String>,
}

/// Tutor's own address: the app itself (tauri://localhost, or
/// http://tauri.localhost on Windows), its other built-in addresses, and
/// in development the dev server it is served from.
fn is_tutor_address(url: &Url, dev_url: Option<&Url>) -> bool {
    if matches!(url.scheme(), "tauri" | "ipc" | "asset") {
        return true;
    }
    // "tauri.localhost." with its trailing dot is the same host
    let host = url.host_str().map(|host| host.trim_end_matches('.'));
    if matches!(host, Some("tauri.localhost" | "ipc.localhost" | "asset.localhost")) {
        return true;
    }
    dev_url.is_some_and(|dev| dev.origin() == url.origin())
}

/// Where the browser may go: web pages, except Tutor's own address. Frames
/// inside a page also use about:, data: and blob: addresses.
fn allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        "http" | "https" => !is_tutor_address(url, dev_url),
        // a blob: address belongs to the page inside it ("blob:https://example.com/…")
        "blob" => match url.path().parse::<Url>() {
            Ok(inner) => allowed(&inner, dev_url),
            Err(_) => false,
        },
        "about" | "data" => true,
        _ => false,
    }
}

/// An address the student may open: a web page that is not Tutor's own.
fn web_page(url: &str, dev_url: Option<&Url>) -> Result<Url, String> {
    let url = Url::parse(url).map_err(|_| "That is not a web address.".to_string())?;
    if matches!(url.scheme(), "http" | "https") && allowed(&url, dev_url) {
        Ok(url)
    } else {
        Err("Tutor's browser opens web pages only.".into())
    }
}

fn dev_url<R: Runtime>(app: &AppHandle<R>) -> Option<Url> {
    if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    }
}

fn read_result(json: &str, url: Url) -> Result<PageText, String> {
    const UNREADABLE: &str = "The page could not be read.";
    let inner: String = serde_json::from_str(json).map_err(|_| UNREADABLE.to_string())?;
    let result: ReadResult = serde_json::from_str(&inner).map_err(|_| UNREADABLE.to_string())?;
    if let Some(error) = result.error {
        return Err(format!("{UNREADABLE} ({error})"));
    }
    let clip = |text: String, max: usize| if text.chars().count() > max { text.chars().take(max).collect() } else { text };
    Ok(PageText {
        url: url.to_string(),
        title: clip(result.title, MAX_TITLE),
        text: clip(result.text, MAX_TEXT),
        selection: result.selection,
    })
}

fn send_state<R: Runtime>(app: &AppHandle<R>, state: BrowserState) {
    let _ = app.emit_to("main", STATE_EVENT, state);
}

fn browser<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    app.get_webview(LABEL)
}

fn create<R: Runtime>(app: &AppHandle<R>, url: Url) -> Result<Webview<R>, String> {
    let window = app.get_window("main").ok_or("The main window is not open.")?;
    let dev = dev_url(app);
    let on_load = app.clone();
    let on_title = app.clone();
    let on_open = app.clone();
    let open_dev = dev.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .on_navigation(move |url| allowed(url, dev.as_ref()))
        .on_page_load(move |_webview, payload| {
            let loading = matches!(payload.event(), PageLoadEvent::Started);
            send_state(&on_load, BrowserState { url: payload.url().to_string(), title: None, loading: Some(loading) });
        })
        .on_document_title_changed(move |webview, title| {
            let url = webview.url().map(|url| url.to_string()).unwrap_or_default();
            send_state(&on_title, BrowserState { url, title: Some(title), loading: None });
        })
        // links that open a new window ("target=_blank") open here instead
        .on_new_window(move |url, _features| {
            if let (Some(webview), true) = (browser(&on_open), allowed(&url, open_dev.as_ref())) {
                let _ = webview.navigate(url);
            }
            NewWindowResponse::Deny
        });
    #[cfg(target_os = "macos")]
    let builder = builder.user_agent(USER_AGENT);
    let webview = window
        .add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(0.0, 0.0))
        .map_err(|e| e.to_string())?;
    // shown once the page has placed it (browser_place)
    let _ = webview.hide();
    Ok(webview)
}

// ---------- commands ----------

/// Open a web page in the browser, creating it the first time.
#[tauri::command]
pub async fn browser_open(app: AppHandle, url: String) -> Result<(), String> {
    let url = web_page(&url, dev_url(&app).as_ref())?;
    match browser(&app) {
        Some(webview) => webview.navigate(url).map_err(|e| e.to_string()),
        None => create(&app, url).map(|_| ()),
    }
}

/// Put the browser over the Web pane's box (in the window's logical pixels) and show it.
/// False when there is no browser yet (it is made with the first page).
#[tauri::command]
pub async fn browser_place(app: AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<bool, String> {
    let Some(webview) = browser(&app) else { return Ok(false) };
    if ![x, y, width, height].iter().all(|value| value.is_finite()) {
        return Err("The browser's place is not a number.".into());
    }
    let bounds = Rect {
        position: LogicalPosition::new(x.max(0.0), y.max(0.0)).into(),
        size: LogicalSize::new(width.max(0.0), height.max(0.0)).into(),
    };
    webview.set_bounds(bounds).map_err(|e| e.to_string())?;
    webview.show().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn browser_hide(app: AppHandle) -> Result<(), String> {
    match browser(&app) {
        Some(webview) => webview.hide().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// "back", "forward" or "reload".
#[tauri::command]
pub async fn browser_go(app: AppHandle, to: String) -> Result<(), String> {
    let Some(webview) = browser(&app) else { return Ok(()) };
    let result = match to.as_str() {
        "back" => webview.eval("history.back()"),
        "forward" => webview.eval("history.forward()"),
        "reload" => webview.reload(),
        _ => return Err(format!("Unknown browser action: {to}")),
    };
    result.map_err(|e| e.to_string())
}

/// The text of the page being shown, or of the part the student selected.
#[tauri::command]
pub async fn browser_read(app: AppHandle) -> Result<PageText, String> {
    let webview = browser(&app).ok_or("No page is open.")?;
    // the address as the browser knows it, not as the page reports it
    let url = webview.url().map_err(|e| e.to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("No page is open.".into());
    }
    let (sender, receiver) = oneshot::channel::<String>();
    let sender = std::sync::Mutex::new(Some(sender));
    webview
        .eval_with_callback(READ_SCRIPT, move |json| {
            if let Some(sender) = sender.lock().ok().and_then(|mut sender| sender.take()) {
                let _ = sender.send(json);
            }
        })
        .map_err(|e| e.to_string())?;
    let json = tokio::time::timeout(READ_TIMEOUT, receiver)
        .await
        .map_err(|_| "The page took too long to answer.".to_string())?
        .map_err(|_| "The page could not be read.".to_string())?;
    read_result(&json, url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn goes_to_web_pages_but_never_to_tutors_own_address() {
        let dev = url("http://localhost:1420");
        for ok in ["https://en.wikipedia.org/wiki/Mutex", "http://example.com", "http://localhost:3000/", "about:blank", "data:text/html,hi"] {
            assert!(allowed(&url(ok), Some(&dev)), "{ok}");
        }
        for tutor in [
            "tauri://localhost/",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/settings",
            "http://TAURI.localhost./",
            "http://ipc.localhost.:80/x",
            "http://ipc.localhost/secret_get",
            "asset://localhost/x",
            "http://localhost:1420/",
            "http://localhost:1420/#sticky",
        ] {
            assert!(!allowed(&url(tutor), Some(&dev)), "{tutor}");
        }
        for other in ["file:///etc/passwd", "javascript:alert(1)", "mailto:a@b.c", "ftp://example.com/"] {
            assert!(!allowed(&url(other), None), "{other}");
        }
        // a blob: address belongs to the page inside it
        assert!(allowed(&url("blob:https://example.com/5d1c"), Some(&dev)));
        assert!(!allowed(&url("blob:http://localhost:1420/5d1c"), Some(&dev)));
        assert!(!allowed(&url("blob:tauri://localhost/5d1c"), Some(&dev)));
        // a built app has no dev server: that port is an ordinary local page then
        assert!(allowed(&url("http://localhost:1420/"), None));
    }

    #[test]
    fn opens_only_web_pages() {
        assert!(web_page("https://example.com/a", None).is_ok());
        assert!(web_page("about:blank", None).is_err());
        assert!(web_page("data:text/html,hi", None).is_err());
        assert!(web_page("tauri://localhost/", None).is_err());
        assert!(web_page("not a url", None).is_err());
    }

    #[test]
    fn reads_what_the_page_returned() {
        let page = url("https://example.com/locks");
        let json = serde_json::to_string(r#"{"title":"Locks","text":"Locks make threads wait.","selection":true}"#).unwrap();
        assert_eq!(
            read_result(&json, page.clone()).unwrap(),
            PageText { url: page.to_string(), title: "Locks".into(), text: "Locks make threads wait.".into(), selection: true }
        );
        let failed = serde_json::to_string(r#"{"error":"TypeError: x"}"#).unwrap();
        assert!(read_result(&failed, page.clone()).unwrap_err().contains("TypeError"));
        // a script that threw on some systems gives nothing back
        assert!(read_result("", page.clone()).is_err());
        // a page cannot hand back more than Tutor keeps, whatever its own script does
        let huge = serde_json::to_string(&serde_json::json!({ "title": "t".repeat(5_000), "text": "é".repeat(300_000) }).to_string()).unwrap();
        let read = read_result(&huge, page).unwrap();
        assert_eq!(read.title.chars().count(), MAX_TITLE);
        assert_eq!(read.text.chars().count(), MAX_TEXT);
    }
}
