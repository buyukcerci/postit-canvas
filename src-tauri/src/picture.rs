//! Tells from the content of a file which kind of picture it is, how large it is and whether
//! it is whole. The web view draws the pictures; this only looks at how the file is built.

use std::io::{self, BufRead, ErrorKind, Read, Seek, SeekFrom};

/// The largest phone photos have as many. Four bytes for each are in the memory while it is drawn.
const MAX_PIXELS: u64 = 200_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    Jpeg,
    Png,
    WebP,
    Gif,
}

impl Kind {
    pub const ALL: [Self; 4] = [Self::Jpeg, Self::Png, Self::WebP, Self::Gif];

    pub fn extension(self) -> &'static str {
        match self {
            Self::Jpeg => "jpg",
            Self::Png => "png",
            Self::WebP => "webp",
            Self::Gif => "gif",
        }
    }

    pub fn media_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::WebP => "image/webp",
            Self::Gif => "image/gif",
        }
    }

    /// The kind that a file with this start has, whatever its name is.
    pub fn of(start: &[u8]) -> Option<Self> {
        if start.starts_with(b"\xff\xd8\xff") {
            Some(Self::Jpeg)
        } else if start.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if start.starts_with(b"GIF87a") || start.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else if start.starts_with(b"RIFF") && start.get(8..12) == Some(b"WEBP") {
            Some(Self::WebP)
        } else {
            None
        }
    }
}

/// Why a file cannot be a photo in the app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    /// Not a picture, or one of another kind.
    Foreign,
    /// A part of the file is missing or makes no sense.
    Damaged,
    TooLarge,
}

/// Looks through the whole file. An error means that it could not be read.
pub fn inspect(file: &mut (impl BufRead + Seek)) -> io::Result<Result<Kind, Problem>> {
    let mut start = Vec::new();
    file.by_ref().take(12).read_to_end(&mut start)?;
    let Some(kind) = Kind::of(&start) else {
        return Ok(Err(Problem::Foreign));
    };
    file.rewind()?;
    let size = match kind {
        Kind::Jpeg => jpeg_size(file),
        Kind::Png => png_size(file),
        Kind::WebP => webp_size(file),
        Kind::Gif => gif_size(file),
    };
    Ok(match size {
        Ok((0, _) | (_, 0)) => Err(Problem::Damaged),
        Ok((width, height)) if u64::from(width) * u64::from(height) > MAX_PIXELS => {
            Err(Problem::TooLarge)
        }
        Ok(_) => Ok(kind),
        Err(error) if is_damage(&error) => Err(Problem::Damaged),
        Err(error) => return Err(error),
    })
}

/// Tells an end that comes too early or a wrong content from a disk that cannot be read.
pub fn is_damage(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::UnexpectedEof | ErrorKind::InvalidData | ErrorKind::InvalidInput
    )
}

fn damaged() -> io::Error {
    ErrorKind::InvalidData.into()
}

fn bytes<const N: usize>(file: &mut impl Read) -> io::Result<[u8; N]> {
    let mut bytes = [0; N];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

type Size = io::Result<(u32, u32)>;

/// Goes from marker to marker until the one for the end. A photo that was cut off has none.
fn jpeg_size(file: &mut (impl BufRead + Seek)) -> Size {
    file.seek_relative(2)?;
    let mut size = None;
    loop {
        match next_marker(file)? {
            0xd9 => return size.ok_or_else(damaged),
            // These have no content.
            0x01 | 0xd0..=0xd8 => {}
            marker => {
                let length = u16::from_be_bytes(bytes(file)?);
                let mut rest = i64::from(length) - 2;
                let is_frame =
                    matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc);
                if is_frame && size.is_none() {
                    let [_, h1, h2, w1, w2] = bytes(file)?;
                    size = Some((
                        u32::from(u16::from_be_bytes([w1, w2])),
                        u32::from(u16::from_be_bytes([h1, h2])),
                    ));
                    rest -= 5;
                }
                if rest < 0 {
                    return Err(damaged());
                }
                file.seek_relative(rest)?;
            }
        }
    }
}

