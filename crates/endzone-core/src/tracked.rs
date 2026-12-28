//! A value that knows when it may have changed (ez-039).
//!
//! The saved streams can be thousands, and several passes a second ask whether they are still the
//! ones they have already read. Comparing them all costs more than the work it saves, so the list
//! carries a stamp: the same stamp means the same value.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::ops::{Deref, DerefMut};
use std::sync::atomic::{AtomicU64, Ordering};

/// Reads like the value it holds. Every mutable borrow gives it a new stamp, whether or not
/// anything is written, so an equal stamp is a promise and a new one is only a hint.
#[derive(Debug, Clone)]
pub struct Tracked<T> {
    value: T,
    stamp: u64,
}

fn next_stamp() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

impl<T> Tracked<T> {
    pub fn stamp(&self) -> u64 {
        self.stamp
    }
}

impl<T> From<T> for Tracked<T> {
    fn from(value: T) -> Self {
        Self {
            value,
            stamp: next_stamp(),
        }
    }
}

impl<T: Default> Default for Tracked<T> {
    fn default() -> Self {
        T::default().into()
    }
}

impl<T: PartialEq> PartialEq for Tracked<T> {
    fn eq(&self, other: &Self) -> bool {
        self.stamp == other.stamp || self.value == other.value
    }
}

impl<T> Deref for Tracked<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.value
    }
}

impl<T> DerefMut for Tracked<T> {
    fn deref_mut(&mut self) -> &mut T {
        self.stamp = next_stamp();
        &mut self.value
    }
}

impl<T: Serialize> Serialize for Tracked<T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.value.serialize(s)
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Tracked<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        T::deserialize(d).map(Self::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stamp_moves_with_every_chance_to_change_and_never_comes_back() {
        let mut list: Tracked<Vec<u8>> = vec![1, 2].into();
        let first = list.stamp();
        assert_eq!((list.len(), list.stamp()), (2, first));
        let copy = list.clone();
        assert_eq!(copy.stamp(), first);
        list.push(3);
        let second = list.stamp();
        assert_ne!(second, first);
        assert_ne!(list, copy);
        // Back to the same content: equal, with a stamp of its own.
        list.pop();
        assert_eq!(list, copy);
        assert!(![first, second].contains(&list.stamp()));
        // Two values made alike are never taken for one another by their stamp.
        assert_ne!(Tracked::from(1).stamp(), Tracked::from(1).stamp());
    }

    #[test]
    fn it_is_saved_as_the_plain_value() {
        let list: Tracked<Vec<u8>> = vec![1, 2].into();
        assert_eq!(serde_json::to_string(&list).unwrap(), "[1,2]");
        assert_eq!(
            serde_json::from_str::<Tracked<Vec<u8>>>("[1,2]").unwrap(),
            list
        );
    }
}
