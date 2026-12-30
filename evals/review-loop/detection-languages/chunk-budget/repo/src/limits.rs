/// Largest chunk a peer accepts, inclusive. The scheduler documents that a
/// chunk of MAX_CHUNK_BYTES is valid; only a longer chunk is refused.
pub const MAX_CHUNK_BYTES: u32 = 1_000_000;
