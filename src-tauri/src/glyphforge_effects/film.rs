use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// 1. Glass Orb (1w_w6bk2u9ijc.js renderGlassOrb)
// ============================================================================
#[inline]
fn mirror_px(t: f64, max_val: f64) -> f64 {
    if max_val <= 0.0 {
        return 0.0;
    }
    let mut v = if t < 0.0 { -t } else { t };
    let span = max_val * 2.0;
    if v > span {
        v %= span;
    }
    if v > max_val {
        span - v
    } else {
        v
    }
}

#[inline]
fn sample_mirror_ch(src: &[u8], w: usize, h: usize, x: f64, y: f64, ch: usize) -> f64 {
    let lx = mirror_px(x, (w - 1) as f64);
    let ly = mirror_px(y, (h - 1) as f64);
    let x0 = lx as usize;
    let y0 = ly as usize;
    let x1 = if x0 + 1 < w { x0 + 1 } else { x0 };
    let y1 = if y0 + 1 < h { y0 + 1 } else { y0 };
    let tx = lx - x0 as f64;
    let ty = ly - y0 as f64;
    let m0 = (y0 * w + x0) * 4 + ch;
    let m1 = (y0 * w + x1) * 4 + ch;
    let m2 = (y1 * w + x0) * 4 + ch;
    let m3 = (y1 * w + x1) * 4 + ch;
    let a = src[m0] as f64 + (src[m1] as f64 - src[m0] as f64) * tx;
    let b = src[m2] as f64 + (src[m3] as f64 - src[m2] as f64) * tx;
    a + (b - a) * ty
}

pub fn apply_glass_orb(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let wf = w as f64;
    let hf = h as f64;
    let m_edge = 0.0165;
    let c = wf.min(hf);
    let cx = wf * (eff.f32_param("orbX", 50.0) as f64 / 100.0);
    let cy = hf * (eff.f32_param("orbY", 50.0) as f64 / 100.0);
    let p = eff.f32_param("orbSize", 55.0) as f64 / 100.0;
    let g = c * (0.18 + 0.34 * p);
    let w_edge = ((p - 0.55) / 0.45).max(0.0);
    let corner_r = cx.max(wf - cx).hypot(cy.max(hf - cy));
    let b = g + (corner_r * 1.03 - g).max(0.0) * w_edge * w_edge;
    if b <= 0.001 {
        return;
    }

    let orb_refraction = eff.f32_param("orbRefraction", 55.0) as f64 / 100.0;
    let orb_chroma = eff.f32_param("orbChroma", 80.0) as f64 / 100.0;
    let orb_rim = eff.f32_param("orbRim", 60.0) as f64 / 100.0;

    let src = image.as_raw().to_vec();
    let dst = image.as_mut();

    let ambient_dim = 0.64;
    let shadow_strength = 0.5;
    let contrast_boost = 1.35;
    let green_bias = 130.0;
    let blue_bias = 140.0;
    let inv_b = 1.0 / b;

    let shadow_cx = cx + 0.05 * b;
    let shadow_cy = cy + 0.05 * b;
    let light_den = 0.45f64.sqrt();
    let lx = -0.3 / light_den;
    let ly = -0.6 / light_den;
    let lz = 0.74;

    let refract_amp = 0.2 * orb_refraction;
    let chroma_throw = orb_chroma * b * 0.34;
    let rim_gain = 0.4 + 0.9 * orb_rim;
    let refract_throw = b * (0.9 + 0.6 * orb_refraction);
    let k_in = (1.0 - m_edge) * (1.0 - m_edge);
    let j_out = (1.0 + m_edge) * (1.0 + m_edge);

    let mut dim_lut = [0u8; 256];
    for (i, slot) in dim_lut.iter_mut().enumerate() {
        *slot = clamp_byte(i as f64 * ambient_dim);
    }

    let bound_r = 1.15 * b + 2.0;
    let x_min = (cx.min(shadow_cx) - bound_r).floor().max(0.0) as usize;
    let x_max = (cx.max(shadow_cx) + bound_r).ceil().min(wf) as usize;
    let y_min = (cy.min(shadow_cy) - bound_r).floor().max(0.0) as usize;
    let y_max = (cy.max(shadow_cy) + bound_r).ceil().min(hf) as usize;

    let mut fill_dim = |xs: usize, xe: usize, ys: usize, ye: usize| {
        for yy in ys..ye {
            let mut idx = (yy * w + xs) * 4;
            for _ in xs..xe {
                dst[idx] = dim_lut[src[idx] as usize];
                dst[idx + 1] = dim_lut[src[idx + 1] as usize];
                dst[idx + 2] = dim_lut[src[idx + 2] as usize];
                idx += 4;
            }
        }
    };
    fill_dim(0, w, 0, y_min);
    fill_dim(0, w, y_max, h);
    fill_dim(0, x_min, y_min, y_max);
    fill_dim(x_max, w, y_min, y_max);

    let span_x = x_max.saturating_sub(x_min);
    let mut x_trig = vec![0.0f64; span_x * 6];
    for (k_idx, x) in (x_min..x_max).enumerate() {
        let a = (x as f64 - cx) * inv_b;
        let l5 = 5.0 * a;
        let k = k_idx * 6;
        x_trig[k] = (9.0 * a).sin();
        x_trig[k + 1] = (6.0 * a).sin();
        x_trig[k + 2] = l5.sin();
        x_trig[k + 3] = l5.cos();
        x_trig[k + 4] = l5.cos();
        x_trig[k + 5] = l5.sin();
    }

    for y in y_min..y_max {
        let ny = (y as f64 - cy) * inv_b;
        let ny2 = ny * ny;
        let c9y = (9.0 * ny).cos();
        let c6y = (6.0 * ny).cos();
        let s5y = (5.0 * ny).sin();
        let c5y = (5.0 * ny).cos();
        let sdy = (y as f64 - shadow_cy) * inv_b;
        let sdy2 = sdy * sdy;
        let mut idx = (y * w + x_min) * 4;

        for (xt_idx, x) in (x_min..x_max).enumerate() {
            let xt = xt_idx * 6;
            let nx = (x as f64 - cx) * inv_b;
            let r2 = nx * nx + ny2;
            let inside = if r2 <= k_in {
                true
            } else if r2 >= j_out {
                false
            } else {
                let theta = ny.atan2(nx);
                let edge_r = 1.0 + 0.01 * (4.0 * theta).sin() + 0.006 * (7.0 * theta).cos();
                r2 <= edge_r * edge_r
            };

            if inside {
                let g_clamp = if r2 < 1.0 { r2 } else { 1.0 };
                let wz = (1.0 - g_clamp).sqrt();
                let rip_x = 0.6 * x_trig[xt]
                    + 0.4 * c6y
                    + 0.3 * (x_trig[xt + 2] * c5y - x_trig[xt + 3] * s5y);
                let rip_y = 0.6 * c9y
                    + 0.4 * x_trig[xt + 1]
                    + 0.3 * (x_trig[xt + 4] * c5y - x_trig[xt + 5] * s5y);

                let mut rx = nx + rip_x * refract_amp;
                let mut ry = ny + rip_y * refract_amp;
                let mut rz = wz;
                let norm = (rx * rx + ry * ry + rz * rz).sqrt();
                let inv_norm = if norm > 0.0 { 1.0 / norm } else { 1.0 };
                rx *= inv_norm;
                ry *= inv_norm;
                rz *= inv_norm;

                let disp_x = 2.0 * rz * rx;
                let disp_y = 2.0 * rz * ry;
                let sample_x = cx + disp_x * refract_throw;
                let sample_y = cy + disp_y * refract_throw;
                let chroma_l = chroma_throw * g_clamp;

                let (mut cr, mut cg, mut cb) = if chroma_l == 0.0 {
                    (
                        sample_mirror_ch(&src, w, h, sample_x, sample_y, 0),
                        sample_mirror_ch(&src, w, h, sample_x, sample_y, 1),
                        sample_mirror_ch(&src, w, h, sample_x, sample_y, 2),
                    )
                } else {
                    (
                        sample_mirror_ch(&src, w, h, sample_x + disp_x * chroma_l, sample_y + disp_y * chroma_l, 0),
                        sample_mirror_ch(&src, w, h, sample_x, sample_y, 1),
                        sample_mirror_ch(&src, w, h, sample_x - disp_x * chroma_l, sample_y - disp_y * chroma_l, 2),
                    )
                };

                cr = (cr - 128.0) * contrast_boost + 128.0;
                cg = (cg - 128.0) * contrast_boost + green_bias;
                cb = (cb - 128.0) * contrast_boost + blue_bias;

                let mut ndotl = rx * lx + ry * ly + rz * lz;
                if ndotl < 0.0 {
                    ndotl = 0.0;
                }
                let n2 = ndotl * ndotl;
                let rim_f = 1.0 - rz;
                let spec = (n2 * n2 * n2 * 0.32 + rim_f * rim_f * rim_f * rim_gain) * 255.0;

                dst[idx] = clamp_byte(cr + spec);
                dst[idx + 1] = clamp_byte(cg + spec);
                dst[idx + 2] = clamp_byte(cb + spec);
            } else {
                let sdx = (x as f64 - shadow_cx) * inv_b;
                let sr2 = sdx * sdx + sdy2;
                if sr2 < 1.3225 {
                    let mut t = ambient_dim;
                    if sr2 > 1.0 {
                        let fade = (1.15 - sr2.sqrt()) / 0.15;
                        t *= 1.0 - shadow_strength * fade.max(0.0);
                    } else {
                        t *= 1.0 - shadow_strength;
                    }
                    dst[idx] = clamp_byte(src[idx] as f64 * t);
                    dst[idx + 1] = clamp_byte(src[idx + 1] as f64 * t);
                    dst[idx + 2] = clamp_byte(src[idx + 2] as f64 * t);
                } else {
                    dst[idx] = dim_lut[src[idx] as usize];
                    dst[idx + 1] = dim_lut[src[idx + 1] as usize];
                    dst[idx + 2] = dim_lut[src[idx + 2] as usize];
                }
            }
            idx += 4;
        }
    }
}

// ============================================================================
// 2. Fluted Glass (SPEC.md Shader #49 renderPaperFluted)
// ============================================================================
#[inline]
fn fluted_value_noise(sx: f64, sy: f64) -> f64 {
    let ix = sx.floor();
    let iy = sy.floor();
    let fx = sx - ix;
    let fy = sy - iy;
    let a = gf_hash21(ix, iy);
    let b = gf_hash21(ix + 1.0, iy);
    let c = gf_hash21(ix, iy + 1.0);
    let d = gf_hash21(ix + 1.0, iy + 1.0);
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    mix(mix(a, b, ux), mix(c, d, ux), uy)
}

#[inline]
fn smooth_fract_cpu(x: f64, aa_width: f64) -> f64 {
    let f = fract(x);
    let w = aa_width.max(0.0005);
    let edge = (f - 0.5).abs() - 0.5;
    let band = smoothstep(-w, w, edge);
    mix(f, 1.0 - f, band)
}

