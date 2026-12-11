import { Module } from './Module.js';
import { screenBlendFrag } from '../shaders/screen-blend.js';
import { registerModule } from '../moduleRegistry.js';

// Screens four neighbouring pictures onto the source across its edges, each
// overlapping it by its reach: the top input's bottom strip over the source's
// top, the left input's right strip over its left, and so on.
// Amount is how far a neighbour reaches in, in units of the frame's short
// side; each side's offset adds to that for its own side.
const SIDES = ['top', 'right', 'bottom', 'left'];

export class ScreenBlendModule extends Module {
  static uid = 'e59a8a9f';

  constructor(glCanvas, id) {
    super('ScreenBlend', glCanvas, id);
    this.inputs = [
      { id: 'c966', name: 'source', type: 'video' },
      { id: '3cea', name: 'top', type: 'video' },
      { id: '428e', name: 'right', type: 'video' },
      { id: '553e', name: 'bottom', type: 'video' },
      { id: '5901', name: 'left', type: 'video' },
    ];
    this.outputs = [{ id: '78ca', name: 'out', type: 'video' }];
    this.params = {
      amount: { id: '6f12', value: 0.3, min: 0, max: 1, step: 0.01, label: 'Amount' },
      top: { id: '7a0d', value: 0, min: -1, max: 1, step: 0.01, label: 'Top' },
      right: { id: '80f5', value: 0, min: -1, max: 1, step: 0.01, label: 'Right' },
      bottom: { id: '9008', value: 0, min: -1, max: 1, step: 0.01, label: 'Bottom' },
      left: { id: 'd4a0', value: 0, min: -1, max: 1, step: 0.01, label: 'Left' },
    };
    this.createShader(screenBlendFrag);
    this.createOutputFBO();
  }

  process(graph, glCanvas) {
    const source = this.getInput(graph, 0);
    const sides = SIDES.map((_, i) => this.getInput(graph, i + 1));
    const any = source || sides.find(Boolean);
    if (!any) return;

    const amount = this.params.amount.value;
    const reach = SIDES.map(s => Math.min(Math.max(amount + this.params[s].value, 0), 1));
    const gain = sides.map((tex, i) => (tex && reach[i] > 0 ? 1 : 0));
    const short = Math.min(glCanvas.width, glCanvas.height);

    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    // Every sampler gets a texture; an absent input's gain or hasSource is 0
    this.shader.setUniform('tSource', source || any);
    this.shader.setUniform('tTop', sides[0] || any);
    this.shader.setUniform('tRight', sides[1] || any);
    this.shader.setUniform('tBottom', sides[2] || any);
    this.shader.setUniform('tLeft', sides[3] || any);
    this.shader.setUniform('hasSource', source ? 1 : 0);
    this.shader.setUniform('reach', reach);
    this.shader.setUniform('gain', gain);
    this.shader.setUniform('aspect', [glCanvas.width / short, glCanvas.height / short]);
    this.renderQuad();
    this.outputFBO.end();
  }
}

registerModule('ScreenBlend', ScreenBlendModule);
