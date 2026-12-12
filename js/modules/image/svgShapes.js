// The outlines of an SVG drawing, for the Image module's X and Y outputs.
// readSVGShapes() returns each shape as polylines in the pixels of the image the
// browser decodes from the file, with the colour it is drawn in, as NAPLPS
// walks its commands (see NAPLPS Module in ARCHITECTURE.md).
//
// The browser places the shapes: the drawing is cloned into a hidden shadow
// root, so its CSS, units, viewBox and nested transforms are resolved as the
// image's were, and its <style> rules can't reach the page. Path data is read
// here, so every subpath stays a stroke of its own.

const CURVE_STEPS = 16;      // samples per Bézier segment, as NAPLPS's spline spans
const ARC_SEGMENTS = 64;     // an elliptical arc's sides per full turn, as NAPLPS's arcs
const CIRCLE_SEGMENTS = 72;  // a circle's or ellipse's sides, as NAPLPS's circles

const SHAPES = 'path, line, rect, circle, ellipse, polyline, polygon';
// Content here is only drawn when something refers to it, if at all
const NOT_DRAWN = 'defs, clipPath, mask, symbol, marker, pattern';

// ---------------------------------------------------------------------------
// Path data

// The path's numbers and commands. Arc flags are single digits that may be
// run together ("a10 10 0 01 5 5"), so they are read one character at a time.
class PathReader {
  constructor(d) {
    this.d = d;
    this.i = 0;
  }

  _skip() {
    const d = this.d;
    while (this.i < d.length && /[\s,]/.test(d[this.i])) this.i++;
  }

  // The next command letter, or null at a number or the end
  command() {
    this._skip();
    const c = this.d[this.i];
    if (c && /[MmZzLlHhVvCcSsQqTtAa]/.test(c)) {
      this.i++;
      return c;
    }
    return null;
  }

  atNumber() {
    this._skip();
    const c = this.d[this.i];
    return c !== undefined && /[-+.\d]/.test(c);
  }

  number() {
    this._skip();
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.d.slice(this.i, this.i + 64));
    if (!m) throw new Error('bad number');
    this.i += m[0].length;
    return parseFloat(m[0]);
  }

  flag() {
    this._skip();
    const c = this.d[this.i];
    if (c !== '0' && c !== '1') throw new Error('bad flag');
    this.i++;
    return c === '1';
  }
}

function cubic(out, p0, p1, p2, p3) {
  for (let s = 1; s <= CURVE_STEPS; s++) {
    const t = s / CURVE_STEPS, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
    out.push({
      x: a * p0.x + b * p1.x + c * p2.x + e * p3.x,
      y: a * p0.y + b * p1.y + c * p2.y + e * p3.y,
    });
  }
}

function quadratic(out, p0, p1, p2) {
  for (let s = 1; s <= CURVE_STEPS; s++) {
    const t = s / CURVE_STEPS, u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    });
  }
}

