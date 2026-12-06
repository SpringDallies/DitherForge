use super::math::*;
use crate::effects::PostEffect;
use image::RgbaImage;

// ============================================================================
// Texture Helper: Box Cell Average
// ============================================================================
#[inline]
fn sample_cell_average(src: &[u8], width: usize, height: usize, x0: usize, y0: usize, cell_w: usize, cell_h: usize) -> [f64; 3] {
    let x_end = width.min(x0 + cell_w);
    let y_end = height.min(y0 + cell_h);
    let mut r_sum = 0u64;
    let mut g_sum = 0u64;
    let mut b_sum = 0u64;
    let mut count = 0u64;
    for y in y0..y_end {
        let row = y * width;
        for x in x0..x_end {
            let idx = (row + x) * 4;
            r_sum += src[idx] as u64;
            g_sum += src[idx + 1] as u64;
            b_sum += src[idx + 2] as u64;
            count += 1;
        }
    }
    if count == 0 {
        return [0.0, 0.0, 0.0];
    }
    let c = count as f64;
    [r_sum as f64 / c, g_sum as f64 / c, b_sum as f64 / c]
}

// ============================================================================
// 16. Mosaic Tiles (0bh3r09q91j2s.js if(ek))
// ============================================================================
pub fn apply_mosaic_tiles(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let cell = (eff.f32_param("cellSize", 12.0).round() as usize).clamp(4, 64);
    let shape = eff.str_param("shape", "square");
    let grout_darkness = clamp01(eff.f32_param("groutDarkness", 0.85) as f64);
    let mul_x = if shape == "wide" { 2 } else { 1 };
    let mul_y = if shape == "tall" { 2 } else { 1 };
    let tile_w = cell * mul_x;
    let tile_h = cell * mul_y;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();

    let half_w = (tile_w as f64 - 2.0) * 0.5;
    let half_h = (tile_h as f64 - 2.0) * 0.5;
    let corner_r = 0.2 * (tile_w.min(tile_h) as f64);
    let bg_factor = (1.0 - grout_darkness) * 0.35;

    for y in 0..h {
        let ty = (y / tile_h) * tile_h;
        let local_y = y as f64 + 0.5 - (ty as f64 + tile_h as f64 * 0.5);
        let row = y * w;
        for x in 0..w {
            let tx = (x / tile_w) * tile_w;
            let local_x = x as f64 + 0.5 - (tx as f64 + tile_w as f64 * 0.5);
            let [r, g, b] = sample_cell_average(&src, w, h, tx, ty, tile_w, tile_h);

            let qx = (local_x.abs() - (half_w - corner_r)).max(0.0);
            let qy = (local_y.abs() - (half_h - corner_r)).max(0.0);
            let dist = qx.hypot(qy) - corner_r;
            let mask = 1.0 - smoothstep(-0.75, 0.75, dist);

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(r * bg_factor + (r - r * bg_factor) * mask);
            dst[idx + 1] = clamp_byte(g * bg_factor + (g - g * bg_factor) * mask);
            dst[idx + 2] = clamp_byte(b * bg_factor + (b - b * bg_factor) * mask);
        }
    }
}

// ============================================================================
// 17. LEGO Bricks (0bh3r09q91j2s.js drawLegoBrick)
// ============================================================================
pub fn apply_lego_bricks(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let cell = (eff.f32_param("brickSize", 16.0).round() as usize).clamp(8, 64);
    let stud_hi = clamp01(eff.f32_param("studHighlight", 0.5) as f64);
    let gap_dark = clamp01(eff.f32_param("gapDarkness", 0.35) as f64);
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let c_rad = 0.35 * cell as f64;
    let cy = cell as f64 * 0.5;
    let cx = cy;

    for y in 0..h {
        let ty = y % cell;
        let y0 = y - ty;
        let ny = ty as f64 + 0.5;
        let dy = ny - cy;
        let sdy = ny - (cy + 0.06 * cell as f64);
        let row = y * w;

        for x in 0..w {
            let tx = x % cell;
            let x0 = x - tx;
            let nx = tx as f64 + 0.5;
            let dx = nx - cx;
            let sdx = nx - (cx + 0.04 * cell as f64);

            let [r0, g0, b0] = sample_cell_average(&src, w, h, x0, y0, cell, cell);
            let mut r = r0;
            let mut g = g0;
            let mut b = b0;

            let d_shadow = sdx.hypot(sdy);
            if d_shadow <= c_rad + 0.6 {
                let sh_cov = (1.0 - smoothstep(c_rad - 0.6, c_rad + 0.6, d_shadow)) * 0.25;
                r *= 1.0 - sh_cov;
                g *= 1.0 - sh_cov;
                b *= 1.0 - sh_cov;
            }

            let d_stud = dx.hypot(dy);
            if d_stud <= c_rad + 0.6 {
                let cap_cov = 1.0 - smoothstep(c_rad - 0.6, c_rad + 0.6, d_stud);
                let mut sr = (r0 + 20.0).min(255.0);
                let mut sg = (g0 + 20.0).min(255.0);
                let mut sb = (b0 + 20.0).min(255.0);

                let ao_dist = (nx - (cx - 0.1 * c_rad)).hypot(ny - (cy - 0.1 * c_rad));
                let ao_t = clamp01((d_stud - 0.7 * c_rad) / (0.3 * c_rad));
                let ao_alpha = ao_t * 0.3;
                sr *= 1.0 - ao_alpha;
                sg *= 1.0 - ao_alpha;
                sb *= 1.0 - ao_alpha;

                let spec_dist = (nx - (cx - 0.3 * c_rad)).hypot(ny - (cy - 0.35 * c_rad));
                let spec_t = 1.0 - clamp01(spec_dist / (0.7 * c_rad));
                let spec_alpha = spec_t * 0.5 * stud_hi * 2.0;
                if spec_alpha > 0.0 && ao_dist >= 0.0 {
                    let sp_a = spec_alpha.min(0.65);
                    sr += (255.0 - sr) * sp_a;
                    sg += (255.0 - sg) * sp_a;
                    sb += (255.0 - sb) * sp_a;
                }

                r = mix(r, sr, cap_cov);
                g = mix(g, sg, cap_cov);
                b = mix(b, sb, cap_cov);
            }

            if tx == 0 || ty == 0 {
                let f = 1.0 - gap_dark;
                r *= f;
                g *= f;
                b *= f;
            }

            let idx = (row + x) * 4;
            dst[idx] = clamp_byte(r);
            dst[idx + 1] = clamp_byte(g);
            dst[idx + 2] = clamp_byte(b);
        }
    }
}

// ============================================================================
// 18. 3D Isometric Cubes (0bh3r09q91j2s.js if(eD))
// ============================================================================
pub fn apply_voxel_3d(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let t = (eff.f32_param("cellSize", 12.0) as f64).max(2.0) * 0.5;
    let sqrt3 = 3.0f64.sqrt();
    let n = sqrt3 * t;
    let h_sp = (eff.f32_param("hSpacing", 100.0) as f64 / 100.0).max(0.5);
    let v_sp = (eff.f32_param("vSpacing", 100.0) as f64 / 100.0).max(0.5);
    let o_step = n * h_sp;
    let l_step = 1.5 * t * v_sp;
    let top_shade = eff.f32_param("topShade", 135.0) as f64 / 100.0;
    let light_shade = eff.f32_param("lightShade", 100.0) as f64 / 100.0;
    let dark_shade = eff.f32_param("darkShade", 55.0) as f64 / 100.0;
    let flip = eff.bool_param("flip", false);
    let outline = clamp01(eff.f32_param("outline", 0.0) as f64 / 100.0);

    for i in (0..dst.len()).step_by(4) {
        dst[i] = 10;
        dst[i + 1] = 10;
        dst[i + 2] = 12;
    }

    let wf = w as f64;
    let hf = h as f64;
    let cols = (wf / o_step).ceil() as usize + 2;
    let rows = (hf / l_step).ceil() as usize + 2;
    let k = 0.8660254 * t;
    let right_mult = if flip { dark_shade } else { light_shade };
    let left_mult = if flip { light_shade } else { dark_shade };

    for row in 0..rows {
        let off_x = if (row & 1) == 0 { 0.0 } else { 0.5 * o_step };
        for col in 0..cols {
            let px = col as f64 * o_step + off_x;
            let py = row as f64 * l_step + t;
            if px < -n || px > wf + n || py < -t || py > hf + t {
                continue;
            }

            let sx = (px.floor() as isize).clamp(0, w as isize - 1) as usize;
            let sy = (py.floor() as isize).clamp(0, h as isize - 1) as usize;
            let s_idx = (sy * w + sx) * 4;
            let r0 = src[s_idx] as f64;
            let g0 = src[s_idx + 1] as f64;
            let b0 = src[s_idx + 2] as f64;

            let x0 = (px - k - 1.0).floor().max(0.0) as usize;
            let x1 = ((px + k + 1.0).ceil() as isize).min(w as isize - 1).max(0) as usize;
            let y0 = (py - t - 1.0).floor().max(0.0) as usize;
            let y1 = ((py + t + 1.0).ceil() as isize).min(h as isize - 1).max(0) as usize;

            for yy in y0..=y1 {
                let dy = yy as f64 + 0.5 - py;
                let d_row = yy * w;
                for xx in x0..=x1 {
                    let dx = xx as f64 + 0.5 - px;
                    let adx = dx.abs();
                    let hex = adx.max(adx * 0.5 + dy.abs() * 0.8660254);
                    if hex > k {
                        continue;
                    }

                    let seam_y = -adx * 0.57735027;
                    let mult = if dy <= seam_y {
                        top_shade
                    } else if dx >= 0.0 {
                        right_mult
                    } else {
                        left_mult
                    };

                    let mut fr = r0 * mult;
                    let mut fg = g0 * mult;
                    let mut fb = b0 * mult;

                    if outline > 0.0 {
                        let edge_dist = (k - hex).min(if dy <= seam_y {
                            seam_y - dy
                        } else {
                            adx.min(dy - seam_y)
                        });
                        if edge_dist < (0.05 * t).max(0.6) {
                            fr *= 1.0 - outline;
                            fg *= 1.0 - outline;
                            fb *= 1.0 - outline;
                        }
                    }

                    let out_idx = (d_row + xx) * 4;
                    dst[out_idx] = clamp_byte(fr);
                    dst[out_idx + 1] = clamp_byte(fg);
                    dst[out_idx + 2] = clamp_byte(fb);
                }
            }
        }
    }
}

// ============================================================================
// 19. Hex Mosaic (1w_w6bk2u9ijc.js renderHexMosaic)
// ============================================================================
pub fn apply_hex_mosaic(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let sz = (eff.f32_param("hexSize", 16.0).round() as i32).clamp(4, 60) as f64;
    let is_flat = eff.str_param("orient", "pointy") == "flat";
    let grout_amt = clamp01(eff.f32_param("grout", 0.0) as f64 / 100.0);
    let grout_rgb = if eff.str_param("groutColor", "black") == "white" {
        255u8
    } else {
        0u8
    };
    let total = w * h;
    let sqrt3 = 3.0f64.sqrt();
    let mut cell_ids = vec![0i32; total];

    for y in 0..h {
        let row = y * w;
        let yf = y as f64;
        for x in 0..w {
            let xf = x as f64;
            let (qf, rf) = if is_flat {
                (
                    ((2.0 / 3.0) * xf) / sz,
                    ((-1.0 / 3.0) * xf + (sqrt3 / 3.0) * yf) / sz,
                )
            } else {
                (
                    ((sqrt3 / 3.0) * xf - (1.0 / 3.0) * yf) / sz,
                    ((2.0 / 3.0) * yf) / sz,
                )
            };
            let sf = -qf - rf;
            // Match JS Math.round() (+0.5 ties round toward +Infinity, not away from zero)
            let mut qi = (qf + 0.5).floor() as i32;
            let si = (sf + 0.5).floor() as i32;
            let mut ri = (rf + 0.5).floor() as i32;
            let qd = (qi as f64 - qf).abs();
            let sd = (si as f64 - sf).abs();
            let rd = (ri as f64 - rf).abs();
            if qd > sd && qd > rd {
                qi = -si - ri;
            } else if sd > rd {
                // si = -qi - ri (unused after this branch)
            } else {
                ri = -qi - si;
            }

            let p_idx = row + x;
            cell_ids[p_idx] = (qi + 2048) * 65536 + (ri + 2048);

            let (cx, cy) = if is_flat {
                (
                    1.5 * qi as f64 * sz,
                    sz * ((sqrt3 / 2.0) * qi as f64 + sqrt3 * ri as f64),
                )
            } else {
                (
                    sz * (sqrt3 * qi as f64 + (sqrt3 / 2.0) * ri as f64),
                    1.5 * ri as f64 * sz,
                )
            };

            let sample_x = (cx as isize).clamp(0, w as isize - 1) as usize;
            let sample_y = (cy as isize).clamp(0, h as isize - 1) as usize;
            let s_idx = (sample_y * w + sample_x) * 4;
            let d_idx = p_idx * 4;
            dst[d_idx] = src[s_idx];
            dst[d_idx + 1] = src[s_idx + 1];
            dst[d_idx + 2] = src[s_idx + 2];
        }
    }

    if grout_amt > 0.02 {
        let thick = ((3.0 * grout_amt).round() as isize).max(1);
        let mut edge_mask = vec![0u8; total];
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let o = row + x;
                let c = cell_ids[o];
                if (x > 0 && cell_ids[o - 1] != c)
                    || (x + 1 < w && cell_ids[o + 1] != c)
                    || (y > 0 && cell_ids[o - w] != c)
                    || (y + 1 < h && cell_ids[o + w] != c)
                {
                    edge_mask[o] = 1;
                }
            }
        }
        if thick > 1 {
            let mut dilated = edge_mask.clone();
            let r = thick - 1;
            for y in 0..h {
                let row = y * w;
                for x in 0..w {
                    if edge_mask[row + x] == 0 {
                        continue;
                    }
                    for dy in -r..=r {
                        let yy = y as isize + dy;
                        if yy < 0 || yy >= h as isize {
                            continue;
                        }
                        let yyu = yy as usize;
                        for dx in -r..=r {
                            let xx = x as isize + dx;
                            if xx >= 0 && xx < w as isize {
                                dilated[yyu * w + xx as usize] = 1;
                            }
                        }
                    }
                }
            }
            edge_mask = dilated;
        }
        for (i, &is_edge) in edge_mask.iter().enumerate() {
            if is_edge != 0 {
                let idx = i * 4;
                dst[idx] = grout_rgb;
                dst[idx + 1] = grout_rgb;
                dst[idx + 2] = grout_rgb;
            }
        }
    }
}

// ============================================================================
// 20. Geometric Pattern
// ============================================================================
pub fn apply_geometric_pattern(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let shape = eff.str_param("shape", "cross");
    let cell = (eff.f32_param("cellSize", 12.0).round() as usize).clamp(4, 48);
    let thickness = (eff.f32_param("thickness", 0.85) as f64).clamp(0.2, 1.5);
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell_f = cell as f64;
    let half = cell_f * 0.5;

    for y in 0..h {
        let ty = y % cell;
        let y0 = y - ty;
        let cy = ty as f64 + 0.5 - half;
        let row = y * w;
        for x in 0..w {
            let tx = x % cell;
            let x0 = x - tx;
            let cx = tx as f64 + 0.5 - half;
            let [r, g, b] = sample_cell_average(&src, w, h, x0, y0, cell, cell);
            let lum = luma255(r, g, b) / 255.0;

            let hit = match shape {
                "cross" => {
                    let arm = cell_f * 0.42 * lum.max(0.15);
                    let lw = (cell_f * 0.12 * thickness).max(0.75);
                    (cy.abs() <= lw && cx.abs() <= arm) || (cx.abs() <= lw && cy.abs() <= arm)
                }
                "diamond" => {
                    let rad = cell_f * 0.46 * lum.max(0.15) * thickness;
                    cx.abs() + cy.abs() <= rad
                }
                "lines" => {
                    let lw = (cell_f * 0.42 * lum * thickness).max(0.75);
                    cy.abs() <= lw
                }
                _ => {
                    let lw = (cell_f * 0.35 * lum * thickness).max(0.75);
                    (cx + cy).abs() <= lw * 1.414
                }
            };

            let idx = (row + x) * 4;
            if hit {
                dst[idx] = clamp_byte(r);
                dst[idx + 1] = clamp_byte(g);
                dst[idx + 2] = clamp_byte(b);
            } else {
                dst[idx] = 8;
                dst[idx + 1] = 8;
                dst[idx + 2] = 10;
            }
        }
    }
}


use super::raster::*;

fn tx_mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut t = seed;
    move || {
        t = t.wrapping_add(0x6d2b_79f5);
        let mut e = (t ^ (t >> 15)).wrapping_mul(1 | t);
        e = (e.wrapping_add((e ^ (e >> 7)).wrapping_mul(61 | e))) ^ e;
        (e ^ (e >> 14)) as f64 / 4_294_967_296.0
    }
}

pub fn apply_crystallize(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let cell = (eff.f64_param("cells", 24.0).round() as usize).max(3);
    let jitter = clamp01(eff.f64_param("jitter", 70.0) / 100.0);
    let outline = clamp01(eff.f64_param("outline", 0.0) / 100.0);
    let seed = eff.f64_param("seed", 0.0) as i32;
    let hsh = |v: f64| -> f64 { fract(43758.5453 * ((v + 0.61803399 * seed as f64) * 127.1).sin()) };

    let cols = (w + cell - 1) / cell + 2;
    let rows = (h + cell - 1) / cell + 2;
    let total_cells = cols * rows;
    let mut sx = vec![0.0f64; total_cells];
    let mut sy = vec![0.0f64; total_cells];
    let mut sum_r = vec![0.0f64; total_cells];
    let mut sum_g = vec![0.0f64; total_cells];
    let mut sum_b = vec![0.0f64; total_cells];
    let mut cnt = vec![0.0f64; total_cells];

    for r in 0..rows {
        for c in 0..cols {
            let a = r * cols + c;
            sx[a] = (c as f64 - 1.0 + 0.5 + (hsh(2.0 * a as f64) - 0.5) * jitter) * cell as f64;
            sy[a] = (r as f64 - 1.0 + 0.5 + (hsh(2.0 * a as f64 + 1.0) - 0.5) * jitter) * cell as f64;
        }
    }

    let mut id_map = vec![0usize; n];
    for y in 0..h {
        let gr = (y / cell) as isize + 1;
        for x in 0..w {
            let gc = (x / cell) as isize + 1;
            let mut best_d = 1e12f64;
            let mut best_id = (gr as usize) * cols + (gc as usize);
            for dr in -1..=1 {
                let rr = gr + dr;
                if rr < 0 || rr >= rows as isize {
                    continue;
                }
                for dc in -1..=1 {
                    let cc = gc + dc;
                    if cc < 0 || cc >= cols as isize {
                        continue;
                    }
                    let id = (rr as usize) * cols + (cc as usize);
                    let dx = x as f64 - sx[id];
                    let dy = y as f64 - sy[id];
                    let d = dx * dx + dy * dy;
                    if d < best_d {
                        best_d = d;
                        best_id = id;
                    }
                }
            }
            let p_idx = (y * w + x) << 2;
            sum_r[best_id] += src[p_idx] as f64;
            sum_g[best_id] += src[p_idx + 1] as f64;
            sum_b[best_id] += src[p_idx + 2] as f64;
            cnt[best_id] += 1.0;
            id_map[y * w + x] = best_id;
        }
    }

    for i in 0..total_cells {
        if cnt[i] > 0.0 {
            sum_r[i] /= cnt[i];
            sum_g[i] /= cnt[i];
            sum_b[i] /= cnt[i];
        }
    }

    let edge_mul = 1.0 - outline;
    let dst = image.as_mut();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let id = id_map[i];
            let mut r = sum_r[id];
            let mut g = sum_g[id];
            let mut b = sum_b[id];
            if outline > 0.0
                && ((x > 0 && id_map[i - 1] != id)
                    || (x < w - 1 && id_map[i + 1] != id)
                    || (y > 0 && id_map[i - w] != id)
                    || (y < h - 1 && id_map[i + w] != id))
            {
                r *= edge_mul;
                g *= edge_mul;
                b *= edge_mul;
            }
            let p_idx = i << 2;
            dst[p_idx] = clamp_byte(r);
            dst[p_idx + 1] = clamp_byte(g);
            dst[p_idx + 2] = clamp_byte(b);
        }
    }
}

