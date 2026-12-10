// Time Tunnel — a violet feedback tunnel lighting the input as its walls.
//
// The tunnel is ported from the WebGL sketch `time-tunnel/index.html`: two
// feedback "worlds" (see TimeTunnelModule) each run `timetunnelFeedbackFrag`,
// and `timetunnelBlendFrag` cross-dissolves them and draws the warp-in zoom,
// the speed beams and streaks, and the vortex gusts. The sketch's lightning,
// drawn on a 2D canvas over the tunnel, is `timetunnelBoltFrag`, drawn by the
// module into a buffer of its own that the blend lays over the tunnel.
//
// The sketch drove its feedback pass from a Game of Life grid, but the grid
// never reached the shader, as in SpiralGalaxy's sketch: it was uploaded as raw
// 0/1 bytes in a gl.ALPHA texture, so a live cell read as 1/255. Every term it
// fed sat on its golVal = 0 value: density 0.4, speed 0.5, feedback delay
// 0.010, and a dye of smoothstep(0.6, 1.0, 1/255) = 0, which zeroed the dye
// injection, the swirl eddies and the core's extra glow. Those terms are gone,
// and the 0.5 speed is the Spin knob.
//
// On top of it is the original TimeTunnel's mapping of the input: the inverse
// radius tunnel, mirrored top to bottom and max-combined. That is the material.
// The tunnel's light (everything the sketch draws) shines on it from the
// centre: a bump normal from the material's luminance gives it a diffuse and
// specular response, and the same normal refracts the light field and bends
// the rays.

// The noise lattice, filled once by timetunnelLatticeFrag: texel (i, j) holds
// the hashes of lattice cell (i, j)'s four corners, wrapping at NOISE_SIZE. A
// value noise then reads all four corners in one texture read, where hashing
// them costs four sin() calls (see TimeTunnel Module in ARCHITECTURE.md). The
// field differs from the sketch's, which hashed every lattice point, but its
// statistics don't.
export const NOISE_SIZE = 256;

// The walls' share of the light. This tunnel is brighter than shiny.html's,
// whose lighting the walls keep, so at full share they washed out. At 0.55
// they add as much brightness as they did on that tunnel (see TimeTunnel
// Module in ARCHITECTURE.md).
const WALL_GAIN = '0.55';

// The tendrils of energy round the centre. Their phases, and everything else
// about them that depends only on the clock, are worked out by the module.
export const TENDRILS = 7;

const HASH = `
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
`;

const NOISE = `
uniform sampler2D u_noise;   // the noise lattice
${HASH}
// Value noise with a smoothstep fade, its corners read from the lattice
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = texture2D(u_noise, (mod(i, ${NOISE_SIZE}.0) + 0.5) / ${NOISE_SIZE}.0);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}

// Map an angle onto a circle in noise space. atan() has a branch cut along the
// -x axis, so feeding an angle to noise as a linear coordinate tears the field
// along that ray. A circle is continuous by construction.
vec2 ring(float ang, float radius) { return vec2(cos(ang), sin(ang)) * radius; }
`;

export const timetunnelLatticeFrag = `
precision highp float;
${HASH}
void main() {
  vec2 i = floor(gl_FragCoord.xy);
  vec2 j = mod(i + 1.0, ${NOISE_SIZE}.0);
  gl_FragColor = vec4(hash(i), hash(vec2(j.x, i.y)), hash(vec2(i.x, j.y)), hash(j));
}
`;

