use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// 5. Thermal Vision (1w_w6bk2u9ijc.js renderThermal)
// ============================================================================
fn parse_hex_literal(hex: &str) -> [u8; 3] {
    let c = hex.trim_start_matches('#');
    let r = u8::from_str_radix(&c[0..2], 16).unwrap_or(0);
    let g = u8::from_str_radix(&c[2..4], 16).unwrap_or(0);
    let b = u8::from_str_radix(&c[4..6], 16).unwrap_or(0);
    [r, g, b]
}

fn build_thermal_lut(palette: &str) -> Vec<u8> {
    let stops: &[(f64, &str)] = match palette {
        "ironbow" => &[
            (0.0, "#000000"),
            (0.13, "#10023a"),
            (0.28, "#4a0a6b"),
            (0.42, "#8f1a5a"),
            (0.55, "#d21e3c"),
            (0.68, "#f5511e"),
            (0.8, "#ff9500"),
            (0.9, "#ffe23d"),
            (1.0, "#ffffff"),
        ],
        "whitehot" => &[(0.0, "#000000"), (1.0, "#ffffff")],
        "blackhot" => &[(0.0, "#ffffff"), (1.0, "#000000")],
        "lava" => &[
            (0.0, "#000000"),
            (0.3, "#4a0000"),
            (0.55, "#c21807"),
            (0.75, "#ff6f00"),
            (0.9, "#ffd000"),
            (1.0, "#fffde0"),
        ],
        "arctic" => &[
            (0.0, "#00111f"),
            (0.3, "#062f5c"),
            (0.55, "#0a6fb5"),
            (0.75, "#4fc3f7"),
            (0.9, "#b3e5fc"),
            (1.0, "#ffffff"),
        ],
        _ => &[
            (0.0, "#001a55"),
            (0.18, "#0b3fd4"),
            (0.35, "#00a3d9"),
            (0.5, "#1fb84d"),
            (0.65, "#b6e02a"),
            (0.78, "#ffd21a"),
            (0.9, "#ff5a1a"),
            (1.0, "#ffffff"),
        ],
    };
    let mut lut = vec![0u8; 768];
    for i in 0..256 {
        let t = i as f64 / 255.0;
        let mut s_idx = 0usize;
        while s_idx < stops.len() - 2 && t > stops[s_idx + 1].0 {
            s_idx += 1;
        }
        let (p0, c0) = stops[s_idx];
        let (p1, c1) = stops[(s_idx + 1).min(stops.len() - 1)];
        let f = if p1 > p0 { (t - p0) / (p1 - p0) } else { 0.0 };
        let rgb0 = parse_hex_literal(c0);
        let rgb1 = parse_hex_literal(c1);
        lut[i * 3] = clamp_byte(rgb0[0] as f64 + (rgb1[0] as f64 - rgb0[0] as f64) * f);
        lut[i * 3 + 1] = clamp_byte(rgb0[1] as f64 + (rgb1[1] as f64 - rgb0[1] as f64) * f);
        lut[i * 3 + 2] = clamp_byte(rgb0[2] as f64 + (rgb1[2] as f64 - rgb0[2] as f64) * f);
    }
    lut
}

pub fn apply_thermal_vision(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let palette = eff.str_param("palette", "rainbow");
    let lut = build_thermal_lut(palette);
    let sensitivity = eff.f32_param("sensitivity", 50.0) as f64;
    let exp_pow = ((0.5 - sensitivity / 100.0) * 1.4).exp();
    let bleed_rad = ((eff.f32_param("bleed", 35.0) as f64 / 100.0) * w as f64 * 0.02).round() as isize;
    let noise_amt = (eff.f32_param("noise", 20.0) as f64 / 100.0) * 0.18;
    let scale = eff.f32_param("scale", 0.0) as f64;
    let cell = (1.0 + 30.0 * (scale / 100.0).powf(1.8) * (w as f64 / 900.0)).round().max(1.0) as usize;
    let solarize = clamp01(eff.f32_param("solarize", 0.0) as f64 / 100.0);

    let total = w * h;
    let dst = image.as_mut();
    let mut lum_field = vec![0.0f64; total];
    for i in 0..total {
        let p = i * 4;
        lum_field[i] = luma255(dst[p] as f64, dst[p + 1] as f64, dst[p + 2] as f64) / 255.0;
    }
    if bleed_rad >= 1 {
        gf_box_blur_float(&mut lum_field, w, h, bleed_rad);
    }

    let mut gw = 0usize;
    let grid = if cell > 1 {
        gw = w.div_ceil(cell);
        let gh = h.div_ceil(cell);
        let g_len = gw * gh;
        let mut g_buf = vec![0.0f64; g_len];
        let mut counts = vec![0.0f64; g_len];
        for y in 0..h {
            let gy = y / cell;
            for x in 0..w {
                let gi = gy * gw + (x / cell);
                g_buf[gi] += lum_field[y * w + x];
                counts[gi] += 1.0;
            }
        }
        for i in 0..g_len {
            if counts[i] > 0.0 {
                g_buf[i] /= counts[i];
            }
        }
        Some(g_buf)
    } else {
        None
    };

    for y in 0..h {
        let gy = if cell > 1 { y / cell } else { 0 };
        let row = y * w;
        for x in 0..w {
            let raw = match &grid {
                Some(g_buf) => g_buf[gy * gw + (x / cell)],
                None => lum_field[row + x],
            };
            let mut o = clamp01(raw).powf(exp_pow);
            if noise_amt > 0.0 {
                let rnd = fract(43758.5453 * (12.9898 * x as f64 + 78.233 * y as f64).sin());
                o += (rnd - 0.5) * noise_amt;
            }
            if solarize > 0.0 {
                let inv = if o > 0.5 { 1.0 - o } else { o };
                o += (inv - o) * solarize;
            }
            let l_idx = if o < 0.0 {
                0
            } else if o > 1.0 {
                255
            } else {
                (255.0 * o) as usize
            } * 3;
            let idx = (row + x) * 4;
            dst[idx] = lut[l_idx];
            dst[idx + 1] = lut[l_idx + 1];
            dst[idx + 2] = lut[l_idx + 2];
        }
    }
}

// ============================================================================
// 6. Petrol Sheen (SPEC.md ShaderFX oilpool)
// ============================================================================
pub fn apply_petrol_sheen(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let scale = (eff.f32_param("scale", 1.0) as f64).clamp(0.3, 3.0);
    let bands = clamp01(eff.f32_param("bands", 0.6) as f64);
    let strength = clamp01(eff.f32_param("strength", 0.6) as f64);
    let islands = clamp01(eff.f32_param("islands", 0.0) as f64);
    let aspect = w as f64 / h.max(1) as f64;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;
    let ik = scale * 3.2;
    let e1 = ik / h.max(1) as f64;
    let th = mix(0.22, 0.56, islands);

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let idx = (row + x) * 4;
            let c_r = src[idx] as f64 / 255.0;
            let c_g = src[idx + 1] as f64 / 255.0;
            let c_b = src[idx + 2] as f64 / 255.0;
            let l = 0.299 * c_r + 0.587 * c_g + 0.114 * c_b;

            let sq_u = u * aspect;
            let thick = gf_fbm(sq_u * scale * 2.0, v * scale * 2.0) * 1.5 + l * 0.8;
            let [f_r, f_g, f_b] = gf_iridescent(thick * bands * 2.0);
            let ed = gf_sobel_edge_uv(&src, w, h, u, v, 2.0);
            let flat = 1.0 - smoothstep(0.05, 0.4, ed);
            let m = strength * (0.35 + 0.65 * flat) * (0.4 + 0.6 * l);

            let mut col_r = mix(c_r, gf_softlight_ch(c_r, f_r), m);
            let mut col_g = mix(c_g, gf_softlight_ch(c_g, f_g), m);
            let mut col_b = mix(c_b, gf_softlight_ch(c_b, f_b), m);

            col_r = mix(col_r, gf_screen_ch(col_r, f_r * 0.35), m * 0.6);
            col_g = mix(col_g, gf_screen_ch(col_g, f_g * 0.35), m * 0.6);
            col_b = mix(col_b, gf_screen_ch(col_b, f_b * 0.35), m * 0.6);

            if islands > 0.0 {
                let ipx = sq_u * ik + 7.3;
                let ipy = v * ik + 2.9;
                let f0 = gf_fbm3(ipx, ipy);
                let gx = gf_fbm3(ipx + e1, ipy) - f0;
                let gy = gf_fbm3(ipx, ipy + e1) - f0;
                let gl = gx.hypot(gy) + 1e-5;
                let dpx = (f0 - th) / gl;
                let inside = smoothstep(-0.8, 0.8, dpx);

                let water_r = c_r * 0.36 + 0.012;
                let water_g = c_g * 0.40 + 0.016;
                let water_b = c_b * 0.45 + 0.022;
                let rim = (-((dpx - 1.2) * (dpx - 1.2)) / 1.6).exp();
                let sheen = (-dpx.max(0.0) / 9.0).exp() * inside;
                let lip_r = mix(1.0, f_r, 0.3);
                let lip_g = mix(0.99, f_g, 0.3);
                let lip_b = mix(0.96, f_b, 0.3);

                col_r = mix(water_r, col_r, inside);
                col_g = mix(water_g, col_g, inside);
                col_b = mix(water_b, col_b, inside);

                col_r = mix(col_r, gf_screen_ch(col_r, f_r * 0.6), sheen * 0.5);
                col_g = mix(col_g, gf_screen_ch(col_g, f_g * 0.6), sheen * 0.5);
                col_b = mix(col_b, gf_screen_ch(col_b, f_b * 0.6), sheen * 0.5);

                let trough = 1.0 - (-((dpx + 2.0) * (dpx + 2.0)) / 3.0).exp() * 0.35;
                col_r *= trough;
                col_g *= trough;
                col_b *= trough;

                col_r = mix(col_r, lip_r, rim * 0.8);
                col_g = mix(col_g, lip_g, rim * 0.8);
                col_b = mix(col_b, lip_b, rim * 0.8);
            }

            dst[idx] = clamp_byte(col_r * 255.0);
            dst[idx + 1] = clamp_byte(col_g * 255.0);
            dst[idx + 2] = clamp_byte(col_b * 255.0);
        }
    }
}

