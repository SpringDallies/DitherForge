use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// 10. Honeycomb Screen (SPEC.md ShaderFX hexhalftone)
// ============================================================================
pub fn apply_hex_halftone(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell = (eff.f32_param("dotSize", 13.0) as f64).clamp(3.0, 40.0);
    let a_rad = (eff.f32_param("angle", 0.0) as f64 * PI) / 180.0;
    let color_mix = clamp01(eff.f32_param("colorMix", 0.0) as f64);
    let paper_tone = clamp01(eff.f32_param("paperTone", 0.45) as f64);
    let shape = clamp01(eff.f32_param("dotShape", 0.0) as f64);

    let cos_a = a_rad.cos();
    let sin_a = a_rad.sin();
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;
    let half_w = w as f64 * 0.5;
    let half_h = h as f64 * 0.5;
    let rx_lat = 1.0;
    let ry_lat = 1.7320508;
    let hx = rx_lat * 0.5;
    let hy = ry_lat * 0.5;
    let aa = 1.2 / cell;
    let seam = (0.75f64.max(cell * 0.045)) / cell;

    let p0_r = mix(0.9, 0.62, paper_tone);
    let p0_g = mix(0.87, 0.57, paper_tone);
    let p0_b = mix(0.8, 0.49, paper_tone);

    let gl_mod = |val: f64, period: f64| -> f64 { val - period * (val / period).floor() };

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let pc_y = y as f64 + 0.5 - half_h;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let pc_x = (x as f64 + 0.5 - half_w) / cell;
            let py_cell = pc_y / cell;

            let px = cos_a * pc_x - sin_a * py_cell;
            let py = sin_a * pc_x + cos_a * py_cell;

            let ga_x = gl_mod(px, rx_lat) - hx;
            let ga_y = gl_mod(py, ry_lat) - hy;
            let gb_x = gl_mod(px - hx, rx_lat) - hx;
            let gb_y = gl_mod(py - hy, ry_lat) - hy;

            let use_a = ga_x * ga_x + ga_y * ga_y < gb_x * gb_x + gb_y * gb_y;
            let gx = if use_a { ga_x } else { gb_x };
            let gy = if use_a { ga_y } else { gb_y };

            let cen_x = px - gx;
            let cen_y = py - gy;
            let rot_cen_x = cos_a * cen_x + sin_a * cen_y;
            let rot_cen_y = -sin_a * cen_x + cos_a * cen_y;

            let cuv_x = (rot_cen_x * cell + half_w) * inv_w;
            let cuv_y = (rot_cen_y * cell + half_h) * inv_h;
            let sampled_rgb = gf_sample_bilinear_uv(&src, w, h, cuv_x, cuv_y);

            let c_r = sampled_rgb[0] / 255.0;
            let c_g = sampled_rgb[1] / 255.0;
            let c_b = sampled_rgb[2] / 255.0;
            let lum_c = 0.299 * c_r + 0.587 * c_g + 0.114 * c_b;
            let mut ink = 1.0 - lum_c;
            ink = clamp01((ink - 0.5) * 1.4 + 0.5);

            let rad = ink.sqrt() * 0.62;
            let g_len = gx.hypot(gy);
            let mut dotm = 1.0 - smoothstep(rad - aa, rad + aa, g_len);

            if shape > 0.0 {
                let ax = gx.abs();
                let ay = gy.abs();
                let hexd = ax.max(ax * 0.5 + ay * 0.8660254);
                let apo = (rad * 0.9523).min(0.5 - seam);
                let sd = mix(g_len - rad, hexd - apo, shape);
                dotm = 1.0 - smoothstep(-aa, aa, sd);
            }

            let tooth = (gf_paper_tooth(u * w as f64, v * h as f64) - 0.5) * 0.06;
            let paper_r = p0_r + tooth;
            let paper_g = p0_g + tooth;
            let paper_b = p0_b + tooth;

            let ink_r = mix(0.12, c_r * 0.85, color_mix);
            let ink_g = mix(0.11, c_g * 0.85, color_mix);
            let ink_b = mix(0.1, c_b * 0.85, color_mix);

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(mix(paper_r, ink_r, dotm) * 255.0);
            dst[idx + 1] = clamp_byte(mix(paper_g, ink_g, dotm) * 255.0);
            dst[idx + 2] = clamp_byte(mix(paper_b, ink_b, dotm) * 255.0);
        }
    }
}

// ============================================================================
// 11. Crumpled Print (SPEC.md ShaderFX paperstock)
// ============================================================================
#[inline]
fn ps_tear(t: f64, k: f64, seed: f64) -> f64 {
    k * (12.0 + 48.0 * gf_fbm(t / 150.0, seed * 7.1))
        + k * 9.0 * (gf_vnoise(t / 11.0, seed * 3.3) - 0.5)
        + k * 2.5 * (gf_vnoise(t / 2.5, seed * 5.7) - 0.5)
}

fn ps_torn(x: f64, y: f64, w: f64, h: f64, k: f64) -> [f64; 4] {
    let d_l = x - ps_tear(y, k, 1.0);
    let d_r = w - x - ps_tear(y, k, 2.0);
    let d_t = y - ps_tear(x, k, 3.0);
    let d_b = h - y - ps_tear(x, k, 4.0);
    let d = d_l.min(d_r).min(d_t.min(d_b));
    let taa = 0.7;
    let lip_w = (1.5 + 7.0 * gf_vnoise(x / 23.0 + 8.0, y / 23.0 + 8.0)) * smoothstep(0.0, 0.3, k);
    let inner = d - lip_w + (gf_vnoise(x * 0.7, y * 0.7) - 0.5) * 2.0;
    let sheet = smoothstep(-taa, taa, d);
    let fuzz = smoothstep(0.62, 0.78, gf_vnoise(x * 0.9 + 3.0, y * 0.9 + 3.0))
        * smoothstep(-4.0, 0.0, d);
    let core_n = (gf_vnoise(x * 1.3, y * 1.3) - 0.5) * 0.06;
    let core_r = 0.95 - core_n;
    let core_g = 0.94 - core_n;
    let core_b = 0.9 - core_n;
    let g_mul = (0.9 + 0.2 * gf_vnoise(x * 0.4, y * 0.4))
        * mix(0.45, 1.0, smoothstep(0.0, 22.0, -d));
    let ground_r = 0.05 * g_mul;
    let ground_g = 0.048 * g_mul;
    let ground_b = 0.045 * g_mul;
    let a1 = 1.0 - smoothstep(-taa, taa, inner);
    let a2 = 1.0 - sheet.max(fuzz * 0.85);
    let cov = 1.0 - (1.0 - a1) * (1.0 - a2);
    let denom = cov.max(1e-4);
    [
        (core_r * a1 * (1.0 - a2) + ground_r * a2) / denom,
        (core_g * a1 * (1.0 - a2) + ground_g * a2) / denom,
        (core_b * a1 * (1.0 - a2) + ground_b * a2) / denom,
        cov,
    ]
}

pub fn apply_crumpled_paper(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let intensity = clamp01(eff.f32_param("intensity", 0.8) as f64);
    let crumple = (eff.f32_param("crumple", 0.95) as f64).clamp(0.0, 2.0);
    let scale = (eff.f32_param("creaseScale", 5.0) as f64).clamp(1.0, 10.0);
    let flatness = (eff.f32_param("flatness", 7.0) as f64).clamp(1.0, 60.0);
    let fiber = clamp01(eff.f32_param("fiber", 0.44) as f64);
    let tear = clamp01(eff.f32_param("tear", 0.0) as f64);
    if intensity <= 0.001 && tear <= 0.001 {
        return;
    }

    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let aspect = w as f64 / h.max(1) as f64;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;

    let la = 0.18 * TAU;
    let l_raw_z = mix(0.2, 2.5, 0.52);
    let l_len = (la.cos().hypot(la.sin())).hypot(l_raw_z);
    let lx = la.cos() / l_len;
    let ly = la.sin() / l_len;
    let lz = l_raw_z / l_len;

    let eps = 0.004 * scale * 10.0;
    let norm_scale = 60.0 / flatness;
    let disp_scale = 0.0016;
    let fiber_scale: f64 = 1.7;
    let fib_boost = (1.0 + 1.5 * (fiber - 0.44).max(0.0)) * (fiber_scale / 1.7).sqrt();

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let px = u * aspect * scale;
            let py = v * scale;

            let h0 = gf_fbm(px, py) + gf_fbm(px * 2.7 + 5.0, py * 2.7 + 5.0) * 0.35;
            let hx = gf_fbm(px + eps, py) + gf_fbm((px + eps) * 2.7 + 5.0, py * 2.7 + 5.0) * 0.35;
            let hy = gf_fbm(px, py + eps) + gf_fbm(px * 2.7 + 5.0, (py + eps) * 2.7 + 5.0) * 0.35;

            let nx0 = (h0 - hx) * norm_scale;
            let ny0 = (h0 - hy) * norm_scale;
            let n_len = (nx0.hypot(ny0)).hypot(1.0);
            let nx = nx0 / n_len;
            let ny = ny0 / n_len;
            let nz = 1.0 / n_len;

            let shade = (nx * lx + ny * ly + nz * lz) / lz;
            let su = u + nx * disp_scale;
            let sv = v + ny * disp_scale;

            let tmp_rgb = gf_sample_bilinear_uv(&src, w, h, su, sv);
            let mut c_r = (tmp_rgb[0] / 255.0) * 0.86 + 0.015;
            let mut c_g = (tmp_rgb[1] / 255.0) * 0.86 + 0.015;
            let mut c_b = (tmp_rgb[2] / 255.0) * 0.86 + 0.015;

            let crease_mult = 1.0 + (shade - 1.0).clamp(-1.0, 1.0) * 0.07 * crumple * intensity;
            c_r *= crease_mult;
            c_g *= crease_mult;
            c_b *= crease_mult;

            let fib = gf_vnoise((x as f64 * 0.6) / fiber_scale, (y as f64 * 0.08) / fiber_scale)
                * gf_vnoise((x as f64 * 0.08) / fiber_scale, (y as f64 * 0.6) / fiber_scale);
            let fib_term = (fib - 0.25) * 0.12 * fiber * intensity * fib_boost;
            let grain_term = (gf_hash12(x as f64, y as f64) - 0.5) * 0.42 * 0.26 * intensity;

            c_r += fib_term + grain_term;
            c_g += fib_term + grain_term;
            c_b += fib_term + grain_term;

            if tear > 0.0 {
                let [t_r, t_g, t_b, t_a] = ps_torn(x as f64, y as f64, w as f64, h as f64, tear);
                c_r = mix(c_r, t_r, t_a);
                c_g = mix(c_g, t_g, t_a);
                c_b = mix(c_b, t_b, t_a);
            }

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(c_r * 255.0);
            dst[idx + 1] = clamp_byte(c_g * 255.0);
            dst[idx + 2] = clamp_byte(c_b * 255.0);
        }
    }
}

// ============================================================================
// 12. Cyanotype Print (SPEC.md ShaderFX cyanotype)
// ============================================================================
pub fn apply_cyanotype_print(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let exposure = (eff.f32_param("exposure", 1.0) as f64).clamp(0.2, 2.0);
    let blue = clamp01(eff.f32_param("blue", 0.65) as f64);
    let age = clamp01(eff.f32_param("age", 0.5) as f64);
    let paper_amt = clamp01(eff.f32_param("paper", 0.3) as f64);
    let bleed = clamp01(eff.f32_param("bleed", 0.25) as f64);
    let brush = clamp01(eff.f32_param("brush", 0.0) as f64);
    let rinse = clamp01(eff.f32_param("rinse", 0.0) as f64);

    let pr_scale = mix(1.55, 0.75, blue) / 1.03;
    let pr_off = 1.0 - blue;
    let mut pr_r = 0.06 * pr_off;
    let mut pr_g = 0.105 * pr_scale + 0.07 * pr_off;
    let mut pr_b = 0.303 * pr_scale + 0.06 * pr_off;

    let paper_r = mix(0.965, 0.925, age);
    let paper_g = mix(0.955, 0.9, age);
    let paper_b = mix(0.89, 0.77, age);
    let age_warm = (age - 0.5).max(0.0);
    pr_r = mix(pr_r, pr_r + 0.05, age_warm);
    pr_g = mix(pr_g, pr_g + 0.05, age_warm);
    pr_b = mix(pr_b, pr_b + 0.02, age_warm);

    let aspect = w as f64 / h.max(1) as f64;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;

    for y in 0..h {
        let v = (y as f64 + 0.5) * inv_h;
        let row = y * w;
        for x in 0..w {
            let u = (x as f64 + 0.5) * inv_w;
            let idx = (row + x) * 4;
            let mut c_r = src[idx] as f64 / 255.0;
            let mut c_g = src[idx + 1] as f64 / 255.0;
            let mut c_b = src[idx + 2] as f64 / 255.0;

            if bleed > 0.001 {
                let blur_rgb = gf_disc_blur_uv(&src, w, h, u, v, 2.5);
                c_r = mix(c_r, blur_rgb[0], bleed);
                c_g = mix(c_g, blur_rgb[1], bleed);
                c_b = mix(c_b, blur_rgb[2], bleed);
            }

            let l = (0.299 * c_r + 0.587 * c_g + 0.114 * c_b).max(0.0).powf(exposure);
            let mut d = 1.0 - smoothstep(0.22, 0.64, l);

            if rinse > 0.0 {
                let runs = gf_vnoise(x as f64 / 70.0, y as f64 / 900.0) * 0.6
                    + gf_vnoise(x as f64 / 23.0 + 5.0, y as f64 / 420.0) * 0.28
                    + gf_vnoise(x as f64 / 7.0 + 9.0, y as f64 / 180.0) * 0.12;
                let start = gf_vnoise(x as f64 / 90.0, 7.0) * 0.75 * h as f64;
                let streak = smoothstep(0.52, 0.7, runs) * smoothstep(start, start + 160.0, y as f64);
                let mid = smoothstep(0.0, 0.3, d) * (1.0 - 0.45 * smoothstep(0.55, 1.0, d));
                let tide = streak * (1.0 - streak) * 4.0;
                d *= 1.0 - rinse * (0.7 * streak - 0.12 * tide) * mid;
            }

            let mut col_r = mix(paper_r, pr_r, d);
            let mut col_g = mix(paper_g, pr_g, d);
            let mut col_b = mix(paper_b, pr_b, d);

            let tooth = gf_paper_tooth(x as f64, y as f64) - 0.5;
            let tooth_gain = tooth * paper_amt * mix(0.05, 0.2, d);
            col_r += tooth_gain;
            col_g += tooth_gain;
            col_b += tooth_gain;

            let coat = 0.9 + 0.2 * gf_fbm(u * aspect * 3.0, v * 3.0);
            let coat_blend = paper_amt * d;
            col_r = mix(col_r, col_r * coat, coat_blend);
            col_g = mix(col_g, col_g * coat, coat_blend);
            col_b = mix(col_b, col_b * coat, coat_blend);

            if brush > 0.0 {
                let qx = u.min(1.0 - u);
                let qy = v.min(1.0 - v);
                let m = (qx * aspect).min(qy);
                let rag = gf_fbm(u * aspect * 6.0, v * 30.0) * 0.06
                    + gf_fbm(u * aspect * 40.0, v * 40.0) * 0.02;
                let inside = smoothstep(0.0, 0.01, m - brush * 0.12 + rag * brush);
                col_r = mix(paper_r + tooth * 0.04, col_r, inside);
                col_g = mix(paper_g + tooth * 0.04, col_g, inside);
                col_b = mix(paper_b + tooth * 0.04, col_b, inside);
            }

            dst[idx] = clamp_byte(col_r * 255.0);
            dst[idx + 1] = clamp_byte(col_g * 255.0);
            dst[idx + 2] = clamp_byte(col_b * 255.0);
        }
    }
}

