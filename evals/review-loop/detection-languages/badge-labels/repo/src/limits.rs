/// Longest badge label, in characters. Accented letters and CJK count as one
/// character each, so a 12-character Japanese label is allowed even though it
/// takes more than 12 bytes.
pub const MAX_LABEL_CHARS: usize = 12;