export const timetunnelFeedbackFrag = `
precision highp float;

uniform sampler2D u_prev;    // this world's previous frame
uniform vec2 uResolution;    // fragResolution(): the pass works in gl_FragCoord
uniform float u_age;         // world-local seconds; resets with the world
uniform float u_spinT;       // world-local spin clock (age x Spin)
uniform float u_trail;       // retention of the main feedback tap
uniform float u_period;      // seconds between shockwaves
uniform float u_shock;       // shockwave and shard strength
uniform float u_tendrils;    // the tendrils' strength
uniform float u_chunks;      // the black chunks' opacity
uniform float u_rings;       // the energy rings' strength
// Each tendril's clock terms: its two sway phases, its pulse phase, its width
uniform vec4 u_tend[${TENDRILS}];

#define PI 3.14159265359
#define TAU 6.28318530718

${NOISE}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 rot = mat2(cos(0.5), sin(0.5), -sin(0.5), cos(0.5));
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.0 + vec2(100.0);
    a *= 0.5;
  }
  return v;
}

vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}

// Squared distance to the nearest feature point; the nearest cell id and the
// second-nearest squared distance come out through the out params.
float voronoi(vec2 p, out vec2 cellId, out float d2) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float d1 = 8.0;
  d2 = 8.0;
  vec2 best = ip;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 cell = ip + vec2(float(x), float(y));
      vec2 diff = vec2(float(x), float(y)) + hash2(cell) - fp;
      float d = dot(diff, diff);
      if (d < d1) { d2 = d1; d1 = d; best = cell; }
      else if (d < d2) { d2 = d; }
    }
  }
  cellId = best;
  return d1;
}

void main() {
  // gl_FragCoord, not vTexCoord: the feedback tap must address u_prev in the
  // orientation the previous frame wrote it (see SpiralGalaxy).
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);

  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  float r = length(p);
  float a = atan(p.y, p.x);

  float twist = a + u_spinT * 0.45 / (1.0 + r * 0.5);

  // Feedback sampling with swirl and a liquid wobble
  float wob1 = fbm(p * 3.0 + vec2(u_age * 0.26, 0.0));
  float wob2 = fbm(p * 3.0 + vec2(5.0, -u_age * 0.20));
  vec2 offset = vec2(cos(twist), sin(twist)) * 0.010 * r + (vec2(wob1, wob2) - 0.5) * 0.035;
  vec2 o = offset * aspect;

  vec4 col = texture2D(u_prev, uv + o) * u_trail;
  col += texture2D(u_prev, uv + o * 0.5) * 0.03;
  col += texture2D(u_prev, uv - o * 0.25) * 0.02;

  float n1 = fbm(ring(twist, 2.0) + vec2(0.0, r * 3.0 - u_spinT * 0.56));
  float n2 = fbm(ring(twist, 1.5) + vec2(5.0, r * 2.5 + u_spinT * 0.42));

  // Cloud contours: the field is cut into bands, each interior darkens toward
  // ink and each band edge glows as a thin violet line.
  float cloudField = clamp((n1 * 0.6 + n2 * 0.4) - r * 0.20 + 0.12, 0.0, 1.0);
  float cf = fract(cloudField * 9.0);
  float contour = 1.0 - smoothstep(0.02, 0.10, min(cf, 1.0 - cf));
  col.rgb *= mix(1.0, 0.5, smoothstep(0.0, 0.35, cloudField) * (1.0 - contour));
  col.rgb += vec3(0.85, 0.50, 1.00) * contour * 0.05;

  // Radial fade (tunnel depth)
  float fade = smoothstep(0.0, 1.2, r);
  col.rgb *= 1.0 - fade * fade * 0.85;

  // Ripples, at the sketch's density of 0.4
  float ripple1 = sin(r * 18.0 - u_spinT * 2.8 + n1 * 4.0);
  float ripple2 = sin(r * 12.0 + a * 3.0 + u_spinT * 2.1);
  float ripple = (ripple1 * 0.6 + ripple2 * 0.4) * 0.5 + 0.5;
  ripple = pow(ripple, 4.0) * 0.1;
  col.rgb += vec3(0.80, 0.45, 1.00) * ripple * 0.25 * smoothstep(0.8, 0.2, r);

  // Bright core
  col.rgb += vec3(0.85, 0.55, 1.10) * exp(-r * 3.0) * 0.125;

  // Twisting tendrils of energy from the centre. They fade out by r = 1.15.
  if (u_tendrils > 0.0 && r < 1.15) {
    float tent = 0.0;
    for (int i = 0; i < ${TENDRILS}; i++) {
      vec4 t = u_tend[i];
      float tt = float(i) * 0.8976 + 0.3 + sin(t.x + r * 5.0) * 0.55 + sin(t.y + r * 9.0) * 0.30;
      float da = mod(a - tt + PI, TAU) - PI;
      float dr = abs(da) * max(r, 0.03) / t.w;
      float pulse = 0.5 + 0.5 * sin(t.z + r * 12.0);
      tent += exp(-dr * dr) * (0.30 + 0.70 * pulse);
    }
    tent = clamp(tent * smoothstep(1.15, 0.18, r) * smoothstep(0.0, 0.07, r), 0.0, 1.5);
    col.rgb += (vec3(0.45, 0.20, 1.00) * tent * 0.42 + vec3(0.70, 0.55, 1.00) * tent * tent * 0.35) * u_tendrils;
  }

  // Spinning black chunks from the vortex centre: polar Voronoi cells turning
  // round it, each with a shard pattern and speckle. None reach past r = 0.55.
  if (u_chunks > 0.0 && r < 0.55) {
    float chunkAng = a - (u_age * 1.6 + u_spinT * 1.1) / (1.0 + r * 2.5);
    float chunkR = r * 6.0 - u_age * 0.12;
    vec2 cp = vec2(cos(chunkAng), sin(chunkAng)) * chunkR + vec2(r * 3.0);
    vec2 cellId;
    float d2;
    float d1 = sqrt(voronoi(cp * 2.0, cellId, d2));
    float edge = sqrt(d2) - d1;

    float h1 = hash(cellId * 1.71);
    float h2 = hash(cellId * 5.33 + 2.9);
    float h3 = hash(cellId * 8.41 + 7.3);

    // Chunks emerge near the centre and drift outward as they spin
    float emerge = smoothstep(0.55, 0.10, r) * (0.35 + 0.65 * h1);
    float inset = 0.08 + h2 * 0.12;
    float chunk = smoothstep(inset, inset + 0.10, edge);

    // Inside each chunk, smaller turning specks
    vec2 speck = ring(chunkAng * 3.0 + h3 * 6.28, chunkR * 4.0 + h3 * 3.0);
    float specks = smoothstep(0.45, 0.9, hash(floor(speck * 9.0 + cellId * 4.0)));

    float alpha = emerge * chunk * (0.55 + 0.45 * specks) * smoothstep(0.02, 0.10, r) * u_chunks;
    // A faint rim on their edges, so they read against the dark tunnel
    vec3 blackMatter = vec3(0.30, 0.12, 0.45) * smoothstep(0.16, 0.02, edge) * 0.6;
    col.rgb = mix(col.rgb, blackMatter, clamp(alpha, 0.0, 1.0));
  }

  // Expanding energy rings: a fast train of thin pulses, and a slower one
  float erings = pow(0.5 + 0.5 * sin(r * 13.0 - u_age * 2.4), 4.0);
  float erSlow = pow(0.5 + 0.5 * sin(r * 8.0 - u_age * 1.5), 6.0);
  float erFade = smoothstep(1.25, 0.0, r) * 0.61;
  col.rgb += vec3(0.55, 0.25, 1.00) * (erings * 0.34 + erSlow * 0.12) * erFade * u_rings;

  // Expanding shockwave: a hot ring grows from the centre and fades
  float shockT = fract(u_age / u_period);
  float shockR = shockT * 1.5;
  float shockWidth = 0.04 + shockT * 0.15;
  float shock = exp(-pow((r - shockR) / shockWidth, 2.0));
  float shockFade = (1.0 - shockT) * (1.0 - shockT);
  col.rgb += vec3(0.75, 0.30, 1.00) * shock * shockFade * 0.40 * u_shock;

  // Black fragments shattering in the ring's wake. Voronoi chunks stay put
  // while the ring sweeps past; each cracks, twists, splits and crumbles.
  float wakeBehind = shockR - r;
  float wake = exp(-pow(max(wakeBehind, 0.0) / 0.34, 2.0))
             * step(0.0, wakeBehind)
             * smoothstep(0.0, 0.10, wakeBehind + 0.02)
             * shockFade * min(u_shock, 1.0);
  if (wake > 0.003) {
    vec2 vp = p * 14.0;
    vec2 cellId;
    float d2;
    float d1 = sqrt(voronoi(vp, cellId, d2));
    float edge = sqrt(d2) - d1;  // 0 at borders, grows inward

    vec2 local = vp - (cellId + hash2(cellId));

    float h1 = hash(cellId * 3.13);
    float h2 = hash(cellId * 9.31 + 4.7);
    float h3 = hash(cellId * 7.77 + 13.2);

    float crumble = clamp(wakeBehind * 2.5, 0.0, 1.0);

    // Each cell twists round its feature point, faster as it degrades
    float dir = step(0.5, h3) * 2.0 - 1.0;
    float twistAng = crumble * crumble * dir * (1.5 + h1 * 3.0);
    float ca = cos(twistAng), sa = sin(twistAng);
    vec2 tloc = vec2(ca * local.x - sa * local.y, sa * local.x + ca * local.y);

    // A finer Voronoi in the twisted space splits each cell into shards
    vec2 subId;
    float sd2;
    float sd1 = sqrt(voronoi(tloc * 3.0 * (1.0 + crumble * 0.35), subId, sd2));
    float subEdge = sqrt(sd2) - sd1;

    float sh1 = hash(subId * 5.17 + cellId * 3.0);
    float sh2 = hash(subId * 8.93 + cellId * 7.0);

    float subCrumble = clamp(crumble * (1.5 - sh1 * 0.9) - sh2 * 0.12, 0.0, 1.0);
    float subInset = 0.05 + sh1 * 0.10 + subCrumble * 0.30;
    float subMask = smoothstep(subInset, subInset + 0.07, subEdge);

    float insetEff = 0.05 + h1 * 0.12 + crumble * 0.26;
    float mask = smoothstep(insetEff, insetEff + 0.08, edge) * subMask;

    float rim = smoothstep(0.14, 0.02, subEdge);

    float heat = exp(-pow(max(wakeBehind, 0.0) / 0.10, 2.0));
    float sheen = 0.5 + 0.5 * sin(a * 14.0 + h2 * 12.56);

    vec3 metal = vec3(0.015, 0.015, 0.02);
    metal += vec3(0.70, 0.45, 0.90) * rim * (0.35 + heat * 0.9) * (0.6 + 0.4 * sheen);
    metal += vec3(0.90, 0.45, 1.05) * rim * heat * 1.4;

    float shardAlpha = clamp(wake * mask * 1.25 * (1.0 - subCrumble * 0.85), 0.0, 1.0);
    col.rgb = mix(col.rgb, metal, shardAlpha);

    // Dust, in the twisted space so it swirls with the pieces
    float dustAmt = wake * smoothstep(0.04, 0.30, crumble) * (1.0 - crumble);
    float dust = smoothstep(0.70, 0.95, hash(floor(tloc * 18.0 + cellId * 11.0))) * dustAmt;
    dust += smoothstep(0.82, 0.98, hash(floor(tloc * 7.5 + cellId * 5.0))) * dustAmt * 0.7;
    vec3 dustCol = vec3(0.55, 0.40, 0.75) * (0.45 + heat * 0.55);
    col.rgb = mix(col.rgb, dustCol, clamp(dust, 0.0, 1.0) * 0.80);
  }

  // Subtle vignette
  col.rgb *= 1.0 - length(uv - 0.5) * 0.72;

  col.rgb = pow(col.rgb, vec3(0.92));

  gl_FragColor = vec4(col.rgb, 1.0);
}
`;