// ============================================================================
// 7. Heat Tint / Anodized Titanium (SPEC.md ShaderFX anodized)
// ============================================================================
const ANODIZED_STOPS: [[f64; 3]; 5] = [
    [0.55, 0.42, 0.25],
    [0.38, 0.22, 0.55],
    [0.15, 0.35, 0.85],
    [0.45, 0.80, 0.95],
    [0.95, 0.85, 0.45],
];

#[inline]
fn eval_anodized_ramp(t: f64) -> [f64; 3] {
    let s = fract(t) * 4.0;
    let idx = if s < 1.0 {
        0
    } else if s < 2.0 {
        1
    } else if s < 3.0 {
        2
    } else {
        3
    };
    let f = s - idx as f64;
    let a = ANODIZED_STOPS[idx];
    let b = ANODIZED_STOPS[idx + 1];
    [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)]
}

pub fn apply_heat_tint(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let shift = clamp01(eff.f32_param("shift", 0.18) as f64);
    let brush_amt = clamp01(eff.f32_param("brush", 0.5) as f64);
    let metal = clamp01(eff.f32_param("metal", 0.6) as f64);
    let torch = clamp01(eff.f32_param("torch", 0.0) as f64);
    let aspect = w as f64 / h.max(1) as f64;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;
    let dst = image.as_mut();

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let idx = (row + x) * 4;
            let l = luma255(dst[idx] as f64, dst[idx + 1] as f64, dst[idx + 2] as f64) / 255.0;
            let brush = gf_vnoise(x as f64 * 0.02, y as f64 * 1.2) * 0.12 * brush_amt;
            let t = l * 0.55 + shift + brush;

            let [mut c_r, mut c_g, mut c_b] = eval_anodized_ramp(t);
            let tone_m = 0.55 + 0.75 * l;
            let spec = l.powf(6.0) * 0.4 * metal;
            let brush_mult = mix(1.0, 0.9 + brush * 2.0, metal);

            c_r = (c_r * tone_m + spec) * brush_mult;
            c_g = (c_g * tone_m + spec) * brush_mult;
            c_b = (c_b * tone_m + spec) * brush_mult;

            if torch > 0.0 {
                let tqx = (u - 0.7) * aspect;
                let tqy = v - 0.34;
                let tr = tqx.hypot(tqy)
                    * (1.0 + (gf_fbm3(u * aspect * 2.6 + 4.1, v * 2.6 + 4.1) - 0.5) * 0.22);
                let heat = 1.0 - smoothstep(0.0, 0.62, tr);
                let hk = heat * torch;
                let tt = t + hk * (1.7 - l * 0.25);
                let s2 = fract(tt) * 4.0;
                let [mut r2, mut g2, mut b2] = eval_anodized_ramp(tt);
                let wrap = smoothstep(3.6, 4.0, s2) * smoothstep(0.0, 0.3, hk);
                r2 = mix(r2, ANODIZED_STOPS[0][0], wrap);
                g2 = mix(g2, ANODIZED_STOPS[0][1], wrap);
                b2 = mix(b2, ANODIZED_STOPS[0][2], wrap);
                c_r = (r2 * tone_m + spec) * brush_mult;
                c_g = (g2 * tone_m + spec) * brush_mult;
                c_b = (b2 * tone_m + spec) * brush_mult;
            }

            dst[idx] = clamp_byte(c_r * 255.0);
            dst[idx + 1] = clamp_byte(c_g * 255.0);
            dst[idx + 2] = clamp_byte(c_b * 255.0);
        }
    }
}

// ============================================================================
// 8. Edge Glow (1w_w6bk2u9ijc.js renderEdgeGlow)
// ============================================================================
pub fn apply_edge_glow(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let f = (eff.f32_param("threshold", 30.0) as f64 / 100.0) * 90.0;
    let intensity = eff.f32_param("intensity", 120.0) as f64 / 100.0;
    let bg_mult = 1.0 - eff.f32_param("bgDim", 80.0) as f64 / 100.0;
    let falloff = eff.f32_param("falloff", 100.0) as f64 / 100.0;
    let dilate = (eff.f32_param("width", 0.0).round() as isize).clamp(0, 6);
    let total = w * h;
    let mut edge_buf = vec![0.0f64; total];

    for y in 0..h {
        let ny = (y + 1).min(h - 1) * w;
        let row = y * w;
        for x in 0..w {
            let r = row + x;
            let o = r * 4;
            let l0 = luma255(src[o] as f64, src[o + 1] as f64, src[o + 2] as f64);
            let h_idx = (row + (x + 1).min(w - 1)) * 4;
            let v_idx = (ny + x) * 4;
            let lh = luma255(src[h_idx] as f64, src[h_idx + 1] as f64, src[h_idx + 2] as f64);
            let lv = luma255(src[v_idx] as f64, src[v_idx + 1] as f64, src[v_idx + 2] as f64);
            let u = (l0 - lh).abs() + (l0 - lv).abs() - f;
            edge_buf[r] = if u > 0.0 { u } else { 0.0 };
        }
    }

    if dilate > 0 {
        let mut dilated = vec![0.0f64; total];
        for y in 0..h {
            let y0 = (y as isize - dilate).max(0) as usize;
            let y1 = (y as isize + dilate).min(h as isize - 1) as usize;
            for x in 0..w {
                let x0 = (x as isize - dilate).max(0) as usize;
                let x1 = (x as isize + dilate).min(w as isize - 1) as usize;
                let mut max_e = 0.0f64;
                for yy in y0..=y1 {
                    let yy_row = yy * w;
                    for xx in x0..=x1 {
                        let v = edge_buf[yy_row + xx];
                        if v > max_e {
                            max_e = v;
                        }
                    }
                }
                dilated[y * w + x] = max_e;
            }
        }
        edge_buf = dilated;
    }

    for i in 0..total {
        let o = i * 4;
        let l = ((edge_buf[i] / 90.0).powf(falloff) * intensity).min(1.0);
        dst[o] = clamp_byte(src[o] as f64 * bg_mult + 255.0 * l);
        dst[o + 1] = clamp_byte(src[o + 1] as f64 * bg_mult + 255.0 * l);
        dst[o + 2] = clamp_byte(src[o + 2] as f64 * bg_mult + 255.0 * l);
    }
}

