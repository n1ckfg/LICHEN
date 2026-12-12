// The Mapping module's mask passes (see Mapping Module in ARCHITECTURE.md). Every pass
// addresses its target through vTexCoord, which runs top-down inside a
// framebuffer, so the masks' points are in frame pixels with y down.

// The most points of one mask, one uniform vector each. A mask with more is
// flattened coarser to fit (MaskEditor._flatten). This stays under the 224
// vectors WebGL promises a fragment shader, with room for the rest.
export const MASK_MAX_POINTS = 192;

// The widest Gaussian the feather pass runs, in its own texels. A wider
// feather runs at a coarser scale, so it never takes more than
// 3 × this taps either side.
export const MASK_BLUR_MAX_SIGMA = 8;

// The coverage of one closed mask, a polygon of points in frame pixels. It is
// drawn over the mask's bounding box only, with LIGHTEST (max) blending, so
// masks union by the max of their coverage. A pixel's signed distance to the
// polygon (inside positive, by the nonzero rule) is moved in by Choke and
// becomes coverage over one of this target's pixels, so edges are
// antialiased at any Choke. The quad covers only the box, so the pixel's
// place comes from gl_FragCoord, whose y = 0 is the top of the picture in a
// framebuffer (see Framebuffer Orientation in ARCHITECTURE.md).
export const maskShapeFrag = `
precision highp float;
uniform vec2 uOrigin;        // the frame pixel at this target's corner
uniform vec2 uPxScale;       // this target's pixels per logical pixel, across and down
uniform float uChoke;        // logical pixels: positive pulls the edge in
uniform int uCount;
uniform vec4 uPts[${MASK_MAX_POINTS}];

// One edge's share: the squared distance to it, and its crossing of the
// pixel's row for the winding number
void edge(vec2 p, vec2 a, vec2 b, inout float d2, inout float wind) {
  vec2 e = b - a;
  vec2 w = p - a;
  float t = clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
  vec2 r = w - e * t;
  d2 = min(d2, dot(r, r));
  float side = e.x * w.y - e.y * w.x;
  if (a.y <= p.y && b.y > p.y && side > 0.0) wind += 1.0;
  else if (a.y > p.y && b.y <= p.y && side < 0.0) wind -= 1.0;
}

void main() {
  vec2 p = uOrigin + gl_FragCoord.xy / uPxScale;
  float d2 = 1e12;
  float wind = 0.0;
  vec2 first = uPts[0].xy;
  vec2 prev = first;
  for (int i = 1; i < ${MASK_MAX_POINTS}; i++) {
    if (i >= uCount) break;
    vec2 q = uPts[i].xy;
    edge(p, prev, q, d2, wind);
    prev = q;
  }
  edge(p, prev, first, d2, wind);
  float s = (abs(wind) > 0.5 ? 1.0 : -1.0) * sqrt(d2);
  float cover = clamp((s - uChoke) * uPxScale.x + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(vec3(cover), 1.0);
}
`;

// One axis of the feather's Gaussian, sigma in this target's texels. Each
// tap's weight is the Gaussian's area over that texel, which stays right when
// sigma is under a texel, where point weights blur too little. Taps past the
// edge read the edge's texel, so a mask running off the frame stays solid up
// to the edge.
export const maskBlurFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;
uniform vec2 uStep;       // one texel along this pass's axis, in uv
uniform float uSigma;

// erf, to 1.2e-7 (Numerical Recipes' erfc)
float erf(float x) {
  float z = abs(x);
  float t = 1.0 / (1.0 + 0.5 * z);
  float r = t * exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
    t * (-0.82215223 + t * 0.17087277)))))))));
  return sign(x) * (1.0 - r);
}

void main() {
  float k = 1.0 / (max(uSigma, 1e-4) * 1.41421356);
  float w = erf(0.5 * k);
  float sum = w * texture2D(tex0, vTexCoord).r;
  float total = w;
  float reach = 3.0 * uSigma;
  for (int i = 1; i <= ${3 * MASK_BLUR_MAX_SIGMA + 1}; i++) {
    float x = float(i);
    if (x - 0.5 > reach) break;
    w = 0.5 * (erf((x + 0.5) * k) - erf((x - 0.5) * k));
    sum += w * (texture2D(tex0, vTexCoord + uStep * x).r + texture2D(tex0, vTexCoord - uStep * x).r);
    total += 2.0 * w;
  }
  gl_FragColor = vec4(vec3(sum / total), 1.0);
}
`;

// The input through the mask. Add keeps the inside and Subtract the outside,
// and with no closed mask the input passes through. Colours are
// premultiplied, so the masked-out part is transparent black. The fullscreen
// view (uDim above 0) shows that part at uDim's brightness instead, opaque, so
// the next mask can be drawn on it.
export const maskFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;
uniform sampler2D uMask;
uniform float uMasked;
uniform float uSubtract;
uniform float uDim;

void main() {
  vec4 c = texture2D(tex0, vTexCoord);
  float m = texture2D(uMask, vTexCoord).r;
  float a = uMasked > 0.5 ? (uSubtract > 0.5 ? 1.0 - m : m) : 1.0;
  if (uDim > 0.0) {
    gl_FragColor = vec4(c.rgb * mix(uDim, 1.0, a), c.a);
  } else {
    gl_FragColor = c * a;
  }
}
`;
