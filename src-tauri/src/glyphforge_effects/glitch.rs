use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// 14. Swirl Distort / Radial Distort (SPEC.md Shader #01)
// ============================================================================
pub fn apply_swirl_distort(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let mode = eff.str_param("mode", "twirl");
    let amount = (eff.f32_param("amount", 55.0) as f64).clamp(-100.0, 100.0) / 100.0;
    let rad_frac = (eff.f32_param("radius", 0.6) as f64).clamp(0.1, 1.0);
    let waves = (eff.f32_param("waves", 4.0) as f64).clamp(1.0, 12.0);

    let wf = w as f64;
    let hf = h as f64;
    let cx = wf * 0.5;
    let cy = hf * 0.5;
    let big_r = (wf.min(hf) * 0.5 * rad_frac).max(1.0);
    let min_dim = wf.min(hf);

    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let xf = x as f64;
            let yf = y as f64;
            let mut sx = xf;
            let mut sy = yf;

            match mode {
                "pinch" | "spherize" => {
                    let dx = xf - cx;
                    let dy = yf - cy;
                    let rp = dx.hypot(dy);
                    let r = rp / big_r;
                    if r < 1.0 && rp >= 1e-3 {
                        let e = if mode == "pinch" { 1.0 + amount } else { 1.0 - amount * 0.7 };
                        let mult = (r.powf(e) * big_r) / rp;
                        sx = cx + dx * mult;
                        sy = cy + dy * mult;
                    }
                }
                "twirl" => {
                    let dx = xf - cx;
                    let dy = yf - cy;
                    let rp = dx.hypot(dy);
                    let r = rp / big_r;
                    if r < 1.0 {
                        let ang = dy.atan2(dx) - amount * 3.0 * (1.0 - r);
                        sx = cx + rp * ang.cos();
                        sy = cy + rp * ang.sin();
                    }
                }
                "ripple" => {
                    let amp = amount * min_dim * 0.04;
                    let freq = (waves * TAU) / min_dim.max(1.0);
                    sx = xf + amp * (yf * freq).sin();
                    sy = yf + amp * (xf * freq).sin();
                }
                "zigzag" => {
                    let dx = xf - cx;
                    let dy = yf - cy;
                    let rp = dx.hypot(dy);
                    let r = rp / big_r;
                    if rp >= 1e-3 {
                        let amp = amount * big_r * 0.18;
                        let f = (rp + amp * (r * PI * waves).sin()) / rp;
                        sx = cx + dx * f;
                        sy = cy + dy * f;
                    }
                }
                "polar" => {
                    let dx = xf - cx;
                    let dy = yf - cy;
                    let rr = dx.hypot(dy) / big_r;
                    let r = rr.min(1.0);
                    let mut ang = dy.atan2(dx) + amount * PI;
                    ang = (((ang + PI) % TAU) + TAU) % TAU;
                    sx = (ang / TAU) * (wf - 1.0);
                    sy = (1.0 - r) * (hf - 1.0);
                }
                _ => {
                    // shear
                    let amp = amount * wf * 0.25;
                    let arg = (yf / hf.max(1.0)) * TAU * (waves * 0.5);
                    sx = xf - amp * arg.sin();
                    sy = yf;
                }
            }

            let rgb = gf_sample_bilinear_px(
                &src,
                w,
                h,
                sx.clamp(0.0, (wf - 1.001).max(0.0)),
                sy.clamp(0.0, (hf - 1.001).max(0.0)),
            );
            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(rgb[0]);
            dst[idx + 1] = clamp_byte(rgb[1]);
            dst[idx + 2] = clamp_byte(rgb[2]);
        }
    }
}


#[inline]
fn gf_hash11(p: f64) -> f64 {
    let mut x = fract(p * 0.1031);
    x *= x + 33.33;
    x *= x + x;
    fract(x)
}

#[inline]
fn gf_hsv2rgb(h: f64, s: f64, v: f64) -> [f64; 3] {
    let kr = (fract(h) * 6.0 - 3.0).abs();
    let kg = (fract(h + 2.0 / 3.0) * 6.0 - 3.0).abs();
    let kb = (fract(h + 1.0 / 3.0) * 6.0 - 3.0).abs();
    [
        v * mix(1.0, clamp01(kr - 1.0), s),
        v * mix(1.0, clamp01(kg - 1.0), s),
        v * mix(1.0, clamp01(kb - 1.0), s),
    ]
}