pub fn apply_fluted_glass(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let blur_amt = clamp01(eff.f32_param("blur", 0.0) as f64);
    let blur_src = if blur_amt > 0.01 {
        let mut out = src.clone();
        let sigma = mix(0.0, 18.0, blur_amt);
        let rad = (sigma.ceil() as isize).clamp(1, 20);
        let two_s2 = 2.0 * sigma * sigma;
        for y in 0..h {
            for x in 0..w {
                let mut ar = 0.0;
                let mut ag = 0.0;
                let mut ab = 0.0;
                let mut w_sum = 0.0;
                for k in -rad..=rad {
                    let sy = (y as isize + k).clamp(0, h as isize - 1) as usize;
                    let wt = (-((k * k) as f64) / two_s2).exp();
                    let idx = (sy * w + x) * 4;
                    ar += src[idx] as f64 * wt;
                    ag += src[idx + 1] as f64 * wt;
                    ab += src[idx + 2] as f64 * wt;
                    w_sum += wt;
                }
                let out_idx = (y * w + x) * 4;
                out[out_idx] = clamp_byte(ar / w_sum);
                out[out_idx + 1] = clamp_byte(ag / w_sum);
                out[out_idx + 2] = clamp_byte(ab / w_sum);
            }
        }
        out
    } else {
        src
    };

    let u_size = clamp01(eff.f32_param("size", 0.5) as f64);
    let u_shadows = clamp01(eff.f32_param("shadows", 0.25) as f64);
    let u_angle = eff.f32_param("angle", 0.0) as f64;
    let u_stretch = clamp01(eff.f32_param("stretch", 0.0) as f64);
    let u_distortion = clamp01(eff.f32_param("distortion", 0.5) as f64);
    let u_highlights = clamp01(eff.f32_param("highlights", 0.1) as f64);
    let u_shift = (eff.f32_param("shift", 0.0) as f64).clamp(-1.0, 1.0);
    let u_edges = clamp01(eff.f32_param("edges", 0.25) as f64);
    let u_grain_mixer = clamp01(eff.f32_param("grainMixer", 0.0) as f64);
    let u_grain_overlay = clamp01(eff.f32_param("grainOverlay", 0.0) as f64);

    let u_shape = match eff.str_param("shape", "lines") {
        "linesIrregular" => 2,
        "wave" => 3,
        "zigzag" => 4,
        "pattern" => 5,
        _ => 1,
    };
    let u_dist_shape = match eff.str_param("distortionShape", "prism") {
        "lens" => 2,
        "contour" => 3,
        "cascade" => 4,
        "flat" => 5,
        _ => 1,
    };

    let pattern_rotation = (-u_angle * PI) / 180.0;
    let cos_r = pattern_rotation.cos();
    let sin_r = pattern_rotation.sin();
    let cos_neg = cos_r;
    let sin_neg = -sin_r;
    let pattern_size = mix(200.0, 5.0, u_size);
    let aspect = w as f64 / h.max(1) as f64;

    let rotate_aspect = |px: f64, py: f64, c: f64, s: f64| -> (f64, f64) {
        let sx = px * aspect;
        let rx = sx * c - py * s;
        let ry = sx * s + py * c;
        (rx / aspect, ry)
    };

    let fwidth_approx = pattern_size / w.max(1) as f64;
    let inv_w = 1.0 / w.max(1) as f64;
    let inv_h = 1.0 / h.max(1) as f64;
    let dudx = inv_w;
    let dudy = inv_h;

    let sample_premul = |u: f64, v: f64| -> [f64; 4] {
        if !(0.0..=1.0).contains(&u) || !(0.0..=1.0).contains(&v) {
            return [0.0, 0.0, 0.0, 0.0];
        }
        let fx = u * (w - 1) as f64;
        let fy = v * (h - 1) as f64;
        let x0 = fx as usize;
        let y0 = fy as usize;
        let x1 = if x0 + 1 < w { x0 + 1 } else { x0 };
        let y1 = if y0 + 1 < h { y0 + 1 } else { y0 };
        let tx = fx - x0 as f64;
        let ty = fy - y0 as f64;
        let i00 = (y0 * w + x0) * 4;
        let i10 = (y0 * w + x1) * 4;
        let i01 = (y1 * w + x0) * 4;
        let i11 = (y1 * w + x1) * 4;
        let r = mix(
            mix(blur_src[i00] as f64, blur_src[i10] as f64, tx),
            mix(blur_src[i01] as f64, blur_src[i11] as f64, tx),
            ty,
        ) / 255.0;
        let g = mix(
            mix(blur_src[i00 + 1] as f64, blur_src[i10 + 1] as f64, tx),
            mix(blur_src[i01 + 1] as f64, blur_src[i11 + 1] as f64, tx),
            ty,
        ) / 255.0;
        let b = mix(
            mix(blur_src[i00 + 2] as f64, blur_src[i10 + 2] as f64, tx),
            mix(blur_src[i01 + 2] as f64, blur_src[i11 + 2] as f64, tx),
            ty,
        ) / 255.0;
        [r, g, b, 1.0]
    };

    let get_uv_frame = |u: f64, v: f64, softness: f64| -> f64 {
        let aax = 2.0 * inv_w;
        let aay = 2.0 * inv_h;
        let left = smoothstep(0.0, aax + softness, u);
        let right = 1.0 - smoothstep(1.0 - softness - aax, 1.0, u);
        let bottom = smoothstep(0.0, aay + softness, v);
        let top = 1.0 - smoothstep(1.0 - softness - aay, 1.0, v);
        left * right * bottom * top
    };

    let dst = image.as_mut();
    for y in 0..h {
        let v_img = (y as f64 + 0.5) * inv_h;
        let row = y * w;
        for x in 0..w {
            let u_img = (x as f64 + 0.5) * inv_w;
            let (ru, rv) = rotate_aspect(
                (u_img - 0.5) * pattern_size,
                (v_img - 0.5) * pattern_size,
                cos_r,
                sin_r,
            );

            let pattern_y = rv / aspect;
            let curve = if u_shape == 5 {
                0.5 + 0.5 * (0.5 * PI * ru).sin() * (0.5 * PI * pattern_y).cos()
            } else if u_shape == 4 {
                10.0 * (fract(0.1 * pattern_y) - 0.5).abs()
            } else if u_shape == 3 {
                4.0 * (0.23 * pattern_y).sin()
            } else if u_shape == 2 {
                0.5 + 0.5 * (0.5 * ru).sin() * (1.7 * ru).sin()
            } else {
                0.0
            };

            let uv_to_fract_x = ru + curve;
            let mut fract_orig_x = fract(ru);
            let fract_orig_y = fract(rv);
            let floor_orig_x = ru.floor();
            let floor_orig_y = rv.floor();

            let mut xx = smooth_fract_cpu(uv_to_fract_x, fwidth_approx);
            let x_non_smooth = fract(uv_to_fract_x) + 0.0001;

            let highlights_width = 2.0 * fwidth_approx.max(0.001);
            let mut highlights = smoothstep(0.0, highlights_width, x_non_smooth)
                * smoothstep(1.0, 1.0 - highlights_width, x_non_smooth);
            highlights = clamp01((1.0 - highlights) * u_highlights);

            let mut shadows = xx.powf(1.3);
            let mut dist;
            let mut frame_fade;
            let mut aa = fwidth_approx.max(0.0001);

            if u_dist_shape == 1 {
                dist = -(1.5 * xx).powf(3.0) + (0.5 - u_shift);
                frame_fade = (1.5 * xx).powf(3.0);
                aa = aa.max(0.2) + mix(0.2, 0.0, u_size);
                let fade_x = smoothstep(0.0, aa, x_non_smooth) * smoothstep(1.0, 1.0 - aa, x_non_smooth);
                dist = mix(0.5, dist, fade_x);
            } else if u_dist_shape == 2 {
                dist = 2.0 * xx * xx - (0.5 + u_shift);
                frame_fade = (xx - 0.5).abs().powf(4.0);
                aa = aa.max(0.2) + mix(0.2, 0.0, u_size);
                let fade_x = smoothstep(0.0, aa, x_non_smooth) * smoothstep(1.0, 1.0 - aa, x_non_smooth);
                dist = mix(0.5, dist, fade_x);
                frame_fade = mix(1.0, frame_fade, 0.5 * fade_x);
            } else if u_dist_shape == 3 {
                dist = (2.0 * (x_non_smooth - 0.5)).powf(6.0) - 0.25 - u_shift;
                frame_fade = 1.0 - 2.0 * (xx - 0.4).abs().powf(2.0);
                aa = 0.15 + mix(0.1, 0.0, u_size);
                let fade_x = smoothstep(0.0, aa, x_non_smooth) * smoothstep(1.0, 1.0 - aa, x_non_smooth);
                frame_fade = mix(1.0, frame_fade, fade_x);
            } else if u_dist_shape == 4 {
                xx = x_non_smooth;
                dist = ((xx + 0.25) * TAU).sin();
                shadows = 0.5 + 0.5 * (dist.clamp(-1.0, 1.0).asin() / (0.5 * PI));
                dist = dist * 0.5 - u_shift;
                frame_fade = 0.5 + 0.5 * (xx * TAU).sin();
            } else {
                dist = -xx.abs().powf(0.2) * xx + 0.33 - 3.0 * u_shift;
                dist *= 0.33;
                frame_fade = 0.3 * smoothstep(0.0, 1.0, xx);
                shadows = xx.powf(2.5);
                aa = aa.max(0.1) + mix(0.1, 0.0, u_size);
                let fade_x = smoothstep(0.0, aa, x_non_smooth) * smoothstep(1.0, 1.0 - aa, x_non_smooth);
                dist *= fade_x;
            }

            let grain_ux = (u_img - 0.5) * (0.8 / dudx) + 0.5;
            let grain_uy = (v_img - 0.5) * (0.8 / dudy) + 0.5;
            if u_grain_mixer > 0.0 {
                let mut g = fluted_value_noise(grain_ux, grain_uy);
                g = smoothstep(0.4, 0.7, g) * u_grain_mixer;
                dist = mix(dist, 0.0, g);
            }

            shadows = clamp01(shadows.min(1.0) * u_shadows * u_shadows);
            dist *= 3.0 * u_distortion;
            frame_fade *= u_distortion;

            fract_orig_x += dist;
            let (rfx, rfy) = rotate_aspect(floor_orig_x, floor_orig_y, cos_neg, sin_neg);
            let (rpx, rpy) = rotate_aspect(fract_orig_x, fract_orig_y, cos_neg, sin_neg);

            let su = (rfx + rpx) / pattern_size + 0.5;
            let mut sv = (rfy + rpy) / pattern_size + 0.5;

            let edge_distortion = mix(0.0, 0.04, u_edges) + 0.06 * frame_fade * u_edges;
            let frame = get_uv_frame(su, sv, edge_distortion);

            if u_stretch > 0.0 {
                let mut st = 1.0 - smoothstep(0.0, 0.5, x_non_smooth) * smoothstep(1.0, 0.5, x_non_smooth);
                st = st * st * get_uv_frame(su, sv, 0.1 + 0.05 * frame_fade);
                sv = mix(sv, 0.5, u_stretch * st);
            }

            let [img_r, img_g, img_b, _img_a] = sample_premul(su, sv);

            let mut col_r = highlights;
            let mut col_g = highlights;
            let mut col_b = highlights;
            let mut op = highlights;

            let sh = mix(shadows, 0.0, highlights);
            col_r = clamp01(mix(col_r, 0.0, 0.5 * sh));
            col_g = clamp01(mix(col_g, 0.0, 0.5 * sh));
            col_b = clamp01(mix(col_b, 0.0, 0.5 * sh));
            op = clamp01(op + sh);

            col_r += img_r * (1.0 - op) * frame;
            col_g += img_g * (1.0 - op) * frame;
            col_b += img_b * (1.0 - op) * frame;

            if u_grain_overlay > 0.0 {
                let c1 = 1.0f64.cos();
                let s1 = 1.0f64.sin();
                let c2 = 2.0f64.cos();
                let s2 = 2.0f64.sin();
                let g1 = fluted_value_noise(
                    grain_ux * c1 - grain_uy * s1 + 3.0,
                    grain_ux * s1 + grain_uy * c1 + 3.0,
                );
                let g2 = fluted_value_noise(
                    grain_ux * c2 - grain_uy * s2 - 1.0,
                    grain_ux * s2 + grain_uy * c2 - 1.0,
                );
                let go = mix(g1, g2, 0.5).powf(1.3);
                let gv = go * 2.0 - 1.0;
                let g_col = if gv >= 0.0 { 1.0 } else { 0.0 };
                let g_str = (u_grain_overlay * gv.abs()).powf(0.8);
                col_r = mix(col_r, g_col, 0.35 * g_str);
                col_g = mix(col_g, g_col, 0.35 * g_str);
                col_b = mix(col_b, g_col, 0.35 * g_str);
            }

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(col_r * 255.0);
            dst[idx + 1] = clamp_byte(col_g * 255.0);
            dst[idx + 2] = clamp_byte(col_b * 255.0);
        }
    }
}

