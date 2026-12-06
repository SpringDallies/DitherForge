use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// 15. LED Matrix Panel (1w_w6bk2u9ijc.js renderLedMatrix)
// ============================================================================
pub fn apply_led_matrix_panel(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let scale_val = eff.f32_param("ledScale", 45.0) as f64;
    let td_val = ((w as f64 / 900.0) * (4.0 + (scale_val / 100.0) * 24.0)).round().max(3.0);
    let pitch = (1.4 * td_val).max(4.0);
    let half = 0.5 * pitch;
    let glow_amt = clamp01(eff.f32_param("ledGlow", 60.0) as f64 / 100.0);
    let led_type = eff.str_param("ledType", "round");
    let solid = eff.hex_param("ledColor", [255, 122, 24]);
    let bg = eff.hex_param("ledBg", [0, 0, 0]);
    let solid_r = solid[0] as f64;
    let solid_g = solid[1] as f64;
    let solid_b = solid[2] as f64;
    let bg_r = bg[0] as f64;
    let bg_g = bg[1] as f64;
    let bg_b = bg[2] as f64;
    let bright = (eff.f32_param("ledBrightness", 100.0) as f64 / 100.0).max(0.1);
    let use_source = eff.str_param("ledColorMode", "solid") == "source" && led_type != "stripe";

    let cols = (w as f64 / pitch).ceil() as usize;
    let rows = (h as f64 / pitch).ceil() as usize;

    let mut acc = vec![0.0f64; w * h * 3];
    for i in 0..(w * h) {
        acc[i * 3] = bg_r;
        acc[i * 3 + 1] = bg_g;
        acc[i * 3 + 2] = bg_b;
    }

    let stripe_w = 0.24 * pitch;
    let stripe_h = 1.5 * half;
    let stripe_step = 0.3 * pitch;

    let paint_radial = |acc: &mut [f64], cx: f64, cy: f64, rad: f64, stops: &[(f64, f64, f64, f64, f64)]| {
        let x0 = (cx - rad - 1.0).floor().max(0.0) as usize;
        let x1 = ((cx + rad + 1.0).ceil() as isize).min(w as isize - 1).max(0) as usize;
        let y0 = (cy - rad - 1.0).floor().max(0.0) as usize;
        let y1 = ((cy + rad + 1.0).ceil() as isize).min(h as isize - 1).max(0) as usize;
        let denom_r = rad.max(0.001);
        for yy in y0..=y1 {
            let dy = yy as f64 + 0.5 - cy;
            for xx in x0..=x1 {
                let dx = xx as f64 + 0.5 - cx;
                let t = dx.hypot(dy) / denom_r;
                if t > 1.0 {
                    continue;
                }
                let mut s_idx = 0usize;
                while s_idx < stops.len() - 2 && t > stops[s_idx + 1].0 {
                    s_idx += 1;
                }
                let s0 = stops[s_idx];
                let s1 = stops[(s_idx + 1).min(stops.len() - 1)];
                let f = if s1.0 > s0.0 { (t - s0.0) / (s1.0 - s0.0) } else { 0.0 };
                let sr = mix(s0.1, s1.1, f);
                let sg = mix(s0.2, s1.2, f);
                let sb = mix(s0.3, s1.3, f);
                let sa = mix(s0.4, s1.4, f);
                if sa > 0.001 {
                    let p = (yy * w + xx) * 3;
                    acc[p] += sr * sa;
                    acc[p + 1] += sg * sa;
                    acc[p + 2] += sb * sa;
                }
            }
        }
    };

    let paint_disc = |acc: &mut [f64], cx: f64, cy: f64, rad: f64, r: f64, g: f64, b: f64, a: f64, alpha_blend: bool| {
        let x0 = (cx - rad - 1.0).floor().max(0.0) as usize;
        let x1 = ((cx + rad + 1.0).ceil() as isize).min(w as isize - 1).max(0) as usize;
        let y0 = (cy - rad - 1.0).floor().max(0.0) as usize;
        let y1 = ((cy + rad + 1.0).ceil() as isize).min(h as isize - 1).max(0) as usize;
        for yy in y0..=y1 {
            let dy = yy as f64 + 0.5 - cy;
            for xx in x0..=x1 {
                let dx = xx as f64 + 0.5 - cx;
                let cov = 1.0 - smoothstep(rad - 0.7, rad + 0.7, dx.hypot(dy));
                if cov <= 0.001 {
                    continue;
                }
                let p = (yy * w + xx) * 3;
                let eff_a = a * cov;
                if alpha_blend {
                    acc[p] = mix(acc[p], r, eff_a);
                    acc[p + 1] = mix(acc[p + 1], g, eff_a);
                    acc[p + 2] = mix(acc[p + 2], b, eff_a);
                } else {
                    acc[p] += r * eff_a;
                    acc[p + 1] += g * eff_a;
                    acc[p + 2] += b * eff_a;
                }
            }
        }
    };

    let paint_rect = |acc: &mut [f64], rx0: f64, ry0: f64, rw: f64, rh: f64, r: f64, g: f64, b: f64, a: f64, alpha_blend: bool| {
        let x0 = rx0.floor().max(0.0) as usize;
        let x1 = ((rx0 + rw).ceil() as isize).min(w as isize - 1).max(0) as usize;
        let y0 = ry0.floor().max(0.0) as usize;
        let y1 = ((ry0 + rh).ceil() as isize).min(h as isize - 1).max(0) as usize;
        for yy in y0..=y1 {
            let cy_cov = clamp01((yy as f64 + 1.0 - ry0).min(ry0 + rh - yy as f64));
            for xx in x0..=x1 {
                let cx_cov = clamp01((xx as f64 + 1.0 - rx0).min(rx0 + rw - xx as f64));
                let eff_a = a * cx_cov * cy_cov;
                if eff_a <= 0.001 {
                    continue;
                }
                let p = (yy * w + xx) * 3;
                if alpha_blend {
                    acc[p] = mix(acc[p], r, eff_a);
                    acc[p + 1] = mix(acc[p + 1], g, eff_a);
                    acc[p + 2] = mix(acc[p + 2], b, eff_a);
                } else {
                    acc[p] += r * eff_a;
                    acc[p + 1] += g * eff_a;
                    acc[p + 2] += b * eff_a;
                }
            }
        }
    };

    // Pass 1: unlit LED housing sockets
    let sock_alpha = if use_source { 0.05 } else { 0.06 };
    let sock_r = if use_source { 255.0 } else { solid_r };
    let sock_g = if use_source { 255.0 } else { solid_g };
    let sock_b = if use_source { 255.0 } else { solid_b };
    for row in 0..rows {
        let cy = row as f64 * pitch + half;
        for col in 0..cols {
            let cx = col as f64 * pitch + half;
            if led_type == "square" {
                let t = 0.78 * half;
                paint_rect(&mut acc, cx - t, cy - t, 2.0 * t, 2.0 * t, sock_r, sock_g, sock_b, sock_alpha, true);
            } else if led_type == "stripe" {
                for k in 0..3 {
                    paint_rect(
                        &mut acc,
                        cx + (k as f64 - 1.0) * stripe_step - 0.5 * stripe_w,
                        cy - 0.5 * stripe_h,
                        stripe_w,
                        stripe_h,
                        sock_r,
                        sock_g,
                        sock_b,
                        sock_alpha,
                        true,
                    );
                }
            } else {
                let rad = half * if led_type == "bulb" { 0.62 } else { 0.42 };
                paint_disc(&mut acc, cx, cy, rad, sock_r, sock_g, sock_b, sock_alpha, true);
            }
        }
    }

    // Pass 2: lit diodes with additive halo + hot core + bulb glint
    let half_pitch_int = ((pitch as i32) >> 1) as f64;
    for row in 0..rows {
        let cy = row as f64 * pitch + half;
        let sy = ((row as f64 * pitch + half_pitch_int).floor() as isize).clamp(0, h as isize - 1) as usize;
        for col in 0..cols {
            let cx = col as f64 * pitch + half;
            let sx = ((col as f64 * pitch + half_pitch_int).floor() as isize).clamp(0, w as isize - 1) as usize;
            let s_idx = (sy * w + sx) * 4;
            let sr = src[s_idx] as f64;
            let sg = src[s_idx + 1] as f64;
            let sb = src[s_idx + 2] as f64;
            let mut lum = luma255(sr, sg, sb) / 255.0;
            if lum < 0.04 {
                continue;
            }
            lum = clamp01(lum * bright);

            if led_type == "stripe" {
                let halo_r = half * (0.8 + 1.8 * glow_amt);
                paint_radial(
                    &mut acc,
                    cx,
                    cy,
                    halo_r,
                    &[
                        (0.0, sr, sg, sb, 0.5 * lum * (0.4 + glow_amt)),
                        (1.0, sr, sg, sb, 0.0),
                    ],
                );
                let rgb = [sr, sg, sb];
                for k in 0..3 {
                    let val = clamp01((rgb[k] / 255.0) * bright);
                    paint_rect(
                        &mut acc,
                        cx + (k as f64 - 1.0) * stripe_step - 0.5 * stripe_w,
                        cy - 0.5 * stripe_h,
                        stripe_w,
                        stripe_h,
                        if k == 0 { 255.0 } else { 0.0 },
                        if k == 1 { 255.0 } else { 0.0 },
                        if k == 2 { 255.0 } else { 0.0 },
                        0.9 * val,
                        false,
                    );
                }
                continue;
            }

            let (ur, ug, ub) = if use_source {
                let l255 = luma255(sr, sg, sb);
                let sat_boost = 0.5 + 0.5 * smoothstep(0.0, 0.9, l255 / 255.0);
                (
                    clamp_byte(l255 + 1.25 * (sr - l255)) as f64 * sat_boost,
                    clamp_byte(l255 + 1.25 * (sg - l255)) as f64 * sat_boost,
                    clamp_byte(l255 + 1.25 * (sb - l255)) as f64 * sat_boost,
                )
            } else {
                (solid_r, solid_g, solid_b)
            };

            let l2 = lum * lum;
            let core_r = ur + (255.0 - ur) * l2 * 0.7;
            let core_g = ug + (255.0 - ug) * l2 * 0.7;
            let core_b = ub + (255.0 - ub) * l2 * 0.7;
            let halo_r = half * (0.9 + 2.2 * glow_amt) * (0.55 + 0.45 * lum);

            paint_radial(
                &mut acc,
                cx,
                cy,
                halo_r,
                &[
                    (0.0, core_r, core_g, core_b, 0.95 * lum),
                    (0.28, ur, ug, ub, 0.72 * lum),
                    (0.6, ur, ug, ub, 0.28 * lum * (0.4 + glow_amt)),
                    (1.0, ur, ug, ub, 0.0),
                ],
            );

            if led_type == "square" {
                let t = half * (0.34 + 0.46 * lum);
                paint_rect(&mut acc, cx - t, cy - t, 2.0 * t, 2.0 * t, core_r, core_g, core_b, 0.85 * lum, false);
            } else if led_type == "bulb" {
                let rad = half * (0.42 + 0.48 * lum);
                paint_disc(&mut acc, cx, cy, rad, core_r, core_g, core_b, 0.8 * lum, false);
                paint_radial(
                    &mut acc,
                    cx - 0.28 * rad,
                    cy - 0.3 * rad,
                    (0.38 * rad).max(0.5),
                    &[
                        (0.0, 255.0, 255.0, 255.0, 0.85 * lum),
                        (1.0, 255.0, 255.0, 255.0, 0.0),
                    ],
                );
            } else {
                let rad = half * (0.3 + 0.5 * lum);
                paint_disc(&mut acc, cx, cy, rad, core_r, core_g, core_b, 0.85 * lum, false);
            }
        }
    }

    for i in 0..(w * h) {
        dst[i * 4] = clamp_byte(acc[i * 3]);
        dst[i * 4 + 1] = clamp_byte(acc[i * 3 + 1]);
        dst[i * 4 + 2] = clamp_byte(acc[i * 3 + 2]);
    }
}