pub fn apply_droste(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let zoom = eff.f64_param("zoom", 3.0).clamp(2.0, 8.0);
    let twist = (eff.f64_param("twist", 20.0) / 100.0) * 3.0;
    let spin = (eff.f64_param("spin", 0.0) * PI) / 180.0;
    let cx = (eff.f64_param("centerX", 50.0) / 100.0) * w as f64;
    let cy = (eff.f64_param("centerY", 50.0) / 100.0) * h as f64;
    let half_min = (w.min(h) as f64 / 2.0).max(1.0);
    let log_zoom = zoom.ln();

    for y in 0..h {
        for x in 0..w {
            let dx = x as f64 - cx;
            let dy = y as f64 - cy;
            let mut r = (dx * dx + dy * dy).sqrt() / half_min;
            if r < 1e-4 {
                r = 1e-4;
            }
            let mut ang = dy.atan2(dx);
            let mut lr = r.ln();
            ang += twist * lr + spin;
            lr = ((lr % log_zoom) + log_zoom) % log_zoom;
            if log_zoom - lr < 1e-12 {
                lr = 0.0;
            }
            let pr = (lr.exp() / zoom) * half_min;
            let sx = (cx + pr * ang.cos()).clamp(0.0, (w - 1) as f64) as usize;
            let sy = (cy + pr * ang.sin()).clamp(0.0, (h - 1) as f64) as usize;
            let si = (sy * w + sx) * 4;
            let di = (y * w + x) * 4;
            dst[di] = src[si];
            dst[di + 1] = src[si + 1];
            dst[di + 2] = src[si + 2];
        }
    }
}

pub fn apply_pixel_sort(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let vert = eff.str_param("dir", "horizontal") == "vertical";
    let low = clamp01(eff.f64_param("low", 25.0) / 100.0);
    let high = clamp01(eff.f64_param("high", 80.0) / 100.0).max(low);
    let desc = eff.str_param("order", "asc") == "desc";
    let sort_key = eff.str_param("key", "brightness");
    let max_frac = clamp01(eff.f64_param("maxLen", 0.0) / 100.0);

    let outer_count = if vert { w } else { h };
    let inner_len = if vert { h } else { w };
    let max_span = if max_frac > 0.0 {
        ((max_frac * inner_len as f64).round() as usize).max(2)
    } else {
        inner_len
    };
    let px_at = |o: usize, i: usize| -> usize {
        (if vert { i * w + o } else { o * w + i }) * 4
    };

    let key_val = |idx: usize| -> f64 {
        let r = src[idx] as f64;
        let g = src[idx + 1] as f64;
        let b = src[idx + 2] as f64;
        if sort_key == "red" {
            return r;
        }
        if sort_key == "hue" || sort_key == "saturation" {
            let mx = r.max(g).max(b);
            let mn = r.min(g).min(b);
            let d = mx - mn;
            if sort_key == "saturation" {
                return if mx == 0.0 { 0.0 } else { (d / mx) * 255.0 };
            }
            if d == 0.0 {
                return 0.0;
            }
            let mut hue = if mx == r {
                ((g - b) / d) % 6.0
            } else if mx == g {
                (b - r) / d + 2.0
            } else {
                (r - g) / d + 4.0
            };
            hue *= 60.0;
            if hue < 0.0 {
                hue += 360.0;
            }
            return hue;
        }
        0.299 * r + 0.587 * g + 0.114 * b
    };

    let mut span_buf: Vec<(f64, u8, u8, u8)> = Vec::new();
    for o in 0..outer_count {
        let mut i = 0;
        while i < inner_len {
            let p0 = px_at(o, i);
            let l0 = luma01(src[p0], src[p0 + 1], src[p0 + 2]);
            if l0 < low || l0 > high {
                i += 1;
                continue;
            }
            let mut end = i;
            while end < inner_len && end - i < max_span {
                let pe = px_at(o, end);
                let le = luma01(src[pe], src[pe + 1], src[pe + 2]);
                if le < low || le > high {
                    break;
                }
                end += 1;
            }
            if end - i > 1 {
                span_buf.clear();
                for k in i..end {
                    let p = px_at(o, k);
                    span_buf.push((key_val(p), src[p], src[p + 1], src[p + 2]));
                }
                span_buf.sort_by(|a, b| {
                    if desc {
                        b.0.total_cmp(&a.0)
                    } else {
                        a.0.total_cmp(&b.0)
                    }
                });
                for k in i..end {
                    let p = px_at(o, k);
                    let item = span_buf[k - i];
                    dst[p] = item.1;
                    dst[p + 1] = item.2;
                    dst[p + 2] = item.3;
                }
            }
            i = if end > i { end } else { i + 1 };
        }
    }
}

