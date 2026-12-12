// Latk strokes on the canvas: projecting them through the camera, encoding
// them as a loop of XY audio for the Latk module's X and Y outputs, and
// packing them as a point stream for the segment shader. NAPLPS and Image
// publish their drawings on X and Y outputs of their own the same way
// (polylinePieces, XYOutputs).
// Twoscilloscope and ESP32 take a loop in on X and Y pins (XYInputs) and find
// its strokes (findPieces).
import { OrbitCamera } from './OrbitCamera.js';

// Cuts the segment a-b to the canvas (Liang-Barsky). Returns null if none of
// it is inside, or [t0, t1], where the inside part starts and ends.
function clipSegment(ax, ay, bx, by, w, h) {
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy];
  const q = [ax, w - ax, ay, h - ay];
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      // parallel to this edge, so all in or all out
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

// The current frame of each layer through mvp onto a w x h canvas, as pieces of
// strokes in canvas px: { points, color, key, length, start, lit }. A stroke
// breaks where it goes behind the camera, and is cut where it leaves the canvas.
// start and lit are left for Twoscilloscope's encoder. This is the project() of
// LatkScopeRenderer in Twoscilloscope's example-latk.
export function projectFrame(latk, mvp, w, h) {
  const pieces = [];

  for (const layer of latk.layers) {
    const frame = layer.frames[layer.counter];
    if (!frame) continue;

    for (const stroke of frame.strokes) {
      // 8-bit, as ofxLatk keeps them
      const color = [Math.floor(255 * stroke.color[0]), Math.floor(255 * stroke.color[1]), Math.floor(255 * stroke.color[2])];
      const key = (color[0] << 16) | (color[1] << 8) | color[2];
      let open = false; // whether the next segment continues the last piece
      let lastValid = false;
      let lastX = 0, lastY = 0;
      for (const p of stroke.points) {
        // Behind the camera or outside its depth range: break the stroke here.
        const screen = OrbitCamera.project(mvp, p.co[0], p.co[1], p.co[2], w, h);
        const t = screen.valid && lastValid ? clipSegment(lastX, lastY, screen.x, screen.y, w, h) : null;
        if (t) {
          // The canvas is the scope's canvas, and past its edges the audio
          // would clip, so cut the stroke where it leaves the canvas.
          const ax = lastX + (screen.x - lastX) * t[0], ay = lastY + (screen.y - lastY) * t[0];
          const bx = lastX + (screen.x - lastX) * t[1], by = lastY + (screen.y - lastY) * t[1];
          if (!open || t[0] > 0) {
            pieces.push({ points: [{ x: ax, y: ay }], color, key, length: 0, start: 0, lit: 0 });
          }
          const piece = pieces[pieces.length - 1];
          piece.points.push({ x: bx, y: by });
          piece.length += Math.hypot(bx - ax, by - ay);
          open = t[1] === 1;
        } else {
          open = false;
        }
        lastX = screen.x;
        lastY = screen.y;
        lastValid = screen.valid;
      }
    }
  }

  return pieces;
}

// A polyline in px of a w x h canvas, as pieces in the form projectFrame()
// gives, in one colour ([r, g, b], 8-bit), or in none (null), which leaves
// Twoscilloscope to draw it in its default white. It is cut where it leaves the
// canvas, as projectFrame() cuts strokes, and a piece of no length is left out,
// since a canvas strokes nothing there either.
export function polylinePieces(points, color, w, h) {
  const key = color ? (color[0] << 16) | (color[1] << 8) | color[2] : -1;
  const pieces = [];
  let open = false; // whether the next segment continues the last piece
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k];
    const t = clipSegment(a.x, a.y, b.x, b.y, w, h);
    if (!t) {
      open = false;
      continue;
    }
    const ax = a.x + (b.x - a.x) * t[0], ay = a.y + (b.y - a.y) * t[0];
    const bx = a.x + (b.x - a.x) * t[1], by = a.y + (b.y - a.y) * t[1];
    if (!open || t[0] > 0) {
      pieces.push({ points: [{ x: ax, y: ay }], color, key, length: 0, start: 0, lit: 0 });
    }
    const piece = pieces[pieces.length - 1];
    piece.points.push({ x: bx, y: by });
    piece.length += Math.hypot(bx - ax, by - ay);
    open = t[1] === 1;
  }
  return pieces.filter((piece) => piece.length > 0);
}