fn add_line_rgb(
    r_buf: &mut [f64],
    g_buf: &mut [f64],
    b_buf: &mut [f64],
    w: usize,
    h: usize,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    cr: f64,
    cg: f64,
    cb: f64,
    alpha: f64,
    thickness: f64,
) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let steps = dx.hypot(dy).ceil().max(1.0) as isize;
    let rad = ((thickness - 1.0) * 0.5).max(0.0);
    let ir = rad.ceil() as isize;
    for s in 0..=steps {
        let t = s as f64 / steps as f64;
        let px = x0 + dx * t;
        let py = y0 + dy * t;
        let ix = px.round() as isize;
        let iy = py.round() as isize;
        for oy in -ir..=ir {
            let yy = iy + oy;
            if yy < 0 || yy >= h as isize {
                continue;
            }
            for ox in -ir..=ir {
                let xx = ix + ox;
                if xx < 0 || xx >= w as isize {
                    continue;
                }
                let d = if ir == 0 {
                    1.0
                } else {
                    (1.0 - (ox as f64).hypot(oy as f64) / (rad + 0.6)).max(0.0)
                };
                if d <= 0.0 {
                    continue;
                }
                let a = alpha * d;
                let idx = (yy as usize) * w + (xx as usize);
                r_buf[idx] += cr * a;
                g_buf[idx] += cg * a;
                b_buf[idx] += cb * a;
            }
        }
    }
}