pub fn apply_rgb_split_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let amount = eff.f64_param("amount", 40.0);
    let ang = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let falloff = clamp01(eff.f64_param("falloff", 0.0) / 100.0);
    let bal = eff.f64_param("balance", 50.0) / 50.0;
    let inv_bal = 2.0 - bal;
    let shift = ((amount / 100.0) * w as f64 * 0.03).max(1.0);
    let nx = ang.cos() * shift;
    let ny = ang.sin() * shift;
    let hx = 0.5 * w as f64;
    let hy = 0.5 * h as f64;
    let inv_max = 1.0 / hx.hypot(hy).max(1.0);

    for y in 0..h {
        for x in 0..w {
            let c = if falloff > 0.0 {
                let rn = (x as f64 - hx).hypot(y as f64 - hy) * inv_max;
                1.0 - falloff + falloff * rn * rn
            } else {
                1.0
            };
            let rx = ((x as f64 + nx * c * bal).round() as isize).clamp(0, w as isize - 1) as usize;
            let ry = ((y as f64 + ny * c * bal).round() as isize).clamp(0, h as isize - 1) as usize;
            let bx = ((x as f64 - nx * c * inv_bal).round() as isize).clamp(0, w as isize - 1) as usize;
            let by = ((y as f64 - ny * c * inv_bal).round() as isize).clamp(0, h as isize - 1) as usize;
            let di = (y * w + x) * 4;
            dst[di] = src[(ry * w + rx) * 4];
            dst[di + 2] = src[(by * w + bx) * 4 + 2];
        }
    }
}