// ============================================================================
// 9. Kaleidoscope / Starburst (SPEC.md Shader #45)
// ============================================================================
pub fn apply_kaleidoscope_mirror(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let n = ((eff.f32_param("segments", 8.0) as f64 + 0.5).floor() as usize).max(2);
    let u_length = (eff.f32_param("zoom", 1.0) as f64).clamp(0.25, 3.5);
    let u_streaks = eff.f32_param("twist", 0.0) as f64;
    let u_spin = (eff.f32_param("rotation", 0.0) as f64 * PI) / 180.0;
    let u_chroma = clamp01(eff.f32_param("chroma", 0.35) as f64);
    let u_vignette = clamp01(eff.f32_param("vignette", 0.25) as f64);

    let asp_x = w as f64 / h.max(1) as f64;
    let seg = TAU / n as f64;
    let half_seg = seg * 0.5;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;
    let base_thickness = mix(1.3, 0.4, u_vignette);
    let chroma = u_chroma * 0.22;

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let dy = v - 0.5;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let dx = (u - 0.5) * asp_x;
            let r = dx.hypot(dy);
            let ang = dy.atan2(dx) + u_spin + u_streaks * r;

            let aw_mod = ((ang % seg) + seg) % seg;
            let aw = (aw_mod - half_seg).abs();

            let zr = r * u_length;
            let bx = 0.5 + (aw.cos() * zr) / asp_x;
            let by = 0.5 + aw.sin() * zr;

            let (col_r, col_g, col_b) = if chroma > 0.0005 {
                let a1 = aw + chroma;
                let a2 = aw - chroma;
                let b_rx = 0.5 + (a1.cos() * zr) / asp_x;
                let b_ry = 0.5 + a1.sin() * zr;
                let b_bx = 0.5 + (a2.cos() * zr) / asp_x;
                let b_by = 0.5 + a2.sin() * zr;

                let cr = gf_sample_bilinear_uv(&src, w, h, gf_mirror_uv(b_rx), gf_mirror_uv(b_ry))[0];
                let cg = gf_sample_bilinear_uv(&src, w, h, gf_mirror_uv(bx), gf_mirror_uv(by))[1];
                let cb = gf_sample_bilinear_uv(&src, w, h, gf_mirror_uv(b_bx), gf_mirror_uv(b_by))[2];
                (cr, cg, cb)
            } else {
                let rgb = gf_sample_bilinear_uv(&src, w, h, gf_mirror_uv(bx), gf_mirror_uv(by));
                (rgb[0], rgb[1], rgb[2])
            };

            let seam_dist = aw / half_seg;
            let thickness = mix(base_thickness, 0.08, smoothstep(0.0, 1.0, r));
            let gap = smoothstep(thickness - 0.15, thickness + 0.05, seam_dist);
            let mask = clamp01(1.0 - gap) * (1.0 - u_vignette * 0.6 * smoothstep(0.55, 1.3, r));

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(col_r * mask);
            dst[idx + 1] = clamp_byte(col_g * mask);
            dst[idx + 2] = clamp_byte(col_b * mask);
        }
    }
}


pub fn apply_anaglyph(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let disparity = (eff.f64_param("disparity", 40.0) / 100.0) * 32.0;
    let focus = clamp01(eff.f64_param("focus", 50.0) / 100.0);
    let depth_blur = 1 + ((eff.f64_param("depthBlur", 60.0) / 100.0) * 15.0).round() as isize;
    let scheme = eff.str_param("scheme", "redcyan");

    let mut lum = vec![0.0f64; n];
    let mut depth = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        let v = luma01(src[p], src[p + 1], src[p + 2]);
        lum[i] = v;
        depth[i] = v;
    }
    gf_box_blur_float(&mut depth, w, h, depth_blur);

    let dst = image.as_mut();
    if scheme == "chromadepth" {
        for i in 0..n {
            let p = i * 4;
            let hue_deg = (1.0 - clamp01(depth[i])) * 240.0;
            let val = 0.35 + 0.65 * lum[i];
            let chroma = 0.85 * val;
            let h_sec = hue_deg / 60.0;
            let x = chroma * (1.0 - ((h_sec % 2.0) - 1.0).abs());
            let m = val - chroma;
            let (r, g, b) = if h_sec < 1.0 {
                (chroma, x, 0.0)
            } else if h_sec < 2.0 {
                (x, chroma, 0.0)
            } else if h_sec < 3.0 {
                (0.0, chroma, x)
            } else if h_sec < 4.0 {
                (0.0, x, chroma)
            } else if h_sec < 5.0 {
                (x, 0.0, chroma)
            } else {
                (chroma, 0.0, x)
            };
            dst[p] = clamp_byte((r + m) * 255.0);
            dst[p + 1] = clamp_byte((g + m) * 255.0);
            dst[p + 2] = clamp_byte((b + m) * 255.0);
        }
        return;
    }

    let is_gm = scheme == "greenmagenta";
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let p = i * 4;
            let o = disparity * (depth[i] - focus);
            let sx_pos = ((x as f64 + o).round() as isize).clamp(0, w as isize - 1) as usize;
            let sx_neg = ((x as f64 - o).round() as isize).clamp(0, w as isize - 1) as usize;
            let u_idx = (y * w + sx_pos) * 4;
            let m_idx = (y * w + sx_neg) * 4;
            if is_gm {
                dst[p] = src[m_idx];
                dst[p + 1] = src[u_idx + 1];
            } else {
                dst[p] = src[u_idx];
                dst[p + 1] = src[m_idx + 1];
            }
            dst[p + 2] = src[m_idx + 2];
        }
    }
}

pub fn apply_chrome(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let bands = eff.f64_param("bands", 6.0).round().clamp(1.0, 20.0);
    let smooth = 1 + ((eff.f64_param("smooth", 50.0) / 100.0) * 12.0).round() as isize;
    let light_rad = (eff.f64_param("lightAngle", 135.0) * PI) / 180.0;
    let shine = 2.0 + (eff.f64_param("shine", 60.0) / 100.0) * 70.0;
    let tint_key = eff.str_param("tint", "steel");
    let is_oil = tint_key == "oilslick";
    let (dark_col, bright_col): ([f64; 3], [f64; 3]) = match tint_key {
        "gold" => ([50.0, 35.0, 8.0], [255.0, 215.0, 120.0]),
        "copper" => ([50.0, 20.0, 10.0], [245.0, 150.0, 90.0]),
        "mono" => ([15.0, 15.0, 18.0], [240.0, 242.0, 248.0]),
        _ => ([25.0, 35.0, 55.0], [210.0, 225.0, 255.0]),
    };

    let dst = image.as_mut();
    let mut height = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        height[i] = luma01(dst[p], dst[p + 1], dst[p + 2]);
    }
    gf_box_blur_float(&mut height, w, h, smooth);

    let l_cos = light_rad.cos();
    let l_sin = light_rad.sin();

    for y in 0..h {
        let y_up = y.saturating_sub(1);
        let y_dn = if y + 1 < h { y + 1 } else { h - 1 };
        for x in 0..w {
            let x_l = x.saturating_sub(1);
            let x_r = if x + 1 < w { x + 1 } else { w - 1 };
            let idx_px = y * w + x;
            let val = height[idx_px];
            let wave = (val * bands * PI).sin().abs();
            let gx = height[y * w + x_l] - height[y * w + x_r];
            let gy = height[y_up * w + x] - height[y_dn * w + x];
            let g_len = (gx * gx + gy * gy + 0.0225).sqrt().max(1e-12);
            let nx = gx / g_len;
            let ny = gy / g_len;
            let ndotl = (nx * l_cos + ny * l_sin).max(0.0);
            let spec = ndotl.powf(shine) * 255.0;
            let shade = 0.4 + 0.6 * (0.55 + 0.45 * (-0.5 * ny + 0.5));

            let (cr, cg, cb) = if is_oil {
                let hue = (320.0 * wave + 90.0 * val) % 360.0;
                let val_c = 0.5 + 0.5 * wave;
                let ch = 0.7 * val_c;
                let h_sec = hue / 60.0;
                let xx = ch * (1.0 - ((h_sec % 2.0) - 1.0).abs());
                let m = val_c - ch;
                let (fr, fg, fb) = if h_sec < 1.0 {
                    (ch, xx, 0.0)
                } else if h_sec < 2.0 {
                    (xx, ch, 0.0)
                } else if h_sec < 3.0 {
                    (0.0, ch, xx)
                } else if h_sec < 4.0 {
                    (0.0, xx, ch)
                } else if h_sec < 5.0 {
                    (xx, 0.0, ch)
                } else {
                    (ch, 0.0, xx)
                };
                ((fr + m) * 255.0, (fg + m) * 255.0, (fb + m) * 255.0)
            } else {
                (
                    dark_col[0] + (bright_col[0] - dark_col[0]) * wave,
                    dark_col[1] + (bright_col[1] - dark_col[1]) * wave,
                    dark_col[2] + (bright_col[2] - dark_col[2]) * wave,
                )
            };

            let p = idx_px * 4;
            dst[p] = clamp_byte(cr * shade + spec);
            dst[p + 1] = clamp_byte(cg * shade + spec);
            dst[p + 2] = clamp_byte(cb * shade + spec);
        }
    }
}

pub fn apply_duotone_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let sh = parse_hex_rgb(eff.str_param("shadow", "#1a1636"), [26, 22, 54]);
    let hi = parse_hex_rgb(eff.str_param("highlight", "#f5c542"), [245, 197, 66]);
    let mid = eff.f64_param("midpoint", 50.0) / 100.0;
    let ctr = eff.f64_param("contrast", 100.0) / 100.0;
    let dst = image.as_mut();
    for i in (0..(w * h * 4)).step_by(4) {
        let mut lum = luma01(dst[i], dst[i + 1], dst[i + 2]);
        lum = clamp01((lum - mid) * ctr + mid);
        dst[i] = clamp_byte(sh[0] as f64 + (hi[0] as f64 - sh[0] as f64) * lum);
        dst[i + 1] = clamp_byte(sh[1] as f64 + (hi[1] as f64 - sh[1] as f64) * lum);
        dst[i + 2] = clamp_byte(sh[2] as f64 + (hi[2] as f64 - sh[2] as f64) * lum);
    }
}

