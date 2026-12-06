// Verbatim 1:1 Rust translations of GlyphForge production shaders & effects
// Matches TypeScript implementations in src/effects/

mod color;
mod crt;
mod film;
mod glitch;
pub(crate) mod math;
mod print;
pub(crate) mod raster;
mod texture;

use crate::effects::PostEffect;
use image::RgbaImage;

pub fn dispatch_glyphforge_effect(image: &mut RgbaImage, eff: &PostEffect) -> bool {
    let w = image.width() as usize;
    let h = image.height() as usize;
    if w == 0 || h == 0 {
        return true;
    }

    match eff.id.as_str() {
        "glass_orb" => film::apply_glass_orb(image, eff, w, h),
        "fluted_glass" => film::apply_fluted_glass(image, eff, w, h),
        "frosted_glass" => film::apply_frosted_glass(image, eff, w, h),
        "radial_blur" => film::apply_radial_blur(image, eff, w, h),
        "thermal_vision" => color::apply_thermal_vision(image, eff, w, h),
        "petrol_sheen" => color::apply_petrol_sheen(image, eff, w, h),
        "heat_tint" => color::apply_heat_tint(image, eff, w, h),
        "edge_glow" => color::apply_edge_glow(image, eff, w, h),
        "kaleidoscope_mirror" => color::apply_kaleidoscope_mirror(image, eff, w, h),
        "hex_halftone" => print::apply_hex_halftone(image, eff, w, h),
        "crumpled_paper" => print::apply_crumpled_paper(image, eff, w, h),
        "cyanotype_print" => print::apply_cyanotype_print(image, eff, w, h),
        "emboss_relief" => print::apply_emboss_relief(image, eff, w, h),
        "swirl_distort" => glitch::apply_swirl_distort(image, eff, w, h),
        "led_matrix_panel" => crt::apply_led_matrix_panel(image, eff, w, h),
        "mosaic_tiles" => texture::apply_mosaic_tiles(image, eff, w, h),
        "lego_bricks" => texture::apply_lego_bricks(image, eff, w, h),
        "voxel_3d" => texture::apply_voxel_3d(image, eff, w, h),
        "hex_mosaic" => texture::apply_hex_mosaic(image, eff, w, h),
        "geometric_pattern" => texture::apply_geometric_pattern(image, eff, w, h),
        // Stage 5 CRT (4)
        "crt_screen" => crt::apply_crt_screen(image, eff, w, h),
        "scanline_gf" => crt::apply_scanline_gf(image, eff, w, h),
        "neon_grid" => crt::apply_neon_grid(image, eff, w, h),
        "schematic" => crt::apply_schematic(image, eff, w, h),
        // Stage 5 Film (12)
        "liquid_glass" => film::apply_liquid_glass(image, eff, w, h),
        "vitrine" => film::apply_vitrine(image, eff, w, h),
        "shatter" => film::apply_shatter(image, eff, w, h),
        "lens_refract" => film::apply_lens_refract(image, eff, w, h),
        "lightwind" => film::apply_lightwind(image, eff, w, h),
        "lofi" => film::apply_lofi(image, eff, w, h),
        "warp_bloom" => film::apply_warp_bloom(image, eff, w, h),
        "tilt_shift" => film::apply_tilt_shift(image, eff, w, h),
        "gaussian_blur_gf" => film::apply_gaussian_blur_gf(image, eff, w, h),
        "motion_blur" => film::apply_motion_blur(image, eff, w, h),
        "dreamdust" => film::apply_dreamdust(image, eff, w, h),
        "progressive_blur" => film::apply_progressive_blur(image, eff, w, h),
        // Stage 5 Color (11)
        "anaglyph" => color::apply_anaglyph(image, eff, w, h),
        "chrome" => color::apply_chrome(image, eff, w, h),
        "duotone_gf" => color::apply_duotone_gf(image, eff, w, h),
        "gradient_map_gf" => color::apply_gradient_map_gf(image, eff, w, h),
        "posterize_gf" => color::apply_posterize_gf(image, eff, w, h),
        "thin_film" => color::apply_thin_film(image, eff, w, h),
        "warhol" => color::apply_warhol(image, eff, w, h),
        "threshold_gf" => color::apply_threshold_gf(image, eff, w, h),
        "molten" => color::apply_molten(image, eff, w, h),
        "blueprint_gf" => color::apply_blueprint_gf(image, eff, w, h),
        "beacon" => color::apply_beacon(image, eff, w, h),
        // Stage 5 Glitch (7)
        "droste" => glitch::apply_droste(image, eff, w, h),
        "pixel_sort" => glitch::apply_pixel_sort(image, eff, w, h),
        "rgb_split_gf" => glitch::apply_rgb_split_gf(image, eff, w, h),
        "datamosh_gf" => glitch::apply_datamosh_gf(image, eff, w, h),
        "digital_glitch" => glitch::apply_digital_glitch(image, eff, w, h),
        "fragment_echo" => glitch::apply_fragment_echo(image, eff, w, h),
        "diffuse_scatter" => glitch::apply_diffuse_scatter(image, eff, w, h),
        // Stage 5 Print & Paint (16)
        "comic" => print::apply_comic(image, eff, w, h),
        "crosshatch" => print::apply_crosshatch(image, eff, w, h),
        "engraving" => print::apply_engraving(image, eff, w, h),
        "mezzotint" => print::apply_mezzotint(image, eff, w, h),
        "sketch" => print::apply_sketch(image, eff, w, h),
        "ukiyoe" => print::apply_ukiyoe(image, eff, w, h),
        "halftone_cmyk_drops" => print::apply_halftone_cmyk_drops(image, eff, w, h),
        "halftone_screen_gf" => print::apply_halftone_screen_gf(image, eff, w, h),
        "risograph_gf" => print::apply_risograph_gf(image, eff, w, h),
        "paper_cutout" => print::apply_paper_cutout(image, eff, w, h),
        "flow_field" => print::apply_flow_field(image, eff, w, h),
        "oil_paint" => print::apply_oil_paint(image, eff, w, h),
        "pointillize" => print::apply_pointillize(image, eff, w, h),
        "watercolor" => print::apply_watercolor(image, eff, w, h),
        "stippling" => print::apply_stippling(image, eff, w, h),
        "smudge_flow" => print::apply_smudge_flow(image, eff, w, h),
        "lick" => print::apply_lick(image, eff, w, h),
        "stress_relief" => print::apply_stress_relief(image, eff, w, h),
        // Stage 5 Texture & Material (18)
        "crystallize" => texture::apply_crystallize(image, eff, w, h),
        "iso_extrude" => texture::apply_iso_extrude(image, eff, w, h),
        "low_poly" => texture::apply_low_poly(image, eff, w, h),
        "stained_glass" => texture::apply_stained_glass(image, eff, w, h),
        "truchet" => texture::apply_truchet(image, eff, w, h),
        "disco_tiles" => texture::apply_disco_tiles(image, eff, w, h),
        "shapes_grid" => texture::apply_shapes_grid(image, eff, w, h),
        "reduce_noise" => texture::apply_reduce_noise(image, eff, w, h),
        "lattice" => texture::apply_lattice(image, eff, w, h),
        "marble" => texture::apply_marble(image, eff, w, h),
        "prism" => texture::apply_prism(image, eff, w, h),
        "retro_stitch" => texture::apply_retro_stitch(image, eff, w, h),
        "topography" => texture::apply_topography(image, eff, w, h),
        "waves" => texture::apply_waves(image, eff, w, h),
        "forms_halftone" => texture::apply_forms_halftone(image, eff, w, h),
        "starburst_kaleidoscope" => texture::apply_starburst_kaleidoscope(image, eff, w, h),
        "forensics_scan" => texture::apply_forensics_scan(image, eff, w, h),
        "specimen_boxes" => texture::apply_specimen_boxes(image, eff, w, h),
        _ => return false,
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const ALL_GLYPHFORGE_IDS: &[&str] = &[
        "glass_orb",
        "fluted_glass",
        "frosted_glass",
        "radial_blur",
        "thermal_vision",
        "petrol_sheen",
        "heat_tint",
        "edge_glow",
        "kaleidoscope_mirror",
        "hex_halftone",
        "crumpled_paper",
        "cyanotype_print",
        "emboss_relief",
        "swirl_distort",
        "led_matrix_panel",
        "mosaic_tiles",
        "lego_bricks",
        "voxel_3d",
        "hex_mosaic",
        "geometric_pattern",
        // Stage 5 CRT (4)
        "crt_screen",
        "scanline_gf",
        "neon_grid",
        "schematic",
        // Stage 5 Film (12)
        "liquid_glass",
        "vitrine",
        "shatter",
        "lens_refract",
        "lightwind",
        "lofi",
        "warp_bloom",
        "tilt_shift",
        "gaussian_blur_gf",
        "motion_blur",
        "dreamdust",
        "progressive_blur",
        // Stage 5 Color (11)
        "anaglyph",
        "chrome",
        "duotone_gf",
        "gradient_map_gf",
        "posterize_gf",
        "thin_film",
        "warhol",
        "threshold_gf",
        "molten",
        "blueprint_gf",
        "beacon",
        // Stage 5 Glitch (7)
        "droste",
        "pixel_sort",
        "rgb_split_gf",
        "datamosh_gf",
        "digital_glitch",
        "fragment_echo",
        "diffuse_scatter",
        // Stage 5 Print & Paint (16)
        "comic",
        "crosshatch",
        "engraving",
        "mezzotint",
        "sketch",
        "ukiyoe",
        "halftone_cmyk_drops",
        "halftone_screen_gf",
        "risograph_gf",
        "paper_cutout",
        "flow_field",
        "oil_paint",
        "pointillize",
        "watercolor",
        "stippling",
        "smudge_flow",
        "lick",
        "stress_relief",
        // Stage 5 Texture & Material (18)
        "crystallize",
        "iso_extrude",
        "low_poly",
        "stained_glass",
        "truchet",
        "disco_tiles",
        "shapes_grid",
        "reduce_noise",
        "lattice",
        "marble",
        "prism",
        "retro_stitch",
        "topography",
        "waves",
        "forms_halftone",
        "starburst_kaleidoscope",
        "forensics_scan",
        "specimen_boxes",
    ];

    fn synthetic_test_image(w: u32, h: u32) -> RgbaImage {
        let mut img = RgbaImage::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let r = (((x * 4 + y * 2) ^ (x >> 1)) & 255) as u8;
                let g = (((y * 3 + x) + ((x ^ y) & 31)) & 255) as u8;
                let b = (255 - ((x * 2 + y * 2) & 255)) as u8;
                let a = (200 + ((x + y) % 55)) as u8;
                img.put_pixel(x, y, image::Rgba([r, g, b, a]));
            }
        }
        img
    }

    #[test]
    fn all_90_effects_dispatch_deterministically_and_preserve_alpha() {
        assert_eq!(ALL_GLYPHFORGE_IDS.len(), 90);
        for &id in ALL_GLYPHFORGE_IDS {
            let base = synthetic_test_image(64, 64);
            let mut img1 = base.clone();
            let mut img2 = base.clone();
            let eff = PostEffect {
                id: id.to_string(),
                enabled: true,
                effect: None,
                params: HashMap::new(),
                opacity: 1.0,
                blend_mode: "normal".to_string(),
            };
            assert!(
                dispatch_glyphforge_effect(&mut img1, &eff),
                "Effect {id} was not dispatched"
            );
            assert!(dispatch_glyphforge_effect(&mut img2, &eff));
            assert_eq!(img1.as_raw(), img2.as_raw(), "Effect {id} is non-deterministic");

            let raw_in = base.as_raw();
            let raw_out = img1.as_raw();
            let mut rgb_changed = 0usize;
            for i in (0..raw_in.len()).step_by(4) {
                assert_eq!(raw_in[i + 3], raw_out[i + 3], "Alpha mutated by {id}");
                if raw_in[i] != raw_out[i]
                    || raw_in[i + 1] != raw_out[i + 1]
                    || raw_in[i + 2] != raw_out[i + 2]
                {
                    rgb_changed += 1;
                }
            }
            assert!(rgb_changed > 0, "Effect {id} produced zero pixel changes");
        }
    }

    #[test]
    fn js_rust_parity_if_fixture_provided() {
        let Ok(path) = std::env::var("GF_PARITY_JSON") else {
            return;
        };
        let content = std::fs::read_to_string(&path).expect("read parity json");
        let v: serde_json::Value = serde_json::from_str(&content).expect("parse parity json");
        let w = v["width"].as_u64().unwrap() as u32;
        let h = v["height"].as_u64().unwrap() as u32;
        let input: Vec<u8> = v["input"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_u64().unwrap() as u8)
            .collect();

        let mut worst = Vec::new();
        for &id in ALL_GLYPHFORGE_IDS {
            let expected: Vec<u8> = v["outputs"][id]
                .as_array()
                .unwrap_or_else(|| panic!("missing parity output for {id}"))
                .iter()
                .map(|n| n.as_u64().unwrap() as u8)
                .collect();
            let params: HashMap<String, serde_json::Value> = v["params"][id]
                .as_object()
                .map(|m| m.iter().map(|(k, val)| (k.clone(), val.clone())).collect())
                .unwrap_or_default();
            let mut img = RgbaImage::from_raw(w, h, input.clone()).unwrap();
            let eff = PostEffect {
                id: id.to_string(),
                enabled: true,
                effect: None,
                params,
                opacity: 1.0,
                blend_mode: "normal".to_string(),
            };
            assert!(dispatch_glyphforge_effect(&mut img, &eff));
            let actual = img.as_raw();
            let mut max_diff = 0i32;
            let mut diff_count = 0usize;
            for i in 0..actual.len() {
                let d = (actual[i] as i32 - expected[i] as i32).abs();
                if d > 0 {
                    diff_count += 1;
                }
                if d > max_diff {
                    max_diff = d;
                }
            }
            println!("PARITY {id:<24} max_diff={max_diff} diff_channels={diff_count}");
            if max_diff > 2 {
                worst.push((id.to_string(), max_diff, diff_count));
            }
        }

        if let Some(cases) = v["cases"].as_array() {
            for case in cases {
                let id = case["id"].as_str().unwrap();
                let label = case["label"].as_str().unwrap_or(id);
                let cw = case["width"].as_u64().unwrap_or(w as u64) as u32;
                let ch = case["height"].as_u64().unwrap_or(h as u64) as u32;
                let cinput: Vec<u8> = case["input"]
                    .as_array()
                    .map(|a| a.iter().map(|n| n.as_u64().unwrap() as u8).collect())
                    .unwrap_or_else(|| input.clone());
                let expected: Vec<u8> = case["output"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|n| n.as_u64().unwrap() as u8)
                    .collect();
                let params: HashMap<String, serde_json::Value> = case["params"]
                    .as_object()
                    .map(|m| m.iter().map(|(k, val)| (k.clone(), val.clone())).collect())
                    .unwrap_or_default();
                let mut img = RgbaImage::from_raw(cw, ch, cinput).unwrap();
                let eff = PostEffect {
                    id: id.to_string(),
                    enabled: true,
                    effect: None,
                    params,
                    opacity: 1.0,
                    blend_mode: "normal".to_string(),
                };
                assert!(dispatch_glyphforge_effect(&mut img, &eff));
                let actual = img.as_raw();
                let mut max_diff = 0i32;
                let mut diff_count = 0usize;
                for i in 0..actual.len() {
                    let d = (actual[i] as i32 - expected[i] as i32).abs();
                    if d > 0 {
                        diff_count += 1;
                    }
                    if d > max_diff {
                        max_diff = d;
                    }
                }
                println!("CASE_PARITY {label:<32} max_diff={max_diff} diff_channels={diff_count}");
                if max_diff > 2 {
                    worst.push((label.to_string(), max_diff, diff_count));
                }
            }
        }

        assert!(worst.is_empty(), "JS vs Rust parity exceeded 2/255: {:?}", worst);
    }
}

