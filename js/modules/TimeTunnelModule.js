import { Module } from './Module.js';
import {
  timetunnelFeedbackFrag, timetunnelBlendFrag, timetunnelLatticeFrag, timetunnelBoltFrag,
  NOISE_SIZE, TENDRILS, BOLT_REACH,
} from '../shaders/timetunnel.js';
import { latkSegmentVert } from '../shaders/latk.js';
import { SegmentRenderer } from './latk/SegmentRenderer.js';
import { vertSrc } from '../shaders/vert.js';
import { registerModule } from '../moduleRegistry.js';

// The tunnel loops exactly every `loop` seconds, as SpiralGalaxy's does: two
// feedback worlds run half a cycle apart, and each restarts from black where
// its blend weight is zero and flat. The walls (the input) and the lightning
// don't loop.
const MAX_DT = 0.1;   // clamp long stalls so a tab switch doesn't jump the phase
const TAU = Math.PI * 2;

// The sketch's px, which its lightning is measured in, are this share of the
// frame's height, so the bolts look the same at any frame size
const BOLT_PX = 1 / 720;

// The blend shader's sin() hash, in JS. Doubles round differently from the
// GPU's floats, which changes which random values come out, not how they are
// distributed.
const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

// Each tendril's sway phase, which the sketch hashed in every pixel
const TENDRIL_PHASE = Array.from({ length: TENDRILS }, (_, i) => hash(i, 1.7) * TAU);

export class TimeTunnelModule extends Module {
  static uid = '56551ba1';

  constructor(glCanvas, id) {
    super('TimeTunnel', glCanvas, id);
    this.inputs = [{ id: 'df5e', name: 'in', type: 'video' }];
    this.outputs = [{ id: '4dca', name: 'out', type: 'video' }];
    // `random` ranges keep a fresh seed away from the knobs' degenerate ends: a
    // frozen tunnel at spin 0, trails that smear everything at the top of
    // trail, walls lost in the glare at the top of zoom, and no light on them
    // at light 0.
    this.params = {
      zoom: { id: '6a68', value: 3.0, min: 0.5, max: 10, step: 0.1, label: 'Zoom', random: [1.5, 6] },
      speed: { id: '054a', value: 1.0, min: 0.0, max: 5, step: 0.01, label: 'Speed', random: [0.2, 2] },
      loop: { id: 'dc1b', value: 20, min: 5, max: 120, step: 1, label: 'Loop', random: [10, 60] },
      pulses: { id: 'bba1', value: 4, min: 2, max: 16, step: 2, label: 'Pulses', random: [2, 8] },
      spin: { id: '4dd8', value: 0.5, min: 0, max: 3, step: 0.01, label: 'Spin', random: [0.15, 1.5] },
      trail: { id: 'b6b2', value: 0.9, min: 0.7, max: 0.94, step: 0.005, label: 'Trail', random: [0.82, 0.93] },
      warp: { id: '906d', value: 3.5, min: 0, max: 8, step: 0.1, label: 'Warp', random: [0.5, 5] },
      shock: { id: '8963', value: 1, min: 0, max: 2, step: 0.01, label: 'Shock', random: [0.3, 1.6] },
      tendrils: { id: 'fbdf', value: 1, min: 0, max: 2, step: 0.01, label: 'Tendrils', random: [0.2, 1.6] },
      chunks: { id: 'caaf', value: 1, min: 0, max: 1.5, step: 0.01, label: 'Chunks', random: [0.2, 1.3] },
      rings: { id: '671a', value: 1, min: 0, max: 3, step: 0.01, label: 'Rings', random: [0.3, 1.8] },
      gusts: { id: 'a72b', value: 1, min: 0, max: 3, step: 0.01, label: 'Gusts', random: [0.3, 1.8] },
      rays: { id: '292e', value: 1, min: 0, max: 2, step: 0.01, label: 'Rays', random: [0.3, 1.6] },
      bolts: { id: 'b579', value: 1, min: 0, max: 2, step: 0.01, label: 'Bolts', random: [0.3, 1.6] },
      strikes: { id: '3356', value: 1, min: 0, max: 4, step: 0.01, label: 'Strikes', random: [0.3, 2] },
      light: { id: '0032', value: 1, min: 0, max: 3, step: 0.01, label: 'Light', random: [0.4, 2] },
      bump: { id: '11b1', value: 1, min: 0, max: 4, step: 0.01, label: 'Bump', random: [0.2, 2.5] },
      shine: { id: '5503', value: 1, min: 0, max: 3, step: 0.01, label: 'Shine', random: [0.2, 2] },
      refract: { id: 'ce07', value: 0.5, min: 0, max: 3, step: 0.01, label: 'Refract', random: [0, 1.5] },
      hue: { id: 'f13d', value: 0, min: 0, max: 6.28, step: 0.01, label: 'Hue', random: true },
      // How finely the two feedback worlds render: Half draws them at half the
      // frame's pixel density, which costs about a quarter as much. It is not
      // part of the seed, so Seed never changes it.
      detail: { id: '1739', value: 0, min: 0, max: 1, step: 1, label: 'Detail', widget: 'dropdown', valueLabels: ['Full', 'Half'] },
      reseed: { id: 'ed45', value: 0, min: 0, max: 1, step: 1, label: 'Seed', widget: 'trigger' },
    };

    this.createShader(timetunnelFeedbackFrag);
    // With nothing cabled in, the module shows the tunnel alone, and the
    // program it uses has no material code to skip.
    this.blendShader = glCanvas.createShader(vertSrc, timetunnelBlendFrag(true));
    this.plainShader = glCanvas.createShader(vertSrc, timetunnelBlendFrag(false));
    this.createOutputFBO();

    // The feedback pass's noise lattice, filled on the first frame. It has a
    // size of its own, so a frame resize leaves it alone.
    this.latticeShader = glCanvas.createShader(vertSrc, timetunnelLatticeFrag);
    this.lattice = this.createFramebuffer({
      width: NOISE_SIZE, height: NOISE_SIZE, density: 1, textureFiltering: glCanvas.NEAREST,
    });
    this.latticeReady = false;

    // The lightning: live bolts, drawn as segments into a buffer of their own
    this.segments = new SegmentRenderer(glCanvas, 'TimeTunnel');
    this.boltShader = glCanvas.createShader(latkSegmentVert, timetunnelBoltFrag);
    this.boltFBO = this.createFramebuffer();
    this.boltStream = { data: new Float32Array(4 * 4096), count: 0 };
    this.liveBolts = [];
    this.boltClock = 0;    // ms, run by the module's own clock
    this.nextStrike = 0;
    this.boltsDrawn = false;

    // Every new tunnel starts from its own seed. Patch loads and duplicates
    // then restore the saved params and seed over this one.
    this.randomize();

    this.worlds = [this._makeWorld(0.0), this._makeWorld(0.5)];
    this.cycles = 0;
    this.travel = 0;
    this.lastTime = performance.now();
    this.tendArr = new Float32Array(TENDRILS * 4);
  }

