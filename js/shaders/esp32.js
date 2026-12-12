// The OLED panel of the Death Star Plans port: each of the display's pixels,
// 128 x 64 of them in the port, as a slightly inset rounded square, with a halo from the lit pixels
// round it and a white-hot core where they are dense. The port worked in
// gl_FragCoord; this works in vTexCoord, where v = 0 is already the top row,
// so it is the same at any pixel density.
//
// panelFrag(false) is the port's 1-bit panel, tinted by uColor. panelFrag(true)
// is the RGB panel: the display holds a colour of the 8-colour palette a pixel,
// and each of red, green and blue is lit, glows and runs white-hot as the 1-bit
// panel does, so a white pixel looks as a lit one does there, untinted. Two
// programs, not a uniform branch, so the 1-bit one stays exactly the port's.
const panelFrag = (rgb) => {
  const T = rgb ? 'vec3' : 'float';
  return `
precision highp float;

varying vec2 vTexCoord;

uniform sampler2D uTex;   // the display, a texel a pixel: ${rgb ? 'its colour, one of the palette' : 'a lit one is 1 in red'}
uniform vec2 uRes;        // the display's size in pixels
uniform vec2 uFrame;      // the output's size, in px of the logical frame
uniform vec4 uRect;       // the panel in those px (x, y, w, h), from the top-left
uniform float uCellPx;    // a display pixel's size, in real pixels
uniform vec3 uColor;${rgb ? '      // white: each channel is a panel of its own' : ''}
uniform float uGrid;      // visibility of unlit pixel cells

${T} lit(vec2 cell) {
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= uRes.x || cell.y >= uRes.y) return ${rgb ? 'vec3(0.0)' : '0.0'};
  return texture2D(uTex, (cell + 0.5) / uRes).${rgb ? 'rgb' : 'r'};
}

void main() {
  vec2 pix = (vTexCoord * uFrame - uRect.xy) / uRect.zw * uRes;   // row 0 at the top, like the OLED
  vec2 cell = floor(pix);
  vec2 f = pix - cell;
  // Past the halo's three cells round the panel nothing is lit, which is half
  // the frame, so those fragments skip the halo's 49 taps
  if (cell.x < -3.0 || cell.y < -3.0 || cell.x >= uRes.x + 3.0 || cell.y >= uRes.y + 3.0) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float aa = 1.0 / max(uCellPx, 1.0);

  // pixel cell shape: slightly inset rounded square
  vec2 d = abs(f - 0.5);
  float inset = uCellPx > 3.0 ? 0.42 : 0.5;
  float r = 0.12;
  vec2 q = max(d - (inset - r), 0.0);
  float sdf = length(q) - r;
  float shape = 1.0 - smoothstep(-aa, aa, sdf);

  float inside = step(0.0, cell.x) * step(0.0, cell.y) * step(cell.x, uRes.x - 1.0) * step(cell.y, uRes.y - 1.0);
  ${T} on = lit(cell);

  // halo from neighbouring lit pixels
  ${T} glow = ${rgb ? 'vec3(0.0)' : '0.0'};
  for (int j = -3; j <= 3; j++)
    for (int i = -3; i <= 3; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      vec2 dv = pix - (c + 0.5);
      glow += lit(c) * exp(-dot(dv, dv) * 0.55);
    }

  vec3 col = uColor * (on * shape * 1.15 + glow * 0.16);
  col += uColor * uGrid * 0.035 * shape * inside * (1.0 - on);
  // white-hot core where pixels are dense
  col += vec3(1.0) * smoothstep(1.2, 4.0, glow) * 0.18 * shape * on;
  gl_FragColor = vec4(col, 1.0);
}
`;
};

export const esp32Frag = panelFrag(false);
export const esp32RgbFrag = panelFrag(true);

