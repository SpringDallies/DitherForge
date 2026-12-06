// Custom Vector-Shape & Medieval Woodcut Dithering Algorithms:
// - Shape Shifter (Custom Vector-Shape Band Dithering)
// - Medieval Woodcut Dithering (Block, Contour, Crosshatch, Outline, Parallel)
// Matches src/algorithms/custom/shapeShifter.ts & medievalWoodcut.ts 1:1.

use super::RawAlgorithmParams;
use crate::palette::FastPaletteLUT;

const BAYER_4X4: [[f64; 4]; 4] = [
    [0.0 / 16.0, 8.0 / 16.0, 2.0 / 16.0, 10.0 / 16.0],
    [12.0 / 16.0, 4.0 / 16.0, 14.0 / 16.0, 6.0 / 16.0],
    [3.0 / 16.0, 11.0 / 16.0, 1.0 / 16.0, 9.0 / 16.0],
    [15.0 / 16.0, 7.0 / 16.0, 13.0 / 16.0, 5.0 / 16.0],
];

const SKULL_16: [u16; 16] = [
    0x07e0, 0x1ff8, 0x3ffc, 0x7ffe, 0x7ffe, 0x718e, 0x6006, 0x6006,
    0x718e, 0x3e7c, 0x1ff8, 0x0ff0, 0x0aa0, 0x0aa0, 0x0ff0, 0x0000,
];

const GHOST_16: [u16; 16] = [
    0x07e0, 0x1ff8, 0x3ffc, 0x3ffc, 0x718e, 0x718e, 0x7ffe, 0x7ffe,
    0x7ffe, 0x7ffe, 0x7ffe, 0x7ffe, 0x777e, 0x6366, 0x4142, 0x0000,
];

#[inline]
fn clamp01(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

#[inline]
fn clamp_byte_round(v: f64) -> u8 {
    if v < 0.0 {
        0
    } else if v > 255.0 {
        255
    } else {
        v.round() as u8
    }
}

#[inline]
fn scatter_hash(x: i32, y: i32) -> f64 {
    let mut h = (x.wrapping_mul(0x466f45d) ^ y.wrapping_mul(0x127409f) ^ 0x517cc1b7u32 as i32) as u32;
    h = (h ^ (h >> 13)).wrapping_mul(0x4bf19f61);
    ((h ^ (h >> 16)) as f64) / 4294967296.0
}

fn parse_hex_color(hex: Option<&str>) -> Option<[u8; 3]> {
    let s = hex?.trim();
    if s.is_empty() || s == "auto" {
        return None;
    }
    let clean = s.strip_prefix('#').unwrap_or(s);
    if clean.len() == 3 {
        let mut out = [0u8; 3];
        for i in 0..3 {
            let v = u8::from_str_radix(&clean[i..i + 1], 16).ok()?;
            out[i] = v * 17;
        }
        return Some(out);
    }
    if clean.len() >= 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).ok()?;
        let g = u8::from_str_radix(&clean[2..4], 16).ok()?;
        let b = u8::from_str_radix(&clean[4..6], 16).ok()?;
        return Some([r, g, b]);
    }
    None
}