function angleBetween(ux, uy, vx, vy) {
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

// An endpoint-parameterised elliptical arc from p0 to p1 (SVG 1.1, F.6.5),
// leaving out p0 as the curves do
function arc(out, p0, rx, ry, phiDeg, largeArc, sweep, p1) {
  if (p0.x === p1.x && p0.y === p1.y) return;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) {
    out.push(p1);
    return;
  }
  const phi = phiDeg * Math.PI / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  // Radii too small to reach are scaled up until they do
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) k = -k;
  const cx1 = k * rx * y1 / ry;
  const cy1 = -k * ry * x1 / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const theta = angleBetween(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angleBetween((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;

  const steps = Math.max(1, Math.ceil(ARC_SEGMENTS * Math.abs(delta) / (2 * Math.PI)));
  for (let s = 1; s < steps; s++) {
    const t = theta + delta * (s / steps);
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    out.push({ x: cos * ex - sin * ey + cx, y: sin * ex + cos * ey + cy });
  }
  out.push(p1); // exactly, so a closing arc meets its start
}

// The subpaths of path data as polylines in user units: [{ points, closed }].
// Data after an error is ignored, as the browser stops drawing a path there.
export function parsePathData(d) {
  const subpaths = [];
  const r = new PathReader(d || '');
  let cur = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  let sub = null;           // the subpath being drawn
  let lastCmd = '';
  let ctrl = null;          // the last curve's second control point, for S and T

  const begin = () => {
    if (!sub) {
      sub = { points: [{ x: cur.x, y: cur.y }], closed: false };
      subpaths.push(sub);
    }
    return sub.points;
  };

  try {
    let cmd = r.command();
    if (cmd !== 'M' && cmd !== 'm') return subpaths;
    while (cmd) {
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      let first = true;
      do {
        const ox = rel ? cur.x : 0, oy = rel ? cur.y : 0;
        let nextCtrl = null;
        switch (C) {
          case 'M': {
            const p = { x: ox + r.number(), y: oy + r.number() };
            if (first) {
              cur = p;
              start = p;
              sub = null;
            } else {
              // Pairs after the first are lines to
              begin().push(p);
              cur = p;
            }
            break;
          }
          case 'L': {
            const p = { x: ox + r.number(), y: oy + r.number() };
            begin().push(p);
            cur = p;
            break;
          }
          case 'H': {
            const p = { x: ox + r.number(), y: cur.y };
            begin().push(p);
            cur = p;
            break;
          }
          case 'V': {
            const p = { x: cur.x, y: oy + r.number() };
            begin().push(p);
            cur = p;
            break;
          }
          case 'C': {
            const p1 = { x: ox + r.number(), y: oy + r.number() };
            const p2 = { x: ox + r.number(), y: oy + r.number() };
            const p = { x: ox + r.number(), y: oy + r.number() };
            cubic(begin(), cur, p1, p2, p);
            nextCtrl = p2;
            cur = p;
            break;
          }
          case 'S': {
            const p1 = ctrl && /[CS]/.test(lastCmd) ? { x: 2 * cur.x - ctrl.x, y: 2 * cur.y - ctrl.y } : cur;
            const p2 = { x: ox + r.number(), y: oy + r.number() };
            const p = { x: ox + r.number(), y: oy + r.number() };
            cubic(begin(), cur, p1, p2, p);
            nextCtrl = p2;
            cur = p;
            break;
          }
          case 'Q': {
            const p1 = { x: ox + r.number(), y: oy + r.number() };
            const p = { x: ox + r.number(), y: oy + r.number() };
            quadratic(begin(), cur, p1, p);
            nextCtrl = p1;
            cur = p;
            break;
          }
          case 'T': {
            const p1 = ctrl && /[QT]/.test(lastCmd) ? { x: 2 * cur.x - ctrl.x, y: 2 * cur.y - ctrl.y } : cur;
            const p = { x: ox + r.number(), y: oy + r.number() };
            quadratic(begin(), cur, p1, p);
            nextCtrl = p1;
            cur = p;
            break;
          }
          case 'A': {
            const rx = r.number(), ry = r.number(), phi = r.number();
            const large = r.flag(), sweep = r.flag();
            const p = { x: ox + r.number(), y: oy + r.number() };
            arc(begin(), cur, rx, ry, phi, large, sweep, p);
            cur = p;
            break;
          }
          case 'Z': {
            if (sub) {
              sub.points.push({ x: start.x, y: start.y });
              sub.closed = true;
            }
            sub = null;
            cur = start;
            break;
          }
        }
        ctrl = nextCtrl;
        lastCmd = C;
        first = false;
      } while (C !== 'Z' && r.atNumber());
      cmd = r.command();
    }
  } catch (e) {
    // keep what was read before the error
  }
  return subpaths.filter((s) => s.points.length > 1);
}

// ---------------------------------------------------------------------------
// The other shapes, in user units

function ellipsePoints(cx, cy, rx, ry) {
  const pts = [];
  for (let k = 0; k <= CIRCLE_SEGMENTS; k++) {
    const t = (k / CIRCLE_SEGMENTS) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
  }
  return pts;
}

function rectPoints(el) {
  const x = el.x.baseVal.value, y = el.y.baseVal.value;
  const w = el.width.baseVal.value, h = el.height.baseVal.value;
  if (!(w > 0 && h > 0)) return null;
  // An rx or ry left out takes the other's value (SVG 1.1)
  let rx = el.hasAttribute('rx') ? el.rx.baseVal.value : null;
  let ry = el.hasAttribute('ry') ? el.ry.baseVal.value : null;
  if (rx === null) rx = ry ?? 0;
  if (ry === null) ry = rx;
  rx = Math.min(Math.max(0, rx), w / 2);
  ry = Math.min(Math.max(0, ry), h / 2);
  if (rx === 0 || ry === 0) {
    return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];
  }
  // Rounded corners: the path SVG 2 gives for the rect
  const pts = [{ x: x + rx, y }];
  const corner = (p0, p1) => arc(pts, p0, rx, ry, 0, false, true, p1);
  pts.push({ x: x + w - rx, y });
  corner({ x: x + w - rx, y }, { x: x + w, y: y + ry });
  pts.push({ x: x + w, y: y + h - ry });
  corner({ x: x + w, y: y + h - ry }, { x: x + w - rx, y: y + h });
  pts.push({ x: x + rx, y: y + h });
  corner({ x: x + rx, y: y + h }, { x, y: y + h - ry });
  pts.push({ x, y: y + ry });
  corner({ x, y: y + ry }, { x: x + rx, y });
  return pts;
}

function pointList(el) {
  const nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
  const pts = [];
  // An odd number, or anything not a number, ends the list there
  for (let k = 0; k + 1 < nums.length; k += 2) {
    if (!Number.isFinite(nums[k]) || !Number.isFinite(nums[k + 1])) break;
    pts.push({ x: nums[k], y: nums[k + 1] });
  }
  return pts;
}

// The element's subpaths in user units: [{ points, closed }]
function shapeSubpaths(el) {
  switch (el.localName) {
    case 'path':
      return parsePathData(el.getAttribute('d'));
    case 'line':
      return [{
        points: [
          { x: el.x1.baseVal.value, y: el.y1.baseVal.value },
          { x: el.x2.baseVal.value, y: el.y2.baseVal.value },
        ],
        closed: false,
      }];
    case 'rect': {
      const pts = rectPoints(el);
      return pts ? [{ points: pts, closed: true }] : [];
    }
    case 'circle': {
      const r = el.r.baseVal.value;
      return r > 0 ? [{ points: ellipsePoints(el.cx.baseVal.value, el.cy.baseVal.value, r, r), closed: true }] : [];
    }
    case 'ellipse': {
      const rx = el.rx.baseVal.value, ry = el.ry.baseVal.value;
      return rx > 0 && ry > 0
        ? [{ points: ellipsePoints(el.cx.baseVal.value, el.cy.baseVal.value, rx, ry), closed: true }]
        : [];
    }
    case 'polyline':
      return [{ points: pointList(el), closed: false }];
    case 'polygon': {
      const pts = pointList(el);
      if (pts.length > 1) pts.push(pts[0]);
      return [{ points: pts, closed: true }];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Paint

// A computed colour as [r, g, b] (8-bit), null for a paint that isn't a plain
// colour (a gradient or pattern), or false for none or fully transparent
function paintColor(value, opacity) {
  if (!value || value === 'none' || !(opacity > 0)) return false;
  const m = /^rgba?\(([^)]+)\)$/.exec(value.trim());
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
  if (parts.length >= 4 && !(parts[3] > 0)) return false;
  return [0, 1, 2].map((k) => Math.max(0, Math.min(255, Math.round(parts[k]))));
}

function isHidden(el, root) {
  for (let a = el; a && a !== root.parentNode; a = a.parentElement) {
    if (getComputedStyle(a).display === 'none') return true;
  }
  const cs = getComputedStyle(el);
  return cs.visibility !== 'visible' || parseFloat(cs.opacity) === 0;
}

// ---------------------------------------------------------------------------
// The drawing

// Takes out what could run or fetch: scripts, embedded HTML, event handlers,
// and links that leave the file
function sanitize(root) {
  for (const el of root.querySelectorAll('script, foreignObject, iframe, object, embed')) el.remove();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'xlink:href') && !attr.value.trim().startsWith('#')) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

// The shapes of an SVG file's text, placed as in the width x height image the
// browser decoded from it: [{ points, color }], points in image px, color
// [r, g, b] or null. A shape is drawn in its stroke's colour, or in its fill's
// when it has no stroke, and a filled shape is traced as its outline.
// Text, images and <use> copies are left out. Returns [] for text that isn't SVG.
export function readSVGShapes(text, width, height) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const src = doc.documentElement;
  if (!src || src.localName !== 'svg' || doc.querySelector('parsererror')) return [];

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;' +
    'opacity:0;pointer-events:none;z-index:-1;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const svg = document.importNode(src, true);
  sanitize(svg);
  // The size the image was decoded at, so the viewBox maps as it did there
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.display = 'block';
  shadow.appendChild(svg);
  document.body.appendChild(host);

  const shapes = [];
  try {
    const box = svg.getBoundingClientRect();
    for (const el of svg.querySelectorAll(SHAPES)) {
      if (el.closest(NOT_DRAWN) || isHidden(el, svg)) continue;

      const cs = getComputedStyle(el);
      const stroked = parseFloat(cs.strokeWidth) > 0
        ? paintColor(cs.stroke, parseFloat(cs.strokeOpacity))
        : false;
      const filled = paintColor(cs.fill, parseFloat(cs.fillOpacity));
      if (stroked === false && filled === false) continue;
      const color = stroked !== false ? stroked : filled;

      const ctm = el.getScreenCTM();
      if (!ctm) continue;
      for (const sub of shapeSubpaths(el)) {
        if (sub.points.length < 2) continue;
        const pts = sub.points.slice();
        // A fill closes an open subpath; its outline follows
        if (stroked === false && !sub.closed && el.localName !== 'line') pts.push(pts[0]);
        shapes.push({
          // an SVGMatrix, which has no transformPoint() in Chrome
          points: pts.map((p) => ({
            x: ctm.a * p.x + ctm.c * p.y + ctm.e - box.left,
            y: ctm.b * p.x + ctm.d * p.y + ctm.f - box.top,
          })),
          color,
        });
      }
    }
  } finally {
    host.remove();
  }
  return shapes;
}
