// The Mapping module's passes (see Mapping Module in ARCHITECTURE.md): an
// as-rigid-as-possible (ARAP) solve of each mask's warp on a grid, and the
// warp itself.
//
// Each mask's warp is a uniform cubic B-spline over a square lattice on its
// input region: MAP_GRID cells a side, cell size uH frame pixels, control
// point (0, 0) at uOrigin. A level's control points are a float framebuffer
// of (N + 1) × (N + 1) texels, one a point, addressed by gl_FragCoord (see
// Framebuffer Orientation in ARCHITECTURE.md): xy is the point's place in
// frame pixels, z is 1 when the cell whose top-left corner it is takes part,
// and w is 1 when any cell round it does. ARAP is solved on the lattice, where
// the mask's points, as pins, hold firmly; the B-spline makes the warp smooth
// everywhere, pins included.
import { MASK_MAX_POINTS } from './mapping-mask.js';

// Lattice cells a side on the finest level. Coarser levels halve it, down to
// MAP_GRID >> (MAP_LEVELS - 1). The mask spans all but the outer cell each
// side, so every point of it has its 4 × 4 control points.
export const MAP_GRID = 24;
export const MAP_LEVELS = 3;
// Cells a side of the mesh that draws a mask's warp
export const MAP_MESH = 64;

// Subtract warps the whole frame (see Mapping Module): a lattice of this many
// cells a side over the frame's longer side, its levels, and its mesh
export const MAP_FRAME_GRID = 48;
export const MAP_FRAME_LEVELS = 4;
export const MAP_FRAME_MESH = 128;

// The most of a mask's points that pin its warp. Each is one uniform vector.
export const MAP_MAX_HANDLES = 128;
// The most points along the masks' edges that pull the warp onto the output
// masks' edges, one texel each (see mapSmoothFrag)
export const MAP_MAX_SAMPLES = 256;

// Distance to the mask's outline, and the B-spline's weights
const COMMON = `
// The uniform cubic B-spline's four weights at t in a cell
vec4 bspline(float t) {
  float t2 = t * t, t3 = t2 * t, s = 1.0 - t;
  return vec4(s * s * s, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) / 6.0;
}
// Weight k (0–3) of four, without indexing by a variable
float pick(vec4 b, float k) {
  return dot(b, vec4(equal(vec4(0.0, 1.0, 2.0, 3.0), vec4(k))));
}
// The signed distance's share of one edge (inside positive, nonzero rule)
void edgeAt(vec2 p, vec2 a, vec2 b, inout float d2, inout float wind) {
  vec2 e = b - a;
  vec2 w = p - a;
  float t = clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
  vec2 r = w - e * t;
  d2 = min(d2, dot(r, r));
  float side = e.x * w.y - e.y * w.x;
  if (a.y <= p.y && b.y > p.y && side > 0.0) wind += 1.0;
  else if (a.y > p.y && b.y <= p.y && side < 0.0) wind -= 1.0;
}
float signedDist(float d2, float wind) {
  return (abs(wind) > 0.5 ? 1.0 : -1.0) * sqrt(d2);
}
`;

