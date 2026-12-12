import { Module } from './Module.js';
import { colorFrag } from '../shaders/color.js';
import { registerModule } from '../moduleRegistry.js';

// A channel as the byte the output holds, 0-255
const toByte = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);

// A web colour, #rgb or #rrggbb with or without the #, as rrggbb lowercased,
// or null
export function cleanHex(text) {
  let s = text.trim().toLowerCase().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/.test(s)) s = s.replace(/./g, (c) => c + c);
  return /^[0-9a-f]{6}$/.test(s) ? s : null;
}

// Channel's knobs without its inputs: a picture of one opaque colour, red,
// green and blue each 0-1. A cable on a knob drives its channel, so control
// values can be seen, or fed to any video input. Hex is a Seed button for the
// colour as a web hex code (see Color Module in ARCHITECTURE.md).
export class ColorModule extends Module {
  static uid = '69a1e598';

  constructor(glCanvas, id) {
    super('Color', glCanvas, id);
    this.inputs = [];
    this.outputs = [{ id: 'd7b3', name: 'out', type: 'video' }];
    this.params = {
      r: { id: '3d98', value: 1, min: 0, max: 1, step: 0.01, label: 'R' },
      g: { id: '6e82', value: 1, min: 0, max: 1, step: 0.01, label: 'G' },
      b: { id: '6808', value: 1, min: 0, max: 1, step: 0.01, label: 'B' },
      hex: { id: '8f6a', value: 0, min: 0, max: 1, step: 1, label: 'Hex', widget: 'trigger' },
    };
    this.createShader(colorFrag);
    this.createOutputFBO();
  }

  process(graph, glCanvas) {
    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    this.shader.setUniform('uColor', [this.params.r.value, this.params.g.value, this.params.b.value]);
    this.renderQuad();
    this.outputFBO.end();
  }

  // Hex sets R, G and B to the colour typed into its field, or to a random
  // one on a click or a cable, each channel one of the 256 a hex code can say
  onTrigger(name, seed) {
    if (name !== 'hex') {
      super.onTrigger(name, seed);
      return;
    }
    let bytes;
    if (seed) bytes = [0, 2, 4].map((i) => parseInt(seed.slice(i, i + 2), 16));
    else bytes = [...crypto.getRandomValues(new Uint8Array(3))];
    ['r', 'g', 'b'].forEach((ch, i) => this.setParam(ch, bytes[i] / 255));
  }

  takesSeed(name) {
    return name === 'hex' || super.takesSeed(name);
  }

  cleanSeed(name, text) {
    return name === 'hex' ? cleanHex(text) : super.cleanSeed(name, text);
  }

  // The button shows the colour R, G and B make now, as the output's bytes,
  // so a knob, a typed value or a cable changes it at once
  triggerText(name) {
    if (name !== 'hex') return super.triggerText(name);
    const p = this.params;
    return '#' + [p.r, p.g, p.b].map((q) => toByte(q.value).toString(16).padStart(2, '0')).join('');
  }
}

registerModule('Color', ColorModule);