// XYscope's blanking levels on the Z channel
export const Z_OFF = -1;
export const Z_ON = 1;

// Pieces from projectFrame() as one loop of n samples of XY audio, as
// Twoscilloscope's example-latk encoded them: the canvas mapped to -1..1 with
// +Y up, a blank sample (Z_OFF) that jumps the beam to the start of each
// piece, then lit samples (Z_ON) at even steps along it. color carries each
// sample's piece colour (0xRRGGBB), or -1 after the last piece. Returns
// { x, y, z, color, pieces, dropped }: the pieces encoded, each with its first
// sample (start) and lit sample count (lit), and how many were left out.
export function encodeLoop(pieces, n, w, h) {
  let dropped = 0;

  // Every piece takes a blank sample that jumps the beam to its start, and at
  // least two lit ones, for its ends. If the loop is too short for that, the
  // shortest pieces are left out.
  const maxPieces = Math.floor(n / 3);
  if (pieces.length > maxPieces) {
    // a stable sort, so equal lengths keep their order
    const order = pieces.map((piece, i) => i).sort((a, b) => pieces[b].length - pieces[a].length);
    const keep = new Uint8Array(pieces.length);
    for (let i = 0; i < maxPieces; i++) keep[order[i]] = 1;
    const kept = pieces.filter((piece, i) => keep[i] === 1);
    dropped = pieces.length - kept.length;
    pieces = kept;
  }

  // The rest of the loop is shared out by length, so the beam moves at an
  // even speed, as it does in XYscope's waveforms.
  let totalLength = 0;
  for (const piece of pieces) totalLength += piece.length;
  const spare = n - 3 * pieces.length;

  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
  const color = new Float32Array(n).fill(-1);
  let i = 0;
  let key = -1;
  const write = (px, py, lit) => {
    x[i] = px / w * 2 - 1;
    y[i] = 1 - py / h * 2;
    z[i] = lit ? Z_ON : Z_OFF;
    color[i] = key;
    i++;
  };

  let before = 0; // length of the pieces so far
  for (let k = 0; k < pieces.length; k++) {
    const piece = pieces[k];
    const pts = piece.points;
    // rounded from running totals, so the shares add up to exactly the spare samples
    const after = before + piece.length;
    let share;
    if (totalLength > 0) {
      share = Math.round(spare * after / totalLength) - Math.round(spare * before / totalLength);
    } else {
      share = Math.floor(spare * (k + 1) / pieces.length) - Math.floor(spare * k / pieces.length);
    }
    before = after;

    piece.start = i;
    piece.lit = 2 + share;
    key = piece.key;
    write(pts[0].x, pts[0].y, false);

    // lit samples at even steps along the piece, from its first point to its last
    let seg = 0;
    let segStart = 0; // length along the piece to points[seg]
    let segLength = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    for (let j = 0; j < piece.lit; j++) {
      const at = piece.length * j / (piece.lit - 1);
      while (seg + 2 < pts.length && segStart + segLength < at) {
        segStart += segLength;
        seg++;
        segLength = Math.hypot(pts[seg + 1].x - pts[seg].x, pts[seg + 1].y - pts[seg].y);
      }
      const t = segLength > 0 ? Math.min(1, Math.max(0, (at - segStart) / segLength)) : 1;
      write(pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t, pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t, true);
    }
  }
  // with nothing to draw, the beam rests blanked in the middle
  key = -1;
  while (i < n) write(w / 2, h / 2, false);

  return { x, y, z, color, pieces, dropped };
}

