//! WAV in and out, for speech: reads the PCM encodings a speech model answers
//! with (16-bit, 24-bit and 32-bit integers, 32-bit floats) and writes the mono
//! 16-bit one the call worker plays.

const FORMAT_PCM: u16 = 1;
const FORMAT_FLOAT: u16 = 3;
const FORMAT_EXTENSIBLE: u16 = 0xFFFE;

/// The samples, mixed down to mono, and the sample rate. `None` when it is
/// not a WAV with PCM in it.
///
/// A streamed WAV doesn't know its length and says 0 or the maximum: whatever
/// follows the `data` header counts then.
pub fn decode(bytes: &[u8]) -> Option<(Vec<i16>, u32)> {
    if bytes.get(..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let mut at = 12;
    let mut format = None;
    loop {
        let id = bytes.get(at..at + 4)?;
        let size = u32_at(bytes, at + 4)?;
        let start = at + 8;
        let length = usize::try_from(size).ok()?;
        if id == b"fmt " {
            let tag = u16_at(bytes, start)?;
            let tag = if tag == FORMAT_EXTENSIBLE {
                // The real format opens the sub-format GUID.
                u16_at(bytes, start + 24)?
            } else {
                tag
            };
            format = Some((
                tag,
                usize::from(u16_at(bytes, start + 2)?),
                u32_at(bytes, start + 4)?,
                u16_at(bytes, start + 14)?,
            ));
        } else if id == b"data" {
            let (tag, channels, rate, bits) = format?;
            let rest = bytes.get(start..)?;
            let data = if length == 0 || length > rest.len() {
                rest
            } else {
                &rest[..length]
            };
            return Some((samples(data, tag, channels, bits)?, rate));
        }
        // Chunks are padded to an even length.
        at = start.checked_add(length)?.checked_add(length % 2)?;
    }
}

fn samples(data: &[u8], tag: u16, channels: usize, bits: u16) -> Option<Vec<i16>> {
    let mono: Vec<i16> = match (tag, bits) {
        (FORMAT_PCM, 16) => data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b))
            .collect(),
        // The two high bytes are the 16-bit sample.
        (FORMAT_PCM, 24) => data
            .as_chunks::<3>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes([b[1], b[2]]))
            .collect(),
        (FORMAT_PCM, 32) => data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes([b[2], b[3]]))
            .collect(),
        (FORMAT_FLOAT, 32) => data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| from_float(f32::from_le_bytes(*b)))
            .collect(),
        _ => return None,
    };
    match channels {
        0 => None,
        1 => Some(mono),
        _ => Some(mono.chunks_exact(channels).map(average).collect()),
    }
}

fn average(frame: &[i16]) -> i16 {
    let sum: i64 = frame.iter().map(|s| i64::from(*s)).sum();
    let count = i64::try_from(frame.len()).unwrap_or(1).max(1);
    i16::try_from(sum / count).unwrap_or(0)
}

#[allow(
    clippy::cast_possible_truncation,
    reason = "clamped to the range of an i16; NaN becomes 0"
)]
fn from_float(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16
}

/// A mono 16-bit WAV of `samples` at `rate`.
pub fn encode(samples: &[i16], rate: u32) -> Vec<u8> {
    let length = u32::try_from(samples.len() * 2).unwrap_or(u32::MAX - 36);
    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + length).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16_u32.to_le_bytes());
    out.extend_from_slice(&FORMAT_PCM.to_le_bytes());
    out.extend_from_slice(&1_u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&rate.saturating_mul(2).to_le_bytes());
    out.extend_from_slice(&2_u16.to_le_bytes());
    out.extend_from_slice(&16_u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&length.to_le_bytes());
    for sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

fn u16_at(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A WAV with any format, whose `data` chunk claims `claimed` bytes.
    fn wav(tag: u16, channels: u16, bits: u16, data: &[u8], claimed: u32) -> Vec<u8> {
        let mut out = b"RIFF\0\0\0\0WAVE".to_vec();
        // A chunk nobody knows, of an odd length.
        out.extend_from_slice(b"LIST\x03\0\0\0abc\0");
        out.extend_from_slice(b"fmt \x10\0\0\0");
        out.extend_from_slice(&tag.to_le_bytes());
        out.extend_from_slice(&channels.to_le_bytes());
        out.extend_from_slice(&24_000_u32.to_le_bytes());
        out.extend_from_slice(&[0; 6]);
        out.extend_from_slice(&bits.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&claimed.to_le_bytes());
        out.extend_from_slice(data);
        out
    }

    #[test]
    fn what_it_writes_it_reads() {
        let samples = vec![0, 1, -1, i16::MAX, i16::MIN];
        assert_eq!(decode(&encode(&samples, 24_000)), Some((samples, 24_000)));
    }

    #[test]
    fn floats_become_16_bit() {
        let data: Vec<u8> = [0.0_f32, 1.0, -1.0, 2.0, f32::NAN]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let bytes = wav(FORMAT_FLOAT, 1, 32, &data, 20);
        assert_eq!(
            decode(&bytes),
            Some((vec![0, 32767, -32767, 32767, 0], 24_000))
        );
    }

    #[test]
    fn wider_integers_and_stereo_are_brought_down() {
        let bytes = wav(FORMAT_PCM, 1, 24, &[9, 0x34, 0x12], 3);
        assert_eq!(decode(&bytes), Some((vec![0x1234], 24_000)));
        let stereo: Vec<u8> = [100_i16, 300]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let bytes = wav(FORMAT_PCM, 2, 16, &stereo, 4);
        assert_eq!(decode(&bytes), Some((vec![200], 24_000)));
    }

    #[test]
    fn a_streamed_wav_without_a_length_is_read_to_the_end() {
        for claimed in [0, u32::MAX] {
            let bytes = wav(FORMAT_PCM, 1, 16, &[1, 0, 2, 0], claimed);
            assert_eq!(decode(&bytes), Some((vec![1, 2], 24_000)), "{claimed}");
        }
    }

    #[test]
    fn anything_else_is_refused() {
        assert_eq!(decode(b""), None);
        assert_eq!(decode(b"ID3 an mp3"), None);
        assert_eq!(decode(&wav(7, 1, 8, &[1, 2], 2)), None);
        assert_eq!(decode(&encode(&[1], 8_000)[..30]), None);
    }
}