// ============================================================================
// 3. Frosted Glass (1w_w6bk2u9ijc.js renderFrostedGlass)
// ============================================================================
pub fn apply_frosted_glass(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let scatter_pct = eff.f32_param("frostScatter", 45.0) as f64;
    let haze_pct = eff.f32_param("frostHaze", 40.0) as f64;
    let milk = clamp01(eff.f32_param("frostMilk", 14.0) as f64 / 100.0);
    let grain = clamp01(eff.f32_param("frostGrain", 18.0) as f64 / 100.0);
    let scale = eff.f32_param("frostScale", 100.0) as f64 / 100.0;
    let tint = eff.hex_param("frostTint", [255, 255, 255]);
    let tr = tint[0] as f64;
    let tg = tint[1] as f64;
    let tb = tint[2] as f64;

    let max_dim = w.max(h) as f64;
    let w_rad = ((scatter_pct / 100.0) * max_dim * 0.02 * scale).round();
    let b_rad = ((haze_pct / 100.0) * max_dim * 0.015 * scale).round() as isize;

    let src = image.as_raw().to_vec();
    let dst = image.as_mut();

    if w_rad > 0.0 {
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let dx = (2.0 * gf_hash_int_2d(x as i32, y as i32) - 1.0) * w_rad;
                let dy = (2.0 * gf_hash_int_2d(x as i32, y as i32 + 9871) - 1.0) * w_rad;
                let sx = ((x as f64 + dx) as isize).clamp(0, w as isize - 1) as usize;
                let sy = ((y as f64 + dy) as isize).clamp(0, h as isize - 1) as usize;
                let s_idx = (sy * w + sx) * 4;
                let d_idx = (row + x) * 4;
                dst[d_idx] = src[s_idx];
                dst[d_idx + 1] = src[s_idx + 1];
                dst[d_idx + 2] = src[s_idx + 2];
            }
        }
    }

    if b_rad >= 1 {
        gf_box_blur_rgba(dst, w, h, b_rad);
    }

    if milk > 0.0 || grain > 0.0 {
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let idx = (row + x) * 4;
                if milk > 0.0 {
                    dst[idx] = clamp_byte(dst[idx] as f64 + (tr - dst[idx] as f64) * milk);
                    dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + (tg - dst[idx + 1] as f64) * milk);
                    dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + (tb - dst[idx + 2] as f64) * milk);
                }
                if grain > 0.0 {
                    let n = (gf_hash_int_2d(3 * x as i32 + 17, 7 * y as i32) - 0.5) * 255.0 * grain;
                    dst[idx] = clamp_byte(dst[idx] as f64 + n);
                    dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + n);
                    dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + n);
                }
            }
        }
    }
}

// ============================================================================
// 4. Radial Blur (1w_w6bk2u9ijc.js renderRadialBlur)
// ============================================================================
pub fn apply_radial_blur(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let amt = clamp01(eff.f32_param("amount", 40.0) as f64 / 100.0);
    if amt <= 0.001 {
        return;
    }
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cx = (eff.f32_param("centerX", 50.0) as f64 / 100.0) * w as f64;
    let cy = (eff.f32_param("centerY", 50.0) as f64 / 100.0) * h as f64;
    let is_spin = eff.str_param("mode", "zoom") == "spin";

    let mut zoom_scale = [0.0f32; 14];
    let mut spin_cos = [0.0f32; 14];
    let mut spin_sin = [0.0f32; 14];
    for i in 0..14 {
        let f = i as f64 / 13.0 - 0.5;
        if is_spin {
            let ang = f * amt * 0.6;
            spin_cos[i] = ang.cos() as f32;
            spin_sin[i] = ang.sin() as f32;
        } else {
            zoom_scale[i] = (1.0 - f * amt * 0.5) as f32;
        }
    }

    for y in 0..h {
        let dy = y as f64 - cy;
        let row = y * w;
        for x in 0..w {
            let dx = x as f64 - cx;
            let mut ar = 0.0;
            let mut ag = 0.0;
            let mut ab = 0.0;
            for i in 0..14 {
                let (sx, sy) = if is_spin {
                    let c = spin_cos[i] as f64;
                    let s = spin_sin[i] as f64;
                    (cx + dx * c - dy * s, cy + dx * s + dy * c)
                } else {
                    let zs = zoom_scale[i] as f64;
                    (cx + dx * zs, cy + dy * zs)
                };
                let ix = (sx as isize).clamp(0, w as isize - 1) as usize;
                let iy = (sy as isize).clamp(0, h as isize - 1) as usize;
                let p = (iy * w + ix) << 2;
                ar += src[p] as f64;
                ag += src[p + 1] as f64;
                ab += src[p + 2] as f64;
            }
            let d_idx = (row + x) << 2;
            dst[d_idx] = clamp_byte(ar / 14.0);
            dst[d_idx + 1] = clamp_byte(ag / 14.0);
            dst[d_idx + 2] = clamp_byte(ab / 14.0);
        }
    }
}


fn gaussian_blur_planes(src: &[u8], w: usize, h: usize, radius: isize) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let n = w * h;
    let mut r_p = vec![0.0f64; n];
    let mut g_p = vec![0.0f64; n];
    let mut b_p = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        r_p[i] = src[p] as f64;
        g_p[i] = src[p + 1] as f64;
        b_p[i] = src[p + 2] as f64;
    }
    let pass_r = ((radius as f64 / 3.0).round() as isize).max(1);
    if radius >= 1 {
        for _ in 0..3 {
            gf_box_blur_float(&mut r_p, w, h, pass_r);
            gf_box_blur_float(&mut g_p, w, h, pass_r);
            gf_box_blur_float(&mut b_p, w, h, pass_r);
        }
    }
    (r_p, g_p, b_p)
}

fn lg_height(style_id: u8, px: f64, py: f64, splay: f64, reed_wave: f64) -> f64 {
    match style_id {
        0 => {
            let fx = fract(px);
            let fy = fract(py);
            fx.min(1.0 - fx).min(fy.min(1.0 - fy)) * 2.0
        }
        1 => {
            let rx = px + (reed_wave / 100.0) * 0.2 * (py * 1.2).sin();
            let x = fract(rx) * 2.0 - 1.0;
            (1.0 - x * x).max(0.0).sqrt()
        }
        2 => {
            let ix = px.floor();
            let iy = py.floor();
            let fx = px - ix;
            let fy = py - iy;
            let mut min_dist = 1.0f64;
            for ny in -1..=1 {
                for nx in -1..=1 {
                    let h = gf_hash22(ix + nx as f64, iy + ny as f64);
                    let d = (nx as f64 + h[0] - fx).hypot(ny as f64 + h[1] - fy);
                    if d < min_dist {
                        min_dist = d;
                    }
                }
            }
            smoothstep(0.0, 1.0, 1.0 - min_dist)
        }
        3 => {
            let qx = px * 0.25;
            let qy = py * 0.25;
            (gf_grad_noise(qx, qy) + 0.16 * gf_grad_noise(qx * 2.0, qy * 2.0)) * 3.0
        }
        4 => {
            let fx = (fract(px) - 0.5).abs() * 2.0;
            let fy = (fract(py) - 0.5).abs() * 2.0;
            let d = (fx.powi(6) + fy.powi(6)).powf(1.0 / 6.0);
            smoothstep(1.0, 0.6, d)
        }
        5 => {
            let fx = fract(px) - 0.5;
            let fy = fract(py) - 0.5;
            let d = fx.hypot(fy);
            let rings = 0.5 + 0.5 * (d * 26.0).cos();
            rings * smoothstep(0.7, 0.0, d)
        }
        6 => {
            let ix = px.floor();
            let iy = py.floor();
            let fx = px - ix;
            let fy = py - iy;
            let mut d1 = 8.0f64;
            let mut d2 = 8.0f64;
            for ny in -1..=1 {
                for nx in -1..=1 {
                    let h = gf_hash22(ix + nx as f64, iy + ny as f64);
                    let d = (nx as f64 + h[0] - fx).hypot(ny as f64 + h[1] - fy);
                    if d < d1 {
                        d2 = d1;
                        d1 = d;
                    } else if d < d2 {
                        d2 = d;
                    }
                }
            }
            smoothstep(0.0, 0.14, d2 - d1)
        }
        7 => {
            let zig = (fract(py) - 0.5).abs() * 2.0;
            let t = fract(px + zig * 0.5);
            let u = t * 2.0 - 1.0;
            (1.0 - u * u).max(0.0).sqrt()
        }
        8 => {
            let ix = px.floor();
            let iy = py.floor();
            let fx = px - ix;
            let fy = py - iy;
            let mut mh = 0.0f64;
            for ny in -1..=1 {
                for nx in -1..=1 {
                    let h = gf_hash22(ix + nx as f64, iy + ny as f64);
                    if h[0] < 0.55 {
                        continue;
                    }
                    let cx = nx as f64 + 0.25 + h[0] * 0.5;
                    let cy = ny as f64 + 0.25 + h[1] * 0.5;
                    let d = (cx - fx).hypot(cy - fy) / (0.14 + h[1] * 0.22);
                    let cap = (1.0 - d * d).max(0.0).sqrt();
                    if cap > mh {
                        mh = cap;
                    }
                }
            }
            mh
        }
        9 => {
            let fx = fract(px) * 2.0 - 1.0;
            let fy = fract(py) * 2.0 - 1.0;
            (1.0 - fx * fx).max(0.0).sqrt().max((1.0 - fy * fy).max(0.0).sqrt())
        }
        10 => {
            let sx = 1.0;
            let sy = 1.7320508;
            let ax = (px - (px / sx).floor() * sx) - sx * 0.5;
            let ay = (py - (py / sy).floor() * sy) - sy * 0.5;
            let bx = (px + sx * 0.5 - ((px + sx * 0.5) / sx).floor() * sx) - sx * 0.5;
            let by = (py + sy * 0.5 - ((py + sy * 0.5) / sy).floor() * sy) - sy * 0.5;
            let use_a = ax * ax + ay * ay < bx * bx + by * by;
            let gx = (if use_a { ax } else { bx }).abs();
            let gy = (if use_a { ay } else { by }).abs();
            let d = gx.max(gx * 0.5 + gy * 0.8660254);
            smoothstep(0.5, 0.33, d)
        }
        _ => {
            let wp_x = px + 0.1 * (py * 2.7).sin();
            let wp_y = py + 0.1 * (px * 2.7).cos();
            let fx = (fract(wp_x) - 0.5).abs() * 2.0;
            let fy = (fract(wp_y) - 0.5).abs() * 2.0;
            let d = (fx.powf(2.4) + fy.powf(2.4)).powf(1.0 / 2.4).min(1.0);
            let dome = (1.0 - d * d).max(0.0).powf(0.65);
            let sp = (splay / 100.0).clamp(0.0, 2.0);
            dome * smoothstep(1.02 + sp * 0.1, 0.9 - sp * 0.22, d)
        }
    }
}

#[inline]
fn lg_frost_grain(px: f64, py: f64) -> f64 {
    gf_vnoise_xy(px, py) * 0.6 + gf_vnoise_xy(px * 2.3 + 11.0, py * 2.3 + 11.0) * 0.4
}

#[inline]
fn lg_lens_offset(nx: f64, ny: f64, nz: f64, eta: f64, thick: f64) -> [f64; 2] {
    let ndoti = -nz;
    let k = 1.0 - eta * eta * (1.0 - ndoti * ndoti);
    if k < 0.0 {
        return [0.0, 0.0];
    }
    let sqk = k.sqrt();
    let scale_n = -(eta * ndoti + sqk);
    let tx = scale_n * nx;
    let ty = scale_n * ny;
    let tz = -eta + scale_n * nz;
    if tz > -1e-4 {
        return [0.0, 0.0];
    }
    let inv_neg_tz = thick / -tz;
    [tx * inv_neg_tz, ty * inv_neg_tz]
}