// A module's X and Y control outputs, as Latk's (see Module System in
// ARCHITECTURE.md). Each frame, publish() encodes the pieces as one loop of
// sampleRate / loopHz samples and sets it as the control signals x and y, both
// carrying the loop's blanking (z) and colours (color). With no pieces the loop
// is all blank, so the beam rests unlit in the middle. A knob cabled to X or Y
// sees where the beam is at this moment, as the loop plays at loopHz, as 0..1.
export class XYOutputs {
  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
    this.phase = 0;     // where the beam is in the loop
  }

  publish(mod, pieces, w, h, dt, loopHz) {
    // A whole number of samples, so XYscope plays it back one table entry per sample
    const n = Math.max(2, Math.round(this.sampleRate / Math.max(0.1, loopHz)));
    const loop = encodeLoop(pieces, n, w, h);
    const lanes = { sampleRate: this.sampleRate, z: loop.z, color: loop.color };
    mod.controlSignals.x = { samples: loop.x, ...lanes };
    mod.controlSignals.y = { samples: loop.y, ...lanes };

    this.phase = (this.phase + dt * this.sampleRate / n) % 1;
    const i = Math.floor(this.phase * n);
    mod.controlValues.x = (loop.x[i] + 1) / 2;
    mod.controlValues.y = (loop.y[i] + 1) / 2;
  }
}

// The colour of a loop that brings none: white, where the library
// Oscilloscope's default is amber (hue 50)
const DEFAULT_KEY = 0xffffff;

// The runs of lit samples in a loop's blanking, each with the colour of its
// first sample: { start, lit, key }. start is the blank sample before the run,
// or -1 if the run starts the loop. A loop without blanking is one run, lit
// from end to end.
export function findPieces(z, color, n) {
  const keyAt = (i) => (color && color[i] >= 0 ? color[i] : DEFAULT_KEY);
  if (!z) return [{ start: -1, lit: n, key: keyAt(0) }];
  const isLit = (i) => z[i] > (Z_OFF + Z_ON) / 2;
  const pieces = [];
  let i = 0;
  while (i < n) {
    if (!isLit(i)) {
      i++;
      continue;
    }
    const first = i;
    while (i < n && isLit(i)) i++;
    pieces.push({ start: first - 1, lit: i - first, key: keyAt(first) });
  }
  return pieces;
}

// A module's X and Y control input pins, as Twoscilloscope's (see Module
// System in ARCHITECTURE.md). read() makes one loop of the two.
export class XYInputs {
  constructor() {
    this.history = [];   // { t, x, y } a frame, while only 0..1 values come in
  }

  // X and Y as one loop: { x, y, z, color, sampleRate }, or null with nothing
  // cabled in. A loop on either pin sets the length, and brings its blanking
  // and colours (X's, if both bring a loop). An unplugged pin stays at 0, the
  // centre. xPort and yPort are the pins' port numbers, and trail the seconds
  // kept of a pin that brings only a 0..1 value each frame.
  read(mod, graph, trail, xPort = 0, yPort = 1) {
    const xIn = mod.getControlInput(graph, xPort);
    const yIn = mod.getControlInput(graph, yPort);
    const looped = [xIn, yIn].find((c) => c && c.signal && c.signal.samples.length >= 2);
    if (looped) {
      this.history = [];
      const { samples, sampleRate, z, color } = looped.signal;
      const n = samples.length;
      return { x: lane(xIn, n), y: lane(yIn, n), z: z ?? null, color: color ?? null, sampleRate };
    }
    if (!xIn && !yIn) {
      this.history = [];
      return null;
    }

    // Only 0..1 values each frame: the last trail seconds of them are the
    // loop, as on a scope with a long persistence
    const now = performance.now() / 1000;
    this.history.push({ t: now, x: xIn ? xIn.value * 2 - 1 : 0, y: yIn ? yIn.value * 2 - 1 : 0 });
    while (now - this.history[0].t > trail) this.history.shift();
    const n = this.history.length;
    return {
      x: Float32Array.from(this.history, (h) => h.x),
      y: Float32Array.from(this.history, (h) => h.y),
      z: null, color: null, sampleRate: n / trail,
    };
  }
}

