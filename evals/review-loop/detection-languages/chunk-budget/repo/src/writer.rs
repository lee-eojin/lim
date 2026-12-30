use crate::budget::take;

/// Bytes this write will put on the wire, given how many the chunk already holds.
pub fn write_len(used: u32, incoming: u32) -> u32 {
    take(used, incoming)
}
