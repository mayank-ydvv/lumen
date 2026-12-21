//! Keeps the start and end of a command's output within a fixed size.

/// Bytes kept from the start of the output.
pub const HEAD: usize = 16 * 1024;
/// Bytes kept from the end of the output.
pub const TAIL: usize = 16 * 1024;

/// The first [`HEAD`] and last [`TAIL`] bytes of a stream, and its full length.
///
/// Memory is bounded by `HEAD + 2 × TAIL`; each byte is copied at most twice (amortised
/// O(1) per byte).
#[derive(Debug, Default)]
pub struct Capture {
    head: Vec<u8>,
    tail: Vec<u8>,
    total: u64,
}

impl Capture {
    /// Adds output.
    pub fn push(&mut self, mut bytes: &[u8]) {
        self.total += bytes.len() as u64;
        let room = HEAD - self.head.len();
        if room > 0 {
            let take = room.min(bytes.len());
            self.head.extend_from_slice(&bytes[..take]);
            bytes = &bytes[take..];
        }
        if bytes.len() >= TAIL {
            self.tail.clear();
            self.tail.extend_from_slice(&bytes[bytes.len() - TAIL..]);
            return;
        }
        self.tail.extend_from_slice(bytes);
        if self.tail.len() > 2 * TAIL {
            self.tail.drain(..self.tail.len() - TAIL);
        }
    }

    /// Bytes pushed in all.
    #[must_use]
    pub fn total(&self) -> u64 {
        self.total
    }

    /// The kept bytes and whether something in the middle was left out.
    #[must_use]
    pub fn into_parts(mut self) -> (Vec<u8>, Option<Vec<u8>>) {
        let kept = (self.head.len() + self.tail.len()) as u64;
        if self.tail.len() > TAIL {
            self.tail.drain(..self.tail.len() - TAIL);
        }
        if kept == self.total {
            self.head.extend_from_slice(&self.tail);
            (self.head, None)
        } else {
            (self.head, Some(self.tail))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_output_is_kept_whole() {
        let mut c = Capture::default();
        c.push(b"hello ");
        c.push(b"world");
        assert_eq!(c.total(), 11);
        assert_eq!(c.into_parts(), (b"hello world".to_vec(), None));
    }

    #[test]
    fn long_output_keeps_head_and_tail_in_any_chunking() {
        let data: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        for chunk in [1, 7, 4096, 16 * 1024, 70_000] {
            let mut c = Capture::default();
            for part in data.chunks(chunk) {
                c.push(part);
            }
            assert_eq!(c.total(), data.len() as u64);
            let (head, tail) = c.into_parts();
            assert_eq!(head, data[..HEAD]);
            assert_eq!(tail.unwrap(), data[data.len() - TAIL..], "chunk {chunk}");
        }
    }

    #[test]
    fn output_just_over_the_head_is_not_split() {
        let data = vec![b'x'; HEAD + 10];
        let mut c = Capture::default();
        c.push(&data);
        assert_eq!(c.into_parts(), (data, None));
    }
}
