use crate::label::display_label;

/// Text painted on a badge in the lobby column.
pub fn badge_text(label: &str) -> String {
    display_label(label)
}