// A level's starting control points: the coarser level's, bilinearly, or with
// none the affine map that best fits the pins. It also marks the cells that
// take part: those within the coverage's reach of the mask, and two more
// cells, the B-spline's reach. With uUseFlags it takes the marks from uFlags
// instead, where the frame's lattice has them from the CPU.
export const mapInitFrag = `
precision highp float;
uniform sampler2D uFlags;
uniform float uUseFlags;
uniform sampler2D uCoarse;
uniform float uHasCoarse;
uniform float uCoarseSize;   // the coarser level's texels a side
uniform float uN;            // this level's cells a side
uniform float uH;
uniform vec2 uOrigin;
uniform vec3 uAffX;          // x' = dot(uAffX, vec3(x, y, 1))
uniform vec3 uAffY;
uniform float uReach;
uniform int uCount;
uniform vec4 uPts[${MASK_MAX_POINTS}];
${COMMON}
vec2 coarse(vec2 k) {
  return texture2D(uCoarse, (k + 0.5) / uCoarseSize).xy;
}

void main() {
  vec2 ij = floor(gl_FragCoord.xy);
  vec2 rest = uOrigin + ij * uH;
  vec2 pos;
  if (uHasCoarse > 0.5) {
    vec2 kc = ij * 0.5;
    vec2 k0 = floor(kc);
    vec2 f = kc - k0;
    vec2 k1 = min(k0 + 1.0, vec2(uCoarseSize - 1.0));
    pos = mix(mix(coarse(k0), coarse(vec2(k1.x, k0.y)), f.x),
              mix(coarse(vec2(k0.x, k1.y)), coarse(k1), f.x), f.y);
  } else {
    pos = vec2(dot(uAffX, vec3(rest, 1.0)), dot(uAffY, vec3(rest, 1.0)));
  }
  if (uUseFlags > 0.5) {
    vec4 f = texture2D(uFlags, (ij + 0.5) / (uN + 1.0));
    // A held point stays exactly at its place
    gl_FragColor = vec4(f.w < -0.5 ? rest : pos, f.zw);
    return;
  }

  // The four cells round this vertex, by their centres: top-left, top-right,
  // bottom-left and bottom-right, the last being the cell it is the corner of
  vec2 h2 = vec2(0.5 * uH);
  vec2 c0 = rest - h2, c1 = rest + vec2(h2.x, -h2.y), c2 = rest + vec2(-h2.x, h2.y), c3 = rest + h2;
  float d0 = 1e12, d1 = 1e12, d2 = 1e12, d3 = 1e12;
  float w0 = 0.0, w1 = 0.0, w2 = 0.0, w3 = 0.0;
  vec2 first = uPts[0].xy;
  vec2 prev = first;
  for (int i = 1; i < ${MASK_MAX_POINTS}; i++) {
    if (i >= uCount) break;
    vec2 q = uPts[i].xy;
    edgeAt(c0, prev, q, d0, w0);
    edgeAt(c1, prev, q, d1, w1);
    edgeAt(c2, prev, q, d2, w2);
    edgeAt(c3, prev, q, d3, w3);
    prev = q;
  }
  edgeAt(c0, prev, first, d0, w0);
  edgeAt(c1, prev, first, d1, w1);
  edgeAt(c2, prev, first, d2, w2);
  edgeAt(c3, prev, first, d3, w3);
  float thr = -(uH * 2.7072 + uReach);
  float lastCell = uN - 1.0;
  bool okL = ij.x >= 1.0, okR = ij.x <= lastCell, okT = ij.y >= 1.0, okB = ij.y <= lastCell;
  bool a0 = okL && okT && signedDist(d0, w0) > thr;
  bool a1 = okR && okT && signedDist(d1, w1) > thr;
  bool a2 = okL && okB && signedDist(d2, w2) > thr;
  bool a3 = okR && okB && signedDist(d3, w3) > thr;
  gl_FragColor = vec4(pos, a3 ? 1.0 : 0.0, (a0 || a1 || a2 || a3) ? 1.0 : 0.0);
}
`;