// The 8-colour palette, Black (off), Red, Green, Blue, Yellow, Cyan, Magenta and
// White, is every corner of the RGB cube, so the nearest of them to a colour is
// each channel rounded on its own. A pass over the display, a fragment a
// display pixel: it averages the input over the part of the canvas that pixel
// covers, placed as the X and Y pins' strokes are. For the LEDs (uQuantize =
// 1) it takes the nearest palette colour; the OLED shows the average as it is.
// In the 1-bit colours (uRgb = 0) a pixel is lit where the
// average's luma is at least a half. With nothing on the X and Y pins the
// picture is the display. With a pin cabled (uStrokesOnly = 1) the strokes say
// which pixels are on, and the picture only colours them: a stroke pixel over
// black stays off.
export const esp32ImageFrag = `
precision highp float;

uniform sampler2D uImage;    // the input, the frame's shape, v = 0 the top row
uniform sampler2D uStrokes;  // the U8g2 buffer, a texel a display pixel: lit is 1 in red
uniform vec2 uRes;           // the display's size in pixels
uniform vec4 uCanvas;        // the canvas in display pixels (x, y, w, h), from the top-left
uniform float uRgb;
uniform float uQuantize;    // to the 8-colour palette, in RGB
uniform float uStrokesOnly;

const float TAPS = 4.0;

void main() {
  // A fragment a display pixel, row 0 at the top (see Framebuffer Orientation)
  vec2 cell = floor(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  for (float j = 0.0; j < TAPS; j++)
    for (float i = 0.0; i < TAPS; i++) {
      vec2 uv = (cell + (vec2(i, j) + 0.5) / TAPS - uCanvas.xy) / uCanvas.zw;
      // Off the canvas the display is blank
      if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x < 1.0 && uv.y < 1.0) sum += texture2D(uImage, uv).rgb;
    }
  vec3 avg = sum / (TAPS * TAPS);
  vec3 rgb = uQuantize > 0.5 ? step(0.5, avg) : avg;
  vec3 col = uRgb > 0.5 ? rgb : vec3(step(0.5, dot(avg, vec3(0.299, 0.587, 0.114))));
  float stroke = texture2D(uStrokes, (cell + 0.5) / uRes).r;
  gl_FragColor = vec4(uStrokesOnly > 0.5 ? col * stroke : col, 1.0);
}
`;

// The LED look: each display pixel is an LED in an epoxy dome, after a
// standalone LED study. Its light turns on and off on curves: red, with the
// lowest forward voltage, leads green and blue on the way up, and each channel
// decays at its own rate on the way down.
const ledCurves = `
const vec3 VF_DELAY = vec3(0.0, 0.06, 0.09);   // each channel's turn-on delay, of the rise
const float RISE_K = 6.5;
const vec3 DECAY = vec3(5.0, 7.0, 8.0);

// Brightness t of the way through a turn-on, and its inverse
vec3 riseLevel(vec3 t) {
  vec3 ch = clamp((t - VF_DELAY) / (1.0 - VF_DELAY), 0.0, 1.0);
  vec3 r = (1.0 - exp(-RISE_K * ch)) / (1.0 - exp(-RISE_K));
  return r * r;
}
vec3 riseTime(vec3 level) {
  vec3 ch = -log(max(1.0 - sqrt(level) * (1.0 - exp(-RISE_K)), 1e-6)) / RISE_K;
  // Dark is the start of the turn-on, delay and all
  return mix(vec3(0.0), VF_DELAY + ch * (1.0 - VF_DELAY), step(1e-6, level));
}
// Brightness t of the way through a turn-off, and its inverse
vec3 fallLevel(vec3 t) {
  vec3 e = exp(-DECAY);
  vec3 f = (exp(-DECAY * clamp(t, 0.0, 1.0)) - e) / (1.0 - e);
  return f * f;
}
vec3 fallTime(vec3 level) {
  vec3 e = exp(-DECAY);
  return clamp(-log(sqrt(level) * (1.0 - e) + e) / DECAY, 0.0, 1.0);
}

// A channel's state s: 0..1 is turning off, 1 - s of the way through, and
// 2..3 is turning on, s - 2 of the way. A cleared buffer is all dark at rest.
vec3 ledLevel(vec3 s) {
  vec3 on = step(1.5, s);
  return mix(fallLevel(1.0 - s), riseLevel(s - 2.0), on);
}
`;

// One step of every LED's state, a texel a display pixel. A channel switched
// part way through a turn-on or turn-off starts the other from the brightness
// it had reached, so it never jumps.
export const esp32LedStateFrag = `
precision highp float;

uniform sampler2D uState;    // the state before this step
uniform sampler2D uTarget;   // what the display shows: a channel at least a half is on
uniform vec2 uRes;
uniform float uStepOn;       // this step's share of a turn-on
uniform float uStepOff;      // and of a turn-off
${ledCurves}
void main() {
  // Read and written a texel a display pixel (see Framebuffer Orientation)
  vec2 uv = (floor(gl_FragCoord.xy) + 0.5) / uRes;
  vec3 s = texture2D(uState, uv).rgb;
  vec3 target = step(0.5, texture2D(uTarget, uv).rgb);
  vec3 wasOn = step(1.5, s);
  vec3 level = ledLevel(s);
  // Where the channel goes on: through its turn-on, from where it is
  vec3 tOn = mix(riseTime(level), s - 2.0, wasOn);
  vec3 sOn = 2.0 + min(tOn + uStepOn, 1.0);
  // Where it goes off: through its turn-off, from where it is
  vec3 tOff = mix(1.0 - s, fallTime(level), wasOn);
  vec3 sOff = 1.0 - min(tOff + uStepOff, 1.0);
  gl_FragColor = vec4(mix(sOff, sOn, target), 1.0);
}
`;

