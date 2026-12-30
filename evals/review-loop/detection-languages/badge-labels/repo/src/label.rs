/// Returns the label as stored. Callers show it in full.
pub fn display_label(label: &str) -> String {
    label.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_short_ascii_label() {
        assert_eq!(display_label("lobby"), "lobby");
    }
}