// The pins: each moves its 4 × 4 control points the least that puts the
// B-spline at the pin's place, in proportion to their weights. A point under
// several pins takes the average of their moves, which stays stable, and
// passes again close what is left. The masks' points pin exactly, in the end
// (see mapMissFrag); points along their edges (uSamples) only pull, so that
// the picture follows the output masks' edges as well as the lattice can
// bend. A control point marked w = −1 is held where it is (the frame's edge,
// in Subtract) and takes no move.
const PIN_MOVE = `
uniform vec2 uOrigin;
uniform int uHandleCount;
uniform vec4 uHandles[${MAP_MAX_HANDLES}];   // the pin's place in the input, then in the output
uniform sampler2D uSamples;                  // the same, a texel each
uniform int uSampleCount;
${COMMON}
void pull(vec4 hd, vec2 ij, inout vec2 move, inout float pins) {
  vec2 g = (hd.xy - uOrigin) / uH;
  vec2 cell = clamp(floor(g), 1.0, uN - 2.0);
  vec2 k = ij - cell + 1.0;
  if (k.x < 0.0 || k.y < 0.0 || k.x > 3.0 || k.y > 3.0) return;
  vec4 bx = bspline(g.x - cell.x), by = bspline(g.y - cell.y);
  vec2 at = vec2(0.0);
  for (int y = 0; y < 4; y++) {
    vec2 row = vec2(0.0);
    for (int x = 0; x < 4; x++) row += bx[x] * P(cell + vec2(float(x) - 1.0, float(y) - 1.0)).xy;
    at += by[y] * row;
  }
  float norm = dot(bx, bx) * dot(by, by);
  move += pick(bx, k.x) * pick(by, k.y) * (hd.zw - at) / norm;
  pins += 1.0;
}
vec2 pinMove(vec2 ij) {
  vec2 move = vec2(0.0);
  if (P(ij).w < -0.5) return move;
  float pins = 0.0;
  for (int i = 0; i < ${MAP_MAX_HANDLES}; i++) {
    if (i >= uHandleCount) break;
    pull(uHandles[i], ij, move, pins);
  }
  for (int i = 0; i < ${MAP_MAX_SAMPLES}; i++) {
    if (i >= uSampleCount) break;
    pull(texture2D(uSamples, vec2((float(i) + 0.5) / ${MAP_MAX_SAMPLES}.0, 0.5)), ij, move, pins);
  }
  return move / max(pins, 1.0);
}
`;

// One ARAP iteration on the lattice. Every cell taking part fits the rotation
// that best carries its rest square onto its four corners (the local step).
// Every control point then moves towards where each of its cells' other
// corners, carried by that cell's rotation, put it (a damped Jacobi step of
// the global solve), and the pins pull it, from the same positions; then
// Chebyshev acceleration (Wang 2015).
export const mapSmoothFrag = `
precision highp float;
uniform sampler2D uPos;
uniform sampler2D uPrev;     // the iteration before, for the Chebyshev step
uniform float uCheb;         // its weight; 1 is a plain step
uniform float uSize;         // texels a side, N + 1
uniform float uN;
uniform float uH;
uniform float uOmega;

vec4 P(vec2 k) {
  return texture2D(uPos, (k + 0.5) / uSize);
}
${PIN_MOVE}
vec2 rot(vec2 r, vec2 v) {
  return vec2(r.x * v.x - r.y * v.y, r.y * v.x + r.x * v.y);
}
// A cell's best rotation as (cos, sin), from its corners top-left, top-right,
// bottom-left and bottom-right. The rest square's corners sum to 0, so the
// corners need no centring.
vec2 cellRot(vec2 a, vec2 b, vec2 c, vec2 d) {
  float dt = (-a.x - a.y) + (b.x - b.y) + (-c.x + c.y) + (d.x + d.y);
  float cr = (a.x - a.y) + (b.x + b.y) + (-c.x - c.y) + (-d.x + d.y);
  float l = length(vec2(dt, cr));
  return l > 1e-9 ? vec2(dt, cr) / l : vec2(1.0, 0.0);
}
// A cell's share of the Jacobi step: where its other three corners put this
// point (rest corner rs, one of (0,0), (h,0), (0,h), (h,h))
void cellTerm(vec4 a, vec4 b, vec4 c, vec4 d, vec2 self, vec2 rs, inout vec2 sum, inout float cnt) {
  vec2 r = cellRot(a.xy, b.xy, c.xy, d.xy);
  sum += a.xy + b.xy + c.xy + d.xy - self + rot(r, 4.0 * rs - vec2(2.0 * uH));
  cnt += 3.0;
}

void main() {
  vec2 ij = floor(gl_FragCoord.xy);
  vec4 s = P(ij);
  if (s.w < 0.5) {
    gl_FragColor = vec4(s.xy + pinMove(ij), s.zw);
    return;
  }
  vec4 mm = P(ij + vec2(-1.0, -1.0)), zm = P(ij + vec2(0.0, -1.0)), pm = P(ij + vec2(1.0, -1.0));
  vec4 mz = P(ij + vec2(-1.0, 0.0)),                                pz = P(ij + vec2(1.0, 0.0));
  vec4 mp = P(ij + vec2(-1.0, 1.0)), zp = P(ij + vec2(0.0, 1.0)),  pp = P(ij + vec2(1.0, 1.0));
  bool okL = ij.x >= 1.0, okR = ij.x <= uN - 1.0, okT = ij.y >= 1.0, okB = ij.y <= uN - 1.0;
  vec2 sum = vec2(0.0);
  float cnt = 0.0;
  // A cell's flag is on its top-left corner
  if (okL && okT && mm.z > 0.5) cellTerm(mm, zm, mz, s, s.xy, vec2(uH, uH), sum, cnt);
  if (okR && okT && zm.z > 0.5) cellTerm(zm, pm, s, pz, s.xy, vec2(0.0, uH), sum, cnt);
  if (okL && okB && mz.z > 0.5) cellTerm(mz, s, mp, zp, s.xy, vec2(uH, 0.0), sum, cnt);
  if (okR && okB && s.z > 0.5) cellTerm(s, pz, zp, pp, s.xy, vec2(0.0), sum, cnt);
  vec2 p = cnt > 0.0 ? mix(s.xy, sum / cnt, uOmega) : s.xy;
  // The pins' pull, from the same positions
  p += pinMove(ij);
  vec2 prev = texture2D(uPrev, (ij + 0.5) / uSize).xy;
  gl_FragColor = vec4(uCheb * (p - prev) + prev, s.zw);
}
`;