/// Also goes over the picture itself, in which FF is always followed by a zero.
fn next_marker(file: &mut impl BufRead) -> io::Result<u8> {
    loop {
        let buffer = file.fill_buf()?;
        if buffer.is_empty() {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        let Some(at) = buffer.iter().position(|byte| *byte == 0xff) else {
            let length = buffer.len();
            file.consume(length);
            continue;
        };
        file.consume(at + 1);
        let [mut code] = bytes(file)?;
        while code == 0xff {
            [code] = bytes(file)?;
        }
        if code != 0 {
            return Ok(code);
        }
    }
}

fn png_size(file: &mut (impl BufRead + Seek)) -> Size {
    file.seek_relative(8)?;
    let mut size = None;
    loop {
        let length = i64::from(u32::from_be_bytes(bytes(file)?));
        let name: [u8; 4] = bytes(file)?;
        // Behind every part there are four bytes to check it.
        let mut rest = length + 4;
        match (&name, size) {
            (b"IHDR", None) if length >= 8 => {
                let [width, height]: [[u8; 4]; 2] = [bytes(file)?, bytes(file)?];
                size = Some((u32::from_be_bytes(width), u32::from_be_bytes(height)));
                rest -= 8;
            }
            (b"IEND", Some(size)) => return bytes::<4>(file).map(|_| size),
            (_, Some(_)) => {}
            (_, None) => return Err(damaged()),
        }
        file.seek_relative(rest)?;
    }
}

fn gif_size(file: &mut (impl BufRead + Seek)) -> Size {
    file.seek_relative(6)?;
    let [w1, w2, h1, h2, flags, _, _] = bytes(file)?;
    skip_colors(file, flags)?;
    let mut has_picture = false;
    loop {
        match bytes(file)? {
            [0x2c] => {
                let place: [u8; 9] = bytes(file)?;
                skip_colors(file, place[8])?;
                file.seek_relative(1)?;
                has_picture = true;
            }
            [0x21] => file.seek_relative(1)?,
            [0x3b] if has_picture => {
                let side = |low, high| u32::from(u16::from_le_bytes([low, high]));
                return Ok((side(w1, w2), side(h1, h2)));
            }
            _ => return Err(damaged()),
        }
        // The content comes in pieces with their length in front, and the last one is empty.
        loop {
            match bytes(file)? {
                [0] => break,
                [length] => file.seek_relative(length.into())?,
            }
        }
    }
}

fn skip_colors(file: &mut impl Seek, flags: u8) -> io::Result<()> {
    if flags & 0x80 == 0 {
        return Ok(());
    }
    file.seek_relative(3 << ((flags & 7) + 1))
}

fn webp_size(file: &mut (impl BufRead + Seek)) -> Size {
    let end = file.seek(SeekFrom::End(0))?;
    file.seek(SeekFrom::Start(4))?;
    if u64::from(u32::from_le_bytes(bytes(file)?)) + 8 > end {
        return Err(damaged());
    }
    file.seek_relative(4)?;
    let name: [u8; 4] = bytes(file)?;
    file.seek_relative(4)?;
    match &name {
        b"VP8X" => {
            let [_, _, _, _, w1, w2, w3, h1, h2, h3] = bytes(file)?;
            let side = |a, b, c| u32::from_le_bytes([a, b, c, 0]) + 1;
            Ok((side(w1, w2, w3), side(h1, h2, h3)))
        }
        b"VP8L" => {
            let [0x2f, a, b, c, d] = bytes(file)? else {
                return Err(damaged());
            };
            let sides = u32::from_le_bytes([a, b, c, d]);
            Ok(((sides & 0x3fff) + 1, ((sides >> 14) & 0x3fff) + 1))
        }
        b"VP8 " => {
            let [_, _, _, 0x9d, 0x01, 0x2a, w1, w2, h1, h2] = bytes(file)? else {
                return Err(damaged());
            };
            let side = |low, high| u32::from(u16::from_le_bytes([low, high]) & 0x3fff);
            Ok((side(w1, w2), side(h1, h2)))
        }
        _ => Err(damaged()),
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Cursor;

    /// A PNG file with this size. It has no content that could be drawn.
    pub fn png(width: u32, height: u32) -> Vec<u8> {
        let mut file = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        file.extend(width.to_be_bytes());
        file.extend(height.to_be_bytes());
        file.extend(b"\x08\x02\0\0\0crc.\0\0\0\x04IDAT\xff\xd9;;crc.\0\0\0\0IENDcrc.");
        file
    }

    fn jpeg(width: u16, height: u16) -> Vec<u8> {
        // The first part is where cameras write what they know, with a smaller picture in it.
        let mut file = b"\xff\xd8\xff\xe1\0\x0c\xff\xd8\xff\xd9\xff\xc0\0\0\0\x01".to_vec();
        file.extend(b"\xff\xc4\0\x04ab\xff\xff\xc2\0\x0b\x08");
        file.extend(height.to_be_bytes());
        file.extend(width.to_be_bytes());
        file.extend(
            b"\x01\x01\x11\0\xff\xda\0\x04abpicture\xff\0\xff\xd0more\xff\xda\0\x02x\xff\xd9",
        );
        file
    }

    fn gif(width: u8, height: u8) -> Vec<u8> {
        let mut file = b"GIF89a".to_vec();
        file.extend([width, 0, height, 0, 0x80, 0, 0]);
        file.extend(b"colors\x21\xf9\x04abcd\0\x2c\0\0\0\0\0\0\0\0\0\x02\x02ab\x03cde\0\x3b");
        file
    }

    fn webp(name: &[u8; 4], content: &[u8]) -> Vec<u8> {
        let mut file = b"RIFF".to_vec();
        file.extend((content.len() as u32 + 12).to_le_bytes());
        file.extend(b"WEBP");
        file.extend(name);
        file.extend((content.len() as u32).to_le_bytes());
        file.extend(content);
        file
    }

    fn samples() -> Vec<(Kind, Vec<u8>)> {
        vec![
            (Kind::Jpeg, jpeg(4000, 3000)),
            (Kind::Png, png(4000, 3000)),
            (Kind::Gif, gif(200, 100)),
            (Kind::WebP, webp(b"VP8X", b"\0\0\0\0\x9f\x0f\0\xb7\x0b\0")),
            (Kind::WebP, webp(b"VP8L", b"\x2f\x9f\xcf\xed\x02data")),
            (
                Kind::WebP,
                webp(b"VP8 ", b"\0\0\0\x9d\x01\x2a\xa0\x0f\xb8\x0bdata"),
            ),
        ]
    }

    fn look(bytes: &[u8]) -> Result<Kind, Problem> {
        inspect(&mut Cursor::new(bytes)).unwrap()
    }

    #[test]
    fn the_four_kinds_are_known_by_their_content() {
        for (kind, file) in samples() {
            assert_eq!(look(&file), Ok(kind));
            // Phones add videos and other things behind the picture.
            assert_eq!(look(&[&file[..], b"more"].concat()), Ok(kind));
        }
    }

    #[test]
    fn the_size_is_the_one_of_the_picture_and_not_of_a_smaller_one_in_it() {
        let size = |read: fn(&mut Cursor<Vec<u8>>) -> Size, file: Vec<u8>| {
            read(&mut Cursor::new(file)).unwrap()
        };
        assert_eq!(size(jpeg_size, jpeg(4000, 3000)), (4000, 3000));
        assert_eq!(size(png_size, png(4000, 3000)), (4000, 3000));
        assert_eq!(size(gif_size, gif(200, 100)), (200, 100));
        for (_, file) in samples().split_off(3) {
            assert_eq!(size(webp_size, file), (4000, 3000));
        }
    }

    #[test]
    fn a_picture_that_was_cut_off_is_damaged_wherever_it_ends() {
        for (kind, file) in samples() {
            for end in 12..file.len() {
                assert_eq!(
                    look(&file[..end]),
                    Err(Problem::Damaged),
                    "{kind:?} cut at {end}"
                );
            }
        }
    }

    #[test]
    fn other_files_are_no_pictures_whatever_they_are_called() {
        for foreign in [
            &b""[..],
            b"\xff\xd8",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"\0\0\0\x18ftypheic\0\0\0\0mif1heic",
            b"RIFF\x24\0\0\0WAVEfmt ",
            b"BM\x36\0\0\0\0\0\0\0\x36\0\0\0",
            b"PK\x03\x04 and more of a zip file",
        ] {
            assert_eq!(look(foreign), Err(Problem::Foreign));
        }
    }

    #[test]
    fn a_picture_with_no_or_far_too_many_pixels_is_not_taken() {
        assert_eq!(look(&png(0, 10)), Err(Problem::Damaged));
        assert_eq!(look(&png(16_320, 12_240)), Ok(Kind::Png));
        assert_eq!(look(&png(20_000, 20_000)), Err(Problem::TooLarge));
        assert_eq!(look(&png(u32::MAX, u32::MAX)), Err(Problem::TooLarge));
    }
}
