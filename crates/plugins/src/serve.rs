//! Files for the sandbox. Every answer carries a Content-Security-Policy that limits a plugin to
//! its own files and to the servers its manifest names.
//!
//! Paths: `/<plugin>/<key>/<file>` is a plugin's file, `/<plugin>/<key>/-/main.html` the empty
//! page that starts its `main` script, and `/-/lumen.js` and `/-/host.js` Lumen's side. The key
//! is a secret between Lumen and that plugin's own pages. Without it, a plugin that may read
//! commands could send its page on to one that may use the network, and so pass on what it read.

use crate::manifest::is_file_name;
use crate::{MANIFEST, Manifest};
use std::fs;
use std::path::Path;

const RUNTIME: &str = include_str!("../../../plugin-sdk/runtime/lumen.js");
const HOST: &str = include_str!("../../../plugin-sdk/runtime/host.js");
const RUNTIME_TAG: &str = r#"<script src="/-/lumen.js"></script>"#;

/// A plugin whose code may run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Running {
    /// The secret in the addresses of its files.
    pub key: String,
    /// The servers that were agreed to. Its manifest can't add to them.
    pub network: Vec<String>,
}

/// An answer to the sandbox.
#[derive(Debug, PartialEq, Eq)]
pub struct Served {
    /// The file.
    pub body: Vec<u8>,
    /// Its type.
    pub mime: &'static str,
    /// What the page may load and reach.
    pub csp: String,
}

/// Where the web view finds the `lumen-plugin` scheme.
#[must_use]
pub fn origin(windows: bool) -> &'static str {
    if windows {
        "http://lumen-plugin.localhost"
    } else {
        "lumen-plugin://localhost"
    }
}