pub fn apply_gradient_map_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let pal: &[[f64; 3]] = match eff.str_param("palette", "inferno") {
        "viridis" => &[[68.0, 1.0, 84.0], [59.0, 82.0, 139.0], [33.0, 145.0, 140.0], [94.0, 201.0, 98.0], [253.0, 231.0, 37.0]],
        "magma" => &[[0.0, 0.0, 4.0], [40.0, 11.0, 84.0], [101.0, 21.0, 110.0], [183.0, 55.0, 121.0], [240.0, 110.0, 120.0], [254.0, 180.0, 130.0], [252.0, 253.0, 191.0]],
        "sunset" => &[[20.0, 16.0, 54.0], [86.0, 32.0, 104.0], [173.0, 54.0, 105.0], [240.0, 110.0, 80.0], [255.0, 190.0, 90.0]],
        "tealorange" => &[[8.0, 30.0, 44.0], [18.0, 74.0, 92.0], [150.0, 150.0, 140.0], [224.0, 150.0, 90.0], [250.0, 210.0, 140.0]],
        "noir" => &[[8.0, 10.0, 20.0], [60.0, 66.0, 86.0], [150.0, 156.0, 172.0], [235.0, 238.0, 245.0]],
        "cyberpunk" => &[[12.0, 4.0, 30.0], [120.0, 10.0, 120.0], [220.0, 20.0, 140.0], [80.0, 200.0, 230.0], [200.0, 255.0, 255.0]],
        "gold" => &[[16.0, 10.0, 4.0], [70.0, 42.0, 20.0], [150.0, 100.0, 44.0], [214.0, 166.0, 92.0], [250.0, 232.0, 180.0]],
        _ => &[[0.0, 0.0, 4.0], [40.0, 11.0, 84.0], [101.0, 21.0, 110.0], [159.0, 42.0, 99.0], [212.0, 72.0, 66.0], [245.0, 125.0, 21.0], [250.0, 193.0, 39.0], [252.0, 255.0, 164.0]],
    };
    let mix_amt = clamp01(eff.f64_param("mix", 100.0) / 100.0);
    let contrast = 1.0 + (eff.f64_param("contrast", 30.0) / 100.0) * 2.0;
    let mp = eff.f64_param("midpoint", 50.0);
    let gamma = if mp <= 50.0 {
        0.4 + (mp / 50.0) * 0.6
    } else {
        1.0 + ((mp - 50.0) / 50.0) * 2.0
    };
    let bands = eff.f64_param("bands", 0.0).round().clamp(0.0, 32.0);
    let max_idx = pal.len() - 1;
    let dst = image.as_mut();
    for i in (0..(w * h * 4)).step_by(4) {
        let mut t = clamp01((luma01(dst[i], dst[i + 1], dst[i + 2]) - 0.5) * contrast + 0.5);
        t = t.powf(gamma);
        if bands > 1.0 {
            t = (t * (bands - 1.0)).round() / (bands - 1.0);
        }
        let pos = t * max_idx as f64;
        let idx0 = (pos.floor() as usize).min(max_idx - 1);
        let f = pos - idx0 as f64;
        let c0 = pal[idx0];
        let c1 = pal[idx0 + 1];
        let mr = c0[0] + (c1[0] - c0[0]) * f;
        let mg = c0[1] + (c1[1] - c0[1]) * f;
        let mb = c0[2] + (c1[2] - c0[2]) * f;
        dst[i] = clamp_byte(dst[i] as f64 + (mr - dst[i] as f64) * mix_amt);
        dst[i + 1] = clamp_byte(dst[i + 1] as f64 + (mg - dst[i + 1] as f64) * mix_amt);
        dst[i + 2] = clamp_byte(dst[i + 2] as f64 + (mb - dst[i + 2] as f64) * mix_amt);
    }
}

pub fn apply_posterize_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let levels = (eff.f64_param("levels", 6.0).round() as usize).clamp(2, 16);
    let n = w * h;
    let dst = image.as_mut();
    let mut lum = vec![0.0f64; n];
    let mut sat_hist = [0u32; 256];
    let mut lum_hist = [0u32; 256];

    for i in 0..n {
        let p = i * 4;
        let r = dst[p] as i32;
        let g = dst[p + 1] as i32;
        let b = dst[p + 2] as i32;
        let y = (77 * r + 150 * g + 29 * b) >> 8;
        lum[i] = y as f64;
        let max_dev = ((r - y).abs().max((g - y).abs()).max((b - y).abs())).min(255) as usize;
        sat_hist[max_dev] += 1;
    }

    let smooth_rad = (w.min(h) as f64 / 160.0).round().max(2.0).min(6.0) as isize;
    gf_box_blur_float(&mut lum, w, h, smooth_rad);
    for i in 0..n {
        let bin = (lum[i].trunc() as isize).clamp(0, 255) as usize;
        lum_hist[bin] += 1;
    }

    let cut = (0.01 * n as f64).round().max(1.0);
    let mut acc = 0.0;
    let mut lo = 0.0f64;
    for b in 0..256 {
        acc += lum_hist[b] as f64;
        if acc >= cut {
            lo = b as f64;
            break;
        }
    }
    acc = 0.0;
    let mut hi = 255.0f64;
    for b in (0..256).rev() {
        acc += lum_hist[b] as f64;
        if acc >= cut {
            hi = b as f64;
            break;
        }
    }
    lo = 8.0 * (lo / 8.0).floor();
    hi = 8.0 * (hi / 8.0).ceil();
    if hi - lo < 48.0 {
        lo = (((hi + lo) / 2.0 - 24.0).round()).max(0.0);
        hi = (lo + 48.0).min(255.0);
    }

    let span = (hi - lo).max(1.0);
    let max_band = levels - 1;
    let mut lut = [0.0f64; 256];
    let mut cdf = 0.0f64;
    for b in 0..256 {
        let eq = (cdf + 0.5 * lum_hist[b] as f64) / n as f64;
        cdf += lum_hist[b] as f64;
        let lin = clamp01((b as f64 - lo) / span);
        lut[b] = (0.6 * eq + 0.4 * lin) * max_band as f64;
    }

    let mut sum_bin = vec![0.0f64; levels];
    let mut cnt_bin = vec![0.0f64; levels];
    for b in 0..256 {
        if lum_hist[b] == 0 {
            continue;
        }
        let bin = (lut[b].round() as isize).clamp(0, max_band as isize) as usize;
        sum_bin[bin] += b as f64 * lum_hist[b] as f64;
        cnt_bin[bin] += lum_hist[b] as f64;
    }
    let low_out = 0.55 * lo;
    let step_out = (hi + (255.0 - hi) * 0.45 - low_out) / max_band as f64;
    let mut band_val = vec![0.0f64; levels];
    for b in 0..=max_band {
        let lin_val = low_out + b as f64 * step_out;
        band_val[b] = if cnt_bin[b] > 0.0 {
            (sum_bin[b] / cnt_bin[b]) * 0.35 + 0.65 * lin_val
        } else {
            lin_val
        };
    }

    let sat_cut = (0.02 * n as f64).round().max(1.0);
    let mut s_acc = 0.0;
    let mut s_max = 255.0f64;
    for b in (0..256).rev() {
        s_acc += sat_hist[b] as f64;
        if s_acc >= sat_cut {
            s_max = b as f64;
            break;
        }
    }
    s_max = (4.0 * (s_max / 4.0).ceil()).max(12.0);
    let c_step = s_max / (levels as f64 / 2.0).round().max(2.0);

    let mut bins = vec![0u8; n];
    for i in 0..n {
        let q = lut[(lum[i].trunc() as isize).clamp(0, 255) as usize].round() as isize;
        bins[i] = q.clamp(0, max_band as isize) as u8;
    }
    let mut clean_bins = bins.clone();
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let idx = y * w + x;
            let nb = bins[idx - 1];
            if bins[idx] != nb && bins[idx + 1] == nb && bins[idx - w] == nb && bins[idx + w] == nb {
                clean_bins[idx] = nb;
            }
        }
    }

    let mut chroma_scale = [0.0f64; 256];
    for i in 1..256 {
        chroma_scale[i] = ((i as f64 / c_step).round() * c_step) / i as f64;
    }

    for i in 0..n {
        let p = i * 4;
        let r = dst[p] as i32;
        let g = dst[p + 1] as i32;
        let b = dst[p + 2] as i32;
        let y = (77 * r + 150 * g + 29 * b) >> 8;
        let f_val = band_val[clean_bins[i] as usize];
        let mut dr = (r - y) as f64;
        let mut dg = (g - y) as f64;
        let mut db = (b - y) as f64;
        let m_dev = (dr.abs().max(dg.abs()).max(db.abs()) as usize).min(255);
        let cs = chroma_scale[m_dev];
        dr *= cs;
        dg *= cs;
        db *= cs;
        let l_shift = (77.0 * dr + 150.0 * dg + 29.0 * db) / 256.0;
        dst[p] = clamp_byte(f_val + dr - l_shift);
        dst[p + 1] = clamp_byte(f_val + dg - l_shift);
        dst[p + 2] = clamp_byte(f_val + db - l_shift);
    }
}