// ============================================================================
// 13. Emboss Relief (1w_w6bk2u9ijc.js renderEmboss)
// ============================================================================
pub fn apply_emboss_relief(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let depth = eff.f32_param("depth", 60.0) as f64 / 100.0;
    let angle_rad = (eff.f32_param("angle", -45.0) as f64 * PI) / 180.0;
    let shine = eff.f32_param("shine", 45.0) as f64 / 100.0;
    let step_t = (eff.f32_param("detail", 1.0).round() as usize).clamp(1, 6);
    let is_source = eff.str_param("colorMode", "metal") == "source";
    let tint = eff.hex_param("tint", [201, 205, 214]);
    let tr = tint[0] as f64;
    let tg = tint[1] as f64;
    let tb = tint[2] as f64;

    let bx = angle_rad.cos();
    let by = angle_rad.sin();
    let l_den = bx.hypot(by).hypot(0.6);
    let l_den = if l_den == 0.0 { 1.0 } else { l_den };
    let lx = bx / l_den;
    let ly = by / l_den;
    let lz = 0.6 / l_den;
    let k = 1.0 / (1.0 + 7.0 * depth);

    let total = w * h;
    let mut lums = vec![0.0f64; total];
    for i in 0..total {
        let p = i * 4;
        lums[i] = luma255(src[p] as f64, src[p + 1] as f64, src[p + 2] as f64) / 255.0;
    }

    for y in 0..h {
        let y_prev = y.saturating_sub(step_t);
        let y_next = (y + step_t).min(h - 1);
        let row = y * w;
        for x in 0..w {
            let f = row + x;
            let x_prev = x.saturating_sub(step_t);
            let x_next = (x + step_t).min(w - 1);
            let gx = (lums[row + x_next] - lums[row + x_prev]) / step_t as f64;
            let gy = (lums[y_next * w + x] - lums[y_prev * w + x]) / step_t as f64;
            let norm_raw = gx.hypot(gy).hypot(k);
            let norm = if norm_raw == 0.0 { 1.0 } else { norm_raw };
            let ndotl = (gx / norm) * lx + (gy / norm) * ly + (k / norm) * lz;
            let shade = (0.5 + 0.9 * ndotl).clamp(0.0, 1.0);
            let spec = if ndotl > 0.0 {
                ndotl.powf(14.0) * shine * 255.0
            } else {
                0.0
            };
            let idx = f * 4;
            if is_source {
                dst[idx] = clamp_byte(src[idx] as f64 * shade * 1.5 + spec);
                dst[idx + 1] = clamp_byte(src[idx + 1] as f64 * shade * 1.5 + spec);
                dst[idx + 2] = clamp_byte(src[idx + 2] as f64 * shade * 1.5 + spec);
            } else {
                dst[idx] = clamp_byte(tr * shade + spec);
                dst[idx + 1] = clamp_byte(tg * shade + spec);
                dst[idx + 2] = clamp_byte(tb * shade + spec);
            }
        }
    }
}


use super::raster::*;

pub fn apply_comic(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let levels = eff.f64_param("levels", 5.0).round().clamp(2.0, 8.0);
    let ink_amt = clamp01(eff.f64_param("ink", 90.0) / 100.0);
    let edge_sens = clamp01(eff.f64_param("threshold", 45.0) / 100.0);
    let thick = (eff.f64_param("thickness", 1.0).round() as isize).clamp(1, 3);
    let smooth_amt = clamp01(eff.f64_param("smooth", 40.0) / 100.0);

    let mut src = image.as_raw().to_vec();
    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64);
    }
    let blur_r = (3.0 * smooth_amt).round() as isize;
    if blur_r > 0 {
        gf_box_blur_rgba(&mut src, w, h, blur_r);
    }

    let thresh = 20.0 + 420.0 * edge_sens;
    let mut edges = vec![0u8; n];
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let gx = -lum[i - w - 1] - 2.0 * lum[i - 1] - lum[i + w - 1]
                + lum[i - w + 1] + 2.0 * lum[i + 1] + lum[i + w + 1];
            let gy = -lum[i - w - 1] - 2.0 * lum[i - w] - lum[i - w + 1]
                + lum[i + w - 1] + 2.0 * lum[i + w] + lum[i + w + 1];
            if gx.hypot(gy) > thresh {
                edges[i] = 1;
            }
        }
    }

    if thick > 1 {
        let mut dilated = edges.clone();
        let pad = thick - 1;
        for y in 0..h {
            for x in 0..w {
                if edges[y * w + x] == 0 {
                    continue;
                }
                for dy in -pad..=pad {
                    let yy = y as isize + dy;
                    if yy < 0 || yy >= h as isize {
                        continue;
                    }
                    for dx in -pad..=pad {
                        let xx = x as isize + dx;
                        if xx >= 0 && xx < w as isize {
                            dilated[(yy as usize) * w + (xx as usize)] = 1;
                        }
                    }
                }
            }
        }
        edges = dilated;
    }

    let q_step = 255.0 / (levels - 1.0);
    let edge_darken = 1.0 - ink_amt;
    let dst = image.as_mut();
    for i in 0..n {
        let idx = i << 2;
        let mut r = (src[idx] as f64 / q_step).round() * q_step;
        let mut g = (src[idx + 1] as f64 / q_step).round() * q_step;
        let mut b = (src[idx + 2] as f64 / q_step).round() * q_step;
        if edges[i] != 0 {
            r *= edge_darken;
            g *= edge_darken;
            b *= edge_darken;
        }
        dst[idx] = clamp_byte(r);
        dst[idx + 1] = clamp_byte(g);
        dst[idx + 2] = clamp_byte(b);
    }
}

pub fn apply_crosshatch(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let f = ((w as f64 / 900.0) * (4.0 + clamp01(eff.f64_param("scale", 50.0) / 100.0) * 24.0))
        .round()
        .max(5.0) as usize;
    let [ir, ig, ib] = parse_hex_rgb(eff.str_param("inkColor", "#172044"), [23, 32, 68]);
    let [pr, pg, pb] = parse_hex_rgb(eff.str_param("paperColor", "#f2efe7"), [242, 239, 231]);
    let lw = ((f as f64 / 8.0) * eff.f64_param("weight", 1.0).max(0.2)).max(0.5);
    let off = ((eff.f64_param("darkness", 50.0) - 50.0) / 50.0) * 60.0;
    let t3 = 85.0 + off;
    let t2 = 160.0 + off;
    let ang = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let ca = ang.cos();
    let sa = ang.sin();

    for i in 0..n {
        let idx = i << 2;
        dst[idx] = pr;
        dst[idx + 1] = pg;
        dst[idx + 2] = pb;
    }

    let mut cy = 0usize;
    while cy < h {
        let sy = cy.min(h - 1);
        let mut cx = 0usize;
        while cx < w {
            let sx = cx.min(w - 1);
            let s_idx = (sy * w + sx) << 2;
            let lum = luma255(src[s_idx] as f64, src[s_idx + 1] as f64, src[s_idx + 2] as f64);
            let strokes = if lum < t3 { 3 } else if lum < t2 { 2 } else { 1 };
            let mx = cx as f64 + f as f64 * 0.5;
            let my = cy as f64 + f as f64 * 0.5;

            let rot_seg = |dst_buf: &mut [u8], x0: f64, y0: f64, x1: f64, y1: f64| {
                let dx0 = x0 - mx;
                let dy0 = y0 - my;
                let dx1 = x1 - mx;
                let dy1 = y1 - my;
                draw_capsule_line(
                    dst_buf,
                    w,
                    h,
                    mx + dx0 * ca - dy0 * sa,
                    my + dx0 * sa + dy0 * ca,
                    mx + dx1 * ca - dy1 * sa,
                    my + dx1 * sa + dy1 * ca,
                    lw,
                    ir as f64,
                    ig as f64,
                    ib as f64,
                    1.0,
                );
            };

            for k in 0..strokes {
                let dy = 2.0 * k as f64;
                rot_seg(dst, cx as f64, cy as f64 + dy, (cx + f) as f64, (cy + f) as f64 + dy);
                if strokes == 3 {
                    rot_seg(dst, (cx + f) as f64, cy as f64 + dy, cx as f64, (cy + f) as f64 + dy);
                }
            }
            cx += f;
        }
        cy += f;
    }
}

pub fn apply_engraving(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let s = (eff.f64_param("spacing", 6.0).round()).max(2.0);
    let u = (eff.f64_param("wave", 30.0) / 100.0) * 1.2;
    let m = (eff.f64_param("relief", 40.0) / 100.0) * 2.0;
    let c = 1.0 + (eff.f64_param("contrast", 45.0) / 100.0) * 3.0;
    let (ink, paper): ([f64; 3], [f64; 3]) = match eff.str_param("colorScheme", "ink") {
        "mono" => ([15.0, 15.0, 15.0], [248.0, 248.0, 248.0]),
        "blueprint" => ([224.0, 231.0, 245.0], [16.0, 32.0, 66.0]),
        "currency" => ([18.0, 58.0, 42.0], [233.0, 226.0, 205.0]),
        _ => ([22.0, 19.0, 15.0], [239.0, 230.0, 210.0]),
    };

    let freq4 = (TAU * 4.0) / w as f64;
    let freq9 = (TAU * 9.0) / w as f64;
    let aa = 0.8 / s;
    let mut sin4 = vec![0.0f64; w];
    let mut sin9 = vec![0.0f64; w];
    let mut cos9 = vec![0.0f64; w];
    for x in 0..w {
        let xf = x as f64;
        sin4[x] = (xf * freq4).sin();
        sin9[x] = (xf * freq9).sin();
        cos9[x] = (xf * freq9).cos();
    }

    let dst = image.as_mut();
    for y in 0..h {
        let yf = y as f64;
        let cy = (0.02 * yf).cos();
        let sy = (0.02 * yf).sin();
        let row = yf / s;
        for x in 0..w {
            let idx = (y * w + x) << 2;
            let lum = luma01(dst[idx], dst[idx + 1], dst[idx + 2]);
            let inv_lum = 1.0 - lum;
            let phase = row + u * (sin4[x] + 0.5 * (sin9[x] * cy + cos9[x] * sy)) + m * (lum - 0.5);
            let d = clamp01((inv_lum - 0.5) * c + 0.5);
            let width = 0.05 + 0.95 * d;
            let mask = clamp01((0.5 * width - (phase - phase.floor() - 0.5).abs()) / aa + 0.5);
            dst[idx] = clamp_byte(paper[0] + (ink[0] - paper[0]) * mask);
            dst[idx + 1] = clamp_byte(paper[1] + (ink[1] - paper[1]) * mask);
            dst[idx + 2] = clamp_byte(paper[2] + (ink[2] - paper[2]) * mask);
        }
    }
}

pub fn apply_mezzotint(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let kind = eff.str_param("patternType", "grain");
    let density = clamp01(eff.f64_param("density", 55.0) / 100.0);
    let contrast = clamp01(eff.f64_param("contrast", 75.0) / 100.0);
    let color_mode = eff.str_param("colorMode", "mono");
    let dens_shift = (density - 0.5) * 0.6;
    let hsh = |v: f64| -> f64 { fract(43758.5453 * (127.1 * v).sin()) };
    let dst = image.as_mut();

    for y in 0..h {
        for x in 0..w {
            let idx = (y * w + x) << 2;
            let r = dst[idx] as f64;
            let g = dst[idx + 1] as f64;
            let b = dst[idx + 2] as f64;
            let lum = luma01(dst[idx], dst[idx + 1], dst[idx + 2]);

            let n_val = match kind {
                "dots" => hsh(((y >> 1) as f64) * 263.1 + ((x >> 1) as f64) * 71.7 + 1.3),
                "coarse" => hsh(((y >> 2) as f64) * 263.1 + ((x >> 2) as f64) * 71.7 + 2.7),
                "lines" => hsh(131.7 * y as f64 + ((x / 6) as f64) * 57.3 + 3.1),
                "strokes" => hsh(131.7 * y as f64 + ((x / 24) as f64) * 57.3 + 4.3),
                _ => hsh(0.15 * idx as f64 + 0.5),
            };
            let thr = n_val + dens_shift;
            let a = if lum > thr { 1.0 } else { 0.0 } * contrast + lum * (1.0 - contrast);

            if color_mode == "source" {
                dst[idx] = clamp_byte(r * a);
                dst[idx + 1] = clamp_byte(g * a);
                dst[idx + 2] = clamp_byte(b * a);
            } else if color_mode == "saturated" {
                let l255 = 255.0 * lum;
                dst[idx] = clamp_byte(clamp_byte(l255 + (r - l255) * 1.9) as f64 * a);
                dst[idx + 1] = clamp_byte(clamp_byte(l255 + (g - l255) * 1.9) as f64 * a);
                dst[idx + 2] = clamp_byte(clamp_byte(l255 + (b - l255) * 1.9) as f64 * a);
            } else {
                let v = clamp_byte(255.0 * a);
                dst[idx] = v;
                dst[idx + 1] = v;
                dst[idx + 2] = v;
            }
        }
    }
}

