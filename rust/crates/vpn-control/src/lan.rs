//! An office's address range.

use std::net::Ipv4Addr;

/// Where the second addresses of offices come from (`10.208.0.0/12`): inside
/// the private space, in a part home routers don't use.
const ALIASES: Lan = Lan {
    network: 0x0AD0_0000,
    prefix: 12,
};

/// An IPv4 range, `192.168.1.0/24`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lan {
    network: u32,
    prefix: u8,
}

impl Lan {
    /// Reads a private range of an office: `/16` at the largest, `/30` at the
    /// smallest. An address inside it stands for the range. `None` for
    /// anything else, a public range above all: that would send a part of
    /// everyone's internet through the office.
    pub fn parse(text: &str) -> Option<Self> {
        let (address, prefix) = text.trim().split_once('/')?;
        let address: Ipv4Addr = address.parse().ok()?;
        let prefix: u8 = prefix.parse().ok()?;
        if !(16..=30).contains(&prefix) || !address.is_private() {
            return None;
        }
        let mask = u32::MAX << (32 - prefix);
        Some(Self {
            network: u32::from(address) & mask,
            prefix,
        })
    }

    fn size(self) -> u32 {
        1 << (32 - u32::from(self.prefix))
    }

    pub fn overlaps(self, other: Self) -> bool {
        let last = |lan: Self| lan.network + (lan.size() - 1);
        self.network <= last(other) && other.network <= last(self)
    }

    /// A second range of the same size that none of `taken` touches. A device
    /// whose own network has the office's addresses reaches the office
    /// through it: the last part of an address stays the same.
    pub fn alias(self, taken: &[Self]) -> Option<Self> {
        (0..ALIASES.size() / self.size())
            .map(|index| Self {
                network: ALIASES.network + index * self.size(),
                prefix: self.prefix,
            })
            .find(|candidate| {
                !candidate.overlaps(self) && !taken.iter().any(|lan| lan.overlaps(*candidate))
            })
    }
}

impl std::fmt::Display for Lan {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", Ipv4Addr::from(self.network), self.prefix)
    }
}