pub fn apply_iso_extrude(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let cols = ((88.0 - (eff.f64_param("cell", 55.0) / 100.0) * 72.0).round() as usize).clamp(12, 110);
    let rows = (((cols as f64 * h as f64) / w as f64).round() as usize).max(6);
    let ext_scale = eff.f64_param("height", 55.0) / 100.0;
    let gap = ((eff.f64_param("gap", 12.0) / 100.0) * 0.6).min(0.6);
    let light_amt = clamp01(eff.f64_param("light", 55.0) / 100.0);
    let rot_rad = (eff.f64_param("rotate", 45.0) * PI) / 180.0;
    let pitch_rad = (eff.f64_param("pitch", 32.0).clamp(6.0, 89.0) * PI) / 180.0;
    let zoom = (eff.f64_param("zoom", 100.0) / 100.0).clamp(0.35, 3.0);
    let is_persp = eff.str_param("project", "iso") == "persp";
    let color_mode = eff.str_param("colorMode", "source");

    let cell_w = w as f64 / cols as f64;
    let cell_h = h as f64 / rows as f64;
    let mut grid: Vec<[f64; 4]> = vec![[0.0; 4]; cols * rows];

    let acc = |fx: f64, fy: f64, out: &mut [f64; 3]| {
        let ix = (fx as isize).clamp(0, w as isize - 1) as usize;
        let iy = (fy as isize).clamp(0, h as isize - 1) as usize;
        let i = (iy * w + ix) << 2;
        out[0] += src[i] as f64;
        out[1] += src[i + 1] as f64;
        out[2] += src[i + 2] as f64;
    };
    for r in 0..rows {
        for c in 0..cols {
            let mut a = [0.0f64; 3];
            let cf = c as f64;
            let rf = r as f64;
            acc((cf + 0.5) * cell_w, (rf + 0.5) * cell_h, &mut a);
            acc((cf + 0.25) * cell_w, (rf + 0.25) * cell_h, &mut a);
            acc((cf + 0.75) * cell_w, (rf + 0.25) * cell_h, &mut a);
            acc((cf + 0.25) * cell_w, (rf + 0.75) * cell_h, &mut a);
            acc((cf + 0.75) * cell_w, (rf + 0.75) * cell_h, &mut a);
            let mr = a[0] / 5.0;
            let mg = a[1] / 5.0;
            let mb = a[2] / 5.0;
            let v = (0.299 * mr + 0.587 * mg + 0.114 * mb) / 255.0;
            grid[r * cols + c] = [mr, mg, mb, clamp01(v)];
        }
    }

    let heat_color = |t0: f64| -> [f64; 3] {
        let e = clamp01(t0);
        [
            255.0 * clamp01(1.6 * e - 0.5),
            255.0 * clamp01(1.0 - 2.2 * (e - 0.5).abs()),
            255.0 * clamp01(1.4 - 2.4 * e),
        ]
    };

    let cg = rot_rad.cos();
    let sg = rot_rad.sin();
    let cp = pitch_rad.cos();
    let sp = pitch_rad.sin();
    let project3 = |vx: f64, vy: f64, vz: f64| -> [f64; 3] {
        let z_rot = -vx * sg + vz * cg;
        [vx * cg + vz * sg, vy * cp - z_rot * sp, vy * sp + z_rot * cp]
    };

    let half_s = 0.5 * (1.0 - gap);
    let d_h = 6.0 * ext_scale;
    let cx_grid = (cols - 1) as f64 / 2.0;
    let cy_grid = (rows - 1) as f64 / 2.0;

    let (mut min_x, mut max_x, mut min_y, mut max_y, mut min_z, mut max_z) =
        (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for b in 0..8 {
        let pt = project3(
            if (b & 1) != 0 { cx_grid } else { -cx_grid },
            if (b & 4) != 0 { d_h } else { 0.0 },
            if (b & 2) != 0 { cy_grid } else { -cy_grid },
        );
        min_x = min_x.min(pt[0]); max_x = max_x.max(pt[0]);
        min_y = min_y.min(pt[1]); max_y = max_y.max(pt[1]);
        min_z = min_z.min(pt[2]); max_z = max_z.max(pt[2]);
    }
    let mid_x = (min_x + max_x) * 0.5;
    let mid_y = (min_y + max_y) * 0.5;
    let mid_z = (min_z + max_z) * 0.5;
    let fit_scale = ((0.92 * w as f64) / (max_x - min_x).max(0.001))
        .min((0.92 * h as f64) / (max_y - min_y).max(0.001))
        * zoom;
    let focal = (max_z - min_z) * 1.7 + 0.001;
    let cam_x = w as f64 * 0.5;
    let cam_y = h as f64 * 0.5;
    let to_screen = |pt: [f64; 3]| -> [f64; 2] {
        let mut px = pt[0] - mid_x;
        let mut py = pt[1] - mid_y;
        if is_persp {
            let k = (focal / (focal + (pt[2] - mid_z))).clamp(0.4, 2.4);
            px *= k;
            py *= k;
        }
        [cam_x + px * fit_scale, cam_y - py * fit_scale]
    };

    let l_amb = 0.62 - 0.12 * light_amt;
    let l_diff = 0.5 + 0.4 * light_amt;
    let shade_norm = |nx: f64, ny: f64, nz: f64| -> f64 {
        (l_amb + l_diff * (-0.427 * nx + 0.854 * ny - 0.299 * nz)).clamp(0.16, 1.08)
    };
    let dx_corner = [-1.0, 1.0, 1.0, -1.0];
    let dz_corner = [-1.0, -1.0, 1.0, 1.0];
    let face_normals = [[0.0, 0.0, -1.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [-1.0, 0.0, 0.0]];
    let top_shade = shade_norm(0.0, 1.0, 0.0);

    struct Face {
        pts: [[f64; 2]; 4],
        d: f64,
        r: f64,
        g: f64,
        b: f64,
    }
    struct ColItem {
        base_d: f64,
        faces: Vec<Face>,
    }
    let mut cols_list: Vec<ColItem> = Vec::with_capacity(cols * rows);

    for row in 0..rows {
        for col in 0..cols {
            let cell = grid[row * cols + col];
            let (cr, cg_col, cb) = if color_mode == "mono" {
                let v = 255.0 * cell[3];
                (v, v, v)
            } else if color_mode == "heat" {
                let hc = heat_color(cell[3]);
                (hc[0], hc[1], hc[2])
            } else {
                (cell[0], cell[1], cell[2])
            };
            let col_h = d_h * cell[3];
            let vx = col as f64 - cx_grid;
            let vz = row as f64 - cy_grid;
            let mut top_pts = [[0.0f64; 2]; 4];
            let mut bot_pts = [[0.0f64; 2]; 4];
            for k in 0..4 {
                let cx = vx + dx_corner[k] * half_s;
                let cz = vz + dz_corner[k] * half_s;
                top_pts[k] = to_screen(project3(cx, col_h, cz));
                bot_pts[k] = to_screen(project3(cx, 0.0, cz));
            }
            let mut faces: Vec<Face> = Vec::with_capacity(5);
            if col_h > 0.001 {
                for k in 0..4 {
                    let k2 = (k + 1) % 4;
                    let sh = shade_norm(face_normals[k][0], face_normals[k][1], face_normals[k][2]);
                    let d_avg = (project3(vx + dx_corner[k] * half_s, col_h * 0.5, vz + dz_corner[k] * half_s)[2]
                        + project3(vx + dx_corner[k2] * half_s, col_h * 0.5, vz + dz_corner[k2] * half_s)[2])
                        * 0.5;
                    faces.push(Face {
                        pts: [top_pts[k], top_pts[k2], bot_pts[k2], bot_pts[k]],
                        d: d_avg,
                        r: cr * sh,
                        g: cg_col * sh,
                        b: cb * sh,
                    });
                }
                faces.sort_by(|a, b| a.d.total_cmp(&b.d));
            }
            faces.push(Face {
                pts: [top_pts[0], top_pts[1], top_pts[2], top_pts[3]],
                d: f64::INFINITY,
                r: cr * top_shade,
                g: cg_col * top_shade,
                b: cb * top_shade,
            });
            cols_list.push(ColItem {
                base_d: project3(vx, 0.0, vz)[2],
                faces,
            });
        }
    }
    cols_list.sort_by(|a, b| a.base_d.total_cmp(&b.base_d));

    let dst = image.as_mut();
    for i in 0..(w * h) {
        let idx = i << 2;
        dst[idx] = 13;
        dst[idx + 1] = 15;
        dst[idx + 2] = 20;
    }
    for col in cols_list {
        for f in col.faces {
            let poly = [
                f.pts[0][0], f.pts[0][1],
                f.pts[1][0], f.pts[1][1],
                f.pts[2][0], f.pts[2][1],
                f.pts[3][0], f.pts[3][1],
            ];
            fill_polygon_even_odd(dst, w, h, &poly, f.r, f.g, f.b, 1.0);
        }
    }
}

fn bowyer_watson(pts: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let n = pts.len();
    if n < 3 {
        return Vec::new();
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for &[x, y] in pts {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    let span = (max_x - min_x).max(max_y - min_y).max(1.0);
    let mx = (min_x + max_x) * 0.5;
    let my = (min_y + max_y) * 0.5;
    let mut verts = pts.to_vec();
    verts.push([mx - 20.0 * span, my - span]);
    verts.push([mx, my + 20.0 * span]);
    verts.push([mx + 20.0 * span, my - span]);

    let orient = |verts: &[[f64; 2]], a: usize, b: usize, c: usize| -> [usize; 3] {
        let cross = (verts[b][0] - verts[a][0]) * (verts[c][1] - verts[a][1])
            - (verts[b][1] - verts[a][1]) * (verts[c][0] - verts[a][0]);
        if cross < 0.0 { [a, c, b] } else { [a, b, c] }
    };
    let in_circle = |verts: &[[f64; 2]], t: [usize; 3], px: f64, py: f64| -> bool {
        let ax = verts[t[0]][0] - px;
        let ay = verts[t[0]][1] - py;
        let bx = verts[t[1]][0] - px;
        let by = verts[t[1]][1] - py;
        let cx = verts[t[2]][0] - px;
        let cy = verts[t[2]][1] - py;
        (ax * ax + ay * ay) * (bx * cy - by * cx)
            - (bx * bx + by * by) * (ax * cy - ay * cx)
            + (cx * cx + cy * cy) * (ax * by - ay * bx)
            > 0.0
    };
    let has_edge = |t: [usize; 3], u: usize, v: usize| -> bool {
        (t[0] == u && t[1] == v)
            || (t[1] == u && t[2] == v)
            || (t[2] == u && t[0] == v)
            || (t[0] == v && t[1] == u)
            || (t[1] == v && t[2] == u)
            || (t[2] == v && t[0] == u)
    };

    let mut tris: Vec<[usize; 3]> = vec![orient(&verts, n, n + 1, n + 2)];
    for i in 0..n {
        let px = verts[i][0];
        let py = verts[i][1];
        let mut bad_idx: Vec<usize> = Vec::new();
        for (ti, &t) in tris.iter().enumerate() {
            if in_circle(&verts, t, px, py) {
                bad_idx.push(ti);
            }
        }
        let mut poly: Vec<[usize; 2]> = Vec::new();
        for &bi in &bad_idx {
            let t = tris[bi];
            let edges = [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]];
            for &[u, v] in &edges {
                let mut shared = false;
                for &oi in &bad_idx {
                    if oi != bi && has_edge(tris[oi], u, v) {
                        shared = true;
                        break;
                    }
                }
                if !shared {
                    poly.push([u, v]);
                }
            }
        }
        let mut next_tris: Vec<[usize; 3]> = Vec::with_capacity(tris.len());
        let mut bad_ptr = 0;
        for (ti, &t) in tris.iter().enumerate() {
            if bad_ptr < bad_idx.len() && bad_idx[bad_ptr] == ti {
                bad_ptr += 1;
            } else {
                next_tris.push(t);
            }
        }
        for [u, v] in poly {
            next_tris.push(orient(&verts, u, v, i));
        }
        tris = next_tris;
    }
    tris.into_iter().filter(|t| t[0] < n && t[1] < n && t[2] < n).collect()
}

pub fn apply_low_poly(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let density = (eff.f64_param("density", 900.0).round() as usize).clamp(120, 3000);
    let edge_bias = clamp01(eff.f64_param("edgeBias", 60.0) / 100.0);
    let stroke_amt = clamp01(eff.f64_param("stroke", 0.0) / 100.0);
    let s_raw = ((eff.f64_param("seed", 0.0) as i32 as u32).wrapping_mul(0x9e37_79b1)).wrapping_add(1);
    let seed_val = if s_raw == 0 { 1 } else { s_raw };

    let mut lum = vec![0.0f64; n];
    for i in 0..n {
        let idx = i << 2;
        lum[i] = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64);
    }
    let mut edge = vec![0.0f64; n];
    let mut max_e = 0.001f64;
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let gx = -lum[i - w - 1] - 2.0 * lum[i - 1] - lum[i + w - 1]
                + lum[i - w + 1] + 2.0 * lum[i + 1] + lum[i + w + 1];
            let gy = -lum[i - w - 1] - 2.0 * lum[i - w] - lum[i - w + 1]
                + lum[i + w - 1] + 2.0 * lum[i + w] + lum[i + w + 1];
            let m = gx.hypot(gy);
            edge[i] = m;
            if m > max_e {
                max_e = m;
            }
        }
    }

    let mut rand = tx_mulberry32(seed_val);
    let mut pts: Vec<[f64; 2]> = vec![
        [0.0, 0.0],
        [(w - 1) as f64, 0.0],
        [0.0, (h - 1) as f64],
        [(w - 1) as f64, (h - 1) as f64],
        [(w / 2) as f64, 0.0],
        [(w / 2) as f64, (h - 1) as f64],
        [0.0, (h / 2) as f64],
        [(w - 1) as f64, (h / 2) as f64],
    ];

    let step_g = ((w * h) as f64 / ((0.4 * density as f64).floor().max(1.0))).sqrt().max(6.0);
    let mut y = step_g * 0.5;
    while y < h as f64 {
        let mut x = step_g * 0.5;
        while x < w as f64 {
            let px = ((x + (rand() - 0.5) * step_g * 0.8) as isize).clamp(0, w as isize - 1) as f64;
            let py = ((y + (rand() - 0.5) * step_g * 0.8) as isize).clamp(0, h as isize - 1) as f64;
            pts.push([px, py]);
            x += step_g;
        }
        y += step_g;
    }

    let p_pow = 0.4 + 4.0 * edge_bias;
    let mut attempts = 0usize;
    let max_attempts = 60 * density;
    while pts.len() < density && attempts < max_attempts {
        attempts += 1;
        let px = ((rand() * w as f64) as usize).min(w - 1);
        let py = ((rand() * h as f64) as usize).min(h - 1);
        let e_norm = edge[py * w + px] / max_e;
        if rand() < 0.03 + 0.97 * e_norm.powf(p_pow) {
            pts.push([px as f64, py as f64]);
        }
    }

    let tris = bowyer_watson(&pts);
    let dst = image.as_mut();
    for i in 0..n {
        let idx = i << 2;
        dst[idx] = 0;
        dst[idx + 1] = 0;
        dst[idx + 2] = 0;
    }
    for t in tris {
        let [x0, y0] = pts[t[0]];
        let [x1, y1] = pts[t[1]];
        let [x2, y2] = pts[t[2]];
        let cx = (((x0 + x1 + x2) / 3.0) as isize).clamp(0, w as isize - 1) as usize;
        let cy = (((y0 + y1 + y2) / 3.0) as isize).clamp(0, h as isize - 1) as usize;
        let s_idx = (cy * w + cx) << 2;
        let tr = src[s_idx] as f64;
        let tg = src[s_idx + 1] as f64;
        let tb = src[s_idx + 2] as f64;
        let poly = [x0, y0, x1, y1, x2, y2];
        fill_polygon_even_odd(dst, w, h, &poly, tr, tg, tb, 1.0);
        stroke_polygon_lines(dst, w, h, &poly, 1.0, tr, tg, tb, 1.0);
        if stroke_amt > 0.0 {
            stroke_polygon_lines(dst, w, h, &poly, 1.0, 0.0, 0.0, 0.0, stroke_amt);
        }
    }
}

