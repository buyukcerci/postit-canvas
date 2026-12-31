//! The pictures in icon.ico. The small ones are drawn separately, so Windows should not have to
//! make them from a larger one.

use tauri::image::Image;

const SIZES: [u32; 8] = [16, 20, 24, 32, 40, 48, 64, 256];

/// The picture for a place of so many pixels. Between two sizes Windows makes the larger one smaller.
pub fn load(pixels: f64) -> Option<Image<'static>> {
    Image::from_app_icon_resource(drawn_size(pixels)).ok()
}

fn drawn_size(pixels: f64) -> u32 {
    let needed = pixels.round() as u32;
    SIZES
        .into_iter()
        .find(|size| *size >= needed)
        .unwrap_or(256)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_gets_the_picture_of_its_size_or_the_next_larger_one() {
        let sizes = [1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 5.0].map(|scale| drawn_size(16.0 * scale));
        assert_eq!(sizes, [16, 20, 24, 32, 32, 40, 256]);
        assert_eq!(drawn_size(1000.0), 256);
    }

    #[test]
    fn the_icon_file_has_every_size() {
        let file = include_bytes!("../icons/icon.ico");
        // After 6 bytes come 16 for each picture. The first is the width, with 0 for 256.
        let entries = file[6..].chunks(16).take(file[4].into());
        let widths: Vec<u32> = entries
            .map(|entry| if entry[0] == 0 { 256 } else { entry[0].into() })
            .collect();
        assert_eq!(widths, SIZES);
    }
}