// The exact pin step, after the last iteration. The pins' constraints are
// linear in the control points (B x = t), so the least move that meets them
// all is Bᵀ (B Bᵀ)⁻¹ (t − B x). (B Bᵀ)⁻¹ depends only on where the pins are
// in the input, so the CPU works it out and the GPU applies it in three
// passes: each pin's miss, then y = (B Bᵀ)⁻¹ times the misses, then the move.

// Each pin's miss, one texel a pin, in a MAP_MAX_HANDLES × 1 target
export const mapMissFrag = `
precision highp float;
uniform sampler2D uPos;
uniform float uSize;
uniform float uN;
uniform float uH;
uniform vec2 uOrigin;
uniform int uHandleCount;
uniform vec4 uHandles[${MAP_MAX_HANDLES}];
${COMMON}
void main() {
  float k = floor(gl_FragCoord.x);
  vec4 hd = vec4(0.0);
  for (int i = 0; i < ${MAP_MAX_HANDLES}; i++) {
    if (i >= uHandleCount) break;
    if (float(i) == k) hd = uHandles[i];
  }
  if (k >= float(uHandleCount)) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec2 g = (hd.xy - uOrigin) / uH;
  vec2 cell = clamp(floor(g), 1.0, uN - 2.0);
  vec4 bx = bspline(g.x - cell.x), by = bspline(g.y - cell.y);
  vec2 at = vec2(0.0);
  for (int y = 0; y < 4; y++) {
    vec2 row = vec2(0.0);
    for (int x = 0; x < 4; x++) row += bx[x] * texture2D(uPos, (cell + vec2(float(x) - 0.5, float(y) - 0.5)) / uSize).xy;
    at += by[y] * row;
  }
  gl_FragColor = vec4(hd.zw - at, 0.0, 1.0);
}
`;

// y = (B Bᵀ)⁻¹ times the misses. uInverse holds row k of the matrix in row k,
// four to a texel.
export const mapSolveFrag = `
precision highp float;
uniform sampler2D uMiss;
uniform sampler2D uInverse;
uniform int uHandleCount;
void main() {
  float k = floor(gl_FragCoord.x);
  vec2 y = vec2(0.0);
  for (int l = 0; l < ${MAP_MAX_HANDLES}; l++) {
    if (l >= uHandleCount) break;
    float fl = float(l);
    vec4 m = texture2D(uInverse, vec2((floor(fl / 4.0) + 0.5) / ${MAP_MAX_HANDLES / 4}.0, (k + 0.5) / ${MAP_MAX_HANDLES}.0));
    float w = dot(m, vec4(equal(vec4(0.0, 1.0, 2.0, 3.0), vec4(mod(fl, 4.0)))));
    y += w * texture2D(uMiss, vec2((fl + 0.5) / ${MAP_MAX_HANDLES}.0, 0.5)).xy;
  }
  gl_FragColor = vec4(y, 0.0, 1.0);
}
`;

