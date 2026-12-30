use crate::record::{decode, encode, PrefixError};

pub fn pack(body: &[u8]) -> Result<Vec<u8>, PrefixError> {
    encode(body)
}

pub fn unpack(buffer: &[u8]) -> Result<(&[u8], &[u8]), PrefixError> {
    decode(buffer)
}
