// ScreenBlend: screens four neighbours onto the source across its edges.
//
// Each neighbour overlaps the source by its reach, unflipped, as adjacent
// projections overlap in edge blending: the top input's bottom strip lies over
// the source's top band, the bottom input's top strip over its bottom band,
// the left input's right strip over its left band and the right input's left
// strip over its right band. A neighbour's weight is 1 at the source's edge
// and eases to 0 at its reach (1 - smoothstep, flat at both ends), where the
// neighbour's own edge lies, so that edge never shows. Screen is commutative,
// so the four weighted neighbours fold into one product and the corners,
// where two overlap, need nothing of their own:
//   out = 1 - (1 - source) * prod(1 - w_side * side)
// Alpha is screened the same way. Within a framebuffer vTexCoord.y = 0 is the
// top of the displayed picture (see Framebuffer Orientation).
export const screenBlendFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tSource;
uniform sampler2D tTop;
uniform sampler2D tRight;
uniform sampler2D tBottom;
uniform sampler2D tLeft;
uniform float hasSource;
uniform vec4 reach;   // top, right, bottom, left, in units of the short side
uniform vec4 gain;    // 1 where a side is cabled and reaches in, else 0
uniform vec2 aspect;  // frame width and height over its short side

void main() {
  vec2 uv = vTexCoord;

  // Distance to each edge, in units of the short side, so every band is
  // as thick in pixels as the others at the same reach.
  vec4 d = vec4(uv.y, 1.0 - uv.x, 1.0 - uv.y, uv.x) * aspect.yxyx;
  vec4 x = clamp(d / max(reach, 1e-4), 0.0, 1.0);
  vec4 w = gain * (1.0 - x * x * (3.0 - 2.0 * x));

  // Each neighbour shifted so its far strip, as wide as the band, covers it
  vec4 r = reach / aspect.yxyx;  // the reach in uv along each side's axis
  vec2 topUV = vec2(uv.x, uv.y + 1.0 - r.x);
  vec2 rightUV = vec2(uv.x - 1.0 + r.y, uv.y);
  vec2 bottomUV = vec2(uv.x, uv.y - 1.0 + r.z);
  vec2 leftUV = vec2(uv.x + 1.0 - r.w, uv.y);

  vec4 inv = vec4(1.0) - hasSource * texture2D(tSource, uv);
  inv *= vec4(1.0) - w.x * texture2D(tTop, topUV);
  inv *= vec4(1.0) - w.y * texture2D(tRight, rightUV);
  inv *= vec4(1.0) - w.z * texture2D(tBottom, bottomUV);
  inv *= vec4(1.0) - w.w * texture2D(tLeft, leftUV);

  gl_FragColor = clamp(vec4(1.0) - inv, 0.0, 1.0);
}
`;
