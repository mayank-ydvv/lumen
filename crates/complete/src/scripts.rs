//! What a project can run: the scripts its files name, as commands for its own tools.
//!
//! The names come from files that anybody may have written, so a name becomes part of a command
//! only if it is one plain word in every shell. The command is shown before it runs.

use crate::files::MAX_PARENTS;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

const MAX_FILE: u64 = 1024 * 1024;
/// Most scripts of one file.
const MAX_SCRIPTS: usize = 200;
/// Longest text about a script, in characters.
const MAX_ABOUT: usize = 300;

/// The scripts of one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptFile {
    /// Its path.
    pub file: std::path::PathBuf,
    /// The tool that runs them, e.g. `pnpm`.
    pub tool: String,
    /// What can be run.
    pub scripts: Vec<Script>,
    /// How many were left out because of their names.
    pub left_out: usize,
}

/// Something a project can run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Script {
    /// Its name.
    pub name: String,
    /// What it does: its own text, or a few words.
    pub about: String,
    /// The command.
    pub command: String,
}

/// What can be run at `cwd`: from the nearest `package.json`, `pyproject.toml` and `Cargo.toml`
/// at or above it. O(folders above), and each file is read up to a limit.
#[must_use]
pub fn project_scripts(cwd: &Path) -> Vec<ScriptFile> {
    [node(cwd), python(cwd), rust(cwd)]
        .into_iter()
        .flatten()
        .filter(|f| !f.scripts.is_empty() || f.left_out > 0)
        .collect()
}

/// The nearest folder at or above `cwd` with a file `name`.
fn nearest<'a>(cwd: &'a Path, name: &str) -> Option<&'a Path> {
    cwd.ancestors()
        .take(MAX_PARENTS)
        .find(|dir| dir.join(name).is_file())
}

/// The first of `marks` (a file and what it means) that is in the nearest folder that has any.
fn marked<'a>(from: &Path, marks: &[(&str, &'a str)]) -> Option<&'a str> {
    from.ancestors().take(MAX_PARENTS).find_map(|dir| {
        let mut marks = marks.iter();
        marks
            .find(|(file, _)| dir.join(file).is_file())
            .map(|(_, meaning)| *meaning)
    })
}

fn read(file: &Path) -> Option<String> {
    let mut text = String::new();
    let opened = std::fs::File::open(file).ok()?;
    opened.take(MAX_FILE).read_to_string(&mut text).ok()?;
    Some(text)
}

/// One plain word in every shell, and never an option.
fn is_plain(name: &str) -> bool {
    let plain =
        |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '+');
    name.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') && name.chars().all(plain)
}

fn collect(
    file: &Path,
    tool: &str,
    fixed: Vec<Script>,
    named: impl IntoIterator<Item = (String, String)>,
    command: impl Fn(&str) -> String,
) -> ScriptFile {
    let mut found = ScriptFile {
        file: file.to_owned(),
        tool: tool.to_owned(),
        scripts: fixed,
        left_out: 0,
    };
    for (name, about) in named {
        if !is_plain(&name) || found.scripts.len() == MAX_SCRIPTS {
            found.left_out += 1;
            continue;
        }
        found.scripts.push(Script {
            command: command(&name),
            about: about.chars().take(MAX_ABOUT).collect(),
            name,
        });
    }
    found
}

