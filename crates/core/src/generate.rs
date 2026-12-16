//! Strong random password generation.
//!
//! Ambiguous glyphs (`l`, `I`, `O`, `0`, `1`) are left out so a generated
//! password can be read aloud or typed from a screen without mistakes.

use crate::crypto::random_bytes;

const LOWER: &str = "abcdefghijkmnopqrstuvwxyz";
const UPPER: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS: &str = "23456789";
const SYMBOLS: &str = "!@#$%^&*()-_=+[]{};:,.?";

/// Generate a password of `length` characters.
///
/// Every enabled character class is guaranteed to appear at least once, then
/// the result is shuffled so the guaranteed characters are not at the front.
pub fn password(length: usize, symbols: bool) -> String {
    if length == 0 {
        return String::new();
    }

    let groups: Vec<&str> = if symbols {
        vec![LOWER, UPPER, DIGITS, SYMBOLS]
    } else {
        vec![LOWER, UPPER, DIGITS]
    };

    let mut chars: Vec<char> = Vec::with_capacity(length);
    for group in &groups {
        if chars.len() >= length {
            break;
        }
        chars.push(pick(group));
    }

    let all: String = groups.concat();
    while chars.len() < length {
        chars.push(pick(&all));
    }

    // Fisher-Yates shuffle.
    for i in (1..chars.len()).rev() {
        let j = random_index(i + 1);
        chars.swap(i, j);
    }

    chars.into_iter().collect()
}

fn pick(set: &str) -> char {
    let chars: Vec<char> = set.chars().collect();
    chars[random_index(chars.len())]
}

fn random_index(bound: usize) -> usize {
    assert!(bound > 0 && bound <= u32::MAX as usize);
    if bound == 1 {
        return 0;
    }
    let bound_u32 = bound as u32;
    let limit = u32::MAX - (u32::MAX % bound_u32);
    loop {
        let value = u32::from_le_bytes(random_bytes::<4>());
        if value < limit {
            return (value % bound_u32) as usize;
        }
    }
}
