// Pure CPU deterministic rasterization primitives (matches src/effects/glyphforgeRaster.ts 1:1)
#![allow(dead_code)]

use super::math::{clamp_byte, smoothstep};

#[inline]
pub(crate) fn blend_pixel_rgb(
    data: &mut [u8],
    w: usize,
    h: usize,
    x: isize,
    y: isize,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    if x < 0 || x >= w as isize || y < 0 || y >= h as isize || alpha <= 0.0 {
        return;
    }
    let idx = ((y as usize) * w + (x as usize)) << 2;
    if alpha >= 0.9999 {
        data[idx] = clamp_byte(r);
        data[idx + 1] = clamp_byte(g);
        data[idx + 2] = clamp_byte(b);
    } else {
        let a = alpha;
        let inv = 1.0 - a;
        data[idx] = clamp_byte(data[idx] as f64 * inv + r * a);
        data[idx + 1] = clamp_byte(data[idx + 1] as f64 * inv + g * a);
        data[idx + 2] = clamp_byte(data[idx + 2] as f64 * inv + b * a);
    }
}

pub(crate) fn draw_capsule_line(
    data: &mut [u8],
    w: usize,
    h: usize,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    line_width: f64,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    let half_w = (line_width * 0.5).max(0.25);
    let pad = (half_w + 1.5).ceil() as isize;
    let min_x = (x0.min(x1).floor() as isize - pad).max(0);
    let max_x = (x0.max(x1).ceil() as isize + pad).min(w as isize - 1);
    let min_y = (y0.min(y1).floor() as isize - pad).max(0);
    let max_y = (y0.max(y1).ceil() as isize + pad).min(h as isize - 1);
    if min_x > max_x || min_y > max_y {
        return;
    }
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len2 = dx * dx + dy * dy;

    for py in min_y..=max_y {
        let qy = py as f64 + 0.5 - y0;
        for px in min_x..=max_x {
            let qx = px as f64 + 0.5 - x0;
            let mut t = if len2 > 1e-8 {
                (qx * dx + qy * dy) / len2
            } else {
                0.0
            };
            if t < 0.0 {
                t = 0.0;
            } else if t > 1.0 {
                t = 1.0;
            }
            let cx = qx - dx * t;
            let cy = qy - dy * t;
            let dist = cx.hypot(cy);
            if dist <= half_w + 0.75 {
                let cov = 1.0 - smoothstep(half_w - 0.5, half_w + 0.65, dist);
                if cov > 0.0 {
                    blend_pixel_rgb(data, w, h, px, py, r, g, b, cov * alpha);
                }
            }
        }
    }
}

pub(crate) fn fill_circle_aa(
    data: &mut [u8],
    w: usize,
    h: usize,
    cx: f64,
    cy: f64,
    radius: f64,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    if radius <= 0.0 || alpha <= 0.0 {
        return;
    }
    let pad = (radius + 1.5).ceil() as isize;
    let min_x = ((cx.floor() as isize) - pad).max(0);
    let max_x = ((cx.ceil() as isize) + pad).min(w as isize - 1);
    let min_y = ((cy.floor() as isize) - pad).max(0);
    let max_y = ((cy.ceil() as isize) + pad).min(h as isize - 1);
    let r2_outer = (radius + 0.75) * (radius + 0.75);

    for py in min_y..=max_y {
        let dy = py as f64 + 0.5 - cy;
        for px in min_x..=max_x {
            let dx = px as f64 + 0.5 - cx;
            let d2 = dx * dx + dy * dy;
            if d2 <= r2_outer {
                let d = d2.sqrt();
                let cov = 1.0 - smoothstep(radius - 0.55, radius + 0.55, d);
                if cov > 0.0 {
                    blend_pixel_rgb(data, w, h, px, py, r, g, b, cov * alpha);
                }
            }
        }
    }
}

pub(crate) fn fill_ring_aa(
    data: &mut [u8],
    w: usize,
    h: usize,
    cx: f64,
    cy: f64,
    outer_r: f64,
    inner_r: f64,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    if outer_r <= 0.0 || alpha <= 0.0 {
        return;
    }
    let pad = (outer_r + 1.5).ceil() as isize;
    let min_x = ((cx.floor() as isize) - pad).max(0);
    let max_x = ((cx.ceil() as isize) + pad).min(w as isize - 1);
    let min_y = ((cy.floor() as isize) - pad).max(0);
    let max_y = ((cy.ceil() as isize) + pad).min(h as isize - 1);
    let inner_lim = (inner_r - 0.75).max(0.0);

    for py in min_y..=max_y {
        let dy = py as f64 + 0.5 - cy;
        for px in min_x..=max_x {
            let dx = px as f64 + 0.5 - cx;
            let d = dx.hypot(dy);
            if d <= outer_r + 0.75 && d >= inner_lim {
                let cov_out = 1.0 - smoothstep(outer_r - 0.55, outer_r + 0.55, d);
                let cov_in = if inner_r > 0.0 {
                    smoothstep(inner_r - 0.55, inner_r + 0.55, d)
                } else {
                    1.0
                };
                let cov = cov_out * cov_in;
                if cov > 0.0 {
                    blend_pixel_rgb(data, w, h, px, py, r, g, b, cov * alpha);
                }
            }
        }
    }
}

