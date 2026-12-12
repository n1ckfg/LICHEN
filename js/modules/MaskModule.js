import { Module } from './Module.js';
import { vertSrc } from '../shaders/vert.js';
import { maskFrag, maskShapeFrag, maskBlurFrag, MASK_MAX_POINTS, MASK_BLUR_MAX_SIGMA } from '../shaders/mask.js';
import { letterbox } from '../frame.js';
import { registerModule } from '../moduleRegistry.js';

// Mode, in drop-down order. Patches save it as its index, so append, never insert.
const ADD = 0;          // the inside is kept, the outside transparent
const SUBTRACT = 1;     // the inside is transparent

const HIT = 7;          // screen pixels: how near a press must be to a point or handle
const DRAG = 3;         // screen pixels a press moves before it is a drag
const FLATTEN_PX = 4;   // frame pixels of a curve's control polygon per segment
const VIEW_DIM = 0.3;   // the fullscreen view's brightness where the mask takes the picture away
const SNAP = Math.PI / 12;  // Shift-rotate steps, 15°

const OUTLINE = [90, 220, 255];

// Mapping's editor shares these (see Mapping Module)
export { HIT as MASK_HIT, DRAG as MASK_DRAG, OUTLINE as MASK_OUTLINE };

// Affine maps in frame pixels: x' = a x + c y + e, y' = b x + d y + f
const affine = {
  mul: (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ],
  rotate: (t) => [Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t), 0, 0],
  scale: (sx, sy) => [sx, 0, 0, sy, 0, 0],
  translate: (x, y) => [1, 0, 0, 1, x, y],
};