pub fn apply_datamosh_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_block = clamp01(eff.f64_param("block", 22.0) / 100.0);
    let u_displace = clamp01(eff.f64_param("displace", 65.0) / 100.0);
    let u_scatter = clamp01(eff.f64_param("scatter", 22.0) / 100.0);
    let u_smear = clamp01(eff.f64_param("smear", 45.0) / 100.0);
    let u_split = clamp01(eff.f64_param("split", 45.0) / 100.0);
    let u_grain = clamp01(eff.f64_param("grain", 30.0) / 100.0);
    let u_duotone = clamp01(eff.f64_param("duotone", 90.0) / 100.0);
    let u_int = clamp01(eff.f64_param("intensity", 100.0) / 100.0);
    let seed = eff.f64_param("seed", 4.0) * 1.7;

    let pal_hex: [&str; 4] = match eff.str_param("palette", "cyber") {
        "thermal" => ["#0b0618", "#521268", "#e23a2e", "#fff4a8"],
        "neon" => ["#090c14", "#1652a8", "#0de0b5", "#f4ff9c"],
        "mono" => ["#08080a", "#4a4d54", "#a7acb5", "#f6f7f9"],
        _ => ["#100a1e", "#7a2ea8", "#ff6a3d", "#ffe9c7"],
    };
    let mut inks = [[0.0f64; 3]; 4];
    for (k, hx) in pal_hex.iter().enumerate() {
        let c = parse_hex_rgb(hx, [128, 128, 128]);
        inks[k] = [c[0] as f64 / 255.0, c[1] as f64 / 255.0, c[2] as f64 / 255.0];
    }
    let segs = 3usize;
    let duo_grade = |r: f64, g: f64, b: f64| -> [f64; 3] {
        let lum = clamp01(0.299 * r + 0.587 * g + 0.114 * b) * segs as f64;
        let i0 = (lum.floor() as usize).min(segs - 1);
        let t = smoothstep(0.0, 1.0, lum - i0 as f64);
        let dr = mix(inks[i0][0], inks[i0 + 1][0], t);
        let dg = mix(inks[i0][1], inks[i0 + 1][1], t);
        let db = mix(inks[i0][2], inks[i0 + 1][2], t);
        [mix(r, dr, u_duotone), mix(g, dg, u_duotone), mix(b, db, u_duotone)]
    };

    let block_px = mix(18.0, 130.0, u_block);

    for y in 0..h {
        let frag_y = (h - 1 - y) as f64;
        let row = (frag_y / block_px).floor();
        let row_jit = 0.7 + 0.6 * gf_hash11(row * 1.7 + seed);
        let b_w = block_px * 1.25 * row_jit;
        let b_h = block_px;
        for x in 0..w {
            let frag_x = x as f64 + 0.5;
            let cell_x = (frag_x / b_w).floor();
            let r = gf_hash21_xy(cell_x + seed * 3.1, row + seed * 3.1);
            let r2 = gf_hash21_xy(row * 1.7 + seed * 2.3, cell_x * 1.7 + seed * 2.3);
            let torn = r >= 1.0 - u_scatter;

            let sx_sign = if gf_hash11(r * 57.1) < 0.5 { -1.0 } else { 1.0 };
            let sy_sign = if gf_hash11(r * 23.9) < 0.5 { -1.0 } else { 1.0 };
            let off_x = sx_sign * ((gf_hash11(r * 91.7) * (2.0 + u_displace * 12.0)).floor() + 1.0);
            let off_y = sy_sign * (gf_hash11(r * 13.3) * (1.0 + u_displace * 6.0)).floor();

            let mut s_px_x = frag_x + if torn { off_x * b_w } else { 0.0 };
            let mut s_px_y = frag_y + if torn { off_y * b_h } else { 0.0 };

            let q_x = b_w * 0.25;
            let q_y = b_h * 0.25;
            s_px_x = ((s_px_x / q_x).floor() + 0.5) * q_x;
            s_px_y = ((s_px_y / q_y).floor() + 0.5) * q_y;

            if torn && r2 >= 0.62 && u_smear > 0.5 {
                s_px_x = (cell_x + off_x) * b_w + b_w * 0.06;
            }

            let s_u = s_px_x / w as f64;
            let s_v = s_px_y / h as f64;
            let ab = u_split * 0.014 * (0.35 + if torn { 1.0 } else { 0.0 }) + u_split * 0.002;
            let cr = gf_sample_gl_uv(&src, w, h, s_u + ab, s_v)[0] / 255.0;
            let cg = gf_sample_gl_uv(&src, w, h, s_u, s_v)[1] / 255.0;
            let cb = gf_sample_gl_uv(&src, w, h, s_u - ab, s_v)[2] / 255.0;

            let mut out = duo_grade(cr, cg, cb);
            if u_grain > 0.001 {
                let n_val = gf_hash21_xy(x as f64 + fract(seed) * 137.0, frag_y + fract(seed * 0.7) * 79.0);
                let add = (n_val - 0.5) * u_grain * 0.34;
                out[0] += add;
                out[1] += add;
                out[2] += add;
            }

            let di = (y * w + x) * 4;
            dst[di] = clamp_byte(out[0] * u_int * 255.0);
            dst[di + 1] = clamp_byte(out[1] * u_int * 255.0);
            dst[di + 2] = clamp_byte(out[2] * u_int * 255.0);
        }
    }
}

