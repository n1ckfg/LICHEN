// NoiseReduce: a motion-adaptive temporal average, then an edge-avoiding
// a-trous wavelet (Dammertz et al. 2010), in YCoCg so colour noise can be
// filtered harder than luma (see NoiseReduce Module in ARCHITECTURE.md).
// Pictures are premultiplied, and every step here is a weighted average, so
// they are filtered as they are.
//
// Passes, each frame: the temporal weights, the temporal blend, then the
// wavelet's levels.

const YCOCG = `
vec3 toYCoCg(vec3 c) {
  return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
}
vec3 fromYCoCg(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}
`;

// The temporal weight pass. Each pixel's history weighs w: up to uTemporal
// as far as the last result agrees with the new frame, by uSigma, the
// noise's standard deviation, so where the picture holds still the frames
// average and where it moves the new frame shows. The two 3x3 means are
// compared, not the pixels, since they have a third of the noise and texture
// blurs both alike. It also carries forward v, the share of the noise's
// variance the result keeps: a blend (1 - w) new + w old, of noise
// independent frame to frame, keeps (1 - w)^2 + w^2 v. The spatial filter
// reads v to smooth each pixel as far as its own noise needs: fully where
// the picture moves, lightly where the frames have averaged it away.
export const noiseWeightFrag = `
precision highp float;

uniform sampler2D tex0;    // the new frame
uniform sampler2D uHist;   // the last result
uniform sampler2D uLast;   // the last weights: v in g
uniform vec2 uTexel;       // one device pixel, in uv
uniform float uSigma;
uniform float uTemporal;   // the most history may weigh
uniform float uFirst;      // 1: no history yet

varying vec2 vTexCoord;
${YCOCG}
void main() {
  if (uFirst > 0.5) {
    gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0);
    return;
  }
  vec4 diff = vec4(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 uv = vTexCoord + vec2(float(i), float(j)) * uTexel;
      diff += texture2D(tex0, uv) - texture2D(uHist, uv);
    }
  }
  diff /= 9.0;
  vec3 d = toYCoCg(diff.rgb);
  float dist2 = dot(d, d) + diff.a * diff.a;
  float w = uTemporal * exp(-dist2 / (4.0 * uSigma * uSigma + 1e-8));
  float v = texture2D(uLast, vTexCoord).g;
  gl_FragColor = vec4(w, (1.0 - w) * (1.0 - w) + w * w * v, 0.0, 1.0);
}
`;

// The temporal pass: the last result blended in by the weight pass's w.
// First it is clamped near the new frame's 3x3 neighbourhood, to its mean
// within CLIP of its standard deviation in each of Y, Co, Cg and alpha
// (variance clipping, Salvi 2016), so what moved away can't trail behind. A
// neighbourhood's min and max reach further, by the noise, and let the
// picture lag where it moves slowly. Its result is the next frame's history.
const CLIP = '0.5';
export const noiseTemporalFrag = `
precision highp float;

uniform sampler2D tex0;    // the new frame
uniform sampler2D uHist;   // the last result
uniform sampler2D uWeight; // w in r
uniform vec2 uTexel;

varying vec2 vTexCoord;
${YCOCG}
void main() {
  vec4 cur = texture2D(tex0, vTexCoord);
  vec4 m1 = vec4(0.0);
  vec4 m2 = vec4(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec4 c = texture2D(tex0, vTexCoord + vec2(float(i), float(j)) * uTexel);
      c.rgb = toYCoCg(c.rgb);
      m1 += c;
      m2 += c * c;
    }
  }
  m1 /= 9.0;
  vec4 sd = sqrt(max(m2 / 9.0 - m1 * m1, 0.0));
  vec4 hist = texture2D(uHist, vTexCoord);
  hist.rgb = toYCoCg(hist.rgb);
  hist = clamp(hist, m1 - ${CLIP} * sd, m1 + ${CLIP} * sd);
  hist.rgb = fromYCoCg(hist.rgb);
  gl_FragColor = mix(cur, hist, texture2D(uWeight, vTexCoord).r);
}
`;