fn eval_shape_primitive(shape: &str, qx: f64, qy: f64, custom_grid: &[f64]) -> bool {
    if shape == "empty" || !(-0.5..=0.5).contains(&qx) || !(-0.5..=0.5).contains(&qy) {
        return false;
    }
    match shape {
        "square" => true,
        "corner_sq_xs" => qx <= -0.16 && qy <= -0.16,
        "corner_sq_sm" => qx <= 0.0 && qy <= 0.0,
        "corner_sq_md" => qx <= 0.16 && qy <= 0.16,
        "corner_sq_lg" => qx <= 0.34 && qy <= 0.34,
        "circle" => qx * qx + qy * qy <= 0.235,
        "ring" => {
            let d = qx.hypot(qy);
            (0.24..=0.48).contains(&d)
        }
        "diamond" => qx.abs() + qy.abs() <= 0.5,
        "cross" => {
            let d1 = (qx - qy).abs();
            let d2 = (qx + qy).abs();
            (d1 <= 0.14 || d2 <= 0.14) && qx.abs() <= 0.44 && qy.abs() <= 0.44
        }
        "plus" => {
            (qx.abs() <= 0.13 && qy.abs() <= 0.45) || (qy.abs() <= 0.13 && qx.abs() <= 0.45)
        }
        "slash" => (qx + qy).abs() <= 0.15,
        "backslash" => (qx - qy).abs() <= 0.15,
        "hline" => qy.abs() <= 0.16,
        "vline" => qx.abs() <= 0.16,
        "triangle" => {
            let py = qy + 0.45;
            if !(0.05..=0.92).contains(&py) {
                return false;
            }
            let half_w = (py - 0.05) * 0.56;
            qx.abs() <= half_w
        }
        "star" => {
            let r = qx.hypot(qy);
            if r > 0.48 {
                return false;
            }
            let a = qy.atan2(qx) + std::f64::consts::FRAC_PI_2;
            let sect = 2.0 * std::f64::consts::PI / 5.0;
            let local = ((((a + sect * 0.5) % sect + sect) % sect) - sect * 0.5).abs();
            let px = r * local.cos();
            let py = r * local.sin();
            px * 0.1176 + py * 0.3182 <= 0.056448
        }
        "heart" => {
            let hx = qx * 2.55;
            let hy = -qy * 2.55 + 0.22;
            let v = hx * hx + hy * hy - 1.0;
            v * v * v - hx * hx * hy * hy * hy <= 0.0
        }
        "skull" => {
            let gx = (((qx + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            let gy = (((qy + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            ((SKULL_16[gy] >> (15 - gx)) & 1) == 1
        }
        "ghost" => {
            let gx = (((qx + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            let gy = (((qy + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            ((GHOST_16[gy] >> (15 - gx)) & 1) == 1
        }
        "custom" => {
            if custom_grid.len() < 256 {
                return qx.abs() + qy.abs() <= 0.42;
            }
            let gx = (((qx + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            let gy = (((qy + 0.5) * 16.0).floor() as isize).clamp(0, 15) as usize;
            custom_grid[gy * 16 + gx] > 0.5
        }
        _ => false,
    }
}

struct BandSpec {
    shape: String,
    size: f64,
    width: f64,
    color: Option<[u8; 3]>,
    custom_grid: Vec<f64>,
}

pub fn dither_shape_shifter(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let cfg = params.shape_shifter_config.as_ref();

    let get_str = |k: &str, fb: &str| -> String {
        cfg.and_then(|v| v.get(k))
            .and_then(|v| v.as_str())
            .unwrap_or(fb)
            .to_string()
    };
    let get_f64 = |k: &str, fb: f64| -> f64 {
        cfg.and_then(|v| v.get(k)).and_then(|v| v.as_f64()).unwrap_or(fb)
    };
    let get_bool = |k: &str, fb: bool| -> bool {
        cfg.and_then(|v| v.get(k)).and_then(|v| v.as_bool()).unwrap_or(fb)
    };

    let default_bands: Vec<(&str, f64, f64)> = vec![
        ("empty", 100.0, 42.0),
        ("corner_sq_xs", 100.0, 42.0),
        ("corner_sq_sm", 100.0, 42.0),
        ("corner_sq_md", 100.0, 42.0),
        ("corner_sq_lg", 100.0, 42.0),
        ("square", 100.0, 45.0),
    ];

    let mut bands: Vec<BandSpec> = Vec::new();
    if let Some(arr) = cfg.and_then(|v| v.get("bands")).and_then(|v| v.as_array()) {
        if arr.len() >= 2 {
            for b in arr {
                let shape = b.get("shape").and_then(|v| v.as_str()).unwrap_or("square").to_string();
                let size = b.get("size").and_then(|v| v.as_f64()).unwrap_or(100.0).clamp(0.0, 200.0);
                let bw = b.get("width").and_then(|v| v.as_f64()).unwrap_or(42.0).clamp(1.0, 128.0);
                let color = parse_hex_color(b.get("color").and_then(|v| v.as_str()));
                let custom_grid = b
                    .get("customGrid")
                    .and_then(|v| v.as_array())
                    .map(|g| g.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect())
                    .unwrap_or_default();
                bands.push(BandSpec { shape, size, width: bw, color, custom_grid });
            }
        }
    }
    if bands.is_empty() {
        for (s, sz, bw) in default_bands {
            bands.push(BandSpec {
                shape: s.to_string(),
                size: sz,
                width: bw,
                color: None,
                custom_grid: Vec::new(),
            });
        }
    }

    let feather = get_f64("feather", 48.0).clamp(0.0, 100.0);
    let feather_pattern = get_str("featherPattern", "ordered");
    let invert_tones = get_bool("invertTones", false);
    let cell_size = get_f64("cellSize", 16.0).clamp(2.0, 128.0);
    let shape_size = get_f64("shapeSize", 120.0).clamp(10.0, 200.0);
    let tone_scaling = get_f64("toneScaling", 0.0).clamp(0.0, 100.0);
    let layout = get_str("layout", "square");
    let rotation = get_f64("rotation", 0.0).clamp(-180.0, 180.0);

    let cell_px = (cell_size.round() as i32).max(2);
    let cell_pf = cell_px as f64;
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let bias = (thresh - 0.5) * 0.6;
    let feather_frac = (feather / 100.0) * 0.45;
    let ang = (rotation * std::f64::consts::PI) / 180.0;
    let cos_r = ang.cos();
    let sin_r = ang.sin();

    let num_bands = bands.len();
    let total_w: f64 = bands.iter().map(|b| b.width.max(1.0)).sum();
    let mut cum_bounds = Vec::with_capacity(num_bands + 1);
    let mut run_w = 0.0;
    cum_bounds.push(0.0);
    for b in &bands {
        run_w += b.width.max(1.0);
        cum_bounds.push(run_w / total_w);
    }

    let mut bg = [0u8; 3];
    let mut min_pal_lum = 1e9;
    for c in palette {
        let l = 0.299 * c[0] as f64 + 0.587 * c[1] as f64 + 0.114 * c[2] as f64;
        if l < min_pal_lum {
            min_pal_lum = l;
            bg = [c[0], c[1], c[2]];
        }
    }

    for y in 0..h {
        let yi = y as i32;
        let cell_y = yi.div_euclid(cell_px);
        let stagger_x = if layout == "offset" && (cell_y & 1) == 1 {
            cell_pf * 0.5
        } else {
            0.0
        };
        let cy_px = ((cell_y as f64 * cell_pf + cell_pf * 0.5).floor() as isize).clamp(0, h as isize - 1) as usize;

        for x in 0..w {
            let xf = x as f64;
            let sx = xf + stagger_x;
            let cell_x = (sx / cell_pf).floor() as i32;
            let cx_px = ((cell_x as f64 * cell_pf + cell_pf * 0.5 - stagger_x).floor() as isize)
                .clamp(0, w as isize - 1) as usize;
            let ci = (cy_px * w + cx_px) * 4;
            let cr = input[ci] as f64;
            let cg = input[ci + 1] as f64;
            let cb = input[ci + 2] as f64;

            let mut lum = (0.299 * cr + 0.587 * cg + 0.114 * cb) / 255.0;
            if invert_tones {
                lum = 1.0 - lum;
            }
            lum = clamp01(lum + bias);

            let dither_noise = if feather_pattern == "scatter" {
                scatter_hash(
                    cell_x.wrapping_mul(7) + ((x as i32) % cell_px),
                    cell_y.wrapping_mul(13) + (yi % cell_px),
                ) - 0.5
            } else {
                BAYER_4X4[(cell_y & 3) as usize][(cell_x & 3) as usize] - 0.46875
            };

            let toned = (lum + dither_noise * feather_frac).clamp(0.0, 0.99999);
            let mut band_idx = num_bands - 1;
            for b in 0..num_bands {
                if toned < cum_bounds[b + 1] {
                    band_idx = b;
                    break;
                }
            }
            let band = &bands[band_idx];

            let lx = (sx - (cell_x as f64 * cell_pf + cell_pf * 0.5)) / cell_pf;
            let ly = (y as f64 - (cell_y as f64 * cell_pf + cell_pf * 0.5)) / cell_pf;
            let rx = lx * cos_r - ly * sin_r;
            let ry = lx * sin_r + ly * cos_r;

            let tone_gain = 1.0 - (tone_scaling / 100.0) + (tone_scaling / 100.0) * (0.25 + 1.15 * lum);
            let scale_factor = ((shape_size / 100.0) * (band.size / 100.0) * tone_gain).max(0.05);
            let qx = rx / scale_factor;
            let qy = ry / scale_factor;

            let inside = eval_shape_primitive(&band.shape, qx, qy, &band.custom_grid);
            let idx = (y * w + x) * 4;
            if inside {
                if let Some(col) = band.color {
                    out[idx] = col[0];
                    out[idx + 1] = col[1];
                    out[idx + 2] = col[2];
                } else {
                    let matched = lut.inline_match_u8(input[idx], input[idx + 1], input[idx + 2]);
                    out[idx] = matched[0];
                    out[idx + 1] = matched[1];
                    out[idx + 2] = matched[2];
                }
            } else {
                out[idx] = bg[0];
                out[idx + 1] = bg[1];
                out[idx + 2] = bg[2];
            }
            out[idx + 3] = input[idx + 3];
        }
    }
}

// ============================================================================
// Medieval Woodcut Algorithms (Block, Contour, Crosshatch, Outline, Parallel)
// ============================================================================

#[inline]
fn mw_hash21(px: f64, py: f64) -> f64 {
    let mut x = (px * 0.1031) - (px * 0.1031).floor();
    let mut y = (py * 0.1031) - (py * 0.1031).floor();
    let mut z = (px * 0.1031) - (px * 0.1031).floor();
    let d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    x += d;
    y += d;
    z += d;
    let prod = (x + y) * z;
    prod - prod.floor()
}

#[inline]
fn mw_vnoise(px: f64, py: f64) -> f64 {
    let ix = px.floor();
    let iy = py.floor();
    let fx = px - ix;
    let fy = py - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let a = mw_hash21(ix, iy);
    let b = mw_hash21(ix + 1.0, iy);
    let c = mw_hash21(ix, iy + 1.0);
    let d = mw_hash21(ix + 1.0, iy + 1.0);
    a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

fn compute_luma_plane(w: usize, h: usize, data: &[u8]) -> Vec<f32> {
    let n = w * h;
    let mut lum = vec![0.0f32; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = ((0.299 * data[idx] as f64 + 0.587 * data[idx + 1] as f64 + 0.114 * data[idx + 2] as f64) / 255.0) as f32;
    }
    lum
}

fn find_ink_and_paper(palette: &[[u8; 4]]) -> ([u8; 3], [u8; 3]) {
    let mut ink = palette.first().map(|c| [c[0], c[1], c[2]]).unwrap_or([16, 12, 10]);
    let mut paper = palette.last().map(|c| [c[0], c[1], c[2]]).unwrap_or([236, 224, 198]);
    let mut min_l = 1e9;
    let mut max_l = -1e9;
    for c in palette {
        let l = 0.299 * c[0] as f64 + 0.587 * c[1] as f64 + 0.114 * c[2] as f64;
        if l < min_l {
            min_l = l;
            ink = [c[0], c[1], c[2]];
        }
        if l > max_l {
            max_l = l;
            paper = [c[0], c[1], c[2]];
        }
    }
    (ink, paper)
}

#[inline]
fn emit_woodcut_sample(
    out: &mut [u8],
    idx: usize,
    data: &[u8],
    lut: &FastPaletteLUT,
    ink: [u8; 3],
    paper: [u8; 3],
    toned: f64,
    is_ink: bool,
    hue_mix: f64,
) {
    let base = if is_ink { ink } else { paper };
    if hue_mix <= 0.01 {
        out[idx] = base[0];
        out[idx + 1] = base[1];
        out[idx + 2] = base[2];
        return;
    }
    let target = clamp01(toned);
    let tr = data[idx] as f64 * hue_mix * (0.45 + 0.8 * target) + base[0] as f64 * (1.0 - hue_mix);
    let tg = data[idx + 1] as f64 * hue_mix * (0.45 + 0.8 * target) + base[1] as f64 * (1.0 - hue_mix);
    let tb = data[idx + 2] as f64 * hue_mix * (0.45 + 0.8 * target) + base[2] as f64 * (1.0 - hue_mix);
    let matched = lut.inline_match_u8(clamp_byte_round(tr), clamp_byte_round(tg), clamp_byte_round(tb));
    out[idx] = matched[0];
    out[idx + 1] = matched[1];
    out[idx + 2] = matched[2];
}

pub fn dither_medieval_block(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let lum = compute_luma_plane(w, h, input);
    let (ink, paper) = find_ink_and_paper(palette);
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let scale = (params.scale as f64).max(0.5);
    let carve_depth = clamp01(params.carve_depth.unwrap_or(0.65) as f64);
    let wood_grain = clamp01(params.wood_grain.unwrap_or(0.55) as f64);
    let roughness = clamp01(params.roughness.unwrap_or(0.45) as f64);

    let cell = ((scale * 3.0).round() as usize).max(2);
    let hue_mix = (((palette.len() as isize - 2) as f64) * 0.16).clamp(0.0, 1.0);

    for y in 0..h {
        let cy = (y / cell) * cell;
        let fy = (y - cy) as f64 / cell as f64;
        for x in 0..w {
            let cx = (x / cell) * cell;
            let fx = (x - cx) as f64 / cell as f64;

            let sx = (cx + (cell >> 1)).min(w - 1);
            let sy = (cy + (cell >> 1)).min(h - 1);
            let block_l = lum[sy * w + sx] as f64;
            let pix_l = lum[y * w + x] as f64;
            let base_l = pix_l * (1.0 - carve_depth * 0.75) + block_l * (carve_depth * 0.75);

            let fiber = ((y as f64 / (scale * 1.4).max(1.5)) * 3.14159
                + mw_vnoise(x as f64 * 0.08 / scale, y as f64 * 0.025 / scale) * 4.5)
                .sin();
            let gouge = (mw_vnoise(x as f64 * 0.18 / scale, y as f64 * 0.06 / scale) - 0.5) * 0.45 * roughness;
            let seam = if (fx - 0.5).abs() > 0.38 || (fy - 0.5).abs() > 0.38 {
                -0.14 * carve_depth
            } else {
                0.08 * carve_depth
            };

            let toned = base_l + fiber * 0.16 * wood_grain + gouge + seam - (thresh - 0.5) * 0.85;
            let is_ink = toned < 0.5;
            let idx = (y * w + x) * 4;
            emit_woodcut_sample(out, idx, input, lut, ink, paper, toned, is_ink, hue_mix);
            out[idx + 3] = input[idx + 3];
        }
    }
}

pub fn dither_medieval_contour(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let lum = compute_luma_plane(w, h, input);
    let (ink, paper) = find_ink_and_paper(palette);
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let scale = (params.scale as f64).max(0.5);
    let contour_freq = (params.contour_freq.unwrap_or(10.0) as f64).max(2.0);
    let line_weight = clamp01(params.line_weight.unwrap_or(0.55) as f64);
    let organic_drift = clamp01(params.organic_drift.unwrap_or(0.35) as f64);

    let hue_mix = (((palette.len() as isize - 2) as f64) * 0.15).clamp(0.0, 1.0);
    let step = (scale.round() as usize).max(1);

    for y in 0..h {
        let ym = y.saturating_sub(step);
        let yp = (y + step).min(h - 1);
        for x in 0..w {
            let xm = x.saturating_sub(step);
            let xp = (x + step).min(w - 1);

            let l_c = lum[y * w + x] as f64;
            let smooth_l = (l_c * 2.0
                + lum[ym * w + x] as f64
                + lum[yp * w + x] as f64
                + lum[y * w + xm] as f64
                + lum[y * w + xp] as f64)
                / 6.0;
            let gx = lum[y * w + xp] as f64 - lum[y * w + xm] as f64;
            let gy = lum[yp * w + x] as f64 - lum[ym * w + x] as f64;
            let grad_mag = gx.hypot(gy);

            let drift = (mw_vnoise(x as f64 * 0.05 / scale, y as f64 * 0.05 / scale) - 0.5) * 0.12 * organic_drift;
            let elev = clamp01(smooth_l + drift - (thresh - 0.5) * 0.65);

            let phase = elev * contour_freq;
            let frac = phase - phase.floor();
            let band_dist = (frac - 0.5).abs() * 2.0;

            let stroke_half_w = clamp01(0.18 + line_weight * 0.42 + (1.0 - elev) * 0.42);
            let is_ink = band_dist < stroke_half_w || grad_mag > 0.24 - line_weight * 0.12 || elev < 0.14;

            let idx = (y * w + x) * 4;
            emit_woodcut_sample(out, idx, input, lut, ink, paper, elev, is_ink, hue_mix);
            out[idx + 3] = input[idx + 3];
        }
    }
}

pub fn dither_medieval_crosshatch(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let lum = compute_luma_plane(w, h, input);
    let (ink, paper) = find_ink_and_paper(palette);
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let scale = (params.scale as f64).max(0.5);
    let angle_deg = params.angle.unwrap_or(45.0) as f64;
    let density = clamp01(params.hatch_density.unwrap_or(0.65) as f64);
    let wobble = clamp01(params.wobble.unwrap_or(0.35) as f64);

    let spacing = (scale * (4.8 - density * 2.1)).max(2.5);
    let rad1 = (angle_deg * std::f64::consts::PI) / 180.0;
    let rad2 = rad1 + std::f64::consts::FRAC_PI_2;
    let cos1 = rad1.cos();
    let sin1 = rad1.sin();
    let cos2 = rad2.cos();
    let sin2 = rad2.sin();
    let hue_mix = (((palette.len() as isize - 2) as f64) * 0.15).clamp(0.0, 1.0);

    for y in 0..h {
        let yf = y as f64;
        for x in 0..w {
            let xf = x as f64;
            let idx = (y * w + x) * 4;
            let l = clamp01(lum[y * w + x] as f64 - (thresh - 0.5) * 0.75);
            let jitter = (mw_vnoise(xf * 0.09 / scale, yf * 0.09 / scale) - 0.5) * 2.2 * wobble * scale;

            let u1 = (xf * cos1 + yf * sin1 + jitter) / spacing;
            let u2 = (xf * cos2 + yf * sin2 - jitter) / spacing;
            let u3 = (yf + jitter * 0.7) / (spacing * 1.15);
            let u4 = (xf - jitter * 0.7) / (spacing * 1.15);

            let d1 = (u1 - u1.floor() - 0.5).abs() * 2.0;
            let d2 = (u2 - u2.floor() - 0.5).abs() * 2.0;
            let d3 = (u3 - u3.floor() - 0.5).abs() * 2.0;
            let d4 = (u4 - u4.floor() - 0.5).abs() * 2.0;

            let stroke_w = 0.25 + density * 0.24;
            let mut is_ink = false;
            if l < 0.82 && d1 < stroke_w * clamp01((0.86 - l) * 1.4) {
                is_ink = true;
            }
            if l < 0.58 && d2 < stroke_w * clamp01((0.64 - l) * 1.5) {
                is_ink = true;
            }
            if l < 0.36 && d3 < stroke_w * 1.05 {
                is_ink = true;
            }
            if l < 0.18 && d4 < stroke_w * 1.15 {
                is_ink = true;
            }
            if l < 0.07 {
                is_ink = true;
            }

            emit_woodcut_sample(out, idx, input, lut, ink, paper, l, is_ink, hue_mix);
            out[idx + 3] = input[idx + 3];
        }
    }
}

pub fn dither_medieval_outline(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let lum = compute_luma_plane(w, h, input);
    let (ink, paper) = find_ink_and_paper(palette);
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let scale = (params.scale as f64).max(0.5);
    let edge_strength = clamp01(params.edge_sensitivity.unwrap_or(0.65) as f64);
    let stroke_w = ((scale * (0.8 + clamp01(params.stroke_width.unwrap_or(0.5) as f64) * 1.6)).round() as usize).max(1);
    let inner_fill = clamp01(params.inner_fill.unwrap_or(0.35) as f64);

    let hue_mix = (((palette.len() as isize - 2) as f64) * 0.15).clamp(0.0, 1.0);

    for y in 0..h {
        let ym = y.saturating_sub(stroke_w);
        let yp = (y + stroke_w).min(h - 1);
        let hatch = ((y as f64 / (scale * 2.2).max(2.0)) % 1.0) < 0.42;
        for x in 0..w {
            let xm = x.saturating_sub(stroke_w);
            let xp = (x + stroke_w).min(w - 1);

            let tl = lum[ym * w + xm] as f64;
            let tc = lum[ym * w + x] as f64;
            let tr = lum[ym * w + xp] as f64;
            let ml = lum[y * w + xm] as f64;
            let mr = lum[y * w + xp] as f64;
            let bl = lum[yp * w + xm] as f64;
            let bc = lum[yp * w + x] as f64;
            let br = lum[yp * w + xp] as f64;

            let gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
            let gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
            let edge = gx.hypot(gy);

            let edge_cutoff = 0.58 - edge_strength * 0.42;
            let l = lum[y * w + x] as f64;
            let tone_cut = clamp01(thresh * 0.55 * inner_fill);
            let in_shadow = l < tone_cut * 0.6 || (l < tone_cut && hatch);
            let is_ink = edge >= edge_cutoff || in_shadow;

            let idx = (y * w + x) * 4;
            emit_woodcut_sample(out, idx, input, lut, ink, paper, l, is_ink, hue_mix);
            out[idx + 3] = input[idx + 3];
        }
    }
}

pub fn dither_medieval_parallel(
    width: u32,
    height: u32,
    input: &[u8],
    out: &mut [u8],
    lut: &FastPaletteLUT,
    palette: &[[u8; 4]],
    params: &RawAlgorithmParams,
) {
    let w = width as usize;
    let h = height as usize;
    let lum = compute_luma_plane(w, h, input);
    let (ink, paper) = find_ink_and_paper(palette);
    let raw_thresh = params.threshold as f64;
    let thresh = if raw_thresh > 1.0 { raw_thresh / 100.0 } else { raw_thresh };
    let scale = (params.scale as f64).max(0.5);
    let angle_deg = params.angle.unwrap_or(15.0) as f64;
    let line_spacing = ((params.line_spacing.unwrap_or(6.0) as f64) * (scale * 0.55)).max(2.0);
    let contrast = clamp01(params.engrave_contrast.unwrap_or(0.65) as f64);

    let rad = (angle_deg * std::f64::consts::PI) / 180.0;
    let cos_a = rad.cos();
    let sin_a = rad.sin();
    let hue_mix = (((palette.len() as isize - 2) as f64) * 0.15).clamp(0.0, 1.0);

    for y in 0..h {
        let yf = y as f64;
        for x in 0..w {
            let xf = x as f64;
            let idx = (y * w + x) * 4;
            let l_raw = lum[y * w + x] as f64;
            let shifted = clamp01((l_raw - 0.5) * (0.8 + contrast * 1.4) + 0.5 - (thresh - 0.5) * 0.7);
            let dark = 1.0 - shifted;

            let along = -xf * sin_a + yf * cos_a;
            let warp = (along * (0.08 / scale)).sin() * 0.25 * line_spacing * 0.12;
            let u = (xf * cos_a + yf * sin_a + warp) / line_spacing;
            let dist_from_center = (u - u.floor() - 0.5).abs() * 2.0;
            let is_ink = dark >= 0.999 || dist_from_center < dark;

            emit_woodcut_sample(out, idx, input, lut, ink, paper, shifted, is_ink, hue_mix);
            out[idx + 3] = input[idx + 3];
        }
    }
}