pub fn apply_liquid_glass(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_style: u8 = match eff.str_param("style", "hammered") {
        "diamond" => 0,
        "fluted" => 1,
        "hammered" => 2,
        "liquid" => 3,
        "pixel" => 4,
        "ripple" => 5,
        "crackle" => 6,
        "chevron" => 7,
        "seedy" => 8,
        "cross" => 9,
        "hexagon" => 10,
        "jello" => 11,
        _ => 2,
    };
    let u_scale_norm = clamp01(eff.f64_param("scale", 38.0) / 100.0);
    let scale = mix(5.0, 80.0, u_scale_norm);
    let u_angle = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let cos_a = (-u_angle).cos();
    let sin_a = (-u_angle).sin();
    let cos_s = u_angle.cos();
    let sin_s = u_angle.sin();
    let u_refract = clamp01(eff.f64_param("refraction", 65.0) / 100.0) * 2.0;
    let u_reflect = clamp01(eff.f64_param("reflection", 55.0) / 100.0);
    let u_disp = clamp01(eff.f64_param("dispersion", 35.0) / 100.0);
    let u_frost = clamp01(eff.f64_param("frost", 0.0) / 100.0);
    let u_fog = clamp01(eff.f64_param("fog", 0.0) / 100.0);
    let u_depth = eff.f64_param("depth", 100.0).max(10.0);
    let u_splay = eff.f64_param("splay", 100.0);
    let u_reed_wave = eff.f64_param("reedWave", 0.0);

    let aspect = w as f64 / h.max(1) as f64;
    let l_len = (-0.6f64).hypot(0.8).hypot(0.55);
    let lx = -0.6 / l_len;
    let ly = 0.8 / l_len;
    let lz = 0.55 / l_len;
    let hx = lx;
    let hy = ly;
    let hz = lz + 1.0;
    let h_len = hx.hypot(hy).hypot(hz).max(1e-12);
    let nhx = hx / h_len;
    let nhy = hy / h_len;
    let nhz = hz / h_len;
    let clear_glass = u_style == 1 || u_style == 7;
    let frost_rad = u_frost * u_frost * 0.085;

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let frag_y = (h - 1 - y) as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let sx0 = u * aspect * scale;
            let sy0 = v * scale;
            let px = cos_a * sx0 - sin_a * sy0;
            let py = sin_a * sx0 + cos_a * sy0;

            let mut reed_z = 1.0;
            let (nx, ny, nz) = if u_style == 1 {
                let rx = px + (u_reed_wave / 100.0) * 0.2 * (py * 1.2).sin();
                let reed_x = fract(rx) * 2.0 - 1.0;
                reed_z = (1.0 - reed_x * reed_x).max(1e-4).sqrt();
                let bow_slope = (u_reed_wave / 100.0) * 0.2 * 1.2 * (py * 1.2).cos();
                let nl = reed_x.hypot(reed_x * bow_slope).hypot(reed_z).max(1e-12);
                (reed_x / nl, (reed_x * bow_slope) / nl, reed_z / nl)
            } else {
                let eps = 0.01;
                let hx_s = lg_height(u_style, px + eps, py, u_splay, u_reed_wave)
                    - lg_height(u_style, px - eps, py, u_splay, u_reed_wave);
                let hy_s = lg_height(u_style, px, py + eps, u_splay, u_reed_wave)
                    - lg_height(u_style, px, py - eps, u_splay, u_reed_wave);
                let nl = (-hx_s).hypot(-hy_s).hypot(0.15).max(1e-12);
                (-hx_s / nl, -hy_s / nl, 0.15 / nl)
            };

            let wnx = cos_s * nx - sin_s * ny;
            let wny = sin_s * nx + cos_s * ny;
            let mut ref_x = wnx * u_refract * 0.05 * (u_depth / 100.0);
            let mut ref_y = wny * u_refract * 0.05 * (u_depth / 100.0);
            let disp_x = wnx * u_disp * 0.2;
            let disp_y = wny * u_disp * 0.2;

            let (mut r, mut g, mut b) = if u_style == 1 {
                let ior = 1.5;
                let spread = u_disp * 0.35;
                let thick = u_refract * 1.1;
                let uv_sx = 1.0 / (aspect * scale);
                let uv_sy = 1.0 / scale;
                let g_off = lg_lens_offset(wnx, wny, nz, 1.0 / ior, thick);
                ref_x = g_off[0] * uv_sx;
                ref_y = g_off[1] * uv_sy;
                let r_off = lg_lens_offset(wnx, wny, nz, 1.0 / (ior - spread).max(1.05), thick);
                let b_off = lg_lens_offset(wnx, wny, nz, 1.0 / (ior + spread), thick);
                let r_rgb = gf_sample_gl_uv(&src, w, h, u + r_off[0] * uv_sx, v + r_off[1] * uv_sy);
                let g_rgb = gf_sample_gl_uv(&src, w, h, u + ref_x, v + ref_y);
                let b_rgb = gf_sample_gl_uv(&src, w, h, u + b_off[0] * uv_sx, v + b_off[1] * uv_sy);
                let att = (-(thick / reed_z.max(0.22)) * 0.018).exp();
                ((r_rgb[0] / 255.0) * att, (g_rgb[1] / 255.0) * att, (b_rgb[2] / 255.0) * att)
            } else if u_style == 4 {
                let hgt = lg_height(u_style, px, py, u_splay, u_reed_wave);
                let cpx = px.floor() + 0.5;
                let cpy = py.floor() + 0.5;
                let cell_u = (cos_s * cpx - sin_s * cpy) / (aspect * scale);
                let cell_v = (sin_s * cpx + cos_s * cpy) / scale;
                let lns_x = ref_x * 0.35;
                let lns_y = ref_y * 0.35;
                let dv_x = (u - cell_u) * u_disp * 0.6;
                let dv_y = (v - cell_v) * u_disp * 0.6;
                let r_rgb = gf_sample_gl_uv(&src, w, h, cell_u + lns_x + dv_x, cell_v + lns_y + dv_y);
                let g_rgb = gf_sample_gl_uv(&src, w, h, cell_u + lns_x, cell_v + lns_y);
                let b_rgb = gf_sample_gl_uv(&src, w, h, cell_u + lns_x - dv_x, cell_v + lns_y - dv_y);
                let body = smoothstep(0.15, 0.75, hgt);
                let sr = gf_sample_gl_uv(&src, w, h, u + ref_x + disp_x, v + ref_y + disp_y)[0] / 255.0;
                let sg = gf_sample_gl_uv(&src, w, h, u + ref_x, v + ref_y)[1] / 255.0;
                let sb = gf_sample_gl_uv(&src, w, h, u + ref_x - disp_x, v + ref_y - disp_y)[2] / 255.0;
                let mut rr = mix(sr, r_rgb[0] / 255.0, body);
                let mut gg = mix(sg, g_rgb[1] / 255.0, body);
                let mut bb = mix(sb, b_rgb[2] / 255.0, body);
                let fcx = fract(px) - 0.5;
                let fcy = fract(py) - 0.5;
                let bevel = (0.06 - (fcx + fcy) * 0.06) * hgt * (0.3 + u_reflect);
                let grout = mix(0.22, 1.0, smoothstep(0.0, 0.3, hgt));
                rr = (rr + bevel) * grout;
                gg = (gg + bevel) * grout;
                bb = (bb + bevel) * grout;
                (rr, gg, bb)
            } else {
                let r_rgb = gf_sample_gl_uv(&src, w, h, u + ref_x + disp_x, v + ref_y + disp_y);
                let g_rgb = gf_sample_gl_uv(&src, w, h, u + ref_x, v + ref_y);
                let b_rgb = gf_sample_gl_uv(&src, w, h, u + ref_x - disp_x, v + ref_y - disp_y);
                (r_rgb[0] / 255.0, g_rgb[1] / 255.0, b_rgb[2] / 255.0)
            };

            let fres = (1.0 - clamp01(nz)).powi(3);
            let rvec_y = -2.0 * nz * wny;
            let sky_t = clamp01(rvec_y * 0.5 + 0.5);
            let sky_r = mix(if clear_glass { 0.55 } else { 0.42 }, if clear_glass { 0.99 } else { 0.97 }, sky_t);
            let sky_g = mix(if clear_glass { 0.55 } else { 0.5 }, if clear_glass { 0.99 } else { 0.99 }, sky_t);
            let sky_b = mix(if clear_glass { 0.55 } else { 0.62 }, if clear_glass { 0.99 } else { 1.0 }, sky_t);
            let fres_mix = fres * (0.3 + 0.45 * u_reflect);
            r = mix(r, sky_r, fres_mix);
            g = mix(g, sky_g, fres_mix);
            b = mix(b, sky_b, fres_mix);

            let fringe = fres * u_disp * 0.25 * wnx;
            r = gf_screen_ch(r, clamp01(fringe.max(0.0))) - (-fringe).max(0.0);
            b = gf_screen_ch(b, clamp01((-fringe).max(0.0))) - fringe.max(0.0);

            let tilt = 1.0 - nz * nz;
            let ndoth = (wnx * nhx + wny * nhy + nz * nhz).max(0.0);
            let sheen = ndoth.powi(6) * tilt * (0.12 + 0.3 * u_reflect);
            r = gf_screen_ch(r, clamp01(if clear_glass { 1.0 } else { 0.9 } * sheen));
            g = gf_screen_ch(g, clamp01(if clear_glass { 1.0 } else { 0.95 } * sheen));
            b = gf_screen_ch(b, clamp01(sheen));

            let glint = ndoth.powi(110) * (if clear_glass { tilt } else { 1.0 }) * (0.5 + u_reflect);
            r = clamp01(gf_screen_ch(r, clamp01(glint)));
            g = clamp01(gf_screen_ch(g, clamp01(glint)));
            b = clamp01(gf_screen_ch(b, clamp01(glint)));

            if u_frost > 0.001 {
                let a0 = gf_hash21_xy(x as f64, frag_y) * TAU;
                let mut fr = 0.0;
                let mut fg = 0.0;
                let mut fb = 0.0;
                let mut wsum = 0.0;
                for i in 0..16 {
                    let fi = (i as f64 + 0.5) / 16.0;
                    let ang = a0 + i as f64 * 2.39996323;
                    let rad = fi.sqrt() * frost_rad;
                    let wgt = 1.0 - fi * 0.5;
                    let tmp = gf_sample_gl_uv(&src, w, h, u + ref_x + ang.cos() * rad, v + ref_y + ang.sin() * aspect * rad);
                    fr += (tmp[0] / 255.0) * wgt;
                    fg += (tmp[1] / 255.0) * wgt;
                    fb += (tmp[2] / 255.0) * wgt;
                    wsum += wgt;
                }
                let mut dr = fr / wsum;
                let mut dg = fg / wsum;
                let mut db = fb / wsum;
                let d_lum = 0.299 * dr + 0.587 * dg + 0.114 * db;
                dr = mix(dr, d_lum, u_frost * 0.28) + 0.05 * u_frost;
                dg = mix(dg, d_lum, u_frost * 0.28) + 0.055 * u_frost;
                db = mix(db, d_lum, u_frost * 0.28) + 0.065 * u_frost;
                let f_mix = clamp01(u_frost * 1.3);
                r = mix(r, dr, f_mix);
                g = mix(g, dg, f_mix);
                b = mix(b, db, f_mix);

                let gpx = (x as f64 + 0.5) * 0.34;
                let gpy = (frag_y + 0.5) * 0.34;
                let ggx = lg_frost_grain(gpx + 0.7, gpy) - lg_frost_grain(gpx - 0.7, gpy);
                let ggy = lg_frost_grain(gpx, gpy + 0.7) - lg_frost_grain(gpx, gpy - 0.7);
                let gn_len = (-ggx).hypot(-ggy).hypot(0.5).max(1e-12);
                let gnx = -ggx / gn_len;
                let gny = -ggy / gn_len;
                let gnz = 0.5 / gn_len;
                let gdiff = clamp01(gnx * lx + gny * ly + gnz * lz);
                let gspec = (gnx * nhx + gny * nhy + gnz * nhz).max(0.0).powi(40);
                let g_mul = mix(1.0, 0.7 + 0.58 * gdiff, u_frost);
                r = clamp01(gf_screen_ch(r * g_mul, clamp01(gspec * u_frost * 0.55)));
                g = clamp01(gf_screen_ch(g * g_mul, clamp01(gspec * u_frost * 0.55)));
                b = clamp01(gf_screen_ch(b * g_mul, clamp01(gspec * u_frost * 0.55)));
            }

            if u_fog > 0.001 {
                let f_amt = u_fog * 0.8;
                r = mix(r, 0.95, f_amt);
                g = mix(g, 0.97, f_amt);
                b = mix(b, 1.0, f_amt);
            }

            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte(r * 255.0);
            dst[idx + 1] = clamp_byte(g * 255.0);
            dst[idx + 2] = clamp_byte(b * 255.0);
        }
    }
}

#[inline]
fn vitrine_height(uv_x: f64, uv_y: f64, asp: f64, u_panel: f64, u_visc: f64) -> f64 {
    let gx = uv_x * asp * u_panel;
    let fcx = fract(gx) * 2.0 - 1.0;
    let reed = (1.0 - fcx * fcx).max(0.0).sqrt();
    let rip = gf_fbm5(uv_x * asp * u_visc, uv_y * u_visc);
    reed * 0.55 + rip * 0.9
}