pub(crate) fn fill_rect_rgb(
    data: &mut [u8],
    w: usize,
    h: usize,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    let min_x = (x0.min(x1).floor() as isize).max(0);
    let max_x = (x0.max(x1).ceil() as isize - 1).min(w as isize - 1);
    let min_y = (y0.min(y1).floor() as isize).max(0);
    let max_y = (y0.max(y1).ceil() as isize - 1).min(h as isize - 1);
    if min_x > max_x || min_y > max_y {
        return;
    }
    for py in min_y..=max_y {
        for px in min_x..=max_x {
            blend_pixel_rgb(data, w, h, px, py, r, g, b, alpha);
        }
    }
}

pub(crate) fn fill_polygon_even_odd(
    data: &mut [u8],
    w: usize,
    h: usize,
    pts: &[f64],
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    let n = pts.len() >> 1;
    if n < 3 || alpha <= 0.0 {
        return;
    }
    let mut min_y = h as f64;
    let mut max_y = -1.0f64;
    let mut min_x = w as f64;
    let mut max_x = -1.0f64;
    for i in 0..n {
        let x = pts[2 * i];
        let y = pts[2 * i + 1];
        if x < min_x {
            min_x = x;
        }
        if x > max_x {
            max_x = x;
        }
        if y < min_y {
            min_y = y;
        }
        if y > max_y {
            max_y = y;
        }
    }
    let y_start = (min_y.floor() as isize).max(0);
    let y_end = (max_y.ceil() as isize).min(h as isize - 1);
    if y_start > y_end || min_x >= w as f64 || max_x < 0.0 {
        return;
    }

    let mut xs: Vec<f64> = Vec::new();
    for py in y_start..=y_end {
        let sy = py as f64 + 0.5;
        xs.clear();
        let mut j = n - 1;
        for i in 0..n {
            let xi = pts[2 * i];
            let yi = pts[2 * i + 1];
            let xj = pts[2 * j];
            let yj = pts[2 * j + 1];
            if (yi > sy) != (yj > sy) {
                xs.push(xi + ((sy - yi) * (xj - xi)) / (yj - yi));
            }
            j = i;
        }
        if xs.len() < 2 {
            continue;
        }
        xs.sort_by(|a, b| a.total_cmp(b));
        let mut k = 0;
        while k + 1 < xs.len() {
            let x0 = ((xs[k] - 0.5).ceil() as isize).max(0);
            let x1 = ((xs[k + 1] - 0.5).floor() as isize).min(w as isize - 1);
            for px in x0..=x1 {
                blend_pixel_rgb(data, w, h, px, py, r, g, b, alpha);
            }
            k += 2;
        }
    }
}

pub(crate) fn stroke_polygon_lines(
    data: &mut [u8],
    w: usize,
    h: usize,
    pts: &[f64],
    line_width: f64,
    r: f64,
    g: f64,
    b: f64,
    alpha: f64,
) {
    let n = pts.len() >> 1;
    if n < 2 {
        return;
    }
    for i in 0..n {
        let j = (i + 1) % n;
        draw_capsule_line(
            data,
            w,
            h,
            pts[2 * i],
            pts[2 * i + 1],
            pts[2 * j],
            pts[2 * j + 1],
            line_width,
            r,
            g,
            b,
            alpha,
        );
    }
}

pub(crate) fn draw_ascii_glyph_5x7(
    data: &mut [u8],
    w: usize,
    h: usize,
    ch: char,
    ox: f64,
    oy: f64,
    cell_size: f64,
    r: f64,
    g: f64,
    b: f64,
) {
    let rows: [u8; 7] = match ch {
        ' ' => [0, 0, 0, 0, 0, 0, 0],
        '.' => [0, 0, 0, 0, 0, 12, 12],
        ':' => [0, 12, 12, 0, 12, 12, 0],
        '-' => [0, 0, 0, 30, 0, 0, 0],
        '=' => [0, 0, 30, 0, 30, 0, 0],
        '+' => [0, 4, 4, 31, 4, 4, 0],
        '*' => [0, 21, 14, 31, 14, 21, 0],
        '#' => [10, 31, 10, 10, 31, 10, 0],
        '%' => [24, 25, 2, 4, 8, 19, 3],
        '@' => [14, 17, 23, 21, 23, 16, 14],
        _ => return,
    };
    let sx = cell_size / 5.0;
    let sy = cell_size / 7.0;
    for gy in 0..7 {
        let bits = rows[gy];
        if bits == 0 {
            continue;
        }
        for gx in 0..5 {
            if (bits & (16 >> gx)) == 0 {
                continue;
            }
            let x0 = (ox + gx as f64 * sx).floor();
            let y0 = (oy + gy as f64 * sy).floor();
            let x1 = (x0 + 1.0).max((ox + (gx + 1) as f64 * sx).ceil());
            let y1 = (y0 + 1.0).max((oy + (gy + 1) as f64 * sy).ceil());
            fill_rect_rgb(data, w, h, x0, y0, x1, y1, r, g, b, 1.0);
        }
    }
}
