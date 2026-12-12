import { Module } from './Module.js';
import { noiseWeightFrag, noiseTemporalFrag, noiseSpatialFrag } from '../shaders/noise-reduce.js';
import { passthroughFrag } from '../shaders/passthrough.js';
import { vertSrc } from '../shaders/vert.js';
import { registerModule } from '../moduleRegistry.js';

// Strength's 0-100 to the noise's standard deviation, 0-0.1 per channel
const SIGMA_PER_STRENGTH = 0.001;
// Wavelet levels at pixel density 1: taps 1, 2, 4 and 8 pixels apart. Each
// doubling of the density adds one, so the filter reaches as far across the
// picture and its first level still sees single device pixels.
const LEVELS = 4;
// The noise in YCoCg's luma, for a standard deviation of 1 in each of R, G
// and B: sqrt(0.25^2 + 0.5^2 + 0.25^2)
const LUMA_NOISE = Math.sqrt(0.375);

// Reduces noise in its input: a temporal average where the picture holds
// still, then an edge-avoiding spatial filter (see NoiseReduce Module in
// ARCHITECTURE.md)
export class NoiseReduceModule extends Module {
  static uid = '1f672e5e';

  constructor(glCanvas, id) {
    super('NoiseReduce', glCanvas, id);
    this.inputs = [{ id: '0996', name: 'in', type: 'video' }];
    this.outputs = [{ id: '41f3', name: 'out', type: 'video' }];
    this.params = {
      // How much noise to remove: its standard deviation, in thousandths of
      // full scale (25 is about 6 levels of 255)
      strength: { id: '2e95', value: 25, min: 0, max: 100, step: 1, label: 'Strength' },
      // The most the last frames may weigh where the picture holds still; 0 is spatial only
      temporal: { id: '84cc', value: 0.8, min: 0, max: 0.98, step: 0.01, label: 'Temporal' },
      // How closely the spatial filter keeps edges and texture
      detail: { id: 'f8b4', value: 0.5, min: 0, max: 1, step: 0.01, label: 'Detail' },
      // How much harder colour noise is smoothed than luma's
      chroma: { id: '9177', value: 2, min: 1, max: 4, step: 0.1, label: 'Chroma' },
      mix: { id: 'cc73', value: 1, min: 0, max: 1, step: 0.01, label: 'Mix' },
    };
    this.weightShader = glCanvas.createShader(vertSrc, noiseWeightFrag);
    this.temporalShader = glCanvas.createShader(vertSrc, noiseTemporalFrag);
    this.spatialShader = glCanvas.createShader(vertSrc, noiseSpatialFrag);
    this.copyShader = glCanvas.createShader(vertSrc, passthroughFrag);
    this.createOutputFBO();
    // Averages drift below one 8-bit level a frame, so the history and the
    // levels between are half floats where the GPU can draw to them
    const opts = this._floatOptions(glCanvas);
    this.history = [this.createFramebuffer(opts), this.createFramebuffer(opts)];
    // Each pixel's history weight w and remaining noise v (see noiseWeightFrag)
    this.weights = [this.createFramebuffer(opts), this.createFramebuffer(opts)];
    this.levels = [this.createFramebuffer(opts), this.createFramebuffer(opts)];
    this.current = 0;      // which of history and weights hold the last frame's
    this.fresh = true;     // no history to blend: the next frame starts it
  }

  _floatOptions(g) {
    const gl = g.drawingContext;
    const webgl2 = g._renderer && g._renderer.webglVersion === 'webgl2';
    if (!(webgl2 && gl && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')))) {
      return {};
    }
    try {
      this.createFramebuffer({ width: 1, height: 1, density: 1, format: g.HALF_FLOAT }).remove();
      return { format: g.HALF_FLOAT };
    } catch (e) {
      return {};
    }
  }

  // Every buffer has followed the frame and come back cleared
  frameResized() {
    this.fresh = true;
  }

  _pass(target, shader, uniforms) {
    const g = this.glCanvas;
    target.begin();
    g.clear();
    g.shader(shader);
    for (const [k, v] of Object.entries(uniforms)) shader.setUniform(k, v);
    this.renderQuad();
    target.end();
  }

  process(graph, glCanvas) {
    const input = this.getInput(graph, 0);
    if (!input) return;
    const p = this.params;
    const sigma = p.strength.value * SIGMA_PER_STRENGTH;
    const temporal = p.temporal.value;
    const mix = p.mix.value;
    if (sigma <= 0 || mix <= 0) {
      this._pass(this.outputFBO, this.copyShader, { tex0: input });
      this.fresh = true;
      return;
    }
    const d = this.pixelDensity;
    const W = glCanvas.width * d, H = glCanvas.height * d;

    let src = input;
    if (temporal > 0) {
      const next = 1 - this.current;
      const texel = [1 / W, 1 / H];
      this._pass(this.weights[next], this.weightShader, {
        tex0: input, uHist: this.history[this.current], uLast: this.weights[this.current], uTexel: texel,
        uSigma: sigma, uTemporal: temporal, uFirst: this.fresh ? 1 : 0,
      });
      this._pass(this.history[next], this.temporalShader, {
        tex0: input, uHist: this.history[this.current], uWeight: this.weights[next], uTexel: texel,
      });
      this.current = next;
      this.fresh = false;
      src = this.history[next];
    } else {
      this.fresh = true;
    }

    // The noise's luma, and how far the range weights reach past it; each
    // pixel scales them by the noise the temporal pass has left it
    const sigmaL = sigma * LUMA_NOISE * 2 ** (2 - 3 * p.detail.value);
    const useWeight = temporal > 0 ? 1 : 0;
    const sigmaC = sigmaL * p.chroma.value;
    const levels = LEVELS + Math.max(0, Math.round(Math.log2(d)));
    for (let i = 0; i < levels; i++) {
      const last = i === levels - 1;
      const target = last ? this.outputFBO : this.levels[i % 2];
      // The range sigmas halve each level, as the noise left does
      const f = 2 ** -i;
      this._pass(target, this.spatialShader, {
        tex0: src, uOrig: input, uWeight: this.weights[this.current], uUseWeight: useWeight,
        uStep: [2 ** i / W, 2 ** i / H],
        uSigmaL: sigmaL * f, uSigmaC: sigmaC * f, uLast: last ? 1 : 0, uMix: mix,
      });
      src = target;
    }
  }

  dispose() {
    for (const fbo of [...this.history, ...this.weights, ...this.levels]) fbo.remove();
    this.history = this.weights = this.levels = [];
    this.weightShader = this.temporalShader = this.spatialShader = this.copyShader = null;
    super.dispose();
  }
}

registerModule('NoiseReduce', NoiseReduceModule);