pub fn apply_sketch(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let f = (eff.f64_param("scale", 3.0).round() as isize).clamp(1, 10);
    let d = ((1.6 * f as f64).round() as isize).max(f + 1);
    let tau = (eff.f64_param("tau", 97.0) / 100.0).clamp(0.5, 1.0);
    let phi = eff.f64_param("phi", 15.0).clamp(1.0, 60.0);
    let eps = (eff.f64_param("threshold", 50.0) / 100.0 - 0.5) * 0.2;
    let shading = clamp01(eff.f64_param("shading", 55.0) / 100.0);

    let dst = image.as_mut();
    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma01(dst[idx], dst[idx + 1], dst[idx + 2]);
    }
    let mut b1 = lum.clone();
    let mut b2 = lum.clone();
    gf_box_blur_float(&mut b1, w, h, f);
    gf_box_blur_float(&mut b2, w, h, d);

    for i in 0..n {
        let dog = b1[i] - tau * b2[i];
        let edge = if dog >= eps { 1.0 } else { clamp01(1.0 + (phi * (dog - eps)).tanh()) };
        let shade = 1.0 - shading * (1.0 - (0.2 + 0.8 * lum[i]));
        let v = clamp_byte(edge * shade * 255.0);
        let idx = i << 2;
        dst[idx] = v;
        dst[idx + 1] = v;
        dst[idx + 2] = v;
    }
}

pub fn apply_ukiyoe(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let pal_hex: [&str; 6] = match eff.str_param("palette", "ukiyoBlue") {
        "sunsetMountain" => ["#2B1A2E", "#7A1F3D", "#C1443B", "#E87A3E", "#F2B25C", "#F6E7C8"],
        "sakura" => ["#3B2B3A", "#8C4A6B", "#C97A9A", "#E9A9C0", "#F6D0DE", "#FBEFF2"],
        "nightPrint" => ["#0A0E1A", "#141E3C", "#243B6B", "#3E6DA6", "#8FB2D9", "#D8E3F0"],
        _ => ["#111111", "#16324F", "#3D6E8A", "#E85D45", "#F2C6A0", "#EFE4D0"],
    };
    #[derive(Clone, Copy)]
    struct UkPal {
        r: f64,
        g: f64,
        b: f64,
        l: f64,
        cr: f64,
        cb: f64,
    }
    let mut pal = [UkPal { r: 0.0, g: 0.0, b: 0.0, l: 0.0, cr: 0.0, cb: 0.0 }; 6];
    for (k, hx) in pal_hex.iter().enumerate() {
        let [r, g, b] = parse_hex_rgb(hx, [17, 17, 17]);
        let r0 = r as f64 / 255.0;
        let g0 = g as f64 / 255.0;
        let b0 = b as f64 / 255.0;
        let l = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        pal[k] = UkPal { r: r0, g: g0, b: b0, l, cr: r0 - l, cb: b0 - l };
    }
    let ink_col = pal[0];

    let color_steps = eff.f64_param("colorSteps", 6.0).clamp(2.0, 12.0);
    let u_ink = clamp01(eff.f64_param("inkStrength", 60.0) / 100.0);
    let u_edge = clamp01(eff.f64_param("edgeThickness", 45.0) / 100.0);
    let u_grad = clamp01(eff.f64_param("gradient", 55.0) / 100.0);
    let u_paper = clamp01(eff.f64_param("paperGrain", 50.0) / 100.0);
    let u_halftone = clamp01(eff.f64_param("halftone", 35.0) / 100.0);
    let u_bleed = clamp01(eff.f64_param("inkBleed", 40.0) / 100.0);
    let u_offset = clamp01(eff.f64_param("printOffset", 30.0) / 100.0);
    let u_tex_scale = clamp01(eff.f64_param("texScale", 50.0) / 100.0);

    let uk_hash = |px: f64, py: f64| -> f64 {
        let mut qx = fract(px * 123.34);
        let mut qy = fract(py * 345.45);
        let d = qx * (qx + 34.345) + qy * (qy + 34.345);
        qx += d;
        qy += d;
        fract(qx * qy)
    };
    let uk_vnoise = |px: f64, py: f64| -> f64 {
        let ix = px.floor();
        let iy = py.floor();
        let fx = px - ix;
        let fy = py - iy;
        let ux = fx * fx * (3.0 - 2.0 * fx);
        let uy = fy * fy * (3.0 - 2.0 * fy);
        let a = uk_hash(ix, iy);
        let b = uk_hash(ix + 1.0, iy);
        let c = uk_hash(ix, iy + 1.0);
        let d = uk_hash(ix + 1.0, iy + 1.0);
        mix(mix(a, b, ux), mix(c, d, ux), uy)
    };
    let uk_fbm = |mut x: f64, mut y: f64| -> f64 {
        let mut v = 0.0;
        let mut a = 0.5;
        for _ in 0..4 {
            v += a * uk_vnoise(x, y);
            x *= 2.03;
            y *= 2.03;
            a *= 0.5;
        }
        v
    };

    let sample_src01 = |uvx: f64, uvy: f64| -> [f64; 3] {
        let sx = clamp01(uvx) * (w - 1) as f64;
        let sy = clamp01(1.0 - uvy) * (h - 1) as f64;
        let x0 = sx.floor() as usize;
        let y0 = sy.floor() as usize;
        let x1 = (x0 + 1).min(w - 1);
        let y1 = (y0 + 1).min(h - 1);
        let fx = sx - x0 as f64;
        let fy = sy - y0 as f64;
        let i00 = (y0 * w + x0) << 2;
        let i10 = (y0 * w + x1) << 2;
        let i01 = (y1 * w + x0) << 2;
        let i11 = (y1 * w + x1) << 2;
        let w00 = (1.0 - fx) * (1.0 - fy);
        let w10 = fx * (1.0 - fy);
        let w01 = (1.0 - fx) * fy;
        let w11 = fx * fy;
        [
            (src[i00] as f64 * w00 + src[i10] as f64 * w10 + src[i01] as f64 * w01 + src[i11] as f64 * w11) / 255.0,
            (src[i00 + 1] as f64 * w00 + src[i10 + 1] as f64 * w10 + src[i01 + 1] as f64 * w01 + src[i11 + 1] as f64 * w11) / 255.0,
            (src[i00 + 2] as f64 * w00 + src[i10 + 2] as f64 * w10 + src[i01 + 2] as f64 * w01 + src[i11 + 2] as f64 * w11) / 255.0,
        ]
    };
    let sample_luma = |uvx: f64, uvy: f64| -> f64 {
        let c = sample_src01(uvx, uvy);
        0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
    };
    let sobel_mag = |uvx: f64, uvy: f64, ex: f64, ey: f64| -> f64 {
        let tl = sample_luma(uvx - ex, uvy + ey);
        let tc = sample_luma(uvx, uvy + ey);
        let tr = sample_luma(uvx + ex, uvy + ey);
        let ml = sample_luma(uvx - ex, uvy);
        let mr = sample_luma(uvx + ex, uvy);
        let bl = sample_luma(uvx - ex, uvy - ey);
        let bc = sample_luma(uvx, uvy - ey);
        let br = sample_luma(uvx + ex, uvy - ey);
        let gx = tr + 2.0 * mr + br - (tl + 2.0 * ml + bl);
        let gy = tl + 2.0 * tc + tr - (bl + 2.0 * bc + br);
        gx.hypot(gy)
    };
    let map_palette = |cr: f64, cg: f64, cb: f64| -> (usize, UkPal) {
        let l = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        let c_r = cr - l;
        let c_b = cb - l;
        let mut best = 1e9;
        let mut best_idx = 0usize;
        for (i, q) in pal.iter().enumerate() {
            let dl = l - q.l;
            let dr = c_r - q.cr;
            let db = c_b - q.cb;
            let d = 3.0 * dl * dl + dr * dr + db * db;
            if d < best {
                best = d;
                best_idx = i;
            }
        }
        (best_idx, pal[best_idx])
    };
    let eval_plate = |uvx: f64, uvy: f64| -> (f64, f64, f64, f64) {
        let s = sample_src01(uvx, uvy);
        let l = 0.299 * s[0] + 0.587 * s[1] + 0.114 * s[2];
        let grad = (uvy - 0.5) * u_grad;
        let lg = clamp01(l + grad);
        let lq = (lg * color_steps + 0.5).floor() / color_steps;
        let gain = lq / l.max(0.02);
        let (idx, pe) = map_palette(s[0] * gain, s[1] * gain, s[2] * gain);
        let band_f = fract(lg * color_steps);
        let n_idx = if grad + (l - lq) > 0.0 {
            (idx + 1).min(5)
        } else {
            idx.saturating_sub(1)
        };
        let pn = pal[n_idx];
        let m_amt = smoothstep(0.35, 0.65, band_f) * u_grad * 0.85;
        (mix(pe.r, pn.r, m_amt), mix(pe.g, pn.g, m_amt), mix(pe.b, pn.b, m_amt), lq)
    };

    let px_x = 1.0 / w as f64;
    let px_y = 1.0 / h as f64;
    let off = u_offset * 7.0;
    let off_rx = -off * px_x;
    let off_ry = off * 0.3 * px_y;
    let off_bx = off * px_x;
    let off_by = -off * 0.3 * px_y;

    let e0 = mix(0.34, 0.07, u_ink);
    let e1 = mix(0.72, 0.3, u_ink);
    let spread = 1.0 + u_edge * 5.0 + u_bleed * 3.0;
    let he0 = e0 * (1.0 - 0.45 * u_bleed);
    let he1 = e1 * (1.0 + 0.4 * u_bleed);
    let halo_mul = mix(0.5, 1.0, u_edge.max(u_bleed * 0.7));
    let ink_mul = (u_ink * 2.2).min(1.0);
    let dot_scale = mix(340.0, 45.0, u_tex_scale);
    let ts = mix(7.0, 0.8, u_tex_scale);
    let aspect = w as f64 / h as f64;

    for y in 0..h {
        let uvy = 1.0 - (y as f64 + 0.5) / h as f64;
        for x in 0..w {
            let uvx = (x as f64 + 0.5) / w as f64;
            let pl_r = eval_plate(uvx + off_rx, uvy + off_ry);
            let pl_g = eval_plate(uvx, uvy);
            let pl_b = eval_plate(uvx + off_bx, uvy + off_by);

            let ink_core = smoothstep(e0, e1, sobel_mag(uvx, uvy, px_x, px_y));
            let halo = smoothstep(he0, he1, sobel_mag(uvx, uvy, px_x * spread, px_y * spread)) * halo_mul;
            let ink = clamp01(ink_core.max(halo) * ink_mul);

            let qx = uvx * aspect;
            let qy = uvy;
            let rpx = (0.87 * qx - 0.5 * qy) * dot_scale;
            let rpy = (0.5 * qx + 0.87 * qy) * dot_scale;
            let cell_dist = (fract(rpx) - 0.5).hypot(fract(rpy) - 0.5);
            let darkness = 1.0 - pl_g.3;
            let dot_r = mix(0.02, 0.62, clamp01(darkness * 1.15));
            let dot_cov = smoothstep(dot_r + 0.06, dot_r - 0.02, cell_dist);
            let dots = clamp01(dot_cov * u_halftone * (0.35 + 0.65 * darkness));

            let pcx = ((uvx * w as f64) / 320.0) * ts;
            let pcy = ((uvy * h as f64) / 320.0) * ts;
            let grain = uk_fbm(pcx * 6.0, pcy * 6.0);
            let fibre = uk_fbm(pcx * 0.4, pcy * 9.0);
            let paper_n = mix(1.0, (0.6 + 0.62 * grain) * (0.86 + 0.28 * fibre), u_paper);

            let mut cr = pl_r.0 * paper_n;
            let mut cg = pl_g.1 * paper_n;
            let mut cb = pl_b.2 * paper_n;
            cr = mix(cr, ink_col.r, dots);
            cg = mix(cg, ink_col.g, dots);
            cb = mix(cb, ink_col.b, dots);
            cr = mix(cr, ink_col.r, ink);
            cg = mix(cg, ink_col.g, ink);
            cb = mix(cb, ink_col.b, ink);

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(cr * 255.0);
            dst[idx + 1] = clamp_byte(cg * 255.0);
            dst[idx + 2] = clamp_byte(cb * 255.0);
        }
    }
}

