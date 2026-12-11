import { vertSrc } from '../../shaders/vert.js';
import { inpainterPullFrag, inpainterPushFrag, inpainterSmoothFrag } from '../../shaders/inpainter.js';

// The membrane fill behind Inpainter and ScreenBlend: the solution of
// Laplace's equation with the known pixels fixed and the buffer's edge left
// free, solved every frame on a pyramid. A seed pass, which the caller gives,
// writes each pixel's known colour in rgb and how much of it is known in alpha
// (see js/shaders/inpainter.js). Each level is then pulled down from the one
// below and, from the top, pushed over the solved level above and smoothed
// with Jacobi steps. One LaplaceFill keeps one set of working buffers, so a
// module solving several domains a frame keeps one for each.
export class LaplaceFill {
  constructor(module) {
    this.module = module;
    const g = module.glCanvas;
    this.pullShader = g.createShader(vertSrc, inpainterPullFrag);
    this.pushShader = g.createShader(vertSrc, inpainterPushFrag);
    this.smoothShader = g.createShader(vertSrc, inpainterSmoothFrag);
    // Working buffers by name, at density 1. Half float where it can be drawn
    // to, so colours averaged up and down the pyramid don't band.
    this.targets = new Map();
    this.hasFloat = this._detectFloat(g);
  }

  _detectFloat(glCanvas) {
    const gl = glCanvas.drawingContext;
    const webgl2 = glCanvas._renderer && glCanvas._renderer.webglVersion === 'webgl2';
    return !!(webgl2 && gl && gl.getExtension &&
      (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')));
  }

  // A named working buffer of w x h physical pixels
  _target(name, w, h) {
    let t = this.targets.get(name);
    if (t && t.w === w && t.h === h) return t.fbo;
    if (t) {
      t.fbo.resize(w, h);
    } else {
      const g = this.module.glCanvas;
      const opts = { width: w, height: h, density: 1, channels: g.RGBA };
      let fbo = null;
      if (this.hasFloat) {
        try {
          fbo = this.module.createFramebuffer({ format: g.HALF_FLOAT, ...opts });
        } catch (e) {
          this.hasFloat = false;
        }
      }
      t = { fbo: fbo || this.module.createFramebuffer(opts) };
      this.targets.set(name, t);
    }
    t.w = w;
    t.h = h;
    return t.fbo;
  }

  // One full-screen pass into fbo, under REPLACE so p5's blend can't fold the
  // known weight in alpha into the colour; end() pops the blend mode back
  _pass(shader, fbo, setup) {
    const g = this.module.glCanvas;
    fbo.begin();
    g.clear();
    g.blendMode(g.REPLACE);
    g.shader(shader);
    setup(shader);
    this.module.renderQuad();
    fbo.end();
  }

  // Solves a domain of w x h physical pixels, seeded by seedShader with
  // seedSetup(shader) setting its uniforms, with `steps` Jacobi steps a level.
  // Returns the solved buffer, which holds until the next solve.
  solve([w0, h0], steps, seedShader, seedSetup) {
    // Level 0 is the domain, and each level above is half the one below,
    // rounded up, to 1 x 1
    const sizes = [[w0, h0]];
    for (let [w, h] = sizes[0]; w > 1 || h > 1;) {
      w = Math.ceil(w / 2);
      h = Math.ceil(h / 2);
      sizes.push([w, h]);
    }
    const top = sizes.length - 1;
    const pulled = sizes.map(([w, h], k) => this._target(`p${k}`, w, h));

    this._pass(seedShader, pulled[0], seedSetup);
    for (let k = 0; k < top; k++) {
      this._pass(this.pullShader, pulled[k + 1], (s) => {
        s.setUniform('tex0', pulled[k]);
        s.setUniform('uFineSize', sizes[k]);
      });
    }

    let solved = null;
    for (let k = top; k >= 0; k--) {
      const [w, h] = sizes[k];
      let cur = this._target(`a${k}`, w, h);
      let next = this._target(`b${k}`, w, h);
      const coarse = solved;
      this._pass(this.pushShader, cur, (s) => {
        s.setUniform('tex0', pulled[k]);
        // Every sampler is set, so the top level binds itself (see Set every
        // sampler in ARCHITECTURE.md)
        s.setUniform('tex1', coarse || pulled[k]);
        s.setUniform('uSize', sizes[k]);
        s.setUniform('uCoarseSize', coarse ? sizes[k + 1] : sizes[k]);
        s.setUniform('uHasCoarse', coarse ? 1 : 0);
      });
      for (let i = 0; i < steps; i++) {
        const src = cur;
        this._pass(this.smoothShader, next, (s) => {
          s.setUniform('tex0', pulled[k]);
          s.setUniform('tex1', src);
          s.setUniform('uSize', sizes[k]);
        });
        [cur, next] = [next, cur];
      }
      solved = cur;
    }
    return solved;
  }

  dispose() {
    for (const t of this.targets.values()) t.fbo.remove();
    this.targets.clear();
    this.pullShader = null;
    this.pushShader = null;
    this.smoothShader = null;
  }
}