// One level of the a-trous wavelet: a 5x5 B3-spline kernel whose taps are
// uStep apart, doubling each level, so a few levels reach far at 25 taps
// each. Each tap is weighed by how near its luma (and alpha) is to the
// centre's, by uSigmaL, and its chroma also by how near its chroma is, by
// uSigmaC, both scaled by the noise the centre has left (sqrt v): luma keeps
// its edges, and chroma, which can be smoothed further, keeps luma's edges
// loosely and its own. Where much noise is left, the centre itself is too
// noisy to judge by: taps alike in noise would gather into flat patches with
// jagged edges, like watercolour, changing every frame. So the taps are
// judged against a blend of the centre and its 3x3 mean at this level's
// spacing, by sqrt v, with range weights down to GUIDED_SCALE as wide; where
// the frames have averaged the noise away, against the centre, keeping fine
// texture. The centre tap always counts in full: on the deeper levels, whose
// range weights are narrow, it is often the only tap alike enough, and there
// the picture should pass as it is. The last level also blends back to the
// input by uMix and dithers below one 8-bit level, so the smooth gradients
// it leaves don't band.
const GUIDED_SCALE = '0.35';
export const noiseSpatialFrag = `
#define GUIDED_SCALE ${GUIDED_SCALE}
precision highp float;

uniform sampler2D tex0;    // this level's input
uniform sampler2D uOrig;   // the module's input, for Mix
uniform sampler2D uWeight; // v in g, the share of the noise left
uniform float uUseWeight;  // 0: no temporal pass, all the noise is left
uniform vec2 uStep;        // tap spacing, in uv
uniform float uSigmaL;     // luma's range sigma
uniform float uSigmaC;     // chroma's range sigma
uniform float uLast;       // 1 on the last level
uniform float uMix;

varying vec2 vTexCoord;
${YCOCG}
float kernel3(int i) {
  return i == 0 ? 0.5 : 0.25;
}

float kernel(int i) {
  return i == 0 ? 0.375 : (i == 1 || i == -1) ? 0.25 : 0.0625;
}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec4 c0 = texture2D(tex0, vTexCoord);
  float v = uUseWeight > 0.5 ? texture2D(uWeight, vTexCoord).g : 1.0;
  vec4 mean = vec4(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      mean += texture2D(tex0, vTexCoord + vec2(float(i), float(j)) * uStep) * (kernel3(i) * kernel3(j));
    }
  }
  float guide = sqrt(v);
  vec4 ref = mix(c0, mean, guide);
  vec3 y0 = toYCoCg(ref.rgb);
  float narrow = mix(1.0, GUIDED_SCALE, guide);
  float s2 = v * narrow * narrow;
  float invL = -0.5 / (uSigmaL * uSigmaL * s2 + 1e-10);
  float invC = -0.5 / (uSigmaC * uSigmaC * s2 + 1e-10);
  vec2 sumL = vec2(0.0);
  vec2 sumC = vec2(0.0);
  float wL = 0.0;
  float wC = 0.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec4 c = texture2D(tex0, vTexCoord + vec2(float(i), float(j)) * uStep);
      vec3 y = toYCoCg(c.rgb);
      vec3 d = y - y0;
      float da = c.a - ref.a;
      float k = kernel(i) * kernel(j);
      float dl = d.x * d.x + da * da;
      float wl = k * exp(dl * invL);
      float wc = k * exp(dl * invL * 0.25 + dot(d.yz, d.yz) * invC);
      if (i == 0 && j == 0) {
        wl = k;
        wc = k;
      }
      sumL += wl * vec2(y.x, c.a);
      wL += wl;
      sumC += wc * y.yz;
      wC += wc;
    }
  }
  vec2 la = sumL / wL;
  vec4 outc = vec4(fromYCoCg(vec3(la.x, sumC / wC)), la.y);
  if (uLast > 0.5) {
    outc = mix(texture2D(uOrig, vTexCoord), outc, uMix);
    // Triangular dither of one 8-bit level, scaled by alpha so the colour
    // stays within it
    float n = hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.17) - 1.0;
    outc.rgb += n / 255.0 * outc.a;
    outc = clamp(outc, 0.0, 1.0);
    outc.rgb = min(outc.rgb, vec3(outc.a));
  }
  gl_FragColor = outc;
}
`;