  _makeWorld(offset) {
    const w = { offset, read: null, draw: null, half: false, age: 0, spinT: 0, epoch: null };
    this._allocWorld(w, false);
    return w;
  }

  // At Full the worlds' buffers are sized with the frame, as every other buffer
  // is. At Half they have an explicit size, which p5 leaves alone, so
  // _syncWorlds() follows the frame's size and density for them.
  _allocWorld(w, half) {
    w.read?.remove();
    w.draw?.remove();
    const opt = half
      ? { width: this.glCanvas.width, height: this.glCanvas.height, density: this.pixelDensity * 0.5 }
      : {};
    w.read = this.createFramebuffer(opt);
    w.draw = this.createFramebuffer(opt);
    w.half = half;
  }

  // New buffers start black, so a world remade mid-loop builds up again from
  // nothing, as it does at the start of each of its loops.
  _syncWorlds() {
    const half = Math.round(this.params.detail.value) === 1;
    for (const w of this.worlds) {
      const stale = w.half !== half || (half && (
        w.draw.width !== this.glCanvas.width || w.draw.height !== this.glCanvas.height ||
        w.draw.density !== this.pixelDensity * 0.5));
      if (!stale) continue;
      this._allocWorld(w, half);
      this._resetWorld(w);
    }
  }

  _resetWorld(w) {
    for (const fbo of [w.read, w.draw]) {
      fbo.begin();
      this.glCanvas.clear();
      fbo.end();
    }
    w.spinT = w.age * this.params.spin.value;
  }

  _drawFeedback(w, glCanvas, period) {
    const p = this.params;
    // The tendrils' terms that depend only on the world's clock
    const t = this.tendArr;
    for (let i = 0; i < TENDRILS; i++) {
      t[i * 4] = w.age * 0.9 + TENDRIL_PHASE[i];
      t[i * 4 + 1] = w.age * 0.55 + i * 2.4;
      t[i * 4 + 2] = w.age * 3.2 + i * 2.1;
      t[i * 4 + 3] = 0.035 + 0.02 * (0.5 + 0.5 * Math.sin(w.age * 2.0 + i * 1.9));
    }

    w.draw.begin();
    glCanvas.clear();
    glCanvas.shader(this.shader);
    this.shader.setUniform('u_prev', w.read);
    this.shader.setUniform('u_noise', this.lattice);
    // The world's own pixels, which are the frame's at Full
    this.shader.setUniform('uResolution', [w.draw.width * w.draw.density, w.draw.height * w.draw.density]);
    this.shader.setUniform('u_age', w.age);
    this.shader.setUniform('u_spinT', w.spinT);
    this.shader.setUniform('u_trail', p.trail.value);
    this.shader.setUniform('u_period', period);
    this.shader.setUniform('u_shock', p.shock.value);
    this.shader.setUniform('u_tendrils', p.tendrils.value);
    this.shader.setUniform('u_chunks', p.chunks.value);
    this.shader.setUniform('u_rings', p.rings.value);
    this.shader.setUniform('u_tend', t);
    this.renderQuad();
    w.draw.end();
  }

