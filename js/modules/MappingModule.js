import { MaskEditor, MASK_HIT, MASK_DRAG, MASK_OUTLINE, cubic } from './mapping/MaskEditor.js';
import { vertSrc } from '../shaders/vert.js';
import { MASK_MAX_POINTS } from '../shaders/mapping-mask.js';
import {
  mapInitFrag, mapSmoothFrag, mapMissFrag, mapSolveFrag, mapMoveFrag, mapWarpVert, mapWarpFrag, MAP_GRID, MAP_LEVELS, MAP_MESH, MAP_MAX_HANDLES,
  MAP_FRAME_GRID, MAP_FRAME_LEVELS, MAP_FRAME_MESH, MAP_MAX_SAMPLES,
} from '../shaders/mapping.js';

import { letterbox } from '../frame.js';
import { registerModule } from '../moduleRegistry.js';

// ARAP iterations on each level, coarsest first, and how far each Jacobi step
// goes. A solve is all of them, from the coarsest level up, so its result
// doesn't depend on what came before it.
const ITERATIONS = [20, 30, 40];
const OMEGA = 0.85;
// Each level's Chebyshev spectral radius, coarsest first, and the iteration
// it starts at (Wang 2015). With these, the warp is within a tenth of a pixel
// of where thousands of iterations take it.
const RHO = [0.97, 0.99, 0.995];
const CHEB_START = 4;
// The same for Subtract's lattice over the frame, coarsest level first
const FRAME_ITERATIONS = [20, 30, 40, 60];
const FRAME_RHO = [0.97, 0.99, 0.995, 0.998];
// How much (B Bᵀ) is steadied before it is inverted, against its diagonal,
// for pins almost on top of each other, and at least, for a pin whose control
// points are all held (see mapMissFrag)
const PIN_RIDGE = 1e-6;
const PIN_RIDGE_MIN = 1e-6;
const NO_POINTS = new Array(MASK_MAX_POINTS * 4).fill(0);
// The longest side of a mask's coverage buffer; a larger mask's runs coarser
const COVER_MAX = 2048;
const GAP = 6;            // screen pixels between the fullscreen panes
// Points along an edge that pull the warp onto the output edge, one every
// this many lattice cells (see mapSmoothFrag)
const SAMPLE_SPACING = 1;
let nextGeometryId = 0;

// The uniform cubic B-spline's four weights at t in a cell
function bspline(t) {
  const t2 = t * t, t3 = t2 * t, s = 1 - t;
  return [s * s * s / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6];
}

// Signed distance from (x, y) to a closed polygon, inside positive by the
// nonzero rule, as the shaders' edgeAt() works it out
function signedDistance(poly, x, y) {
  let d2 = Infinity, wind = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
    const t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / Math.max(ex * ex + ey * ey, 1e-12)));
    const rx = wx - ex * t, ry = wy - ey * t;
    d2 = Math.min(d2, rx * rx + ry * ry);
    const side = ex * wy - ey * wx;
    if (ay <= y && by > y && side > 0) wind++;
    else if (ay > y && by <= y && side < 0) wind--;
  }
  return (wind !== 0 ? 1 : -1) * Math.sqrt(d2);
}

// The affine map, in frame pixels, that best carries src points onto dst
// points, as rows [a, c, e] and [b, d, f]. Under three points, or with
// points in a line, it is the best similarity instead, and with one, a move.
function fitAffine(src, dst) {
  const n = src.length;
  const cs = [0, 0], cd = [0, 0];
  for (let i = 0; i < n; i++) {
    cs[0] += src[i][0] / n; cs[1] += src[i][1] / n;
    cd[0] += dst[i][0] / n; cd[1] += dst[i][1] / n;
  }
  const rows = (a, b, c, d) => [[a, c, cd[0] - a * cs[0] - c * cs[1]], [b, d, cd[1] - b * cs[0] - d * cs[1]]];
  let sxx = 0, sxy = 0, syy = 0, ux = 0, uy = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i][0] - cs[0], y = src[i][1] - cs[1];
    const X = dst[i][0] - cd[0], Y = dst[i][1] - cd[1];
    sxx += x * x; sxy += x * y; syy += y * y;
    ux += x * X; uy += y * X; vx += x * Y; vy += y * Y;
  }
  const det = sxx * syy - sxy * sxy;
  if (n >= 3 && det > 1e-6 * Math.max(1, (sxx + syy) ** 2)) {
    return rows((ux * syy - uy * sxy) / det, (vx * syy - vy * sxy) / det,
      (uy * sxx - ux * sxy) / det, (vy * sxx - vx * sxy) / det);
  }
  const r2 = sxx + syy;
  if (r2 < 1e-9) return rows(1, 0, 0, 1);
  const a = (ux + vy) / r2, b = (vx - uy) / r2;
  return rows(a, b, -b, a);
}

// Masks drawn by hand, for projection mapping. Each closed mask cuts a region
// from the input, and the same mask on the output side places it: the output
// mask is built from its output points as the input mask is from its own,
// straight edges straight and curves curved, and the region is warped as
// rigidly as it can be to fill it. A mask's output points follow its input
// points until one is dragged on the output side; from then on the mask is
// pinned, and point.ox, point.oy hold them, in uv of the frame. Subtract is
// the reverse: the picture outside the masks, with holes, warped as one so
// the holes are the output masks.
export class MappingModule extends MaskEditor {
  static uid = 'efcda987';