#[inline]
fn tf_hash(x: f64) -> f64 {
    fract(43758.5453 * (127.1 * x).sin())
}

#[inline]
fn tf_noise(x: f64, y: f64) -> f64 {
    let ix = x.floor();
    let iy = y.floor();
    let fx = x - ix;
    let fy = y - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let a = tf_hash(ix + 57.7 * iy);
    let b = tf_hash(ix + 1.0 + 57.7 * iy);
    let c = tf_hash(ix + (iy + 1.0) * 57.7);
    let d = tf_hash(ix + 1.0 + (iy + 1.0) * 57.7);
    mix(mix(a, b, ux), mix(c, d, ux), uy)
}

#[inline]
fn tf_fbm(x: f64, y: f64) -> f64 {
    let mut s = 0.0;
    let mut a = 0.5;
    let mut freq = 1.0;
    for _ in 0..3 {
        s += a * tf_noise(x * freq, y * freq);
        a *= 0.5;
        freq *= 2.03;
    }
    s
}

pub fn apply_thin_film(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let thickness = eff.f64_param("thickness", 40.0) / 100.0;
    let bands = 0.5 + (eff.f64_param("bands", 45.0) / 100.0) * 5.5;
    let swirl = eff.f64_param("swirl", 55.0) / 100.0;
    let sheen = eff.f64_param("sheen", 80.0) / 100.0;
    let hue_off = eff.f64_param("hue", 0.0) / 360.0;
    let scale = 3.5 / w.min(h).max(1) as f64;
    let dst = image.as_mut();

    for y in 0..h {
        for x in 0..w {
            let idx = (y * w + x) * 4;
            let r = dst[idx] as f64;
            let g = dst[idx + 1] as f64;
            let b = dst[idx + 2] as f64;
            let lum = luma01(dst[idx], dst[idx + 1], dst[idx + 2]);
            let mx = x as f64 * scale;
            let my = y as f64 * scale;
            let p = tf_fbm(0.6 * mx + 1.7, 0.6 * my + 9.2);
            let f = tf_fbm(mx + 2.4 * swirl * p, my + 2.4 * swirl * p);
            let phase = fract((thickness + 0.55 * lum + swirl * (f - 0.5) * 1.3) * bands + hue_off);
            let amp = (0.32 + 0.68 * lum) * 255.0;
            let tr = (0.5 + 0.5 * (TAU * phase).cos()) * amp;
            let tg = (0.5 + 0.5 * (TAU * (phase + 1.0 / 3.0)).cos()) * amp;
            let tb = (0.5 + 0.5 * (TAU * (phase + 2.0 / 3.0)).cos()) * amp;
            dst[idx] = clamp_byte(r + (tr - r) * sheen);
            dst[idx + 1] = clamp_byte(g + (tg - g) * sheen);
            dst[idx + 2] = clamp_byte(b + (tb - b) * sheen);
        }
    }
}

pub fn apply_warhol(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let grid = (eff.f64_param("grid", 2.0).round() as usize).clamp(2, 6);
    let levels = (eff.f64_param("levels", 4.0).round() as usize).clamp(2, 5);
    let ctr = 1.0 + (eff.f64_param("contrast", 40.0) / 100.0) * 2.2;
    let pal: &[[u8; 3]] = match eff.str_param("palette", "pop") {
        "neon" => &[[255, 0, 170], [0, 229, 255], [41, 98, 255], [118, 255, 3], [255, 234, 0], [124, 20, 160], [12, 10, 24]],
        "acid" => &[[205, 255, 0], [255, 145, 0], [255, 0, 200], [0, 200, 180], [140, 60, 220], [255, 255, 90], [20, 22, 16]],
        "warm" => &[[229, 57, 53], [255, 143, 0], [255, 202, 40], [121, 85, 72], [255, 236, 209], [136, 14, 79], [244, 143, 177]],
        _ => &[[236, 64, 122], [255, 214, 64], [38, 198, 218], [124, 77, 255], [255, 112, 67], [15, 15, 22], [255, 245, 225], [139, 195, 74], [3, 169, 244], [233, 30, 99]],
    };
    let tile_w = w as f64 / grid as f64;
    let tile_h = h as f64 / grid as f64;
    let gap = ((eff.f64_param("gap", 6.0) / 100.0) * (0.12 * tile_w.min(tile_h))).round();
    let p_len = pal.len();
    let stride = (p_len / 4).max(1);

    let mut tile_swatches: Vec<[[u8; 3]; 4]> = Vec::with_capacity(grid * grid);
    for i in 0..(grid * grid) {
        let start_idx = (tf_hash(i as f64 + 1.0) * p_len as f64).floor() as usize;
        let mut quad = [
            pal[start_idx % p_len],
            pal[(start_idx + stride) % p_len],
            pal[(start_idx + 2 * stride) % p_len],
            pal[(start_idx + 3 * stride) % p_len],
        ];
        quad.sort_by(|a, b| {
            let la = 0.299 * a[0] as f64 + 0.587 * a[1] as f64 + 0.114 * a[2] as f64;
            let lb = 0.299 * b[0] as f64 + 0.587 * b[1] as f64 + 0.114 * b[2] as f64;
            la.total_cmp(&lb)
        });
        tile_swatches.push(quad);
    }

    for y in 0..h {
        let ty = ((y as f64 / tile_h) as usize).min(grid - 1);
        let local_y = y as f64 - ty as f64 * tile_h;
        for x in 0..w {
            let tx = ((x as f64 / tile_w) as usize).min(grid - 1);
            let local_x = x as f64 - tx as f64 * tile_w;
            let idx = (y * w + x) * 4;
            if gap > 0.0 && (local_x < gap || local_y < gap || local_x > tile_w - gap || local_y > tile_h - gap) {
                dst[idx] = 248;
                dst[idx + 1] = 248;
                dst[idx + 2] = 248;
                continue;
            }
            let sx = (((local_x / tile_w) * w as f64) as usize).min(w - 1);
            let sy = (((local_y / tile_h) * h as f64) as usize).min(h - 1);
            let s_idx = (sy * w + sx) * 4;
            let lum = clamp01((luma01(src[s_idx], src[s_idx + 1], src[s_idx + 2]) - 0.5) * ctr + 0.5);
            let lvl = ((lum * levels as f64) as usize).min(levels - 1);
            let sw = ((lvl as f64 / (levels - 1) as f64) * 3.0).round() as usize;
            let col = tile_swatches[ty * grid + tx][sw];
            dst[idx] = col[0];
            dst[idx + 1] = col[1];
            dst[idx + 2] = col[2];
        }
    }
}

pub fn apply_threshold_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let cutoff = (eff.f64_param("cutoff", 50.0) / 100.0) * 255.0;
    let smooth = (eff.f64_param("smoothness", 0.0) / 100.0) * 128.0;
    let dst = image.as_mut();
    for i in (0..(w * h * 4)).step_by(4) {
        let lum = 0.299 * dst[i] as f64 + 0.587 * dst[i + 1] as f64 + 0.114 * dst[i + 2] as f64;
        let v = if smooth < 1.0 {
            if lum >= cutoff { 255 } else { 0 }
        } else {
            (smoothstep(cutoff - smooth, cutoff + smooth, lum) * 255.0).round() as u8
        };
        dst[i] = v;
        dst[i + 1] = v;
        dst[i + 2] = v;
    }
}