// The point of a cubic Bezier at t
function cubic(p0, p1, p2, p3, t) {
  const s = 1 - t;
  const a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

// A mask is { closed, points }, and a point { x, y, hin, hout }: its place in
// uv of the frame (0–1 across, 0–1 down), and its handles as [du, dv] offsets
// from it, or null on a corner. uv keeps a mask on the same part of the
// picture when the frame changes size.
export class MaskModule extends Module {
  static uid = '7b91af60';

  // Mapping builds on this class, with its own type (see Mapping Module)
  constructor(glCanvas, id, type = 'Mask') {
    super(type, glCanvas, id);
    this.inputs = [{ id: '05f1', name: 'in', type: 'video' }];
    this.outputs = [{ id: '1e56', name: 'out', type: 'video' }];
    this.params = {
      mode: {
        id: '5a28', value: ADD, min: 0, max: 1, step: 1, label: 'Mode', widget: 'dropdown',
        valueLabels: ['Add', 'Subtract'],
      },
      // Logical pixels
      feather: { id: '7bf9', value: 0, min: 0, max: 100, step: 0.1, label: 'Feather' },
      // Logical pixels: positive pulls each mask's edge in, negative pushes it out
      choke: { id: 'd326', value: 0, min: -50, max: 50, step: 0.1, label: 'Choke' },
    };
    this.masks = [];
    // Editing state, never saved: the selected points, the mask whose
    // transform box is showing ({ mask, angle }), the press being dragged and
    // the selection box in screen pixels
    this.selected = new Set();
    this.xform = null;
    this.drag = null;
    this.box = null;

    // Any change to the masks bumps the version, so the mask is drawn again
    this.version = 0;
    this._builtKey = null;
    this._maskTex = null;
    this._bufs = { a: null, b: null };
    this._input = null;
    this._viewFBO = null;

    this.createShader(maskFrag);
    this.createOutputFBO();
    this.shapeShader = glCanvas.createShader(vertSrc, maskShapeFrag);
    this.blurShader = glCanvas.createShader(vertSrc, maskBlurFrag);

    this._hintEl = document.createElement('div');
    this._hintEl.className = 'mask-hint retro-hint';
    this._hintEl.textContent = 'Click: add a point · Drag a point: curve · Click the first point: close · ' +
      'Double-click a point: transform · Drag: select · Shift/Ctrl-click: add/remove · Delete: remove · ESC to exit';
    document.body.appendChild(this._hintEl);
  }

  // - - - Rendering - - -

  process(graph, glCanvas) {
    const input = this.getInput(graph, 0);
    this._input = input;
    if (!input) return;
    this._maskTex = this._buildMask(glCanvas);
    this._composite(this.outputFBO, input, 0);
  }

  _composite(fbo, input, dim) {
    const g = this.glCanvas;
    const sh = this.shader;
    fbo.begin();
    g.clear();
    g.shader(sh);
    sh.setUniform('tex0', input);
    sh.setUniform('uMask', this._maskTex || input);
    sh.setUniform('uMasked', this._maskTex ? 1 : 0);
    sh.setUniform('uSubtract', this._subtract() ? 1 : 0);
    sh.setUniform('uDim', dim);
    this.renderQuad();
    fbo.end();
  }

  _subtract() {
    return Math.round(this.params.mode.value) === SUBTRACT;
  }

  // Fullscreen shows the output with what the mask takes away dimmed, not
  // gone, so there is picture to draw the next mask on
  fullscreenFBO() {
    if (!this._input) return this.outputFBO;
    this._viewFBO ??= this.createFramebuffer();
    this._composite(this._viewFBO, this._input, VIEW_DIM);
    return this._viewFBO;
  }

  // A quad covering a framebuffer of any size, through its own camera
  _quad(fbo) {
    const g = this.glCanvas;
    g.noStroke();
    g.rect(-fbo.width / 2, -fbo.height / 2, fbo.width, fbo.height);
  }

  _sizedFBO(fbo, w, h) {
    if (!fbo) return this.createFramebuffer({ width: w, height: h, density: 1 });
    if (fbo.width !== w || fbo.height !== h) fbo.resize(w, h);
    return fbo;
  }

  // The mask's coverage, 0–1 in red, drawn again only when the masks, Feather,
  // Choke or the frame change. null with no closed mask.
  _buildMask(g) {
    const masks = this.masks.filter(m => m.closed && m.points.length >= 2);
    if (!masks.length) {
      this._builtKey = null;
      return null;
    }
    const feather = Math.max(0, this.params.feather.value);
    const choke = this.params.choke.value;
    const key = `${this.version}|${feather}|${choke}|${g.width}|${g.height}|${this.pixelDensity}`;
    if (key === this._builtKey && this._maskTex) return this._maskTex;
    this._builtKey = key;
    return this._coverage(masks, { x: 0, y: 0, w: g.width, h: g.height }, this._bufs, feather, choke);
  }

  // The coverage of masks over a region of the frame ({ x, y, w, h }, logical
  // pixels), 0–1 in red, drawn into bufs.a and bufs.b (made or resized here).
  // Returns the one holding it. Feather is the Gaussian's reach either side,
  // so sigma is half of it, as Blur's radius is; a wide one runs on a coarser
  // grid. maxSize holds the buffers' longer side, coarsening the grid too.
  _coverage(masks, region, bufs, feather, choke, maxSize = Infinity) {
    const g = this.glCanvas;
    const d = this.pixelDensity;
    const W = g.width, H = g.height;
    const sigma = feather / 2 * d;
    let k = 1;
    while ((sigma / k > MASK_BLUR_MAX_SIGMA || Math.max(region.w, region.h) * d / k > maxSize) && k < 64) k *= 2;
    const fw = Math.max(1, Math.ceil(region.w * d / k));
    const fh = Math.max(1, Math.ceil(region.h * d / k));
    bufs.a = this._sizedFBO(bufs.a, fw, fh);
    bufs.b = this._sizedFBO(bufs.b, fw, fh);
    const sx = fw / region.w, sy = fh / region.h;

    // Each mask over its own bounding box, as far out as it can reach, so
    // the cost follows the masks' area rather than the frame's
    const margin = Math.max(0, -choke) + 1 / sx;
    const sh = this.shapeShader;
    const fbo = bufs.a;
    fbo.begin();
    g.clear();
    g.blendMode(g.LIGHTEST);
    g.shader(sh);
    g.noStroke();
    for (const mask of masks) {
      const poly = this._flatten(mask, W, H, MASK_MAX_POINTS);
      const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]);
      const x0 = Math.max(0, Math.floor((Math.min(...xs) - margin - region.x) * sx));
      const y0 = Math.max(0, Math.floor((Math.min(...ys) - margin - region.y) * sy));
      const x1 = Math.min(fw, Math.ceil((Math.max(...xs) + margin - region.x) * sx));
      const y1 = Math.min(fh, Math.ceil((Math.max(...ys) + margin - region.y) * sy));
      if (x1 <= x0 || y1 <= y0) continue;
      const pts = [];
      for (const [x, y] of poly) pts.push(x, y, 0, 0);
      while (pts.length < MASK_MAX_POINTS * 4) pts.push(0);
      sh.setUniform('uOrigin', [region.x, region.y]);
      sh.setUniform('uPxScale', [sx, sy]);
      sh.setUniform('uChoke', choke);
      sh.setUniform('uCount', poly.length);
      sh.setUniform('uPts', pts);
      g.rect(x0 - fw / 2, y0 - fh / 2, x1 - x0, y1 - y0);
    }
    g.blendMode(g.BLEND);
    fbo.end();

    let src = bufs.a;
    let dst = bufs.b;
    if (feather > 0) {
      const sigmaT = feather / 2 * sx;
      const bh = this.blurShader;
      for (const step of [[1 / fw, 0], [0, 1 / fh]]) {
        dst.begin();
        g.clear();
        g.shader(bh);
        bh.setUniform('tex0', src);
        bh.setUniform('uStep', step);
        bh.setUniform('uSigma', sigmaT);
        this._quad(dst);
        dst.end();
        [src, dst] = [dst, src];
      }
    }
    return src;
  }

  // - - - Geometry - - -

  // A mask's outline as a closed polygon in frame pixels, curves cut into
  // segments, with at most max points
  _flatten(mask, W, H, max = Infinity) {
    const pts = mask.points;
    const n = pts.length;
    const edges = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const p0 = [a.x * W, a.y * H];
      const p3 = [b.x * W, b.y * H];
      if (!a.hout && !b.hin) {
        edges.push({ p0, segs: 1 });
        continue;
      }
      const p1 = a.hout ? [p0[0] + a.hout[0] * W, p0[1] + a.hout[1] * H] : p0;
      const p2 = b.hin ? [p3[0] + b.hin[0] * W, p3[1] + b.hin[1] * H] : p3;
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
        Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
      edges.push({ p0, p1, p2, p3, curve: true, segs: Math.min(64, Math.max(2, Math.ceil(len / FLATTEN_PX))) });
    }
    const total = edges.reduce((s, e) => s + e.segs, 0);
    if (total > max) {
      const straight = edges.filter(e => !e.curve).length;
      const room = Math.max(0, max - straight);
      const curveSegs = total - straight;
      for (const e of edges) if (e.curve) e.segs = Math.max(1, Math.floor(e.segs * room / curveSegs));
    }
    let out = [];
    for (const e of edges) {
      out.push(e.p0);
      for (let j = 1; j < e.segs; j++) out.push(cubic(e.p0, e.p1, e.p2, e.p3, j / e.segs));
    }
    // Only a mask of more than max points gets here: keep every so many
    if (out.length > max) {
      const step = out.length / max;
      out = Array.from({ length: max }, (_, i) => out[Math.floor(i * step)]);
    }
    return out;
  }

  // The transform box: the mask's extent along its own turned axes, in frame
  // pixels. u and v are the box's axes, hx and hy its half-sizes.
  _xformBox() {
    const g = this.glCanvas;
    return this._boxOf(this._flatten(this.xform.mask, g.width, g.height), this.xform.angle);
  }

  // A polygon's extent along axes turned by angle, as _xformBox() gives it
  _boxOf(poly, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) {
      const lx = x * c + y * s, ly = -x * s + y * c;
      x0 = Math.min(x0, lx); x1 = Math.max(x1, lx);
      y0 = Math.min(y0, ly); y1 = Math.max(y1, ly);
    }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return {
      center: [cx * c - cy * s, cx * s + cy * c],
      u: [c, s], v: [-s, c],
      hx: (x1 - x0) / 2, hy: (y1 - y0) / 2,
    };
  }

  // The box's grips in frame pixels: the anchor, four corners (turn) and four
  // side midpoints (scale), named by the side they sit on
  _xformGrips(box) {
    const { center: [cx, cy], u, v, hx, hy } = box;
    const at = (a, b) => [cx + u[0] * a + v[0] * b, cy + u[1] * a + v[1] * b];
    return [
      { part: 'move', at: at(0, 0) },
      { part: 'rotate', at: at(-hx, -hy) }, { part: 'rotate', at: at(hx, -hy) },
      { part: 'rotate', at: at(hx, hy) }, { part: 'rotate', at: at(-hx, hy) },
      { part: 'r', at: at(hx, 0) }, { part: 'l', at: at(-hx, 0) },
      { part: 'b', at: at(0, hy) }, { part: 't', at: at(0, -hy) },
    ];
  }

  // - - - Screen - - -

  // The fullscreen picture, letterboxed to the frame's shape as ui.js draws it
  _view(canvasW, canvasH) {
    return letterbox(this.glCanvas.width, this.glCanvas.height, canvasW, canvasH);
  }

  _toScreen(view, x, y) {
    return [view.dx + x * view.dw, view.dy + y * view.dh];
  }

  _toUV(view, sx, sy) {
    return [(sx - view.dx) / view.dw, (sy - view.dy) / view.dh];
  }

  _pxToScreen(view, [x, y]) {
    const g = this.glCanvas;
    return this._toScreen(view, x / g.width, y / g.height);
  }

  // The topmost point within reach of a press, as { mask, point, index }
  _hitPoint(view, mx, my) {
    for (let m = this.masks.length - 1; m >= 0; m--) {
      const mask = this.masks[m];
      for (let i = mask.points.length - 1; i >= 0; i--) {
        const pt = mask.points[i];
        const [sx, sy] = this._toScreen(view, pt.x, pt.y);
        if (Math.hypot(mx - sx, my - sy) <= HIT) return { mask, point: pt, index: i };
      }
    }
    return null;
  }

  // A selected curve point's handle within reach, as { point, which }
  _hitHandle(view, mx, my) {
    for (const pt of this.selected) {
      for (const which of ['hout', 'hin']) {
        const h = pt[which];
        if (!h) continue;
        const [sx, sy] = this._toScreen(view, pt.x + h[0], pt.y + h[1]);
        if (Math.hypot(mx - sx, my - sy) <= HIT) return { point: pt, which };
      }
    }
    return null;
  }

  _hitXform(view, mx, my) {
    if (!this.xform) return null;
    const box = this._xformBox();
    for (const grip of this._xformGrips(box)) {
      const [sx, sy] = this._pxToScreen(view, grip.at);
      if (Math.hypot(mx - sx, my - sy) <= HIT) return { part: grip.part, box };
    }
    return null;
  }

  _edited() {
    this.version++;
  }

  _snapshot(points) {
    return new Map([...points].map(pt => [pt, {
      x: pt.x, y: pt.y, hin: pt.hin && [...pt.hin], hout: pt.hout && [...pt.hout],
    }]));
  }

  // Sets each point from its snapshot under an affine map in frame pixels
  _applyAffine(snap, m) {
    const g = this.glCanvas;
    const W = g.width, H = g.height;
    const lin = (h) => h && [(m[0] * h[0] * W + m[2] * h[1] * H) / W, (m[1] * h[0] * W + m[3] * h[1] * H) / H];
    for (const [pt, s] of snap) {
      const x = s.x * W, y = s.y * H;
      pt.x = (m[0] * x + m[2] * y + m[4]) / W;
      pt.y = (m[1] * x + m[3] * y + m[5]) / H;
      pt.hin = lin(s.hin);
      pt.hout = lin(s.hout);
    }
    this._edited();
  }

  // - - - Mouse and keys (fullscreen) - - -

  handleMouseDown(mx, my, canvasW, canvasH, button, event) {
    if (button !== 'left') return;
    const view = this._view(canvasW, canvasH);
    const mods = {
      shift: Boolean(event && event.shiftKey),
      ctrl: Boolean(event && (event.ctrlKey || event.metaKey)),
      alt: Boolean(event && event.altKey),
    };
    const d = this.drag = { sx: mx, sy: my, view, mods, moved: false, kind: 'empty' };

    // The transform box's grips come first, then the handles, then the points
    const grip = this._hitXform(view, mx, my);
    if (grip) {
      Object.assign(d, { kind: 'xform', part: grip.part, box: grip.box, angle0: this.xform.angle,
        snap: this._snapshot(this.xform.mask.points) });
      return;
    }
    const handle = this._hitHandle(view, mx, my);
    if (handle) {
      Object.assign(d, { kind: 'handle', point: handle.point, which: handle.which });
      return;
    }
    const hit = this._hitPoint(view, mx, my);
    if (!hit) return;
    const { mask, point, index } = hit;
    this.xform = null;
    if (mods.ctrl) {
      this.selected.delete(point);
      d.kind = 'none';
      return;
    }
    if (mods.shift) {
      if (this.selected.has(point)) this.selected.delete(point);
      else this.selected.add(point);
      d.kind = this.selected.has(point) ? 'move' : 'none';
      d.point = point;
      d.snap = this._snapshot(this.selected);
      return;
    }
    if (mods.alt && (point.hin || point.hout)) {
      // Alt-click makes a curve point a corner again
      point.hin = point.hout = null;
      this._edited();
      d.kind = 'none';
      return;
    }
    if (!mask.closed && index === 0 && mask.points.length >= 2) {
      // The first point closes the mask, and a drag from it curves it
      mask.closed = true;
      this._edited();
      this.selected = new Set([point]);
      Object.assign(d, { kind: 'pull', point });
      return;
    }
    if (this.selected.has(point)) {
      Object.assign(d, { kind: 'move', point, snap: this._snapshot(this.selected) });
      return;
    }
    this.selected = new Set([point]);
    Object.assign(d, { kind: 'pull', point });
  }

  handleMouseDrag(mx, my, canvasW, canvasH, altKey, event) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(mx - d.sx, my - d.sy) < DRAG) return;
      d.moved = true;
    }
    const view = d.view;
    const shift = event ? Boolean(event.shiftKey) : d.mods.shift;
    const [u, v] = this._toUV(view, mx, my);
    const g = this.glCanvas;
    const W = g.width, H = g.height;

    switch (d.kind) {
      case 'empty':
        this.box = { x0: d.sx, y0: d.sy, x1: mx, y1: my };
        break;
      case 'pull': {
        // A drag from a point pulls out its handles, the in handle opposite
        const pt = d.point;
        pt.hout = [u - pt.x, v - pt.y];
        pt.hin = [-pt.hout[0], -pt.hout[1]];
        this._edited();
        break;
      }
      case 'handle': {
        // The other handle stays opposite, at its own length; Alt moves one alone
        const pt = d.point;
        const h = pt[d.which] = [u - pt.x, v - pt.y];
        const otherName = d.which === 'hout' ? 'hin' : 'hout';
        const other = pt[otherName];
        if (other && !altKey) {
          const len = Math.hypot(other[0] * W, other[1] * H);
          const dir = Math.hypot(h[0] * W, h[1] * H);
          if (dir > 1e-9) pt[otherName] = [-h[0] * W / dir * len / W, -h[1] * H / dir * len / H];
        }
        this._edited();
        break;
      }
      case 'move': {
        const du = (mx - d.sx) / view.dw, dv = (my - d.sy) / view.dh;
        for (const [pt, s] of d.snap) {
          pt.x = s.x + du;
          pt.y = s.y + dv;
        }
        this._edited();
        break;
      }
      case 'xform':
        this._applyAffine(d.snap, this._xformMatrix(d, [u * W, v * H], shift, this.xform));
        break;
    }
  }

  // Turning, scaling and moving a mask through its transform box: the affine
  // map, in frame pixels, from where the drag started, so nothing drifts.
  // Turning also turns the box (xform.angle).
  _xformMatrix(d, cur, shift, xform) {
    const g = this.glCanvas;
    const { center: c, u, v, hx, hy } = d.box;
    const [x0, y0] = this._toUV(d.view, d.sx, d.sy);
    const start = [x0 * g.width, y0 * g.height];
    const T = affine.translate;
    let m;
    if (d.part === 'move') {
      m = T(cur[0] - start[0], cur[1] - start[1]);
    } else if (d.part === 'rotate') {
      let a = Math.atan2(cur[1] - c[1], cur[0] - c[0]) - Math.atan2(start[1] - c[1], start[0] - c[0]);
      if (shift) a = Math.round((d.angle0 + a) / SNAP) * SNAP - d.angle0;
      xform.angle = d.angle0 + a;
      m = affine.mul(T(c[0], c[1]), affine.mul(affine.rotate(a), T(-c[0], -c[1])));
    } else {
      // A side scales its axis about the opposite side; Shift scales both alike
      const horizontal = d.part === 'r' || d.part === 'l';
      const axis = horizontal ? u : v;
      const sign = d.part === 'r' || d.part === 'b' ? 1 : -1;
      const half = horizontal ? hx : hy;
      const anchor = [c[0] - sign * axis[0] * half, c[1] - sign * axis[1] * half];
      const pulled = sign * ((cur[0] - start[0]) * axis[0] + (cur[1] - start[1]) * axis[1]);
      const f = half > 1e-6 ? (2 * half + pulled) / (2 * half) : 1;
      const fx = horizontal || shift ? f : 1;
      const fy = !horizontal || shift ? f : 1;
      const angle = Math.atan2(u[1], u[0]);
      m = affine.mul(T(anchor[0], anchor[1]), affine.mul(affine.rotate(angle),
        affine.mul(affine.scale(fx, fy), affine.mul(affine.rotate(-angle), T(-anchor[0], -anchor[1])))));
    }
    return m;
  }

  handleMouseUp() {
    const d = this.drag;
    const box = this.box;
    this.drag = null;
    this.box = null;
    if (!d) return;
    if (d.kind === 'empty') {
      if (box) this._boxSelect(d, box);
      else if (!d.mods.shift && !d.mods.ctrl) this._addPoint(d);
    } else if (d.kind === 'move' && !d.moved && !d.mods.shift) {
      // A click on a point of a selection selects it alone
      this.selected = new Set([d.point]);
    }
  }

  // A drag on empty space selects the points inside it, in any mask. Shift
  // adds them to the selection and Ctrl takes them out of it.
  _boxSelect(d, b) {
    const view = d.view;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    if (!d.mods.shift && !d.mods.ctrl) this.selected = new Set();
    this.xform = null;
    for (const mask of this.masks) {
      for (const pt of mask.points) {
        const [sx, sy] = this._toScreen(view, pt.x, pt.y);
        if (sx < x0 || sx > x1 || sy < y0 || sy > y1) continue;
        if (d.mods.ctrl) this.selected.delete(pt);
        else this.selected.add(pt);
      }
    }
  }

  // A click on empty space adds a point to the open mask, or starts a new one
  _addPoint(d) {
    const [x, y] = this._toUV(d.view, d.sx, d.sy);
    let mask = this.masks.find(m => !m.closed);
    if (!mask) {
      mask = { closed: false, points: [] };
      this.masks.push(mask);
    }
    const pt = { x, y, hin: null, hout: null };
    mask.points.push(pt);
    this.selected = new Set([pt]);
    this.xform = null;
    this._edited();
  }

  // A double-click on a point of a closed mask shows its transform box
  handleDoubleClick(mx, my, canvasW, canvasH) {
    const hit = this._hitPoint(this._view(canvasW, canvasH), mx, my);
    if (!hit || !hit.mask.closed) return;
    this.drag = null;
    this.selected = new Set();
    this.xform = { mask: hit.mask, angle: 0 };
  }

  // Delete and Backspace remove the selected points, or the mask whose
  // transform box is showing
  handleKey(key) {
    if (key !== 'Delete' && key !== 'Backspace') return;
    if (this.xform) {
      this.masks = this.masks.filter(m => m !== this.xform.mask);
      this.xform = null;
    } else if (this.selected.size) {
      for (const mask of this.masks) mask.points = mask.points.filter(pt => !this.selected.has(pt));
      // A closed mask needs two points to have an inside
      this.masks = this.masks.filter(m => m.points.length >= (m.closed ? 2 : 1));
    } else {
      return;
    }
    this.selected = new Set();
    this.drag = null;
    this._edited();
  }

  showFullscreenUI() {
    this._hintEl.style.display = 'block';
    document.body.classList.add('mask-editing');
  }

  hideFullscreenUI() {
    this._hintEl.style.display = 'none';
    document.body.classList.remove('mask-editing');
    this.drag = null;
    this.box = null;
  }

  // - - - Overlay - - -

  // A mask's outline in screen pixels, its closing edge included or not
  _trace(ctx, view, mask, from, to) {
    const pts = mask.points;
    const n = pts.length;
    const s = (pt, h) => this._toScreen(view, pt.x + (h ? h[0] : 0), pt.y + (h ? h[1] : 0));
    ctx.moveTo(...s(pts[from % n]));
    for (let i = from; i < to; i++) {
      const a = pts[i % n], b = pts[(i + 1) % n];
      if (a.hout || b.hin) ctx.bezierCurveTo(...s(a, a.hout), ...s(b, b.hin), ...s(b));
      else ctx.lineTo(...s(b));
    }
  }

  _stroke(ctx, width, dash) {
    ctx.setLineDash(dash || []);
    ctx.lineWidth = width + 2;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = `rgb(${OUTLINE.join(', ')})`;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Outlines, points, handles, the transform box and the selection box, over
  // the fullscreen picture at (dx, dy) and dw × dh
  drawFullscreenOverlay(p, dx, dy, dw, dh) {
    const view = { dx, dy, dw, dh };
    const ctx = p.drawingContext;
    ctx.save();
    ctx.lineJoin = 'round';

    for (const mask of this.masks) {
      const n = mask.points.length;
      if (n < 2) continue;
      ctx.beginPath();
      this._trace(ctx, view, mask, 0, mask.closed ? n : n - 1);
      if (mask.closed) ctx.closePath();
      this._stroke(ctx, 1.5);
      if (!mask.closed) {
        // An open mask's outline runs back to its first point, dashed
        ctx.beginPath();
        this._trace(ctx, view, mask, n - 1, n);
        this._stroke(ctx, 1, [4, 4]);
      }
    }

    // Handles of the selected curve points
    for (const pt of this.selected) {
      const [px, py] = this._toScreen(view, pt.x, pt.y);
      for (const h of [pt.hin, pt.hout]) {
        if (!h) continue;
        const [hx, hy] = this._toScreen(view, pt.x + h[0], pt.y + h[1]);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(hx, hy);
        this._stroke(ctx, 1);
        ctx.beginPath();
        ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgb(${OUTLINE.join(', ')})`;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#000';
        ctx.stroke();
      }
    }

    // Points: filled when selected. An open mask's first point is ringed
    // while the pointer is on it, as a click there closes the mask.
    const hover = this.drag ? null : this._hitPoint(view, p.mouseX, p.mouseY);
    for (const mask of this.masks) {
      mask.points.forEach((pt, i) => {
        const [sx, sy] = this._toScreen(view, pt.x, pt.y);
        const sel = this.selected.has(pt);
        ctx.fillStyle = sel ? `rgb(${OUTLINE.join(', ')})` : '#000';
        ctx.strokeStyle = sel ? '#000' : `rgb(${OUTLINE.join(', ')})`;
        ctx.lineWidth = 1;
        const r = pt.hin || pt.hout ? 3.5 : 3;
        if (pt.hin || pt.hout) {
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
          ctx.strokeRect(sx - r + 0.5, sy - r + 0.5, 2 * r - 1, 2 * r - 1);
        }
        if (!mask.closed && i === 0 && mask.points.length >= 2 && hover && hover.point === pt) {
          ctx.beginPath();
          ctx.arc(sx, sy, HIT, 0, Math.PI * 2);
          this._stroke(ctx, 1.5);
        }
      });
    }

    if (this.xform && this.masks.includes(this.xform.mask)) this._drawXformBox(ctx, view, this._xformBox());
    else this.xform = null;

    // The selection box, as marching ants like Crop's
    if (this.box) {
      const b = this.box;
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#000';
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _drawXformBox(ctx, view, box) {
    const grips = this._xformGrips(box).map(gr => ({ ...gr, s: this._pxToScreen(view, gr.at) }));
    const corners = grips.filter(gr => gr.part === 'rotate');
    ctx.beginPath();
    corners.forEach((gr, i) => (i ? ctx.lineTo(...gr.s) : ctx.moveTo(...gr.s)));
    ctx.closePath();
    this._stroke(ctx, 1);
    const fill = `rgb(${OUTLINE.join(', ')})`;
    for (const gr of grips) {
      const [x, y] = gr.s;
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#000';
      ctx.fillStyle = fill;
      if (gr.part === 'move') {
        // The anchor: a ringed dot with a cross through it
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fill();
        ctx.strokeStyle = fill;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y);
        ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 8);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
      } else if (gr.part === 'rotate') {
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(x - 4, y - 4, 8, 8);
        ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
      }
    }
  }

  // - - - Patches - - -

  // Each point is [x, y], or [x, y, in dx, in dy, out dx, out dy] on a curve,
  // with a missing handle as 0, 0
  saveState() {
    if (!this.masks.length) return null;
    return {
      masks: this.masks.map(m => ({
        closed: m.closed,
        points: m.points.map(pt => (pt.hin || pt.hout
          ? [pt.x, pt.y, ...(pt.hin || [0, 0]), ...(pt.hout || [0, 0])]
          : [pt.x, pt.y])),
      })),
    };
  }

  loadState(state) {
    const masks = state && Array.isArray(state.masks) ? state.masks : [];
    this.masks = masks
      .filter(m => m && Array.isArray(m.points))
      .map(m => ({
        closed: Boolean(m.closed),
        points: m.points
          .filter(a => Array.isArray(a) && (a.length === 2 || a.length === 6) && a.every(Number.isFinite))
          .map(a => ({
            x: a[0], y: a[1],
            hin: a.length === 6 ? [a[2], a[3]] : null,
            hout: a.length === 6 ? [a[4], a[5]] : null,
          })),
      }))
      .filter(m => m.points.length >= (m.closed ? 2 : 1));
    // Only the last mask may be open, the one clicks add points to
    this.masks.forEach((m, i) => { if (i < this.masks.length - 1) m.closed = true; });
    this.selected = new Set();
    this.xform = null;
    this._edited();
  }

  dispose() {
    this.hideFullscreenUI();
    this._hintEl.remove();
    for (const fbo of [this._bufs.a, this._bufs.b, this._viewFBO]) if (fbo) fbo.remove();
    this._bufs = { a: null, b: null };
    this._viewFBO = this._maskTex = null;
    super.dispose();
  }
}

registerModule('Mask', MaskModule);