pub fn apply_halftone_cmyk_drops(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let type_id: u8 = match eff.str_param("screenType", "sharp") {
        "dots" => 0,
        "ink" => 1,
        _ => 2,
    };
    let is_joined = type_id > 0;
    let u_size = clamp01(eff.f64_param("size", 0.2));
    let u_contrast = eff.f64_param("contrast", 1.25).clamp(0.2, 2.0);
    let u_soft = clamp01(eff.f64_param("softness", 0.4));
    let u_grid_noise = clamp01(eff.f64_param("gridNoise", 0.45));
    let u_grain_size = clamp01(eff.f64_param("grainSize", 0.5));
    let u_grain_mixer = clamp01(eff.f64_param("grainMixer", 0.15));
    let u_grain_overlay = clamp01(eff.f64_param("grainOverlay", 0.1));
    let u_flood_c = eff.f64_param("floodC", 0.15);
    let u_gain_c = eff.f64_param("gainC", 0.3);
    let u_gain_y = 0.2;

    let to01 = |c: [u8; 3]| -> [f64; 3] { [c[0] as f64 / 255.0, c[1] as f64 / 255.0, c[2] as f64 / 255.0] };
    let back_rgb = to01(parse_hex_rgb(eff.str_param("colorBack", "#fffaf0"), [255, 250, 240]));
    let c_rgb = to01(parse_hex_rgb(eff.str_param("colorC", "#59afc5"), [89, 175, 197]));
    let m_rgb = to01(parse_hex_rgb(eff.str_param("colorM", "#d8697c"), [216, 105, 124]));
    let y_rgb = to01(parse_hex_rgb(eff.str_param("colorY", "#fad85c"), [250, 216, 92]));
    let k_rgb = to01(parse_hex_rgb(eff.str_param("colorK", "#2d2823"), [45, 40, 35]));

    let hash23 = |px: f64, py: f64| -> [f64; 3] {
        let mut x = fract(px * 0.3183099) + 0.1;
        let mut y = fract(py * 0.3678794) + 0.1;
        let mut z = fract(px * 0.3141592) + 0.1;
        let d = x * (y + 19.19) + y * (z + 19.19) + z * (x + 19.19);
        x += d;
        y += d;
        z += d;
        [fract(x * y), fract(y * z), fract(z * x)]
    };
    let value_noise3 = |sx: f64, sy: f64| -> [f64; 3] {
        let ix = sx.floor();
        let iy = sy.floor();
        let fx = sx - ix;
        let fy = sy - iy;
        let ux = fx * fx * (3.0 - 2.0 * fx);
        let uy = fy * fy * (3.0 - 2.0 * fy);
        let a = hash23(ix, iy);
        let b = hash23(ix + 1.0, iy);
        let c = hash23(ix, iy + 1.0);
        let d = hash23(ix + 1.0, iy + 1.0);
        [
            mix(mix(a[0], b[0], ux), mix(c[0], d[0], ux), uy),
            mix(mix(a[1], b[1], ux), mix(c[1], d[1], ux), uy),
            mix(mix(a[2], b[2], ux), mix(c[2], d[2], ux), uy),
        ]
    };

    let sample_uv = |uvx: f64, uvy: f64| -> [f64; 4] {
        if uvx < 0.0 || uvx > 1.0 || uvy < 0.0 || uvy > 1.0 {
            let cx = (clamp01(uvx) * (w - 1) as f64) as usize;
            let cy = (clamp01(uvy) * (h - 1) as f64) as usize;
            let i = (cy * w + cx) << 2;
            return [src[i] as f64 / 255.0, src[i + 1] as f64 / 255.0, src[i + 2] as f64 / 255.0, 0.0];
        }
        let px = uvx * (w - 1) as f64;
        let py = uvy * (h - 1) as f64;
        let x0 = px.floor() as usize;
        let y0 = py.floor() as usize;
        let x1 = (x0 + 1).min(w - 1);
        let y1 = (y0 + 1).min(h - 1);
        let fx = px - x0 as f64;
        let fy = py - y0 as f64;
        let i00 = (y0 * w + x0) << 2;
        let i10 = (y0 * w + x1) << 2;
        let i01 = (y1 * w + x0) << 2;
        let i11 = (y1 * w + x1) << 2;
        let w00 = (1.0 - fx) * (1.0 - fy);
        let w10 = fx * (1.0 - fy);
        let w01 = (1.0 - fx) * fy;
        let w11 = fx * fy;
        [
            (src[i00] as f64 * w00 + src[i10] as f64 * w10 + src[i01] as f64 * w01 + src[i11] as f64 * w11) / 255.0,
            (src[i00 + 1] as f64 * w00 + src[i10 + 1] as f64 * w10 + src[i01 + 1] as f64 * w01 + src[i11 + 1] as f64 * w11) / 255.0,
            (src[i00 + 2] as f64 * w00 + src[i10 + 2] as f64 * w10 + src[i01 + 2] as f64 * w01 + src[i11 + 2] as f64 * w11) / 255.0,
            1.0,
        ]
    };

    let get_cmyk = |r: f64, g: f64, b: f64, a: f64| -> [f64; 4] {
        let cr = clamp01((r - 0.5) * u_contrast + 0.5);
        let cg = clamp01((g - 0.5) * u_contrast + 0.5);
        let cb = clamp01((b - 0.5) * u_contrast + 0.5);
        let max_r = cr.max(cg).max(cb);
        if max_r <= 1e-5 {
            return [0.0, 0.0, 0.0, a];
        }
        [
            ((max_r - cr) / max_r) * a,
            ((max_r - cg) / max_r) * a,
            ((max_r - cb) / max_r) * a,
            (1.0 - max_r) * a,
        ]
    };

    let aspect = w as f64 / h as f64;
    let cells_per_side = mix(400.0, 7.0, u_size.powf(0.7));
    let cell_size_y = 1.0 / cells_per_side;
    let pad_x = cell_size_y / aspect;
    let pad_y = cell_size_y;
    let general_comp = 0.1 * u_soft + 0.1 * u_grid_noise + 0.1 * if type_id == 0 { 1.0 } else { 0.0 } * (1.5 - u_soft);
    let grain_scale_x = mix(2000.0, 200.0, u_grain_size);
    let grain_scale_y = grain_scale_x / aspect;

    let plates: [(f64, f64, f64, f64, f64); 4] = [
        (0.9659258, 0.258819, -0.5, u_flood_c, u_gain_c),
        (0.258819, 0.9659258, -0.25, 0.0, 0.0),
        (1.0, 0.0, 0.2, 0.0, u_gain_y),
        (0.7071068, 0.7071068, 0.0, 0.0, 0.0),
    ];

    let color_mask = |pos_x: f64, pos_y: f64, cc_x: f64, cc_y: f64, rad: f64, trans: f64, grain: f64, addon: f64, gain: f64| -> f64 {
        let dist = (pos_x - cc_x).hypot(pos_y - cc_y);
        let mut radius = rad * (1.0 + general_comp);
        radius += 0.15 + gain * radius;
        radius = radius.max(0.0);
        radius = mix(0.0, radius, trans);
        radius += addon;
        radius *= 1.0 - grain;
        if radius <= 1e-6 {
            return 0.0;
        }
        let mut mask = 1.0 - smoothstep(0.0, radius, dist);
        if is_joined {
            mask = mask.powf(1.2);
        } else {
            mask = smoothstep(0.5 - 0.5 * u_soft, 0.51 + 0.49 * u_soft, mask);
        }
        mask * mix(1.0, mix(0.5, 1.0, 1.5 * radius), u_soft)
    };

    for y in 0..h {
        let v = (y as f64 + 0.5) / h as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let gx = (u - 0.5) / pad_x;
            let gy = (v - 0.5) / pad_y;
            let inside = smoothstep(-pad_x, 0.0, u)
                * smoothstep(1.0 + pad_x, 1.0, u)
                * smoothstep(-pad_y, 0.0, v)
                * smoothstep(1.0 + pad_y, 1.0, v);
            let nv = value_noise3((u - 0.5) * grain_scale_x + 0.5, (v - 0.5) * grain_scale_y + 0.5);
            let grain = smoothstep(0.55, 1.0, nv[0]) * u_grain_mixer;
            let mut out_mask = [0.0f64; 4];

            if type_id < 2 {
                for (p_idx, &(cos_a, sin_a, shift, flood, gain)) in plates.iter().enumerate() {
                    let px_grid = cos_a * gx - sin_a * gy + shift;
                    let py_grid = sin_a * gx + cos_a * gy + shift;
                    let bx = px_grid.floor();
                    let by = py_grid.floor();
                    for dy in -1..=1 {
                        for dx in -1..=1 {
                            let base_cx = bx + 0.5 + dx as f64;
                            let base_cy = by + 0.5 + dy as f64;
                            let rg = gf_hash22(base_cx + p_idx as f64 * 50.0, base_cy + p_idx as f64 * 50.0);
                            let cc_x = base_cx + (rg[0] - 0.5) * u_grid_noise;
                            let cc_y = base_cy + (rg[1] - 0.5) * u_grid_noise;
                            let sx_g = cos_a * (cc_x - shift) + sin_a * (cc_y - shift);
                            let sy_g = -sin_a * (cc_x - shift) + cos_a * (cc_y - shift);
                            let smp = sample_uv(sx_g * pad_x + 0.5, sy_g * pad_y + 0.5);
                            let cmyk = get_cmyk(smp[0], smp[1], smp[2], smp[3]);
                            out_mask[p_idx] += color_mask(px_grid, py_grid, cc_x, cc_y, cmyk[p_idx], inside * smp[3], grain, flood, gain);
                        }
                    }
                }
            } else {
                let s_idx = (y * w + x) << 2;
                let cmyk = get_cmyk(src[s_idx] as f64 / 255.0, src[s_idx + 1] as f64 / 255.0, src[s_idx + 2] as f64 / 255.0, 1.0);
                for (p_idx, &(cos_a, sin_a, shift, flood, gain)) in plates.iter().enumerate() {
                    let px_grid = cos_a * gx - sin_a * gy + shift;
                    let py_grid = sin_a * gx + cos_a * gy + shift;
                    let bx = px_grid.floor();
                    let by = py_grid.floor();
                    for dy in -1..=1 {
                        for dx in -1..=1 {
                            let base_cx = bx + 0.5 + dx as f64;
                            let base_cy = by + 0.5 + dy as f64;
                            let rg = gf_hash22(base_cx + p_idx as f64 * 50.0, base_cy + p_idx as f64 * 50.0);
                            let cc_x = base_cx + (rg[0] - 0.5) * u_grid_noise;
                            let cc_y = base_cy + (rg[1] - 0.5) * u_grid_noise;
                            out_mask[p_idx] += color_mask(px_grid, py_grid, cc_x, cc_y, cmyk[p_idx], inside, grain, flood, gain);
                        }
                    }
                }
            }

            if is_joined {
                let th = 0.5;
                let s_left = th * u_soft;
                let s_right = (1.0 - th) * u_soft + 0.01;
                for m in &mut out_mask {
                    *m = smoothstep(th - s_left - 0.02, th + s_right, *m);
                }
            }

            let mut paper = [1.0f64, 1.0, 1.0];
            let mut apply_ink = |ink: [f64; 3], cov: f64| {
                let c = clamp01(cov);
                paper[0] *= mix(1.0, ink[0], c);
                paper[1] *= mix(1.0, ink[1], c);
                paper[2] *= mix(1.0, ink[2], c);
            };
            apply_ink(k_rgb, out_mask[3]);
            apply_ink(c_rgb, out_mask[0]);
            apply_ink(m_rgb, out_mask[1]);
            apply_ink(y_rgb, out_mask[2]);

            let shape = clamp01(out_mask[0].max(out_mask[1]).max(out_mask[2]).max(out_mask[3]));
            let mut cr = mix(back_rgb[0], paper[0], shape);
            let mut cg = mix(back_rgb[1], paper[1], shape);
            let mut cb = mix(back_rgb[2], paper[2], shape);

            let g_over = mix(nv[1], nv[2], 0.5).powf(1.3);
            let g_v = g_over * 2.0 - 1.0;
            let g_col = if g_v >= 0.0 { 1.0 } else { 0.0 };
            let g_str = (u_grain_overlay * g_v.abs()).powf(0.8);
            cr = mix(cr, g_col, 0.5 * g_str);
            cg = mix(cg, g_col, 0.5 * g_str);
            cb = mix(cb, g_col, 0.5 * g_str);

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(cr * 255.0);
            dst[idx + 1] = clamp_byte(cg * 255.0);
            dst[idx + 2] = clamp_byte(cb * 255.0);
        }
    }
}

#[inline]
fn sd_box(px: f64, py: f64, bx: f64, by: f64) -> f64 {
    let dx = px.abs() - bx;
    let dy = py.abs() - by;
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0)
}

#[inline]
fn sd_triangle_gf(px0: f64, py0: f64) -> f64 {
    let k = 1.7320508;
    let mut px = px0.abs() - 1.0;
    let mut py = py0 + 1.0 / k;
    if px + k * py > 0.0 {
        let nx = (px - k * py) * 0.5;
        let ny = (-k * px - py) * 0.5;
        px = nx;
        py = ny;
    }
    px -= px.clamp(-2.0, 0.0);
    let sgn = if py >= 0.0 { 1.0 } else { -1.0 };
    -px.hypot(py) * sgn
}

#[inline]
fn sd_ngon(px: f64, py: f64, n: f64) -> f64 {
    let a = px.atan2(py);
    let r = TAU / n;
    ((0.5 + a / r).floor() * r - a).cos() * px.hypot(py) - 1.0
}

#[inline]
fn sd_star_gf(px0: f64, py0: f64, n: f64, m: f64) -> f64 {
    let an = PI / n;
    let en = PI / m;
    let acs_x = an.cos();
    let acs_y = an.sin();
    let ecs_x = en.cos();
    let ecs_y = en.sin();
    let mod_a = ((px0.atan2(py0) % (2.0 * an)) + 2.0 * an) % (2.0 * an);
    let bn = mod_a - an;
    let len = px0.hypot(py0);
    let mut px = len * bn.cos() - acs_x;
    let mut py = len * bn.sin().abs() - acs_y;
    let d = -(px * ecs_x + py * ecs_y);
    let lim = acs_y / ecs_y;
    let cl = d.clamp(0.0, lim);
    px += ecs_x * cl;
    py += ecs_y * cl;
    let sgn = if px >= 0.0 { 1.0 } else { -1.0 };
    px.hypot(py) * sgn
}

#[inline]
fn sd_plus_gf(px: f64, py: f64, t: f64) -> f64 {
    sd_box(px, py, 1.0, t).min(sd_box(px, py, t, 1.0))
}

#[inline]
fn sd_heart_gf(px: f64, py: f64) -> f64 {
    let s = 0.587;
    let qx = px.abs() * s;
    let qy = -py * s + 0.5518;
    let d = if qy + qx > 1.0 {
        (qx - 0.25).hypot(qy - 0.75) - 0.35355339
    } else {
        let d1 = qx * qx + (qy - 1.0) * (qy - 1.0);
        let t = (qx + qy).max(0.0) * 0.5;
        let d2 = (qx - t) * (qx - t) + (qy - t) * (qy - t);
        let sgn = if qx - qy >= 0.0 { 1.0 } else { -1.0 };
        d1.min(d2).sqrt() * sgn
    };
    d / s
}

#[inline]
fn dot_alpha_gf(px: f64, py: f64, aa: f64, shape_id: usize) -> f64 {
    let sd = match shape_id {
        0 => px.hypot(py) - 1.0,
        1 => px.hypot(py * 1.55) - 1.0,
        2 => sd_box(px, py, 0.88, 0.88),
        3 => (px.abs() + py.abs() - 1.0) * 0.70710678,
        4 => sd_triangle_gf(px * 0.9, -py * 0.9),
        5 => (px.hypot(py) - 0.72).abs() - 0.28,
        6 => sd_plus_gf(px, py, 0.34),
        7 => {
            let c = 0.70710678;
            sd_plus_gf(px * c - py * c, px * c + py * c, 0.3)
        }
        8 => sd_ngon(px, py, 6.0) * 0.86,
        9 => sd_star_gf(px, -py, 5.0, 2.4),
        10 => sd_star_gf(px, -py, 4.0, 2.0),
        11 => sd_heart_gf(px, py),
        12 => {
            let r = px.hypot(py);
            let th = py.atan2(px);
            let lobe = (2.0 * th).cos().abs().powf(0.9);
            r - mix(0.18, 1.0, lobe)
        }
        _ => sd_box(px, py, 1.0, 0.34),
    };
    1.0 - smoothstep(-aa, aa, sd)
}