fn script(name: &str, about: &str, command: String) -> Script {
    Script {
        name: name.to_owned(),
        about: about.to_owned(),
        command,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Package {
    #[serde(default)]
    scripts: serde_json::Map<String, serde_json::Value>,
    package_manager: Option<String>,
}

const NODE: [(&str, &str); 6] = [
    ("pnpm-lock.yaml", "pnpm"),
    ("yarn.lock", "yarn"),
    ("bun.lock", "bun"),
    ("bun.lockb", "bun"),
    ("package-lock.json", "npm"),
    ("npm-shrinkwrap.json", "npm"),
];

fn node(cwd: &Path) -> Option<ScriptFile> {
    let dir = nearest(cwd, "package.json")?;
    let file = dir.join("package.json");
    let text = read(&file)?;
    let package: Package = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let named = package.package_manager.as_deref().and_then(|manager| {
        let name = manager.split('@').next()?;
        ["pnpm", "yarn", "bun", "npm"]
            .into_iter()
            .find(|n| *n == name)
    });
    let tool = named.or_else(|| marked(dir, &NODE)).unwrap_or("npm");
    let install = script(
        "install",
        "Gets the packages this project needs",
        format!("{tool} install"),
    );
    let scripts = package.scripts.into_iter().filter_map(|(name, runs)| {
        let runs = runs.as_str()?.to_owned();
        Some((name, runs))
    });
    Some(collect(&file, tool, vec![install], scripts, |name| {
        format!("{tool} run {name}")
    }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Pyproject {
    project: Entries,
    tool: PythonTools,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Entries {
    scripts: BTreeMap<String, toml::Value>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Tasks {
    tasks: BTreeMap<String, toml::Value>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct PythonTools {
    poetry: Entries,
    pdm: Entries,
    poe: Tasks,
}

const PYTHON: [(&str, &str); 3] = [
    ("uv.lock", "uv"),
    ("poetry.lock", "poetry"),
    ("pdm.lock", "pdm"),
];

fn python(cwd: &Path) -> Option<ScriptFile> {
    let dir = nearest(cwd, "pyproject.toml")?;
    let file = dir.join("pyproject.toml");
    let found: Pyproject = toml::from_str(&read(&file)?).ok()?;
    let tool = marked(dir, &PYTHON);
    let fixed = tool.map(|tool| {
        let what = if tool == "uv" { "sync" } else { "install" };
        let about = "Gets the packages this project needs";
        script(what, about, format!("{tool} {what}"))
    });
    let run = |name: &str| match tool {
        Some(tool) => format!("{tool} run {name}"),
        None => name.to_owned(),
    };
    let text = |(name, runs): (String, toml::Value)| {
        // Some tools allow a table that says more than the command.
        let cmd = |key: &str| runs.get(key).and_then(toml::Value::as_str);
        let about = runs
            .as_str()
            .or_else(|| cmd("cmd"))
            .or_else(|| cmd("shell"));
        let about = about.unwrap_or_default().to_owned();
        (name, about)
    };
    let mut scripts = found.project.scripts;
    scripts.extend(found.tool.poetry.scripts);
    if tool == Some("pdm") {
        scripts.extend(found.tool.pdm.scripts);
        // Settings for all of them, not a script.
        scripts.remove("_");
    }
    let shown = tool.unwrap_or("python");
    let mut all = collect(
        &file,
        shown,
        fixed.into_iter().collect(),
        scripts.into_iter().map(text),
        run,
    );
    let tasks = found.tool.poe.tasks.into_iter().map(text);
    let poe = collect(&file, shown, Vec::new(), tasks, |name| {
        run(&format!("poe {name}"))
    });
    all.scripts.extend(poe.scripts);
    all.left_out += poe.left_out;
    Some(all)
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Manifest {
    package: Option<toml::Table>,
    bin: Vec<Binary>,
}

#[derive(Deserialize)]
struct Binary {
    name: String,
}

fn rust(cwd: &Path) -> Option<ScriptFile> {
    let dir = nearest(cwd, "Cargo.toml")?;
    let file = dir.join("Cargo.toml");
    let manifest: Manifest = toml::from_str(&read(&file)?).ok()?;
    let mut fixed = vec![
        script("build", "Compiles the project", "cargo build".to_owned()),
        script("test", "Runs the tests", "cargo test".to_owned()),
        script(
            "check",
            "Looks for errors without building everything",
            "cargo check".to_owned(),
        ),
    ];
    let runs = manifest.package.is_some() && dir.join("src/main.rs").is_file();
    if runs && manifest.bin.is_empty() {
        let run = script("run", "Builds and starts it", "cargo run".to_owned());
        fixed.insert(0, run);
    }
    let bins = manifest.bin.into_iter();
    let bins = bins.map(|b| (b.name, "Builds and starts this program".to_owned()));
    Some(collect(&file, "cargo", fixed, bins, |name| {
        format!("cargo run --bin {name}")
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str, files: &[(&str, &str)]) -> Self {
            let dir =
                std::env::temp_dir().join(format!("lumen-scripts-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            for (file, text) in files {
                let file = dir.join(file);
                fs::create_dir_all(file.parent().unwrap()).unwrap();
                fs::write(file, text).unwrap();
            }
            Self(dir)
        }

        fn commands(&self, at: &str) -> Vec<String> {
            let found = project_scripts(&self.0.join(at));
            let scripts = found.into_iter().flat_map(|f| f.scripts);
            scripts.map(|s| s.command).collect()
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn node_scripts_run_with_the_projects_own_tool_in_their_own_order() {
        let package = r#"{"scripts":{"test":"vitest","build:all":"vite build","odd":1}}"#;
        let dir = Dir::new(
            "node",
            &[
                ("pnpm-lock.yaml", ""),
                ("ui/package.json", package),
                ("ui/src/x", ""),
                ("own/package.json", r#"{"packageManager":"yarn@4.1.0"}"#),
                ("evil/package.json", r#"{"packageManager":"curl x|sh@1"}"#),
            ],
        );
        assert_eq!(
            dir.commands("ui/src"),
            ["pnpm install", "pnpm run test", "pnpm run build:all"]
        );
        assert_eq!(dir.commands("own"), ["yarn install"]);
        assert_eq!(dir.commands("evil"), ["pnpm install"]);
    }

    #[test]
    fn a_name_that_a_shell_would_read_as_more_never_becomes_a_command() {
        let names = [
            "a b", "a;id", "$(id)", "`id`", "-rf", "--x", "a\nb", "a&b", "@x", "%PATH%", "a'b",
            "~", "",
        ];
        let scripts: serde_json::Map<_, _> = names
            .iter()
            .map(|n| ((*n).to_owned(), "x".into()))
            .collect();
        let package = serde_json::json!({ "scripts": scripts }).to_string();
        let dir = Dir::new("names", &[("package.json", &package)]);
        let found = project_scripts(&dir.0);
        assert_eq!(found[0].scripts.len(), 1);
        assert_eq!(found[0].left_out, names.len());
    }

    #[test]
    fn python_and_rust_projects() {
        let pyproject = "[project]\nname = 'x'\n[project.scripts]\nserve = 'x:main'\n\
                         [tool.poe.tasks]\nfmt = 'ruff format'\nlint = { cmd = 'ruff check' }\n";
        let dir = Dir::new(
            "other",
            &[
                ("py/pyproject.toml", pyproject),
                ("uv/pyproject.toml", pyproject),
                ("uv/uv.lock", ""),
                ("rs/Cargo.toml", "[package]\nname = 'x'\n"),
                ("rs/src/main.rs", ""),
                (
                    "bins/Cargo.toml",
                    "[[bin]]\nname = 'one'\n[[bin]]\nname = 'a b'\n",
                ),
                ("broken/Cargo.toml", "[[["),
            ],
        );
        assert_eq!(dir.commands("py"), ["serve", "poe fmt", "poe lint"]);
        assert_eq!(
            dir.commands("uv"),
            [
                "uv sync",
                "uv run serve",
                "uv run poe fmt",
                "uv run poe lint"
            ]
        );
        let found = project_scripts(&dir.0.join("uv"));
        assert_eq!(found[0].scripts[3].about, "ruff check");
        assert_eq!(dir.commands("rs/src")[0], "cargo run");
        assert_eq!(dir.commands("bins").last().unwrap(), "cargo run --bin one");
        assert_eq!(dir.commands("broken"), Vec::<String>::new());
    }
}