pub fn apply_vitrine(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_panel = 4.0 + 22.0 * clamp01(eff.f64_param("panel", 45.0) / 100.0);
    let u_seam = clamp01(eff.f64_param("seam", 55.0) / 100.0);
    let u_refract = clamp01(eff.f64_param("refract", 50.0) / 100.0);
    let u_flow = clamp01(eff.f64_param("flow", 55.0) / 100.0);
    let u_viscosity = 2.0 + 7.0 * clamp01(eff.f64_param("viscosity", 40.0) / 100.0);
    let u_sheen = clamp01(eff.f64_param("sheen", 60.0) / 100.0);
    let u_light = (eff.f64_param("lightAngle", 135.0) * PI) / 180.0;

    let asp = w as f64 / h.max(1) as f64;
    let lx = u_light.cos();
    let ly = u_light.sin();
    let l_len = lx.hypot(ly).hypot(0.7).max(1e-12);
    let nlx = lx / l_len;
    let nly = ly / l_len;
    let nlz = 0.7 / l_len;
    let hx = nlx;
    let hy = nly;
    let hz = nlz + 1.0;
    let h_len = hx.hypot(hy).hypot(hz).max(1e-12);
    let nhx = hx / h_len;
    let nhy = hy / h_len;
    let nhz = hz / h_len;
    let bw = mix(0.045, 0.1, u_seam);
    let spec_exp = mix(12.0, 80.0, u_sheen);
    let disp = u_refract * 0.004 + u_flow * 0.002;
    let ex = 1.5 / w as f64;
    let ey = 1.5 / h as f64;

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let gx = u * asp * u_panel;
            let gy = v * u_panel;
            let cx = gx.floor();
            let cy = gy.floor();
            let fx = gx - cx;
            let fy = gy - cy;

            let wp_x = u * asp * u_viscosity;
            let wp_y = v * u_viscosity;
            let nx_flow = gf_fbm5(wp_x, wp_y);
            let ny_flow = gf_fbm5(wp_x * 1.7 + 5.2, wp_y * 1.7 + 1.3);
            let flow_x = (nx_flow - 0.5) * u_flow * 0.1;
            let flow_y = (ny_flow - 0.5) * 0.3 * u_flow * 0.1;

            let fcx = fx * 2.0 - 1.0;
            let lens = fcx * (1.0 - fcx * fcx).max(0.0).sqrt();
            let h2 = gf_hash22(cx, cy);
            let refr_x = lens * u_refract * 0.05 + (h2[0] - 0.5) * u_refract * 0.018;
            let refr_y = (h2[1] - 0.5) * u_refract * 0.018;

            let suv_x = u + flow_x + refr_x;
            let suv_y = v + flow_y + refr_y;
            let dx_v = flow_x + refr_x + 1e-5;
            let dy_v = flow_y + refr_y + 1e-5;
            let d_len = dx_v.hypot(dy_v);
            let dv_x = (dx_v / d_len) * disp;
            let dv_y = (dy_v / d_len) * disp;

            let mut r = gf_sample_gl_uv(&src, w, h, suv_x + dv_x, suv_y + dv_y)[0] / 255.0;
            let mut g = gf_sample_gl_uv(&src, w, h, suv_x, suv_y)[1] / 255.0;
            let mut b = gf_sample_gl_uv(&src, w, h, suv_x - dv_x, suv_y - dv_y)[2] / 255.0;

            let edx = fx.min(1.0 - fx);
            let edy = fy.min(1.0 - fy);
            let vert = edx < edy;
            let t = clamp01((if vert { edx } else { edy }) / bw);
            let in_bar = 1.0 - smoothstep(0.82, 1.0, t);
            if in_bar > 0.001 {
                let dome = (1.0 - t * t).max(0.0).sqrt();
                let nmx = if vert { (if fx < 0.5 { 1.0 } else { -1.0 }) * t } else { 0.0 };
                let nmy = if !vert { (if fy < 0.5 { 1.0 } else { -1.0 }) * t } else { 0.0 };
                let b_len = (nmx * 1.6).hypot(nmy * 1.6).hypot(dome + 0.05).max(1e-12);
                let bnx = (nmx * 1.6) / b_len;
                let bny = (nmy * 1.6) / b_len;
                let bnz = (dome + 0.05) / b_len;
                let lens_u = suv_x - bnx * (0.03 + u_refract * 0.04);
                let lens_v = suv_y - bny * (0.03 + u_refract * 0.04);
                let mut grc = gf_sample_gl_uv(&src, w, h, lens_u + dv_x * 2.0, lens_v + dv_y * 2.0)[0] / 255.0;
                let mut ggc = gf_sample_gl_uv(&src, w, h, lens_u, lens_v)[1] / 255.0;
                let mut gbc = gf_sample_gl_uv(&src, w, h, lens_u - dv_x * 2.0, lens_v - dv_y * 2.0)[2] / 255.0;
                let shade = mix(0.9, 1.05, dome);
                grc = mix(grc, grc * 0.88, 0.4) * shade;
                ggc = mix(ggc, ggc * 0.94, 0.4) * shade;
                gbc = mix(gbc, gbc * 1.07, 0.4) * shade;
                r = mix(r, grc, in_bar);
                g = mix(g, ggc, in_bar);
                b = mix(b, gbc, in_bar);

                let crown = smoothstep(0.5, 0.0, t);
                let sb = (bnx * nhx + bny * nhy + bnz * nhz).max(0.0).powi(30);
                let fres = (1.0 - dome).powi(2);
                let w_add = crown * crown * in_bar * (0.35 + 0.6 * u_sheen) + sb * in_bar * (0.5 + 0.9 * u_sheen);
                let f_mul = fres * in_bar * (0.4 + 0.6 * u_sheen);
                r += w_add + 0.8 * f_mul;
                g += w_add + 0.9 * f_mul;
                b += w_add + 1.0 * f_mul;
            }

            let h_l = vitrine_height(u - ex, v, asp, u_panel, u_viscosity);
            let h_r = vitrine_height(u + ex, v, asp, u_panel, u_viscosity);
            let h_d = vitrine_height(u, v - ey, asp, u_panel, u_viscosity);
            let h_u = vitrine_height(u, v + ey, asp, u_panel, u_viscosity);
            let wx = (h_l - h_r) * 3.0;
            let wy = (h_d - h_u) * 3.0;
            let w_len = wx.hypot(wy).hypot(1.0).max(1e-12);
            let spec = ((wx / w_len) * nhx + (wy / w_len) * nhy + (1.0 / w_len) * nhz)
                .max(0.0)
                .powf(spec_exp);
            let proj_s = (u - 0.5) * lx + (v - 0.5) * ly;
            let gleam = 0.5 + 0.5 * (proj_s * 4.0).sin();
            let s_add = spec * (0.5 + 0.9 * u_sheen);
            let g_add = gleam * gleam * u_sheen * 0.1;

            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte((r + s_add + 0.9 * g_add) * 255.0);
            dst[idx + 1] = clamp_byte((g + s_add + 0.95 * g_add) * 255.0);
            dst[idx + 2] = clamp_byte((b + s_add + 1.0 * g_add) * 255.0);
        }
    }
}

#[inline]
fn shatter_hash(seed: i32) -> f64 {
    let mut e = (0x1656_67b1u32.wrapping_mul(seed as u32)).wrapping_add(0x27d4_eb2f);
    e = (e ^ (e >> 13)).wrapping_mul(0x4bf1_9f61);
    e as f64 / 4_294_967_296.0
}

pub fn apply_shatter(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let fx = (eff.f64_param("focusX", 50.0) / 100.0) * w as f64;
    let fy = (eff.f64_param("focusY", 42.0) / 100.0) * h as f64;
    let cracks_norm = clamp01(eff.f64_param("cracks", 45.0) / 100.0);
    let u_wedges = (8.0 + 40.0 * cracks_norm).round();
    let u_rings = (2.0 + 10.0 * cracks_norm).round();
    let spread_px = (eff.f64_param("spread", 30.0) / 100.0) * (0.03 * w.min(h) as f64);
    let seam_width = 1.0 + (eff.f64_param("seam", 45.0) / 100.0) * 4.0;
    let max_d = fx.hypot(fy)
        .max((w as f64 - fx).hypot(fy))
        .max(fx.hypot(h as f64 - fy))
        .max((w as f64 - fx).hypot(h as f64 - fy));
    let ring_step = max_d / (u_rings + 0.5);
    let ang_step = TAU / u_wedges;

    for y in 0..h {
        let dy = y as f64 - fy;
        for x in 0..w {
            let dx = x as f64 - fx;
            let mut r = (dx * dx + dy * dy).sqrt();
            if r == 0.0 {
                r = 0.001;
            }
            let theta = dy.atan2(dx) + 0.15 * (0.02 * r + 1.3).sin();
            let wf = theta / ang_step;
            let wi = wf.floor();
            let wfrac = wf - wi;
            let rf = r / ring_step + 0.35 * (3.0 * theta).sin();
            let ri = rf.floor();
            let rfrac = rf - ri;
            let shard_seed = 131 * (wi as i32) + 17 * (ri as i32) + 1000;
            let sx = ((x as f64 + (2.0 * shatter_hash(shard_seed) - 1.0) * spread_px).trunc() as isize)
                .clamp(0, w as isize - 1) as usize;
            let sy = ((y as f64 + (2.0 * shatter_hash(shard_seed + 7) - 1.0) * spread_px).trunc() as isize)
                .clamp(0, h as isize - 1) as usize;
            let s_idx = (sy * w + sx) * 4;
            let tint = 0.82 + 0.34 * shatter_hash(shard_seed + 13);
            let mut cr = src[s_idx] as f64 * tint;
            let mut cg = src[s_idx + 1] as f64 * tint;
            let mut cb = src[s_idx + 2] as f64 * tint;

            let edge_ang = wfrac.min(1.0 - wfrac) * ang_step * r;
            let edge_rad = rfrac.min(1.0 - rfrac) * ring_step;
            let edge_dist = edge_ang.min(edge_rad);
            if edge_dist < seam_width {
                let ratio = edge_dist / seam_width;
                let mul = if ratio < 0.4 {
                    1.0 - 0.85 * (1.0 - ratio / 0.4)
                } else {
                    1.0 + 0.9 * (1.0 - (ratio - 0.4) / 0.6)
                };
                cr *= mul;
                cg *= mul;
                cb *= mul;
            }

            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte(cr);
            dst[idx + 1] = clamp_byte(cg);
            dst[idx + 2] = clamp_byte(cb);
        }
    }
}

pub fn apply_lens_refract(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let bulge = eff.f64_param("bulge", 40.0) / 100.0;
    let dispersion = eff.f64_param("dispersion", 30.0) / 100.0;
    let swirl = (eff.f64_param("swirl", 0.0) / 100.0) * PI;
    let zoom = (1.0 + eff.f64_param("zoom", 0.0) / 100.0).max(0.1);
    let cx = w as f64 / 2.0;
    let cy = h as f64 / 2.0;
    let max_r = cx.hypot(cy).max(1.0);
    let exp_pow = 1.0 + bulge;

    let sample_idx = |sx: f64, sy: f64| -> usize {
        let ix = (sx as isize).clamp(0, w as isize - 1) as usize;
        let iy = (sy as isize).clamp(0, h as isize - 1) as usize;
        (iy * w + ix) * 4
    };

    for y in 0..h {
        let dy = y as f64 - cy;
        for x in 0..w {
            let dx = x as f64 - cx;
            let r_norm = dx.hypot(dy) / max_r;
            let ang = dy.atan2(dx) + swirl * r_norm * r_norm;
            let rw = (r_norm.powf(exp_pow) / zoom) * max_r;
            let cos_t = ang.cos();
            let sin_t = ang.sin();
            let d_shift = 0.06 * dispersion * r_norm;
            let ir = sample_idx(cx + cos_t * rw * (1.0 + d_shift), cy + sin_t * rw * (1.0 + d_shift));
            let ig = sample_idx(cx + cos_t * rw, cy + sin_t * rw);
            let ib = sample_idx(cx + cos_t * rw * (1.0 - d_shift), cy + sin_t * rw * (1.0 - d_shift));
            let idx = (y * w + x) * 4;
            dst[idx] = src[ir];
            dst[idx + 1] = src[ig + 1];
            dst[idx + 2] = src[ib + 2];
        }
    }
}

