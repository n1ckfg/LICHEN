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
// Opposite sides solved together, by index into SIDES; the first's domain
// is laid in reflected
const PAIRS = [
  { first: 0, second: 2, across: false },
  { first: 3, second: 1, across: true },
];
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
    // One fill for top and bottom, one for left and right (see
    // js/shaders/screen-blend.js), each keeping its own working buffers
    this.fills = PAIRS.map(() => new LaplaceFill(this));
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
    const solved = PAIRS.map(({ first, second, across }, k) => {
      const N = across ? W : H;
      // Each side's band, B pixels deep, or 0 when it's left out
      const depth = (i) => (sides[i] && reach[i] > 0 ? Math.min(Math.ceil(reach[i] * shortPx), N) : 0);
      const B1 = depth(first);
      const B2 = depth(second);
      if (!B1 && !B2) return null;
      // Each side's band and strip fill a segment of L pixels, a power of
      // two at least twice the deeper band, so the strips meet at L. No
      // texel of the pyramid straddles them until a segment is one texel,
      // and by then both are known: neither side's fill reaches the other's.
      const L = 2 ** Math.ceil(Math.log2(2 * Math.max(B1, B2)));
      const S1 = B1 ? L - B1 : 0;
      const S2 = B2 ? L - B2 : 0;
      const D = B1 + S1 + S2 + B2;
      const fill = this.fills[k].solve(across ? [D, H] : [W, D], STEPS, this.seedShader, (s) => {
        // Every sampler is set, so a side left out binds its partner's input
        s.setUniform('tex0', sides[B1 ? first : second]);
        s.setUniform('tex1', sides[B2 ? second : first]);
        s.setUniform('uAxis', across ? 1 : 0);
        s.setUniform('uLayout', [B1, B2, D, N]);
        s.setUniform('uStrips', [S1, S2]);
      });
      // Where the output's coordinate c on this axis falls in the buffer:
      // the first band runs back from B1, the second back from its end
      if (B1) {
        mapA[first] = B1 / D;
        mapB[first] = -N / D;
        gain[first] = 1;
      }
      if (B2) {
        mapA[second] = (B1 + S1 + S2 + N) / D;
        mapB[second] = -N / D;
        gain[second] = 1;
      }
      return fill;
    });

    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    // Every sampler gets a texture; an absent input's gain or hasSource is 0
    this.shader.setUniform('tSource', source || any);
    this.shader.setUniform('tVert', solved[0] || any);
    this.shader.setUniform('tHoriz', solved[1] || any);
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