  constructor(glCanvas, id) {
    super('Mapping', glCanvas, id);
    this.inputs = [{ id: '0e84', name: 'in', type: 'video' }];
    this.outputs = [{ id: '357b', name: 'out', type: 'video' }];
    this.params = {
      // Add keeps the masks' insides, Subtract the outside (see Mapping Module)
      mode: {
        id: 'd87b', value: 0, min: 0, max: 1, step: 1, label: 'Mode', widget: 'dropdown',
        valueLabels: ['Add', 'Subtract'],
      },
      // Logical pixels, on the output masks' edges
      feather: { id: '4745', value: 0, min: 0, max: 100, step: 0.1, label: 'Feather' },
      choke: { id: '0b89', value: 0, min: -50, max: 50, step: 0.1, label: 'Choke' },
    };
    // The output side's editing state, as Mask keeps the input side's
    this.outSelected = new Set();
    this.outXform = null;
    this.outDrag = null;
    this.outBox = null;
    this.activePane = 'left';

    // Each mask's buffers and what they were made from
    this._states = new Map();
    // The lattice, and this._schedule (unset: ITERATIONS and the rest), are
    // fields so that tuning can try others
    this._gridN = MAP_GRID;
    this._levelsN = MAP_LEVELS;
    this._frameGridN = MAP_FRAME_GRID;
    this._frameLevelsN = MAP_FRAME_LEVELS;
    // Working buffers by lattice size
    this._levels = new Map();
    // Subtract's lattice over the frame, and the output masks' coverage over it
    this._frame = null;
    this._outBufs = { a: null, b: null };
    this.initShader = glCanvas.createShader(vertSrc, mapInitFrag);
    this.smoothShader = glCanvas.createShader(vertSrc, mapSmoothFrag);
    this.missShader = glCanvas.createShader(vertSrc, mapMissFrag);
    this.solveShader = glCanvas.createShader(vertSrc, mapSolveFrag);
    this.moveShader = glCanvas.createShader(vertSrc, mapMoveFrag);
    this.warpShader = glCanvas.createShader(mapWarpVert, mapWarpFrag);
    this.geometry = this._buildGeometry(MAP_MESH);
    this.frameGeometry = this._buildGeometry(MAP_FRAME_MESH);
    this._warnedNoFloat = false;

    this._hintEl.textContent = 'Left, input: click to add points, click the first to close, Delete removes · ' +
      'Right, output: drag points to warp · Double-click a point: transform · Drag empty space: select · ESC to exit';
  }

  // - - - Rendering - - -