#[inline]
fn pattern_thr_gf(gx: f64, gy: f64, c: f64, tex_id: usize) -> f64 {
    let lfx = fract(gx / c) - 0.5;
    let lfy = fract(gy / c) - 0.5;
    let par = ((gx / c).floor() as i64 + (gy / c).floor() as i64).rem_euclid(2);
    match tex_id {
        1 => {
            let b = lfx.abs().max(lfy.abs()) * 2.0;
            if par == 0 { b } else { 1.0 - b }
        }
        2 => lfx.abs() * 2.0,
        3 => lfy.abs() * 2.0,
        4 => (fract((gx + gy) / c) - 0.5).abs() * 2.0,
        5 => ((fract((gx + gy) / c) - 0.5).abs() * 2.0).min((fract((gx - gy) / c) - 0.5).abs() * 2.0),
        6 => 1.0 - lfx.abs().max(lfy.abs()) * 2.0,
        7 => {
            let ox = ((gy / c).floor() as i64).rem_euclid(2) as f64 * 0.5;
            let bx = fract(gx / c + ox) - 0.5;
            1.0 - bx.abs().max(lfy.abs()) * 2.0
        }
        8 => clamp01(sd_triangle_gf(lfx * 1.7, -lfy * 1.7) * 0.7 + 0.5),
        9 => (lfy.abs() * 2.6).max((fract(gx / c) - 0.5).abs() * 2.0 - 0.35),
        10 => (fract(lfx.hypot(lfy) * 4.0) - 0.5).abs() * 2.0,
        11 => clamp01(sd_plus_gf(lfx * 2.0, lfy * 2.0, 0.34) * 0.9 + 0.5),
        _ => lfx.hypot(lfy) * 2.0,
    }
}

pub fn apply_halftone_screen_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell_px = eff.f64_param("cellSize", 14.0).clamp(4.0, 48.0);
    let tex_id: usize = match eff.str_param("texture", "dots") {
        "checker" => 1, "stripesV" => 2, "stripesH" => 3, "diagonal" => 4, "crosshatch" => 5,
        "grid" => 6, "brick" => 7, "triangle" => 8, "dash" => 9, "rings" => 10, "plus" => 11, _ => 0,
    };
    let shape_id: usize = match eff.str_param("shape", "circle") {
        "ellipse" => 1, "square" => 2, "diamond" => 3, "triangle" => 4, "ring" => 5,
        "plus" => 6, "xmark" => 7, "hexagon" => 8, "star5" => 9, "sparkle4" => 10,
        "heart" => 11, "petal" => 12, "dash" => 13, _ => 0,
    };
    const HT_SHAPE_COMP: [f64; 14] = [1.0, 1.12, 0.92, 1.14, 1.28, 1.35, 1.2, 1.2, 0.92, 1.34, 1.4, 1.1, 1.24, 1.1];
    let comp = HT_SHAPE_COMP[shape_id];
    let ang = (eff.f64_param("angle", 15.0) * PI) / 180.0;
    let ac = ang.cos();
    let a_s = ang.sin();
    let gamma = 0.55 + 1.65 * clamp01(eff.f64_param("contrast", 50.0) / 100.0);
    let density = 100.0 / 85.0;
    let spread = 0.6 * clamp01(eff.f64_param("spread", 0.0) / 100.0);
    let sharp = clamp01(eff.f64_param("sharpness", 70.0) / 100.0);
    let is_color = eff.str_param("colorMode", "mono") == "source";

    let ink_r = parse_hex_rgb(eff.str_param("inkColor", "#141414"), [20, 20, 20]);
    let paper_r = parse_hex_rgb(eff.str_param("paperColor", "#f4f1e8"), [244, 241, 232]);
    let u_ink = [ink_r[0] as f64 / 255.0, ink_r[1] as f64 / 255.0, ink_r[2] as f64 / 255.0];
    let u_paper = [paper_r[0] as f64 / 255.0, paper_r[1] as f64 / 255.0, paper_r[2] as f64 / 255.0];

    let sample01 = |sx: f64, sy: f64| -> [f64; 3] {
        let x = (sx.clamp(0.0, (w - 1) as f64)) as usize;
        let y = (sy.clamp(0.0, (h - 1) as f64)) as usize;
        let i = (y * w + x) << 2;
        [src[i] as f64 / 255.0, src[i + 1] as f64 / 255.0, src[i + 2] as f64 / 255.0]
    };
    let cell_color = |cc_x: f64, cc_y: f64| -> [f64; 3] {
        let o = cell_px * 0.25;
        let c0 = sample01(cc_x, cc_y);
        let c1 = sample01(cc_x + o, cc_y + o);
        let c2 = sample01(cc_x - o, cc_y - o);
        let c3 = sample01(cc_x + o, cc_y - o);
        let c4 = sample01(cc_x - o, cc_y + o);
        [
            c0[0] * 0.4 + (c1[0] + c2[0] + c3[0] + c4[0]) * 0.15,
            c0[1] * 0.4 + (c1[1] + c2[1] + c3[1] + c4[1]) * 0.15,
            c0[2] * 0.4 + (c1[2] + c2[2] + c3[2] + c4[2]) * 0.15,
        ]
    };

    let cx_mid = w as f64 * 0.5;
    let cy_mid = h as f64 * 0.5;
    let aa_tex = mix(0.16, 0.02, sharp);
    let aa_base = mix(2.4, 0.7, sharp);
    let ink_from_sample = |c: [f64; 3], lum: f64| -> [f64; 3] {
        if !is_color {
            return u_ink;
        }
        let lift = 0.5 + 0.5 * smoothstep(0.0, 0.9, lum);
        [
            clamp01(mix(lum, c[0], 1.25)) * lift,
            clamp01(mix(lum, c[1], 1.25)) * lift,
            clamp01(mix(lum, c[2], 1.25)) * lift,
        ]
    };

    for y in 0..h {
        let py = y as f64 + 0.5;
        for x in 0..w {
            let px = x as f64 + 0.5;
            let idx = (y * w + x) << 2;
            let sr = src[idx] as f64 / 255.0;
            let sg = src[idx + 1] as f64 / 255.0;
            let sb = src[idx + 2] as f64 / 255.0;
            let s_lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
            let pr = u_paper[0] * (0.97 + 0.03 * if is_color { sr } else { s_lum });
            let pg = u_paper[1] * (0.97 + 0.03 * if is_color { sg } else { s_lum });
            let pb = u_paper[2] * (0.97 + 0.03 * if is_color { sb } else { s_lum });

            let gpx_x = ac * (px - cx_mid) - a_s * (py - cy_mid) + cx_mid;
            let gpx_y = a_s * (px - cx_mid) + ac * (py - cy_mid) + cy_mid;

            if tex_id > 0 {
                let cell_cx = ((gpx_x / cell_px).floor() + 0.5) * cell_px;
                let cell_cy = ((gpx_y / cell_px).floor() + 0.5) * cell_px;
                let cc_x = ac * (cell_cx - cx_mid) + a_s * (cell_cy - cy_mid) + cx_mid;
                let cc_y = -a_s * (cell_cx - cx_mid) + ac * (cell_cy - cy_mid) + cy_mid;
                let c = cell_color(cc_x, cc_y);
                let lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
                let cov = clamp01((1.0 - lum).powf(gamma) * density + spread);
                let thr = pattern_thr_gf(gpx_x, gpx_y, cell_px, tex_id);
                let a = 1.0 - smoothstep(cov - aa_tex, cov + aa_tex, thr);
                let ink = ink_from_sample(c, lum);
                dst[idx] = clamp_byte(mix(pr, ink[0], a) * 255.0);
                dst[idx + 1] = clamp_byte(mix(pg, ink[1], a) * 255.0);
                dst[idx + 2] = clamp_byte(mix(pb, ink[2], a) * 255.0);
                continue;
            }

            let mut best_a = 0.0;
            let mut best_ink = u_ink;
            let bx = (gpx_x / cell_px).floor();
            let by = (gpx_y / cell_px).floor();
            for dj in -1..=1 {
                for di in -1..=1 {
                    let gcc_x = (bx + di as f64 + 0.5) * cell_px;
                    let gcc_y = (by + dj as f64 + 0.5) * cell_px;
                    let cc_x = ac * (gcc_x - cx_mid) + a_s * (gcc_y - cy_mid) + cx_mid;
                    let cc_y = -a_s * (gcc_x - cx_mid) + ac * (gcc_y - cy_mid) + cy_mid;
                    if cc_x < -cell_px || cc_y < -cell_px || cc_x > w as f64 + cell_px || cc_y > h as f64 + cell_px {
                        continue;
                    }
                    let c = cell_color(cc_x, cc_y);
                    let lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
                    let cov = clamp01((1.0 - lum).powf(gamma) * density + spread);
                    if cov < 0.004 {
                        continue;
                    }
                    let r = cov.sqrt() * 0.5 * cell_px * 1.32 * comp;
                    if r < 0.35 {
                        continue;
                    }
                    let a = dot_alpha_gf((gpx_x - gcc_x) / r, (gpx_y - gcc_y) / r, aa_base / r, shape_id);
                    if a <= best_a {
                        continue;
                    }
                    best_a = a;
                    best_ink = ink_from_sample(c, lum);
                }
            }
            dst[idx] = clamp_byte(mix(pr, best_ink[0], best_a) * 255.0);
            dst[idx + 1] = clamp_byte(mix(pg, best_ink[1], best_a) * 255.0);
            dst[idx + 2] = clamp_byte(mix(pb, best_ink[2], best_a) * 255.0);
        }
    }
}

pub fn apply_risograph_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let ht_px = eff.f64_param("cellSize", 9.0).max(3.0);
    let u_max_cell = ht_px.min(14.0);
    let u_reg = (eff.f64_param("regOffset", 35.0) / 100.0) * u_max_cell * 0.6;
    let u_levels = eff.f64_param("levels", 6.0).round().clamp(2.0, 8.0);
    let u_chroma = eff.f64_param("chroma", 200.0) / 100.0;
    let u_gain = eff.f64_param("gain", 1.5).clamp(0.5, 3.0);
    let u_grain = clamp01(eff.f64_param("grain", 15.0) / 100.0);
    let base_rad = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let deg = PI / 180.0;
    let angs = [15.0 * deg + base_rad, 75.0 * deg + base_rad, base_rad];
    let aa = 1.2 / ht_px;
    let max_r = 0.66;
    const RISO_GUNS: [[f64; 3]; 3] = [[1.0, 0.05, 0.06], [0.04, 0.95, 0.3], [0.1, 0.13, 1.0]];
    const RISO_REG_DIR: [[f64; 2]; 3] = [[-1.0, 0.5], [1.0, -0.6], [0.2, 1.0]];

    let sample_gun = |x: f64, y: f64, ch: usize| -> f64 {
        let sx = (x.clamp(0.0, (w - 1) as f64)) as usize;
        let sy = (y.clamp(0.0, (h - 1) as f64)) as usize;
        let i = (sy * w + sx) << 2;
        let r = src[i] as f64 / 255.0;
        let g = src[i + 1] as f64 / 255.0;
        let b = src[i + 2] as f64 / 255.0;
        let l = 0.299 * r + 0.587 * g + 0.114 * b;
        let s0 = mix(l, r, u_chroma).max(0.0);
        let s1 = mix(l, g, u_chroma).max(0.0);
        let s2 = mix(l, b, u_chroma).max(0.0);
        let m = s0.max(s1).max(s2);
        let val = if m > 1e-4 {
            (if ch == 0 { s0 } else if ch == 1 { s1 } else { s2 }) / m
        } else {
            1.0
        };
        clamp01(val * l * u_gain)
    };

    for y in 0..h {
        let py = y as f64 + 0.5;
        for x in 0..w {
            let px = x as f64 + 0.5;
            let blot = if u_grain > 0.0 { gf_vnoise((px / ht_px) * 0.22, (py / ht_px) * 0.22) - 0.5 } else { 0.0 };
            let mut col_r = 0.0;
            let mut col_g = 0.0;
            let mut col_b = 0.0;
            for g in 0..3 {
                let sp_x = px + RISO_REG_DIR[g][0] * u_reg;
                let sp_y = py + RISO_REG_DIR[g][1] * u_reg;
                let mut v = sample_gun(sp_x, sp_y, g);
                v = (v * u_levels + 0.5).floor() / u_levels;
                let s = angs[g].sin();
                let c = angs[g].cos();
                let qx = (c * sp_x + s * sp_y) / ht_px;
                let qy = (-s * sp_x + c * sp_y) / ht_px;
                let gx = fract(qx) - 0.5;
                let gy = fract(qy) - 0.5;
                let mut r_dot = clamp01(v).sqrt() * max_r;
                if u_grain > 0.0 {
                    let tooth = gf_hash21(qx.floor() * 1.7, qy.floor() * 1.7) - 0.5;
                    r_dot = (r_dot * (1.0 + (blot * 0.8 + tooth * 0.2) * u_grain)).min(max_r);
                }
                let ht = 1.0 - smoothstep(r_dot - aa, r_dot + aa, gx.hypot(gy));
                col_r += RISO_GUNS[g][0] * ht;
                col_g += RISO_GUNS[g][1] * ht;
                col_b += RISO_GUNS[g][2] * ht;
            }
            let over = (col_r.max(col_g).max(col_b) - 1.0).max(0.0);
            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(clamp01(col_r + over) * 255.0);
            dst[idx + 1] = clamp_byte(clamp01(col_g + over) * 255.0);
            dst[idx + 2] = clamp_byte(clamp01(col_b + over) * 255.0);
        }
    }
}

