// ScreenBlend: screens four neighbours onto the source across its edges, each
// painted onward over the source by Inpainter's membrane fill (LaplaceFill).
//
// A side's domain is a strip of the neighbour, B pixels deep, beside a hole
// of B pixels, the band it lays over the source: for the top input its bottom
// rows with the band under them, for the bottom input its top rows with the
// band above, for the left input its right columns with the band to their
// right, and for the right input its left columns with the band to their
// left. The fill carries the strip's edge into the hole and softens it with
// distance, the way Laplace's equation does: fine detail dies out within its
// own width of the edge and broad colour carries on.
//
// Opposite sides share one solve. Top and bottom lie down one buffer, the
// top's domain reflected, as [top band | top strip | bottom strip | bottom
// band], and left and right across another. Known pixels are fixed, so the
// two holes, which meet only across the two strips, don't reach each other,
// and each band's far edge is the buffer's, left free as the frame's edges
// are in Inpainter. Two solves a frame instead of four, since the solver's
// passes, not its pixels, take the time.
//
// Over the source a neighbour's weight is 1 at the edge and eases to 0 at its
// reach (1 - smoothstep, flat at both ends). Screen is commutative, so the
// four weighted fills fold into one product, and the corners, where two
// overlap, need nothing of their own:
//   out = 1 - (1 - source) * prod(1 - w_side * fill_side)
// The fills are opaque, so alpha is screened with each side's weight.
// Within a framebuffer vTexCoord.y = 0 is the top of the displayed picture
// (see Framebuffer Orientation).

// Seeds a pair's buffer for LaplaceFill. p runs down it (top and bottom) or
// across it (left and right), in pixels: the first side's band is [0, B1),
// its strip the next S1, the second's strip the S2 after that, and its band
// B2 to the end. Strips hold known colour and bands are holes.
export const screenBlendSeedFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;  // the first side's neighbour, top or left
uniform sampler2D tex1;  // the second's, bottom or right
uniform float uAxis;     // 0 the buffer runs down (top, bottom), 1 across
uniform vec4 uLayout;    // B1, B2, the buffer's depth, the neighbours' length
uniform vec2 uStrips;    // S1, S2

void main() {
  float B1 = uLayout.x;
  float B2 = uLayout.y;
  float N = uLayout.w;
  float p = (uAxis < 0.5 ? vTexCoord.y : vTexCoord.x) * uLayout.z;
  float mid = B1 + uStrips.x;  // where the two strips meet
  float end = mid + uStrips.y;  // where the second band starts
  float known = step(B1, p) * (1.0 - step(end, p));
  // Each strip runs away from the seam it shares with its band: from the
  // first neighbour's far edge (n = N) and the second's near one (n = 0)
  float n1 = (N + B1 - p) / N;
  float n2 = (end - p) / N;
  vec2 uv1 = uAxis < 0.5 ? vec2(vTexCoord.x, n1) : vec2(n1, vTexCoord.y);
  vec2 uv2 = uAxis < 0.5 ? vec2(vTexCoord.x, n2) : vec2(n2, vTexCoord.y);
  vec3 col = p < mid ? texture2D(tex0, uv1).rgb : texture2D(tex1, uv2).rgb;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * known, known);
}
`;

export const screenBlendFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tSource;
uniform sampler2D tVert;   // top and bottom, solved
uniform sampler2D tHoriz;  // left and right, solved
uniform float hasSource;
uniform vec4 reach;   // top, right, bottom, left, in units of the short side
uniform vec4 gain;    // 1 where a side is cabled and reaches in, else 0
uniform vec2 aspect;  // frame width and height over its short side
uniform vec4 mapA;    // where each side is read in its pair's buffer, along
uniform vec4 mapB;    // its axis: mapA + mapB * (the output's coordinate on it)

void main() {
  vec2 uv = vTexCoord;

  // Distance to each edge, in units of the short side, so every band is
  // as thick in pixels as the others at the same reach.
  vec4 d = vec4(uv.y, 1.0 - uv.x, 1.0 - uv.y, uv.x) * aspect.yxyx;
  vec4 x = clamp(d / max(reach, 1e-4), 0.0, 1.0);
  vec4 w = gain * (1.0 - x * x * (3.0 - 2.0 * x));

  vec4 t = mapA + mapB * uv.yxyx;
  vec4 inv = vec4(1.0) - hasSource * texture2D(tSource, uv);
  inv *= vec4(1.0) - w.x * vec4(texture2D(tVert, vec2(uv.x, t.x)).rgb, 1.0);
  inv *= vec4(1.0) - w.y * vec4(texture2D(tHoriz, vec2(t.y, uv.y)).rgb, 1.0);
  inv *= vec4(1.0) - w.z * vec4(texture2D(tVert, vec2(uv.x, t.z)).rgb, 1.0);
  inv *= vec4(1.0) - w.w * vec4(texture2D(tHoriz, vec2(t.w, uv.y)).rgb, 1.0);

  gl_FragColor = clamp(vec4(1.0) - inv, 0.0, 1.0);
}
`;