  // A mesh of n × n cells: MAP_MESH for every mask's warp, MAP_FRAME_MESH for
  // the frame's
  _buildGeometry(n) {
    const geometry = new p5.Geometry(1, 1, function () {
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) this.vertices.push(new p5.Vector(i, j, 0));
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const a = j * (n + 1) + i;
          this.faces.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
        }
      }
    });
    // p5 caches a geometry's GPU buffers under its gid, and builds strokes for
    // every edge unless it has one of its own (see Development Conventions)
    geometry.gid = `Mapping|${nextGeometryId++}`;
    geometry.edges = [[0, 1]];
    return geometry;
  }

  // A float framebuffer of size × size texels for lattice points, or null when
  // the browser has none. Half floats would hold frame pixels only to 2 or
  // so, so they won't do.
  _floatFBO(size) {
    const g = this.glCanvas;
    const fbo = this.createFramebuffer({ width: size, height: size, density: 1, format: g.FLOAT, textureFiltering: g.NEAREST });
    if (fbo.format === g.FLOAT) return fbo;
    fbo.remove();
    if (!this._warnedNoFloat) console.warn('Mapping: this browser has no float framebuffers, so masks are not drawn');
    this._warnedNoFloat = true;
    return null;
  }

  // The closed masks that take part
  _closedMasks() {
    return this.masks.filter(m => m.closed && m.points.length >= 2);
  }

  // A mask's output point in uv
  _out(mask, pt) {
    return mask.pinned ? [pt.ox, pt.oy] : [pt.x, pt.y];
  }

  // From now on the mask's output points stay put when its input points move
  _pin(mask) {
    if (mask.pinned) return;
    for (const pt of mask.points) {
      pt.ox = pt.x;
      pt.oy = pt.y;
    }
    mask.pinned = true;
  }

  _maskOf(pt) {
    return this.masks.find(m => m.points.includes(pt));
  }

  process(graph, glCanvas) {
    const input = this.getInput(graph, 0);
    this._input = input;
    if (!input) return;
    const masks = this._closedMasks();
    for (const [mask, st] of this._states) if (!masks.includes(mask)) this._dropState(mask, st);
    if (!masks.length) {
      // No mask: the input passes through
      this._maskTex = null;
      this._composite(this.outputFBO, input, 0);
      return;
    }
    // How far past its outline a mask's coverage reaches
    const reach = 1.5 * Math.max(0, this.params.feather.value) + Math.max(0, -this.params.choke.value) + 1;
    if (this._subtract()) this._processSubtract(glCanvas, input, masks, reach);
    else this._processAdd(glCanvas, input, masks, reach);
  }

  // Add: each mask's region, through its own warp
  _processAdd(g, input, masks, reach) {
    const W = g.width, H = g.height, d = this.pixelDensity;
    const feather = Math.max(0, this.params.feather.value);
    const choke = this.params.choke.value;
    const drawn = [];
    for (const mask of masks) {
      let st = this._states.get(mask);
      if (!st) this._states.set(mask, st = {});
      const coverKey = JSON.stringify([mask.points.map(p => [p.x, p.y, p.hin, p.hout]), feather, choke, W, H, d, this._gridN]);
      if (coverKey !== st.coverKey) {
        st.grid = this._grid(mask, W, H, reach);
        st.inverse = null;
        st.coverKey = coverKey;
        st.solveKey = null;
      }
      const solveKey = coverKey + JSON.stringify(mask.pinned ? mask.points.map(p => [p.ox, p.oy]) : 0);
      if (solveKey !== st.solveKey) {
        if (st.pos && st.pos.width !== this._gridN + 1) st.pos = (st.pos.remove(), null);
        st.pos ??= this._floatFBO(this._gridN + 1);
        if (!st.pos) continue;
        const pts = [];
        for (const [x, y] of st.grid.poly) pts.push(x, y, 0, 0);
        while (pts.length < MASK_MAX_POINTS * 4) pts.push(0);
        this._solve(st, this._handles([mask]), {
          pinned: mask.pinned, levels: this._levelsN, pts, count: st.grid.poly.length, reach,
          samples: this._samples([mask], st.grid.h),
          sched: this._schedule || { iterations: ITERATIONS, omega: OMEGA, rho: RHO, start: CHEB_START },
        });
        st.solveKey = solveKey;
        st.cpu = null;
      }
      if (!st.pos) continue;
      // The output mask's own coverage, over its bounding box
      const out = this._outMask(mask);
      const outKey = JSON.stringify([out.points.map(p => [p.x, p.y, p.hin, p.hout]), feather, choke, W, H, d]);
      if (outKey !== st.outKey) {
        st.outCov ??= { a: null, b: null };
        st.outRegion = this._region(this._flatten(out, W, H, MASK_MAX_POINTS), reach);
        st.outCover = this._coverage([out], st.outRegion, st.outCov, feather, choke, COVER_MAX);
        st.outKey = outKey;
      }
      drawn.push(st);
    }

    const sh = this.warpShader;
    this.outputFBO.begin();
    g.clear();
    g.blendMode(g.BLEND);
    g.noStroke();
    g.shader(sh);
    for (const st of drawn) {
      // p5 points every sampler at an empty texture after each draw, so they
      // are set again for each (see Development Conventions)
      this._warpUniforms(sh, st, input, st.outCover, st.outRegion, 0, MAP_MESH);
      g.model(this.geometry);
    }
    this.outputFBO.end();
  }

  // Subtract: the input through one warp of the whole frame, with holes where
  // the output masks are. Every closed mask's points pin it, those not moved
  // where they are, and the frame's edge stays put, so the picture stretches
  // round a hole that moves. Cells inside the holes, where nothing shows, are
  // left out.
  _processSubtract(g, input, masks, reach) {
    const W = g.width, H = g.height, d = this.pixelDensity;
    const feather = Math.max(0, this.params.feather.value);
    const choke = this.params.choke.value;
    const outs = masks.map(m => this._outMask(m));
    const outKey = JSON.stringify([outs.map(m => m.points.map(p => [p.x, p.y, p.hin, p.hout])), feather, choke, W, H, d]);
    if (outKey !== this._outKey) {
      this._outCover = this._coverage(outs, { x: 0, y: 0, w: W, h: H }, this._outBufs, feather, choke);
      this._outKey = outKey;
    }
    const fr = this._frame ??= { flags: [] };
    const n = this._frameGridN, levels = this._frameLevelsN;
    const coverKey = JSON.stringify([masks.map(m => m.points.map(p => [p.x, p.y, p.hin, p.hout])), feather, choke, W, H, d, n, levels]);
    if (coverKey !== fr.coverKey) {
      // Over the longer side, with a spare cell before the frame and after
      const h = Math.max(W, H) / (n - 2);
      fr.grid = { origin: [-h, -h], h, n };
      const polys = masks.map(m => this._flatten(m, W, H, MASK_MAX_POINTS));
      for (let l = 0; l < levels; l++) {
        const nl = n >> l;
        const data = this._frameFlags(nl, fr.grid.origin, h * (1 << l), polys, reach, W, H);
        if (l === 0) fr.fixed = data;
        if (fr.flags[l] && fr.flags[l].width !== nl + 1) fr.flags[l] = (fr.flags[l].remove(), null);
        fr.flags[l] ??= this._floatFBO(nl + 1);
        if (fr.flags[l]) this._upload(fr.flags[l], nl + 1, nl + 1, data);
      }
      for (const f of fr.flags.splice(levels)) if (f) f.remove();
      fr.inverse = null;
      fr.coverKey = coverKey;
      fr.solveKey = null;
    }
    const handles = this._handles(masks);
    const solveKey = coverKey + JSON.stringify(handles.map(hd => [hd[2], hd[3]]));
    if (solveKey !== fr.solveKey) {
      if (fr.pos && fr.pos.width !== n + 1) fr.pos = (fr.pos.remove(), null);
      fr.pos ??= this._floatFBO(n + 1);
      if (!fr.pos || fr.flags.some(f => !f)) return;
      this._solve(fr, handles, {
        pinned: masks.some(m => m.pinned), levels, flags: fr.flags, reach,
        samples: this._samples(masks, fr.grid.h),
        sched: this._frameSchedule || { iterations: FRAME_ITERATIONS, omega: OMEGA, rho: FRAME_RHO, start: CHEB_START },
      });
      fr.solveKey = solveKey;
      fr.cpu = null;
    }

    const sh = this.warpShader;
    this.outputFBO.begin();
    g.clear();
    g.blendMode(g.BLEND);
    g.noStroke();
    g.shader(sh);
    this._warpUniforms(sh, fr, input, this._outCover, { x: 0, y: 0, w: W, h: H }, 1, MAP_FRAME_MESH);
    g.model(this.frameGeometry);
    this.outputFBO.end();
  }

  _warpUniforms(sh, st, input, cover, region, subtract, mesh) {
    const g = this.glCanvas;
    sh.setUniform('uPos', st.pos);
    sh.setUniform('tex0', input);
    sh.setUniform('uCover', cover);
    sh.setUniform('uCoverOrigin', [region.x, region.y]);
    sh.setUniform('uCoverSize', [region.w, region.h]);
    sh.setUniform('uSubtract', subtract);
    sh.setUniform('uMesh', mesh);
    sh.setUniform('uSize', st.grid.n + 1);
    sh.setUniform('uN', st.grid.n);
    sh.setUniform('uH', st.grid.h);
    sh.setUniform('uOrigin', st.grid.origin);
    sh.setUniform('uFrame', [g.width, g.height]);
  }

  // A mask on the output side: its output points, joined as its input points
  // are, a straight edge straight and a curve curved. A curve point's handles
  // go through the linear map that carries its two edges' chords onto their
  // output chords, so a mask moved, turned or scaled as a whole keeps its
  // curves exactly. Where the two chords lie nearly in line, they go through
  // the chords' mean rotation and scale.
  _outMask(mask) {
    if (!mask.pinned) return mask;
    const g = this.glCanvas;
    const W = g.width, H = g.height;
    const P = mask.points.map(p => [p.x * W, p.y * H]);
    const Q = mask.points.map(p => [p.ox * W, p.oy * H]);
    return {
      closed: mask.closed,
      points: mask.points.map((pt, i) => {
        let hin = null, hout = null;
        if (pt.hin || pt.hout) {
          const [a, b, c, d] = this._pointMap(P, Q, i);
          const map = (h) => h && [(a * h[0] * W + c * h[1] * H) / W, (b * h[0] * W + d * h[1] * H) / H];
          hin = map(pt.hin);
          hout = map(pt.hout);
        }
        return { x: pt.ox, y: pt.oy, hin, hout };
      }),
    };
  }

  // The linear map [a, b, c, d] (x' = a x + c y, y' = b x + d y) for point i's
  // handles (see _outMask)
  _pointMap(P, Q, i) {
    const n = P.length;
    const next = (i + 1) % n, prev = (i - 1 + n) % n;
    const e1 = [P[next][0] - P[i][0], P[next][1] - P[i][1]], f1 = [Q[next][0] - Q[i][0], Q[next][1] - Q[i][1]];
    const e2 = [P[prev][0] - P[i][0], P[prev][1] - P[i][1]], f2 = [Q[prev][0] - Q[i][0], Q[prev][1] - Q[i][1]];
    const det = e1[0] * e2[1] - e1[1] * e2[0];
    if (n >= 3 && Math.abs(det) > Math.sin(5 * Math.PI / 180) * Math.hypot(...e1) * Math.hypot(...e2)) {
      const a = (f1[0] * e2[1] - f2[0] * e1[1]) / det, c = (f2[0] * e1[0] - f1[0] * e2[0]) / det;
      const b = (f1[1] * e2[1] - f2[1] * e1[1]) / det, d = (f2[1] * e1[0] - f1[1] * e2[0]) / det;
      // Not where the output turns the corner inside out
      if (a * d - b * c > 0) return [a, b, c, d];
    }
    // The chords' rotation and scale, as complex ratios f / e, averaged
    let re = 0, im = 0, k = 0;
    for (const [e, f] of [[e1, f1], [e2, f2]]) {
      const ee = e[0] * e[0] + e[1] * e[1];
      if (ee < 1e-9) continue;
      re += (f[0] * e[0] + f[1] * e[1]) / ee;
      im += (f[1] * e[0] - f[0] * e[1]) / ee;
      k++;
    }
    if (!k) return [1, 0, 0, 1];
    re /= k;
    im /= k;
    return [re, im, -im, re];
  }

  // Edge i of a mask at t, 0–1, in frame pixels, as _flatten() draws it
  _edgeAt(mask, i, t, W, H) {
    const pts = mask.points;
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const p0 = [a.x * W, a.y * H], p3 = [b.x * W, b.y * H];
    if (!a.hout && !b.hin) return [p0[0] + (p3[0] - p0[0]) * t, p0[1] + (p3[1] - p0[1]) * t];
    const p1 = a.hout ? [p0[0] + a.hout[0] * W, p0[1] + a.hout[1] * H] : p0;
    const p2 = b.hin ? [p3[0] + b.hin[0] * W, p3[1] + b.hin[1] * H] : p3;
    return cubic(p0, p1, p2, p3, t);
  }

  // Points along the masks' edges, each paired with the same place on the
  // output edge, [input x, y, output x, y] in frame pixels: SAMPLE_SPACING
  // lattice cells apart, at most MAP_MAX_SAMPLES in all
  _samples(masks, h) {
    const g = this.glCanvas;
    const W = g.width, H = g.height;
    const edges = [];
    for (const mask of masks) {
      const out = this._outMask(mask);
      for (let i = 0; i < mask.points.length; i++) {
        let len = 0;
        let q = this._edgeAt(mask, i, 0, W, H);
        for (let k = 1; k <= 8; k++) {
          const r = this._edgeAt(mask, i, k / 8, W, H);
          len += Math.hypot(r[0] - q[0], r[1] - q[1]);
          q = r;
        }
        edges.push({ mask, out, i, count: Math.max(0, Math.ceil(len / (h * SAMPLE_SPACING)) - 1) });
      }
    }
    const total = edges.reduce((sum, e) => sum + e.count, 0);
    const scale = total > MAP_MAX_SAMPLES ? MAP_MAX_SAMPLES / total : 1;
    const samples = [];
    for (const e of edges) {
      const count = Math.floor(e.count * scale);
      for (let k = 1; k <= count; k++) {
        const t = k / (count + 1);
        samples.push([...this._edgeAt(e.mask, e.i, t, W, H), ...this._edgeAt(e.out, e.i, t, W, H)]);
      }
    }
    return samples;
  }

  // A region round a polygon, as far as the coverage reaches, on whole device
  // pixels so the coverage's texels are the output's pixels
  _region(poly, reach) {
    const d = this.pixelDensity;
    const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]);
    const x = Math.floor((Math.min(...xs) - reach) * d) / d, y = Math.floor((Math.min(...ys) - reach) * d) / d;
    return { x, y, w: Math.ceil((Math.max(...xs) + reach) * d) / d - x, h: Math.ceil((Math.max(...ys) + reach) * d) / d - y };
  }

  // The masks' points as pins, [input x, y, output x, y] in frame pixels
  _handles(masks) {
    const g = this.glCanvas;
    const W = g.width, H = g.height;
    return masks.flatMap(mask => mask.points.map(pt => {
      const [ox, oy] = this._out(mask, pt);
      return [pt.x * W, pt.y * H, ox * W, oy * H];
    })).slice(0, MAP_MAX_HANDLES);
  }

  // The frame lattice's marks at one level, as mapInitFrag's texels: z, a
  // cell (at its top-left corner) taking part, which it does unless it lies
  // inside a hole beyond the coverage's and the B-spline's reach; w, 1 for a
  // control point by a cell taking part, 0 for none, and −1 for one held at
  // its place, which every point whose B-spline reaches past the frame is
  _frameFlags(n, origin, h, polys, reach, W, H) {
    const cells = new Uint8Array(n * n);
    const thr = reach + 2.7072 * h;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = origin[0] + (i + 0.5) * h, y = origin[1] + (j + 0.5) * h;
        let sd = -Infinity;
        for (const poly of polys) sd = Math.max(sd, signedDistance(poly, x, y));
        cells[j * n + i] = sd < thr ? 1 : 0;
      }
    }
    const cell = (i, j) => (i >= 0 && j >= 0 && i < n && j < n ? cells[j * n + i] : 0);
    const data = new Float32Array((n + 1) * (n + 1) * 4);
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = origin[0] + i * h, y = origin[1] + j * h;
        const k = (j * (n + 1) + i) * 4;
        data[k + 2] = cell(i, j);
        const held = x < 2 * h || y < 2 * h || x > W - 2 * h || y > H - 2 * h;
        data[k + 3] = held ? -1 : (cell(i - 1, j - 1) || cell(i, j - 1) || cell(i - 1, j) || cell(i, j)) ? 1 : 0;
      }
    }
    return data;
  }

  _dropState(mask, st) {
    for (const fbo of [st.pos, st.outCov?.a, st.outCov?.b]) if (fbo) fbo.remove();
    this._states.delete(mask);
  }

  // A mask's lattice: a square over its outline as far as its coverage
  // reaches, with a spare cell each side
  _grid(mask, W, H, reach) {
    const poly = this._flatten(mask, W, H, MASK_MAX_POINTS);
    const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // On whole device pixels, so that unwarped, the coverage's texels are the
    // output's pixels
    const d = this.pixelDensity;
    const n = this._gridN;
    const side = Math.ceil((Math.max(x1 - x0, y1 - y0, 1) + 2 * reach) * n / (n - 2) * d) / d;
    const origin = [Math.floor(((x0 + x1) / 2 - side / 2) * d) / d, Math.floor(((y0 + y1) / 2 - side / 2) * d) / d];
    return { poly, side, h: side / n, n, origin };
  }

  // Three working buffers for a level of n cells a side, made when first
  // needed
  _level(n) {
    if (!this._levels.has(n)) {
      this._levels.set(n, { a: this._floatFBO(n + 1), b: this._floatFBO(n + 1), c: this._floatFBO(n + 1) });
    }
    return this._levels.get(n);
  }

  // Where pin (x, y), frame pixels, sits on the lattice: its 4 × 4 control
  // points' first index and their weights, as the shaders work it out
  _pinBasis(st, x, y) {
    const { origin, h, n } = st.grid;
    const gx = (x - origin[0]) / h, gy = (y - origin[1]) / h;
    const cx = Math.min(n - 2, Math.max(1, Math.floor(gx))), cy = Math.min(n - 2, Math.max(1, Math.floor(gy)));
    return { cx: cx - 1, cy: cy - 1, bx: bspline(gx - cx), by: bspline(gy - cy) };
  }

  // (B Bᵀ)⁻¹ for the pins, row k in texel row k, four to a texel (see
  // mapSolveFrag), by Cholesky in doubles. B leaves out the control points
  // held where they are (st.fixed), which the move can't shift.
  _pinInverse(st, handles) {
    const n = handles.length, N = MAP_MAX_HANDLES, side = st.grid.n + 1;
    const basis = handles.map(([x, y]) => {
      const b = this._pinBasis(st, x, y);
      b.w = new Float64Array(16);
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const held = st.fixed && st.fixed[((b.cy + j) * side + b.cx + i) * 4 + 3] < -0.5;
          b.w[j * 4 + i] = held ? 0 : b.bx[i] * b.by[j];
        }
      }
      return b;
    });
    const A = new Float64Array(n * n);
    for (let k = 0; k < n; k++) {
      for (let l = k; l < n; l++) {
        const p = basis[k], q = basis[l];
        let sum = 0;
        for (let j = 0; j < 4; j++) {
          const qj = p.cy + j - q.cy;
          if (qj < 0 || qj > 3) continue;
          for (let i = 0; i < 4; i++) {
            const qi = p.cx + i - q.cx;
            if (qi >= 0 && qi <= 3) sum += p.w[j * 4 + i] * q.w[qj * 4 + qi];
          }
        }
        A[k * n + l] = A[l * n + k] = sum;
      }
    }
    for (let k = 0; k < n; k++) A[k * n + k] = A[k * n + k] * (1 + PIN_RIDGE) + PIN_RIDGE_MIN;
    // A = L Lᵀ, then each column of the inverse from L
    const L = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      let d = A[j * n + j];
      for (let k = 0; k < j; k++) d -= L[j * n + k] ** 2;
      L[j * n + j] = Math.sqrt(Math.max(d, 1e-12));
      for (let i = j + 1; i < n; i++) {
        let v = A[i * n + j];
        for (let k = 0; k < j; k++) v -= L[i * n + k] * L[j * n + k];
        L[i * n + j] = v / L[j * n + j];
      }
    }
    const out = new Float32Array(N * N);
    const col = new Float64Array(n);
    for (let c = 0; c < n; c++) {
      for (let i = 0; i < n; i++) {
        let v = i === c ? 1 : 0;
        for (let k = 0; k < i; k++) v -= L[i * n + k] * col[k];
        col[i] = v / L[i * n + i];
      }
      for (let i = n - 1; i >= 0; i--) {
        let v = col[i];
        for (let k = i + 1; k < n; k++) v -= L[k * n + i] * col[k];
        col[i] = v / L[i * n + i];
      }
      for (let r = 0; r < n; r++) out[r * N + c] = col[r];
    }
    return out;
  }

  // The inverse into its texture, for this solve
  _uploadInverse(data) {
    const g = this.glCanvas;
    const N = MAP_MAX_HANDLES;
    if (!this._invFBO) {
      this._invFBO = this.createFramebuffer({ width: N / 4, height: N, density: 1, format: g.FLOAT, textureFiltering: g.NEAREST });
      this._missFBO = this.createFramebuffer({ width: N, height: 1, density: 1, format: g.FLOAT, textureFiltering: g.NEAREST });
      this._yFBO = this.createFramebuffer({ width: N, height: 1, density: 1, format: g.FLOAT, textureFiltering: g.NEAREST });
    }
    this._upload(this._invFBO, N / 4, N, data);
  }

  // Float data into a float framebuffer's texture, as Swarm uploads its agents
  _upload(fbo, w, h, data) {
    const gl = this.glCanvas.drawingContext;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const prevFlip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const prevPremul = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, fbo.colorTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremul);
  }

  // One pass of a shader over the whole of dst
  _pass(dst, sh, uniforms) {
    const g = this.glCanvas;
    dst.begin();
    g.clear();
    g.shader(sh);
    for (const [k, v] of Object.entries(uniforms)) sh.setUniform(k, v);
    this._quad(dst);
    dst.end();
    return dst;
  }

  // A warp into st.pos: from the coarsest level up, each level starting from
  // the one below, then ARAP iterations, which pull towards the pins as they
  // go; last, the exact pin step. Unpinned, it is the input's own place, which
  // the first pass gives. A mask's lattice marks its cells from its outline
  // (opts.pts, opts.count, opts.reach) and starts from the affine map that
  // best fits the pins; the frame's takes its marks from opts.flags, a
  // texture a level, and starts where it is.
  _solve(st, handles, opts) {
    const { origin, h, n: N } = st.grid;
    const { pinned, levels, sched } = opts;
    const flat = [];
    for (const hd of handles) flat.push(...hd);
    while (flat.length < MAP_MAX_HANDLES * 4) flat.push(0);
    const samples = opts.samples || [];
    if (pinned) {
      this._sampleFBO ??= this.createFramebuffer({ width: MAP_MAX_SAMPLES, height: 1, density: 1, format: this.glCanvas.FLOAT, textureFiltering: this.glCanvas.NEAREST });
      const data = new Float32Array(MAP_MAX_SAMPLES * 4);
      samples.forEach((sm, k) => data.set(sm, k * 4));
      this._upload(this._sampleFBO, MAP_MAX_SAMPLES, 1, data);
    }
    const [affX, affY] = opts.flags ? [[1, 0, 0], [0, 1, 0]]
      : fitAffine(handles.map(hd => hd.slice(0, 2)), handles.map(hd => hd.slice(2)));

    let coarse = null;
    for (let l = (pinned ? levels : 1) - 1; l >= 0; l--) {
      const n = N >> l;
      const hl = h * (1 << l);
      const lv = this._level(n);
      if (!lv.a || !lv.b || !lv.c) return;
      const iters = pinned ? sched.iterations[levels - 1 - l] : 0;
      const rho = sched.rho[levels - 1 - l];
      let cur = this._pass(pinned ? lv.a : st.pos, this.initShader, {
        // With no coarser level, a buffer this pass doesn't write stands in
        uCoarse: coarse || lv.c, uHasCoarse: coarse ? 1 : 0, uCoarseSize: coarse ? coarse.width : 1,
        uFlags: opts.flags ? opts.flags[l] : lv.c, uUseFlags: opts.flags ? 1 : 0,
        uN: n, uH: hl, uOrigin: origin, uAffX: affX, uAffY: affY,
        uReach: opts.reach, uCount: opts.count || 1, uPts: opts.pts || NO_POINTS,
      });
      if (!pinned) return;
      const pinUniforms = {
        uSize: n + 1, uN: n, uH: hl, uOrigin: origin, uHandleCount: handles.length, uHandles: flat,
        uSamples: this._sampleFBO, uSampleCount: samples.length,
      };
      let prev = cur;
      let w = 1;
      for (let i = 0; i < iters; i++) {
        const k = i - sched.start;
        w = k <= 0 || rho <= 0 ? 1 : k === 1 ? 2 / (2 - rho * rho) : 4 / (4 - rho * rho * w);
        // Three buffers turn: the one before, this one, and the next
        const next = this._pass([lv.a, lv.b, lv.c].find(f => f !== cur && f !== prev), this.smoothShader, {
          uPos: cur, uPrev: prev, uCheb: w, uOmega: sched.omega, ...pinUniforms,
        });
        prev = cur;
        cur = next;
      }
      if (l === 0) {
        st.inverse ??= this._pinInverse(st, handles);
        this._uploadInverse(st.inverse);
        this._pass(this._missFBO, this.missShader, { uPos: cur, ...pinUniforms });
        this._pass(this._yFBO, this.solveShader, { uMiss: this._missFBO, uInverse: this._invFBO, uHandleCount: handles.length });
        cur = this._pass(st.pos, this.moveShader, { uPos: cur, uY: this._yFBO, ...pinUniforms });
      }
      coarse = cur;
    }
  }

  // The solved lattice on the CPU, read back once a solve, for checking the
  // warp (see Mapping Module)
  _cpuGrid(st) {
    if (!st.cpu) {
      st.pos.loadPixels();
      st.cpu = Float32Array.from(st.pos.pixels);
    }
    return st.cpu;
  }

  // Where the warp puts frame pixel (x, y), as the mesh does
  _warpPoint(st, x, y) {
    const cpu = this._cpuGrid(st);
    const { origin, h, n } = st.grid;
    const gx = (x - origin[0]) / h, gy = (y - origin[1]) / h;
    const cx = Math.min(n - 2, Math.max(1, Math.floor(gx))), cy = Math.min(n - 2, Math.max(1, Math.floor(gy)));
    const bx = bspline(gx - cx), by = bspline(gy - cy);
    let px = 0, py = 0;
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const k = ((cy + j - 1) * (n + 1) + cx + i - 1) * 4;
        const w = bx[i] * by[j];
        px += w * cpu[k];
        py += w * cpu[k + 1];
      }
    }
    return [px, py];
  }

  // A mask's outline on the output side, in frame pixels
  _outPoly(mask) {
    const g = this.glCanvas;
    return this._flatten(this._outMask(mask), g.width, g.height, MASK_MAX_POINTS);
  }

  // - - - Fullscreen panes - - -

  // The two panes side by side, each letterboxed to the frame's shape
  _panes(canvasW, canvasH) {
    const g = this.glCanvas;
    const w = (canvasW - GAP) / 2;
    const left = letterbox(g.width, g.height, w, canvasH);
    const right = letterbox(g.width, g.height, w, canvasH);
    right.dx += w + GAP;
    return { left, right, split: w + GAP / 2 };
  }

  // MaskEditor's gestures work on the left pane
  _view(canvasW, canvasH) {
    return this._panes(canvasW, canvasH).left;
  }

  // The left pane shows the input with what the masks leave out dimmed, as
  // MaskEditor's view does, and the right pane the output
  fullscreenPanes(canvasW, canvasH) {
    const { left, right } = this._panes(canvasW, canvasH);
    // The input masks' coverage over the frame, for MaskEditor's view
    if (this._input) this._maskTex = this._buildMask(this.glCanvas);
    return [{ fbo: this.fullscreenFBO(), ...left }, { fbo: this.outputFBO, ...right }];
  }

  _inRight(mx, canvasW) {
    return mx >= this._panes(canvasW, 1).split;
  }

  // - - - Output side: mouse and keys - - -

  _hitOutPoint(view, mx, my) {
    const masks = this._closedMasks();
    for (let m = masks.length - 1; m >= 0; m--) {
      const mask = masks[m];
      for (let i = mask.points.length - 1; i >= 0; i--) {
        const [u, v] = this._out(mask, mask.points[i]);
        const [sx, sy] = this._toScreen(view, u, v);
        if (Math.hypot(mx - sx, my - sy) <= MASK_HIT) return { mask, point: mask.points[i] };
      }
    }
    return null;
  }

  _outXformBox() {
    return this._boxOf(this._outPoly(this.outXform.mask), this.outXform.angle);
  }

  _hitOutXform(view, mx, my) {
    if (!this.outXform || !this.masks.includes(this.outXform.mask)) return null;
    const box = this._outXformBox();
    for (const grip of this._xformGrips(box)) {
      const [sx, sy] = this._pxToScreen(view, grip.at);
      if (Math.hypot(mx - sx, my - sy) <= MASK_HIT) return { part: grip.part, box };
    }
    return null;
  }

  // Output points as they are now, to move from
  _outSnapshot(points) {
    return new Map([...points].map(pt => {
      const [x, y] = this._out(this._maskOf(pt), pt);
      return [pt, { x, y }];
    }));
  }

  handleMouseDown(mx, my, canvasW, canvasH, button, event) {
    if (!this._inRight(mx, canvasW)) {
      this.activePane = 'left';
      this.outDrag = null;
      super.handleMouseDown(mx, my, canvasW, canvasH, button, event);
      return;
    }
    this.activePane = 'right';
    this.drag = null;
    if (button !== 'left') return;
    const view = this._panes(canvasW, canvasH).right;
    const mods = {
      shift: Boolean(event && event.shiftKey),
      ctrl: Boolean(event && (event.ctrlKey || event.metaKey)),
    };
    const d = this.outDrag = { sx: mx, sy: my, view, mods, moved: false, kind: 'empty' };
    this.outSelected = new Set([...this.outSelected].filter(pt => this._maskOf(pt)));

    const grip = this._hitOutXform(view, mx, my);
    if (grip) {
      Object.assign(d, { kind: 'xform', part: grip.part, box: grip.box, angle0: this.outXform.angle,
        points: [...this.outXform.mask.points] });
      return;
    }
    const hit = this._hitOutPoint(view, mx, my);
    if (!hit) return;
    this.outXform = null;
    const { point } = hit;
    if (mods.ctrl) {
      this.outSelected.delete(point);
      d.kind = 'none';
      return;
    }
    if (mods.shift) {
      if (this.outSelected.has(point)) this.outSelected.delete(point);
      else this.outSelected.add(point);
    } else if (!this.outSelected.has(point)) {
      // A press on a point selects it, and a drag from it moves it at once
      this.outSelected = new Set([point]);
    }
    d.kind = this.outSelected.has(point) ? 'move' : 'none';
    d.point = point;
    d.points = [...this.outSelected];
  }

  handleMouseDrag(mx, my, canvasW, canvasH, altKey, event) {
    const d = this.outDrag;
    if (!d) {
      super.handleMouseDrag(mx, my, canvasW, canvasH, altKey, event);
      return;
    }
    if (!d.moved) {
      if (Math.hypot(mx - d.sx, my - d.sy) < MASK_DRAG) return;
      d.moved = true;
      // The first move pins the masks it touches, then works from there
      if (d.kind === 'move' || d.kind === 'xform') {
        for (const pt of d.points) this._pin(this._maskOf(pt));
        d.snap = this._outSnapshot(d.points);
      }
    }
    const g = this.glCanvas;
    const W = g.width, H = g.height;
    const view = d.view;
    const [u, v] = this._toUV(view, mx, my);
    if (d.kind === 'empty') {
      this.outBox = { x0: d.sx, y0: d.sy, x1: mx, y1: my };
    } else if (d.kind === 'move') {
      const du = (mx - d.sx) / view.dw, dv = (my - d.sy) / view.dh;
      for (const [pt, s] of d.snap) {
        pt.ox = s.x + du;
        pt.oy = s.y + dv;
      }
    } else if (d.kind === 'xform') {
      const shift = event ? Boolean(event.shiftKey) : d.mods.shift;
      const m = this._xformMatrix(d, [u * W, v * H], shift, this.outXform);
      for (const [pt, s] of d.snap) {
        const x = s.x * W, y = s.y * H;
        pt.ox = (m[0] * x + m[2] * y + m[4]) / W;
        pt.oy = (m[1] * x + m[3] * y + m[5]) / H;
      }
    }
  }

  handleMouseUp() {
    const d = this.outDrag;
    if (!d) {
      super.handleMouseUp();
      return;
    }
    const box = this.outBox;
    this.outDrag = null;
    this.outBox = null;
    if (d.kind === 'empty') {
      if (box) this._outBoxSelect(d, box);
      else if (!d.mods.shift && !d.mods.ctrl) {
        // A click on empty space adds nothing here: it clears the selection
        this.outSelected = new Set();
        this.outXform = null;
      }
    } else if (d.kind === 'move' && !d.moved && !d.mods.shift) {
      this.outSelected = new Set([d.point]);
    }
  }

  _resetOut() {
    const points = this.outXform ? this.outXform.mask.points : [...this.outSelected];
    const masks = new Set();
    for (const pt of points) {
      const mask = this._maskOf(pt);
      if (!mask || !mask.pinned) continue;
      pt.ox = pt.x;
      pt.oy = pt.y;
      masks.add(mask);
    }
    for (const mask of masks) {
      if (!mask.points.every(pt => pt.ox === pt.x && pt.oy === pt.y)) continue;
      mask.pinned = false;
      for (const pt of mask.points) {
        delete pt.ox;
        delete pt.oy;
      }
    }
    this.outDrag = null;
    this.outBox = null;
  }

  _outBoxSelect(d, b) {
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    if (!d.mods.shift && !d.mods.ctrl) this.outSelected = new Set();
    this.outXform = null;
    for (const mask of this._closedMasks()) {
      for (const pt of mask.points) {
        const [sx, sy] = this._toScreen(d.view, ...this._out(mask, pt));
        if (sx < x0 || sx > x1 || sy < y0 || sy > y1) continue;
        if (d.mods.ctrl) this.outSelected.delete(pt);
        else this.outSelected.add(pt);
      }
    }
  }

  // A double-click on an output point shows its mask's output transform box,
  // which moves the output mask and leaves the input mask where it is
  handleDoubleClick(mx, my, canvasW, canvasH) {
    if (!this._inRight(mx, canvasW)) {
      super.handleDoubleClick(mx, my, canvasW, canvasH);
      return;
    }
    const hit = this._hitOutPoint(this._panes(canvasW, canvasH).right, mx, my);
    if (!hit) return;
    this.outDrag = null;
    this.outSelected = new Set();
    this.outXform = { mask: hit.mask, angle: 0 };
  }

  // Points and masks are added and removed on the input side only. On the
  // output side, Delete and Backspace put output points back on their input
  // points: the selected ones, or every point of the mask whose output
  // transform box is showing. A mask whose output points are all back
  // follows its input points again, as before any was moved.
  handleKey(key, keyCode, p) {
    if (this.activePane === 'right') {
      if (key === 'Delete' || key === 'Backspace') this._resetOut();
      return;
    }
    super.handleKey(key, keyCode, p);
    this.outSelected = new Set([...this.outSelected].filter(pt => this._maskOf(pt)));
  }

  hideFullscreenUI() {
    super.hideFullscreenUI();
    this.outDrag = null;
    this.outBox = null;
  }

  // - - - Overlay - - -

  drawFullscreenOverlay(p) {
    const { left, right, split } = this._panes(p.width, p.height);
    super.drawFullscreenOverlay(p, left.dx, left.dy, left.dw, left.dh);

    const ctx = p.drawingContext;
    const color = `rgb(${MASK_OUTLINE.join(', ')})`;
    ctx.save();
    ctx.lineJoin = 'round';

    // The output side: the output masks, and their points, round on a curve
    // and square on a corner, as on the input side
    for (const mask of this._closedMasks()) {
      const poly = this._outPoly(mask);
      ctx.beginPath();
      poly.forEach((q, i) => (i ? ctx.lineTo(...this._pxToScreen(right, q)) : ctx.moveTo(...this._pxToScreen(right, q))));
      ctx.closePath();
      this._stroke(ctx, 1.5);
      for (const pt of mask.points) {
        const [sx, sy] = this._toScreen(right, ...this._out(mask, pt));
        const sel = this.outSelected.has(pt);
        ctx.fillStyle = sel ? color : '#000';
        ctx.strokeStyle = sel ? '#000' : color;
        ctx.lineWidth = 1;
        if (pt.hin || pt.hout) {
          ctx.beginPath();
          ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(sx - 3, sy - 3, 6, 6);
          ctx.strokeRect(sx - 2.5, sy - 2.5, 5, 5);
        }
      }
    }
    if (this.outXform && this.masks.includes(this.outXform.mask) && this.outXform.mask.closed) {
      this._drawXformBox(ctx, right, this._outXformBox());
    } else {
      this.outXform = null;
    }
    if (this.outBox) {
      const b = this.outBox;
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#000';
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([]);
    }

    // The divider and the panes' names
    ctx.fillStyle = '#444';
    ctx.fillRect(split - 1, 0, 2, p.height);
    ctx.font = '12px LichenUI, sans-serif';
    for (const [label, pane] of [['Input', left], ['Output', right]]) {
      const x = pane.dx + 8, y = pane.dy + 8;
      const w = ctx.measureText(label).width + 12;
      ctx.fillStyle = 'rgba(26, 26, 42, 0.85)';
      ctx.fillRect(x, y, w, 18);
      ctx.fillStyle = '#aaa';
      ctx.fillText(label, x + 6, y + 13);
    }
    ctx.restore();
  }

  // - - - Patches - - -

  // MaskEditor's masks, and each pinned mask's output points as out: [[x, y], ...]
  saveState() {
    const state = super.saveState();
    if (!state) return null;
    state.masks.forEach((m, i) => {
      const mask = this.masks[i];
      if (mask.pinned) m.out = mask.points.map(pt => [pt.ox, pt.oy]);
    });
    return state;
  }

  loadState(state) {
    super.loadState(state);
    const saved = state && Array.isArray(state.masks) ? state.masks.filter(m => m && Array.isArray(m.points)) : [];
    this.masks.forEach((mask, i) => {
      const out = saved[i] && saved[i].out;
      if (!Array.isArray(out) || out.length !== mask.points.length) return;
      if (!out.every(o => Array.isArray(o) && o.length === 2 && o.every(Number.isFinite))) return;
      mask.points.forEach((pt, k) => { [pt.ox, pt.oy] = out[k]; });
      mask.pinned = true;
    });
    this.outSelected = new Set();
    this.outXform = null;
  }

  dispose() {
    for (const [mask, st] of this._states) this._dropState(mask, st);
    for (const lv of this._levels.values()) for (const fbo of [lv.a, lv.b, lv.c]) if (fbo) fbo.remove();
    this._levels.clear();
    for (const fbo of [this._invFBO, this._missFBO, this._yFBO, this._sampleFBO, this._outBufs.a, this._outBufs.b,
      this._frame?.pos, ...(this._frame?.flags || [])]) if (fbo) fbo.remove();
    this._frame = null;
    this.glCanvas.freeGeometry(this.geometry);
    this.glCanvas.freeGeometry(this.frameGeometry);
    super.dispose();
  }
}

registerModule('Mapping', MappingModule);