pub fn apply_paper_cutout(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    const BAYER4: [f64; 16] = [0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0];
    const CUTOUT_RAMP: [char; 10] = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'];

    let src = image.as_raw().to_vec();
    let thr_pct = clamp01(eff.f64_param("threshold", 45.0) / 100.0);
    let blur_radius = ((eff.f64_param("blur", 40.0) / 100.0) * 14.0).round() as isize;
    let style = eff.str_param("insideStyle", "smooth");
    let outline_pct = clamp01(eff.f64_param("outline", 30.0) / 100.0);
    let feather_pct = clamp01(eff.f64_param("feather", 20.0) / 100.0);
    let invert_mask = eff.bool_param("invertMask", false);
    let [or, og, ob] = parse_hex_rgb(eff.str_param("outlineColor", "#ffffff"), [255, 255, 255]);
    let [br, bg, bb] = parse_hex_rgb(eff.str_param("bgColor", "#111318"), [17, 19, 24]);

    let m = w.clamp(48, 340);
    let r_dim = (((m as f64 * h as f64) / w as f64).round() as usize).max(1);
    let mut k = vec![0u8; m * r_dim * 3];
    for y in 0..r_dim {
        let sy = (y * h) / r_dim;
        for x in 0..m {
            let sx = (x * w) / m;
            let si = (sy * w + sx) << 2;
            let di = (y * m + x) * 3;
            k[di] = src[si];
            k[di + 1] = src[si + 1];
            k[di + 2] = src[si + 2];
        }
    }

    let mut sum_r = 0.0;
    let mut sum_g = 0.0;
    let mut sum_b = 0.0;
    let mut cnt = 0usize;
    let mut add_px = |idx: usize| {
        sum_r += k[3 * idx] as f64;
        sum_g += k[3 * idx + 1] as f64;
        sum_b += k[3 * idx + 2] as f64;
        cnt += 1;
    };
    for x in 0..m {
        add_px(x);
        add_px((r_dim - 1) * m + x);
    }
    for y in 0..r_dim {
        add_px(y * m);
        add_px(y * m + m - 1);
    }
    let avg_r = sum_r / cnt as f64;
    let avg_g = sum_g / cnt as f64;
    let avg_b = sum_b / cnt as f64;
    let dist_thr = 20.0 + thr_pct * 230.0;

    let mut mask = vec![0u8; m * r_dim];
    let mut stack: Vec<usize> = Vec::with_capacity(m * r_dim);
    let push = |idx: usize, m_buf: &mut [u8], stk: &mut Vec<usize>| {
        if m_buf[idx] != 0 {
            return;
        }
        let d = (k[3 * idx] as f64 - avg_r).abs()
            + (k[3 * idx + 1] as f64 - avg_g).abs()
            + (k[3 * idx + 2] as f64 - avg_b).abs();
        if d < dist_thr {
            m_buf[idx] = 1;
            stk.push(idx);
        }
    };
    for x in 0..m {
        push(x, &mut mask, &mut stack);
        push((r_dim - 1) * m + x, &mut mask, &mut stack);
    }
    for y in 0..r_dim {
        push(y * m, &mut mask, &mut stack);
        push(y * m + m - 1, &mut mask, &mut stack);
    }
    while let Some(idx) = stack.pop() {
        let x = idx % m;
        let y = idx / m;
        if x > 0 { push(idx - 1, &mut mask, &mut stack); }
        if x + 1 < m { push(idx + 1, &mut mask, &mut stack); }
        if y > 0 { push(idx - m, &mut mask, &mut stack); }
        if y + 1 < r_dim { push(idx + m, &mut mask, &mut stack); }
    }
    if invert_mask {
        for v in &mut mask {
            *v = if *v != 0 { 0 } else { 1 };
        }
    }

    let mut q = vec![0.0f64; m * r_dim];
    for i in 0..(m * r_dim) {
        q[i] = if mask[i] != 0 { 1e9 } else { 0.0 };
    }
    for y in 0..r_dim {
        for x in 0..m {
            let i = y * m + x;
            let mut v = q[i];
            if x > 0 { v = v.min(q[i - 1] + 3.0); }
            if y > 0 { v = v.min(q[i - m] + 3.0); }
            if x > 0 && y > 0 { v = v.min(q[i - m - 1] + 4.0); }
            if x + 1 < m && y > 0 { v = v.min(q[i - m + 1] + 4.0); }
            q[i] = v;
        }
    }
    for y in (0..r_dim).rev() {
        for x in (0..m).rev() {
            let i = y * m + x;
            let mut v = q[i];
            if x + 1 < m { v = v.min(q[i + 1] + 3.0); }
            if y + 1 < r_dim { v = v.min(q[i + m] + 3.0); }
            if x + 1 < m && y + 1 < r_dim { v = v.min(q[i + m + 1] + 4.0); }
            if x > 0 && y + 1 < r_dim { v = v.min(q[i + m - 1] + 4.0); }
            q[i] = v;
        }
    }

    let mut inside = src;
    if blur_radius > 0 {
        gf_box_blur_rgba(&mut inside, w, h, blur_radius);
    }
    if style == "dither" {
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) << 2;
                let bayer = (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16.0 - 0.5;
                for c in 0..3 {
                    let v = inside[i + c] as f64 / 255.0 + 0.5 * bayer;
                    inside[i + c] = if v <= 0.33 { 0 } else if v <= 0.66 { 128 } else { 255 };
                }
            }
        }
    } else if style == "ascii" {
        let ascii_src = inside.clone();
        for i in (0..(w * h * 4)).step_by(4) {
            inside[i] = (inside[i] as f64 * 0.5 + 5.0).round() as u8;
            inside[i + 1] = (inside[i + 1] as f64 * 0.5 + 6.0).round() as u8;
            inside[i + 2] = (inside[i + 2] as f64 * 0.5 + 8.0).round() as u8;
        }
        let cell = ((w as f64 / 120.0).round() as usize).max(6);
        let mut y = 0;
        while y + cell <= h {
            let mut x = 0;
            while x + cell <= w {
                let si = ((y + (cell >> 1)) * w + (x + (cell >> 1))) << 2;
                let lum = luma01(ascii_src[si], ascii_src[si + 1], ascii_src[si + 2]);
                let ch = CUTOUT_RAMP[((lum * CUTOUT_RAMP.len() as f64) as usize).min(CUTOUT_RAMP.len() - 1)];
                if ch != ' ' {
                    draw_ascii_glyph_5x7(
                        &mut inside, w, h, ch, x as f64, y as f64, cell as f64,
                        ascii_src[si] as f64, ascii_src[si + 1] as f64, ascii_src[si + 2] as f64,
                    );
                }
                x += cell;
            }
            y += cell;
        }
    }

    let o_dist = 3.0 + outline_pct * 0.11 * m as f64 * 3.0;
    let g_dist = (3.0 + feather_pct * 0.05 * m as f64 * 3.0).max(1e-3);
    let sample_dist = |px: usize, py: usize| -> f64 {
        let o = ((px as f64 * m as f64) / w as f64 - 0.5).clamp(0.0, (m - 2) as f64);
        let u = ((py as f64 * r_dim as f64) / h as f64 - 0.5).clamp(0.0, (r_dim - 2) as f64);
        let ix = o as usize;
        let iy = u as usize;
        let fx = clamp01(o - ix as f64);
        let fy = clamp01(u - iy as f64);
        let i = iy * m + ix;
        let top = q[i] + (q[i + 1] - q[i]) * fx;
        let bot = q[i + m] + (q[i + m + 1] - q[i + m]) * fx;
        top + (bot - top) * fy
    };

    let dst = image.as_mut();
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) << 2;
            let d = sample_dist(x, y);
            let (cr, cg, cb) = if d <= 1.5 {
                (inside[i] as f64, inside[i + 1] as f64, inside[i + 2] as f64)
            } else if d <= o_dist {
                let t = clamp01((o_dist - d) / g_dist);
                (
                    br as f64 + (or as f64 - br as f64) * t,
                    bg as f64 + (og as f64 - bg as f64) * t,
                    bb as f64 + (ob as f64 - bb as f64) * t,
                )
            } else {
                (br as f64, bg as f64, bb as f64)
            };
            dst[i] = clamp_byte(cr);
            dst[i + 1] = clamp_byte(cg);
            dst[i + 2] = clamp_byte(cb);
        }
    }
}

fn gf_mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut t = seed;
    move || {
        t = t.wrapping_add(0x6d2b_79f5);
        let mut e = (t ^ (t >> 15)).wrapping_mul(1 | t);
        e = (e.wrapping_add((e ^ (e >> 7)).wrapping_mul(61 | e))) ^ e;
        (e ^ (e >> 14)) as f64 / 4_294_967_296.0
    }
}

pub fn apply_flow_field(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let density = (eff.f64_param("density", 1800.0).round() as i32).clamp(200, 6000);
    let len_steps = (eff.f64_param("length", 34.0).round() as usize).clamp(4, 120);
    let line_w = ((eff.f64_param("weight", 30.0) / 100.0) * 3.5).max(0.4);
    let swirl = (eff.f64_param("swirl", 0.0) / 100.0) * (PI / 2.0);
    let color_mode = eff.str_param("colorMode", "source");

    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64);
    }

    let mut gx_arr = vec![0.0f64; n];
    let mut gy_arr = vec![0.0f64; n];
    let mut mag_arr = vec![0.0f64; n];
    let mut max_mag = 0.001f64;
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let gx = -lum[i - w - 1] - 2.0 * lum[i - 1] - lum[i + w - 1]
                + lum[i - w + 1] + 2.0 * lum[i + 1] + lum[i + w + 1];
            let gy = -lum[i - w - 1] - 2.0 * lum[i - w] - lum[i - w + 1]
                + lum[i + w - 1] + 2.0 * lum[i + w] + lum[i + w + 1];
            gx_arr[i] = gx;
            gy_arr[i] = gy;
            let m = gx.hypot(gy);
            mag_arr[i] = m;
            if m > max_mag {
                max_mag = m;
            }
        }
    }

    let hsh = |v: f64| -> f64 { fract(43758.5453 * (127.1 * v).sin()) };
    let vnoise = |px: f64, py: f64| -> f64 {
        let ix = px.floor();
        let iy = py.floor();
        let rx = px - ix;
        let ry = py - iy;
        let ux = rx * rx * (3.0 - 2.0 * rx);
        let uy = ry * ry * (3.0 - 2.0 * ry);
        let a = hsh(ix + 57.7 * iy);
        let b = hsh(ix + 1.0 + 57.7 * iy);
        let c = hsh(ix + 57.7 * (iy + 1.0));
        let d = hsh(ix + 1.0 + 57.7 * (iy + 1.0));
        a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
    };

    let d_scale = 2.5 / w.min(h).max(1) as f64;
    let gw = (w as f64 * d_scale * 18.0).ceil() as usize + 2;
    let gh = (h as f64 * d_scale * 18.0).ceil() as usize + 2;
    let mut n_cos = vec![0.0f64; gw * gh];
    let mut n_sin = vec![0.0f64; gw * gh];
    for gy in 0..gh {
        for gx in 0..gw {
            let a = vnoise(gx as f64 / 18.0, gy as f64 / 18.0) * TAU;
            n_cos[gy * gw + gx] = a.cos();
            n_sin[gy * gw + gx] = a.sin();
        }
    }

    let sample_grid = |tbl: &[f64], nx: f64, ny: f64| -> f64 {
        let lx = (18.0 * nx).clamp(0.0, gw as f64 - 1.001);
        let ly = (18.0 * ny).clamp(0.0, gh as f64 - 1.001);
        let ix = lx as usize;
        let iy = ly as usize;
        let fx = lx - ix as f64;
        let fy = ly - iy as f64;
        let i = iy * gw + ix;
        let s = tbl[i];
        let u = tbl[i + 1];
        let m = tbl[i + gw];
        s + (u - s) * fx + (m - s) * fy + (s - u - m + tbl[i + gw + 1]) * fx * fy
    };

    let mut fx_field = vec![0.0f64; n];
    let mut fy_field = vec![0.0f64; n];
    let cs = swirl.cos();
    let sn = swirl.sin();
    for y in 0..h {
        let ny = y as f64 * d_scale;
        for x in 0..w {
            let i = y * w + x;
            let mut tx = -gy_arr[i];
            let mut ty = gx_arr[i];
            let inv_len = tx.hypot(ty);
            if inv_len > 0.0 {
                tx /= inv_len;
                ty /= inv_len;
            }
            let cx = sample_grid(&n_cos, x as f64 * d_scale, ny);
            let cy = sample_grid(&n_sin, x as f64 * d_scale, ny);
            let blend = ((mag_arr[i] / max_mag) * 6.0).min(1.0);
            let mut vx = (1.0 - blend) * cx + blend * tx;
            let mut vy = (1.0 - blend) * cy + blend * ty;
            let v_len = vx.hypot(vy);
            if v_len > 0.0 {
                vx /= v_len;
                vy /= v_len;
            }
            fx_field[i] = vx * cs - vy * sn;
            fy_field[i] = vx * sn + vy * cs;
        }
    }

    let [br, bg, bb]: [u8; 3] = match color_mode {
        "ink" => [239, 233, 220],
        "mono" => [11, 11, 14],
        _ => [13, 13, 18],
    };
    let dst = image.as_mut();
    for i in 0..n {
        let idx = i << 2;
        dst[idx] = br;
        dst[idx + 1] = bg;
        dst[idx + 2] = bb;
    }

    let seed_u32 = 0x9e37_79b1u32.wrapping_mul(density as u32);
    let mut rand = gf_mulberry32(if seed_u32 == 0 { 1 } else { seed_u32 });
    let step_c = ((w * h) as f64 / density as f64).sqrt().max(3.0);

    let mut sy = step_c * 0.5;
    while sy < h as f64 {
        let mut sx = step_c * 0.5;
        while sx < w as f64 {
            let mut cx = sx + (rand() - 0.5) * step_c;
            let mut cy = sy + (rand() - 0.5) * step_c;
            if cx >= 0.0 && cx < w as f64 && cy >= 0.0 && cy < h as f64 {
                let s_idx = ((cy as usize) * w + (cx as usize)) << 2;
                let (sr, sg, sb) = match color_mode {
                    "ink" => (20.0, 17.0, 13.0),
                    "mono" => (242.0, 242.0, 246.0),
                    _ => (src[s_idx] as f64, src[s_idx + 1] as f64, src[s_idx + 2] as f64),
                };
                for _ in 0..len_steps {
                    let fi = (cy as usize) * w + (cx as usize);
                    let nx = cx + 1.4 * fx_field[fi];
                    let ny = cy + 1.4 * fy_field[fi];
                    if nx < 0.0 || nx >= w as f64 || ny < 0.0 || ny >= h as f64 {
                        break;
                    }
                    draw_capsule_line(dst, w, h, cx, cy, nx, ny, line_w, sr, sg, sb, 0.82);
                    cx = nx;
                    cy = ny;
                }
            }
            sx += step_c;
        }
        sy += step_c;
    }
}