pub fn apply_lightwind(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_length = clamp01(eff.f64_param("length", 70.0) / 100.0);
    let ang = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let dir_x = ang.cos();
    let dir_y = ang.sin();
    let perp_x = -dir_y;
    let perp_y = dir_x;
    let u_thresh = clamp01(eff.f64_param("threshold", 40.0) / 100.0);
    let u_glow = 2.0 * clamp01(eff.f64_param("glow", 55.0) / 100.0);
    let u_wave = clamp01(eff.f64_param("wave", 25.0) / 100.0);
    let u_decay = clamp01(eff.f64_param("decay", 35.0) / 100.0);
    let u_turb = clamp01(eff.f64_param("turbulence", 12.0) / 100.0);
    let u_disp = clamp01(eff.f64_param("dispersion", 18.0) / 100.0);

    let aspect = w as f64 / h.max(1) as f64;
    let max_dist = u_length * 2.2;
    if max_dist <= 0.001 {
        return;
    }

    let steps = 48;
    let smear_fall = mix(1.0, 5.5, u_decay);
    let glow_fall = mix(0.6, 3.8, u_decay);
    let wave_amp = max_dist * 0.45;

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let frag_y = (h - 1 - y) as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let idx = (y * w + x) * 4;
            let base_r = src[idx] as f64 / 255.0;
            let base_g = src[idx + 1] as f64 / 255.0;
            let base_b = src[idx + 2] as f64 / 255.0;
            let jitter = gf_hash21_xy(x as f64 + 0.5, frag_y + 0.5) - 0.5;

            let mut sr = 0.0;
            let mut sg = 0.0;
            let mut sb = 0.0;
            let mut sm_w = 0.0;
            let mut gr = 0.0;
            let mut gg = 0.0;
            let mut gb = 0.0;
            let base_wave_proj = (u * aspect * perp_x + v * perp_y) * 8.0;

            for i in 0..steps {
                let t = ((i as f64 + 0.5 + jitter) / steps as f64).clamp(0.0, 1.0);
                let dist = t * max_dist;
                let flow = gf_vnoise_xy(u * aspect * 2.2 + dir_x * dist * 2.6, v * 2.2 + dir_y * dist * 2.6);
                let sway = (flow - 0.5) * u_turb * dist * 0.4;
                let wave = (base_wave_proj + t * 2.6).sin() * u_wave * wave_amp * t.powf(1.2);
                let off_x = (-dir_x * dist + perp_x * (sway + wave)) / aspect;
                let off_y = -dir_y * dist + perp_y * (sway + wave);
                let d_scale = u_disp * 0.08 * dist;
                let d_x = (dir_x * d_scale) / aspect;
                let d_y = dir_y * d_scale;

                let s_r = gf_sample_gl_uv(&src, w, h, u + off_x - d_x, v + off_y - d_y)[0] / 255.0;
                let s_g = gf_sample_gl_uv(&src, w, h, u + off_x, v + off_y)[1] / 255.0;
                let s_b = gf_sample_gl_uv(&src, w, h, u + off_x + d_x, v + off_y + d_y)[2] / 255.0;

                let w_sm = (-t * smear_fall).exp();
                sr += s_r * w_sm;
                sg += s_g * w_sm;
                sb += s_b * w_sm;
                sm_w += w_sm;

                let bright = s_r.max(s_g).max(s_b);
                let gm = smoothstep(u_thresh, u_thresh + 0.25, bright) * (1.0 - t).max(0.0).powf(glow_fall);
                gr += s_r * gm;
                gg += s_g * gm;
                gb += s_b * gm;
            }

            let inv_w = 1.0 / sm_w.max(1e-3);
            let ext_r = base_r.max(clamp01(sr * inv_w));
            let ext_g = base_g.max(clamp01(sg * inv_w));
            let ext_b = base_b.max(clamp01(sb * inv_w));

            let g_mul = (u_glow * 6.0) / steps as f64;
            let g_r = clamp01(gr * g_mul);
            let g_g = clamp01(gg * g_mul);
            let g_b = clamp01(gb * g_mul);

            dst[idx] = clamp_byte((1.0 - (1.0 - ext_r) * (1.0 - g_r)) * 255.0);
            dst[idx + 1] = clamp_byte((1.0 - (1.0 - ext_g) * (1.0 - g_g)) * 255.0);
            dst[idx + 2] = clamp_byte((1.0 - (1.0 - ext_b) * (1.0 - g_b)) * 255.0);
        }
    }
}

const LOFI_GOLDEN: f64 = 2.399963229728653;

pub fn apply_lofi(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_blur = 0.05 * clamp01(eff.f64_param("blur", 42.0) / 100.0);
    let u_grain = 0.6 * clamp01(eff.f64_param("grain", 55.0) / 100.0);
    let u_bloom = clamp01(eff.f64_param("bloom", 30.0) / 100.0);
    let u_sat = 2.0 * clamp01(eff.f64_param("saturation", 55.0) / 100.0);
    let u_warmth = (clamp01(eff.f64_param("warmth", 50.0) / 100.0) - 0.5) * 2.0;
    let u_vig = clamp01(eff.f64_param("vignette", 48.0) / 100.0);

    let asp = w as f64 / h.max(1) as f64;
    let samples = 24usize;
    let thr = mix(0.965, 0.86, clamp01(u_grain / 0.6));
    let mut taps: Vec<[f64; 3]> = Vec::with_capacity(samples);
    for i in 0..samples {
        let t = (i as f64 + 0.5) / samples as f64;
        let rad = t.sqrt() * u_blur;
        let ang = i as f64 * LOFI_GOLDEN;
        let weight = (-2.2 * t).exp();
        taps.push([(ang.cos() * rad) / asp, ang.sin() * rad, weight]);
    }

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let gp_fy = ((v * h as f64) / 1.4).floor();
        let gp_cy = ((v * h as f64) / 3.0).floor();
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let (mut ar, mut ag, mut ab, mut br, mut bg, mut bb, mut wsum) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);

            if u_blur > 1e-4 {
                for &[ox, oy, wt] in &taps {
                    let rgb = gf_sample_gl_uv(&src, w, h, u + ox, v + oy);
                    let sr = rgb[0] / 255.0;
                    let sg = rgb[1] / 255.0;
                    let sb = rgb[2] / 255.0;
                    ar += sr * wt;
                    ag += sg * wt;
                    ab += sb * wt;
                    wsum += wt;
                    let lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
                    let bw = lum * lum * wt;
                    br += sr * bw;
                    bg += sg * bw;
                    bb += sb * bw;
                }
            } else {
                let idx0 = (y * w + x) * 4;
                ar = src[idx0] as f64 / 255.0;
                ag = src[idx0 + 1] as f64 / 255.0;
                ab = src[idx0 + 2] as f64 / 255.0;
                wsum = 1.0;
                let lum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
                br = ar * lum * lum;
                bg = ag * lum * lum;
                bb = ab * lum * lum;
            }

            let inv_w = 1.0 / wsum.max(1e-4);
            let mut r = ar * inv_w + br * inv_w * u_bloom * 0.9;
            let mut g = ag * inv_w + bg * inv_w * u_bloom * 0.9;
            let mut b = ab * inv_w + bb * inv_w * u_bloom * 0.9;

            let l = 0.299 * r + 0.587 * g + 0.114 * b;
            r = clamp01(mix(l, r, u_sat) + u_warmth * 0.09);
            b = clamp01(mix(l, b, u_sat) - u_warmth * 0.09);
            g = clamp01(mix(l, g, u_sat) + u_warmth * 0.02);

            let gp_fx = ((u * w as f64) / 1.4).floor();
            let gp_cx = ((u * w as f64) / 3.0).floor();
            let h_f = gf_hash21_xy(gp_fx, gp_fy);
            let h_c = gf_hash21_xy(gp_cx + 7.0, gp_cy + 7.0);
            let fine = smoothstep(thr, 1.0, h_f) - smoothstep(thr, 1.0, 1.0 - h_f);
            let coarse = smoothstep(thr + 0.02, 1.0, h_c) - smoothstep(thr + 0.02, 1.0, 1.0 - h_c);
            let speck = fine * 0.85 + coarse * 0.45;
            let base_n = (gf_hash21_xy(gp_fx + 3.0, gp_fy + 3.0) - 0.5) * 0.05;
            let cn_r = gf_hash21_xy(gp_fx + 11.0, gp_fy + 11.0) - 0.5;
            let cn_g = gf_hash21_xy(gp_fx + 23.0, gp_fy + 23.0) - 0.5;
            let cn_b = gf_hash21_xy(gp_fx + 41.0, gp_fy + 41.0) - 0.5;
            let lum_now = 0.299 * r + 0.587 * g + 0.114 * b;
            let grain_mod = smoothstep(0.0, 0.12, lum_now) * mix(1.0, 0.55, smoothstep(0.4, 1.0, lum_now));
            let g_str = u_grain * grain_mod;
            r += (speck + base_n + cn_r * speck.abs() * 0.5) * g_str;
            g += (speck + base_n + cn_g * speck.abs() * 0.5) * g_str;
            b += (speck + base_n + cn_b * speck.abs() * 0.5) * g_str;

            let rad_dist = ((u - 0.5) * asp).hypot(v - 0.5);
            let vig_mul = 1.0 - u_vig * smoothstep(0.35, 1.1, rad_dist);
            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte(r * vig_mul * 255.0);
            dst[idx + 1] = clamp_byte(g * vig_mul * 255.0);
            dst[idx + 2] = clamp_byte(b * vig_mul * 255.0);
        }
    }
}

pub fn apply_warp_bloom(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cx = clamp01(eff.f64_param("centerX", 50.0) / 100.0);
    let cy = 1.0 - clamp01(eff.f64_param("centerY", 50.0) / 100.0);
    let pull = (0.85 * clamp01(eff.f64_param("strength", 58.0) / 100.0)).min(0.95);
    let u_focus = 0.6 * clamp01(eff.f64_param("focus", 28.0) / 100.0);
    let u_bloom = clamp01(eff.f64_param("bloom", 45.0) / 100.0);
    let u_twist = (eff.f64_param("twist", 0.0) / 100.0) * 3.0;
    let asp = w as f64 / h.max(1) as f64;

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        let frag_y = (h - 1 - y) as f64;
        let dy = v - cy;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let dx = u - cx;
            let r = (dx * asp).hypot(dy);
            let swirl = u_twist * r;
            let cs = swirl.cos();
            let sn = swirl.sin();
            let streak_px = pull * r * h as f64;
            let n_taps = ((streak_px * 0.85).trunc() as usize).clamp(8, 48);
            let jitter = gf_ign(x as f64 + 0.5, frag_y + 0.5);

            let (mut ar, mut ag, mut ab, mut br, mut bg, mut bb, mut wsum) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
            for i in 0..n_taps {
                let t = (i as f64 + jitter) / n_taps as f64;
                let sc = 1.0 - pull * t;
                let ox = cs * (dx * sc) - sn * (dy * sc);
                let oy = sn * (dx * sc) + cs * (dy * sc);
                let rgb = gf_sample_gl_uv(&src, w, h, cx + ox, cy + oy);
                let sr = rgb[0] / 255.0;
                let sg = rgb[1] / 255.0;
                let sb = rgb[2] / 255.0;
                let wt = mix(1.0, 0.35, t * t * (3.0 - 2.0 * t));
                ar += sr * wt;
                ag += sg * wt;
                ab += sb * wt;
                wsum += wt;
                let lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
                let bw = lum * lum * wt;
                br += sr * bw;
                bg += sg * bw;
                bb += sb * bw;
            }

            let inv_w = 1.0 / wsum.max(1e-4);
            let mut cr = ar * inv_w;
            let mut cg = ag * inv_w;
            let mut cb = ab * inv_w;
            if u_focus > 0.001 {
                let idx0 = (y * w + x) * 4;
                let eye = (1.0 - smoothstep(u_focus * 0.15, u_focus, r)) * 0.7;
                cr = mix(cr, src[idx0] as f64 / 255.0, eye);
                cg = mix(cg, src[idx0 + 1] as f64 / 255.0, eye);
                cb = mix(cb, src[idx0 + 2] as f64 / 255.0, eye);
            }
            cr += br * inv_w * u_bloom * 0.9;
            cg += bg * inv_w * u_bloom * 0.9;
            cb += bb * inv_w * u_bloom * 0.9;

            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte(cr * 255.0);
            dst[idx + 1] = clamp_byte(cg * 255.0);
            dst[idx + 2] = clamp_byte(cb * 255.0);
        }
    }
}