// Composites the two worlds and lays the lightning over them. With
// `material`, it also maps the input onto the tunnel, its walls repeating the
// input mirrored, and lights it; without, the module is a source showing the
// sketch.
export const timetunnelBlendFrag = (material) => `
precision highp float;
varying vec2 vTexCoord;

uniform sampler2D tex0;      // world A
uniform sampler2D tex1;      // world B
uniform sampler2D u_bolts;   // the lightning, from timetunnelBoltFrag
uniform float u_mix;         // weight of world B
uniform vec2 uResolution;
uniform float u_time;        // seconds into the loop
uniform float u_warp;        // depth of the warp-in zoom
uniform float u_zt;          // phase of the warp-in zoom, 0..1
uniform float u_rays;        // beams and streaks
uniform float u_gusts;       // the vortex gusts and sparks
uniform float u_flicker;     // frame-to-frame brightness flicker
uniform vec2 u_hueCS;        // cos and sin of Hue
${material ? `
uniform sampler2D u_in;      // the material
uniform float u_zoom;
uniform float u_travel;      // how far the walls have scrolled
uniform float u_light;       // diffuse response
uniform float u_bump;        // normal strength
uniform float u_shine;       // specular response
uniform float u_refract;     // how far the normal bends the light
` : ''}

${NOISE}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 rot = mat2(cos(0.5), sin(0.5), -sin(0.5), cos(0.5));
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.0 + vec2(13.7);
    a *= 0.5;
  }
  return v;
}

vec3 hueRotate(vec3 c) {
  const vec3 k = vec3(0.57735027);
  return c * u_hueCS.x + cross(k, c) * u_hueCS.y + k * dot(k, c) * (1.0 - u_hueCS.x);
}
${material ? `
// The input mirrored on both axes, so the walls repeat without seams
vec4 wall(vec2 t) {
  return texture2D(u_in, 1.0 - abs(1.0 - mod(t, 2.0)));
}