pub fn apply_molten(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let pal_key = eff.str_param("palette", "gold");
    let to01 = |hex: &str, fb: [u8; 3]| -> [f64; 3] {
        let c = parse_hex_rgb(hex, fb);
        [c[0] as f64 / 255.0, c[1] as f64 / 255.0, c[2] as f64 / 255.0]
    };

    let (pal_a, pal_b, pal_c, pal_d): ([f64; 3], [f64; 3], [f64; 3], [f64; 3]) = if pal_key == "custom" {
        let a = to01(eff.str_param("colorA", "#160a06"), [22, 10, 6]);
        let d = to01(eff.str_param("colorB", "#fff2c8"), [255, 242, 200]);
        (a, gf_mix3(a, d, 0.35), gf_mix3(a, d, 0.72), d)
    } else {
        let hexes: [&str; 4] = match pal_key {
            "copper" => ["#0f0806", "#5e2410", "#c8712e", "#ffe0b0"],
            "mercury" => ["#0a0c10", "#3a4756", "#9fb0c0", "#ffffff"],
            "obsidian" => ["#050507", "#241a2e", "#7d6a8f", "#e8dcff"],
            "crimson" => ["#0c0304", "#5a0a12", "#d21f2a", "#ff9d86"],
            _ => ["#160a06", "#8a1e10", "#e8a01e", "#fff2c8"],
        };
        (
            to01(hexes[0], [22, 10, 6]),
            to01(hexes[1], [138, 30, 16]),
            to01(hexes[2], [232, 160, 30]),
            to01(hexes[3], [255, 242, 200]),
        )
    };

    let u_flow = clamp01(eff.f64_param("flow", 55.0) / 100.0);
    let u_visc = 1.5 + 4.5 * clamp01(eff.f64_param("viscosity", 45.0) / 100.0);
    let u_drip = clamp01(eff.f64_param("drip", 45.0) / 100.0);
    let u_sheen = clamp01(eff.f64_param("sheen", 70.0) / 100.0);
    let u_relief = clamp01(eff.f64_param("relief", 55.0) / 100.0);
    let u_heat = clamp01(eff.f64_param("heat", 55.0) / 100.0);
    let u_grain = clamp01(eff.f64_param("grain", 40.0) / 100.0);
    let u_gamma = 0.6 + 1.8 * clamp01(eff.f64_param("contrast", 55.0) / 100.0);
    let u_light = (eff.f64_param("lightAngle", 135.0) * PI) / 180.0;

    let src = image.as_raw().to_vec();
    let wf = w as f64;
    let hf = h as f64;
    let asp = wf / h.max(1) as f64;
    let mut tone_g = vec![0.0f32; n];
    let mut lum_src = vec![0.0f32; n];
    let mut streak_field = vec![0.0f32; n];

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / hf;
        for x in 0..w {
            let u = (x as f64 + 0.5) / wf;
            let i = y * w + x;
            let p0 = i * 4;
            lum_src[i] = luma01(src[p0], src[p0 + 1], src[p0 + 2]) as f32;

            let px = u * asp * u_visc;
            let py = v * u_visc;
            let qx = gf_fbm5(px, py);
            let qy = gf_fbm5(px + 5.2, py + 1.3);
            let rx = gf_fbm5(px + 3.5 * qx + 1.7, py + 3.5 * qy + 9.2);
            let ry = gf_fbm5(px + 3.5 * qx + 8.3, py + 3.5 * qy + 2.8);
            let fx = rx - 0.5;
            let fy = ry - 0.5 - u_drip * (rx * 0.6 + 0.2);
            let wu = u + (fx / asp) * (u_flow * 0.5);
            let wv = v + fy * (u_flow * 0.5);

            let rgb = gf_sample_gl_uv(&src, w, h, wu, wv);
            let lum = clamp01(luma255(rgb[0], rgb[1], rgb[2]) / 255.0);
            tone_g[i] = lum.powf(u_gamma) as f32;
            streak_field[i] = (0.5 + 0.5 * ((wu + wv) * hf * 0.09 + (wv - v) * 40.0).sin()) as f32;
        }
    }

    let relief_z = 900.0 / mix(0.4, 3.0, u_relief);
    let lx = u_light.cos();
    let ly = u_light.sin();
    let l_len = {
        let l = (lx * lx + ly * ly + 0.75 * 0.75).sqrt();
        if l == 0.0 { 1.0 } else { l }
    };
    let nlx = lx / l_len;
    let nly = ly / l_len;
    let nlz = 0.75 / l_len;
    let h_vec_x = nlx;
    let h_vec_y = nly;
    let h_vec_z = nlz + 1.0;
    let h_len = {
        let l = (h_vec_x * h_vec_x + h_vec_y * h_vec_y + h_vec_z * h_vec_z).sqrt();
        if l == 0.0 { 1.0 } else { l }
    };
    let nhx = h_vec_x / h_len;
    let nhy = h_vec_y / h_len;
    let nhz = h_vec_z / h_len;
    let spec_pow = mix(8.0, 90.0, u_sheen);
    let mean_scale = (wf + hf) * 0.5;

    let ember_base = gf_mix3(pal_b, pal_d, 0.35);
    let ember_r = ember_base[0] * 1.6;
    let ember_g = ember_base[1] * 1.6;
    let ember_b = ember_base[2] * 1.6;
    let spec_col_r = mix(1.0, pal_d[0], 0.35);
    let spec_col_g = mix(1.0, pal_d[1], 0.35);
    let spec_col_b = mix(1.0, pal_d[2], 0.35);

    let metal_ramp = |t: f64| -> [f64; 3] {
        let c = clamp01(t);
        if c < 0.4 {
            gf_mix3(pal_a, pal_b, c / 0.4)
        } else if c < 0.75 {
            gf_mix3(pal_b, pal_c, (c - 0.4) / 0.35)
        } else {
            gf_mix3(pal_c, pal_d, (c - 0.75) / 0.25)
        }
    };

    let dst = image.as_mut();
    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / hf;
        let frag_y = h - 1 - y;
        let y_d = if y + 1 < h { y + 1 } else { h - 1 };
        let y_u = y.saturating_sub(1);
        for x in 0..w {
            let u = (x as f64 + 0.5) / wf;
            let x_l = x.saturating_sub(1);
            let x_r = if x + 1 < w { x + 1 } else { w - 1 };
            let i = y * w + x;
            let tg = tone_g[i] as f64;

            let dtdx = (tone_g[y * w + x_r] as f64 - tone_g[y * w + x_l] as f64) * 0.5 * wf;
            let dtdy = (tone_g[y_u * w + x] as f64 - tone_g[y_d * w + x] as f64) * 0.5 * hf;
            let n_len = {
                let l = (dtdx * dtdx + dtdy * dtdy + relief_z * relief_z).sqrt();
                if l == 0.0 { 1.0 } else { l }
            };
            let nx = -dtdx / n_len;
            let ny = -dtdy / n_len;
            let nz = relief_z / n_len;

            let ndl = (nx * nlx + ny * nly + nz * nlz).max(0.0);
            let spec = (nx * nhx + ny * nhy + nz * nhz).max(0.0).powf(spec_pow);
            let proj = (u - 0.5) * lx + (v - 0.5) * ly;
            let sweep = 0.5 + 0.5 * (proj * 3.2).sin();
            let macro_v = sweep * sweep;

            let metal_t = tg * 0.82 + ndl * 0.14 * u_relief + macro_v * 0.16 * u_sheen;
            let mut c = metal_ramp(metal_t);

            let spec_amp = (0.55 + 0.45 * macro_v) * (0.35 + 0.9 * u_sheen) * spec;
            c[0] += spec_col_r * spec_amp;
            c[1] += spec_col_g * spec_amp;
            c[2] += spec_col_b * spec_amp;

            let ls_x = (lum_src[y * w + x_r] as f64 - lum_src[y * w + x_l] as f64) * 0.5;
            let ls_y = (lum_src[y_u * w + x] as f64 - lum_src[y_d * w + x] as f64) * 0.5;
            let edge = ls_x.hypot(ls_y) * mean_scale;
            let rim = clamp01(edge * 0.08).powf(0.7) * u_heat * (0.5 + 0.5 * tg);
            c[0] += ember_r * rim;
            c[1] += ember_g * rim;
            c[2] += ember_b * rim;

            let str_mul = 1.0 - 0.05 * u_sheen + 0.05 * u_sheen * streak_field[i] as f64;
            let g_rand = gf_hash21_xy(x as f64 + 0.5, frag_y as f64 + 0.5);
            let grain_mul = 1.0 + (g_rand - 0.5) * u_grain * (0.35 + 0.65 * tg) * 0.9;
            let idx = i * 4;
            dst[idx] = clamp_byte(c[0] * str_mul * grain_mul * 255.0);
            dst[idx + 1] = clamp_byte(c[1] * str_mul * grain_mul * 255.0);
            dst[idx + 2] = clamp_byte(c[2] * str_mul * grain_mul * 255.0);
        }
    }
}

