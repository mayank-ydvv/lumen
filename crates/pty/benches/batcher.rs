//! Throughput of the output batcher: 100 MB pushed in 64 KB reads.
#![allow(missing_docs)]

use criterion::{Criterion, Throughput, criterion_group, criterion_main};
use lumen_pty::batcher::Batcher;
use std::hint::black_box;
use std::time::{Duration, Instant};

const TOTAL: usize = 100 * 1024 * 1024;
const CHUNK: usize = 64 * 1024;

fn batch_100mb(c: &mut Criterion) {
    let chunk = vec![b'x'; CHUNK];
    let mut group = c.benchmark_group("batcher");
    group.throughput(Throughput::Bytes(TOTAL as u64));
    group.sample_size(10);
    group.bench_function("100MB_in_64KB_reads", |b| {
        b.iter(|| {
            let mut batcher = Batcher::new();
            let mut now = Instant::now();
            let mut out = 0usize;
            for _ in 0..TOTAL / CHUNK {
                now += Duration::from_micros(50);
                if let Some(batch) = batcher.poll(now) {
                    out += batch.len();
                }
                if let Some(batch) = batcher.push(black_box(&chunk), now) {
                    out += batch.len();
                }
            }
            out += batcher.drain().map_or(0, |b| b.len());
            assert_eq!(out, TOTAL);
        });
    });
    group.finish();
}

criterion_group!(benches, batch_100mb);
criterion_main!(benches);
