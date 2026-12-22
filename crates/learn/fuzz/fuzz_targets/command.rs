#![no_main]
//! Any text can be read in both shell styles, and every part lies inside it.
use libfuzzer_sys::fuzz_target;

fuzz_target!(|text: &str| {
    for powershell in [false, true] {
        let script = lumen_learn::parse(text, powershell);
        for mark in &script.marks {
            assert!(text.get(mark.range.clone()).is_some());
        }
        for word in script.commands.iter().flat_map(|c| &c.words) {
            assert!(text.get(word.range.clone()).is_some());
        }
    }
});
