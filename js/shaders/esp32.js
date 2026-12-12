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
// covers, placed as the X and Y pins' strokes are, and takes the nearest
// palette colour. In the 1-bit colours (uRgb = 0) a pixel is lit where the
// average's luma is at least a half. With nothing on the X and Y pins the
// picture is the display. With a pin cabled (uStrokesOnly = 1) the strokes say
// which pixels are on, and the picture only colours them: a stroke pixel over
// black stays off, as Black is the palette's off.
export const esp32ImageFrag = `
precision highp float;

uniform sampler2D uImage;    // the input, the frame's shape, v = 0 the top row
uniform sampler2D uStrokes;  // the U8g2 buffer, a texel a display pixel: lit is 1 in red
uniform vec2 uRes;           // the display's size in pixels
uniform vec4 uCanvas;        // the canvas in display pixels (x, y, w, h), from the top-left
uniform float uRgb;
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
  vec3 col = uRgb > 0.5 ? step(0.5, avg) : vec3(step(0.5, dot(avg, vec3(0.299, 0.587, 0.114))));
  float stroke = texture2D(uStrokes, (cell + 0.5) / uRes).r;
  gl_FragColor = vec4(uStrokesOnly > 0.5 ? col * stroke : col, 1.0);
}
`;
