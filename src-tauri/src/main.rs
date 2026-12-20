//! Lumen desktop entry point.

// Hide the extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(err) = lumen_lib::run() {
        eprintln!("lumen: {err:#}");
        std::process::exit(1);
    }
}