fn bp_edge_at(lum_plane: &[f64], w: usize, h: usize, cx: isize, cy: isize, step: isize) -> [f64; 2] {
    let mut l = [0.0f64; 25];
    for y in -2..=2 {
        for x in -2..=2 {
            let sx = (cx + x * step).clamp(0, w as isize - 1) as usize;
            let sy = (cy + y * step).clamp(0, h as isize - 1) as usize;
            l[((y + 2) * 5 + (x + 2)) as usize] = lum_plane[sy * w + sx];
        }
    }
    let lat = |x: isize, y: isize| -> f64 { l[((y + 2) * 5 + (x + 2)) as usize] };
    let blur_at = |ox: isize, oy: isize| -> f64 {
        (lat(ox - 1, oy - 1) + 2.0 * lat(ox, oy - 1) + lat(ox + 1, oy - 1)
            + 2.0 * lat(ox - 1, oy) + 4.0 * lat(ox, oy) + 2.0 * lat(ox + 1, oy)
            + lat(ox - 1, oy + 1) + 2.0 * lat(ox, oy + 1) + lat(ox + 1, oy + 1))
            / 16.0
    };
    let grad_mag_at = |ox: isize, oy: isize| -> f64 {
        let tl = lat(ox - 1, oy - 1);
        let tc = lat(ox, oy - 1);
        let tr = lat(ox + 1, oy - 1);
        let cl = lat(ox - 1, oy);
        let cr = lat(ox + 1, oy);
        let bl = lat(ox - 1, oy + 1);
        let bc = lat(ox, oy + 1);
        let br = lat(ox + 1, oy + 1);
        let gx = (tr + 2.0 * cr + br - (tl + 2.0 * cl + bl)) * 0.25;
        let gy = (bl + 2.0 * bc + br - (tl + 2.0 * tc + tr)) * 0.25;
        gx.hypot(gy)
    };

    let gx = (blur_at(1, -1) + 2.0 * blur_at(1, 0) + blur_at(1, 1)
        - (blur_at(-1, -1) + 2.0 * blur_at(-1, 0) + blur_at(-1, 1)))
        * 0.25;
    let gy = (blur_at(-1, 1) + 2.0 * blur_at(0, 1) + blur_at(1, 1)
        - (blur_at(-1, -1) + 2.0 * blur_at(0, -1) + blur_at(1, -1)))
        * 0.25;
    let mag = gx.hypot(gy);
    let norm = 0.55 + 0.45 * blur_at(0, 0);
    let m_ctr = grad_mag_at(0, 0);
    let mut dx = if mag > 1e-5 { gx / mag } else { 0.0 };
    let mut dy = if mag > 1e-5 { gy / mag } else { 0.0 };
    let d_max = dx.abs().max(dy.abs()).max(1e-5);
    dx /= d_max;
    dy /= d_max;
    let ix = dx.clamp(-1.0, 1.0).round() as isize;
    let iy = dy.clamp(-1.0, 1.0).round() as isize;
    let m_fwd = grad_mag_at(ix, iy);
    let m_bck = grad_mag_at(-ix, -iy);
    let ridge = mix(0.35, 1.0, smoothstep(-0.02, 0.015, m_ctr - m_fwd.max(m_bck)));
    let nb = grad_mag_at(1, 0)
        .max(grad_mag_at(-1, 0))
        .max(grad_mag_at(0, 1))
        .max(grad_mag_at(0, -1));
    [(mag * ridge) / norm, nb / norm]
}

pub fn apply_blueprint_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let theme_id: u8 = match eff.str_param("theme", "cyanotype") {
        "draft" => 1,
        "dark" => 2,
        "light" => 3,
        _ => 0,
    };
    let sens = clamp01(eff.f64_param("sensitivity", 55.0) / 100.0);
    let thick = clamp01(eff.f64_param("thickness", 35.0) / 100.0);
    let speckle = clamp01(eff.f64_param("speckle", 40.0) / 100.0);
    let grid_amt = clamp01(eff.f64_param("grid", 35.0) / 100.0);
    let invert = eff.bool_param("invert", false);

    let dst = image.as_mut();
    let mut lum_fine = vec![0.0f64; n];
    let mut lum_coarse = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        let mut v = luma01(dst[p], dst[p + 1], dst[p + 2]);
        if invert {
            v = 1.0 - v;
        }
        lum_fine[i] = v;
        lum_coarse[i] = v;
    }
    gf_box_blur_float(&mut lum_coarse, w, h, 2);

    let edge_thresh = mix(0.085, 0.006, sens.powf(0.6));
    let band = edge_thresh * 0.55 + 0.004;
    let is_photo = theme_id == 0;

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let py_grid = v * h as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let px_grid = u * w as f64;
            let i = y * w + x;
            let cc = lum_fine[i];

            let ef = bp_edge_at(&lum_fine, w, h, x as isize, y as isize, 1);
            let ec = bp_edge_at(&lum_coarse, w, h, x as isize, y as isize, 3);
            let edge_c = ef[0].max(ec[0] * 0.45);
            let edge_nb = ef[1].max(ec[1] * 0.45);

            let mut line_weight = smoothstep(edge_thresh, edge_thresh + band, edge_c);
            if thick > 0.01 {
                let line_n = smoothstep(edge_thresh, edge_thresh + band, edge_nb);
                line_weight = mix(line_weight, line_weight.max(line_n), thick);
            }
            line_weight = clamp01(line_weight);

            let (mut bg_r, mut bg_g, mut bg_b, ln_r, ln_g, ln_b) = if is_photo {
                let mut t = clamp01(cc).powf(if invert { 1.0 } else { 0.55 });
                t = smoothstep(0.06, 0.95, t);
                t = mix(t, t * t * (3.0 - 2.0 * t), 0.5);
                let deep = [0.055, 0.105, 0.36];
                let mid = [0.17, 0.27, 0.66];
                let paper = [0.6, 0.68, 0.88];
                let bg = if t < 0.5 {
                    gf_mix3(deep, mid, t * 2.0)
                } else {
                    gf_mix3(mid, paper, (t - 0.5) * 2.0)
                };
                (bg[0], bg[1], bg[2], deep[0] * 0.72, deep[1] * 0.72, deep[2] * 0.72)
            } else {
                let (br, bg, bb, lr, lg, lb) = match theme_id {
                    1 => (0.2, 0.25, 0.35, 0.9, 0.9, 0.85),
                    2 => (0.02, 0.05, 0.1, 0.1, 0.7, 1.0),
                    _ => (0.95, 0.95, 0.95, 0.05, 0.2, 0.6),
                };
                if invert { (lr, lg, lb, br, bg, bb) } else { (br, bg, bb, lr, lg, lb) }
            };

            let h_fine = gf_hash21_xy(px_grid, py_grid);
            let mut grain_bg = (h_fine - 0.5) * 0.3 * speckle;
            let mut grain_line = (h_fine - 0.5) * 0.8 * speckle;
            if is_photo {
                let clump = gf_hash21_xy((px_grid * 0.5).floor() + 7.3, (py_grid * 0.5).floor() + 7.3);
                let mottle = gf_vnoise_xy(u * 9.0, v * 9.0) - 0.5;
                let tone = 0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b;
                grain_bg = ((h_fine - 0.5) * 0.62 + (clump - 0.5) * 0.38) * 0.55 * speckle * (0.35 + 0.85 * tone)
                    + mottle * 0.14 * speckle;
                grain_line = grain_bg;
            }

            bg_r = clamp01(bg_r + grain_bg);
            bg_g = clamp01(bg_g + grain_bg);
            bg_b = clamp01(bg_b + grain_bg);

            let mut grid = 0.0;
            if grid_amt > 0.0 {
                let gmx = fract(px_grid / 100.0);
                let gmy = fract(py_grid / 100.0);
                let major = (if gmx >= 0.98 { 1.0 } else { 0.0 }) + (if gmy >= 0.98 { 1.0 } else { 0.0 });
                let gsx = fract(px_grid / 20.0);
                let gsy = fract(py_grid / 20.0);
                let minor = (if gsx >= 0.95 { 1.0 } else { 0.0 }) + (if gsy >= 0.95 { 1.0 } else { 0.0 });
                grid = clamp01(major * 0.6 + minor * 0.2) * grid_amt;
            }

            let grid_mix = grid * if is_photo { 0.14 } else { 0.3 };
            let mut cr = mix(bg_r, ln_r, grid_mix);
            let mut cg = mix(bg_g, ln_g, grid_mix);
            let mut cb = mix(bg_b, ln_b, grid_mix);

            let mark_amt = line_weight * if is_photo { 0.4 } else { 1.0 };
            cr = mix(cr, clamp01(ln_r + grain_line), mark_amt);
            cg = mix(cg, clamp01(ln_g + grain_line), mark_amt);
            cb = mix(cb, clamp01(ln_b + grain_line), mark_amt);

            let p = i * 4;
            dst[p] = clamp_byte(cr * 255.0);
            dst[p + 1] = clamp_byte(cg * 255.0);
            dst[p + 2] = clamp_byte(cb * 255.0);
        }
    }
}