pub fn apply_digital_glitch(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cov = clamp01(eff.f64_param("coverage", 70.0) / 100.0);
    let center = clamp01(eff.f64_param("position", 30.0) / 100.0);
    let dsp = clamp01(eff.f64_param("displace", 55.0) / 100.0);
    let spl = clamp01(eff.f64_param("split", 60.0) / 100.0);
    let u_blocks = clamp01(eff.f64_param("blocks", 55.0) / 100.0);
    let spc = clamp01(eff.f64_param("spectrum", 70.0) / 100.0);
    let nz = clamp01(eff.f64_param("noise", 20.0) / 100.0);
    let u_desat = clamp01(eff.f64_param("desat", 85.0) / 100.0);
    let seed = eff.f64_param("seed", 3.0) * 1.7;

    let cov4 = cov.powi(4);
    let band_h = 0.04 + cov * 0.55 + cov4 * 1.75;
    let full = smoothstep(0.72, 1.0, cov);
    let slice_h = mix(46.0, 7.0, dsp);
    let bw = mix(0.24, 0.05, u_blocks);
    let bh = mix(0.14, 0.032, u_blocks);

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let frag_y = (h - 1 - y) as f64;
        let d_band = (v - center).abs();
        let mut band = 1.0 - smoothstep(band_h * 0.5 - 0.015, band_h * 0.5 + 0.03, d_band);
        let row_n = (v * 90.0).floor();
        let rag = 0.55 + 0.45 * if gf_hash11(row_n * 1.7 + seed) >= 0.25 { 1.0 } else { 0.0 };
        band *= mix(rag, 1.0, full);
        let field = clamp01(band);

        let slice = (frag_y / slice_h).floor();
        let is_active_slice = if gf_hash11(slice * 1.13 + seed * 0.7) >= 0.55 { 1.0 } else { 0.0 };
        let dx = (gf_hash11(slice * 2.31 + seed) - 0.5) * dsp * 0.22 * field * is_active_slice;
        let frozen = if gf_hash11(slice * 3.7 + seed) >= 0.72 { field } else { 0.0 };
        let slice_top_v = (slice * slice_h) / h as f64;
        let base_v = mix(v, slice_top_v, frozen);
        let scan_dark = 1.0 - 0.12 * field * if fract(frag_y * 0.5) >= 0.5 { 1.0 } else { 0.0 };
        let b_cell_y = ((v - center) / bh).floor();

        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let mut gu = u + dx;
            let mut gv = base_v;
            let mut blk_corrupt = false;
            let mut blk_r = 0.0;

            if u_blocks > 0.001 {
                let b_cell_x = (u / bw).floor();
                blk_r = gf_hash21_xy(b_cell_x + seed * 3.37, b_cell_y + seed * 3.37);
                if blk_r >= 1.0 - u_blocks * 0.7 && band >= 0.12 {
                    gu += (gf_hash11(blk_r * 11.3) - 0.5) * 0.3 * u_blocks;
                    gv += (gf_hash11(blk_r * 17.1) - 0.5) * 0.06 * u_blocks;
                    if gf_hash11(blk_r * 5.0) >= 0.45 {
                        blk_corrupt = true;
                    }
                }
            }

            let ab = spl * 0.02 * field + spl * 0.003;
            let cr = gf_sample_gl_uv(&src, w, h, gu + ab, gv)[0] / 255.0;
            let cg = gf_sample_gl_uv(&src, w, h, gu, gv)[1] / 255.0;
            let cb = gf_sample_gl_uv(&src, w, h, gu - ab, gv)[2] / 255.0;

            let lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
            let d_amt = u_desat * (1.0 - field * 0.7);
            let mut col_r = mix(cr, lum, d_amt);
            let mut col_g = mix(cg, lum, d_amt);
            let mut col_b = mix(cb, lum, d_amt);

            if blk_corrupt {
                let rot_swap = gf_hash11(blk_r * 9.0) > 0.5;
                let sw_r = if rot_swap { col_g } else { col_b };
                let sw_g = if rot_swap { col_b } else { col_r };
                let sw_b = if rot_swap { col_r } else { col_g };
                let mut q_r = (sw_r * 5.0).floor() / 5.0 + 0.05;
                let mut q_g = (sw_g * 5.0).floor() / 5.0 + 0.05;
                let mut q_b = (sw_b * 5.0).floor() / 5.0 + 0.05;
                if gf_hash11(blk_r * 4.0) >= 0.68 {
                    let hsv = gf_hsv2rgb(fract(blk_r * 2.3 + seed * 0.11), 0.9, 0.55 + 0.45 * lum);
                    q_r = hsv[0];
                    q_g = hsv[1];
                    q_b = hsv[2];
                }
                col_r = mix(col_r, q_r, 0.85);
                col_g = mix(col_g, q_g, 0.85);
                col_b = mix(col_b, q_b, 0.85);
            }

            if spc > 0.001 && gf_hash11(row_n * 3.1 + seed) >= 0.8 {
                let hsv = gf_hsv2rgb(fract(u * 3.0 + seed * 0.17), 0.85, 1.0);
                let s_mul = 0.5 + 0.5 * lum + 0.3;
                let spec_amt = spc * band;
                col_r = mix(col_r, hsv[0] * s_mul, spec_amt);
                col_g = mix(col_g, hsv[1] * s_mul, spec_amt);
                col_b = mix(col_b, hsv[2] * s_mul, spec_amt);
            }

            if nz > 0.001 {
                let n_val = gf_hash21_xy(x as f64 + fract(seed) * 137.0, frag_y + fract(seed * 0.7) * 79.0);
                let add = (n_val - 0.5) * nz * 0.25 * (0.3 + 0.7 * field);
                col_r += add;
                col_g += add;
                col_b += add;
            }

            let di = (y * w + x) * 4;
            dst[di] = clamp_byte(col_r * scan_dark * 255.0);
            dst[di + 1] = clamp_byte(col_g * scan_dark * 255.0);
            dst[di + 2] = clamp_byte(col_b * scan_dark * 255.0);
        }
    }
}