// A pen on a module's X and Y control input pins, for a module that draws into
// a picture it keeps, as the mouse does (Conway, InkMarkers). Each frame,
// trace() says where the pen went since the last one, as a list of moves:
// { x, y } in px of a w x h frame (Y down), drawn to with the pen down, or
// UP, which lifts it. It returns null with neither pin cabled in, which lifts
// it too.
// - With a loop on either pin (Latk's, Yellowtail's), the pen follows the
//   beam: through the samples the loop played since the last frame, at its
//   sample rate, down on the lit ones and up on the blank, so it draws the
//   loop's strokes as Twoscilloscope does. It lifts where the loop starts
//   again, since a stroke never runs over it (findPieces()), and follows at
//   most one whole loop a frame. A move is kept only once the beam is minStep
//   px from the last, and at the end of each lit run.
// - A source sends a new loop each frame, and its strokes can move along it
//   (Yellowtail's crawl, and grow, shrink, split or drop out). So the pen
//   stays down from one frame to the next only while the beam is in the same
//   lit run, counted from the loop's start, and within JOIN_SHARE of the
//   frame's longer side of where it was; else a line would join two strokes.
//   Yellowtail's gestures crawl 5 to 15 px a frame at 640 x 480.
// - With only values, such as an Oscillator's, it goes where they are each
//   frame, down all the time, as before loops were read. An unplugged pin
//   stays at the centre, and a value that isn't finite lifts the pen.
export const UP = Object.freeze({ up: true });
const JOIN_SHARE = 0.05;

export class XYPen {
  constructor() {
    this.phase = 0;        // where the beam is in the loop, 0..1
    this.lastTime = null;  // s; null until a loop comes in
    this.lit = false;      // whether the last sample followed was lit
    this.run = -1;         // which lit run of the loop that sample was in
    this.last = null;      // the last move kept while lit, in px
  }

  trace(mod, graph, w, h, minStep = 1, xPort = 0, yPort = 1) {
    const xIn = mod.getControlInput(graph, xPort);
    const yIn = mod.getControlInput(graph, yPort);
    if (!xIn && !yIn) {
      this._reset();
      return null;
    }
    const looped = [xIn, yIn].find((c) => c && c.signal && c.signal.samples.length >= 2);
    if (!looped) {
      this._reset();
      const x = (xIn ? xIn.value : 0.5) * w;
      const y = (1 - (yIn ? yIn.value : 0.5)) * h;
      return [Number.isFinite(x) && Number.isFinite(y) ? { x, y } : UP];
    }

    const moves = [];
    const now = performance.now() / 1000;
    // A loop that has just come in starts with the pen up, wherever values left it
    if (this.lastTime === null) moves.push(UP);
    const dt = this.lastTime === null ? 0 : Math.max(0, now - this.lastTime);
    this.lastTime = now;
    const { samples, sampleRate, z } = looped.signal;
    const n = samples.length;
    const xs = lane(xIn, n), ys = lane(yIn, n);
    const mid = (Z_OFF + Z_ON) / 2;
    // The samples played since the last frame, up to one whole loop
    const count = Math.min(n, Math.floor(this.phase * n + dt * sampleRate) - Math.floor(this.phase * n));
    const first = (Math.floor(this.phase * n) + 1) % n;
    this.phase = (this.phase + dt * sampleRate / n) % 1;
    const isLit = (i) => !z || z[i] > mid;
    let runs = 0;   // lit runs begun so far in the loop
    if (count > 0) for (let i = 0; i < first; i++) if (isLit(i) && (i === 0 || !isLit(i - 1))) runs++;

    for (let k = 0; k < count; k++) {
      const i = (first + k) % n;
      if (i === 0) {   // the loop starts again
        this._lift(moves);
        runs = 0;
      }
      const lit = isLit(i);
      if (!lit) {
        this._lift(moves);
        continue;
      }
      if (i === 0 || !isLit(i - 1)) runs++;
      const x = (Math.min(1, Math.max(-1, xs[i])) + 1) / 2 * w;
      const y = (1 - Math.min(1, Math.max(-1, ys[i]))) / 2 * h;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        this._lift(moves);
        continue;
      }
      // Only the frame's first sample can be in another stroke than the last one followed
      if (this.lit && (runs - 1 !== this.run || Math.hypot(x - this.last.x, y - this.last.y) > JOIN_SHARE * Math.max(w, h))) {
        this._lift(moves);
      }
      this.run = runs - 1;
      // The last lit sample of a run, or of this frame, is always kept
      const next = (i + 1) % n;
      const ends = k === count - 1 || next === 0 || !isLit(next);
      if (!this.lit || ends || Math.hypot(x - this.last.x, y - this.last.y) >= minStep) {
        this.last = { x, y };
        moves.push(this.last);
      }
      this.lit = true;
    }
    return moves;
  }

  _lift(moves) {
    if (this.lit) moves.push(UP);
    this.lit = false;
    this.last = null;
  }

  _reset() {
    this.phase = 0;
    this.lastTime = null;
    this.lit = false;
    this.run = -1;
    this.last = null;
  }
}