fn add_disc_rgb(
    r_buf: &mut [f64],
    g_buf: &mut [f64],
    b_buf: &mut [f64],
    w: usize,
    h: usize,
    cx: f64,
    cy: f64,
    radius: f64,
    cr: f64,
    cg: f64,
    cb: f64,
    alpha: f64,
) {
    let min_x = (cx - radius).floor().max(0.0) as isize;
    let max_x = (cx + radius).ceil().min((w - 1) as f64) as isize;
    let min_y = (cy - radius).floor().max(0.0) as isize;
    let max_y = (cy + radius).ceil().min((h - 1) as f64) as isize;
    let inv_r = 1.0 / radius.max(0.5);
    for yy in min_y..=max_y {
        let dy = yy as f64 - cy;
        for xx in min_x..=max_x {
            let dist = (xx as f64 - cx).hypot(dy) * inv_r;
            if dist >= 1.0 {
                continue;
            }
            let a = alpha * smoothstep(1.0, 0.25, dist);
            let idx = (yy as usize) * w + (xx as usize);
            r_buf[idx] += cr * a;
            g_buf[idx] += cg * a;
            b_buf[idx] += cb * a;
        }
    }
}

fn crt_shadow_ink(id: f64) -> [f64; 3] {
    if id < 0.5 {
        [0.004, 0.075, 0.035]
    } else if id < 1.5 {
        [0.085, 0.028, 0.0]
    } else if id < 2.5 {
        [0.0, 0.045, 0.1]
    } else if id < 3.5 {
        [0.075, 0.0, 0.09]
    } else {
        [0.1, 0.0, 0.22]
    }
}

fn crt_highlight(id: f64) -> [f64; 3] {
    if id < 0.5 {
        [0.55, 1.0, 0.78]
    } else if id < 1.5 {
        [1.0, 0.72, 0.24]
    } else if id < 2.5 {
        [0.62, 0.9, 1.0]
    } else if id < 3.5 {
        [1.0, 0.48, 0.88]
    } else {
        [0.42, 1.0, 0.93]
    }
}

