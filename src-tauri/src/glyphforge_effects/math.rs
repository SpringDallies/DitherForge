// GlyphForge CPU math & sampling primitives (matches src/effects/glyphforgeMath.ts)
#![allow(dead_code)]

pub(crate) const PI: f64 = 3.14159265359;
pub(crate) const TAU: f64 = 6.28318530718;

#[inline]
pub(crate) fn fract(x: f64) -> f64 {
    x - x.floor()
}

#[inline]
pub(crate) fn clamp01(x: f64) -> f64 {
    if x < 0.0 {
        0.0
    } else if x > 1.0 {
        1.0
    } else {
        x
    }
}

#[inline]
pub(crate) fn clamp_byte(v: f64) -> u8 {
    if v < 0.0 {
        0
    } else if v > 255.0 {
        255
    } else if v < 0.5 {
        0
    } else {
        v.round() as u8
    }
}

#[inline]
pub(crate) fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

#[inline]
pub(crate) fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    if (e0 - e1).abs() < 1e-8 {
        return if x < e0 { 0.0 } else { 1.0 };
    }
    let t = clamp01((x - e0) / (e1 - e0));
    t * t * (3.0 - 2.0 * t)
}

#[inline]
pub(crate) fn luma255(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

// Verbatim hash from 1w_w6bk2u9ijc.js (`eB(x, y)`)
#[inline]
pub(crate) fn gf_hash_int_2d(x: i32, y: i32) -> f64 {
    let mut a: u32 = 0x1656_67b1u32
        .wrapping_mul(x as u32)
        .wrapping_add(0x27d4_eb2fu32.wrapping_mul(y as u32));
    a = (a ^ (a >> 13)).wrapping_mul(0x4bf1_9f61u32);
    (a ^ (a >> 16)) as f64 / 4_294_967_296.0
}

// Verbatim hash12 from sfx_header_ek
#[inline]
pub(crate) fn gf_hash12(px: f64, py: f64) -> f64 {
    let mut x = fract(px * 0.1031);
    let mut y = fract(py * 0.1031);
    let mut z = fract(px * 0.1031);
    let d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    x += d;
    y += d;
    z += d;
    fract((x + y) * z)
}

// Verbatim hash21 from Shader #49 (proceduralHash21)
#[inline]
pub(crate) fn gf_hash21(px: f64, py: f64) -> f64 {
    gf_hash12(px, py)
}

// Verbatim vnoise from sfx_header_ek
#[inline]
pub(crate) fn gf_vnoise(px: f64, py: f64) -> f64 {
    let ix = px.floor();
    let iy = py.floor();
    let fx = px - ix;
    let fy = py - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let a = gf_hash12(ix, iy);
    let b = gf_hash12(ix + 1.0, iy);
    let c = gf_hash12(ix, iy + 1.0);
    let d = gf_hash12(ix + 1.0, iy + 1.0);
    mix(mix(a, b, ux), mix(c, d, ux), uy)
}

// Verbatim fbm (5 octaves rotated) from sfx_header_ek
#[inline]
pub(crate) fn gf_fbm(px: f64, py: f64) -> f64 {
    let mut s = 0.0;
    let mut a = 0.5;
    let mut x = px;
    let mut y = py;
    for _ in 0..5 {
        s += a * gf_vnoise(x, y);
        let nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
        let ny = (0.6 * x + 0.8 * y) * 2.03 + 17.1;
        x = nx;
        y = ny;
        a *= 0.5;
    }
    s
}

// Verbatim fbm3 (3 octaves normalized) from sfx_header_ek
#[inline]
pub(crate) fn gf_fbm3(px: f64, py: f64) -> f64 {
    let mut s = 0.0;
    let mut a = 0.5;
    let mut x = px;
    let mut y = py;
    for _ in 0..3 {
        s += a * gf_vnoise(x, y);
        let nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
        let ny = (0.6 * x + 0.8 * y) * 2.03 + 17.1;
        x = nx;
        y = ny;
        a *= 0.5;
    }
    s / 0.875
}

// Verbatim paperTooth from sfx_header_ek
#[inline]
pub(crate) fn gf_paper_tooth(px: f64, py: f64) -> f64 {
    gf_vnoise(px * 0.45, py * 0.45) * 0.5
        + gf_vnoise(px * 0.12, py * 1.4) * 0.3
        + gf_hash12(px.floor(), py.floor()) * 0.2
}

#[inline]
pub(crate) fn gf_sample_bilinear_px(src: &[u8], w: usize, h: usize, px: f64, py: f64) -> [f64; 3] {
    let wf = (w - 1) as f64;
    let hf = (h - 1) as f64;
    let cx = px.clamp(0.0, wf);
    let cy = py.clamp(0.0, hf);
    let x0 = cx as usize;
    let y0 = cy as usize;
    let x1 = if x0 + 1 < w { x0 + 1 } else { x0 };
    let y1 = if y0 + 1 < h { y0 + 1 } else { y0 };
    let tx = cx - x0 as f64;
    let ty = cy - y0 as f64;
    let i00 = (y0 * w + x0) * 4;
    let i10 = (y0 * w + x1) * 4;
    let i01 = (y1 * w + x0) * 4;
    let i11 = (y1 * w + x1) * 4;
    let mut out = [0.0; 3];
    for c in 0..3 {
        let a = src[i00 + c] as f64 + (src[i10 + c] as f64 - src[i00 + c] as f64) * tx;
        let b = src[i01 + c] as f64 + (src[i11 + c] as f64 - src[i01 + c] as f64) * tx;
        out[c] = a + (b - a) * ty;
    }
    out
}

#[inline]
pub(crate) fn gf_sample_bilinear_uv(src: &[u8], w: usize, h: usize, u: f64, v: f64) -> [f64; 3] {
    gf_sample_bilinear_px(
        src,
        w,
        h,
        clamp01(u) * (w - 1) as f64,
        clamp01(v) * (h - 1) as f64,
    )
}

#[inline]
pub(crate) fn gf_mirror_uv(t: f64) -> f64 {
    let v = t.abs();
    1.0 - (1.0 - (v % 2.0)).abs()
}

pub(crate) fn gf_box_blur_rgba(buf: &mut [u8], w: usize, h: usize, radius: isize) {
    if radius < 1 || w == 0 || h == 0 {
        return;
    }
    let mut tmp = vec![0u8; buf.len()];
    let span = (2 * radius + 1) as f64;
    let wi = w as isize;
    let hi = h as isize;

    for y in 0..h {
        let row = y * w;
        let mut ar = 0i64;
        let mut ag = 0i64;
        let mut ab = 0i64;
        for k in -radius..=radius {
            let xk = k.clamp(0, wi - 1) as usize;
            let idx = (row + xk) * 4;
            ar += buf[idx] as i64;
            ag += buf[idx + 1] as i64;
            ab += buf[idx + 2] as i64;
        }
        for x in 0..w {
            let d = (row + x) * 4;
            tmp[d] = clamp_byte(ar as f64 / span);
            tmp[d + 1] = clamp_byte(ag as f64 / span);
            tmp[d + 2] = clamp_byte(ab as f64 / span);
            tmp[d + 3] = buf[d + 3];
            let rem_x = (x as isize - radius).max(0) as usize;
            let add_x = (x as isize + radius + 1).min(wi - 1) as usize;
            let rem = (row + rem_x) * 4;
            let add = (row + add_x) * 4;
            ar += buf[add] as i64 - buf[rem] as i64;
            ag += buf[add + 1] as i64 - buf[rem + 1] as i64;
            ab += buf[add + 2] as i64 - buf[rem + 2] as i64;
        }
    }

    for x in 0..w {
        let mut ar = 0i64;
        let mut ag = 0i64;
        let mut ab = 0i64;
        for k in -radius..=radius {
            let yk = k.clamp(0, hi - 1) as usize;
            let idx = (yk * w + x) * 4;
            ar += tmp[idx] as i64;
            ag += tmp[idx + 1] as i64;
            ab += tmp[idx + 2] as i64;
        }
        for y in 0..h {
            let d = (y * w + x) * 4;
            buf[d] = clamp_byte(ar as f64 / span);
            buf[d + 1] = clamp_byte(ag as f64 / span);
            buf[d + 2] = clamp_byte(ab as f64 / span);
            let rem_y = (y as isize - radius).max(0) as usize;
            let add_y = (y as isize + radius + 1).min(hi - 1) as usize;
            let rem = (rem_y * w + x) * 4;
            let add = (add_y * w + x) * 4;
            ar += tmp[add] as i64 - tmp[rem] as i64;
            ag += tmp[add + 1] as i64 - tmp[rem + 1] as i64;
            ab += tmp[add + 2] as i64 - tmp[rem + 2] as i64;
        }
    }
}

pub(crate) fn gf_box_blur_float(buf: &mut [f64], w: usize, h: usize, radius: isize) {
    if radius < 1 || w == 0 || h == 0 {
        return;
    }
    let mut tmp = vec![0.0f64; w * h];
    let inv_span = 1.0 / (2 * radius + 1) as f64;
    let wi = w as isize;
    let hi = h as isize;

    for y in 0..h {
        let row = y * w;
        let mut sum = 0.0f64;
        for k in -radius..=radius {
            sum += buf[row + k.clamp(0, wi - 1) as usize];
        }
        for x in 0..w {
            tmp[row + x] = sum * inv_span;
            let add_x = (x as isize + radius + 1).min(wi - 1) as usize;
            let rem_x = (x as isize - radius).max(0) as usize;
            sum += buf[row + add_x] - buf[row + rem_x];
        }
    }

    for x in 0..w {
        let mut sum = 0.0f64;
        for k in -radius..=radius {
            sum += tmp[k.clamp(0, hi - 1) as usize * w + x];
        }
        for y in 0..h {
            buf[y * w + x] = sum * inv_span;
            let add_y = (y as isize + radius + 1).min(hi - 1) as usize;
            let rem_y = (y as isize - radius).max(0) as usize;
            sum += tmp[add_y * w + x] - tmp[rem_y * w + x];
        }
    }
}

pub(crate) fn gf_disc_blur_uv(src: &[u8], w: usize, h: usize, u: f64, v: f64, radius_px: f64) -> [f64; 3] {
    let step_x = radius_px / w.max(1) as f64;
    let step_y = radius_px / h.max(1) as f64;
    let center = gf_sample_bilinear_uv(src, w, h, u, v);
    let mut r = (center[0] / 255.0) * 0.2;
    let mut g = (center[1] / 255.0) * 0.2;
    let mut b = (center[2] / 255.0) * 0.2;
    let mut weight = 0.2;
    for i in 0..12 {
        let a = i as f64 * 2.39996;
        let d = ((i as f64 + 0.5) / 12.0).sqrt();
        let k = 1.0 - d * 0.5;
        let smp = gf_sample_bilinear_uv(src, w, h, u + a.cos() * d * step_x, v + a.sin() * d * step_y);
        r += (smp[0] / 255.0) * k;
        g += (smp[1] / 255.0) * k;
        b += (smp[2] / 255.0) * k;
        weight += k;
    }
    [r / weight, g / weight, b / weight]
}

pub(crate) fn gf_sobel_edge_uv(src: &[u8], w: usize, h: usize, u: f64, v: f64, r_px: f64) -> f64 {
    let lum_uv = |uu: f64, vv: f64| -> f64 {
        let cx = ((clamp01(uu) * (w - 1) as f64).round() as isize).clamp(0, w as isize - 1) as usize;
        let cy = ((clamp01(vv) * (h - 1) as f64).round() as isize).clamp(0, h as isize - 1) as usize;
        let idx = (cy * w + cx) * 4;
        (0.299 * src[idx] as f64 + 0.587 * src[idx + 1] as f64 + 0.114 * src[idx + 2] as f64) / 255.0
    };
    let sx = r_px / w.max(1) as f64;
    let sy = r_px / h.max(1) as f64;
    let tl = lum_uv(u - sx, v - sy);
    let t = lum_uv(u, v - sy);
    let tr = lum_uv(u + sx, v - sy);
    let l = lum_uv(u - sx, v);
    let rr = lum_uv(u + sx, v);
    let bl = lum_uv(u - sx, v + sy);
    let b = lum_uv(u, v + sy);
    let br = lum_uv(u + sx, v + sy);
    let gx = tr + 2.0 * rr + br - tl - 2.0 * l - bl;
    let gy = bl + 2.0 * b + br - tl - 2.0 * t - tr;
    gx.hypot(gy)
}

#[inline]
pub(crate) fn gf_iridescent(t: f64) -> [f64; 3] {
    [
        0.5 + 0.5 * (TAU * t).cos(),
        0.5 + 0.5 * (TAU * (t + 0.33)).cos(),
        0.5 + 0.5 * (TAU * (t + 0.67)).cos(),
    ]
}

#[inline]
pub(crate) fn gf_softlight_ch(a: f64, b: f64) -> f64 {
    if b < 0.5 {
        a - (1.0 - 2.0 * b) * a * (1.0 - a)
    } else {
        a + (2.0 * b - 1.0) * (a.max(0.0).sqrt() - a)
    }
}

#[inline]
pub(crate) fn gf_screen_ch(a: f64, b: f64) -> f64 {
    1.0 - (1.0 - a) * (1.0 - b)
}


#[inline]
pub(crate) fn luma01(r: u8, g: u8, b: u8) -> f64 {
    (0.299 * r as f64 + 0.587 * g as f64 + 0.114 * b as f64) / 255.0
}

pub(crate) fn parse_hex_rgb(hex: &str, fallback: [u8; 3]) -> [u8; 3] {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 3 {
        let mut s = String::with_capacity(6);
        for c in clean.chars() {
            s.push(c);
            s.push(c);
        }
        if let Ok(n) = u32::from_str_radix(&s, 16) {
            return [((n >> 16) & 255) as u8, ((n >> 8) & 255) as u8, (n & 255) as u8];
        }
    } else if clean.len() >= 6 {
        if let Ok(n) = u32::from_str_radix(&clean[0..6], 16) {
            return [((n >> 16) & 255) as u8, ((n >> 8) & 255) as u8, (n & 255) as u8];
        }
    }
    fallback
}

#[inline]
pub(crate) fn gf_sample_bilinear_ch(src: &[u8], w: usize, h: usize, px: f64, py: f64, ch: usize) -> f64 {
    let cx = px.clamp(0.0, (w - 1) as f64);
    let cy = py.clamp(0.0, (h - 1) as f64);
    let x0 = cx as usize;
    let y0 = cy as usize;
    let x1 = if x0 + 1 < w { x0 + 1 } else { x0 };
    let y1 = if y0 + 1 < h { y0 + 1 } else { y0 };
    let tx = cx - x0 as f64;
    let ty = cy - y0 as f64;
    let p00 = src[(y0 * w + x0) * 4 + ch] as f64;
    let p10 = src[(y0 * w + x1) * 4 + ch] as f64;
    let p01 = src[(y1 * w + x0) * 4 + ch] as f64;
    let p11 = src[(y1 * w + x1) * 4 + ch] as f64;
    let a = p00 + (p10 - p00) * tx;
    let b = p01 + (p11 - p01) * tx;
    a + (b - a) * ty
}

#[inline]
pub(crate) fn gf_hash21_xy(px: f64, py: f64) -> f64 {
    let mut x = fract(px * 0.1031);
    let mut y = fract(py * 0.1031);
    let mut z = fract(px * 0.1031);
    let d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    x += d;
    y += d;
    z += d;
    fract((x + y) * z)
}

#[inline]
pub(crate) fn gf_hash22(px: f64, py: f64) -> [f64; 2] {
    let mut x = fract(px * 0.1031);
    let mut y = fract(py * 0.1030);
    let mut z = fract(px * 0.0973);
    let d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    x += d;
    y += d;
    z += d;
    [fract((x + y) * z), fract((x + z) * y)]
}

#[inline]
pub(crate) fn gf_grad_noise(px: f64, py: f64) -> f64 {
    let ix = px.floor();
    let iy = py.floor();
    let fx = px - ix;
    let fy = py - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let h00 = gf_hash22(ix, iy);
    let a = (h00[0] * 2.0 - 1.0) * fx + (h00[1] * 2.0 - 1.0) * fy;
    let h10 = gf_hash22(ix + 1.0, iy);
    let b = (h10[0] * 2.0 - 1.0) * (fx - 1.0) + (h10[1] * 2.0 - 1.0) * fy;
    let h01 = gf_hash22(ix, iy + 1.0);
    let c = (h01[0] * 2.0 - 1.0) * fx + (h01[1] * 2.0 - 1.0) * (fy - 1.0);
    let h11 = gf_hash22(ix + 1.0, iy + 1.0);
    let d = (h11[0] * 2.0 - 1.0) * (fx - 1.0) + (h11[1] * 2.0 - 1.0) * (fy - 1.0);
    mix(mix(a, b, ux), mix(c, d, ux), uy)
}

#[inline]
pub(crate) fn gf_vnoise_xy(px: f64, py: f64) -> f64 {
    let ix = px.floor();
    let iy = py.floor();
    let fx = px - ix;
    let fy = py - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let a = gf_hash21_xy(ix, iy);
    let b = gf_hash21_xy(ix + 1.0, iy);
    let c = gf_hash21_xy(ix, iy + 1.0);
    let d = gf_hash21_xy(ix + 1.0, iy + 1.0);
    mix(mix(a, b, ux), mix(c, d, ux), uy)
}

#[inline]
pub(crate) fn gf_fbm5(px: f64, py: f64) -> f64 {
    let mut s = 0.0;
    let mut a = 0.5;
    let mut x = px;
    let mut y = py;
    for _ in 0..5 {
        s += a * gf_vnoise_xy(x, y);
        x = x * 2.02 + 37.1;
        y = y * 2.02 + 17.7;
        a *= 0.5;
    }
    s
}

#[inline]
pub(crate) fn gf_ign(px: f64, py: f64) -> f64 {
    fract(52.9829189 * fract(px * 0.06711056 + py * 0.00583715))
}

#[inline]
pub(crate) fn gf_sample_gl_uv(src: &[u8], w: usize, h: usize, u: f64, v: f64) -> [f64; 3] {
    let px = clamp01(u) * (w - 1) as f64;
    let py = (1.0 - clamp01(v)) * (h - 1) as f64;
    gf_sample_bilinear_px(src, w, h, px, py)
}

#[inline]
pub(crate) fn gf_sample_mirror_gl_uv(src: &[u8], w: usize, h: usize, u: f64, v: f64) -> [f64; 3] {
    gf_sample_gl_uv(src, w, h, gf_mirror_uv(u), gf_mirror_uv(v))
}

#[inline]
pub(crate) fn gf_mix3(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