// The loop X and Y bring, if either pin brings one, as XYInputs.read() makes
// it: { x, y, z, n }, x and y in scope units (-1..1, +Y up), or null. For a
// module that reads a loop its own way (InkDrops walks along its strokes).
export function pinLoop(xIn, yIn) {
  const looped = [xIn, yIn].find((c) => c && c.signal && c.signal.samples.length >= 2);
  if (!looped) return null;
  const n = looped.signal.samples.length;
  return { x: lane(xIn, n), y: lane(yIn, n), z: looped.signal.z ?? null, n };
}

// Whether sample i of a loop's blanking is lit; a loop without blanking is lit throughout
export function isLitSample(z, i) {
  return !z || z[i] > (Z_OFF + Z_ON) / 2;
}

// One pin's samples over a loop of n: its own loop, stretched to n if it is
// another length, its 0..1 value held across the loop, or 0 when unplugged
function lane(input, n) {
  if (!input) return new Float32Array(n);
  const s = input.signal?.samples;
  if (!s || s.length < 2) return new Float32Array(n).fill(input.value * 2 - 1);
  if (s.length === n) return s;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const at = i * (s.length - 1) / (n - 1);
    const i0 = Math.min(Math.floor(at), s.length - 2);
    out[i] = s[i0] + (s[i0 + 1] - s[i0]) * (at - i0);
  }
  return out;
}

// What the segment shader draws: four floats a point, x and y in scope units
// (-1..1 across the canvas, +Y up), then the colour of the segment from this
// point to the next, as 0xRRGGBB, or -1 where there is none, then 0.
export class PointStream {

  constructor() {
    this.data = new Float32Array(4 * 4096);
    this.count = 0;
  }

  // Empties the stream, with room for count points, and returns its data
  reset(count) {
    if (this.data.length < count * 4) this.data = new Float32Array(Math.max(count, this.data.length / 2) * 4);
    this.count = 0;
    return this.data;
  }

  // A polyline in px of a w x h canvas, its segments in one colour
  addPolyline(points, key, closed, w, h) {
    const s = this.data;
    const total = points.length + (closed ? 1 : 0);
    for (let j = 0; j < total; j++) {
      const p = points[j % points.length];
      const o = this.count++ * 4;
      s[o] = p.x / w * 2 - 1;
      s[o + 1] = 1 - p.y / h * 2;
      s[o + 2] = j < total - 1 ? key : -1;
      s[o + 3] = 0;
    }
  }

  // count samples of a loop from index from, already in scope units, as a
  // polyline in one colour
  addSamples(x, y, from, count, key) {
    const s = this.data;
    for (let j = 0; j < count; j++) {
      const o = this.count++ * 4;
      s[o] = x[from + j];
      s[o + 1] = y[from + j];
      s[o + 2] = j < count - 1 ? key : -1;
      s[o + 3] = 0;
    }
  }

  // Every piece from projectFrame(), as lines
  addPieces(pieces, w, h) {
    let count = 0;
    for (const piece of pieces) count += piece.points.length;
    this.reset(count);
    for (const piece of pieces) this.addPolyline(piece.points, piece.key, false, w, h);
  }

}
