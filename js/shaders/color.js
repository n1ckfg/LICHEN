// Color: the whole frame one opaque colour, R, G and B each 0-1
export const colorFrag = `
precision highp float;
uniform vec3 uColor;

void main() {
  gl_FragColor = vec4(clamp(uColor, 0.0, 1.0), 1.0);
}
`;