pub fn apply_stained_glass(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let cell = (eff.f64_param("cells", 26.0).round() as usize).clamp(8, 80);
    let lead = (eff.f64_param("lead", 2.0).round() as isize).clamp(1, 6);
    let sat = 1.0 + (eff.f64_param("saturation", 60.0) / 100.0) * 1.2;
    let glow = clamp01(eff.f64_param("glow", 40.0) / 100.0);
    let jitter = clamp01(eff.f64_param("jitter", 70.0) / 100.0);
    let pat = eff.str_param("pattern", "shards");
    let hsh = |v: f64| -> f64 { fract(43758.5453 * (127.1 * v).sin()) };

    let mut id_map = vec![0usize; n];
    let mut max_id = 0usize;

    match pat {
        "rose" => {
            let cx = w as f64 * 0.5;
            let cy = h as f64 * 0.5;
            let max_r = (w as f64).hypot(h as f64) * 0.5;
            let rings = ((max_r / cell as f64).round() as usize).max(3);
            let r_step = max_r / rings as f64;
            let sectors = (((PI * max_r) / cell as f64).round() as usize).clamp(8, 64);
            for y in 0..h {
                for x in 0..w {
                    let dx = x as f64 - cx;
                    let dy = y as f64 - cy;
                    let dist = dx.hypot(dy);
                    let mut ang = dy.atan2(dx);
                    if ang < 0.0 {
                        ang += TAU;
                    }
                    let ri = ((dist / r_step) as usize).min(rings - 1);
                    let si = (((ang / TAU) * sectors as f64 + if (ri & 1) != 0 { 0.5 } else { 0.0 }) as usize) % sectors;
                    let id = ri * sectors + si;
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "lattice" => {
            let cols = (w + cell - 1) / cell;
            for y in 0..h {
                let ry = y / cell;
                for x in 0..w {
                    let id = ry * cols + (x / cell);
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "diamond" => {
            let t = 0.86 * cell as f64;
            let cols = (((w + h) as f64 / t).ceil() as usize) + 2;
            for y in 0..h {
                for x in 0..w {
                    let u = ((x + y) as f64 / t) as usize;
                    let v = ((x as f64 - y as f64 + h as f64).max(0.0) / t) as usize;
                    let id = v * cols + u;
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "hexagon" => {
            let t = 0.62 * cell as f64;
            let rows = ((h as f64 / t).ceil() as isize) + 6;
            let cols = ((w as f64 / t).ceil() as isize) + rows + 8;
            let off = rows + 4;
            let sq3 = 3.0f64.sqrt();
            for y in 0..h {
                for x in 0..w {
                    let q = ((sq3 / 3.0) * x as f64 - y as f64 / 3.0) / t;
                    let r = ((2.0 / 3.0) * y as f64) / t;
                    let s = -q - r;
                    let mut rq = q.round();
                    let rs = s.round();
                    let mut rr = r.round();
                    let dq = (rq - q).abs();
                    let ds = (rs - s).abs();
                    let dr = (rr - r).abs();
                    if dq > ds && dq > dr {
                        rq = -rs - rr;
                    } else if dr > dq && dr > ds {
                        rr = -rq - rs;
                    }
                    let id = ((rr as isize + off).max(0) * cols + (rq as isize + off).max(0)) as usize;
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "triangle" => {
            let cols = (w + cell - 1) / cell;
            for y in 0..h {
                let ry = y / cell;
                let fy = (y - ry * cell) as f64 / cell as f64;
                for x in 0..w {
                    let rx = x / cell;
                    let fx = (x - rx * cell) as f64 / cell as f64;
                    let sub = if ((rx + ry) & 1) != 0 {
                        if fx + fy < 1.0 { 0 } else { 1 }
                    } else if fx < fy {
                        0
                    } else {
                        1
                    };
                    let id = (ry * cols + rx) * 2 + sub;
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "fan" => {
            let ry_step = 0.5 * cell as f64;
            let rad = 0.86 * cell as f64;
            let rad2 = rad * rad;
            let stride = ((w as f64 / cell as f64).ceil() as isize) + 6;
            for y in 0..h {
                let gr = (y as f64 / ry_step) as isize;
                for x in 0..w {
                    let mut best_id = -1isize;
                    let mut max_y = -1e9f64;
                    let mut min_d2 = 1e12f64;
                    let mut fallback_id = 0usize;
                    for r in (gr - 1)..=(gr + 1) {
                        let x_off = if (r & 1) != 0 { 0.5 * cell as f64 } else { 0.0 };
                        let cy = r as f64 * ry_step;
                        let gc = ((x as f64 - x_off) / cell as f64).round() as isize;
                        for c in (gc - 1)..=(gc + 1) {
                            let dx = x as f64 - (c as f64 * cell as f64 + x_off);
                            let dy = y as f64 - cy;
                            let d2 = dx * dx + dy * dy;
                            let pid = ((r + 2).max(0) * stride + (c + 2).max(0)) as usize;
                            if d2 <= rad2 && cy > max_y {
                                max_y = cy;
                                best_id = pid as isize;
                            }
                            if d2 < min_d2 {
                                min_d2 = d2;
                                fallback_id = pid;
                            }
                        }
                    }
                    let id = if best_id >= 0 { best_id as usize } else { fallback_id };
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        "chevron" => {
            let stride = ((w + cell) as f64 / cell as f64).ceil() as isize + 4;
            for y in 0..h {
                let ry = (y / cell) as isize;
                let shift = (if (ry & 1) != 0 { -1.0 } else { 1.0 }) * (y as f64 - ry as f64 * cell as f64) + cell as f64;
                for x in 0..w {
                    let id = (ry * stride + ((x as f64 + shift) / cell as f64).max(0.0) as isize) as usize;
                    id_map[y * w + x] = id;
                    max_id = max_id.max(id);
                }
            }
        }
        _ => {
            let cols = (w + cell - 1) / cell + 2;
            let rows = (h + cell - 1) / cell + 2;
            let mut sx = vec![0.0f64; cols * rows];
            let mut sy = vec![0.0f64; cols * rows];
            for r in 0..rows {
                for c in 0..cols {
                    let a = r * cols + c;
                    sx[a] = (c as f64 - 1.0 + 0.5 + (hsh(2.0 * a as f64) - 0.5) * jitter) * cell as f64;
                    sy[a] = (r as f64 - 1.0 + 0.5 + (hsh(2.0 * a as f64 + 1.0) - 0.5) * jitter) * cell as f64;
                }
            }
            for y in 0..h {
                let gr = (y / cell) as isize + 1;
                for x in 0..w {
                    let gc = (x / cell) as isize + 1;
                    let mut best_d = 1e12;
                    let mut best_id = (gr as usize) * cols + (gc as usize);
                    for dr in -1..=1 {
                        let rr = gr + dr;
                        if rr < 0 || rr >= rows as isize {
                            continue;
                        }
                        for dc in -1..=1 {
                            let cc = gc + dc;
                            if cc < 0 || cc >= cols as isize {
                                continue;
                            }
                            let id = (rr as usize) * cols + (cc as usize);
                            let dx = x as f64 - sx[id];
                            let dy = y as f64 - sy[id];
                            let d = dx * dx + dy * dy;
                            if d < best_d {
                                best_d = d;
                                best_id = id;
                            }
                        }
                    }
                    id_map[y * w + x] = best_id;
                    max_id = max_id.max(best_id);
                }
            }
        }
    }

    let num_ids = max_id + 1;
    let mut sum_r = vec![0.0f64; num_ids];
    let mut sum_g = vec![0.0f64; num_ids];
    let mut sum_b = vec![0.0f64; num_ids];
    let mut cnt = vec![0.0f64; num_ids];
    for i in 0..n {
        let id = id_map[i];
        let p_idx = i << 2;
        sum_r[id] += src[p_idx] as f64;
        sum_g[id] += src[p_idx + 1] as f64;
        sum_b[id] += src[p_idx + 2] as f64;
        cnt[id] += 1.0;
    }
    for i in 0..num_ids {
        if cnt[i] > 0.0 {
            sum_r[i] /= cnt[i];
            sum_g[i] /= cnt[i];
            sum_b[i] /= cnt[i];
        }
    }

    let mut lead_mask = vec![0u8; n];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let id = id_map[i];
            if (x > 0 && id_map[i - 1] != id)
                || (x < w - 1 && id_map[i + 1] != id)
                || (y > 0 && id_map[i - w] != id)
                || (y < h - 1 && id_map[i + w] != id)
            {
                lead_mask[i] = 1;
            }
        }
    }
    if lead > 1 {
        let mut dilated = lead_mask.clone();
        let pad = lead - 1;
        for y in 0..h {
            for x in 0..w {
                if lead_mask[y * w + x] == 0 {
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
        lead_mask = dilated;
    }

    let glow_mul = 1.0 + 0.35 * glow;
    let dst = image.as_mut();
    for i in 0..n {
        let p_idx = i << 2;
        if lead_mask[i] != 0 {
            dst[p_idx] = 18;
            dst[p_idx + 1] = 18;
            dst[p_idx + 2] = 22;
            continue;
        }
        let id = id_map[i];
        let r = sum_r[id];
        let g = sum_g[id];
        let b = sum_b[id];
        let lum = luma255(r, g, b);
        dst[p_idx] = clamp_byte((lum + (r - lum) * sat) * glow_mul);
        dst[p_idx + 1] = clamp_byte((lum + (g - lum) * sat) * glow_mul);
        dst[p_idx + 2] = clamp_byte((lum + (b - lum) * sat) * glow_mul);
    }
}

fn draw_arc_quadrant(
    dst: &mut [u8],
    w: usize,
    h: usize,
    cx: f64,
    cy: f64,
    rad: f64,
    lw: f64,
    a0: f64,
    a1: f64,
    r: f64,
    g: f64,
    b: f64,
) {
    let half_w = lw * 0.5;
    let outer = rad + half_w;
    let inner = (rad - half_w).max(0.0);
    let steps = ((rad * (a1 - a0)) / 1.5).ceil().max(8.0) as usize;
    for i in 0..steps {
        let t0 = a0 + ((a1 - a0) * i as f64) / steps as f64;
        let t1 = a0 + ((a1 - a0) * (i + 1) as f64) / steps as f64;
        draw_capsule_line(
            dst, w, h,
            cx + t0.cos() * rad, cy + t0.sin() * rad,
            cx + t1.cos() * rad, cy + t1.sin() * rad,
            outer - inner, r, g, b, 1.0,
        );
    }
}

pub fn apply_truchet(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let tile = (((w.min(h) as f64 / 40.0) * (1.0 + (eff.f64_param("tileSize", 45.0) / 100.0) * 6.0)).round() as usize).max(8);
    let style = eff.str_param("style", "arcs");
    let base_w = 0.5 + (eff.f64_param("weight", 30.0) / 100.0) * (0.45 * tile as f64);
    let tone_amt = clamp01(eff.f64_param("tone", 70.0) / 100.0);
    let color_mode = eff.str_param("colorMode", "mono");

    let is_ink = color_mode == "ink";
    let bg: [f64; 3] = if is_ink { [244.0, 240.0, 230.0] } else { [11.0, 11.0, 11.0] };
    let fg: [f64; 3] = if is_ink { [22.0, 19.0, 15.0] } else { [244.0, 244.0, 244.0] };
    for i in 0..(w * h) {
        let idx = i << 2;
        dst[idx] = bg[0] as u8;
        dst[idx + 1] = bg[1] as u8;
        dst[idx + 2] = bg[2] as u8;
    }

    let hsh = |v: f64| -> f64 { fract(43758.5453 * (127.1 * v).sin()) };
    let sample_px = |px: f64, py: f64| -> [f64; 3] {
        let ix = (px as isize).clamp(0, w as isize - 1) as usize;
        let iy = (py as isize).clamp(0, h as isize - 1) as usize;
        let idx = (iy * w + ix) << 2;
        [src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64]
    };

    let tf = tile as f64;
    let mut ty = 0usize;
    while ty < h {
        let mut tx = 0usize;
        while tx < w {
            let txf = tx as f64;
            let tyf = ty as f64;
            let c0 = sample_px(txf + tf * 0.5, tyf + tf * 0.5);
            let c1 = sample_px(txf + tf * 0.25, tyf + tf * 0.25);
            let c2 = sample_px(txf + tf * 0.75, tyf + tf * 0.25);
            let c3 = sample_px(txf + tf * 0.25, tyf + tf * 0.75);
            let c4 = sample_px(txf + tf * 0.75, tyf + tf * 0.75);
            let mr = (c0[0] + c1[0] + c2[0] + c3[0] + c4[0]) / 5.0;
            let mg = (c0[1] + c1[1] + c2[1] + c3[1] + c4[1]) / 5.0;
            let mb = (c0[2] + c1[2] + c2[2] + c3[2] + c4[2]) / 5.0;
            let darkness = 1.0 - clamp01((0.299 * mr + 0.587 * mg + 0.114 * mb) / 255.0);
            let flip = hsh((tx / tile) as f64 + 57.7 * (ty / tile) as f64) < 0.5;
            let (cr, cg, cb) = if color_mode == "source" {
                (mr, mg, mb)
            } else {
                let tm = tone_amt * (1.0 - darkness);
                (fg[0] + (bg[0] - fg[0]) * tm, fg[1] + (bg[1] - fg[1]) * tm, fg[2] + (bg[2] - fg[2]) * tm)
            };
            let lw = (base_w * (1.0 + tone_amt * (2.0 * darkness - 1.0))).max(0.4);
            if style == "triangle" {
                let pts = if flip {
                    [txf, tyf, txf + tf, tyf, txf, tyf + tf]
                } else {
                    [txf + tf, tyf, txf + tf, tyf + tf, txf, tyf + tf]
                };
                fill_polygon_even_odd(dst, w, h, &pts, cr, cg, cb, 1.0);
            } else if style == "diagonal" {
                if flip {
                    draw_capsule_line(dst, w, h, txf, tyf, txf + tf, tyf + tf, lw, cr, cg, cb, 1.0);
                } else {
                    draw_capsule_line(dst, w, h, txf + tf, tyf, txf, tyf + tf, lw, cr, cg, cb, 1.0);
                }
            } else {
                let r = tf * 0.5;
                if flip {
                    draw_arc_quadrant(dst, w, h, txf, tyf, r, lw, 0.0, PI * 0.5, cr, cg, cb);
                    draw_arc_quadrant(dst, w, h, txf + tf, tyf + tf, r, lw, PI, 1.5 * PI, cr, cg, cb);
                } else {
                    draw_arc_quadrant(dst, w, h, txf + tf, tyf, r, lw, PI * 0.5, PI, cr, cg, cb);
                    draw_arc_quadrant(dst, w, h, txf, tyf + tf, r, lw, 1.5 * PI, TAU, cr, cg, cb);
                }
            }
            tx += tile;
        }
        ty += tile;
    }
}

pub fn apply_disco_tiles(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell = (eff.f64_param("cellSize", 14.0).round() as usize).max(4);
    let uniformity = clamp01(eff.f64_param("uniformity", 80.0) / 100.0);
    let glare_amt = clamp01(eff.f64_param("glare", 75.0) / 100.0);
    let dot_grid = clamp01(eff.f64_param("dotGrid", 50.0) / 100.0);
    let seed = (eff.f64_param("seed", 1.0).round() as i32).max(1) as u32;

    let cols = (w + cell - 1) / cell;
    let rows = (h + cell - 1) / cell;
    let pad = 1usize;
    let tile_w = cell.saturating_sub(2 * pad).max(2);
    let tile_h = cell.saturating_sub(2 * pad).max(2);

    for i in 0..(w * h) {
        let idx = i << 2;
        dst[idx] = 6;
        dst[idx + 1] = 6;
        dst[idx + 2] = 9;
    }

    for r in 0..rows {
        for c in 0..cols {
            let (mut sum_r, mut sum_g, mut sum_b, mut cnt) = (0.0, 0.0, 0.0, 0usize);
            let y_end = ((r + 1) * cell).min(h);
            let x_end = ((c + 1) * cell).min(w);
            for yy in (r * cell)..y_end {
                for xx in (c * cell)..x_end {
                    let si = (yy * w + xx) << 2;
                    sum_r += src[si] as f64;
                    sum_g += src[si + 1] as f64;
                    sum_b += src[si + 2] as f64;
                    cnt += 1;
                }
            }
            if cnt == 0 {
                continue;
            }
            sum_r /= cnt as f64;
            sum_g /= cnt as f64;
            sum_b /= cnt as f64;
            let lum = clamp01((0.299 * sum_r + 0.587 * sum_g + 0.114 * sum_b) / 255.0);
            let gain = 1.0 + 0.45 * lum;

            let h_raw = ((0x1656_67b1u32.wrapping_mul(c as u32))
                ^ (0x27d4_eb2fu32.wrapping_mul(r as u32))
                ^ (0x85eb_ca77u32.wrapping_mul(seed)))
                % 10000;
            let mul = 1.0 + (h_raw as f64 / 10000.0 - 0.5) * 2.0 * (0.5 * (1.0 - uniformity));

            let mr = clamp_byte(sum_r * gain * mul) as f64;
            let mg = clamp_byte(sum_g * gain * mul) as f64;
            let mb = clamp_byte(sum_b * gain * mul) as f64;
            let hi_mix = 0.3 + 0.45 * lum;
            let hr = (mr + (255.0 - mr) * hi_mix).min(255.0);
            let hg = (mg + (255.0 - mg) * hi_mix).min(255.0);
            let hb = (mb + (255.0 - mb) * hi_mix).min(255.0);
            let dr = 0.6 * mr;
            let dg = 0.6 * mg;
            let db = 0.6 * mb;

            let x0 = c * cell + pad;
            let y0 = r * cell + pad;
            let x1 = (x0 + tile_w).min(w);
            let y1 = (y0 + tile_h).min(h);
            for py in y0..y1 {
                let ty = if tile_h > 1 { (py - y0) as f64 / (tile_h - 1) as f64 } else { 0.0 };
                let (fr, fg, fb) = if ty < 0.18 {
                    let t = ty / 0.18;
                    (hr + (mr - hr) * t, hg + (mg - hg) * t, hb + (mb - hb) * t)
                } else {
                    let t = (ty - 0.18) / 0.82;
                    (mr + (dr - mr) * t, mg + (dg - mg) * t, mb + (db - mb) * t)
                };
                for px in x0..x1 {
                    let idx = (py * w + px) << 2;
                    dst[idx] = clamp_byte(fr);
                    dst[idx + 1] = clamp_byte(fg);
                    dst[idx + 2] = clamp_byte(fb);
                }
            }

            if lum > 0.45 {
                let lip_a = clamp01((lum - 0.45) * 1.4);
                fill_rect_rgb(dst, w, h, x0 as f64, y0 as f64, x1 as f64, (y0 + 1) as f64, 255.0, 255.0, 255.0, lip_a);
            }
            if glare_amt > 0.0 && lum > 0.55 {
                let g_rad = 1.6 * tile_w as f64;
                let gx = x0 as f64 + tile_w as f64 * 0.5;
                let gy = y0 as f64 + tile_h as f64 * 0.5;
                let peak = 0.55 * glare_amt * ((lum - 0.55) / 0.45).min(1.0);
                let py0 = ((gy - g_rad.ceil()).max(0.0)) as usize;
                let py1 = ((gy + g_rad.ceil()).ceil().min(h as f64)) as usize;
                let px0 = ((gx - g_rad.ceil()).max(0.0)) as usize;
                let px1 = ((gx + g_rad.ceil()).ceil().min(w as f64)) as usize;
                for py in py0..py1 {
                    for px in px0..px1 {
                        let d = (px as f64 + 0.5 - gx).hypot(py as f64 + 0.5 - gy) / g_rad;
                        if d >= 1.0 {
                            continue;
                        }
                        let add = if d < 0.5 {
                            mix(peak, peak * 0.35, d / 0.5)
                        } else {
                            mix(peak * 0.35, 0.0, (d - 0.5) / 0.5)
                        } * 255.0;
                        let idx = (py * w + px) << 2;
                        dst[idx] = clamp_byte(dst[idx] as f64 + add);
                        dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + add);
                        dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + add);
                    }
                }
            }
        }
    }

    if dot_grid > 0.0 {
        let r_dot = (0.11 * cell as f64).max(0.75) * 2.6;
        let rad_ceil = r_dot.ceil();
        for r in 0..rows {
            let cy = r as f64 * cell as f64 + cell as f64 * 0.5;
            for c in 0..cols {
                let cx = c as f64 * cell as f64 + cell as f64 * 0.5;
                let py0 = ((cy - rad_ceil).max(0.0)) as usize;
                let py1 = ((cy + rad_ceil).ceil().min(h as f64)) as usize;
                let px0 = ((cx - rad_ceil).max(0.0)) as usize;
                let px1 = ((cx + rad_ceil).ceil().min(w as f64)) as usize;
                for py in py0..py1 {
                    for px in px0..px1 {
                        let d = (px as f64 + 0.5 - cx).hypot(py as f64 + 0.5 - cy) / r_dot;
                        if d >= 1.0 {
                            continue;
                        }
                        let k = if d < 0.34 {
                            1.0
                        } else if d < 0.46 {
                            0.3
                        } else {
                            0.3 * (1.0 - (d - 0.46) / 0.54)
                        } * 0.6 * dot_grid;
                        let idx = (py * w + px) << 2;
                        dst[idx] = clamp_byte(dst[idx] as f64 + (255.0 - dst[idx] as f64) * k);
                        dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + (255.0 - dst[idx + 1] as f64) * k);
                        dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + (255.0 - dst[idx + 2] as f64) * k);
                    }
                }
            }
        }
    }
}

fn draw_grid_shape(
    dst: &mut [u8],
    w: usize,
    h: usize,
    cx: f64,
    cy: f64,
    size: f64,
    sx: f64,
    sy: f64,
    kind: &str,
    r: f64,
    g: f64,
    b: f64,
) {
    let half = size * 0.5;
    let rx = half * sx;
    let ry = half * sy;
    let mut ngon = |n: usize, rad_o: f64, rad_i: f64, off_a: f64| {
        let mut pts = Vec::with_capacity(n * 2);
        for i in 0..n {
            let a = off_a + (i as f64 / n as f64) * TAU;
            let rad = if rad_i > 0.0 && i % 2 == 1 { rad_i } else { rad_o };
            pts.push(cx + a.cos() * rad * sx);
            pts.push(cy + a.sin() * rad * sy);
        }
        fill_polygon_even_odd(dst, w, h, &pts, r, g, b, 1.0);
    };

    match kind {
        "rect" => fill_rect_rgb(dst, w, h, cx - rx, cy - size * 0.33 * sy, cx + rx, cy + size * 0.33 * sy, r, g, b, 1.0),
        "rectV" => fill_rect_rgb(dst, w, h, cx - size * 0.33 * sx, cy - ry, cx + size * 0.33 * sx, cy + ry, r, g, b, 1.0),
        "rectH" => fill_rect_rgb(dst, w, h, cx - rx, cy - half * 0.5 * sy, cx + rx, cy + half * 0.5 * sy, r, g, b, 1.0),
        "circle" => fill_circle_aa(dst, w, h, cx, cy, rx.min(ry), r, g, b, 1.0),
        "concentric" => {
            let rr = rx.min(ry);
            fill_ring_aa(dst, w, h, cx, cy, rr, 0.7 * rr, r, g, b, 1.0);
            fill_circle_aa(dst, w, h, cx, cy, 0.36 * rr, r, g, b, 1.0);
        }
        "triangle" => {
            let th = (size * 3.0f64.sqrt()) / 2.0;
            fill_polygon_even_odd(
                dst, w, h,
                &[cx, cy - ((2.0 * th) / 3.0) * sy, cx + rx, cy + (th / 3.0) * sy, cx - rx, cy + (th / 3.0) * sy],
                r, g, b, 1.0,
            );
        }
        "diamond" => fill_polygon_even_odd(dst, w, h, &[cx, cy - ry, cx + rx, cy, cx, cy + ry, cx - rx, cy], r, g, b, 1.0),
        "hexagon" => ngon(6, half, -1.0, -PI * 0.5),
        "octagon" => ngon(8, half, -1.0, -PI / 8.0),
        "star" => ngon(10, half, size / 4.5, -PI * 0.5),
        "gear" => {
            ngon(16, half, 0.36 * size, 0.0);
            fill_circle_aa(dst, w, h, cx, cy, 0.13 * rx.min(ry) * 2.0, 0.0, 0.0, 0.0, 1.0);
        }
        "shuriken" => ngon(8, half, 0.18 * size, -PI * 0.5),
        "cross" => {
            let t = size / 6.0;
            let hx = t * sx;
            let hy = t * sy;
            fill_polygon_even_odd(
                dst, w, h,
                &[
                    cx - hx, cy - ry, cx + hx, cy - ry, cx + hx, cy - hy, cx + rx, cy - hy,
                    cx + rx, cy + hy, cx + hx, cy + hy, cx + hx, cy + ry, cx - hx, cy + ry,
                    cx - hx, cy + hy, cx - rx, cy + hy, cx - rx, cy - hy, cx - hx, cy - hy,
                ],
                r, g, b, 1.0,
            );
        }
        "chevron" => {
            let m = 0.3 * size;
            fill_polygon_even_odd(
                dst, w, h,
                &[
                    cx - rx, cy - ry, cx + (-half + m) * sx, cy - ry, cx, cy,
                    cx + (-half + m) * sx, cy + ry, cx - rx, cy + ry, cx + (-half + 0.7 * m) * sx, cy,
                ],
                r, g, b, 1.0,
            );
            fill_polygon_even_odd(
                dst, w, h,
                &[
                    cx + (half - m) * sx, cy - ry, cx + rx, cy - ry, cx + (half - 0.3 * m) * sx, cy,
                    cx + rx, cy + ry, cx + (half - m) * sx, cy + ry, cx + 0.3 * m * sx, cy,
                ],
                r, g, b, 1.0,
            );
        }
        "trapezoid" => {
            let tw = 0.25 * size * sx;
            let bw = 0.425 * size * sx;
            let hh = 0.25 * size * sy;
            fill_polygon_even_odd(dst, w, h, &[cx - tw, cy - hh, cx + tw, cy - hh, cx + bw, cy + hh, cx - bw, cy + hh], r, g, b, 1.0);
        }
        "lightning" => {
            let rw = 0.35 * size * sx;
            fill_polygon_even_odd(
                dst, w, h,
                &[
                    cx + 0.2 * rw, cy - ry, cx - rw, cy - 0.05 * ry, cx - 0.1 * rw, cy - 0.05 * ry,
                    cx - 0.4 * rw, cy + ry, cx + rw, cy + 0.05 * ry, cx + 0.1 * rw, cy + 0.05 * ry,
                ],
                r, g, b, 1.0,
            );
        }
        "diagonal" => {
            let d = 0.22 * size;
            fill_polygon_even_odd(
                dst, w, h,
                &[
                    cx - rx, cy + (half - d) * sy, cx + (half - d) * sx, cy - ry,
                    cx + rx, cy + (-half + d) * sy, cx + (-half + d) * sx, cy + ry,
                ],
                r, g, b, 1.0,
            );
        }
        "spiral" => {
            let mr = rx.min(ry) - 1.0;
            for i in 0..24 {
                let f = i as f64 / 24.0;
                let a = f * PI * 4.8;
                fill_circle_aa(dst, w, h, cx + a.cos() * f * mr, cy + a.sin() * f * mr, 0.8 + (1.0 - f) * 1.4, r, g, b, 1.0);
            }
        }
        "flower" => ngon(12, half * 0.96, half * 0.36, 0.0),
        "leaf" => {
            let mut pts = Vec::with_capacity(24);
            for i in 0..12 {
                let a = (i as f64 / 12.0) * TAU;
                let lx = a.sin() * (a * 0.5).sin().abs().powf(0.35) * 0.55 * rx;
                let ly = -a.cos() * ry;
                pts.push(cx + lx);
                pts.push(cy + ly);
            }
            fill_polygon_even_odd(dst, w, h, &pts, r, g, b, 1.0);
        }
        "pacman" => {
            let rr = rx.min(ry);
            let mut pts = vec![cx, cy];
            let gap_a = PI / 3.4;
            for i in 0..=14 {
                let a = gap_a + ((TAU - 2.0 * gap_a) * i as f64) / 14.0;
                pts.push(cx + a.cos() * rr);
                pts.push(cy + a.sin() * rr);
            }
            fill_polygon_even_odd(dst, w, h, &pts, r, g, b, 1.0);
        }
        _ => fill_rect_rgb(dst, w, h, cx - rx, cy - ry, cx + rx, cy + ry, r, g, b, 1.0),
    }
}

pub fn apply_shapes_grid(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    const SHAPE_PALETTE: [[f64; 3]; 8] = [
        [255.0, 215.0, 0.0], [255.0, 122.0, 89.0], [255.0, 59.0, 105.0], [168.0, 85.0, 247.0],
        [59.0, 130.0, 246.0], [34.0, 197.0, 94.0], [6.0, 182.0, 212.0], [255.0, 255.0, 255.0],
    ];
    const ALL_SHAPE_KINDS: [&str; 22] = [
        "square", "rect", "rectV", "rectH", "circle", "triangle", "diamond", "hexagon",
        "octagon", "star", "cross", "chevron", "trapezoid", "concentric", "gear",
        "flower", "shuriken", "lightning", "diagonal", "spiral", "leaf", "pacman",
    ];
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell = (eff.f64_param("cellSize", 12.0).round() as usize).max(4);
    let cols = (w / cell).max(1);
    let rows = (h / cell).max(1);
    let mod_mode = eff.str_param("modifier", "halftone");
    let color_mode = eff.str_param("colorMode", "source");
    let cov = clamp01(eff.f64_param("coverage", 85.0) / 100.0);
    let kind = eff.str_param("kind", "circle");

    let mut lum = vec![0.0f64; cols * rows];
    let mut col_rgb = vec![[0.0f64; 3]; cols * rows];
    for r in 0..rows {
        for c in 0..cols {
            let (mut sr, mut sg, mut sb, mut cnt) = (0.0, 0.0, 0.0, 0usize);
            let x_end = ((c + 1) * cell).min(w);
            let y_end = ((r + 1) * cell).min(h);
            let mut py = r * cell;
            while py < y_end {
                let mut px = c * cell;
                while px < x_end {
                    let i = (py * w + px) << 2;
                    sr += src[i] as f64;
                    sg += src[i + 1] as f64;
                    sb += src[i + 2] as f64;
                    cnt += 1;
                    px += 2;
                }
                py += 2;
            }
            if cnt == 0 {
                continue;
            }
            sr /= cnt as f64;
            sg /= cnt as f64;
            sb /= cnt as f64;
            let ci = r * cols + c;
            lum[ci] = clamp01((0.299 * sr + 0.587 * sg + 0.114 * sb) / 255.0);
            col_rgb[ci] = [sr as u8 as f64, sg as u8 as f64, sb as u8 as f64];
        }
    }

    if mod_mode == "posterize" {
        for l in &mut lum {
            *l = (*l * 3.0).round() / 3.0;
        }
    } else if mod_mode == "edgeDetect" {
        let mut out_l = vec![0.0f64; lum.len()];
        for r in 1..rows.saturating_sub(1) {
            for c in 1..cols.saturating_sub(1) {
                let i = r * cols + c;
                let gx = -lum[i - cols - 1] - 2.0 * lum[i - 1] - lum[i + cols - 1]
                    + lum[i - cols + 1] + 2.0 * lum[i + 1] + lum[i + cols + 1];
                let gy = -lum[i - cols - 1] - 2.0 * lum[i - cols] - lum[i - cols + 1]
                    + lum[i + cols - 1] + 2.0 * lum[i + cols] + lum[i + cols + 1];
                out_l[i] = gx.hypot(gy).min(1.0);
            }
        }
        lum = out_l;
    }

    for i in 0..(w * h) {
        let idx = i << 2;
        dst[idx] = 0;
        dst[idx + 1] = 0;
        dst[idx + 2] = 0;
    }

    for r in 0..rows {
        for c in 0..cols {
            if mod_mode == "checkerboard" && ((c + r) & 1) == 0 {
                continue;
            }
            let ci = r * cols + c;
            let b_val = lum[ci];
            if b_val < 1.0 - cov {
                continue;
            }
            let k = if kind == "everything" {
                ALL_SHAPE_KINDS[(17 * c + 31 * r) % ALL_SHAPE_KINDS.len()]
            } else {
                kind
            };
            let mut sz = cell as f64;
            let mut sx = 1.0;
            let mut sy = 1.0;
            if mod_mode == "halftone" {
                sz = cell as f64 * (0.15 + 1.05 * b_val);
            } else if mod_mode == "stretchV" {
                sy = 0.5 + 1.6 * b_val;
            } else if mod_mode == "stretchH" {
                sx = 0.5 + 1.6 * b_val;
            }
            if sz < 0.5 {
                continue;
            }
            let (rr, gg, bb) = if color_mode == "source" {
                (col_rgb[ci][0], col_rgb[ci][1], col_rgb[ci][2])
            } else if color_mode == "palette" {
                let p = SHAPE_PALETTE[((b_val * SHAPE_PALETTE.len() as f64) as usize).min(SHAPE_PALETTE.len() - 1)];
                (p[0], p[1], p[2])
            } else {
                (255.0, 255.0, 255.0)
            };
            draw_grid_shape(
                dst, w, h,
                c as f64 * cell as f64 + cell as f64 * 0.5,
                r as f64 * cell as f64 + cell as f64 * 0.5,
                sz, sx, sy, k, rr, gg, bb,
            );
        }
    }
}

pub fn apply_reduce_noise(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let amt = clamp01(eff.f64_param("amount", 60.0) / 100.0);
    if amt <= 0.0 || w < 3 || h < 3 {
        return;
    }
    let rad = (eff.f64_param("radius", 1.0).round() as usize).clamp(1, 2);
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();

    if rad == 1 {
        let stride = w * 4;
        let mut col_min = vec![0i32; stride];
        let mut col_mid = vec![0i32; stride];
        let mut col_max = vec![0i32; stride];
        for y in 0..h {
            let y_prev = y.saturating_sub(1) * stride;
            let y_curr = y * stride;
            let y_next = (y + 1).min(h - 1) * stride;
            for i in 0..stride {
                if (i & 3) == 3 {
                    continue;
                }
                let a = src[y_prev + i] as i32;
                let b = src[y_curr + i] as i32;
                let c = src[y_next + i] as i32;
                let lo = a.min(b);
                let hi = a.max(b);
                col_mid[i] = c.clamp(lo, hi);
                col_min[i] = c.min(lo);
                col_max[i] = c.max(hi);
            }
            for ch in 0..3 {
                let mut lo0 = col_min[ch];
                let mut lo1 = lo0;
                let mut mid0 = col_mid[ch];
                let mut mid1 = mid0;
                let mut hi0 = col_max[ch];
                let mut hi1 = hi0;
                for x in 0..w {
                    let nxt = (if x + 1 < w { x + 1 } else { w - 1 }) * 4 + ch;
                    let n_lo = col_min[nxt];
                    let n_mid = col_mid[nxt];
                    let n_hi = col_max[nxt];
                    let max_of_min = lo0.max(lo1).max(n_lo);
                    let min_of_max = hi0.min(hi1).min(n_hi);
                    let m_lo = mid0.min(mid1);
                    let m_hi = mid0.max(mid1);
                    let mid_of_mid = n_mid.clamp(m_lo, m_hi);
                    let a = max_of_min.min(mid_of_mid);
                    let b = max_of_min.max(mid_of_mid);
                    let median = min_of_max.clamp(a, b) as f64;
                    let out_i = y_curr + x * 4 + ch;
                    let orig = src[out_i] as f64;
                    dst[out_i] = clamp_byte(orig + (median - orig) * amt);
                    lo0 = lo1; lo1 = n_lo;
                    mid0 = mid1; mid1 = n_mid;
                    hi0 = hi1; hi1 = n_hi;
                }
            }
        }
        return;
    }

    let need = ((2 * rad + 1) * (2 * rad + 1) >> 1) + 1;
    let mut hist = [0u32; 256];
    let ri = rad as isize;
    for ch in 0..3 {
        for y in 0..h {
            hist.fill(0);
            for dy in -ri..=ri {
                let yy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
                for dx in -ri..=ri {
                    let xx = dx.max(0) as usize;
                    hist[src[(yy * w + xx) * 4 + ch] as usize] += 1;
                }
            }
            let mut med = 0usize;
            let mut less = 0u32;
            let mut cum = 0u32;
            for b in 0..256 {
                cum += hist[b];
                if cum as usize >= need {
                    med = b;
                    less = cum - hist[b];
                    break;
                }
            }
            let f0 = (y * w) * 4 + ch;
            dst[f0] = clamp_byte(src[f0] as f64 + (med as f64 - src[f0] as f64) * amt);

            for x in 1..w {
                let x_rem = (x as isize - ri - 1).max(0) as usize;
                let x_add = (x + rad).min(w - 1);
                for dy in -ri..=ri {
                    let yy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
                    let r_val = src[(yy * w + x_rem) * 4 + ch] as usize;
                    hist[r_val] -= 1;
                    if r_val < med {
                        less -= 1;
                    }
                    let a_val = src[(yy * w + x_add) * 4 + ch] as usize;
                    hist[a_val] += 1;
                    if a_val < med {
                        less += 1;
                    }
                }
                while (less + hist[med]) as usize <= need - 1 {
                    less += hist[med];
                    med += 1;
                }
                while (less as usize) >= need {
                    med -= 1;
                    less -= hist[med];
                }
                let f = (y * w + x) * 4 + ch;
                dst[f] = clamp_byte(src[f] as f64 + (med as f64 - src[f] as f64) * amt);
            }
        }
    }
}

// ============================================================================
// Batch 5E-2: Surface, Shader Material & Analytical Effects (10 Effects)
// ============================================================================

#[inline]
fn snoise_mod289(x: f64) -> f64 {
    x - (x * (1.0 / 289.0)).floor() * 289.0
}

#[inline]
fn snoise_permute(x: f64) -> f64 {
    snoise_mod289((x * 34.0 + 1.0) * x)
}

#[inline]
fn snoise_taylor_inv_sqrt(r: f64) -> f64 {
    1.79284291400159 - 0.85373472095314 * r
}

fn snoise3(vx: f64, vy: f64, vz: f64) -> f64 {
    let c1 = 1.0 / 6.0;
    let c2 = 1.0 / 3.0;
    let s = (vx + vy + vz) * c2;
    let ix = (vx + s).floor();
    let iy = (vy + s).floor();
    let iz = (vz + s).floor();
    let t = (ix + iy + iz) * c1;
    let x0x = vx - ix + t;
    let x0y = vy - iy + t;
    let x0z = vz - iz + t;

    let gx: f64 = if x0y <= x0x { 1.0 } else { 0.0 };
    let gy: f64 = if x0z <= x0y { 1.0 } else { 0.0 };
    let gz: f64 = if x0x <= x0z { 1.0 } else { 0.0 };
    let lx = 1.0 - gx;
    let ly = 1.0 - gy;
    let lz = 1.0 - gz;

    let i1x = gx.min(lz);
    let i1y = gy.min(lx);
    let i1z = gz.min(ly);
    let i2x = gx.max(lz);
    let i2y = gy.max(lx);
    let i2z = gz.max(ly);

    let x1x = x0x - i1x + c1;
    let x1y = x0y - i1y + c1;
    let x1z = x0z - i1z + c1;
    let x2x = x0x - i2x + c2;
    let x2y = x0y - i2y + c2;
    let x2z = x0z - i2z + c2;
    let x3x = x0x - 1.0 + 3.0 * c1;
    let x3y = x0y - 1.0 + 3.0 * c1;
    let x3z = x0z - 1.0 + 3.0 * c1;

    let mix0 = snoise_mod289(ix);
    let miy0 = snoise_mod289(iy);
    let miz0 = snoise_mod289(iz);

    let p0z = snoise_permute(miz0);
    let p1z = snoise_permute(miz0 + i1z);
    let p2z = snoise_permute(miz0 + i2z);
    let p3z = snoise_permute(miz0 + 1.0);

    let p0y = snoise_permute(p0z + miy0);
    let p1y = snoise_permute(p1z + miy0 + i1y);
    let p2y = snoise_permute(p2z + miy0 + i2y);
    let p3y = snoise_permute(p3z + miy0 + 1.0);

    let j0 = snoise_permute(p0y + mix0);
    let j1 = snoise_permute(p1y + mix0 + i1x);
    let j2 = snoise_permute(p2y + mix0 + i2x);
    let j3 = snoise_permute(p3y + mix0 + 1.0);

    let ns_x = 2.0 / 7.0;
    let ns_y = 0.5 / 7.0 - 1.0;
    let ns_z = 1.0 / 7.0;
    let ns_z2 = ns_z * ns_z;

    let eval_grad = |jv: f64, xx: f64, yy: f64, zz: f64| -> f64 {
        let j = jv - 49.0 * (jv * ns_z2).floor();
        let x_ = (j * ns_z).floor();
        let y_ = (j - 7.0 * x_).floor();
        let x = x_ * ns_x + ns_y;
        let y = y_ * ns_x + ns_y;
        let h = 1.0 - x.abs() - y.abs();
        let sx = x.floor() * 2.0 + 1.0;
        let sy = y.floor() * 2.0 + 1.0;
        let sh = if h < 0.0 { -1.0 } else { 0.0 };
        let px = x + sx * sh;
        let py = y + sy * sh;
        let pz = h;
        let inv = snoise_taylor_inv_sqrt(px * px + py * py + pz * pz);
        let d2 = (0.6 - (xx * xx + yy * yy + zz * zz)).max(0.0);
        d2 * d2 * d2 * d2 * (px * inv * xx + py * inv * yy + pz * inv * zz)
    };

    42.0 * (eval_grad(j0, x0x, x0y, x0z)
        + eval_grad(j1, x1x, x1y, x1z)
        + eval_grad(j2, x2x, x2y, x2z)
        + eval_grad(j3, x3x, x3y, x3z))
}

// ============================================================================
// 9. Lattice Mesh Graph (glyphforgeMaterial.ts applyLattice)
// ============================================================================
pub fn apply_lattice(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let res_pct = clamp01(eff.f64_param("resolution", 40.0) / 100.0);
    let thresh = clamp01(eff.f64_param("threshold", 60.0) / 100.0);
    let node_pct = clamp01(eff.f64_param("nodeSize", 20.0) / 100.0);
    let wire_pct = clamp01(eff.f64_param("wireThickness", 15.0) / 100.0);
    let wire_alpha = clamp01(eff.f64_param("wireOpacity", 70.0) / 100.0);
    let conn = eff.str_param("connections", "both");
    let color_mode = eff.str_param("colorMode", "source");
    let bloom_amt = clamp01(eff.f64_param("bloom", 50.0) / 100.0);
    let dimming = clamp01(eff.f64_param("dimming", 40.0) / 100.0);
    let bg_blur = eff.f64_param("blur", 0.0).round().max(0.0) as isize;

    let mut step = (40.0 - 36.0 * res_pct).round().max(4.0) as usize;
    while (w / step + 1) * (h / step + 1) > 90_000 {
        step += 1;
    }
    let cols = w / step + 1;
    let rows = h / step + 1;

    if bg_blur > 0 {
        gf_box_blur_rgba(image.as_mut(), w, h, bg_blur);
    }
    let dst = image.as_mut();
    if dimming > 0.0 {
        let dim_k = 1.0 - 0.85 * dimming;
        for i in 0..n {
            let idx = i << 2;
            dst[idx] = clamp_byte(dst[idx] as f64 * dim_k);
            dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 * dim_k);
            dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 * dim_k);
        }
    }

    #[derive(Clone, Copy)]
    struct LatticeNode {
        x: f64,
        y: f64,
        r: f64,
        g: f64,
        b: f64,
        lum: f64,
        active: bool,
    }

    let mut nodes = Vec::with_capacity(cols * rows);
    for gy in 0..rows {
        let py = (gy * step).min(h - 1);
        for gx in 0..cols {
            let px = (gx * step).min(w - 1);
            let si = (py * w + px) << 2;
            let r0 = src[si] as f64;
            let g0 = src[si + 1] as f64;
            let b0 = src[si + 2] as f64;
            let lum = luma255(r0, g0, b0) / 255.0;
            nodes.push(LatticeNode {
                x: (gx * step) as f64,
                y: (gy * step) as f64,
                r: (r0 * 1.35).min(255.0),
                g: (g0 * 1.35).min(255.0),
                b: (b0 * 1.35).min(255.0),
                lum,
                active: lum >= thresh,
            });
        }
    }

    let pick_rgb = |r0: f64, g0: f64, b0: f64| -> [f64; 3] {
        if color_mode == "mono" {
            return [255.0, 255.0, 255.0];
        }
        if color_mode == "vivid" {
            let m = r0.max(g0).max(b0);
            if m > 0.0 {
                let s = 255.0 / m;
                return [(r0 * s).min(255.0), (g0 * s).min(255.0), (b0 * s).min(255.0)];
            }
        }
        [r0, g0, b0]
    };

    let mut wire_buf = vec![0u8; n * 4];
    let line_w = (0.5 + 3.0 * wire_pct).max(0.5);

    let do_ortho = conn == "ortho" || conn == "both";
    let do_diag = conn == "diag" || conn == "both";
    for gy in 0..rows {
        for gx in 0..cols {
            let a = nodes[gy * cols + gx];
            if !a.active {
                continue;
            }
            if do_ortho {
                if gx < cols - 1 {
                    let b = nodes[gy * cols + gx + 1];
                    if b.active {
                        let [cr, cg, cb] = pick_rgb((a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5);
                        super::raster::draw_capsule_line(&mut wire_buf, w, h, a.x, a.y, b.x, b.y, line_w, cr, cg, cb, wire_alpha);
                    }
                }
                if gy < rows - 1 {
                    let b = nodes[(gy + 1) * cols + gx];
                    if b.active {
                        let [cr, cg, cb] = pick_rgb((a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5);
                        super::raster::draw_capsule_line(&mut wire_buf, w, h, a.x, a.y, b.x, b.y, line_w, cr, cg, cb, wire_alpha);
                    }
                }
            }
            if do_diag {
                if gx < cols - 1 && gy < rows - 1 {
                    let b = nodes[(gy + 1) * cols + gx + 1];
                    if b.active {
                        let [cr, cg, cb] = pick_rgb((a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5);
                        super::raster::draw_capsule_line(&mut wire_buf, w, h, a.x, a.y, b.x, b.y, line_w, cr, cg, cb, wire_alpha);
                    }
                }
                if gx > 0 && gy < rows - 1 {
                    let b = nodes[(gy + 1) * cols + gx - 1];
                    if b.active {
                        let [cr, cg, cb] = pick_rgb((a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5);
                        super::raster::draw_capsule_line(&mut wire_buf, w, h, a.x, a.y, b.x, b.y, line_w, cr, cg, cb, wire_alpha);
                    }
                }
            }
        }
    }

    if node_pct > 0.0 {
        let base_rad = (0.5 + 4.0 * node_pct).max(0.5);
        for nd in &nodes {
            if !nd.active {
                continue;
            }
            let [cr, cg, cb] = pick_rgb(nd.r, nd.g, nd.b);
            super::raster::fill_circle_aa(&mut wire_buf, w, h, nd.x, nd.y, base_rad * (0.5 + 0.5 * nd.lum), cr, cg, cb, 1.0);
        }
    }

    if bloom_amt > 0.0 {
        let mut bloom_buf = wire_buf.clone();
        gf_box_blur_rgba(&mut bloom_buf, w, h, (6.0 * bloom_amt).round().max(1.0) as isize);
        let b_alpha = (0.4 + 0.6 * bloom_amt).min(1.0);
        for i in 0..n {
            let idx = i << 2;
            dst[idx] = clamp_byte(dst[idx] as f64 + bloom_buf[idx] as f64 * b_alpha + wire_buf[idx] as f64);
            dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + bloom_buf[idx + 1] as f64 * b_alpha + wire_buf[idx + 1] as f64);
            dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + bloom_buf[idx + 2] as f64 * b_alpha + wire_buf[idx + 2] as f64);
        }
    } else {
        for i in 0..n {
            let idx = i << 2;
            dst[idx] = clamp_byte(dst[idx] as f64 + wire_buf[idx] as f64);
            dst[idx + 1] = clamp_byte(dst[idx + 1] as f64 + wire_buf[idx + 1] as f64);
            dst[idx + 2] = clamp_byte(dst[idx + 2] as f64 + wire_buf[idx + 2] as f64);
        }
    }
}

// ============================================================================
// 10. Liquid Marbling (glyphforgeMaterial.ts applyMarble)
// ============================================================================
pub fn apply_marble(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let turb = clamp01(eff.f64_param("turbulence", 50.0) / 100.0);
    let visc = clamp01(eff.f64_param("viscosity", 40.0) / 100.0);
    let det = clamp01(eff.f64_param("detail", 60.0) / 100.0);
    let theme = eff.str_param("theme", "source");
    let theme_id = match theme {
        "monochrome" => 1,
        "oilspill" => 2,
        "goldvein" => 3,
        _ => 0,
    };

    let init_scale = mix(1.0, 10.0, visc);
    let init_amp = mix(0.0, 0.5, turb);
    let iters = (mix(1.0, 6.0, det).round() as usize).clamp(1, 6);
    let fold_blend = mix(0.1, 1.0, turb);
    let wf = w as f64;
    let hf = h as f64;

    for y in 0..h {
        let uvy = 1.0 - (y as f64 + 0.5) / hf;
        for x in 0..w {
            let uvx = (x as f64 + 0.5) / wf;
            let mut qx = uvx;
            let mut qy = uvy;
            let mut scale = init_scale;
            let mut amp = init_amp;

            for i in 0..iters {
                let nx = snoise3(qx * scale, qy * scale, 0.0);
                let ny = snoise3((qx + 5.2) * scale, (qy + 1.3) * scale, 10.0);
                let a = (i as f64) * 0.5;
                let ca = a.cos();
                let sa = a.sin();
                let ox = (nx * ca + ny * sa) * amp;
                let oy = (-nx * sa + ny * ca) * amp;
                qx += ox;
                qy += oy;
                scale *= 2.0;
                amp *= 0.5;
            }

            let fx = mix(uvx, qx, fold_blend);
            let fy = mix(uvy, qy, fold_blend);
            let s = gf_sample_gl_uv(&src, w, h, clamp01(fx), clamp01(fy));
            let mut cr = s[0] / 255.0;
            let mut cg = s[1] / 255.0;
            let mut cb = s[2] / 255.0;
            let lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

            if theme_id == 1 {
                cr = lum;
                cg = lum;
                cb = lum;
            } else if theme_id == 2 {
                let o_r = smoothstep(0.1, 0.9, 0.5 + 0.5 * (TAU * (lum + 0.0)).cos());
                let o_g = smoothstep(0.1, 0.9, 0.5 + 0.5 * (TAU * (lum + 0.33)).cos());
                let o_b = smoothstep(0.1, 0.9, 0.5 + 0.5 * (TAU * (lum + 0.67)).cos());
                let spec = (1.0 - snoise3(qx * 10.0, qy * 10.0, 0.0).abs()).powi(8) * 0.5;
                cr = mix(cr, o_r * 1.5, 0.8) + 0.8 * spec;
                cg = mix(cg, o_g * 1.5, 0.8) + 0.9 * spec;
                cb = mix(cb, o_b * 1.5, 0.8) + 1.0 * spec;
            } else if theme_id == 3 {
                let fold = snoise3(qx * 5.0, qy * 5.0, 0.0).abs();
                let vein = smoothstep(0.05, 0.0, fold);
                let hi = smoothstep(0.5, 1.0, lum) * 2.0;
                let b_r = mix(0.05, 0.2, lum);
                let b_g = mix(0.05, 0.2, lum);
                let b_b = mix(0.08, 0.25, lum);
                cr = mix(b_r, 1.0 + hi, vein);
                cg = mix(b_g, 0.8 + 0.9 * hi, vein);
                cb = mix(b_b, 0.3 + 0.7 * hi, vein);
            }

            let d = (uvx - 0.5).hypot(uvy - 0.5) / 0.70710678;
            let vig = 1.0 - 0.12 * smoothstep(0.55, 1.0, d);
            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(cr * vig * 255.0);
            dst[idx + 1] = clamp_byte(cg * vig * 255.0);
            dst[idx + 2] = clamp_byte(cb * vig * 255.0);
        }
    }
}

// ============================================================================
// 11. Crystal Prism (glyphforgeMaterial.ts applyPrism)
// ============================================================================
pub fn apply_prism(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let facets = clamp01(eff.f64_param("facets", 15.0) / 100.0);
    let refract = clamp01(eff.f64_param("refraction", 60.0) / 100.0);
    let disp_amt = clamp01(eff.f64_param("dispersion", 70.0) / 100.0);
    let frost = clamp01(eff.f64_param("frost", 30.0) / 100.0);
    let theme = eff.str_param("theme", "clear");
    let theme_id = match theme {
        "iridescent" => 1,
        "jewel" => 2,
        _ => 0,
    };

    let scale = if facets < 0.5 {
        mix(2.0, 20.0, facets * 2.0)
    } else {
        mix(20.0, 35.0, (facets - 0.5) * 2.0)
    };
    let wf = w as f64;
    let hf = h as f64;
    let aspect = wf / hf;
    let frost_thresh = mix(0.01, 0.15, frost);
    let blur_rad = 0.02 * frost;

    let voronoi = |px: f64, py: f64| -> [f64; 4] {
        let nx = px.floor();
        let ny = py.floor();
        let fx = px - nx;
        let fy = py - ny;
        let mut md = 8.0;
        let mut mr_x = 0.0;
        let mut mr_y = 0.0;
        let mut mg_x = 0.0;
        let mut mg_y = 0.0;

        for j in -1..=1 {
            for i in -1..=1 {
                let fi = i as f64;
                let fj = j as f64;
                let o = gf_hash22(nx + fi, ny + fj);
                let rx = fi + o[0] - fx;
                let ry = fj + o[1] - fy;
                let d = rx * rx + ry * ry;
                if d < md {
                    md = d;
                    mr_x = rx;
                    mr_y = ry;
                    mg_x = fi;
                    mg_y = fj;
                }
            }
        }

        md = 8.0;
        for j in -2..=2 {
            for i in -2..=2 {
                let gi = mg_x + i as f64;
                let gj = mg_y + j as f64;
                let o = gf_hash22(nx + gi, ny + gj);
                let rx = gi + o[0] - fx;
                let ry = gj + o[1] - fy;
                let dx = mr_x - rx;
                let dy = mr_y - ry;
                if dx * dx + dy * dy > 1e-5 {
                    let nd = (rx - mr_x).hypot(ry - mr_y);
                    let half_x = 0.5 * (mr_x + rx);
                    let half_y = 0.5 * (mr_y + ry);
                    md = md.min((half_x * (rx - mr_x) + half_y * (ry - mr_y)) / nd);
                }
            }
        }
        let cid = gf_hash22(nx + mg_x, ny + mg_y)[0];
        [md, mr_x, mr_y, cid]
    };

    let blur_offsets = [[blur_rad, 0.0], [-blur_rad, 0.0], [0.0, blur_rad], [0.0, -blur_rad]];

    for y in 0..h {
        let uv_y = 1.0 - (y as f64 + 0.5) / hf;
        for x in 0..w {
            let uv_x = (x as f64 + 0.5) / wf;
            let [edge_dist, to_cx, to_cy, cell_id] = voronoi(uv_x * aspect * scale, uv_y * scale);
            let ang = cell_id * 6.2831;
            let ca = ang.cos();
            let sa = ang.sin();

            let s_x = ca * -to_cx + sa * -to_cy;
            let s_y = -sa * -to_cx + ca * -to_cy;
            let ref_x = s_x * 0.1 * refract;
            let ref_y = s_y * 0.1 * refract;
            let s_len = s_x.hypot(s_y).max(1e-4);
            let d_x = (s_x / s_len) * disp_amt * 0.025;
            let d_y = (s_y / s_len) * disp_amt * 0.025;

            let mut cr = gf_sample_gl_uv(&src, w, h, clamp01(uv_x + ref_x + d_x), clamp01(uv_y + ref_y + d_y))[0] / 255.0;
            let mut cg = gf_sample_gl_uv(&src, w, h, clamp01(uv_x + ref_x), clamp01(uv_y + ref_y))[1] / 255.0;
            let mut cb = gf_sample_gl_uv(&src, w, h, clamp01(uv_x + ref_x - d_x), clamp01(uv_y + ref_y - d_y))[2] / 255.0;

            let edge_mask = 1.0 - smoothstep(0.0, frost_thresh, edge_dist);
            if edge_mask > 0.0 {
                let mut fr = 0.0;
                let mut fg = 0.0;
                let mut fb = 0.0;
                for [ox, oy] in blur_offsets {
                    let s = gf_sample_gl_uv(&src, w, h, clamp01(uv_x + ox), clamp01(uv_y + oy));
                    fr += s[0];
                    fg += s[1];
                    fb += s[2];
                }
                let inv_1020 = 1.0 / 1020.0;
                cr = mix(cr, fr * inv_1020 + 0.1, edge_mask);
                cg = mix(cg, fg * inv_1020 + 0.1, edge_mask);
                cb = mix(cb, fb * inv_1020 + 0.1, edge_mask);
            }

            let n_len_raw = (ref_x * ref_x + ref_y * ref_y + 0.25).sqrt();
            let n_len = if n_len_raw == 0.0 { 1.0 } else { n_len_raw };
            let l_len = (0.25_f64 + 0.25 + 1.0).sqrt();
            let ndl = ((ref_x * 0.5 + ref_y * 0.5 + 0.5) / (n_len * l_len)).max(0.0);
            let spec = ndl.powi(32);

            if theme_id == 1 {
                let rb0 = 0.5 + 0.5 * (6.2831 * (cell_id + 0.0)).cos();
                let rb1 = 0.5 + 0.5 * (6.2831 * (cell_id + 0.33)).cos();
                let rb2 = 0.5 + 0.5 * (6.2831 * (cell_id + 0.67)).cos();
                cr = mix(cr, cr * rb0 * 2.0, 0.5) + spec * rb0;
                cg = mix(cg, cg * rb1 * 2.0, 0.5) + spec * rb1;
                cb = mix(cb, cb * rb2 * 2.0, 0.5) + spec * rb2;
            } else if theme_id == 2 {
                let j = if cell_id > 0.5 { [0.9, 0.1, 0.3] } else { [0.1, 0.8, 0.4] };
                cr = cr * j[0] * 1.5 + spec;
                cg = cg * j[1] * 1.5 + spec;
                cb = cb * j[2] * 1.5 + spec;
            } else {
                cr += spec * 0.8;
                cg += spec * 0.8;
                cb += spec * 0.8;
            }

            let crack = smoothstep(0.0, 0.02, edge_dist);
            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(cr * crack * 255.0);
            dst[idx + 1] = clamp_byte(cg * crack * 255.0);
            dst[idx + 2] = clamp_byte(cb * crack * 255.0);
        }
    }
}

// ============================================================================
// 12. Retro Stitch Print (glyphforgeMaterial.ts applyRetroStitch)
// ============================================================================
pub fn apply_retro_stitch(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let wf = w as f64;
    let hf = h as f64;
    let max_dim = wf.max(hf);
    let u_weave = clamp01(eff.f64_param("weave", 55.0) / 100.0);
    let u_weave_pitch = ((max_dim / 1000.0) * 4.0).max(2.0);
    let u_half_pitch = ((3.0 + 8.0 * clamp01(eff.f64_param("screenPitch", 45.0) / 100.0)) * (max_dim / 1000.0)).max(2.0);
    let u_reg = (6.0 * clamp01(eff.f64_param("register", 35.0) / 100.0) * (max_dim / 1000.0)) / max_dim;
    let u_ink = 0.55 + 1.15 * clamp01(eff.f64_param("ink", 60.0) / 100.0);
    let u_fade = clamp01(eff.f64_param("fade", 45.0) / 100.0);
    let u_grain = clamp01(eff.f64_param("grain", 40.0) / 100.0);
    let u_vig = clamp01(eff.f64_param("vignette", 45.0) / 100.0);

    let rot_deg = |vx: f64, vy: f64, deg: f64| -> [f64; 2] {
        let a = (deg * PI) / 180.0;
        let s = a.sin();
        let c = a.cos();
        [c * vx + s * vy, -s * vx + c * vy]
    };
    let o_c = rot_deg(u_reg, 0.0, 25.0);
    let o_m = rot_deg(u_reg, 0.0, 145.0);
    let o_y = rot_deg(u_reg, 0.0, 265.0);

    let fade_sample = |u: f64, v: f64| -> [f64; 3] {
        let rgb = gf_sample_gl_uv(&src, w, h, clamp01(u), clamp01(v));
        let c0 = rgb[0] / 255.0;
        let c1 = rgb[1] / 255.0;
        let c2 = rgb[2] / 255.0;
        let l = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
        [
            mix(c0, mix(l, c0, 0.45) * 1.06 + 0.03, u_fade),
            mix(c1, mix(l, c1, 0.45) * 1.0 + 0.03, u_fade),
            mix(c2, mix(l, c2, 0.45) * 0.9 + 0.03, u_fade),
        ]
    };

    let plate = |px: f64, py: f64, ang: f64, ink_amt: f64| -> f64 {
        let [rx, ry] = rot_deg(px, py, ang);
        let d = (fract(rx / u_half_pitch) - 0.5).hypot(fract(ry / u_half_pitch) - 0.5);
        let rad = clamp01(ink_amt).sqrt() * 0.66;
        let aa = 0.08 + 0.004;
        1.0 - smoothstep(rad - aa, rad + aa, d)
    };

    let asp = wf / hf;
    for y in 0..h {
        let uvy = 1.0 - (y as f64 + 0.5) / hf;
        let py = uvy * hf;
        for x in 0..w {
            let uvx = (x as f64 + 0.5) / wf;
            let px = uvx * wf;

            let s_c = fade_sample(uvx + o_c[0], uvy + o_c[1]);
            let s_m = fade_sample(uvx + o_m[0], uvy + o_m[1]);
            let s_y = fade_sample(uvx - o_c[0], uvy - o_c[1]);
            let s_k = fade_sample(uvx + o_y[0], uvy + o_y[1]);

            let ic = clamp01(1.0 - s_c[0]).powf(1.15) * u_ink;
            let im = clamp01(1.0 - s_m[1]).powf(1.15) * u_ink;
            let iy = clamp01(1.0 - s_y[2]).powf(1.15) * u_ink;
            let ik = clamp01((1.0 - s_k[0].max(s_k[1]).max(s_k[2])) * 0.65).powf(1.15) * u_ink;

            let cov_c = plate(px, py, 105.0, ic);
            let cov_m = plate(px, py, 75.0, im);
            let cov_y = plate(px, py, 90.0, iy);
            let cov_k = plate(px, py, 45.0, ik);

            let t_r = mix(1.0, 0.12, cov_c) * mix(1.0, 0.92, cov_m) * mix(1.0, 0.98, cov_y) * mix(1.0, 0.1, cov_k);
            let t_g = mix(1.0, 0.66, cov_c) * mix(1.0, 0.14, cov_m) * mix(1.0, 0.86, cov_y) * mix(1.0, 0.1, cov_k);
            let t_b = mix(1.0, 0.86, cov_c) * mix(1.0, 0.55, cov_m) * mix(1.0, 0.1, cov_y) * mix(1.0, 0.11, cov_k);

            let mut col_r = 0.94 * t_r;
            let mut col_g = 0.915 * t_g;
            let mut col_b = 0.855 * t_b;

            let wpx = px / u_weave_pitch;
            let wpy = py / u_weave_pitch;
            let warp = (fract(wpx) * PI).sin();
            let weft = (fract(wpy) * PI).sin();
            let over = (wpx.floor() as i64 + wpy.floor() as i64).rem_euclid(2) as f64;
            let top = if over > 0.5 { warp } else { weft };
            let bot = if over > 0.5 { weft } else { warp };
            let crown = top * 0.85 + bot * 0.15;
            let gap = smoothstep(0.0, 0.5, warp.min(weft));
            let shade = mix(0.66, 1.12, crown) * mix(0.82, 1.0, gap);
            let w_mul = mix(1.0, shade, u_weave);
            col_r = mix(col_r * w_mul, col_r * w_mul * 1.02, u_weave * 0.5);
            col_g = mix(col_g * w_mul, col_g * w_mul * 0.99, u_weave * 0.5);
            col_b = mix(col_b * w_mul, col_b * w_mul * 0.95, u_weave * 0.5);

            let g = gf_hash21_xy((px / 1.3).floor(), (py / 1.3).floor()) - 0.5;
            col_r += g * u_grain * 0.16;
            col_g += g * u_grain * 0.16;
            col_b += g * u_grain * 0.16;

            let dist = ((uvx - 0.5) * asp).hypot(uvy - 0.5);
            let vig = 1.0 - u_vig * smoothstep(0.35, 1.05, dist);

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(col_r * vig * 255.0);
            dst[idx + 1] = clamp_byte(col_g * vig * 255.0);
            dst[idx + 2] = clamp_byte(col_b * vig * 255.0);
        }
    }
}

// ============================================================================
// 13. Topography Relief (glyphforgeMaterial.ts applyTopography)
// ============================================================================
pub fn apply_topography(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let elev_amt = clamp01(eff.f64_param("elevation", 60.0) / 100.0);
    let density_amt = clamp01(eff.f64_param("density", 45.0) / 100.0);
    let flow_amt = clamp01(eff.f64_param("flow", 30.0) / 100.0);
    let smooth_amt = clamp01(eff.f64_param("smooth", 20.0) / 100.0);
    let theme = eff.str_param("theme", "gold");
    let line_rgb = parse_hex_rgb(eff.str_param("lineColor", "#ffb922"), [255, 185, 34]);
    let cust_r = line_rgb[0] as f64 / 255.0;
    let cust_g = line_rgb[1] as f64 / 255.0;
    let cust_b = line_rgb[2] as f64 / 255.0;

    let lines_scale = mix(8.0, 160.0, density_amt);
    let amp = 2.4 / lines_scale;
    let pow_exp = mix(1.0, 3.0, 1.0 - elev_amt);
    let smooth_rad = mix(0.0, 0.02, smooth_amt);
    let z_bias = mix(0.01, 0.2, 1.0 - elev_amt);

    let get_smooth_lum = |uvx: f64, uvy: f64| -> f64 {
        let mut sum = 0.0;
        let mut wsum = 0.0;
        for dx in -1..=1 {
            for dy in -1..=1 {
                let dxf = dx as f64;
                let dyf = dy as f64;
                let wgt = 1.0 / (1.0 + dxf * dxf + dyf * dyf);
                let rgb = gf_sample_gl_uv(&src, w, h, clamp01(uvx + dxf * smooth_rad), clamp01(uvy + dyf * smooth_rad));
                sum += (luma255(rgb[0], rgb[1], rgb[2]) / 255.0) * wgt;
                wsum += wgt;
            }
        }
        sum / wsum
    };

    let eval_elev = |uvx: f64, uvy: f64| -> f64 {
        let mut l = get_smooth_lum(uvx, uvy);
        if flow_amt > 0.0 {
            let n1 = snoise3(uvx * 3.0, uvy * 3.0, 0.0);
            let n2 = snoise3(uvx * 6.0, uvy * 6.0, 0.0);
            let n3 = snoise3(uvx * 15.0, uvy * 15.0, 0.0);
            l += (n1 + 0.5 * n2 + 0.25 * n3) * amp * flow_amt;
        }
        clamp01(l).powf(pow_exp)
    };

    let l_dir_len = (0.25_f64 + 0.25 + 1.0).sqrt();
    let ldx = 0.5 / l_dir_len;
    let ldy = 0.5 / l_dir_len;
    let ldz = 1.0 / l_dir_len;
    let h_len = (ldx * ldx + ldy * ldy + (ldz + 1.0) * (ldz + 1.0)).sqrt();
    let hx = ldx / h_len;
    let hy = ldy / h_len;
    let hz = (ldz + 1.0) / h_len;

    let wf = w as f64;
    let hf = h as f64;
    let px = 2.0 / wf;
    let py = 2.0 / hf;

    for y in 0..h {
        let uvy = 1.0 - (y as f64 + 0.5) / hf;
        for x in 0..w {
            let uvx = (x as f64 + 0.5) / wf;
            let e = eval_elev(uvx, uvy);
            let e_x = eval_elev(uvx + px, uvy);
            let e_y = eval_elev(uvx, uvy + py);

            let n_len_raw = ((e - e_x) * (e - e_x) + (e - e_y) * (e - e_y) + z_bias * z_bias).sqrt();
            let n_len = if n_len_raw == 0.0 { 1.0 } else { n_len_raw };
            let n_x = (e - e_x) / n_len;
            let n_y = (e - e_y) / n_len;
            let n_z = z_bias / n_len;
            let diff = (n_x * ldx + n_y * ldy + n_z * ldz).max(0.0);
            let spec = (n_x * hx + n_y * hy + n_z * hz).max(0.0).powi(64);

            let f = e * lines_scale;
            let fw = lines_scale * (e_x - e).hypot(e_y - e);
            let edge_dist = fract(f).min(1.0 - fract(f));
            let core = if theme == "relief" { 0.07 } else { 0.045 };
            let aa = (fw * 1.2).min(0.1);
            let mut line = (1.0 - smoothstep(core, core + aa, edge_dist)) * (1.0 - smoothstep(0.4, 0.9, fw));
            line *= smoothstep(0.0, 0.003, fw);
            line = clamp01(line);

            let (mut bg, lc, sc) = if theme == "cyberpunk" {
                ([0.05, 0.0, 0.1], [mix(1.0, 0.0, e), mix(0.0, 1.0, e), mix(0.5, 1.0, e)], [1.0, 0.5, 1.0])
            } else if theme == "topsecret" {
                ([0.0, 0.05, 0.0], [0.1, 1.0, 0.2], [0.5, 1.0, 0.5])
            } else if theme == "monochrome" {
                ([0.02, 0.02, 0.02], [0.95, 0.95, 0.95], [1.0, 1.0, 1.0])
            } else if theme == "relief" {
                let g = mix(0.15, 0.85, e);
                ([g, g, g], [-0.8, -0.8, -0.8], [0.4, 0.4, 0.4])
            } else if theme == "custom" {
                (
                    [cust_r * 0.05, cust_g * 0.05, cust_b * 0.05],
                    [cust_r, cust_g, cust_b],
                    [mix(cust_r, 1.0, 0.5), mix(cust_g, 1.0, 0.5), mix(cust_b, 1.0, 0.5)],
                )
            } else {
                ([0.05, 0.04, 0.03], [1.0, 0.8, 0.3], [1.0, 0.9, 0.5])
            };

            if theme != "relief" {
                let ao = mix(0.3, 1.0, e);
                bg[0] *= ao;
                bg[1] *= ao;
                bg[2] *= ao;
            }

            let l_mul = if theme == "relief" { line } else { line * mix(0.5, 1.5, diff) };
            let s_mul = if theme == "relief" { spec * elev_amt } else { spec * elev_amt * 2.0 };
            let dist = (uvx - 0.5).hypot(uvy - 0.5);
            let vig = smoothstep(0.8, 0.2, dist);

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte((bg[0] + lc[0] * l_mul + sc[0] * s_mul) * vig * 255.0);
            dst[idx + 1] = clamp_byte((bg[1] + lc[1] * l_mul + sc[1] * s_mul) * vig * 255.0);
            dst[idx + 2] = clamp_byte((bg[2] + lc[2] * l_mul + sc[2] * s_mul) * vig * 255.0);
        }
    }
}

// ============================================================================
// 14. Water Waves Refraction (glyphforgeMaterial.ts applyWaves)
// ============================================================================
pub fn apply_waves(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let min_dim = w.min(h) as f64;
    let big_h = (min_dim * eff.f64_param("scale", 11.0) / 132.0).max(16.0);
    let sheen = clamp01(eff.f64_param("sheen", 65.0) / 100.0);
    let grain = clamp01(eff.f64_param("grain", 45.0) / 100.0);
    let weave = clamp01(eff.f64_param("weave", 0.0) / 100.0);
    let chop = clamp01(eff.f64_param("chop", 50.0) / 100.0) * 0.44;
    let ang = (eff.f64_param("angle", 30.0) * PI) / 180.0;
    let cross_ang = ang + (64.0 * PI) / 180.0;

    let dir_offsets = [0.0, 0.16, -0.22, 0.1];
    let wave_lens = [1.55, 1.0, 0.62, 0.38];
    let wave_amps = [0.4, 0.116, 0.035, 0.011];
    let patches = [0.17, 0.53, 0.81, 0.37];
    let ef = 1.0 / big_h;
    let n_oct = if weave > 0.0 { 5 } else { 4 };
    let norm_k = 1.0 / (1.0 + 0.55 * weave);

    let mut f_cos = [0.0_f64; 5];
    let mut f_sin = [0.0_f64; 5];
    let mut g_amp = [0.0_f64; 5];
    for k in 0..4 {
        let t = ang + dir_offsets[k];
        let a = ef / wave_lens[k];
        f_cos[k] = t.cos() * a;
        f_sin[k] = t.sin() * a;
        g_amp[k] = 1.25 * wave_amps[k];
    }
    if weave > 0.0 {
        f_cos[4] = cross_ang.cos() * ef;
        f_sin[4] = cross_ang.sin() * ef;
        g_amp[4] = 0.3 * weave * 1.25;
    }

    let mut heights = vec![0.0_f64; n];
    let cq = ang.cos();
    let sq = ang.sin();

    for y in 0..h {
        let yf = y as f64;
        for x in 0..w {
            let xf = x as f64;
            let sx = xf * cq * ef + yf * sq * ef;
            let sy = yf * cq * ef - xf * sq * ef;
            let c = gf_hash21_xy((0.045 * sy + 0.31).floor(), (0.018 * sx + 0.11).floor()) * 0.6 + 0.2;
            let u = 1.0 + 0.3 * gf_hash21_xy((0.05 * sy + 0.73).floor(), (0.02 * sx + 0.57).floor());
            let mut h_sum = 0.0;
            for k in 0..n_oct {
                let mut amp = g_amp[k];
                if k < 4 && patches[k] != 0.0 {
                    let pn = clamp01((gf_hash21_xy((0.03 * sx + patches[k]).floor(), (0.05 * sy).floor()) + 0.22) * 1.1);
                    amp *= 0.4 + 0.6 * smoothstep(0.0, 1.0, pn);
                }
                let ph = xf * f_cos[k] + yf * f_sin[k] + c * 0.12;
                let r = (TAU * ph).sin();
                h_sum += amp * (r + chop * r * r);
            }
            heights[y * w + x] = 0.5 + h_sum * u * norm_k;
        }
    }

    let ref_scale = (0.09 * big_h).min(0.009 * min_dim);
    let edge_fade_x = 1.0 / ref_scale.max(4.0);
    let l_len = (0.55_f64 * 0.55 + 0.45 * 0.45 + 0.72 * 0.72).sqrt();
    let lpx = -0.55 / l_len;
    let lpy = -0.45 / l_len;
    let lpz = 0.72 / l_len;
    let h_len = (lpx * lpx + lpy * lpy + (lpz + 1.0) * (lpz + 1.0)).sqrt();
    let hx = lpx / h_len;
    let hy = lpy / h_len;
    let hz = (lpz + 1.0) / h_len;

    let sp1 = 45.0 * sheen;
    let sp2 = 12.0 * sheen;
    let g_mul = 18.0 * grain;

    let sample_chan = |fx: f64, fy: f64, ch: usize| -> f64 {
        let cx = fx.min(w as f64 - 1.001).max(0.0);
        let cy = fy.min(h as f64 - 1.001).max(0.0);
        let ix = cx as usize;
        let iy = cy as usize;
        let ix1 = (ix + 1).min(w - 1);
        let iy1 = (iy + 1).min(h - 1);
        let rx = cx - ix as f64;
        let ry = cy - iy as f64;
        let i00 = (iy * w + ix) * 4 + ch;
        let i10 = (iy * w + ix1) * 4 + ch;
        let i01 = (iy1 * w + ix) * 4 + ch;
        let i11 = (iy1 * w + ix1) * 4 + ch;
        src[i00] as f64 * (1.0 - rx) * (1.0 - ry)
            + src[i10] as f64 * rx * (1.0 - ry)
            + src[i01] as f64 * (1.0 - rx) * ry
            + src[i11] as f64 * rx * ry
    };

    for y in 0..h {
        let y_prev = y.saturating_sub(1);
        let y_next = if y + 1 < h { y + 1 } else { y };
        let dy_fade = (y.min(h - 1 - y) as f64 * edge_fade_x).min(1.0);
        let fy_w = smoothstep(0.0, 1.0, dy_fade);
        for x in 0..w {
            let x_prev = x.saturating_sub(1);
            let x_next = if x + 1 < w { x + 1 } else { x };
            let gx = (heights[y * w + x_next] - heights[y * w + x_prev]) * big_h * 0.5;
            let gy = (heights[y_next * w + x] - heights[y_prev * w + x]) * big_h * 0.5;

            let fx_w = smoothstep(0.0, 1.0, (x.min(w - 1 - x) as f64 * edge_fade_x).min(1.0));
            let disp = ref_scale * fx_w * fy_w;
            let ox = gx * disp;
            let oy = gy * disp;

            let cr = sample_chan(x as f64 + 1.035 * ox, y as f64 + 1.035 * oy, 0);
            let cg = sample_chan(x as f64 + ox, y as f64 + oy, 1);
            let cb = sample_chan(x as f64 + 0.965 * ox, y as f64 + 0.965 * oy, 2);

            let n_inv = 1.0 / (gx * gx + gy * gy + 1.0).sqrt();
            let ndl = (lpz - gx * lpx - gy * lpy) * n_inv;
            let shade = if ndl > 0.0 { 0.9 + 0.2 * ndl } else { 0.9 };
            let ndh = (hz - gx * hx - gy * hy) * n_inv;

            let mut spec = 0.0;
            if ndh > 0.35 {
                let s2 = ndh * ndh;
                let s4 = s2 * s2;
                let s8 = s4 * s4;
                let lum = smoothstep(0.0, 1.0, (luma255(cr, cg, cb) / 140.0).min(1.0));
                spec = (s8 * s8 * sp1 + s4 * sp2) * (0.15 + 0.85 * lum);
            }

            let gr = (gf_hash21_xy(x as f64 * 0.5, y as f64 * 0.5) - 0.5) * g_mul;
            let zr = cr * shade;
            let zg = cg * shade;
            let zb = cb * shade;

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(zr + spec * (1.0 - zr / 255.0) + gr);
            dst[idx + 1] = clamp_byte(zg + spec * (1.0 - zg / 255.0) + gr);
            dst[idx + 2] = clamp_byte(zb + spec * (1.0 - zb / 255.0) + gr);
        }
    }
}

// ============================================================================
// 15. Botanical Forms Halftone (glyphforgeMaterial.ts applyFormsHalftone)
// ============================================================================
fn form_alpha(qx: f64, qy: f64, aa: f64, shape: &str, radius: f64, rays: f64) -> f64 {
    if shape == "soft" {
        let core = mix(0.05, 0.8, radius);
        return 1.0 - smoothstep(core, 1.0, qx.hypot(qy));
    }
    let sd = if shape == "dot" {
        qx.hypot(qy) - 1.0
    } else if shape == "heart" {
        let k = 1.05;
        let hpx = (qx * k).abs();
        let hpy = qy * k - 0.05;
        let lobes = (hpx - 0.5).hypot(hpy - 0.35) - 0.55;
        let wedge = (hpy - 0.35).max((hpx - 1.05) * 0.78933 + (hpy - 0.35) * -0.61393);
        lobes.min(wedge) / k
    } else if shape == "triangle" {
        let k = 1.7320508;
        let mut tx = (qx * 0.9).abs() - 1.0;
        let mut ty = qy * 0.9 + 1.0 / k;
        if tx + k * ty > 0.0 {
            let nx = (tx - k * ty) * 0.5;
            let ny = (-k * tx - ty) * 0.5;
            tx = nx;
            ty = ny;
        }
        tx -= tx.clamp(-2.0, 0.0);
        -tx.hypot(ty) * (if ty >= 0.0 { 1.0 } else { -1.0 })
    } else if shape == "hourglass" {
        let hw = mix(0.12, 0.85, radius);
        let top = qy.abs() - 1.0;
        let side = qx.abs() - mix(hw, 1.0, qy.abs());
        top.max(side)
    } else if shape == "ring" {
        let hr = mix(0.35, 0.72, radius);
        let mid = (1.0 + hr) * 0.5;
        let th = (1.0 - hr) * 0.5;
        (qx.hypot(qy) - mid).abs() - th
    } else {
        let r = qx.hypot(qy);
        let th = qy.atan2(qx);
        let pw = mix(3.2, 0.65, radius);
        let lobe = (0.5 * rays * th).cos().abs().powf(pw);
        r - mix(0.16, 1.0, lobe).max(0.2)
    };
    1.0 - smoothstep(-aa, aa, sd)
}

pub fn apply_forms_halftone(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let cell_px = eff.f64_param("cellSize", 18.0).max(6.0);
    let shape = eff.str_param("shape", "flower");
    let comp = match shape {
        "soft" => 1.12,
        "dot" => 1.0,
        "heart" => 1.15,
        "triangle" => 1.3,
        "hourglass" => 1.2,
        "ring" => 1.12,
        "flower" => 1.28,
        _ => 1.0,
    };
    let u_range = clamp01(eff.f64_param("power", 60.0) / 100.0);
    let u_scale = (eff.f64_param("scale", 100.0) / 100.0).clamp(0.05, 2.0);
    let u_radius = clamp01(eff.f64_param("radius", 50.0) / 100.0);
    let u_rays = eff.f64_param("rays", 6.0).round().clamp(2.0, 16.0);
    let u_jitter = clamp01(eff.f64_param("jitter", 25.0) / 100.0);
    let u_seed = eff.f64_param("seed", 1.0).max(1.0);
    let is_color = eff.str_param("colorMode", "source") == "source";
    let gamma = mix(1.0, 2.0, u_range);

    let f_hash = |x: f64, y: f64| -> f64 {
        let mut qx = fract(x * 123.34);
        let mut qy = fract(y * 456.21);
        let d = qx * (qx + 45.32) + qy * (qy + 45.32);
        qx += d;
        qy += d;
        fract(qx * qy)
    };

    let sample01 = |sx: f64, sy: f64| -> [f64; 3] {
        let ix = (sx.trunc() as isize).clamp(0, w as isize - 1) as usize;
        let iy = (sy.trunc() as isize).clamp(0, h as isize - 1) as usize;
        let i = (iy * w + ix) << 2;
        [src[i] as f64 / 255.0, src[i + 1] as f64 / 255.0, src[i + 2] as f64 / 255.0]
    };

    let cell_color = |cx: f64, cy: f64| -> [f64; 3] {
        let o = cell_px * 0.25;
        let c0 = sample01(cx, cy);
        let c1 = sample01(cx + o, cy + o);
        let c2 = sample01(cx - o, cy - o);
        let c3 = sample01(cx + o, cy - o);
        let c4 = sample01(cx - o, cy + o);
        [
            c0[0] * 0.4 + (c1[0] + c2[0] + c3[0] + c4[0]) * 0.15,
            c0[1] * 0.4 + (c1[1] + c2[1] + c3[1] + c4[1]) * 0.15,
            c0[2] * 0.4 + (c1[2] + c2[2] + c3[2] + c4[2]) * 0.15,
        ]
    };

    let wf = w as f64;
    let hf = h as f64;
    for y in 0..h {
        let py = (h - 1 - y) as f64 + 0.5;
        for x in 0..w {
            let px = x as f64 + 0.5;
            let bx = (px / cell_px).floor();
            let by = (py / cell_px).floor();
            let mut best_a = 0.0;
            let mut best_r = 0.028;
            let mut best_g = 0.028;
            let mut best_b = 0.032;

            for dj in -1..=1 {
                for di in -1..=1 {
                    let cx_cell = bx + di as f64;
                    let cy_cell = by + dj as f64;
                    let cc_x = (cx_cell + 0.5) * cell_px;
                    let cc_y = (cy_cell + 0.5) * cell_px;
                    if cc_x < -cell_px || cc_y < -cell_px || cc_x > wf + cell_px || cc_y > hf + cell_px {
                        continue;
                    }
                    let sy_img = hf - 1.0 - cc_y;
                    let c = cell_color(cc_x, sy_img);
                    let lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
                    let d = mix(0.62, lum.powf(gamma) * (100.0 / 85.0), u_range).min(1.0);
                    if d < 0.03 {
                        continue;
                    }

                    let jr = f_hash(cx_cell * 1.37 + u_seed * 13.7, cy_cell * 1.37 + u_seed * 7.31);
                    let j_k = mix(1.0, 0.3 + 1.5 * jr, u_jitter);
                    let size_k = (0.24 + 0.76 * d) * j_k;
                    let rad = 0.5 * cell_px * u_scale * comp * size_k;
                    if rad < 0.35 {
                        continue;
                    }

                    let h_rot = f_hash(cx_cell + 0.7, cy_cell + 0.7);
                    let rot = (h_rot - 0.5) * 1.4;
                    let cs = rot.cos();
                    let sn = rot.sin();
                    let dx = px - cc_x;
                    let dy = py - cc_y;
                    let qx = (dx * cs - dy * sn) / rad;
                    let qy = (dx * sn + dy * cs) / rad;
                    let a = form_alpha(qx, qy, 1.4 / rad, shape, u_radius, u_rays);
                    if a <= best_a {
                        continue;
                    }
                    best_a = a;
                    if is_color {
                        let lift = 0.35 + 0.65 * smoothstep(0.0, 0.85, lum);
                        best_r = clamp01(mix(lum, c[0], 1.35)) * lift + 0.04;
                        best_g = clamp01(mix(lum, c[1], 1.35)) * lift + 0.04;
                        best_b = clamp01(mix(lum, c[2], 1.35)) * lift + 0.04;
                    } else {
                        let m = 0.3 + 0.7 * lum;
                        best_r = 0.95 * m;
                        best_g = 0.93 * m;
                        best_b = 0.88 * m;
                    }
                }
            }

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(mix(0.028, best_r, best_a) * 255.0);
            dst[idx + 1] = clamp_byte(mix(0.028, best_g, best_a) * 255.0);
            dst[idx + 2] = clamp_byte(mix(0.032, best_b, best_a) * 255.0);
        }
    }
}

// ============================================================================
// 16. Starburst Kaleidoscope (glyphforgeMaterial.ts applyStarburst)
// ============================================================================
pub fn apply_starburst_kaleidoscope(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let n_wedges = (3.0 + clamp01(eff.f64_param("wedges", 22.0) / 100.0) * 13.0).round().max(2.0);
    let seg = TAU / n_wedges;
    let half_seg = seg * 0.5;
    let u_length = 1.0 + 14.0 * clamp01(eff.f64_param("zoom", 62.0) / 100.0);
    let u_streaks = -3.5 + 7.0 * clamp01(eff.f64_param("twist", 55.0) / 100.0);
    let u_spin = (eff.f64_param("spin", 0.0) * PI) / 180.0;
    let u_chroma = clamp01(eff.f64_param("chroma", 25.0) / 100.0) * 0.22;
    let u_vig = clamp01(eff.f64_param("vignette", 42.0) / 100.0);
    let cx = clamp01(eff.f64_param("centerX", 50.0) / 100.0);
    let cy = clamp01(eff.f64_param("centerY", 50.0) / 100.0);
    let wf = w as f64;
    let hf = h as f64;
    let asp = wf / hf;
    let base_thk = mix(1.3, 0.4, u_vig);

    for y in 0..h {
        let uvy = 1.0 - (y as f64 + 0.5) / hf;
        let dy = uvy - (1.0 - cy);
        for x in 0..w {
            let uvx = (x as f64 + 0.5) / wf;
            let dx = (uvx - cx) * asp;
            let r = dx.hypot(dy);
            let ang = dy.atan2(dx) + u_spin + u_streaks * r;
            let aw = (ang.rem_euclid(seg) - half_seg).abs();

            let zr = r * u_length;
            let b_x = cx + (aw.cos() * zr) / asp;
            let b_y = 1.0 - cy + aw.sin() * zr;

            let (cr, cg, cb) = if u_chroma > 0.0005 {
                let a1 = aw + u_chroma;
                let a2 = aw - u_chroma;
                let c0 = gf_sample_mirror_gl_uv(&src, w, h, cx + (a1.cos() * zr) / asp, 1.0 - cy + a1.sin() * zr)[0];
                let c1 = gf_sample_mirror_gl_uv(&src, w, h, b_x, b_y)[1];
                let c2 = gf_sample_mirror_gl_uv(&src, w, h, cx + (a2.cos() * zr) / asp, 1.0 - cy + a2.sin() * zr)[2];
                (c0, c1, c2)
            } else {
                let c = gf_sample_mirror_gl_uv(&src, w, h, b_x, b_y);
                (c[0], c[1], c[2])
            };

            let seam_dist = aw / half_seg;
            let thickness = mix(base_thk, 0.08, smoothstep(0.0, 1.0, r));
            let gap = smoothstep(thickness - 0.15, thickness + 0.05, seam_dist);
            let mask = (1.0 - gap) * (1.0 - u_vig * 0.6 * smoothstep(0.55, 1.3, r));

            let idx = (y * w + x) << 2;
            dst[idx] = clamp_byte(cr * mask);
            dst[idx + 1] = clamp_byte(cg * mask);
            dst[idx + 2] = clamp_byte(cb * mask);
        }
    }
}

// ============================================================================
// 17. Forensics X-Ray HUD (glyphforgeMaterial.ts applyForensicsScan)
// ============================================================================
const FORENSICS_GLYPHS: [u32; 9] = [
    0x000000, 0x000080, 0x020080, 0x003800, 0x0701c0,
    0x427c84, 0x4abaa4, 0xafabea, 0xefefee,
];

pub fn apply_forensics_scan(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let u_xc = clamp01(eff.f64_param("xrayContrast", 60.0) / 100.0);
    let u_edge = clamp01(eff.f64_param("edge", 45.0) / 100.0);
    let u_noise = clamp01(eff.f64_param("noise", 20.0) / 100.0);
    let n_reg = (eff.f64_param("regions", 2.0).round() as isize).clamp(0, 6) as usize;
    let u_size = clamp01(eff.f64_param("winSize", 45.0) / 100.0);
    let u_soft = clamp01(eff.f64_param("softness", 12.0) / 100.0);
    let u_chroma = clamp01(eff.f64_param("chroma", 35.0) / 100.0);
    let u_overlay = clamp01(eff.f64_param("overlay", 55.0) / 100.0);
    let u_ascii = clamp01(eff.f64_param("asciiPitch", 0.0) / 100.0);
    let u_intensity = clamp01(eff.f64_param("intensity", 100.0) / 100.0);
    let u_seed = (eff.f64_param("seed", 1.0).round() as isize).max(1) as f64;

    let hash11 = |v: f64| fract((v * 127.1).sin() * 43758.5453123);
    let lo = mix(0.02, 0.3, u_xc);
    let hi = 1.0 - 0.22 * u_xc;

    let sample_src01 = |u: f64, v: f64| -> [f64; 3] {
        let rgb = gf_sample_gl_uv(&src, w, h, clamp01(u), clamp01(v));
        [rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0]
    };
    let xray = |u: f64, v: f64| -> f64 {
        let [r, g, b] = sample_src01(u, v);
        let l = smoothstep(lo, hi, 0.299 * r + 0.587 * g + 0.114 * b);
        0.035 + 0.93 * l
    };

    let wf = w as f64;
    let hf = h as f64;
    let margin = 0.05;
    let n_grid = n_reg.max(1);
    let cols = (n_grid as f64).sqrt().ceil() as usize;
    let rows = (n_grid as f64 / cols as f64).ceil() as usize;
    let slot_w = (1.0 - 2.0 * margin) / cols as f64;
    let slot_h = (1.0 - 2.0 * margin) / rows as f64;
    let lw = 1.2;
    let min_res = wf.min(hf);
    let soft_px = (u_soft * min_res * 0.05).max(1.5);
    let ascii_on = u_ascii > 0.001;
    let cell_px = mix(7.0, 20.0, u_ascii);
    let ox = 1.25 / wf;
    let oy = 1.25 / hf;
    let obx = 3.0 / wf;
    let oby = 3.0 / hf;

    struct ForensicsWin {
        cx: f64,
        cy: f64,
        half_w: f64,
        half_h: f64,
        tint: usize,
    }

    let mut wins = Vec::with_capacity(n_reg);
    for i in 0..n_reg {
        let fi = i as f64;
        let h1 = hash11(fi * 7.31 + u_seed * 13.73);
        let h2 = hash11(fi * 3.77 + u_seed * 7.19 + 11.0);
        let h3 = hash11(fi * 9.13 + u_seed * 5.41 + 29.0);
        let h4 = hash11(fi * 5.57 + u_seed * 3.91 + 47.0);
        let row = i / cols;
        let col = i - row * cols;
        let scx = margin + (col as f64 + 0.5) * slot_w;
        let scy = margin + (row as f64 + 0.5) * slot_h;
        let fill = 0.34 + u_size * 0.54;
        let half_w = (0.5 * slot_w * 0.92).min(0.5 * slot_w * fill * (0.82 + h2 * 0.3));
        let half_h = (0.5 * slot_h * 0.92).min(0.5 * slot_h * fill * (0.82 + h3 * 0.3));
        let room_w = (0.5 * slot_w * 0.92 - half_w).max(0.0);
        let room_h = (0.5 * slot_h * 0.92 - half_h).max(0.0);
        let cx = (scx + (h1 - 0.5) * 2.0 * room_w).clamp(scx - room_w, scx + room_w);
        let cy = (scy + (h4 - 0.5) * 2.0 * room_h).clamp(scy - room_h, scy + room_h);
        let tint = (hash11(fi * 4.99 + u_seed * 17.0 + 5.0) * 3.0).floor() as usize;
        wins.push(ForensicsWin { cx, cy, half_w, half_h, tint });
    }

    for y in 0..h {
        let pxl_y = (h - 1 - y) as f64 + 0.5;
        let uv_y = pxl_y / hf;
        for x in 0..w {
            let pxl_x = x as f64 + 0.5;
            let uv_x = pxl_x / wf;
            let suv_x = if ascii_on { ((pxl_x / cell_px).floor() + 0.5) * cell_px / wf } else { uv_x };
            let suv_y = if ascii_on { ((pxl_y / cell_px).floor() + 0.5) * cell_px / hf } else { uv_y };

            let mut g = xray(suv_x, suv_y);
            let tl = xray(suv_x - ox, suv_y - oy);
            let tc = xray(suv_x, suv_y - oy);
            let tr = xray(suv_x + ox, suv_y - oy);
            let ml = xray(suv_x - ox, suv_y);
            let mr = xray(suv_x + ox, suv_y);
            let bl = xray(suv_x - ox, suv_y + oy);
            let bc = xray(suv_x, suv_y + oy);
            let br = xray(suv_x + ox, suv_y + oy);
            let gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
            let gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
            g += gx.hypot(gy) * u_edge * 0.9;
            let halo = (xray(suv_x + obx, suv_y)
                + xray(suv_x - obx, suv_y)
                + xray(suv_x, suv_y + oby)
                + xray(suv_x, suv_y - oby))
                * 0.25;
            g += smoothstep(0.55, 1.0, halo) * 0.28;

            let mut m_best = 0.0;
            let mut ctr_best_x = 0.5;
            let mut ctr_best_y = 0.5;
            let mut tint_best = 0usize;
            let mut marks = 0.0_f64;

            for wn in &wins {
                let px = (uv_x - wn.cx) * wf;
                let py = (uv_y - wn.cy) * hf;
                let hfx = wn.half_w * wf;
                let hfy = wn.half_h * hf;
                let d = (px.abs() - hfx).max(py.abs() - hfy);
                let m = 1.0 - smoothstep(-soft_px, soft_px, d);
                if m > m_best {
                    m_best = m;
                    ctr_best_x = wn.cx;
                    ctr_best_y = wn.cy;
                    tint_best = wn.tint;
                }
                let aqx = px.abs();
                let aqy = py.abs();
                let arm = hfx.min(hfy) * 0.34;
                if ((aqx - hfx).abs() <= lw && aqy >= hfy - arm && aqy <= hfy + lw)
                    || ((aqy - hfy).abs() <= lw && aqx >= hfx - arm && aqx <= hfx + lw)
                {
                    marks = 1.0;
                }
                let dcx = (aqx - hfx - 7.0).abs();
                let dcy = (aqy - hfy - 7.0).abs();
                if (dcx <= lw && dcy <= 5.0) || (dcy <= lw && dcx <= 5.0) {
                    marks = marks.max(0.8);
                }
            }

            let mut col_r = g;
            let mut col_g = g;
            let mut col_b = g;
            if m_best > 0.001 {
                let dx = uv_x - ctr_best_x;
                let dy = uv_y - ctr_best_y;
                let dl = dx.hypot(dy);
                let dir_x = if dl > 1e-4 { dx / dl } else { 1.0 };
                let dir_y = if dl > 1e-4 { dy / dl } else { 0.0 };
                let co_x = (dir_x * u_chroma * 5.0) / wf;
                let co_y = (dir_y * u_chroma * 5.0) / hf;
                let mut wr = sample_src01(suv_x + co_x, suv_y + co_y)[0];
                let mut wg = sample_src01(suv_x, suv_y)[1];
                let mut wb = sample_src01(suv_x - co_x, suv_y - co_y)[2];
                if tint_best == 2 {
                    wr = wr.powi(3) * 0.45;
                    wg = wg.powf(1.35) * 0.8;
                    wb = wb.powf(0.5);
                } else if tint_best == 1 {
                    wr = wr.powf(0.5);
                    wg = wg.powf(1.6) * 0.62;
                    wb = wb.powf(3.2) * 0.4;
                }
                col_r = mix(g, wr * 1.08, m_best);
                col_g = mix(g, wg * 1.08, m_best);
                col_b = mix(g, wb * 1.08, m_best);
            }

            if ascii_on {
                let lum = 0.299 * col_r + 0.587 * col_g + 0.114 * col_b;
                let gx_cell = (fract(pxl_x / cell_px) * 6.0).floor() as isize;
                let gy_cell = (fract(pxl_y / cell_px) * 7.0).floor() as isize;
                let mut bit = 0.0;
                if gx_cell < 5 && gy_cell > 0 && gy_cell < 6 {
                    let gi = ((clamp01(lum) * 8.99) as isize).clamp(0, 8) as usize;
                    let b = ((gy_cell - 1) * 5 + (4 - gx_cell)) as u32;
                    bit = ((FORENSICS_GLYPHS[gi] >> b) & 1) as f64;
                }
                col_r = (col_r * 1.25).min(1.0) * bit;
                col_g = (col_g * 1.25).min(1.0) * bit;
                col_b = (col_b * 1.25).min(1.0) * bit;
            }

            col_r = mix(col_r, 0.93, marks * u_overlay);
            col_g = mix(col_g, 0.93, marks * u_overlay);
            col_b = mix(col_b, 0.93, marks * u_overlay);

            let qx = pxl_x.min(wf - pxl_x) - 20.0;
            let qy = pxl_y.min(hf - pxl_y) - 20.0;
            if (qx.abs() <= lw && qy.abs() <= 6.0) || (qy.abs() <= lw && qx.abs() <= 6.0) {
                let tick_a = u_overlay * 0.7;
                col_r = mix(col_r, 0.93, tick_a);
                col_g = mix(col_g, 0.93, tick_a);
                col_b = mix(col_b, 0.93, tick_a);
            }

            let scan = 1.0 - u_overlay * 0.05 * (0.5 + 0.5 * (pxl_y * (PI / 2.0)).sin());
            col_r *= scan;
            col_g *= scan;
            col_b *= scan;

            if u_noise > 0.001 {
                let n_val = gf_hash21_xy(pxl_x, pxl_y) - 0.5;
                let lm = 0.299 * col_r + 0.587 * col_g + 0.114 * col_b;
                let s_noise = n_val * u_noise * mix(0.22, 0.07, clamp01(lm * 1.8));
                col_r += s_noise;
                col_g += s_noise;
                col_b += s_noise;
            }

            let d2 = (uv_x - 0.5) * (uv_x - 0.5) + (uv_y - 0.5) * (uv_y - 0.5);
            let vig = 1.0 - 0.22 * smoothstep(0.12, 0.6, d2);
            let idx = (y * w + x) << 2;
            let s_r = src[idx] as f64 / 255.0;
            let s_g = src[idx + 1] as f64 / 255.0;
            let s_b = src[idx + 2] as f64 / 255.0;
            dst[idx] = clamp_byte(mix(s_r, col_r * vig, u_intensity) * 255.0);
            dst[idx + 1] = clamp_byte(mix(s_g, col_g * vig, u_intensity) * 255.0);
            dst[idx + 2] = clamp_byte(mix(s_b, col_b * vig, u_intensity) * 255.0);
        }
    }
}

// ============================================================================
// 18. Specimen Callouts (glyphforgeMaterial.ts applySpecimenBoxes)
// ============================================================================
fn draw_caption_3x5(
    data: &mut [u8],
    w: usize,
    h: usize,
    text: &str,
    ox: f64,
    oy: f64,
    scale: f64,
    r: f64,
    g: f64,
    b: f64,
) {
    let s = scale.round().max(1.0) as isize;
    let mut cur_x = ox.round() as isize;
    let top_y = oy.round() as isize;
    for ch in text.bytes() {
        let rows: Option<[u8; 5]> = match ch {
            b'0' => Some([7, 5, 5, 5, 7]),
            b'1' => Some([2, 6, 2, 2, 7]),
            b'2' => Some([7, 1, 7, 4, 7]),
            b'3' => Some([7, 1, 7, 1, 7]),
            b'4' => Some([5, 5, 7, 1, 1]),
            b'5' => Some([7, 4, 7, 1, 7]),
            b'6' => Some([7, 4, 7, 5, 7]),
            b'7' => Some([7, 1, 1, 1, 1]),
            b'8' => Some([7, 5, 7, 5, 7]),
            b'9' => Some([7, 5, 7, 1, 7]),
            b'x' => Some([0, 5, 2, 5, 0]),
            b'y' => Some([0, 5, 5, 3, 6]),
            b':' => Some([0, 2, 0, 2, 0]),
            b' ' => Some([0, 0, 0, 0, 0]),
            _ => None,
        };
        if let Some(rows) = rows {
            for ry in 0..5isize {
                for rx in 0..3isize {
                    if (rows[ry as usize] & (4 >> rx)) == 0 {
                        continue;
                    }
                    for dy in 0..s {
                        for dx in 0..s {
                            super::raster::blend_pixel_rgb(
                                data,
                                w,
                                h,
                                cur_x + rx * s + dx,
                                top_y + ry * s + dy,
                                r,
                                g,
                                b,
                                1.0,
                            );
                        }
                    }
                }
            }
        }
        cur_x += 4 * s;
    }
}

pub fn apply_specimen_boxes(image: &mut RgbaImage, eff: &PostEffect, w: usize, h: usize) {
    let n = w * h;
    let src = image.as_raw().to_vec();
    let dst = image.as_mut();
    let max_boxes = (6.0 * clamp01(eff.f64_param("swatchCount", 50.0) / 100.0)).round().clamp(1.0, 6.0) as usize;
    let size_mul = (eff.f64_param("boxSize", 100.0) / 100.0).max(0.2);
    let lw = (eff.f64_param("weight", 30.0) / 100.0).max(0.5);
    let conn_alpha = clamp01(eff.f64_param("connectors", 35.0) / 100.0);
    let show_coords = eff.bool_param("showCoords", true);
    let box_rgb = parse_hex_rgb(eff.str_param("boxColor", "#b4dc64"), [180, 220, 100]);
    let cr = box_rgb[0] as f64;
    let cg = box_rgb[1] as f64;
    let cb = box_rgb[2] as f64;
    let seed = eff.f64_param("seed", 0.0).trunc() as i32;

    let mut lum = vec![0.0_f64; n];
    let mut sum_x = 0.0;
    let mut sum_y = 0.0;
    let mut sum_w = 0.0;
    for y in 0..h {
        let yf = y as f64;
        for x in 0..w {
            let i = y * w + x;
            let idx = i << 2;
            let l = luma255(src[idx] as f64, src[idx + 1] as f64, src[idx + 2] as f64);
            lum[i] = l;
            sum_x += x as f64 * l;
            sum_y += yf * l;
            sum_w += l;
        }
    }
    let wf = w as f64;
    let hf = h as f64;
    let c_x = if sum_w > 0.0 { sum_x / sum_w } else { wf * 0.5 };
    let c_y = if sum_w > 0.0 { sum_y / sum_w } else { hf * 0.5 };

    let sobel = |ix: isize, iy: isize| -> f64 {
        let g = |xx: isize, yy: isize| -> f64 {
            let cx = xx.clamp(0, w as isize - 1) as usize;
            let cy = yy.clamp(0, h as isize - 1) as usize;
            lum[cy * w + cx]
        };
        let gx = g(ix + 1, iy - 1) + 2.0 * g(ix + 1, iy) + g(ix + 1, iy + 1)
            - (g(ix - 1, iy - 1) + 2.0 * g(ix - 1, iy) + g(ix - 1, iy + 1));
        let gy = g(ix - 1, iy + 1) + 2.0 * g(ix, iy + 1) + g(ix + 1, iy + 1)
            - (g(ix - 1, iy - 1) + 2.0 * g(ix, iy - 1) + g(ix + 1, iy - 1));
        gx.hypot(gy)
    };

    #[derive(Clone, Copy)]
    struct Cand {
        cx: f64,
        cy: f64,
        edge: f64,
        score: f64,
        ix: i32,
        iy: i32,
    }

    let mut cands = Vec::new();
    let mut iy = 0i32;
    while (iy as f64 + 0.5) * 26.0 < hf {
        let py = (iy as f64 + 0.5) * 26.0;
        let mut ix = 0i32;
        while (ix as f64 + 0.5) * 26.0 < wf {
            let px = (ix as f64 + 0.5) * 26.0;
            let ix0 = px as isize;
            let iy0 = py as isize;
            let e = (sobel(ix0, iy0)
                + sobel(ix0 + 2, iy0)
                + sobel(ix0 - 2, iy0)
                + sobel(ix0, iy0 + 2)
                + sobel(ix0, iy0 - 2))
                / 5.0;
            let dist_c = (px / wf - 0.5).hypot(py / hf - 0.5);
            let subj = clamp01(1.0 - dist_c * 1.4);
            cands.push(Cand {
                cx: px,
                cy: py,
                edge: e,
                score: e * (0.2 + 1.6 * subj),
                ix,
                iy,
            });
            ix += 1;
        }
        iy += 1;
    }

    let mut max_score = 1e-4_f64;
    let mut max_edge = 1e-4_f64;
    for c in &cands {
        if c.score > max_score {
            max_score = c.score;
        }
        if c.edge > max_edge {
            max_edge = c.edge;
        }
    }

    let seed_hash = |a: i32, b: i32, c: i32| -> f64 {
        let f = |mut v: u32| -> u32 {
            v ^= v >> 16;
            v = v.wrapping_mul(0x7feb_352d);
            v ^= v >> 15;
            v = v.wrapping_mul(0x846c_a68b);
            v ^ (v >> 16)
        };
        let x = f(f(f(a as u32) ^ (b as u32)).wrapping_add(c as u32));
        (x as f64 + 0.5) / 4_294_967_296.0
    };

    let mut filtered: Vec<Cand> = cands.into_iter().filter(|c| c.score >= 0.18 * max_score).collect();
    if seed != 0 {
        filtered.sort_by(|a, b| {
            let ka = seed_hash(seed, a.ix, a.iy).ln() / (a.score / max_score).powf(0.25);
            let kb = seed_hash(seed, b.ix, b.iy).ln() / (b.score / max_score).powf(0.25);
            kb.total_cmp(&ka)
        });
    } else {
        filtered.sort_by(|a, b| b.score.total_cmp(&a.score));
    }

    let base_half = 0.055 * wf.min(hf);
    let min_half = (3.0 * lw).max(7.0);
    let margin = 4.0;
    let gap_px = 3.0;

    struct ChosenBox {
        cx: f64,
        cy: f64,
        hw: f64,
        hh: f64,
        x0: f64,
        y0: f64,
        x1: f64,
        y1: f64,
    }
    let mut chosen: Vec<ChosenBox> = Vec::new();
    for c in filtered {
        if chosen.len() >= max_boxes {
            break;
        }
        let hw = (base_half * (0.45 + (c.edge / max_edge) * 0.75) * size_mul).max(min_half);
        let hh = hw;
        let x0 = c.cx - hw;
        let y0 = c.cy - hh - (if show_coords { 10.0 } else { 0.0 });
        let x1 = c.cx + hw;
        let y1 = c.cy + hh;
        if x0 < margin || x1 > wf - margin || y0 < margin || y1 > hf - margin {
            continue;
        }
        let mut overlap = false;
        for o in &chosen {
            if x0 - gap_px < o.x1 && x1 + gap_px > o.x0 && y0 - gap_px < o.y1 && y1 + gap_px > o.y0 {
                overlap = true;
                break;
            }
        }
        if !overlap {
            chosen.push(ChosenBox {
                cx: c.cx,
                cy: c.cy,
                hw,
                hh,
                x0,
                y0,
                x1,
                y1,
            });
        }
    }

    let draw_curve = |buf: &mut [u8], x0: f64, y0: f64, x1: f64, y1: f64, k: f64, alpha: f64| {
        let mx = (x0 + x1) * 0.5 - (y1 - y0) * k;
        let my = (y0 + y1) * 0.5 + (x1 - x0) * k;
        let mut px = x0;
        let mut py = y0;
        for s in 1..=18usize {
            let t = s as f64 / 18.0;
            let u = 1.0 - t;
            let nx = u * u * x0 + 2.0 * u * t * mx + t * t * x1;
            let ny = u * u * y0 + 2.0 * u * t * my + t * t * y1;
            if (s & 1) == 1 {
                super::raster::draw_capsule_line(buf, w, h, px, py, nx, ny, lw, cr, cg, cb, alpha);
            }
            px = nx;
            py = ny;
        }
    };

    if conn_alpha > 0.01 && chosen.len() >= 2 {
        let mut pairs = std::collections::HashSet::new();
        for i in 0..chosen.len() {
            let mut nearest: Vec<(usize, f64)> = chosen
                .iter()
                .enumerate()
                .filter(|(j, _)| *j != i)
                .map(|(j, it)| {
                    let dx = chosen[i].cx - it.cx;
                    let dy = chosen[i].cy - it.cy;
                    (j, dx * dx + dy * dy)
                })
                .collect();
            nearest.sort_by(|a, b| a.1.total_cmp(&b.1));
            for &(j, _) in nearest.iter().take(2) {
                let a = i.min(j);
                let b = i.max(j);
                let key = a * chosen.len() + b;
                if pairs.insert(key) {
                    draw_curve(dst, chosen[a].cx, chosen[a].cy, chosen[b].cx, chosen[b].cy, 0.16, conn_alpha);
                }
            }
        }
        for b in &chosen {
            draw_curve(dst, c_x, c_y, b.cx, b.cy, 0.12, conn_alpha * 0.4);
            super::raster::draw_capsule_line(dst, w, h, b.cx - 4.0, b.cy, b.cx + 4.0, b.cy, lw, cr, cg, cb, conn_alpha);
            super::raster::draw_capsule_line(dst, w, h, b.cx, b.cy - 4.0, b.cx, b.cy + 4.0, lw, cr, cg, cb, conn_alpha);
        }
    }

    for b in &chosen {
        let x_l = b.cx - b.hw;
        let x_r = b.cx + b.hw;
        let y_t = b.cy - b.hh;
        let y_b = b.cy + b.hh;
        super::raster::draw_capsule_line(dst, w, h, x_l, y_t, x_r, y_t, lw, cr, cg, cb, 1.0);
        super::raster::draw_capsule_line(dst, w, h, x_r, y_t, x_r, y_b, lw, cr, cg, cb, 1.0);
        super::raster::draw_capsule_line(dst, w, h, x_r, y_b, x_l, y_b, lw, cr, cg, cb, 1.0);
        super::raster::draw_capsule_line(dst, w, h, x_l, y_b, x_l, y_t, lw, cr, cg, cb, 1.0);
        if show_coords {
            let label = format!("x:{} y:{}", b.cx.round() as i64, b.cy.round() as i64);
            draw_caption_3x5(dst, w, h, &label, x_l, (y_t - 8.0).max(2.0), 1.0, cr, cg, cb);
        }
    }
}

