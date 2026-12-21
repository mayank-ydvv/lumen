//! History search over 100,000 commands (the default cap), in a WAL file like the app's.
//! Budget: every query below 50 ms.
#![allow(missing_docs, clippy::unwrap_used, clippy::cast_possible_wrap)]

use criterion::{Criterion, criterion_group, criterion_main};
use lumen_storage::{ExitFilter, HistoryQuery, NewBlock, Store};
use std::hint::black_box;

const BLOCKS: usize = 100_000;
const WORDS: [&str; 12] = [
    "git", "status", "cargo", "build", "test", "npm", "install", "docker", "compose", "ls", "grep",
    "make",
];

fn populate(store: &Store) {
    let mut batch = Vec::with_capacity(1000);
    for i in 0..BLOCKS {
        let w = |k: usize| WORDS[(i * 7 + k * 3) % WORDS.len()];
        let output = format!(
            "line one of {} output {i}\nwarning: unused variable `x{i}`\n{} finished in {}ms\n",
            w(0),
            w(1),
            i % 997
        );
        batch.push(NewBlock {
            command: format!("{} {} --flag{}", w(0), w(1), i % 50),
            truncated: false,
            cwd: Some(format!("/home/user/project{}", i % 20)),
            started_at: i as i64 * 1000,
            ended_at: i as i64 * 1000 + 5,
            exit_code: Some(i32::from(i % 9 == 0)),
            output_size: output.len() as u64,
            output,
        });
        if batch.len() == 1000 {
            store.add_blocks(&batch).unwrap();
            batch.clear();
        }
    }
}

fn search(c: &mut Criterion) {
    let dir = std::env::temp_dir().join(format!("lumen-history-bench-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = Store::open(&dir.join("bench.db")).unwrap();
    populate(&store);
    let mut group = c.benchmark_group("history_100k");
    group.sample_size(20);
    let cases: [(&str, HistoryQuery<'_>); 5] = [
        (
            "newest page",
            HistoryQuery {
                limit: 100,
                ..Default::default()
            },
        ),
        (
            "common word",
            HistoryQuery {
                text: "git",
                limit: 100,
                ..Default::default()
            },
        ),
        (
            "two words, prefix",
            HistoryQuery {
                text: "cargo bui",
                limit: 100,
                ..Default::default()
            },
        ),
        (
            "rare word in output",
            HistoryQuery {
                text: "x99999",
                limit: 100,
                ..Default::default()
            },
        ),
        (
            "folder + failed",
            HistoryQuery {
                cwd: Some("/home/user/project3"),
                exit: ExitFilter::Failed,
                limit: 100,
                ..Default::default()
            },
        ),
    ];
    for (name, q) in &cases {
        group.bench_function(*name, |b| {
            b.iter(|| black_box(store.search_blocks(q).unwrap()));
        });
    }
    // Runs after every history flush; with nothing over the caps it only totals sizes.
    group.bench_function("prune check, under the caps", |b| {
        b.iter(|| black_box(store.prune_blocks(u64::MAX, u64::MAX).unwrap()));
    });
    group.finish();
    drop(store);
    let _ = std::fs::remove_dir_all(&dir);
}

criterion_group!(benches, search);
criterion_main!(benches);
