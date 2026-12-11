import { Module } from './Module.js';
import { vertSrc } from '../shaders/vert.js';
import { screenBlendFrag, screenBlendSeedFrag } from '../shaders/screen-blend.js';
import { LaplaceFill } from './inpainter/LaplaceFill.js';
import { registerModule } from '../moduleRegistry.js';

// Screens four neighbouring pictures onto the source across its edges. Each
// neighbour's edge is painted onward over the source by Inpainter's membrane
// fill: the top input's bottom edge down from the top, the left input's right
// edge in from the left, and so on (see js/shaders/screen-blend.js). Amount
// is how far a neighbour reaches in, in units of the frame's short side; each
// side's offset adds to that for its own side.
const SIDES = ['top', 'right', 'bottom', 'left'];
// Jacobi steps a level, Inpainter's default Smooth
const STEPS = 4;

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
    this.seedShader = glCanvas.createShader(vertSrc, screenBlendSeedFrag);
    // One fill a side, so each keeps its working buffers at its own size
    this.fills = SIDES.map(() => new LaplaceFill(this));
    this.createShader(screenBlendFrag);
    this.createOutputFBO();
  }

  process(graph, glCanvas) {
    const source = this.getInput(graph, 0);
    const sides = SIDES.map((_, i) => this.getInput(graph, i + 1));
    const any = source || sides.find(Boolean);
    if (!any) return;

    const [W, H] = this.fragResolution();
    const shortPx = Math.min(W, H);
    const amount = this.params.amount.value;
    const reach = SIDES.map(s => Math.min(Math.max(amount + this.params[s].value, 0), 1));
    const mapA = [0, 0, 0, 0];
    const mapB = [0, 0, 0, 0];
    const gain = [0, 0, 0, 0];
    const solved = SIDES.map((side, i) => {
      const tex = sides[i];
      if (!tex || reach[i] <= 0) return null;
      // Top and bottom run down the frame, right and left across it
      const across = side === 'right' || side === 'left';
      const N = across ? W : H;
      // The band, B pixels deep, and as much of the neighbour beside it
      const B = Math.min(Math.ceil(reach[i] * shortPx), N);
      const L = 2 * B;
      // Top and left put the neighbour's strip first along the axis
      const stripFirst = side === 'top' || side === 'left';
      const fill = this.fills[i].solve(across ? [L, H] : [W, L], STEPS, this.seedShader, (s) => {
        s.setUniform('tex0', tex);
        s.setUniform('uAxis', across ? 1 : 0);
        s.setUniform('uKnown', stripFirst ? [0, B / L] : [B / L, 1]);
        // The strip is the neighbour's last B pixels, or its first B
        s.setUniform('uMap', stripFirst ? [(N - B) / N, L / N] : [-B / N, L / N]);
      });
      // Where the output's coordinate on this axis falls in the domain
      mapA[i] = stripFirst ? B / L : (B - N) / L;
      mapB[i] = N / L;
      gain[i] = 1;
      return fill;
    });

    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    // Every sampler gets a texture; an absent input's gain or hasSource is 0
    this.shader.setUniform('tSource', source || any);
    this.shader.setUniform('tTop', solved[0] || any);
    this.shader.setUniform('tRight', solved[1] || any);
    this.shader.setUniform('tBottom', solved[2] || any);
    this.shader.setUniform('tLeft', solved[3] || any);
    this.shader.setUniform('hasSource', source ? 1 : 0);
    this.shader.setUniform('reach', reach);
    this.shader.setUniform('gain', gain);
    this.shader.setUniform('mapA', mapA);
    this.shader.setUniform('mapB', mapB);
    this.shader.setUniform('aspect', [W / shortPx, H / shortPx]);
    this.renderQuad();
    this.outputFBO.end();
  }

  dispose() {
    for (const f of this.fills) f.dispose();
    this.seedShader = null;
    super.dispose();
  }
}

registerModule('ScreenBlend', ScreenBlendModule);
