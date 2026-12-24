//! Any bytes, split anywhere, must parse without panicking, and the split must not change
//! the result. Unrelated bytes are never lost: with no OSC in the input, output == input.
#![no_main]

use libfuzzer_sys::fuzz_target;
use lumen_shell_integration::{Parser, Trust};

fuzz_target!(|input: (&[u8], u16, bool)| {
    let (bytes, cut, plain) = input;
    let trust = || if plain { Trust::Plain } else { Trust::Nonce("n".into()) };
    let whole = Parser::new(trust()).feed(bytes.to_vec());
    let cut = usize::from(cut) % (bytes.len() + 1);
    let mut split = Parser::new(trust());
    let mut first = split.feed(bytes[..cut].to_vec());
    let second = split.feed(bytes[cut..].to_vec());
    first.data.extend_from_slice(&second.data);
    assert_eq!(first.data, whole.data);
    assert_eq!(first.events.len() + second.events.len(), whole.events.len());
    first.env.extend(second.env);
    assert_eq!(first.env, whole.env);
    if !bytes.windows(2).any(|w| w == b"\x1b]") {
        // An ESC at the very end waits for the byte that says what it starts.
        assert_eq!(whole.data, bytes.strip_suffix(b"\x1b").unwrap_or(bytes));
    }
});
