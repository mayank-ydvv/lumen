//! Throughput of the marker parser on coloured output (the common case: escapes on every
//! line, a marker set every ~4 KB), 64 MB in 64 KB reads.
#![allow(missing_docs)]

use criterion::{Criterion, Throughput, criterion_group, criterion_main};
use lumen_shell_integration::{Parser, Trust};
use std::hint::black_box;

const TOTAL: usize = 64 * 1024 * 1024;
const CHUNK: usize = 64 * 1024;

fn sample_chunk() -> Vec<u8> {
    let mut chunk = Vec::with_capacity(CHUNK + 256);
    let mut line = 0;
    while chunk.len() < CHUNK {
        chunk.extend_from_slice(b"\x1b[1;34mdrwxr-xr-x\x1b[0m  12 user  staff   384 Dec 21 10:00 \x1b[32msrc\x1b[0m\r\n");
        line += 1;
        if line % 50 == 0 {
            chunk.extend_from_slice(b"\x1b]133;D;0;n=k\x07\x1b]133;A;n=k\x07$ \x1b]133;B;n=k\x07\x1b]133;C;n=k;cmd=ls%20-la\x07");
        }
    }
    chunk.truncate(CHUNK);
    chunk
}

fn parse_64mb(c: &mut Criterion) {
    let chunk = sample_chunk();
    let mut group = c.benchmark_group("parser");
    group.throughput(Throughput::Bytes(TOTAL as u64));
    group.sample_size(10);
    group.bench_function("coloured_output_64KB_reads", |b| {
        b.iter(|| {
            let mut parser = Parser::new(Trust::Nonce("k".into()));
            let mut out = 0usize;
            for _ in 0..TOTAL / CHUNK {
                let parsed = parser.feed(black_box(chunk.clone()));
                out += parsed.data.len() + parsed.events.len();
            }
            out
        });
    });
    group.finish();
}

criterion_group!(benches, parse_64mb);
criterion_main!(benches);