  // The sketch's lightning: every 120-640 ms (divided by Strikes) a bolt, and a
  // quarter of the time two, strikes from the centre to a random point on the
  // frame's edge, forking as it goes, and fades over 160-440 ms. Like the
  // sketch, it draws on Math.random, so a seed doesn't set it.
  _strike(now) {
    const W = this.glCanvas.width, H = this.glCanvas.height;
    const px = H * BOLT_PX;
    const rand = Math.random;

    // Midpoint displacement: appends the points after (x0, y0)
    const jagged = (x0, y0, x1, y1, disp, pts) => {
      if (disp > 1.5 * px) {
        let mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
        const dx = x1 - x0, dy = y1 - y0;
        const len = Math.hypot(dx, dy) || 1;
        const off = (rand() - 0.5) * disp;
        mx += (-dy / len) * off;
        my += (dx / len) * off;
        jagged(x0, y0, mx, my, disp * 0.55, pts);
        jagged(mx, my, x1, y1, disp * 0.55, pts);
      } else {
        pts.push(x1, y1);
      }
    };
    const grow = (x0, y0, ang, len, level, branches) => {
      const pts = [x0, y0];
      jagged(x0, y0, x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len, len * 0.3, pts);
      branches.push({ pts, level });
      const n = pts.length / 2;
      if (level <= 0 || n < 4) return;
      const forks = 1 + (rand() < 0.65 ? 1 : 0);
      for (let i = 0; i < forks; i++) {
        const j = 1 + Math.floor(rand() * (n - 2));
        grow(pts[j * 2], pts[j * 2 + 1], ang + (rand() - 0.5) * 2.2,
          len * (0.35 + rand() * 0.3), level - 1, branches);
      }
    };

    // From the centre to the frame's edge
    const cx = W * 0.5, cy = H * 0.5;
    const ang = rand() * TAU;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let len = Infinity;
    if (dx > 0) len = Math.min(len, (W - cx) / dx); else if (dx < 0) len = Math.min(len, -cx / dx);
    if (dy > 0) len = Math.min(len, (H - cy) / dy); else if (dy < 0) len = Math.min(len, -cy / dy);

    const branches = [];
    grow(cx, cy, ang, len, 3, branches);
    // In scope units, as the segment shader takes them
    for (const b of branches) {
      for (let i = 0; i < b.pts.length; i += 2) {
        b.pts[i] = b.pts[i] / W * 2 - 1;
        b.pts[i + 1] = 1 - b.pts[i + 1] / H * 2;
      }
    }
    return { branches, t0: now, life: 160 + rand() * 280, seed: rand() * 1000 };
  }

  _drawBolts(glCanvas, dt) {
    const p = this.params;
    const now = (this.boltClock += dt * 1000);
    const strikes = p.strikes.value;
    if (p.bolts.value > 0 && strikes > 0 && now >= this.nextStrike) {
      this.liveBolts.push(this._strike(now));
      if (Math.random() < 0.25) this.liveBolts.push(this._strike(now));
      this.nextStrike = now + (120 + Math.random() * 520) / strikes;
    }
    this.liveBolts = this.liveBolts.filter((b) => now - b.t0 < b.life);

    if (!this.liveBolts.length || p.bolts.value <= 0) {
      // Clear the buffer once, and leave it
      if (this.boltsDrawn) {
        this.boltFBO.begin();
        glCanvas.clear();
        this.boltFBO.end();
        this.boltsDrawn = false;
      }
      return;
    }

    // Each point's colour key holds its bolt's fade (red) and its branch's
    // level (green); -1 ends a branch
    let count = 0;
    for (const b of this.liveBolts) for (const br of b.branches) count += br.pts.length / 2;
    const s = this.boltStream;
    if (s.data.length < count * 4) s.data = new Float32Array(count * 8);
    const d = s.data;
    let o = 0;
    for (const b of this.liveBolts) {
      const flick = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(now * 0.09 + b.seed));
      const fade = (1 - (now - b.t0) / b.life) * flick;
      for (const br of b.branches) {
        const key = (Math.round(fade * 255) << 16) | (br.level << 8);
        const n = br.pts.length / 2;
        for (let i = 0; i < n; i++) {
          d[o] = br.pts[i * 2];
          d[o + 1] = br.pts[i * 2 + 1];
          d[o + 2] = i < n - 1 ? key : -1;
          d[o + 3] = 0;
          o += 4;
        }
      }
    }
    s.count = count;