fn crt_hue_shift(r: f64, g: f64, b: f64, hue_rad: f64) -> [f64; 3] {
    if hue_rad.abs() <= 0.001 {
        return [r, g, b];
    }
    let mx = r.max(g).max(b);
    let mn = r.min(g).min(b);
    let d = mx - mn;
    if d <= 1e-6 {
        return [r, g, b];
    }
    let mut h = if (mx - r).abs() < 1e-12 {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if (mx - g).abs() < 1e-12 {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    h = fract(h / 6.0 + hue_rad / TAU);
    let s = if mx > 0.0 { d / mx } else { 0.0 };
    let kr = (fract(h) * 6.0 - 3.0).abs();
    let kg = (fract(h + 2.0 / 3.0) * 6.0 - 3.0).abs();
    let kb = (fract(h + 1.0 / 3.0) * 6.0 - 3.0).abs();
    [
        mx * mix(1.0, clamp01(kr - 1.0), s),
        mx * mix(1.0, clamp01(kg - 1.0), s),
        mx * mix(1.0, clamp01(kb - 1.0), s),
    ]
}

pub fn apply_crt_screen(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let u_mask = match eff.str_param("mask", "dots") {
        "grille" => 0.0,
        "slot" => 1.0,
        _ => 2.0,
    };
    let u_pal = match eff.str_param("palette", "rgb") {
        "phosphor" => 0.0,
        "amber" => 1.0,
        "ice" => 2.0,
        "magenta" => 3.0,
        "vapor" => 4.0,
        _ => 5.0,
    };
    let p_norm = clamp01(eff.f64_param("pitch", 30.0) / 100.0);
    let pitch = (2.5 + 9.5 * p_norm + p_norm * p_norm * p_norm * 22.0).max(2.0);
    let row_pitch = pitch * 1.3;
    let u_scan = clamp01(eff.f64_param("scanlines", 30.0) / 100.0);
    let u_glow = eff.f64_param("glow", 60.0);
    let u_curve = clamp01(eff.f64_param("curvature", 25.0) / 100.0);
    let u_vig = clamp01(eff.f64_param("vignette", 45.0) / 100.0);
    let u_noise = clamp01(eff.f64_param("noise", 30.0) / 100.0);
    let u_aberr = (eff.f64_param("aberration", 20.0) / 100.0) * 3.0;
    let u_int = (eff.f64_param("intensity", 100.0) / 100.0).max(0.1);
    let u_hue = (eff.f64_param("hue", 0.0) * PI) / 180.0;
    let u_glow_gain = 0.35 + (u_glow / 100.0) * 1.15;

    let mut gr_r = vec![0.0f64; n];
    let mut gr_g = vec![0.0f64; n];
    let mut gr_b = vec![0.0f64; n];

    let scan_mean = 1.0 - u_scan * 0.325;
    let sh_col = crt_shadow_ink(u_pal);
    let hi_col = crt_highlight(u_pal);

    for y in 0..h {
        let py = (h - 1 - y) as f64 + 0.5;
        for x in 0..w {
            let px = x as f64 + 0.5;
            let col_i = (px / pitch).floor() as isize;
            let fx = fract(px / pitch);
            let y_off = if u_mask > 0.5 { ((col_i & 1) as f64) * 0.5 } else { 0.0 };
            let row_i = (py / row_pitch + y_off).floor();
            let fy = fract(py / row_pitch + y_off);

            let sample_col = if u_pal > 4.5 {
                ((col_i as f64 / 3.0).floor()) * 3.0 + 1.5
            } else {
                col_i as f64 + 0.5
            };
            let su = (sample_col * pitch) / w as f64;
            let sv = ((row_i + 0.5 - y_off) * row_pitch) / h as f64;
            let rgb = gf_sample_gl_uv(&src, w, h, su, sv);
            let sr = rgb[0] / 255.0;
            let sg = rgb[1] / 255.0;
            let sb = rgb[2] / 255.0;
            let lum = clamp01(0.299 * sr + 0.587 * sg + 0.114 * sb);
            let l = lum.powf(0.85);
            let l_shape = l.min(0.92);

            let dxs = (fx - 0.5).abs();
            let (shape, duty) = if u_mask > 1.5 {
                let r_dot = dxs.hypot((fy - 0.5).abs()) * 2.0;
                let rad = mix(0.52, 0.88, l_shape);
                (
                    1.0 - smoothstep(rad - 0.12, rad + 0.1, r_dot),
                    PI * 0.7 * 0.7 * 0.25,
                )
            } else {
                let hw = mix(0.2, 0.35, l_shape);
                let mut sh = 1.0 - smoothstep(hw - 0.1, hw + 0.06, dxs);
                let mut du = 2.0 * 0.275;
                if u_mask > 0.5 {
                    let dys = (fy - 0.5).abs();
                    let vh = mix(0.26, 0.45, l_shape);
                    sh *= 1.0 - smoothstep(vh - 0.12, vh + 0.05, dys);
                    du *= 2.0 * 0.355;
                }
                (sh, du)
            };

            let (er, eg, eb) = if u_pal > 4.5 {
                let sub = col_i.rem_euclid(3);
                let hot = 0.3 * smoothstep(0.82, 1.0, lum);
                (
                    if sub == 0 { sr.powf(0.9) } else { 0.0 } + hot,
                    if sub == 1 { sg.powf(0.9) } else { 0.0 } + hot,
                    if sub == 2 { sb.powf(0.9) } else { 0.0 } + hot,
                )
            } else {
                let t = smoothstep(0.03, 0.92, lum);
                let white_core = smoothstep(0.78, 1.0, lum) * 0.85 * 0.55;
                let br = mix(sh_col[0], hi_col[0], t) + white_core;
                let bg = mix(sh_col[1], hi_col[1], t) + white_core;
                let bb = mix(sh_col[2], hi_col[2], t) + white_core;
                let shifted = crt_hue_shift(br, bg, bb, u_hue);
                let amp = 0.06 + 0.94 * l;
                (shifted[0] * amp, shifted[1] * amp, shifted[2] * amp)
            };

            let scan = 1.0 - u_scan * 0.65 * (0.5 + 0.5 * ((py / row_pitch) * TAU).cos());
            let mask_a = shape * scan;
            let d = duty.clamp(0.25, 1.0) * scan_mean;
            let gain = mask_a / d;
            let idx = y * w + x;
            gr_r[idx] = er * gain;
            gr_g[idx] = eg * gain;
            gr_b[idx] = eb * gain;
        }
    }

    let qw = (w >> 2).max(1);
    let qh = (h >> 2).max(1);
    let mut q_r = vec![0.0f64; qw * qh];
    let mut q_g = vec![0.0f64; qw * qh];
    let mut q_b = vec![0.0f64; qw * qh];
    for qy in 0..qh {
        let sy = (qy * 4).min(h - 1);
        for qx in 0..qw {
            let sx = (qx * 4).min(w - 1);
            let si = sy * w + sx;
            let qi = qy * qw + qx;
            q_r[qi] = gr_r[si];
            q_g[qi] = gr_g[si];
            q_b[qi] = gr_b[si];
        }
    }
    let h_rad = (1.5 + (u_glow / 100.0) * 3.5).round().max(1.0) as isize;
    gf_box_blur_float(&mut q_r, qw, qh, h_rad);
    gf_box_blur_float(&mut q_g, qw, qh, h_rad);
    gf_box_blur_float(&mut q_b, qw, qh, h_rad);

    let sample_plane = |buf: &[f64], pw: usize, ph: usize, uu: f64, vv: f64| -> f64 {
        let cx = clamp01(uu) * (pw - 1) as f64;
        let cy = (1.0 - clamp01(vv)) * (ph - 1) as f64;
        let x0 = cx as usize;
        let y0 = cy as usize;
        let x1 = if x0 + 1 < pw { x0 + 1 } else { x0 };
        let y1 = if y0 + 1 < ph { y0 + 1 } else { y0 };
        let tx = cx - x0 as f64;
        let ty = cy - y0 as f64;
        let i00 = buf[y0 * pw + x0];
        let i10 = buf[y0 * pw + x1];
        let i01 = buf[y1 * pw + x0];
        let i11 = buf[y1 * pw + x1];
        mix(mix(i00, i10, tx), mix(i01, i11, tx), ty)
    };

    let dst = image.as_mut();
    let k_curve = u_curve * 0.3;
    let ab = u_aberr / w as f64;
    let shoulder = |c: f64| -> f64 {
        if c >= 0.75 {
            0.75 + 0.25 * (1.0 - (-(c - 0.75) / 0.25).exp())
        } else {
            c
        }
    };

    for y in 0..h {
        let v = 1.0 - (y as f64 + 0.5) / h as f64;
        for x in 0..w {
            let u = (x as f64 + 0.5) / w as f64;
            let cu = u - 0.5;
            let cv = v - 0.5;
            let r2 = cu * cu + cv * cv;
            let warp_m = 1.0 + k_curve * r2 + k_curve * 0.6 * r2 * r2;
            let wu = 0.5 + cu * warp_m;
            let wv = 0.5 + cv * warp_m;
            let min_d = wu.min(1.0 - wu).min(wv.min(1.0 - wv));
            let di = (y * w + x) * 4;
            if min_d < 0.0 {
                dst[di] = 0;
                dst[di + 1] = 0;
                dst[di + 2] = 0;
                continue;
            }
            let edge_fade = smoothstep(0.0, 0.006 + u_curve * 0.006, min_d);
            let mut cr = sample_plane(&gr_r, w, h, wu - ab, wv);
            let mut cg = sample_plane(&gr_g, w, h, wu, wv);
            let mut cb = sample_plane(&gr_b, w, h, wu + ab, wv);
            let hr = sample_plane(&q_r, qw, qh, wu, wv);
            let hg = sample_plane(&q_g, qw, qh, wu, wv);
            let hb = sample_plane(&q_b, qw, qh, wu, wv);

            let g_fac = u_glow_gain * u_int * 1.8;
            cr = cr * u_int + (1.0 - (-hr * g_fac).exp()) * (1.0 - 0.5 * cr);
            cg = cg * u_int + (1.0 - (-hg * g_fac).exp()) * (1.0 - 0.5 * cg);
            cb = cb * u_int + (1.0 - (-hb * g_fac).exp()) * (1.0 - 0.5 * cb);

            if u_noise > 0.001 {
                let n_val = gf_hash21_xy(x as f64 + 0.5, y as f64 + 0.5);
                let lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
                let amp = (n_val - 0.5) * u_noise * mix(0.16, 0.05, clamp01(lum * 2.0));
                cr += amp;
                cg += amp;
                cb += amp;
            }

            let vig = 1.0 - u_vig * smoothstep(0.08, 0.55, (wu - 0.5).powi(2) + (wv - 0.5).powi(2));
            cr *= vig * edge_fade;
            cg *= vig * edge_fade;
            cb *= vig * edge_fade;

            dst[di] = clamp_byte(shoulder(cr) * 255.0);
            dst[di + 1] = clamp_byte(shoulder(cg) * 255.0);
            dst[di + 2] = clamp_byte(shoulder(cb) * 255.0);
        }
    }
}

pub fn apply_scanline_gf(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let spacing = (eff.f64_param("spacing", 4.0).round() as usize).max(2);
    let dark_mul = 1.0 - (eff.f64_param("darkness", 55.0) / 100.0) * 0.9;
    let drift = eff.f64_param("drift", 15.0) / 100.0;
    let thick = (eff.f64_param("thickness", 1.0).round() as usize).clamp(1, spacing);
    let bloom_mul = 1.0 + (eff.f64_param("bloom", 0.0) / 100.0) * 0.6;
    let [tr, tg, tb] = parse_hex_rgb(eff.str_param("tint", "#ffffff"), [255, 255, 255]);
    let ir = tr as f64 / 255.0;
    let ig = tg as f64 / 255.0;
    let ib = tb as f64 / 255.0;

    for y in 0..h {
        let line_mul = if y % spacing < thick { dark_mul } else { bloom_mul };
        let d_shift = ((0.08 * y as f64).sin() * drift * spacing as f64 * 2.0).round() as isize;
        for x in 0..w {
            let rx = (x as isize + d_shift).clamp(0, w as isize - 1) as usize;
            let bx = (x as isize - d_shift).clamp(0, w as isize - 1) as usize;
            let di = (y * w + x) * 4;
            dst[di] = clamp_byte(src[(y * w + rx) * 4] as f64 * line_mul * ir);
            dst[di + 1] = clamp_byte(src[di + 1] as f64 * line_mul * ig);
            dst[di + 2] = clamp_byte(src[(y * w + bx) * 4 + 2] as f64 * line_mul * ib);
        }
    }
}

pub fn apply_neon_grid(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let dst = image.as_mut();
    let s = (2.1
        * ((w as f64 / 900.0) * (4.0 + (eff.f64_param("scale", 45.0) / 100.0) * 24.0))
            .round()
            .max(3.0))
    .round()
    .max(8.0);
    let glow = clamp01(eff.f64_param("glow", 60.0) / 100.0);
    let warp = clamp01(eff.f64_param("warp", 35.0) / 100.0);
    let [gc_r, gc_g, gc_b] = parse_hex_rgb(eff.str_param("color", "#69ffeb"), [105, 255, 235]);

    let v_step = (0.5 * s).round().max(2.0) as usize;
    let gw = (w + v_step - 1) / v_step + 1;
    let gh = (h + v_step - 1) / v_step + 1;
    let mut lum_grid = vec![0.0f64; gw * gh];
    for gy in 0..gh {
        let sy = (gy * v_step).min(h - 1);
        for gx in 0..gw {
            let sx = (gx * v_step).min(w - 1);
            let p = (sy * w + sx) * 4;
            lum_grid[gy * gw + gx] = luma01(dst[p], dst[p + 1], dst[p + 2]);
        }
    }
    let mut grad_x = vec![0.0f64; gw * gh];
    let mut grad_y = vec![0.0f64; gw * gh];
    for gy in 0..gh {
        let y0 = gy.saturating_sub(1);
        let y1 = (gy + 1).min(gh - 1);
        for gx in 0..gw {
            let x0 = gx.saturating_sub(1);
            let x1 = (gx + 1).min(gw - 1);
            grad_x[gy * gw + gx] = (lum_grid[gy * gw + x1] - lum_grid[gy * gw + x0]) * 0.5;
            grad_y[gy * gw + gx] = (lum_grid[y1 * gw + gx] - lum_grid[y0 * gw + gx]) * 0.5;
        }
    }

    let cols = ((w as f64 / s).ceil() as usize).max(1);
    let rows = ((h as f64 / s).ceil() as usize).max(1);
    let mut vx = vec![0.0f64; (cols + 1) * (rows + 1)];
    let mut vy = vec![0.0f64; (cols + 1) * (rows + 1)];
    let mut v_l = vec![0.0f64; (cols + 1) * (rows + 1)];
    let h_amp = s * (0.55 + 3.6 * warp);

    let sample_g = |buf: &[f64], px: f64, py: f64| -> f64 {
        let gx = (px / v_step as f64).clamp(0.0, (gw - 1) as f64);
        let gy = (py / v_step as f64).clamp(0.0, (gh - 1) as f64);
        let x0 = gx as usize;
        let y0 = gy as usize;
        let x1 = if x0 + 1 < gw { x0 + 1 } else { x0 };
        let y1 = if y0 + 1 < gh { y0 + 1 } else { y0 };
        mix(
            mix(buf[y0 * gw + x0], buf[y0 * gw + x1], gx - x0 as f64),
            mix(buf[y1 * gw + x0], buf[y1 * gw + x1], gx - x0 as f64),
            gy - y0 as f64,
        )
    };

    for ry in 0..=rows {
        let py = (ry as f64 * s).min(h as f64);
        for cx in 0..=cols {
            let px = (cx as f64 * s).min(w as f64);
            let l = sample_g(&lum_grid, px, py);
            let dx = sample_g(&grad_x, px, py);
            let dy = sample_g(&grad_y, px, py);
            let mut wx = -dx * h_amp * 2.2;
            let mut wy = -dy * h_amp * 1.1 - l * h_amp;
            let len = wx.hypot(wy);
            let max_lim = 0.72 * s;
            if len > max_lim {
                wx = (wx / len) * max_lim;
                wy = (wy / len) * max_lim;
            }
            let vi = ry * (cols + 1) + cx;
            vx[vi] = px + wx;
            vy[vi] = py + wy;
            let edge_amp = dx.abs() + dy.abs();
            v_l[vi] = clamp01(0.04 + 0.96 * l.powf(1.9) + 0.42 * (edge_amp / (edge_amp + 0.05)));
        }
    }

    let mut line_r = vec![0.0f64; w * h];
    let mut line_g = vec![0.0f64; w * h];
    let mut line_b = vec![0.0f64; w * h];
    let c01_r = gc_r as f64 / 255.0;
    let c01_g = gc_g as f64 / 255.0;
    let c01_b = gc_b as f64 / 255.0;

    for ry in 0..rows {
        for cx in 0..cols {
            let i00 = ry * (cols + 1) + cx;
            let i10 = i00 + 1;
            let i11 = i10 + (cols + 1);
            let i01 = i00 + (cols + 1);
            let intensity = (v_l[i00] + v_l[i10] + v_l[i11] + v_l[i01]) * 0.25;
            if intensity < 0.1 {
                continue;
            }
            let alpha = intensity * (0.25 + 0.65 * glow);
            let thick = 1.0 + glow * 0.6;
            let lr = mix(c01_r, 1.0, intensity * 0.45);
            let lg = mix(c01_g, 1.0, intensity * 0.45);
            let lb = mix(c01_b, 1.0, intensity * 0.45);
            add_line_rgb(&mut line_r, &mut line_g, &mut line_b, w, h, vx[i00], vy[i00], vx[i10], vy[i10], lr, lg, lb, alpha, thick);
            add_line_rgb(&mut line_r, &mut line_g, &mut line_b, w, h, vx[i10], vy[i10], vx[i11], vy[i11], lr, lg, lb, alpha, thick);
            add_line_rgb(&mut line_r, &mut line_g, &mut line_b, w, h, vx[i11], vy[i11], vx[i01], vy[i01], lr, lg, lb, alpha, thick);
            add_line_rgb(&mut line_r, &mut line_g, &mut line_b, w, h, vx[i01], vy[i01], vx[i00], vy[i00], lr, lg, lb, alpha, thick);
        }
    }

    let mut bloom_r = line_r.clone();
    let mut bloom_g = line_g.clone();
    let mut bloom_b = line_b.clone();
    let b_rad = (s * (0.3 + 0.6 * glow)).round().max(2.0) as isize;
    gf_box_blur_float(&mut bloom_r, w, h, b_rad);
    gf_box_blur_float(&mut bloom_g, w, h, b_rad);
    gf_box_blur_float(&mut bloom_b, w, h, b_rad);

    let b_amp = 0.5 + glow * 1.4;
    for i in 0..(w * h) {
        let p = i * 4;
        let rr = (0.11 * dst[p] as f64) / 255.0 + line_r[i] + bloom_r[i] * b_amp;
        let rg = (0.13 * dst[p + 1] as f64) / 255.0 + line_g[i] + bloom_g[i] * b_amp;
        let rb = (0.19 * dst[p + 2] as f64) / 255.0 + line_b[i] + bloom_b[i] * b_amp;
        dst[p] = clamp_byte(rr * 255.0);
        dst[p + 1] = clamp_byte(rg * 255.0);
        dst[p + 2] = clamp_byte(rb * 255.0);
    }
}

pub fn apply_schematic(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let dst = image.as_mut();
    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        lum[i] = luma01(dst[p], dst[p + 1], dst[p + 2]);
    }
    let mut grad = vec![0.0f64; n];
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let gx = -lum[i - w - 1] - 2.0 * lum[i - 1] - lum[i + w - 1]
                + lum[i - w + 1] + 2.0 * lum[i + 1] + lum[i + w + 1];
            let gy = -lum[i - w - 1] - 2.0 * lum[i - w] - lum[i - w + 1]
                + lum[i + w - 1] + 2.0 * lum[i + w] + lum[i + w + 1];
            grad[i] = gx.hypot(gy);
        }
    }

    let dens = clamp01(eff.f64_param("density", 55.0) / 100.0);
    let block = ((w as f64 / mix(16.0, 60.0, dens)).floor() as usize).max(4);
    let cols = (w + block - 1) / block;
    let rows = (h + block - 1) / block;
    let edge_cut = 0.3 + (eff.f64_param("threshold", 40.0) / 100.0) * 1.1;
    let is_custom = eff.str_param("colorMode", "source") == "custom";
    let [cu_r, cu_g, cu_b] = parse_hex_rgb(eff.str_param("color", "#7fd4ff"), [127, 212, 255]);
    let glow_amt = clamp01(eff.f64_param("glow", 65.0) / 100.0);

    #[derive(Clone, Copy)]
    struct NodePt {
        x: f64,
        y: f64,
        z: f64,
        str: f64,
        r: f64,
        g: f64,
        b: f64,
    }
    let mut nodes: Vec<NodePt> = Vec::new();
    for gy in 0..rows {
        let y_end = ((gy + 1) * block).min(h);
        for gx in 0..cols {
            let x_end = ((gx + 1) * block).min(w);
            let mut best_g = 0.0;
            let mut best_x = gx * block;
            let mut best_y = gy * block;
            let mut sum_l = 0.0;
            let mut cnt = 0usize;
            for yy in (gy * block)..y_end {
                for xx in (gx * block)..x_end {
                    let idx = yy * w + xx;
                    sum_l += lum[idx];
                    cnt += 1;
                    if grad[idx] > best_g {
                        best_g = grad[idx];
                        best_x = xx;
                        best_y = yy;
                    }
                }
            }
            if best_g < edge_cut {
                continue;
            }
            let p = (best_y * w + best_x) * 4;
            let (cr, cg, cb) = if is_custom {
                let shade = 0.78 + 0.44 * lum[best_y * w + best_x];
                (
                    clamp01((cu_r as f64 / 255.0) * shade),
                    clamp01((cu_g as f64 / 255.0) * shade),
                    clamp01((cu_b as f64 / 255.0) * shade),
                )
            } else {
                let r = dst[p] as f64 / 255.0;
                let g = dst[p + 1] as f64 / 255.0;
                let b = dst[p + 2] as f64 / 255.0;
                let l = 0.299 * r + 0.587 * g + 0.114 * b;
                let hi = 0.5 + 0.5 * if l < 0.9 { l / 0.9 } else { 1.0 };
                (
                    clamp01(l + 1.25 * (r - l)) * hi,
                    clamp01(l + 1.25 * (g - l)) * hi,
                    clamp01(l + 1.25 * (b - l)) * hi,
                )
            };
            nodes.push(NodePt {
                x: best_x as f64 / w as f64,
                y: best_y as f64 / h as f64,
                z: sum_l / cnt.max(1) as f64 - 0.5,
                str: clamp01((best_g / (2.2 * edge_cut)).max(0.35)),
                r: cr,
                g: cg,
                b: cb,
            });
        }
    }

    if nodes.len() > 700 {
        nodes.sort_by(|a, b| b.str.total_cmp(&a.str));
        nodes.truncate(700);
    }

    let aspect = w as f64 / h.max(1) as f64;
    let cx = w as f64 / 2.0;
    let cy = h as f64 / 2.0;
    let focal = 1.35 * w.max(h) as f64;
    let depth = 0.3 * w.min(h) as f64;
    let cos_x = 0.209f64.cos();
    let sin_x = 0.209f64.sin();
    let m = nodes.len();
    let mut proj_x = vec![0.0f64; m];
    let mut proj_y = vec![0.0f64; m];
    let mut proj_s = vec![0.0f64; m];
    let mut proj_d = vec![0.0f64; m];
    for i in 0..m {
        let nd = nodes[i];
        let px0 = nd.x * w as f64 - cx;
        let py0 = nd.y * h as f64 - cy;
        let pz0 = nd.z * depth;
        let py1 = py0 * cos_x - pz0 * sin_x;
        let pz1 = py0 * sin_x + pz0 * cos_x;
        let k = focal / (focal - pz1).max(0.35 * focal);
        proj_x[i] = cx + px0 * k;
        proj_y[i] = cy + py1 * k;
        proj_s[i] = k;
        proj_d[i] = clamp01(pz1 / depth.max(1.0) + 0.5);
    }

    let mut out_r = vec![0.0f64; n];
    let mut out_g = vec![0.0f64; n];
    let mut out_b = vec![0.0f64; n];
    for i in 0..n {
        let p = i * 4;
        out_r[i] = (dst[p] as f64 / 255.0) * 0.28;
        out_g[i] = (dst[p + 1] as f64 / 255.0) * 0.28;
        out_b[i] = (dst[p + 2] as f64 / 255.0) * 0.28;
    }

    let max_r2 = 0.14 * 0.14;
    let mut edge_count = 0usize;
    let mut nearest: Vec<(usize, f64)> = Vec::new();
    for i in 0..m {
        if edge_count >= 1600 {
            break;
        }
        let a = nodes[i];
        nearest.clear();
        for j in (i + 1)..m {
            let b = nodes[j];
            let dx = (b.x - a.x) * aspect;
            let dy = b.y - a.y;
            let dz = (b.z - a.z) * 0.7;
            let d2 = dx * dx + dy * dy + dz * dz;
            if d2 < max_r2 {
                nearest.push((j, d2));
            }
        }
        nearest.sort_by(|u, v| u.1.total_cmp(&v.1));
        for &(j, d2) in nearest.iter().take(4) {
            let b = nodes[j];
            let df = 1.0 - d2.sqrt() / 0.14;
            let depth_mix = 0.5 + 0.75 * ((proj_d[i] + proj_d[j]) * 0.5);
            let str_v = a.str.min(b.str) * (0.3 + 0.7 * df);
            let alpha = clamp01(str_v * (0.4 + 0.6 * glow_amt) * depth_mix);
            add_line_rgb(
                &mut out_r, &mut out_g, &mut out_b, w, h,
                proj_x[i], proj_y[i], proj_x[j], proj_y[j],
                (a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5,
                alpha, ((proj_s[i] + proj_s[j]) * 0.5).max(1.0),
            );
            edge_count += 1;
        }
    }

    let dot_base = (w.min(h) as f64 * 0.0045).max(1.5);
    for i in 0..m {
        let a = nodes[i];
        let alpha = clamp01(a.str * (0.55 + 0.5 * glow_amt) * (0.5 + 0.75 * proj_d[i]));
        let r_dot = dot_base * (0.6 + 0.4 * a.str) * proj_s[i];
        add_disc_rgb(&mut out_r, &mut out_g, &mut out_b, w, h, proj_x[i], proj_y[i], r_dot, a.r, a.g, a.b, alpha);
    }

    for i in 0..n {
        let p = i * 4;
        dst[p] = clamp_byte(out_r[i] * 255.0);
        dst[p + 1] = clamp_byte(out_g[i] * 255.0);
        dst[p + 2] = clamp_byte(out_b[i] * 255.0);
    }
}
