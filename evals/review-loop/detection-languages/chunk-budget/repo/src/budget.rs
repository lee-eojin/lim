/// Bytes of `incoming` the writer will send. The peer cap is not applied yet.
pub fn take(_used: u32, incoming: u32) -> u32 {
    incoming
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_the_bytes_it_was_given() {
        assert_eq!(take(0, 64), 64);
        assert_eq!(take(100, 50), 50);
    }
}
