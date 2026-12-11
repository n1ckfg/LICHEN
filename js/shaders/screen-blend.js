// ScreenBlend: screens four neighbours onto the source across its edges, each
// painted onward over the source by Inpainter's membrane fill (LaplaceFill).
//
// Each side is solved in a domain of its own, as long across as the frame
// edge it meets. Along the other axis it holds a strip of the neighbour, B
// pixels of it, next to a hole of B pixels, the band it lays over the source.
// For the top input the strip is its bottom rows, with the band under them;
// for the bottom input its top rows, with the band above; for the left input
// its right columns, with the band to their right; for the right input its
// left columns, with the band to their left. The fill carries the strip's
// edge into the hole and softens it with distance, the way Laplace's equation
// does: fine detail dies out within its own width of the edge and broad
// colour carries on. The hole's far edge is free, as the frame's are in
// Inpainter.
//
// Over the source a neighbour's weight is 1 at the edge and eases to 0 at its
// reach (1 - smoothstep, flat at both ends). Screen is commutative, so the
// four weighted fills fold into one product, and the corners, where two
// overlap, need nothing of their own:
//   out = 1 - (1 - source) * prod(1 - w_side * fill_side)
// The fills are opaque, so alpha is screened with each side's weight.
// Within a framebuffer vTexCoord.y = 0 is the top of the displayed picture
// (see Framebuffer Orientation).

// Seeds one side's domain for LaplaceFill: the neighbour's strip as known
// colour, the band as a hole. t runs along the domain's axis, 0 to 1.
export const screenBlendSeedFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;  // the neighbour
uniform float uAxis;     // 0 the domain runs down (top, bottom), 1 across
uniform vec2 uKnown;     // the span of t that is the neighbour's strip
uniform vec2 uMap;       // the neighbour's coordinate along the axis, x + t * y

void main() {
  float t = uAxis < 0.5 ? vTexCoord.y : vTexCoord.x;
  float known = step(uKnown.x, t) * step(t, uKnown.y);
  float n = uMap.x + t * uMap.y;
  vec2 uv = uAxis < 0.5 ? vec2(vTexCoord.x, n) : vec2(n, vTexCoord.y);
  vec3 col = clamp(texture2D(tex0, uv).rgb, 0.0, 1.0);
  gl_FragColor = vec4(col * known, known);
}
`;

export const screenBlendFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tSource;
uniform sampler2D tTop;     // each side's solved domain
uniform sampler2D tRight;
uniform sampler2D tBottom;
uniform sampler2D tLeft;
uniform float hasSource;
uniform vec4 reach;   // top, right, bottom, left, in units of the short side
uniform vec4 gain;    // 1 where a side is cabled and reaches in, else 0
uniform vec2 aspect;  // frame width and height over its short side
uniform vec4 mapA;    // where each side's domain is read along its axis:
uniform vec4 mapB;    // mapA + mapB * (the output's coordinate on that axis)

void main() {
  vec2 uv = vTexCoord;

  // Distance to each edge, in units of the short side, so every band is
  // as thick in pixels as the others at the same reach.
  vec4 d = vec4(uv.y, 1.0 - uv.x, 1.0 - uv.y, uv.x) * aspect.yxyx;
  vec4 x = clamp(d / max(reach, 1e-4), 0.0, 1.0);
  vec4 w = gain * (1.0 - x * x * (3.0 - 2.0 * x));

  vec4 t = mapA + mapB * uv.yxyx;
  vec4 inv = vec4(1.0) - hasSource * texture2D(tSource, uv);
  inv *= vec4(1.0) - w.x * vec4(texture2D(tTop, vec2(uv.x, t.x)).rgb, 1.0);
  inv *= vec4(1.0) - w.y * vec4(texture2D(tRight, vec2(t.y, uv.y)).rgb, 1.0);
  inv *= vec4(1.0) - w.z * vec4(texture2D(tBottom, vec2(uv.x, t.z)).rgb, 1.0);
  inv *= vec4(1.0) - w.w * vec4(texture2D(tLeft, vec2(t.w, uv.y)).rgb, 1.0);

  gl_FragColor = clamp(vec4(1.0) - inv, 0.0, 1.0);
}
`;
