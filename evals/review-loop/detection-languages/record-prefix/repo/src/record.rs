const HEADER_BYTES: usize = 4;

#[derive(Debug, PartialEq)]
pub enum PrefixError {
    Incomplete,
}

pub fn encode(body: &[u8]) -> Result<Vec<u8>, PrefixError> {
    let mut out = Vec::with_capacity(HEADER_BYTES + body.len());
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(body);
    Ok(out)
}

/// Splits the first record off `buffer`, returning its body and the bytes after it.
pub fn decode(buffer: &[u8]) -> Result<(&[u8], &[u8]), PrefixError> {
    if buffer.len() < HEADER_BYTES {
        return Err(PrefixError::Incomplete);
    }
    let (header, rest) = buffer.split_at(HEADER_BYTES);
    let length = u32::from_be_bytes(header.try_into().unwrap()) as usize;
    if rest.len() < length {
        return Err(PrefixError::Incomplete);
    }
    Ok(rest.split_at(length))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let encoded = encode(b"sku-9").unwrap();
        let (body, rest) = decode(&encoded).unwrap();
        assert_eq!((body, rest), (&b"sku-9"[..], &b""[..]));
    }
}