pub fn apply_oil_paint(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let r = (eff.f64_param("brush", 6.0).round() as usize).clamp(1, 15);
    let detail = clamp01(eff.f64_param("detail", 100.0) / 100.0);
    let levels = (eff.f64_param("levels", 0.0).round() as usize).min(8);
    let src = image.as_raw().to_vec();

    let mut lum = vec![0.0f32; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64) as f32;
    }

    let w1 = w + 1;
    let h1 = h + 1;
    let mut sat_r = vec![0.0f64; w1 * h1];
    let mut sat_g = vec![0.0f64; w1 * h1];
    let mut sat_b = vec![0.0f64; w1 * h1];
    let mut sat_l = vec![0.0f64; w1 * h1];
    let mut sat_l2 = vec![0.0f64; w1 * h1];

    for y in 0..h {
        let mut row_r = 0.0;
        let mut row_g = 0.0;
        let mut row_b = 0.0;
        let mut row_l = 0.0;
        let mut row_l2 = 0.0;
        let prev_off = y * w1;
        let cur_off = (y + 1) * w1;
        let src_row = y * w;
        for x in 0..w {
            let si = (src_row + x) << 2;
            row_r += src[si] as f64;
            row_g += src[si + 1] as f64;
            row_b += src[si + 2] as f64;
            let lv = lum[src_row + x] as f64;
            row_l += lv;
            row_l2 += lv * lv;
            let x1 = x + 1;
            sat_r[cur_off + x1] = sat_r[prev_off + x1] + row_r;
            sat_g[cur_off + x1] = sat_g[prev_off + x1] + row_g;
            sat_b[cur_off + x1] = sat_b[prev_off + x1] + row_b;
            sat_l[cur_off + x1] = sat_l[prev_off + x1] + row_l;
            sat_l2[cur_off + x1] = sat_l2[prev_off + x1] + row_l2;
        }
    }

    let box_sum = |tbl: &[f64], x0: usize, y0: usize, x1: usize, y1: usize| -> f64 {
        tbl[(y1 + 1) * w1 + (x1 + 1)] - tbl[y0 * w1 + (x1 + 1)] - tbl[(y1 + 1) * w1 + x0] + tbl[y0 * w1 + x0]
    };

    let q_step = if levels >= 2 { 255.0 / (levels - 1) as f64 } else { 0.0 };
    let w_max = w - 1;
    let h_max = h - 1;
    let dst = image.as_mut();

    for y in 0..h {
        for x in 0..w {
            let mut best_var = 1e18;
            let (mut bx0, mut by0, mut bx1, mut by1, mut best_cnt) = (x, y, x, y, 1usize);
            for q in 0..4 {
                let x0 = if (q & 1) != 0 { x } else { x.saturating_sub(r) };
                let x1 = if (q & 1) != 0 { (x + r).min(w_max) } else { x };
                let y0 = if (q & 2) != 0 { y } else { y.saturating_sub(r) };
                let y1 = if (q & 2) != 0 { (y + r).min(h_max) } else { y };
                let m = (x1 - x0 + 1) * (y1 - y0 + 1);
                let mean_l = box_sum(&sat_l, x0, y0, x1, y1) / m as f64;
                let v = box_sum(&sat_l2, x0, y0, x1, y1) / m as f64 - mean_l * mean_l;
                if v < best_var {
                    best_var = v;
                    bx0 = x0;
                    by0 = y0;
                    bx1 = x1;
                    by1 = y1;
                    best_cnt = m;
                }
            }
            let mut o_r = box_sum(&sat_r, bx0, by0, bx1, by1) / best_cnt as f64;
            let mut o_g = box_sum(&sat_g, bx0, by0, bx1, by1) / best_cnt as f64;
            let mut o_b = box_sum(&sat_b, bx0, by0, bx1, by1) / best_cnt as f64;
            if q_step > 0.0 {
                o_r = (o_r / q_step).round() * q_step;
                o_g = (o_g / q_step).round() * q_step;
                o_b = (o_b / q_step).round() * q_step;
            }
            let idx = (y * w + x) << 2;
            if detail < 1.0 {
                dst[idx] = clamp_byte(src[idx] as f64 + (o_r - src[idx] as f64) * detail);
                dst[idx + 1] = clamp_byte(src[idx + 1] as f64 + (o_g - src[idx + 1] as f64) * detail);
                dst[idx + 2] = clamp_byte(src[idx + 2] as f64 + (o_b - src[idx + 2] as f64) * detail);
            } else {
                dst[idx] = clamp_byte(o_r);
                dst[idx + 1] = clamp_byte(o_g);
                dst[idx + 2] = clamp_byte(o_b);
            }
        }
    }
}

pub fn apply_pointillize(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell = (eff.f64_param("cellSize", 10.0).round() as usize).max(3);
    let fill = (eff.f64_param("fill", 60.0) / 100.0).clamp(0.05, 1.0);
    let jitter = clamp01(eff.f64_param("jitter", 60.0) / 100.0);
    let shape = eff.str_param("shape", "circle");
    let [br, bg, bb]: [u8; 3] = match eff.str_param("bg", "white") {
        "black" => [0, 0, 0],
        "cream" => [239, 233, 217],
        "charcoal" => [26, 26, 26],
        _ => [255, 255, 255],
    };

    for i in 0..(w * h) {
        let idx = i << 2;
        dst[idx] = br;
        dst[idx + 1] = bg;
        dst[idx + 2] = bb;
    }

    let hsh = |v: f64| -> f64 { fract(43758.5453 * (127.1 * v).sin()) };
    let cols = (w + cell - 1) / cell;
    let rows = (h + cell - 1) / cell;
    let rad = 0.5 * cell as f64 * fill;

    for gy in 0..rows {
        for gx in 0..cols {
            let seed = (gy * (cols + 1) + gx) as f64;
            let cx = (gx as f64 + 0.5 + (hsh(seed) - 0.5) * jitter) * cell as f64;
            let cy = (gy as f64 + 0.5 + (hsh(seed + 7.0) - 0.5) * jitter) * cell as f64;
            let sx = (cx as isize).clamp(0, w as isize - 1) as usize;
            let sy = (cy as isize).clamp(0, h as isize - 1) as usize;
            let s_idx = (sy * w + sx) << 2;
            let r = src[s_idx] as f64;
            let g = src[s_idx + 1] as f64;
            let b = src[s_idx + 2] as f64;
            if shape == "square" {
                fill_rect_rgb(dst, w, h, cx - rad, cy - rad, cx + rad, cy + rad, r, g, b, 1.0);
            } else {
                fill_circle_aa(dst, w, h, cx, cy, rad, r, g, b, 1.0);
            }
        }
    }
}

pub fn apply_watercolor(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let wash = clamp01(eff.f64_param("wash", 45.0) / 100.0);
    let wobble = (eff.f64_param("wobble", 40.0) / 100.0) * 9.0;
    let edge_amt = clamp01(eff.f64_param("edge", 55.0) / 100.0);
    let grain_amt = (eff.f64_param("grain", 30.0) / 100.0) * 0.4;
    let sat_gain = 0.5 + eff.f64_param("pigment", 60.0) / 100.0;
    let m_rad = (2 + (6.0 * wash).round() as isize).max(1);

    let dst = image.as_mut();
    let mut ch_r = vec![0.0f64; n];
    let mut ch_g = vec![0.0f64; n];
    let mut ch_b = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        ch_r[i] = dst[idx] as f64;
        ch_g[i] = dst[idx + 1] as f64;
        ch_b[i] = dst[idx + 2] as f64;
    }
    gf_box_blur_float(&mut ch_r, w, h, m_rad);
    gf_box_blur_float(&mut ch_g, w, h, m_rad);
    gf_box_blur_float(&mut ch_b, w, h, m_rad);

    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        lum[i] = luma255(ch_r[i], ch_g[i], ch_b[i]);
    }
    let mut edge = vec![0.0f64; n];
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let dx = lum[i + 1] - lum[i - 1];
            let dy = lum[i + w] - lum[i - w];
            edge[i] = (dx.hypot(dy) / 90.0).min(1.0);
        }
    }

    for y in 0..h {
        let yf = y as f64;
        let s_y = (0.031 * yf).sin();
        let c_y = (0.031 * yf).cos();
        let w_y = 0.5 * (0.07 * yf + 1.3).sin();
        let c_y2 = (0.013 * yf).cos();
        let s_y2 = (0.013 * yf).sin();
        for x in 0..w {
            let xf = x as f64;
            let ox = wobble * (s_y * (0.011 * xf).cos() + c_y * (0.011 * xf).sin() + w_y);
            let oy = wobble * ((0.029 * xf).cos() * c_y2 - (0.029 * xf).sin() * s_y2 + 0.5 * (0.05 * xf + 2.1).sin());
            let sx = ((xf + ox) as isize).clamp(0, w as isize - 1) as usize;
            let sy = ((yf + oy) as isize).clamp(0, h as isize - 1) as usize;
            let si = sy * w + sx;
            let dark = 1.0 - edge[si] * edge_amt;
            let mut r = ch_r[si] * dark;
            let mut g = ch_g[si] * dark;
            let mut b = ch_b[si] * dark;

            let mut h_val = (0x1656_67b1u32.wrapping_mul(x as u32)).wrapping_add(0x27d4_eb2fu32.wrapping_mul(y as u32));
            h_val = (h_val ^ (h_val >> 13)).wrapping_mul(0x4bf1_9f61);
            let g_factor = 1.0 - (h_val as f64 / 4_294_967_296.0) * grain_amt;
            r *= g_factor;
            g *= g_factor;
            b *= g_factor;

            let l = luma255(r, g, b);
            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(l + (r - l) * sat_gain);
            dst[idx + 1] = clamp_byte(l + (g - l) * sat_gain);
            dst[idx + 2] = clamp_byte(l + (b - l) * sat_gain);
        }
    }
}

fn make_ngon_unit(sides: usize, scale: f64, start_ang: f64) -> Vec<f64> {
    let mut out = vec![0.0f64; sides * 2];
    for i in 0..sides {
        let a = start_ang + (i as f64 / sides as f64) * TAU;
        out[2 * i] = a.cos() * scale;
        out[2 * i + 1] = a.sin() * scale;
    }
    out
}

pub fn apply_stippling(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let hash_int = |seed: i32| -> f64 {
        let mut x = 0x9e37_79b1u32.wrapping_mul(seed as u32);
        x ^= x >> 13;
        x = 0x4bf1_9f61u32.wrapping_mul(x);
        (x ^ (x >> 16)) as f64 / 4_294_967_296.0
    };

    let u = (0.85 * eff.f64_param("dotSpacing", 11.0)).max(3.0);
    let i_cnt = (((w * h) as f64 / (u * u)).ceil() as usize).min(140000);
    let l_rad = (u / 4.0).round().max(1.0) as isize;
    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma01(src[idx], src[idx + 1], src[idx + 2]);
    }
    gf_box_blur_float(&mut lum, w, h, l_rad);

    let edge_emph = (eff.f64_param("edgeEmphasis", 0.0) / 100.0) * 2.2;
    let e_step = (u / 3.0).round().max(1.0) as usize;
    let base_rad = 0.36 * u * (eff.f64_param("dotSize", 100.0) / 100.0);
    let jitter = eff.f64_param("sizeJitter", 30.0) / 100.0;
    let shape_name = eff.str_param("shape", "circle");
    let mode = eff.str_param("colorMode", "paper");

    let is_source = mode == "source";
    let is_invert_paper = mode == "invertedPaper";
    let [bg_r, bg_g, bg_b]: [u8; 3] = if is_invert_paper { [20, 17, 13] } else { [245, 240, 230] };
    let dst = image.as_mut();
    for i in 0..n {
        let idx = i << 2;
        dst[idx] = bg_r;
        dst[idx + 1] = bg_g;
        dst[idx + 2] = bg_b;
    }

    let [ink_r, ink_g, ink_b]: [f64; 3] = if is_invert_paper {
        [236.0, 229.0, 214.0]
    } else {
        [33.0, 28.0, 21.0]
    };

    let poly_template: Option<Vec<f64>> = match shape_name {
        "triangle" => Some(make_ngon_unit(3, 1.55, -PI / 2.0)),
        "square" => Some(make_ngon_unit(4, 1.25, -PI / 4.0)),
        "diamond" => Some(make_ngon_unit(4, 1.25, -PI / 2.0)),
        "hexagon" => Some(make_ngon_unit(6, 1.1, -PI / 2.0)),
        "star" => {
            let mut out = vec![0.0f64; 20];
            for i in 0..10 {
                let a = -PI / 2.0 + (i as f64 / 10.0) * TAU;
                let rad = if i % 2 == 0 { 1.45 } else { 0.62 };
                out[2 * i] = a.cos() * rad;
                out[2 * i + 1] = a.sin() * rad;
            }
            Some(out)
        }
        "cross" => Some(
            [
                0.36, 0.36, 0.36, 1.0, -0.36, 1.0, -0.36, 0.36, -1.0, 0.36, -1.0, -0.36,
                -0.36, -0.36, -0.36, -1.0, 0.36, -1.0, 0.36, -0.36, 1.0, -0.36, 1.0, 0.36,
            ]
            .iter()
            .map(|&v| v * 1.25)
            .collect(),
        ),
        _ => None,
    };
    let mut poly_scaled = poly_template.as_ref().map(|t| vec![0.0f64; t.len()]);
    let j_pos = 0.55 * u;

    for o in 0..i_cnt {
        let oi = o as i32;
        let a = (0.5 + (o as f64 + 1.0) * 0.7548776662466927) % 1.0;
        let b = (0.5 + (o as f64 + 1.0) * 0.5698402909980532) % 1.0;
        let mut px = a * w as f64 + (hash_int(2 * oi + 11) - 0.5) * j_pos;
        let mut py = b * h as f64 + (hash_int(2 * oi + 12) - 0.5) * j_pos;
        if px < 0.0 {
            px += w as f64;
        } else if px >= w as f64 {
            px -= w as f64;
        }
        if py < 0.0 {
            py += h as f64;
        } else if py >= h as f64 {
            py -= h as f64;
        }

        let ix = (px as usize).min(w - 1);
        let iy = (py as usize).min(h - 1);
        let mut f = 1.0 - lum[iy * w + ix];
        if edge_emph > 0.0 {
            let x0 = ix.saturating_sub(e_step);
            let x1 = if ix + e_step < w { ix + e_step } else { w - 1 };
            let y0 = iy.saturating_sub(e_step);
            let y1 = if iy + e_step < h { iy + e_step } else { h - 1 };
            let gx = lum[iy * w + x1] - lum[iy * w + x0];
            let gy = lum[y1 * w + ix] - lum[y0 * w + ix];
            f += edge_emph * gx.hypot(gy);
        }
        if f <= 0.0 {
            continue;
        }
        if f > 1.0 {
            f = 1.0;
        }
        if (o as f64 + 0.5) / i_cnt as f64 >= f.powf(1.5) {
            continue;
        }

        let rad = base_rad * (0.55 + 0.55 * f) * (1.0 + (hash_int(5 * oi + 3) - 0.5) * 0.9 * jitter);
        if rad <= 0.1 {
            continue;
        }

        let (dr, dg, db) = if is_source {
            let si = (iy * w + ix) << 2;
            let sr = src[si] as f64;
            let sg = src[si + 1] as f64;
            let sb = src[si + 2] as f64;
            let sl = luma255(sr, sg, sb);
            (
                clamp_byte((sl + (sr - sl) * 1.4) * 0.92) as f64,
                clamp_byte((sl + (sg - sl) * 1.4) * 0.92) as f64,
                clamp_byte((sl + (sb - sl) * 1.4) * 0.92) as f64,
            )
        } else {
            (ink_r, ink_g, ink_b)
        };

        if let (Some(tpl), Some(scaled)) = (&poly_template, &mut poly_scaled) {
            let ang = hash_int(3 * oi + 7) * TAU;
            let ca = ang.cos();
            let sa = ang.sin();
            let mut k = 0;
            while k < tpl.len() {
                let vx = tpl[k] * rad;
                let vy = tpl[k + 1] * rad;
                scaled[k] = px + vx * ca - vy * sa;
                scaled[k + 1] = py + vx * sa + vy * ca;
                k += 2;
            }
            fill_polygon_even_odd(dst, w, h, scaled, dr, dg, db, 1.0);
        } else if shape_name == "ring" {
            fill_ring_aa(dst, w, h, px, py, 1.25 * rad, 0.75 * rad, dr, dg, db, 1.0);
        } else {
            fill_circle_aa(dst, w, h, px, py, rad, dr, dg, db, 1.0);
        }
    }
}