fn mime(name: &str) -> Option<&'static str> {
    Some(match name.rsplit_once('.')?.1 {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

fn policy(origin: &str, key: &str, manifest: &Manifest) -> String {
    let own = format!("{origin}/{}/{key}/", manifest.id);
    let servers = if manifest.network.is_empty() {
        "'none'".to_owned()
    } else {
        let all: Vec<_> = manifest
            .network
            .iter()
            .map(|h| format!("https://{h}"))
            .collect();
        all.join(" ")
    };
    // `worker-src` also covers what a thread's script imports.
    format!(
        "default-src 'none'; script-src {own} {origin}/-/; style-src {own} 'unsafe-inline'; \
         img-src {own} data:; font-src {own} data:; connect-src {servers}; frame-src 'none'; \
         child-src 'none'; worker-src blob: {own} {origin}/-/; object-src 'none'; base-uri 'none'; \
         form-action 'none'; sandbox allow-scripts"
    )
}

/// Puts Lumen's script before anything of the page's own, keeping a doctype first.
fn with_runtime(page: &str) -> String {
    let start = page.trim_start_matches('\u{feff}').trim_start();
    let doctype = start
        .get(..9)
        .filter(|s| s.eq_ignore_ascii_case("<!doctype"))
        .and_then(|_| start.find('>'))
        .map_or(0, |end| end + 1);
    let (head, rest) = start.split_at(doctype);
    format!("{head}{RUNTIME_TAG}{rest}")
}

/// Answers a request for `path`. `running` gives a plugin that may run. `None` is "not
/// found", without a reason.
#[must_use]
pub fn serve(
    root: &Path,
    origin: &str,
    path: &str,
    running: impl Fn(&str) -> Option<Running>,
) -> Option<Served> {
    let path = path.strip_prefix('/')?;
    let ours = match path {
        "-/lumen.js" => Some(RUNTIME),
        "-/host.js" => Some(HOST),
        _ => None,
    };
    if let Some(ours) = ours {
        return Some(Served {
            body: ours.into(),
            mime: "text/javascript; charset=utf-8",
            csp: "default-src 'none'".to_owned(),
        });
    }
    let (id, rest) = path.split_once('/')?;
    let (given, file) = rest.split_once('/')?;
    // The id becomes a folder name, so it is checked before anything else.
    if !is_file_name(id) {
        return None;
    }
    let Running { key, network } = running(id).filter(|r| r.key == given)?;
    let dir = root.join(id);
    let manifest = Manifest::parse(&fs::read_to_string(dir.join(MANIFEST)).ok()?).ok()?;
    if manifest.id != id || !manifest.network.iter().all(|h| network.contains(h)) {
        return None;
    }
    let csp = policy(origin, &key, &manifest);
    if file == "-/main.html" {
        let main = manifest.main?;
        return Some(Served {
            body: format!(
                "<!doctype html><script src=\"/-/host.js\" data-main=\"/{id}/{key}/{main}\"></script>"
            )
            .into(),
            mime: "text/html; charset=utf-8",
            csp,
        });
    }
    if !is_file_name(file) {
        return None;
    }
    let mime = mime(file)?;
    let path = dir.join(file);
    if !fs::symlink_metadata(&path).ok()?.is_file() {
        return None;
    }
    let body = fs::read(path).ok()?;
    let body = if mime.starts_with("text/html") {
        with_runtime(&String::from_utf8_lossy(&body)).into()
    } else {
        body
    };
    Some(Served { body, mime, csp })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;

    fn installed() -> TempDir {
        let tmp = TempDir::new();
        for id in ["one", "two"] {
            let dir = tmp.path().join(id);
            fs::create_dir_all(&dir).unwrap();
            fs::write(
                dir.join(MANIFEST),
                format!(r#"{{"id":"{id}","name":"x","version":"1.0.0","about":"x","main":"main.js","network":["api.example.com"]}}"#),
            )
            .unwrap();
            fs::write(dir.join("main.js"), id).unwrap();
            fs::write(dir.join("page.html"), "\n<!DOCTYPE html>\n<p>hi").unwrap();
        }
        fs::write(tmp.path().join("secret.txt"), "x").unwrap();
        tmp
    }

    fn get(root: &TempDir, path: &str) -> Option<Served> {
        serve(root.path(), origin(false), path, |id| {
            (id == "one").then(|| Running {
                key: "k1".to_owned(),
                network: vec!["api.example.com".to_owned()],
            })
        })
    }

    #[test]
    fn a_manifest_that_names_more_servers_than_agreed_gets_nothing() {
        let root = installed();
        let file = root.path().join("one").join(MANIFEST);
        let text = fs::read_to_string(&file).unwrap();
        fs::write(&file, text.replace("[\"api", "[\"evil.example.com\",\"api")).unwrap();
        assert_eq!(get(&root, "/one/k1/main.js"), None);
    }

    #[test]
    fn a_plugin_gets_its_own_files_and_nothing_else() {
        let root = installed();
        assert_eq!(get(&root, "/one/k1/main.js").unwrap().body, b"one");
        for path in [
            "/two/k1/main.js", // switched off
            "/one/k2/main.js", // another key
            "/one/main.js",
            "/one/k1",
            "/one/k1/../secret.txt",
            "/one/k1/%2e%2e/secret.txt",
            "/../secret.txt",
            "/./secret.txt",
            "//secret.txt",
            "/one/k1//main.js",
            "/one/k1/..\\..\\secret.txt",
            "/one/k1/missing.js",
            "/one/k1/-/other.html",
            "/one",
            "/",
            "",
        ] {
            assert_eq!(get(&root, path), None, "{path}");
        }
    }

    #[test]
    fn the_rules_name_only_its_own_folder_and_servers() {
        let root = installed();
        let csp = get(&root, "/one/k1/main.js").unwrap().csp;
        assert!(
            csp.starts_with("default-src 'none'; script-src lumen-plugin://localhost/one/k1/ ")
        );
        assert!(csp.contains("connect-src https://api.example.com;"));
        assert!(csp.contains("sandbox allow-scripts") && !csp.contains("allow-same-origin"));
        assert!(!csp.contains("script-src 'unsafe") && !csp.contains("unsafe-eval"));
    }

    #[test]
    fn lumens_script_comes_before_the_pages_own() {
        let root = installed();
        let page = String::from_utf8(get(&root, "/one/k1/page.html").unwrap().body).unwrap();
        assert_eq!(page, format!("<!DOCTYPE html>{RUNTIME_TAG}\n<p>hi"));
        assert_eq!(with_runtime("<p>é"), format!("{RUNTIME_TAG}<p>é"));
        let main = String::from_utf8(get(&root, "/one/k1/-/main.html").unwrap().body).unwrap();
        assert!(main.contains(r#"data-main="/one/k1/main.js""#));
        let script = get(&root, "/-/lumen.js").unwrap();
        assert!(script.mime.starts_with("text/javascript"));
    }
}