pub fn apply_fragment_echo(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let offset = (eff.f64_param("offset", 6.0).round() as isize).max(1);
    let copies = (eff.f64_param("copies", 4.0).round() as usize).clamp(2, 8);
    let inv = 1.0 / copies as f64;
    let mut ox = vec![0isize; copies];
    let mut oy = vec![0isize; copies];
    for i in 0..copies {
        let a = (i as f64 / copies as f64) * TAU;
        ox[i] = (a.cos() * offset as f64).round() as isize;
        oy[i] = (a.sin() * offset as f64).round() as isize;
    }
    for y in 0..h {
        for x in 0..w {
            let mut ar = 0.0;
            let mut ag = 0.0;
            let mut ab = 0.0;
            for i in 0..copies {
                let sx = (x as isize - ox[i]).clamp(0, w as isize - 1) as usize;
                let sy = (y as isize - oy[i]).clamp(0, h as isize - 1) as usize;
                let si = (sy * w + sx) * 4;
                ar += src[si] as f64;
                ag += src[si + 1] as f64;
                ab += src[si + 2] as f64;
            }
            let di = (y * w + x) * 4;
            dst[di] = clamp_byte(ar * inv);
            dst[di + 1] = clamp_byte(ag * inv);
            dst[di + 2] = clamp_byte(ab * inv);
        }
    }
}

#[inline]
fn murmur_hash(n: i32) -> f64 {
    let mut t = (n as u32).wrapping_mul(0x9e37_79b1);
    t = (t ^ (t >> 16)).wrapping_mul(0x85eb_ca6b);
    t = (t ^ (t >> 13)).wrapping_mul(0xc2b2_ae35);
    (t ^ (t >> 16)) as f64 / 4_294_967_296.0
}

pub fn apply_diffuse_scatter(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let rad = (eff.f64_param("radius", 4.0).round() as f64).max(1.0);
    let mode = eff.str_param("mode", "normal");

    for y in 0..h {
        for x in 0..w {
            let idx = (y * w + x) as i32;
            let ang = TAU * murmur_hash(idx);
            let dist = murmur_hash(!idx) * rad;
            let sx = (x as isize + (ang.cos() * dist).round() as isize).clamp(0, w as isize - 1) as usize;
            let sy = (y as isize + (ang.sin() * dist).round() as isize).clamp(0, h as isize - 1) as usize;
            let r_idx = (idx as usize) * 4;
            let s_idx = (sy * w + sx) * 4;
            let mut pick = s_idx;
            if mode != "normal" {
                let l_cur = 0.299 * src[r_idx] as f64 + 0.587 * src[r_idx + 1] as f64 + 0.114 * src[r_idx + 2] as f64;
                let l_new = 0.299 * src[s_idx] as f64 + 0.587 * src[s_idx + 1] as f64 + 0.114 * src[s_idx + 2] as f64;
                let cond = if mode == "lighten" { l_new > l_cur } else { l_new < l_cur };
                if !cond {
                    pick = r_idx;
                }
            }
            dst[r_idx] = src[pick];
            dst[r_idx + 1] = src[pick + 1];
            dst[r_idx + 2] = src[pick + 2];
        }
    }
}