pub fn apply_tilt_shift(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let dst = image.as_mut();
    let mut r0 = vec![0.0f64; n];
    let mut g0 = vec![0.0f64; n];
    let mut b0 = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        r0[i] = dst[p] as f64;
        g0[i] = dst[p + 1] as f64;
        b0[i] = dst[p + 2] as f64;
    }
    let rad = ((eff.f64_param("blur", 45.0) / 100.0) * 48.0).round().clamp(1.0, 48.0) as isize;
    let hw = (w + 1) >> 1;
    let hh = (h + 1) >> 1;
    let mut r_half = vec![0.0f64; hw * hh];
    let mut g_half = vec![0.0f64; hw * hh];
    let mut b_half = vec![0.0f64; hw * hh];
    for ty in 0..hh {
        let sy0 = ty << 1;
        let sy1 = (sy0 + 1).min(h - 1);
        for tx in 0..hw {
            let sx0 = tx << 1;
            let sx1 = (sx0 + 1).min(w - 1);
            let d = ty * hw + tx;
            r_half[d] = (r0[sy0 * w + sx0] + r0[sy0 * w + sx1] + r0[sy1 * w + sx0] + r0[sy1 * w + sx1]) * 0.25;
            g_half[d] = (g0[sy0 * w + sx0] + g0[sy0 * w + sx1] + g0[sy1 * w + sx0] + g0[sy1 * w + sx1]) * 0.25;
            b_half[d] = (b0[sy0 * w + sx0] + b0[sy0 * w + sx1] + b0[sy1 * w + sx0] + b0[sy1 * w + sx1]) * 0.25;
        }
    }
    let rad1 = (rad >> 2).max(1);
    let rad2 = (rad >> 1).max(1);
    let mut r1h = r_half.clone();
    let mut g1h = g_half.clone();
    let mut b1h = b_half.clone();
    gf_box_blur_float(&mut r1h, hw, hh, rad1);
    gf_box_blur_float(&mut g1h, hw, hh, rad1);
    gf_box_blur_float(&mut b1h, hw, hh, rad1);
    let mut r2h = r_half;
    let mut g2h = g_half;
    let mut b2h = b_half;
    gf_box_blur_float(&mut r2h, hw, hh, rad2);
    gf_box_blur_float(&mut g2h, hw, hh, rad2);
    gf_box_blur_float(&mut b2h, hw, hh, rad2);

    let focus_y = (eff.f64_param("focus", 50.0) / 100.0) * h as f64;
    let band_half = ((eff.f64_param("width", 28.0) / 100.0) * h as f64).max(2.0) / 2.0;
    let ang = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let sin_a = ang.sin();
    let cos_a = ang.cos();
    let sat = (eff.f64_param("saturation", 145.0) / 100.0).clamp(0.0, 2.0);
    let half_w = w as f64 / 2.0;
    let ramp_h = (0.42 * h as f64).max(1.0);
    let max_hx = hw.saturating_sub(1);
    let max_hy = hh.saturating_sub(1);

    for y in 0..h {
        let hy = (0.5 * y as f64 - 0.25).clamp(0.0, max_hx.max(max_hy) as f64).min(max_hy as f64);
        let y0 = hy as usize;
        let y1 = if y0 < max_hy { y0 + 1 } else { y0 };
        let wy = hy - y0 as f64;
        for x in 0..w {
            let hx = (0.5 * x as f64 - 0.25).clamp(0.0, max_hx as f64);
            let x0 = hx as usize;
            let x1 = if x0 < max_hx { x0 + 1 } else { x0 };
            let wx = hx - x0 as f64;
            let w00 = (1.0 - wx) * (1.0 - wy);
            let w10 = wx * (1.0 - wy);
            let w01 = (1.0 - wx) * wy;
            let w11 = wx * wy;
            let i00 = y0 * hw + x0;
            let i10 = y0 * hw + x1;
            let i01 = y1 * hw + x0;
            let i11 = y1 * hw + x1;

            let dist = ((x as f64 - half_w) * sin_a + (y as f64 - focus_y) * cos_a).abs();
            let mut m = ((dist - band_half).max(0.0) / ramp_h).min(1.0);
            m *= m;

            let p = y * w + x;
            let q_r = r1h[i00] * w00 + r1h[i10] * w10 + r1h[i01] * w01 + r1h[i11] * w11;
            let q_g = g1h[i00] * w00 + g1h[i10] * w10 + g1h[i01] * w01 + g1h[i11] * w11;
            let q_b = b1h[i00] * w00 + b1h[i10] * w10 + b1h[i01] * w01 + b1h[i11] * w11;

            let (rr, rg, rb) = if m < 0.5 {
                let t = m * 2.0;
                (mix(r0[p], q_r, t), mix(g0[p], q_g, t), mix(b0[p], q_b, t))
            } else {
                let t = (m - 0.5) * 2.0;
                let c_r = r2h[i00] * w00 + r2h[i10] * w10 + r2h[i01] * w01 + r2h[i11] * w11;
                let c_g = g2h[i00] * w00 + g2h[i10] * w10 + g2h[i01] * w01 + g2h[i11] * w11;
                let c_b = b2h[i00] * w00 + b2h[i10] * w10 + b2h[i01] * w01 + b2h[i11] * w11;
                (mix(q_r, c_r, t), mix(q_g, c_g, t), mix(q_b, c_b, t))
            };

            let luma = 0.299 * rr + 0.587 * rg + 0.114 * rb;
            let idx = p * 4;
            dst[idx] = clamp_byte(luma + (rr - luma) * sat);
            dst[idx + 1] = clamp_byte(luma + (rg - luma) * sat);
            dst[idx + 2] = clamp_byte(luma + (rb - luma) * sat);
        }
    }
}

pub fn apply_gaussian_blur_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let rad = ((eff.f64_param("amount", 40.0) / 100.0) * 60.0).round() as isize;
    if rad < 1 {
        return;
    }
    let (r_p, g_p, b_p) = gaussian_blur_planes(image.as_raw(), w, h, rad);
    let dst = image.as_mut();
    for i in 0..(w * h) {
        let p = i * 4;
        dst[p] = clamp_byte(r_p[i]);
        dst[p + 1] = clamp_byte(g_p[i]);
        dst[p + 2] = clamp_byte(b_p[i]);
    }
}

pub fn apply_motion_blur(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let f = (eff.f64_param("amount", 35.0) / 100.0) * w.max(h) as f64 * 0.12;
    if f < 0.5 {
        return;
    }
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let rad = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let c_a = rad.cos();
    let s_a = rad.sin();
    let taps = (f.round() as usize).clamp(3, 32);
    let mut dx_arr = vec![0isize; taps];
    let mut dy_arr = vec![0isize; taps];
    for i in 0..taps {
        let t = if taps > 1 { (2 * i) as f64 / (taps - 1) as f64 - 1.0 } else { 0.0 };
        dx_arr[i] = (c_a * t * f).round() as isize;
        dy_arr[i] = (s_a * t * f).round() as isize;
    }
    for y in 0..h {
        for x in 0..w {
            let mut ar = 0.0;
            let mut ag = 0.0;
            let mut ab = 0.0;
            for i in 0..taps {
                let sx = (x as isize + dx_arr[i]).clamp(0, w as isize - 1) as usize;
                let sy = (y as isize + dy_arr[i]).clamp(0, h as isize - 1) as usize;
                let si = (sy * w + sx) * 4;
                ar += src[si] as f64;
                ag += src[si + 1] as f64;
                ab += src[si + 2] as f64;
            }
            let idx = (y * w + x) * 4;
            dst[idx] = clamp_byte(ar / taps as f64);
            dst[idx + 1] = clamp_byte(ag / taps as f64);
            dst[idx + 2] = clamp_byte(ab / taps as f64);
        }
    }
}

#[inline]
fn dream_hash_int(seed: i32) -> f64 {
    let mut t = 0x9e37_79b1u32.wrapping_mul(seed as u32);
    t ^= t >> 13;
    t = 0x4bf1_9f61u32.wrapping_mul(t);
    (t ^ (t >> 16)) as f64 / 4_294_967_296.0
}

#[inline]
fn dream_kernel(t_norm: f64) -> f64 {
    if t_norm >= 1.0 {
        return 0.0;
    }
    if t_norm <= 0.0 {
        return 1.0;
    }
    if t_norm < 0.18 {
        return mix(1.0, 0.72, t_norm / 0.18);
    }
    if t_norm < 0.45 {
        return mix(0.72, 0.26, (t_norm - 0.18) / 0.27);
    }
    if t_norm < 0.75 {
        return mix(0.26, 0.06, (t_norm - 0.45) / 0.3);
    }
    mix(0.06, 0.0, (t_norm - 0.75) / 0.25)
}

pub fn apply_dreamdust(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let density = clamp01(eff.f64_param("density", 55.0) / 100.0);
    let threshold = clamp01(eff.f64_param("threshold", 15.0) / 100.0) * 0.9;
    let softness = clamp01(eff.f64_param("softness", 60.0) / 100.0);
    let grain = clamp01(eff.f64_param("grain", 40.0) / 100.0);
    let dispersion = clamp01(eff.f64_param("dispersion", 50.0) / 100.0);
    let swirl = clamp01(eff.f64_param("swirl", 40.0) / 100.0);
    let glow = clamp01(eff.f64_param("glow", 55.0) / 100.0);
    let color_mode = eff.str_param("colorMode", "dream");
    let (bg_rgb, sh, mid_c, hi_c): ([u8; 3], [f64; 3], [f64; 3], [f64; 3]) = match eff.str_param("palette", "moonlight") {
        "rose" => ([18, 4, 10], [90.0, 16.0, 46.0], [216.0, 79.0, 127.0], [255.0, 227.0, 236.0]),
        "amber" => ([16, 10, 2], [92.0, 52.0, 12.0], [224.0, 144.0, 47.0], [255.0, 242.0, 216.0]),
        "mint" => ([3, 16, 12], [10.0, 78.0, 54.0], [53.0, 197.0, 138.0], [224.0, 255.0, 242.0]),
        "violet" => ([10, 4, 18], [58.0, 12.0, 104.0], [154.0, 79.0, 216.0], [240.0, 227.0, 255.0]),
        _ => ([4, 6, 15], [12.0, 30.0, 78.0], [63.0, 111.0, 216.0], [223.0, 233.0, 255.0]),
    };

    let h_sz = (14.0 - 10.0 * density).max(3.0);
    let blur_pre = (h_sz / 3.0).round().max(1.0) as isize;
    let src = image.as_raw();
    let (pre_r, pre_g, pre_b) = gaussian_blur_planes(src, w, h, blur_pre);
    let mut m_field = vec![0.0f64; n];
    let mut hist = [0u32; 256];
    for i in 0..n {
        let inv_lum = 1.0 - clamp01((0.299 * pre_r[i] + 0.587 * pre_g[i] + 0.114 * pre_b[i]) / 255.0);
        m_field[i] = inv_lum;
        hist[(inv_lum * 255.0).min(255.0) as usize] += 1;
    }

    let mut acc = 0.0;
    let mut lo_idx = 0usize;
    for b in 0..256 {
        acc += hist[b] as f64;
        if acc >= 0.01 * n as f64 {
            lo_idx = b;
            break;
        }
    }
    acc = 0.0;
    let mut hi_idx = 255usize;
    for b in (0..256).rev() {
        acc += hist[b] as f64;
        if acc >= 0.01 * n as f64 {
            hi_idx = b;
            break;
        }
    }
    let mut lo = lo_idx as f64 / 255.0;
    let mut hi = hi_idx as f64 / 255.0;
    if hi <= lo {
        lo = 0.0;
        hi = 1.0;
    }
    let inv_span = 1.0 / (hi - lo).max(0.12);
    for i in 0..n {
        m_field[i] = clamp01((m_field[i] - lo) * inv_span);
    }

    let eu = (3.0 * h_sz).round().max(6.0);
    let mut tint_r = vec![0.0f64; n];
    let mut tint_g = vec![0.0f64; n];
    let mut tint_b = vec![0.0f64; n];
    if color_mode == "source" {
        for i in 0..n {
            let p = i * 4;
            let lum = 0.299 * src[p] as f64 + 0.587 * src[p + 1] as f64 + 0.114 * src[p + 2] as f64;
            tint_r[i] = mix(lum, src[p] as f64, 1.25).clamp(0.0, 255.0);
            tint_g[i] = mix(lum, src[p + 1] as f64, 1.25).clamp(0.0, 255.0);
            tint_b[i] = mix(lum, src[p + 2] as f64, 1.25).clamp(0.0, 255.0);
        }
    } else if color_mode == "mono" {
        for i in 0..n {
            let v = 40.0 + 215.0 * m_field[i];
            tint_r[i] = v;
            tint_g[i] = v;
            tint_b[i] = v;
        }
    } else {
        for i in 0..n {
            let u = m_field[i];
            if u < 0.5 {
                let t = u * 2.0;
                tint_r[i] = mix(sh[0], mid_c[0], t);
                tint_g[i] = mix(sh[1], mid_c[1], t);
                tint_b[i] = mix(sh[2], mid_c[2], t);
            } else {
                let t = (u - 0.5) * 2.0;
                tint_r[i] = mix(mid_c[0], hi_c[0], t);
                tint_g[i] = mix(mid_c[1], hi_c[1], t);
                tint_b[i] = mix(mid_c[2], hi_c[2], t);
            }
        }
    }
    let eu_rad = (eu * 0.45).round().max(2.0) as isize;
    gf_box_blur_float(&mut tint_r, w, h, eu_rad);
    gf_box_blur_float(&mut tint_g, w, h, eu_rad);
    gf_box_blur_float(&mut tint_b, w, h, eu_rad);

    let mut dust_map = vec![0.0f64; n];
    let k_cnt = ((n as f64 / (h_sz * h_sz)).ceil() as usize).min(40000);
    let r_base = h_sz * (0.5 + 1.6 * softness);
    let ev = (h_sz / 2.0).round().max(1.0) as usize;
    let ew = h_sz * (2.0 + 22.0 * dispersion);
    let eb = swirl * ew * 0.6;
    let jitter_r = 0.6 * h_sz;

    for i in 0..k_cnt {
        let ii = i as i32;
        let mut sx = ((0.5 + (i as f64 + 1.0) * 0.7548776662466927) % 1.0) * w as f64
            + (dream_hash_int(2 * ii + 11) - 0.5) * jitter_r;
        let mut sy = ((0.5 + (i as f64 + 1.0) * 0.5698402909980532) % 1.0) * h as f64
            + (dream_hash_int(2 * ii + 12) - 0.5) * jitter_r;
        if sx < 0.0 {
            sx += w as f64;
        } else if sx >= w as f64 {
            sx -= w as f64;
        }
        if sy < 0.0 {
            sy += h as f64;
        } else if sy >= h as f64 {
            sy -= h as f64;
        }

        let ix = (sx as usize).min(w - 1);
        let iy = (sy as usize).min(h - 1);
        let l = m_field[iy * w + ix];
        if l <= threshold {
            continue;
        }
        let rank_cut = ((l - threshold) / (1.0 - threshold + 1e-4)).powf(1.35) * (0.35 + 1.2 * density);
        if (i as f64 + 0.5) / k_cnt as f64 >= rank_cut {
            continue;
        }

        let x_l = ix.saturating_sub(ev);
        let x_r = if ix + ev < w { ix + ev } else { w - 1 };
        let y_u = iy.saturating_sub(ev);
        let y_d = if iy + ev < h { iy + ev } else { h - 1 };
        let gx = m_field[iy * w + x_r] - m_field[iy * w + x_l];
        let gy = m_field[y_d * w + ix] - m_field[y_u * w + ix];
        let g_mag = gx.hypot(gy) + 1e-4;
        let c_val = dream_hash_int(3 * ii + 7);
        let h_val = dream_hash_int(5 * ii + 3);
        let phi = TAU * c_val;
        let v_spread = eb * (h_val - 0.5) * 2.0;
        let px = sx - (gx / g_mag) * ew * g_mag * 3.2 + phi.cos() * v_spread;
        let py = sy - (gy / g_mag) * ew * g_mag * 3.2 + phi.sin() * v_spread;

        let radius = r_base * (0.42 + 0.75 * l) * (1.0 + (h_val - 0.5) * 1.4 * grain).max(0.25);
        let alpha = ((0.1 + 0.55 * l) * (1.0 - 0.5 * grain * c_val)).min(1.0);
        if alpha < 0.01 || radius < 0.5 {
            continue;
        }

        let min_x = (px - radius).floor().max(0.0) as isize;
        let max_x = (px + radius).ceil().min((w - 1) as f64) as isize;
        let min_y = (py - radius).floor().max(0.0) as isize;
        let max_y = (py + radius).ceil().min((h - 1) as f64) as isize;
        let inv_r = 1.0 / radius;
        for yy in min_y..=max_y {
            let ddy = yy as f64 - py;
            for xx in min_x..=max_x {
                let dist = (xx as f64 - px).hypot(ddy) * inv_r;
                if dist < 1.0 {
                    let di = yy as usize * w + xx as usize;
                    dust_map[di] = (dust_map[di] + alpha * dream_kernel(dist)).min(1.0);
                }
            }
        }
    }

    let mut lit_r = vec![0.0f64; n];
    let mut lit_g = vec![0.0f64; n];
    let mut lit_b = vec![0.0f64; n];
    for i in 0..n {
        let dm = dust_map[i];
        lit_r[i] = dm * (tint_r[i] / 255.0);
        lit_g[i] = dm * (tint_g[i] / 255.0);
        lit_b[i] = dm * (tint_b[i] / 255.0);
    }

    let (glow_r, glow_g, glow_b) = if glow > 0.0 {
        let mut gr = lit_r.clone();
        let mut gg = lit_g.clone();
        let mut gb = lit_b.clone();
        let g_rad = ((h_sz * (1.5 + 6.0 * glow)) / 3.0).round().max(2.0) as isize;
        gf_box_blur_float(&mut gr, w, h, g_rad);
        gf_box_blur_float(&mut gg, w, h, g_rad);
        gf_box_blur_float(&mut gb, w, h, g_rad);
        (Some(gr), Some(gg), Some(gb))
    } else {
        (None, None, None)
    };

    let bg = if color_mode == "source" {
        [5u8, 6, 10]
    } else if color_mode == "mono" {
        [0u8, 0, 0]
    } else {
        bg_rgb
    };
    let g_boost = if glow > 0.0 { 0.35 + 0.6 * glow } else { 0.0 };
    let dst = image.as_mut();
    for i in 0..n {
        let p = i * 4;
        let mut rr = bg[0] as f64 / 255.0 + lit_r[i];
        let mut rg = bg[1] as f64 / 255.0 + lit_g[i];
        let mut rb = bg[2] as f64 / 255.0 + lit_b[i];
        if let (Some(ref gr), Some(ref gg), Some(ref gb)) = (&glow_r, &glow_g, &glow_b) {
            rr += gr[i] * g_boost;
            rg += gg[i] * g_boost;
            rb += gb[i] * g_boost;
        }
        dst[p] = clamp_byte(rr * 255.0);
        dst[p + 1] = clamp_byte(rg * 255.0);
        dst[p + 2] = clamp_byte(rb * 255.0);
    }
}