// The original TimeTunnel: an inverse-radius tunnel, and its mirror top to
// bottom, combined by max. rInv is depth, so the far wall is brighter.
vec4 tunnel(vec2 st, vec2 aspect) {
  vec2 a = u_zoom * (st - 0.5) * aspect;
  vec2 b = vec2(a.x, -a.y);
  float rInv = 1.0 / length(a);
  vec2 shift = vec2(rInv + u_travel, 0.5);
  return max(wall(a * rInv - shift), wall(b * rInv - shift)) * (rInv * 0.5);
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
` : ''}

void main() {
  vec2 uv = vTexCoord;
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 toAspect = uResolution / min(uResolution.x, uResolution.y);

  // Warp-in zoom: a sharp rush toward the centre
  float ramp = smoothstep(0.0, 0.22, u_zt) * (1.0 - smoothstep(0.40, 0.62, u_zt));
  float zoom = 1.0 + pow(ramp, 1.8) * u_warp;
  vec2 q = (uv - 0.5) / zoom + 0.5;

  vec2 aD = (uv - 0.5) * toAspect;
  float aR = length(aD);
  float ang = atan(aD.y, aD.x);
${material ? `
  // The material and its bump normal, from two neighbouring taps
  vec4 m = tunnel(q, aspect);
  vec2 px = 1.5 / (uResolution * zoom);
  float h = luma(m.rgb);
  float hx = luma(tunnel(q + vec2(px.x, 0.0), aspect).rgb);
  float hy = luma(tunnel(q + vec2(0.0, px.y), aspect).rgb);
  vec3 N = normalize(vec3((h - hx) * u_bump * 4.0, (h - hy) * u_bump * 4.0, 1.0));

  // The light comes from the centre
  vec3 Ld = normalize(vec3(-aD / max(aR, 1e-4) * 0.8, 0.6));

  // The light field and the rays bend over the material's relief
  q += N.xy * u_refract * 0.02;
  vec2 radial = aD / max(aR, 1e-4);
  ang += dot(N.xy, vec2(-radial.y, radial.x)) * u_refract * 0.5;
  aR += dot(N.xy, radial) * u_refract * 0.05;
` : ''}
  vec3 c = mix(texture2D(tex0, q).rgb, texture2D(tex1, q).rgb, u_mix);

  // Radiating speed beams and hyperspace streaks
  float beams = pow(abs(sin(ang * 24.0 + 0.4 * sin(ang * 7.0 + u_time * 1.3))), 50.0);
  vec2 bin = vec2(floor(ang * 34.0), floor(aR * 14.0 - u_time * 18.0));
  float streak = smoothstep(0.55, 0.82, hash(bin));
  vec3 streakCol = mix(vec3(1.0, 0.75, 1.05), vec3(0.85, 0.45, 1.00), hash(bin + 3.7));
  c = mix(c, streakCol, clamp((beams * (0.06 + ramp * 0.18) + streak * (0.10 + ramp * 0.34)) * u_rays, 0.0, 1.0));

  // Gusts swirling with the tunnel's vortex, churning and flickering, and rare
  // sharp sparks along it
  if (u_gusts > 0.0) {
    float vortex = ang + u_time * 1.1 / (0.35 + aR * 1.6);
    vec2 gustPos = ring(vortex, aR * 5.0 + 1.0) + vec2(u_time * 0.40, -u_time * 0.26);
    float gust = fbm(gustPos * 1.7);
    float gustFine = fbm(gustPos * 4.3 + 7.3);
    float churn = 0.5 + 0.5 * sin(u_time * 6.0 + gust * 24.0);
    float churn2 = 0.5 + 0.5 * sin(u_time * 11.0 + gustFine * 30.0 + aR * 9.0);
    float amp = (0.055 + ramp * 0.15 + churn * churn2 * 0.045) * u_gusts;
    vec3 gustCol = mix(vec3(0.45, 0.18, 0.70), vec3(0.95, 0.55, 1.05), gustFine);
    c += gustCol * (gust * 0.75 + gustFine * 0.25 - 0.5) * 2.0 * amp;
    c += vec3(0.85, 0.70, 1.05) * smoothstep(0.62, 0.95, gust * gustFine * (0.6 + 0.4 * churn2)) * amp * 1.6;
    float spark = step(0.93, hash(vec2(floor(u_time * 14.0), floor(ang * 40.0)))) * smoothstep(0.75, 0.15, aR);
    c += vec3(1.0, 0.80, 1.10) * spark * (0.25 + ramp * 0.55) * u_gusts;
  }

  // Bright core burst at the peak of the zoom
  float flash = smoothstep(0.04, 0.24, u_zt) * (1.0 - smoothstep(0.26, 0.52, u_zt));
  c = mix(c, vec3(0.95, 0.80, 1.05), flash * flash * smoothstep(0.85, 0.32, aR) * 0.11);
  c *= u_flicker;

  // The lightning, over the tunnel as the sketch's canvas was: premultiplied,
  // and since every pass of it is full blue, blue is its alpha
  vec3 bolt = texture2D(u_bolts, uv).rgb;
  c = bolt + c * (1.0 - min(bolt.b, 1.0));

  c = hueRotate(c);
${material ? `
  // The tunnel's light falls on the material from the centre. Flat material
  // is lit by the light as it is; relief facing the centre takes more and
  // glints. WALL_GAIN scales the whole response.
  vec3 L = max(c, 0.0);
  float diff = max(dot(N, Ld), 0.0) / 0.6;
  float spec = pow(max(dot(N, normalize(Ld + vec3(0.0, 0.0, 1.0))), 0.0), 32.0);
  vec3 alb = min(m.rgb, vec3(2.0));
  c += (alb * (0.08 + L * 2.5 * diff) * u_light + L * spec * u_shine * 3.0) * ${WALL_GAIN};
` : ''}
  c += (hash(gl_FragCoord.xy + fract(u_time * 11.3) * 57.0) - 0.5) * 0.07;

  gl_FragColor = vec4(c, 1.0);
}
`;

// The lightning, through SegmentRenderer (latkSegmentVert): each segment of a
// bolt's branches as the sketch's three canvas strokes, a wide faint glow, a
// narrower one and a bright core, each round-capped and as wide as the
// sketch's at its branch's level. A segment's colour key carries its bolt's
// fade in red and its branch's level in green. The buffer is drawn with
// LIGHTEST, so where a branch's short segments overlap at their joints they
// don't add, as one canvas path doesn't.
export const timetunnelBoltFrag = `
precision highp float;
uniform float uPx;           // one of the sketch's px, in scope units
uniform float uFeather;      // one physical pixel, in scope units
uniform float uStrength;     // Bolts
varying vec3 vUvl;
varying vec3 vRgb;

float cover(float d, float width) {
  return clamp((width * 0.5 * uPx - d) / uFeather + 0.5, 0.0, 1.0);
}

void main() {
  float u = vUvl.x, len = vUvl.z;
  float d = u < 0.0 ? length(vUvl.xy) : u > len ? length(vec2(u - len, vUvl.y)) : abs(vUvl.y);
  float a = vRgb.r * uStrength;
  float level = floor(vRgb.g * 255.0 + 0.5);
  float w = level + 1.0;
  vec3 c = vec3(120.0, 50.0, 255.0) / 255.0 * min(0.10 * a, 1.0) * cover(d, 8.0 * w)
         + vec3(150.0, 80.0, 255.0) / 255.0 * min(0.35 * a, 1.0) * cover(d, 2.5 * w)
         + vec3(230.0, 210.0, 255.0) / 255.0 * min(0.90 * a, 1.0) * cover(d, 0.7 + 0.5 * level);
  gl_FragColor = vec4(min(c, vec3(1.0)), 0.0);
}
`;

// The widest stroke's half width in the sketch's px: the glow round a trunk,
// whose level is 3
export const BOLT_REACH = 16;