const BEACON_GLYPHS: [[u8; 7]; 6] = [
    [0x1f, 0x1f, 0x1f, 0x1f, 0x1f, 0x1f, 0x1f],
    [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
    [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
    [0x04, 0x15, 0x0e, 0x1f, 0x0e, 0x15, 0x04],
    [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
    [0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00],
];

pub fn apply_beacon(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let cell = (((4.0 + (eff.f64_param("scale", 8.0) / 100.0) * 24.0) * 1.4).round() as usize).max(4);
    let b_int = clamp01(eff.f64_param("bloomIntensity", 45.0) / 100.0);
    let b_rad = clamp01(eff.f64_param("bloomRadius", 20.0) / 100.0);
    let b_opa = clamp01(eff.f64_param("bloomOpacity", 24.0) / 100.0);
    let has_bloom = b_int > 0.001 && b_opa > 0.001;
    let gain = 0.5 + 1.4 * b_int;
    let decay = ((eff.f64_param("decay", 36.0) / 100.0) * 40.0 + 4.0).max(4.0);
    let color_mode = eff.str_param("colorMode", "source");
    let auto_dir = eff.bool_param("autoDirection", false);
    let mut angle = eff.f64_param("angle", 0.0);
    let glyph_scale = 1.12 - (eff.f64_param("spacing", 0.0) / 100.0) * 0.52;

    let gw = ((w + cell - 1) / cell).max(1);
    let gh = ((h + cell - 1) / cell).max(1);
    let gn = gw * gh;
    let src = image.as_raw();

    let mut g_r = vec![0.0f64; gn];
    let mut g_g = vec![0.0f64; gn];
    let mut g_b = vec![0.0f64; gn];
    let mut g_l = vec![0.0f64; gn];

    for cy in 0..gh {
        let sy = (cy as f64 * cell as f64 + cell as f64 * 0.5).min((h - 1) as f64);
        for cx in 0..gw {
            let sx = (cx as f64 * cell as f64 + cell as f64 * 0.5).min((w - 1) as f64);
            let rgb = gf_sample_bilinear_px(src, w, h, sx, sy);
            let i = cy * gw + cx;
            g_r[i] = rgb[0];
            g_g[i] = rgb[1];
            g_b[i] = rgb[2];
            g_l[i] = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255.0;
        }
    }

    if auto_dir {
        let mut tx = 0.0;
        let mut ty = 0.0;
        for cy in 1..gh.saturating_sub(1) {
            for cx in 1..gw.saturating_sub(1) {
                let i = cy * gw + cx;
                tx += -(g_l[i + 1] - g_l[i - 1]) * g_l[i];
                ty += -(g_l[i + gw] - g_l[i - gw]) * g_l[i];
            }
        }
        if tx != 0.0 || ty != 0.0 {
            angle = (ty.atan2(tx) * 180.0) / PI;
        }
    }

    let rad = (angle * PI) / 180.0;
    let dx = rad.cos();
    let dy = rad.sin();
    let mut out_r = vec![0.0f64; w * h];
    let mut out_g = vec![0.0f64; w * h];
    let mut out_b = vec![0.0f64; w * h];

    if has_bloom {
        let steps = decay.round() as usize;
        let mut s_r = vec![0.0f64; gn];
        let mut s_g = vec![0.0f64; gn];
        let mut s_b = vec![0.0f64; gn];
        for cy in 0..gh {
            for cx in 0..gw {
                let mut ar = 0.0;
                let mut ag = 0.0;
                let mut ab = 0.0;
                for k in 0..steps {
                    let sx = (cx as f64 - dx * k as f64).round() as isize;
                    let sy = (cy as f64 - dy * k as f64).round() as isize;
                    if sx < 0 || sy < 0 || sx >= gw as isize || sy >= gh as isize {
                        break;
                    }
                    let si = sy as usize * gw + sx as usize;
                    let wt = g_l[si].powf(2.2) * (-(k as f64) / (0.5 * decay)).exp();
                    ar += g_r[si] * wt;
                    ag += g_g[si] * wt;
                    ab += g_b[si] * wt;
                }
                let i = cy * gw + cx;
                let self_wt = 0.6 * g_l[i].powf(2.2);
                let rr = (ar + g_r[i] * self_wt) * gain;
                let rg = (ag + g_g[i] * self_wt) * gain;
                let rb = (ab + g_b[i] * self_wt) * gain;
                s_r[i] = (235.0 * rr) / (rr + 210.0);
                s_g[i] = (235.0 * rg) / (rg + 210.0);
                s_b[i] = (235.0 * rb) / (rb + 210.0);
            }
        }

        let mut b1_r = s_r.clone();
        let mut b1_g = s_g.clone();
        let mut b1_b = s_b.clone();
        let r_low = (0.35 + 1.4 * b_rad).round().max(1.0) as isize;
        gf_box_blur_float(&mut b1_r, gw, gh, r_low);
        gf_box_blur_float(&mut b1_g, gw, gh, r_low);
        gf_box_blur_float(&mut b1_b, gw, gh, r_low);

        let mut b2_r = s_r;
        let mut b2_g = s_g;
        let mut b2_b = s_b;
        let r_high = (0.8 + 11.0 * b_rad).round().max(1.0) as isize;
        gf_box_blur_float(&mut b2_r, gw, gh, r_high);
        gf_box_blur_float(&mut b2_g, gw, gh, r_high);
        gf_box_blur_float(&mut b2_b, gw, gh, r_high);

        let a1 = 0.8 * b_opa;
        let a2 = b_opa * (0.25 + 1.1 * b_int).min(1.0);
        for y in 0..h {
            let gy = (y as f64 / h as f64) * (gh - 1) as f64;
            let y0 = (gy as usize).min(gh - 1);
            let y1 = (y0 + 1).min(gh - 1);
            let wy = gy - y0 as f64;
            for x in 0..w {
                let gx = (x as f64 / w as f64) * (gw - 1) as f64;
                let x0 = (gx as usize).min(gw - 1);
                let x1 = (x0 + 1).min(gw - 1);
                let wx = gx - x0 as f64;
                let w00 = (1.0 - wx) * (1.0 - wy);
                let w10 = wx * (1.0 - wy);
                let w01 = (1.0 - wx) * wy;
                let w11 = wx * wy;
                let i00 = y0 * gw + x0;
                let i10 = y0 * gw + x1;
                let i01 = y1 * gw + x0;
                let i11 = y1 * gw + x1;
                let p = y * w + x;
                out_r[p] = (b1_r[i00] * w00 + b1_r[i10] * w10 + b1_r[i01] * w01 + b1_r[i11] * w11) * a1
                    + (b2_r[i00] * w00 + b2_r[i10] * w10 + b2_r[i01] * w01 + b2_r[i11] * w11) * a2;
                out_g[p] = (b1_g[i00] * w00 + b1_g[i10] * w10 + b1_g[i01] * w01 + b1_g[i11] * w11) * a1
                    + (b2_g[i00] * w00 + b2_g[i10] * w10 + b2_g[i01] * w01 + b2_g[i11] * w11) * a2;
                out_b[p] = (b1_b[i00] * w00 + b1_b[i10] * w10 + b1_b[i01] * w01 + b1_b[i11] * w11) * a1
                    + (b2_b[i00] * w00 + b2_b[i10] * w10 + b2_b[i01] * w01 + b2_b[i11] * w11) * a2;
            }
        }
    }

    for cy in 0..gh {
        for cx in 0..gw {
            let i = cy * gw + cx;
            let lum = g_l[i];
            if lum < 0.06 {
                continue;
            }
            let glyph_idx = (((1.0 - lum) * BEACON_GLYPHS.len() as f64).floor() as usize).min(BEACON_GLYPHS.len() - 1);
            let mask = BEACON_GLYPHS[glyph_idx];
            let (cr, cg, cb) = if color_mode == "white" {
                (255.0, 255.0, 255.0)
            } else {
                let boost = 1.0 + (0.5 + 0.7 * lum);
                let mut r = (g_r[i] * boost).min(255.0);
                let mut g = (g_g[i] * boost).min(255.0);
                let mut b = (g_b[i] * boost).min(255.0);
                if lum > 0.82 {
                    let t = (lum - 0.82) / 0.18;
                    r += (255.0 - r) * t;
                    g += (255.0 - g) * t;
                    b += (255.0 - b) * t;
                }
                (r, g, b)
            };

            let draw_w = ((cell as f64 * glyph_scale * 0.72).round() as usize).max(3);
            let draw_h = ((cell as f64 * glyph_scale * 0.92).round() as usize).max(4);
            let x0 = (cx as f64 * cell as f64 + (cell as f64 - draw_w as f64) * 0.5).round() as isize;
            let y0 = (cy as f64 * cell as f64 + (cell as f64 - draw_h as f64) * 0.5).round() as isize;
            for py in 0..draw_h {
                let yy = y0 + py as isize;
                if yy < 0 || yy >= h as isize {
                    continue;
                }
                let row_bits = mask[((py * 7) / draw_h).min(6)];
                for px in 0..draw_w {
                    let xx = x0 + px as isize;
                    if xx < 0 || xx >= w as isize {
                        continue;
                    }
                    let col_bit = 4 - ((px * 5) / draw_w).min(4);
                    if ((row_bits >> col_bit) & 1) != 0 {
                        let p = yy as usize * w + xx as usize;
                        out_r[p] = cr;
                        out_g[p] = cg;
                        out_b[p] = cb;
                    }
                }
            }
        }
    }

    let dst = image.as_mut();
    for i in 0..(w * h) {
        let p = i * 4;
        dst[p] = clamp_byte(out_r[i]);
        dst[p + 1] = clamp_byte(out_g[i]);
        dst[p + 2] = clamp_byte(out_b[i]);
    }
}
