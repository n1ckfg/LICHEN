import { Module } from './Module.js';
import { vertSrc } from '../shaders/vert.js';
import { inpainterFrag, inpainterSeedFrag } from '../shaders/inpainter.js';
import { LaplaceFill } from './inpainter/LaplaceFill.js';
import { registerModule } from '../moduleRegistry.js';

// Fills the input's transparent areas (alpha below Threshold) from the colours
// round them, ported from the Processing Inpainter sketch (Shadertoy 4ty3Dy).
// That shader iterates a Laplacian solve over about 128 frames on a still
// image. This one solves it every frame on a pyramid (see LaplaceFill): each
// level is pulled down from the one below, then, from the top, pushed over
// the solved level above and smoothed with Smooth steps of Jacobi.

export class InpainterModule extends Module {
  static uid = '70b0cc46';

  constructor(glCanvas, id) {
    super('Inpainter', glCanvas, id);
    this.inputs = [{ id: '5bd4', name: 'in', type: 'video' }];
    this.outputs = [{ id: '5c51', name: 'out', type: 'video' }];
    this.params = {
      // Alpha a pixel needs to be kept; anything below it is filled
      threshold: { id: 'be7c', value: 0.5, min: 0.01, max: 1, step: 0.01, label: 'Threshold' },
      // Jacobi steps a level
      smooth: { id: 'd4eb', value: 4, min: 0, max: 32, step: 1, label: 'Smooth' },
      view: {
        id: 'f960', value: 0, min: 0, max: 1, step: 1, label: 'View', widget: 'dropdown',
        valueLabels: ['Inpainted', 'Mask'],
      },
    };
    this.seedShader = glCanvas.createShader(vertSrc, inpainterSeedFrag);
    this.fill = new LaplaceFill(this);
    this.createShader(inpainterFrag);
    this.createOutputFBO();
  }

  process(graph, glCanvas) {
    const input = this.getInput(graph, 0);
    if (!input) return;
    const threshold = this.params.threshold.value;
    const view = Math.round(this.params.view.value);

    let fill = null;
    if (view === 0) {
      const steps = Math.max(0, Math.round(this.params.smooth.value));
      fill = this.fill.solve(this.fragResolution(), steps, this.seedShader, (s) => {
        s.setUniform('tex0', input);
        s.setUniform('uThreshold', threshold);
      });
    }

    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    this.shader.setUniform('tex0', input);
    this.shader.setUniform('tex1', fill || input);
    this.shader.setUniform('uThreshold', threshold);
    this.shader.setUniform('uView', view);
    this.renderQuad();
    this.outputFBO.end();
  }

  dispose() {
    this.fill.dispose();
    this.seedShader = null;
    super.dispose();
  }
}

registerModule('Inpainter', InpainterModule);
