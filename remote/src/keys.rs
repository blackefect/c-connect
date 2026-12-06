//! X11-Keysyms (so liefert guacamole-common-js die Tasten) → RDP-Eingaben.
//!
//! Sondertasten und Modifikatoren gehen als Scancode. Text geht als Unicode-Ereignis, dann
//! stimmt das Zeichen unabhängig vom Tastaturlayout des Servers. Bei gedrückter Strg-, Alt-
//! oder Windows-Taste werden Buchstaben und Ziffern als Scancode geschickt, damit Kürzel wie
//! Strg+C oder Win+R funktionieren (Positionen nach dem gewählten Layout).

pub enum Rdp {
    Scancode(bool, u8),
    Unicode(char),
    Ignore,
}

/// Scancode (extended, code) für Sondertasten
pub fn special(ks: u32) -> Option<(bool, u8)> {
    Some(match ks {
        0xff08 => (false, 0x0E), // BackSpace
        0xff09 | 0xfe20 => (false, 0x0F), // Tab, ISO_Left_Tab
        0xff0d => (false, 0x1C), // Return
        0xff1b => (false, 0x01), // Escape
        0x0020 => (false, 0x39), // Leertaste
        0xff63 => (true, 0x52),  // Insert
        0xffff => (true, 0x53),  // Delete
        0xff50 => (true, 0x47),  // Home
        0xff57 => (true, 0x4F),  // End
        0xff55 => (true, 0x49),  // Page Up
        0xff56 => (true, 0x51),  // Page Down
        0xff51 => (true, 0x4B),  // Left
        0xff52 => (true, 0x48),  // Up
        0xff53 => (true, 0x4D),  // Right
        0xff54 => (true, 0x50),  // Down
        0xffbe..=0xffc7 => (false, 0x3B + (ks - 0xffbe) as u8), // F1–F10
        0xffc8 => (false, 0x57), // F11
        0xffc9 => (false, 0x58), // F12
        0xffe1 => (false, 0x2A), // Shift_L
        0xffe2 => (false, 0x36), // Shift_R
        0xffe3 => (false, 0x1D), // Control_L
        0xffe4 => (true, 0x1D),  // Control_R
        0xffe9 | 0xffe7 => (false, 0x38), // Alt_L, Meta_L
        0xffea | 0xffe8 => (true, 0x38),  // Alt_R, Meta_R
        0xffeb => (true, 0x5B),  // Super_L
        0xffec => (true, 0x5C),  // Super_R
        0xff67 => (true, 0x5D),  // Menu
        0xffe5 => (false, 0x3A), // Caps_Lock
        0xff7f => (false, 0x45), // Num_Lock
        0xff14 => (false, 0x46), // Scroll_Lock
        0xff61 => (true, 0x37),  // Print
        0xff8d => (true, 0x1C),  // KP_Enter
        0xffaa => (false, 0x37), // KP_Multiply
        0xffab => (false, 0x4E), // KP_Add
        0xffad => (false, 0x4A), // KP_Subtract
        0xffae | 0xffac => (false, 0x53), // KP_Decimal, KP_Separator
        0xffaf => (true, 0x35),  // KP_Divide
        0xffb0 => (false, 0x52), 0xffb1 => (false, 0x4F), 0xffb2 => (false, 0x50), 0xffb3 => (false, 0x51),
        0xffb4 => (false, 0x4B), 0xffb5 => (false, 0x4C), 0xffb6 => (false, 0x4D), 0xffb7 => (false, 0x47),
        0xffb8 => (false, 0x48), 0xffb9 => (false, 0x49), // KP_0–KP_9
        _ => return None,
    })
}

/// Scancode einer Buchstaben-/Zifferntaste (für Tastenkürzel)
fn letter(c: char, layout: u32) -> Option<u8> {
    let c = c.to_ascii_lowercase();
    let de = matches!(layout, 0x0407 | 0x0807 | 0x0C07 | 0x1007 | 0x1407);
    let fr = matches!(layout, 0x040C | 0x080C);
    Some(match c {
        '1'..='9' => 0x02 + (c as u8 - b'1'),
        '0' => 0x0B,
        'q' if fr => 0x1E, 'a' if fr => 0x10, 'w' if fr => 0x2C, 'z' if fr => 0x11, 'm' if fr => 0x27,
        'z' if de => 0x15, 'y' if de => 0x2C,
        'q' => 0x10, 'w' => 0x11, 'e' => 0x12, 'r' => 0x13, 't' => 0x14, 'y' => 0x15, 'u' => 0x16,
        'i' => 0x17, 'o' => 0x18, 'p' => 0x19, 'a' => 0x1E, 's' => 0x1F, 'd' => 0x20, 'f' => 0x21,
        'g' => 0x22, 'h' => 0x23, 'j' => 0x24, 'k' => 0x25, 'l' => 0x26, 'z' => 0x2C, 'x' => 0x2D,
        'c' => 0x2E, 'v' => 0x2F, 'b' => 0x30, 'n' => 0x31, 'm' => 0x32,
        _ => return None,
    })
}

pub fn keysym_char(ks: u32) -> Option<char> {
    match ks {
        0x20..=0x7e | 0xa0..=0xff => char::from_u32(ks),
        0x0100_0000..=0x0110_ffff => char::from_u32(ks - 0x0100_0000),
        0x20ac => Some('€'),
        _ => None,
    }
}

/// `shortcut`: Strg, Alt (links) oder Windows-Taste gedrückt
pub fn translate(ks: u32, shortcut: bool, layout: u32) -> Rdp {
    if ks == 0xfe03 || ks == 0xff7e { return Rdp::Ignore; } // AltGr: Zeichen kommt als Unicode
    if let Some((e, c)) = special(ks) { return Rdp::Scancode(e, c); }
    match keysym_char(ks) {
        Some(ch) if shortcut => match letter(ch, layout) {
            Some(c) => Rdp::Scancode(false, c),
            None => Rdp::Unicode(ch),
        },
        Some(ch) => Rdp::Unicode(ch),
        None => Rdp::Ignore,
    }
}

/// Tastaturlayout (Windows-KLID) aus der Verbindungseinstellung, Standard Deutsch
pub fn layout_id(name: &str) -> u32 {
    match name {
        n if n.starts_with("en-us") => 0x0409,
        n if n.starts_with("en-gb") => 0x0809,
        n if n.starts_with("de-ch") => 0x0807,
        n if n.starts_with("fr-fr") => 0x040C,
        n if n.starts_with("fr-ch") => 0x100C,
        n if n.starts_with("it-it") => 0x0410,
        n if n.starts_with("es-es") => 0x040A,
        n if n.starts_with("nl-nl") => 0x0413,
        _ => 0x0407,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mapping() {
        assert!(matches!(translate(0xff0d, false, 0x0407), Rdp::Scancode(false, 0x1C)));
        assert!(matches!(translate('a' as u32, false, 0x0407), Rdp::Unicode('a')));
        assert!(matches!(translate('z' as u32, true, 0x0407), Rdp::Scancode(false, 0x15)));
        assert!(matches!(translate('z' as u32, true, 0x0409), Rdp::Scancode(false, 0x2C)));
        assert!(matches!(translate(0x0100_20ac, false, 0x0407), Rdp::Unicode('€')));
        assert!(matches!(translate(0xfe03, false, 0x0407), Rdp::Ignore));
    }
}
