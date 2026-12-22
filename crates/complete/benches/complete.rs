//! Ranking and typo lookup over as many names as a large `PATH` holds.
#![allow(missing_docs, clippy::expect_used)]

use criterion::{Criterion, criterion_group, criterion_main};
use lumen_complete::{Programs, Request, Specs, TypoTree, complete, rank};
use std::hint::black_box;

/// Names shaped like real programs: a stem, sometimes with a suffix.
fn names() -> Vec<String> {
    let stems = [
        "git", "python", "docker", "node", "cargo", "kube", "llvm", "grep", "make", "ssh",
    ];
    let ends = [
        "", "-config", "d", "ctl", "-cp", "3.12", "2", "-ar", "add", "x",
    ];
    (0..5_000)
        .map(|i| {
            format!(
                "{}{}{}",
                stems[i % 10],
                char::from(b'a' + u8::try_from(i / 100 % 26).unwrap_or(0)),
                format_args!("{}{}", ends[i / 10 % 10], i / 1000)
            )
        })
        .collect()
}

fn benches(c: &mut Criterion) {
    let names = names();
    let tree = TypoTree::new(names.iter().map(String::as_str));
    c.bench_function("rank 5k names", |b| {
        b.iter(|| rank(black_box("pyc"), &names, 50));
    });
    c.bench_function("typo in 5k names", |b| {
        b.iter(|| tree.closest(black_box("pyhtona3"), 3));
    });

    // Whole lines, in a folder with 1,000 files.
    let dir = std::env::temp_dir().join("lumen-complete-bench");
    std::fs::create_dir_all(&dir).expect("temp folder");
    for i in 0..1_000 {
        std::fs::write(dir.join(format!("file-{i}.txt")), "").expect("temp file");
    }
    let specs = Specs::open().expect("built-in data");
    let programs = Programs {
        names,
        ..Programs::default()
    };
    for line in ["gi", "git commit --a", "gcc -f", "cat fil"] {
        c.bench_function(&format!("complete {line:?}"), |b| {
            b.iter(|| {
                let request = Request {
                    line: black_box(line),
                    asked: false,
                    powershell: false,
                    cwd: Some(&dir),
                    home: None,
                    programs: &programs,
                    branches: &Vec::new,
                };
                complete(&request, &specs)
            });
        });
    }
    c.bench_function("open command data", |b| b.iter(Specs::open));
    let _ = std::fs::remove_dir_all(&dir);
}

criterion_group!(group, benches);
criterion_main!(group);