pub fn apply_smudge_flow(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let rad = (eff.f64_param("radius", 18.0) / 100.0).max(0.01);
    let init_amp = (eff.f64_param("strength", 100.0) / 100.0) * 0.35;
    let disp_scale = (eff.f64_param("strength", 100.0) / 100.0) * 1.15;
    let color_amt = clamp01(eff.f64_param("colorAmount", 70.0) / 100.0);
    let reveal = ((eff.f64_param("reveal", 40.0) / 100.0) * 0.5).max(0.004);
    let [ar, ag, ab] = parse_hex_rgb(eff.str_param("colorA", "#1a0602"), [26, 6, 2]);
    let [br, bg, bb] = parse_hex_rgb(eff.str_param("colorB", "#ff9a1e"), [255, 154, 30]);

    let mut fx = vec![0.0f64; 65536];
    let mut fy = vec![0.0f64; 65536];
    let aspect = 0.625;
    let u = rad.max(0.004);
    let m_y = u / aspect;
    let inv_u2 = 1.0 / (u * u);

    let strokes = [[0.1, 0.3, 0.62, 0.56], [0.9, 0.58, 0.46, 0.82]];
    for &[x0, y0, x1, y1] in &strokes {
        let dx = (x1 - x0) / 64.0;
        let dy = ((y1 - y0) * aspect) / 64.0;
        let bx = dx * init_amp;
        let by = dy * init_amp;
        for step in 1..=64 {
            let t = step as f64 / 64.0;
            let cx = x0 + (x1 - x0) * t;
            let cy = y0 + (y1 - y0) * t;
            let c_min = ((cx - u) * 256.0).floor().max(0.0) as usize;
            let c_max = (((cx + u) * 256.0).ceil() as usize).min(255);
            let r_min = ((cy - m_y) * 256.0).floor().max(0.0) as usize;
            let r_max = (((cy + m_y) * 256.0).ceil() as usize).min(255);
            for row in r_min..=r_max {
                let oy = ((row as f64 + 0.5) / 256.0 - cy) * aspect;
                for col in c_min..=c_max {
                    let ox = (col as f64 + 0.5) / 256.0 - cx;
                    let d2 = (ox * ox + oy * oy) * inv_u2;
                    if d2 > 1.0 {
                        continue;
                    }
                    let fall = 0.5 + 0.5 * (d2.sqrt() * PI).cos();
                    let idx = (row << 8) + col;
                    fx[idx] += bx * fall;
                    fy[idx] += by * fall;
                }
            }
        }
    }

    let inv_w = 1.0 / w as f64;
    let inv_h = 1.0 / h as f64;
    let inv_reveal = 1.0 / reveal;
    let dst = image.as_mut();

    for y in 0..h {
        let v_coord = y as f64 * inv_h;
        let sy_grid = (256.0 * v_coord - 0.5).clamp(0.0, 254.999);
        let iy = sy_grid as usize;
        let f_gy = sy_grid - iy as f64;
        for x in 0..w {
            let u_coord = x as f64 * inv_w;
            let sx_grid = (256.0 * u_coord - 0.5).clamp(0.0, 254.999);
            let ix = sx_grid as usize;
            let f_gx = sx_grid - ix as f64;
            let c00 = (iy << 8) + ix;
            let c10 = c00 + 1;
            let c01 = c00 + 256;
            let c11 = c01 + 1;
            let w00 = (1.0 - f_gx) * (1.0 - f_gy);
            let w10 = f_gx * (1.0 - f_gy);
            let w01 = (1.0 - f_gx) * f_gy;
            let w11 = f_gx * f_gy;
            let vx = fx[c00] * w00 + fx[c10] * w10 + fx[c01] * w01 + fx[c11] * w11;
            let vy = fy[c00] * w00 + fy[c10] * w10 + fy[c01] * w01 + fy[c11] * w11;

            let smp = gf_sample_bilinear_px(&src, w, h, x as f64 - vx * w as f64 * disp_scale, y as f64 - vy * w as f64 * disp_scale);
            let (mut sr, mut sg, mut sb) = (smp[0], smp[1], smp[2]);

            let mut g_amt = clamp01(vx.hypot(vy) * inv_reveal);
            g_amt = (g_amt * g_amt * (3.0 - 2.0 * g_amt) * color_amt).min(0.72);
            let idx = (y * w + x) << 2;
            if g_amt > 0.001 {
                let lum = luma01(src[idx], src[idx + 1], src[idx + 2]);
                let tr = ar as f64 + (br as f64 - ar as f64) * lum;
                let tg = ag as f64 + (bg as f64 - ag as f64) * lum;
                let tb = ab as f64 + (bb as f64 - ab as f64) * lum;
                sr += (tr - sr) * g_amt;
                sg += (tg - sg) * g_amt;
                sb += (tb - sb) * g_amt;
            }
            dst[idx] = clamp_byte(sr);
            dst[idx + 1] = clamp_byte(sg);
            dst[idx + 2] = clamp_byte(sb);
        }
    }
}

// ============================================================================
// 25. Lick — Wet Mixed Media Bleed & Pigment Swipe
// ============================================================================
pub fn apply_lick(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_len = 1.0 + 14.0 * clamp01(eff.f32_param("smearLength", 55.0) as f64 / 100.0);
    let u_wet = clamp01(eff.f32_param("wetness", 60.0) as f64 / 100.0);
    let ang = (eff.f32_param("angle", 25.0) as f64 * PI) / 180.0;
    let u_bleed = clamp01(eff.f32_param("bleedEdge", 50.0) as f64 / 100.0);
    let u_mix = clamp01(eff.f32_param("pigmentMix", 75.0) as f64 / 100.0);
    let u_grain = clamp01(eff.f32_param("grain", 35.0) as f64 / 100.0);

    let cos_a = ang.cos();
    let sin_a = ang.sin();

    let mut blur_r = vec![0.0f64; n];
    let mut blur_g = vec![0.0f64; n];
    let mut blur_b = vec![0.0f64; n];
    for i in 0..n {
        let idx = i * 4;
        blur_r[i] = src[idx] as f64;
        blur_g[i] = src[idx + 1] as f64;
        blur_b[i] = src[idx + 2] as f64;
    }
    let b_rad = (1.0 + u_wet * 4.0).round().max(1.0) as isize;
    gf_box_blur_float(&mut blur_r, w, h, b_rad);
    gf_box_blur_float(&mut blur_g, w, h, b_rad);
    gf_box_blur_float(&mut blur_b, w, h, b_rad);

    let taps = 7usize;
    let max_x = (w.saturating_sub(1)) as f64;
    let max_y = (h.saturating_sub(1)) as f64;

    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let idx = i * 4;
            let sr = src[idx] as f64;
            let sg = src[idx + 1] as f64;
            let sb = src[idx + 2] as f64;

            let f = gf_fbm(x as f64 * 0.025, y as f64 * 0.025);
            let jitter = (gf_vnoise_xy(x as f64 * 0.14, y as f64 * 0.14) - 0.5) * 1.4;
            let stroke_ang = ang + (f - 0.5) * 1.15 * u_wet;
            let dx = stroke_ang.cos();
            let dy = stroke_ang.sin();

            let mut acc_r = 0.0f64;
            let mut acc_g = 0.0f64;
            let mut acc_b = 0.0f64;
            let mut w_sum = 0.0f64;
            for t in 0..taps {
                let frac = (t as f64 / (taps - 1) as f64) - 0.35;
                let step_dist = frac * u_len * (0.6 + 0.8 * f) + jitter * u_wet;
                let sx = (x as f64 - dx * step_dist).clamp(0.0, max_x);
                let sy = (y as f64 - dy * step_dist).clamp(0.0, max_y);
                let smp = gf_sample_bilinear_px(&src, w, h, sx, sy);
                let lum = luma255(smp[0], smp[1], smp[2]) / 255.0;
                let tap_w = (1.15 - lum * 0.55 * u_wet) * (1.0 - frac.abs() * 0.45);
                acc_r += smp[0] * tap_w;
                acc_g += smp[1] * tap_w;
                acc_b += smp[2] * tap_w;
                w_sum += tap_w;
            }

            let denom = w_sum.max(1e-5);
            let sw_r = acc_r / denom;
            let sw_g = acc_g / denom;
            let sw_b = acc_b / denom;

            let edge_delta = ((sw_r - blur_r[i]).abs() + (sw_g - blur_g[i]).abs() + (sw_b - blur_b[i]).abs()) / 765.0;
            let edge_ring = smoothstep(0.03, 0.28, edge_delta) * u_bleed;

            let tooth = (gf_hash21_xy(x as f64 * 0.75 + cos_a, y as f64 * 0.75 + sin_a) - 0.5) * 34.0 * u_grain;
            let out_r = mix(sr, mix(sw_r, blur_r[i], u_wet * 0.38), u_mix);
            let out_g = mix(sg, mix(sw_g, blur_g[i], u_wet * 0.38), u_mix);
            let out_b = mix(sb, mix(sw_b, blur_b[i], u_wet * 0.38), u_mix);

            let darken = 1.0 - edge_ring * 0.32;
            dst[idx] = clamp_byte(out_r * darken + tooth);
            dst[idx + 1] = clamp_byte(out_g * darken + tooth);
            dst[idx + 2] = clamp_byte(out_b * darken + tooth);
        }
    }
}

// ============================================================================
// 26. Stress Relief — Impasto & Crackle Relief
// ============================================================================
pub fn apply_stress_relief(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_relief = clamp01(eff.f32_param("relief", 65.0) as f64 / 100.0);
    let u_crackle = clamp01(eff.f32_param("crackle", 45.0) as f64 / 100.0);
    let u_impasto = clamp01(eff.f32_param("impasto", 55.0) as f64 / 100.0);
    let u_speckle = clamp01(eff.f32_param("speckle", 40.0) as f64 / 100.0);
    let u_warmth = clamp01(eff.f32_param("warmth", 25.0) as f64 / 100.0);
    let ang = (eff.f32_param("lightAngle", 135.0) as f64 * PI) / 180.0;

    let lx = ang.cos();
    let ly = ang.sin();
    let l_len = (lx * lx + ly * ly + 1.21).sqrt().max(1e-8);
    let nlx = lx / l_len;
    let nly = ly / l_len;
    let nlz = 1.1 / l_len;

    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i * 4;
        lum[i] = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64) / 255.0;
    }
    let mut paint_body = lum.clone();
    let b_rad = (1.0 + u_impasto * 3.0).round().max(1.0) as isize;
    gf_box_blur_float(&mut paint_body, w, h, b_rad);

    let voronoi_crackle = |px: f64, py: f64| -> f64 {
        let ix = px.floor();
        let iy = py.floor();
        let fx = px - ix;
        let fy = py - iy;
        let mut d1 = 99.0f64;
        let mut d2 = 99.0f64;
        for j in -1..=1 {
            for i in -1..=1 {
                let o = gf_hash22(ix + i as f64, iy + j as f64);
                let rx = i as f64 + o[0] - fx;
                let ry = j as f64 + o[1] - fy;
                let dist = rx.hypot(ry);
                if dist < d1 {
                    d2 = d1;
                    d1 = dist;
                } else if dist < d2 {
                    d2 = dist;
                }
            }
        }
        d2 - d1
    };

    for y in 0..h {
        let y0 = y.saturating_sub(1);
        let y1 = (y + 1).min(h - 1);
        for x in 0..w {
            let x0 = x.saturating_sub(1);
            let x1 = (x + 1).min(w - 1);
            let i = y * w + x;
            let idx = i * 4;

            let h_r = paint_body[y * w + x1] * 0.65 + lum[y * w + x1] * 0.35;
            let h_l = paint_body[y * w + x0] * 0.65 + lum[y * w + x0] * 0.35;
            let h_d = paint_body[y1 * w + x] * 0.65 + lum[y1 * w + x] * 0.35;
            let h_u = paint_body[y0 * w + x] * 0.65 + lum[y0 * w + x] * 0.35;

            let gx = (h_r - h_l) * (2.5 + 8.5 * u_relief);
            let gy = (h_d - h_u) * (2.5 + 8.5 * u_relief);
            let n_len = (gx * gx + gy * gy + 1.0).sqrt().max(1e-8);
            let nx = -gx / n_len;
            let ny = -gy / n_len;
            let nz = 1.0 / n_len;

            let ndl = nx * nlx + ny * nly + nz * nlz;
            let shade = 0.85 + 0.42 * ndl * u_relief;
            let ridge_spec = ndl.max(0.0).powf(14.0) * 38.0 * u_impasto;

            let seam = voronoi_crackle(x as f64 * 0.055, y as f64 * 0.055);
            let crack_mask = (1.0 - smoothstep(0.015, 0.095, seam)) * u_crackle;

            let grad_mag = (h_r - h_l).hypot(h_d - h_u);
            let speck_rand = gf_hash21_xy(x as f64 * 1.13, y as f64 * 1.13);
            let spk = if speck_rand > 0.94 {
                -(speck_rand - 0.94) * 1400.0 * u_speckle * (0.4 + grad_mag * 2.0)
            } else {
                0.0
            };

            let s_r = src[idx] as f64;
            let s_g = src[idx + 1] as f64;
            let s_b = src[idx + 2] as f64;
            let mix_amt = 0.65 + 0.35 * u_impasto;
            let base_r = mix(s_r, s_r * shade, mix_amt);
            let base_g = mix(s_g, s_g * shade, mix_amt);
            let base_b = mix(s_b, s_b * shade, mix_amt);

            let r = base_r + ridge_spec + spk - crack_mask * 48.0;
            let g = base_g + ridge_spec * 0.96 + spk - crack_mask * 52.0;
            let b = base_b + ridge_spec * 0.88 + spk - crack_mask * 56.0;

            dst[idx] = clamp_byte(mix(r, r * 1.08 + 10.0, u_warmth * 0.65));
            dst[idx + 1] = clamp_byte(mix(g, g * 1.02 + 4.0, u_warmth * 0.65));
            dst[idx + 2] = clamp_byte(mix(b, b * 0.88 - 6.0, u_warmth * 0.65));
        }
    }
}