    const px = 2 * BOLT_PX;   // one of the sketch's px, in scope units
    const feather = 2 / glCanvas.height / this.pixelDensity;
    this.boltFBO.begin();
    glCanvas.clear();
    this.segments.drawSegments(this.boltShader, s, glCanvas.LIGHTEST, (sh) => {
      sh.setUniform('uSize', BOLT_REACH * px + feather);
      sh.setUniform('uPx', px);
      sh.setUniform('uFeather', feather);
      sh.setUniform('uStrength', p.bolts.value);
    });
    this.boltFBO.end();
    this.boltsDrawn = true;
  }

  process(graph, glCanvas) {
    const p = this.params;
    const loopSecs = p.loop.value;
    const period = loopSecs / p.pulses.value;

    // Accumulated, not read off an absolute clock, so turning Loop, Spin or
    // Speed changes a rate without jumping the picture.
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, MAX_DT);
    this.lastTime = now;
    this.cycles += dt / loopSecs;
    this.travel = (this.travel + dt * p.speed.value) % 2;

    const phase = this.cycles - Math.floor(this.cycles);
    // Weight of world B: 1 at phase 0, 0 at phase 0.5, flat at both
    const mixB = 0.5 + 0.5 * Math.cos(phase * TAU);
    const loopTime = phase * loopSecs;

    if (!this.latticeReady) {
      this.lattice.begin();
      glCanvas.clear();
      glCanvas.shader(this.latticeShader);
      this.renderQuad();
      this.lattice.end();
      this.latticeReady = true;
    }

    this._syncWorlds();
    for (const w of this.worlds) {
      const u = this.cycles - w.offset;
      const epoch = Math.floor(u);
      w.age = (u - epoch) * loopSecs;
      w.spinT += dt * p.spin.value;
      if (epoch !== w.epoch) { w.epoch = epoch; this._resetWorld(w); }
      this._drawFeedback(w, glCanvas, period);
    }

    this._drawBolts(glCanvas, dt);

    const inputFBO = this.getInput(graph, 0);
    const sh = inputFBO ? this.blendShader : this.plainShader;

    this.outputFBO.begin();
    glCanvas.clear();
    glCanvas.shader(sh);
    sh.setUniform('tex0', this.worlds[0].draw);
    sh.setUniform('tex1', this.worlds[1].draw);
    sh.setUniform('u_bolts', this.boltFBO);
    sh.setUniform('u_noise', this.lattice);
    sh.setUniform('u_mix', mixB);
    sh.setUniform('uResolution', this.fragResolution());
    sh.setUniform('u_time', loopTime);
    sh.setUniform('u_zt', fract(loopTime / period));
    sh.setUniform('u_warp', p.warp.value);
    sh.setUniform('u_rays', p.rays.value);
    sh.setUniform('u_gusts', p.gusts.value);
    sh.setUniform('u_flicker', 0.94 + 0.06 * hash(Math.floor(loopTime * 28), 1.7));
    sh.setUniform('u_hueCS', [Math.cos(p.hue.value), Math.sin(p.hue.value)]);
    if (inputFBO) {
      sh.setUniform('u_in', inputFBO);
      sh.setUniform('u_zoom', p.zoom.value);
      sh.setUniform('u_travel', this.travel);
      sh.setUniform('u_light', p.light.value);
      sh.setUniform('u_bump', p.bump.value);
      sh.setUniform('u_shine', p.shine.value);
      sh.setUniform('u_refract', p.refract.value);
    }
    this.renderQuad();
    this.outputFBO.end();

    for (const w of this.worlds) { const r = w.read; w.read = w.draw; w.draw = r; }
  }

  dispose() {
    for (const w of this.worlds) { w.read?.remove(); w.draw?.remove(); w.read = null; w.draw = null; }
    this.worlds = [];
    this.blendShader = null;
    this.plainShader = null;
    this.latticeShader = null;
    this.lattice?.remove();
    this.lattice = null;
    this.segments?.dispose();
    this.segments = null;
    this.boltShader = null;
    this.boltFBO?.remove();
    this.boltFBO = null;
    this.liveBolts = [];
    super.dispose();
  }
}

registerModule('TimeTunnel', TimeTunnelModule);