// The move: each control point takes Bᵀ y
export const mapMoveFrag = `
precision highp float;
uniform sampler2D uPos;
uniform sampler2D uY;
uniform float uSize;
uniform float uN;
uniform float uH;
uniform vec2 uOrigin;
uniform int uHandleCount;
uniform vec4 uHandles[${MAP_MAX_HANDLES}];
${COMMON}
void main() {
  vec2 ij = floor(gl_FragCoord.xy);
  vec4 s = texture2D(uPos, (ij + 0.5) / uSize);
  vec2 move = vec2(0.0);
  if (s.w < -0.5) {
    gl_FragColor = s;
    return;
  }
  for (int i = 0; i < ${MAP_MAX_HANDLES}; i++) {
    if (i >= uHandleCount) break;
    vec2 g = (uHandles[i].xy - uOrigin) / uH;
    vec2 cell = clamp(floor(g), 1.0, uN - 2.0);
    vec2 k = ij - cell + 1.0;
    if (k.x < 0.0 || k.y < 0.0 || k.x > 3.0 || k.y > 3.0) continue;
    vec2 y = texture2D(uY, vec2((float(i) + 0.5) / ${MAP_MAX_HANDLES}.0, 0.5)).xy;
    move += pick(bspline(g.x - cell.x), k.x) * pick(bspline(g.y - cell.y), k.y) * y;
  }
  gl_FragColor = vec4(s.xy + move, s.zw);
}
`;

// The warp: a uMesh × uMesh mesh over the lattice's square, each vertex
// placed by the B-spline and taking the input from where it was. aPosition.xy
// is the vertex's (i, j).
export const mapWarpVert = `
precision highp float;
attribute vec3 aPosition;
uniform sampler2D uPos;
uniform float uSize;
uniform float uN;
uniform float uH;
uniform vec2 uOrigin;
uniform vec2 uFrame;         // the frame's logical size
uniform float uMesh;
uniform vec2 uCoverOrigin;   // the output coverage's region, frame pixels
uniform vec2 uCoverSize;
varying vec2 vInUV;
varying vec2 vOutUV;
${COMMON}

void main() {
  vec2 uv = aPosition.xy / uMesh;
  vec2 g = uv * uN;
  vec2 cell = clamp(floor(g), 1.0, uN - 2.0);
  vec4 bx = bspline(g.x - cell.x), by = bspline(g.y - cell.y);
  vec2 p = vec2(0.0);
  for (int y = 0; y < 4; y++) {
    vec2 row = vec2(0.0);
    for (int x = 0; x < 4; x++) row += bx[x] * texture2D(uPos, (cell + vec2(float(x) - 0.5, float(y) - 0.5)) / uSize).xy;
    p += by[y] * row;
  }
  vInUV = (uOrigin + g * uH) / uFrame;
  vOutUV = (p - uCoverOrigin) / uCoverSize;
  // gl_FragCoord.y = 0 is the top of a framebuffer
  gl_Position = vec4(p / uFrame * 2.0 - 1.0, 0.0, 1.0);
}
`;

// The warped input through the output masks' coverage, where the fragment
// lands, so the picture's edge is the output masks' own: Add, the mask's own
// coverage; Subtract, one minus every mask's. Past the input's edge there is
// nothing, rather than its edge pixels drawn out. Premultiplied, for p5's
// BLEND.
export const mapWarpFrag = `
precision highp float;
uniform sampler2D tex0;
uniform sampler2D uCover;
uniform float uSubtract;
varying vec2 vInUV;
varying vec2 vOutUV;

void main() {
  float cover = texture2D(uCover, vOutUV).r;
  if (uSubtract > 0.5) cover = 1.0 - cover;
  vec2 inside = step(0.0, vInUV) * step(vInUV, vec2(1.0));
  gl_FragColor = texture2D(tex0, vInUV) * (cover * inside.x * inside.y);
}
`;