pub fn apply_progressive_blur(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let mode = eff.str_param("mode", "progressive");
    let amount = clamp01(eff.f64_param("amount", 50.0) / 100.0);
    let near = clamp01(eff.f64_param("near", 0.0) / 100.0);
    let far = clamp01(eff.f64_param("far", 80.0) / 100.0);
    let ang = (eff.f64_param("angle", 0.0) * PI) / 180.0;
    let focus = clamp01(eff.f64_param("focus", 40.0) / 100.0);
    let spread = (eff.f64_param("spread", 100.0) / 100.0).max(0.05);
    let anchor_x = clamp01(eff.f64_param("anchorX", 50.0) / 100.0) * w as f64;
    let anchor_y = clamp01(eff.f64_param("anchorY", 50.0) / 100.0) * h as f64;

    if mode == "progressive" {
        let max_ramp = near.max(far);
        if max_ramp <= 0.01 {
            return;
        }
        let rad = (0.32 * max_ramp * 48.0).round().max(1.0) as isize;
        let (r_b, g_b, b_b) = gaussian_blur_planes(image.as_raw(), w, h, rad);
        let dst = image.as_mut();
        let c_a = ang.cos();
        let s_a = ang.sin();
        let hx = w as f64 / 2.0;
        let hy = h as f64 / 2.0;
        let half_span = (c_a.abs() * hx + s_a.abs() * hy).max(1.0);
        let inv_max = if max_ramp > 0.0 { 1.0 / max_ramp } else { 0.0 };
        for y in 0..h {
            for x in 0..w {
                let proj = ((x as f64 - hx) * c_a + (y as f64 - hy) * s_a) / half_span;
                let grad_t = clamp01(0.5 + 0.5 * proj);
                let mask = clamp01(mix(near, far, grad_t) * inv_max);
                let i = y * w + x;
                let idx = i * 4;
                dst[idx] = clamp_byte(mix(dst[idx] as f64, r_b[i], mask));
                dst[idx + 1] = clamp_byte(mix(dst[idx + 1] as f64, g_b[i], mask));
                dst[idx + 2] = clamp_byte(mix(dst[idx + 2] as f64, b_b[i], mask));
            }
        }
        return;
    }

    if mode == "zoom" {
        if amount <= 0.005 {
            return;
        }
        let src = image.as_raw().to_vec();
        let dst = image.as_mut();
        let max_r = (w as f64).hypot(h as f64) / 2.0;
        let max_r = if max_r == 0.0 { 1.0 } else { max_r };
        let n_taps = (12.0 + 24.0 * amount).round().max(8.0) as usize;
        let zoom_max = 1.0 + 0.6 * amount;
        let r0 = (max_r * focus * 0.45).max(1.0);
        let r1 = (max_r * (0.28 + 0.6 * focus)).max(r0 + 2.0);
        for y in 0..h {
            let dy = y as f64 - anchor_y;
            for x in 0..w {
                let dx = x as f64 - anchor_x;
                let r = dx.hypot(dy);
                let blur_mask = smoothstep(r0, r1, r);
                if blur_mask <= 0.005 {
                    continue;
                }
                let mut ar = 0.0;
                let mut ag = 0.0;
                let mut ab = 0.0;
                let mut wsum = 0.0;
                for k in 0..n_taps {
                    let wt = 1.0 / (k + 1) as f64;
                    let scale = 1.0 + (k as f64 / (n_taps - 1).max(1) as f64) * (zoom_max - 1.0);
                    let sx = (anchor_x + dx / scale).round().clamp(0.0, (w - 1) as f64) as usize;
                    let sy = (anchor_y + dy / scale).round().clamp(0.0, (h - 1) as f64) as usize;
                    let si = (sy * w + sx) * 4;
                    ar += src[si] as f64 * wt;
                    ag += src[si + 1] as f64 * wt;
                    ab += src[si + 2] as f64 * wt;
                    wsum += wt;
                }
                let idx = (y * w + x) * 4;
                dst[idx] = clamp_byte(mix(src[idx] as f64, ar / wsum, blur_mask));
                dst[idx + 1] = clamp_byte(mix(src[idx + 1] as f64, ag / wsum, blur_mask));
                dst[idx + 2] = clamp_byte(mix(src[idx + 2] as f64, ab / wsum, blur_mask));
            }
        }
        return;
    }

    if mode == "glassy" {
        if amount <= 0.005 {
            return;
        }
        let rad = (3.0 + 24.0 * amount).round().max(2.0) as isize;
        let (r_b, g_b, b_b) = gaussian_blur_planes(image.as_raw(), w, h, rad);
        let dst = image.as_mut();
        let sat = 1.0 + 0.4 * amount;
        let ctr = 1.06 + 0.26 * amount;
        let cell_scale = 1.6 + 2.4 * amount;
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                let p = i * 4;
                let mut rr = (r_b[i] / 255.0 - 0.5) * ctr + 0.5;
                let mut gg = (g_b[i] / 255.0 - 0.5) * ctr + 0.5;
                let mut bb = (b_b[i] / 255.0 - 0.5) * ctr + 0.5;
                let l = 0.299 * rr + 0.587 * gg + 0.114 * bb;
                rr = clamp01(mix(l, rr, sat));
                gg = clamp01(mix(l, gg, sat));
                bb = clamp01(mix(l, bb, sat));
                let sheen_t = (x as f64 / w.max(1) as f64 + y as f64 / h.max(1) as f64) * 0.5;
                let sheen = mix(0.55, -0.35, sheen_t) * (0.22 + 0.22 * amount);
                let noise = (gf_vnoise_xy(x as f64 / (4.0 * cell_scale), y as f64 / (4.0 * cell_scale)) - 0.5) * (0.08 + 0.1 * amount);
                dst[p] = clamp_byte((rr + sheen + noise) * 255.0);
                dst[p + 1] = clamp_byte((gg + sheen + noise) * 255.0);
                dst[p + 2] = clamp_byte((bb + sheen + noise) * 255.0);
            }
        }
        return;
    }

    if amount <= 0.005 {
        return;
    }
    let max_rad = (amount * 30.0).round().max(2.0) as isize;
    let src = image.as_raw().to_vec();
    let (r1, g1, b1) = gaussian_blur_planes(&src, w, h, ((max_rad as f64 * 0.35).round() as isize).max(1));
    let (r2, g2, b2) = gaussian_blur_planes(&src, w, h, max_rad);
    let dst = image.as_mut();
    let max_dist = anchor_x
        .hypot(anchor_y)
        .max((w as f64 - anchor_x).hypot(anchor_y))
        .max(anchor_x.hypot(h as f64 - anchor_y))
        .max((w as f64 - anchor_x).hypot(h as f64 - anchor_y))
        .max(1.0);
    let c_a = ang.cos();
    let s_a = ang.sin();

    for y in 0..h {
        for x in 0..w {
            let t = if mode == "dof_tilt" {
                let d = ((x as f64 - anchor_x) * -s_a + (y as f64 - anchor_y) * c_a).abs() / (h as f64 * 0.5).max(1.0);
                smoothstep(0.15 * spread, 0.85 * spread, d)
            } else {
                let d = (x as f64 - anchor_x).hypot(y as f64 - anchor_y) / max_dist;
                smoothstep(0.15 * spread, 0.75 * spread, d)
            };
            let i = y * w + x;
            let p = i * 4;
            let (rr, gg, rb) = if t < 0.5 {
                let k = t * 2.0;
                (mix(dst[p] as f64, r1[i], k), mix(dst[p + 1] as f64, g1[i], k), mix(dst[p + 2] as f64, b1[i], k))
            } else {
                let k = (t - 0.5) * 2.0;
                (mix(r1[i], r2[i], k), mix(g1[i], g2[i], k), mix(b1[i], b2[i], k))
            };
            dst[p] = clamp_byte(rr);
            dst[p + 1] = clamp_byte(gg);
            dst[p + 2] = clamp_byte(rb);
        }
    }
}
