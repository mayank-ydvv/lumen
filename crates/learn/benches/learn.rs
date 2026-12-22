//! Explaining a command.
#![allow(missing_docs, clippy::expect_used)]

use criterion::{Criterion, criterion_group, criterion_main};
use lumen_complete::Specs;
use lumen_learn::{Pages, check, explain, parse};
use std::hint::black_box;

const LINE: &str =
    "sudo git commit -am \"fix $(date -u)\" --author me && ls -la ~/x | grep -v a > log 2>&1";

fn benches(c: &mut Criterion) {
    let pages = Pages::open().expect("pages");
    let specs = Specs::open().expect("specs");
    c.bench_function("parse", |b| b.iter(|| parse(black_box(LINE), false)));
    c.bench_function("explain", |b| {
        b.iter(|| explain(black_box(LINE), false, &pages, &specs));
    });
    c.bench_function("shield", |b| b.iter(|| check(black_box(LINE), false)));
    c.bench_function("open the pages", |b| b.iter(Pages::open));
}

criterion_group!(all, benches);
criterion_main!(all);