// The LED panel: each display pixel an LED in a dark epoxy dome, Size of its
// cell across, lit by its state's brightness. Three layers of light, in linear
// HDR: the hot die at its centre, the diffuser filling the dome with a bright
// rim, and a halo spilling past it onto the neighbours. ACES tone mapping rolls
// the brightest toward white, and the result is encoded to sRGB. The dome's
// own geometry is the study's, at the scale where its radius is 0.22.
export const esp32LedFrag = `
precision highp float;

varying vec2 vTexCoord;

uniform sampler2D uTex;   // the LEDs' state, a texel a display pixel
uniform vec2 uRes;
uniform vec2 uFrame;
uniform vec4 uRect;
uniform float uCellPx;
uniform vec3 uColor;      // the 1-bit colours' tint; white in RGB
uniform float uMono;      // 1 in the 1-bit colours: one LED a pixel, red's curve
uniform float uGrid;      // whether unlit domes show
uniform float uSize;      // the dome's diameter, of a cell
uniform float uCore;
uniform float uDiffuse;
uniform float uHalo;
uniform float uExposure;
${ledCurves}
const float DOME = 0.22;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 emission(vec2 cell) {
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= uRes.x || cell.y >= uRes.y) return vec3(0.0);
  vec3 lv = ledLevel(texture2D(uTex, (cell + 0.5) / uRes).rgb);
  return uColor * (uMono > 0.5 ? vec3(lv.r) : lv);
}

void main() {
  vec3 bg = vec3(0.012, 0.014, 0.018);
  vec3 bgOut = pow(aces(bg * uExposure), vec3(1.0 / 2.2));
  vec2 pix = (vTexCoord * uFrame - uRect.xy) / uRect.zw * uRes;   // row 0 at the top
  vec2 cell = floor(pix);
  // Past the halo's two cells round the panel nothing is lit
  if (cell.x < -2.0 || cell.y < -2.0 || cell.x >= uRes.x + 2.0 || cell.y >= uRes.y + 2.0) {
    gl_FragColor = vec4(bgOut, 1.0);
    return;
  }
  // Cells to the study's units, where the dome's radius is DOME
  float S = DOME / (0.5 * uSize);
  float aa = 1.5 * S / max(uCellPx, 1.0) + 0.002;

  // This cell's dome: dark translucent plastic, lit from above left
  vec2 uv = (pix - (cell + 0.5)) * S * vec2(1.0, -1.0);
  float r = length(uv);
  float inside = step(0.0, cell.x) * step(0.0, cell.y) * step(cell.x, uRes.x - 1.0) * step(cell.y, uRes.y - 1.0);
  float domeMask = smoothstep(DOME + aa, DOME - aa, r) * inside * uGrid;
  float z = sqrt(max(0.0, DOME * DOME - r * r));
  vec3 N = normalize(vec3(uv, z));
  vec3 L = normalize(vec3(-0.45, 0.65, 0.85));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float fresnel = pow(1.0 - max(N.z, 0.0), 3.0);
  float spec = pow(max(dot(N, H), 0.0), 48.0);
  vec3 domeBase = vec3(0.035, 0.038, 0.045) * (0.6 + 0.4 * max(dot(N, L), 0.0));
  domeBase += vec3(0.18) * spec + vec3(0.04) * fresnel;
  vec3 col = mix(bg, domeBase, domeMask);

  // Light from this LED and its neighbours: die, diffuser and halo
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      vec3 e = emission(c);
      if (e == vec3(0.0)) continue;
      float rn = length(pix - (c + 0.5)) * S;
      float mask = smoothstep(DOME + aa, DOME - aa, rn);
      float die = exp(-rn * 20.0) * 3.8 * uCore;
      float scatter = pow(clamp(1.0 - rn / DOME, 0.0, 1.0), 1.35) * 1.15;
      float rim = smoothstep(DOME * 0.55, DOME, rn) * 0.35;
      float diffuser = (scatter + rim) * mask * uDiffuse;
      float halo = 0.018 / (rn * rn + 0.035) * smoothstep(0.65, 0.12, rn) * uHalo;
      col += e * (die + diffuser + halo);
    }

  gl_FragColor = vec4(pow(aces(col * uExposure), vec3(1.0 / 2.2)), 1.0);
}
`;
