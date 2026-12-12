import { vertSrc } from '../shaders/vert.js';
import { StringSeed } from '../stringseed.js';
import { cleanSeed } from '../seedField.js';

// A param's seed candidates: its step grid over the whole range (random: true)
// or over a narrower [lo, hi]. toPrecision drops the float drift of lo + i*step.
function seedCandidates(param) {
  const [lo, hi] = Array.isArray(param.random) ? param.random : [param.min, param.max];
  const n = Math.floor((hi - lo) / param.step + 1e-9) + 1;
  return Array.from({ length: n }, (_, i) => parseFloat((lo + i * param.step).toPrecision(12)));
}

// Index of the candidate nearest value
function nearestIndex(candidates, value) {
  let best = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (Math.abs(candidates[i] - value) < Math.abs(candidates[best] - value)) best = i;
  }
  return best;
}

// A random 4-digit hex slice that resolves to index out of n candidates
function randomSlice(index, n) {
  const ways = Math.floor((0xffff - index) / n) + 1;
  const r = crypto.getRandomValues(new Uint32Array(1))[0] % ways;
  return (index + r * n).toString(16).padStart(4, '0');
}

export class Module {
  constructor(type, glCanvas, id) {
    this.type = type;
    this.id = id;
    this.x = 200;
    this.y = 200;
    // Each port and param declares an id of 4 hex digits, unique within the
    // module, and each subclass a static uid of 8: patches save these in place
    // of names and port numbers (see Patch IDs in ARCHITECTURE.md)
    this.inputs = [];
    this.outputs = [];
    this.params = {};
    this.controlValues = {};
    // Control output name -> a loop of samples, for control input pins (see
    // getControlInput). Knob cables still see only controlValues.
    this.controlSignals = {};
    this.shader = null;
    this.outputFBO = null;
    this.glCanvas = glCanvas;
    this.collapsed = false;
    // Name key into js/historical-info.json; null uses the type, and the info
    // button shows only when an entry has that name
    this.historicalInfo = null;
    // Hex seed the random params were last drawn from; null until randomize()
    this.seed = null;
    // Param name -> value before the first randomize(); null until then
    this.declared = null;
    // Trigger param name -> performance.now() it last fired, for the button flash
    this.triggeredAt = {};
  }

  createShader(fragSrc) {
    this.shader = this.glCanvas.createShader(vertSrc, fragSrc);
  }

  // A framebuffer for full-screen shader passes. Unasked, p5 gives a
  // framebuffer 2x MSAA and a depth buffer in Chrome and Safari, which a quad
  // covering the whole frame never uses, at about nine times the memory and a
  // resolve on every end(). A module that draws geometry, whose edges MSAA
  // smooths, calls glCanvas.createFramebuffer() itself (see Framebuffers in
  // ARCHITECTURE.md).
  createFramebuffer(options = {}) {
    return this.glCanvas.createFramebuffer({ antialias: false, depth: false, ...options });
  }

  createOutputFBO() {
    this.outputFBO = this.createFramebuffer();
  }

  getInput(graph, portIndex) {
    const connections = graph.getInputConnections(this.id);
    const conn = connections.find(c => c.toPort === portIndex);
    if (!conn) return null;
    const srcModule = graph.nodes.get(conn.fromId);
    if (!srcModule || !srcModule.outputFBO) return null;
    return srcModule.outputFBO;
  }

  // Framebuffers are allocated at the graphics' pixel density, so on a retina
  // display gl_FragCoord runs over twice as many pixels as glCanvas.width and
  // glCanvas.height report. Any shader working in gl_FragCoord space -- and any
  // texel step derived from a resolution -- needs these, not the logical size.
  get pixelDensity() {
    return this.outputFBO ? this.outputFBO.density : 1;
  }

  fragResolution() {
    const d = this.pixelDensity;
    return [this.glCanvas.width * d, this.glCanvas.height * d];
  }

  renderQuad() {
    const g = this.glCanvas;
    g.noStroke();
    g.rect(-g.width / 2, -g.height / 2, g.width, g.height);
  }

  process(graph, glCanvas) {
    // Override in subclasses
  }

  // The frame changed to w x h (see Frame Size in ARCHITECTURE.md). Every
  // framebuffer made without a size has followed it, and come back cleared, so
  // only what a module sized or drew itself needs seeing to here.
  frameResized(w, h) {
    // Override in subclasses
  }

  // Knobs, cables and module code keep a param within min..max. A number typed
  // into its field may go past them, so the UI sets that, and a patch loads it,
  // with clamp false.
  setParam(name, value, clamp = true) {
    const param = this.params[name];
    if (!param) return;
    param.value = clamp ? Math.max(param.min, Math.min(param.max, value)) : value;
  }

  getControlValue(portIndex) {
    const output = this.outputs[portIndex];
    return this.controlValues[output?.name] ?? 0;
  }

  // What the control output cabled to input pin portIndex carries this frame:
  // { value, signal }, where value is its 0..1 control value and signal its loop
  // of samples, or null if it has none. null when nothing, or a video output, is
  // cabled there. The cable is in graph.connections, so the source has already
  // processed this frame.
  getControlInput(graph, portIndex) {
    const conn = graph.getInputConnections(this.id).find(c => c.toPort === portIndex);
    if (!conn) return null;
    const src = graph.nodes.get(conn.fromId);
    const output = src?.outputs[conn.fromPort];
    if (!output || output.type !== 'control') return null;
    return { value: src.controlValues[output.name] ?? 0, signal: src.controlSignals[output.name] ?? null };
  }

  getParam(name) {
    return this.params[name] ? this.params[name].value : 0;
  }

  // The seed's axes: every param with a `random` key, in declaration order,
  // so axis i always reads slice i of the seed
  _seedTable() {
    const ss = new StringSeed();
    for (const [name, param] of Object.entries(this.params)) {
      if (param.random) ss.addAxis(name, seedCandidates(param));
    }
    return ss;
  }

  // Slices a seed carries past the params' own, for a module that draws more
  // than params from it (Protozoa lays out its scene from two). A fresh seed
  // is sized for them, and reseedFromParams() keeps them.
  extraSeedSlices() {
    return 0;
  }

  // Slice k of those extra slices, wrapping as any slice does in a short seed,
  // or null when there is no seed
  extraSeedSlice(k) {
    const clean = (this.seed ?? '').replace(/[^0-9a-fA-F]/g, '');
    if (!clean) return null;
    return StringSeed.getSlice(clean, this._seedTable().axes.length + k);
  }

  // Seeded randomization (StringSeed, js/stringseed.js). Omit `seed` to draw a
  // fresh one sized to the axes and extraSeedSlices().
  randomize(seed) {
    const ss = this._seedTable();
    if (ss.axes.length === 0) return [];
    // Keep the values the first draw replaces. In a module that draws in its
    // constructor these are the declared ones, which ConnectionGraph.fromJSON
    // puts back for a param added since the patch was saved.
    this.declared ??= Object.fromEntries(Object.entries(this.params).map(([k, p]) => [k, p.value]));
    this.seed = seed ?? StringSeed.generateSeed(ss.requiredSeedBytes() + this.extraSeedSlices() * 2);
    const results = ss.resolve(this.seed);
    for (const r of results) this.setParam(r.axis, r.choice);
    return results;
  }

  // The UI calls this when an edit of a param ends: a knob let go, a typed
  // number entered, a drop-down or toolbar choice made, a slider released.
  // On a module with a Seed button, a seeded param's edit rewrites the seed to
  // match the params (reseedFromParams), so the button shows the patch as it is.
  paramEdited(name) {
    if (this.params.reseed?.widget !== 'trigger' || !this.params[name]?.random) return;
    this.reseedFromParams();
  }

  // Rewrite this.seed so that it resolves to the params as they are now. Each
  // slice that already resolves to its param's value is kept, so an edit
  // changes only its own slice; the rest, and the extra slices, stay. A short
  // seed is first written out in full, so slices it shared by wrapping come
  // apart. A changed slice gets a fresh random value of the right residue.
  // A value no slice gives (off the step grid, or outside a narrower `random`
  // range) takes the nearest one that does, so the seed then resolves near the
  // knob rather than on it. With no seed yet, every param slice is drawn and
  // the extra slices are 0000, which a module can read as "unseeded".
  reseedFromParams() {
    const ss = this._seedTable();
    if (ss.axes.length === 0) return;
    const clean = (this.seed ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
    const total = ss.axes.length + this.extraSeedSlices();
    const slices = [];
    for (let i = 0; i < total; i++) {
      slices.push(clean ? StringSeed.getSlice(clean, i) : (i < ss.axes.length ? null : '0000'));
    }
    ss.axes.forEach((axis, i) => {
      const n = axis.candidates.length;
      const want = Math.min(nearestIndex(axis.candidates, this.params[axis.name].value), 0xffff);
      if (slices[i] === null || parseInt(slices[i], 16) % n !== want) slices[i] = randomSlice(want, n);
    });
    // Anything past the slices, in a seed longer than it needs, stays too
    this.seed = slices.join('') + clean.slice(total * 4);
  }

  // A trigger param (widget: 'trigger') fires on a click of its button, or when
  // a control cable driving it rises through 0.5. Modules act in onTrigger().
  // A trigger that takesSeed() is also fired with the seed typed into its
  // button's field (see js/seedField.js); otherwise seed is undefined.
  fireTrigger(name, seed) {
    this.triggeredAt[name] = performance.now();
    this.onTrigger(name, seed);
  }

  // A trigger named `reseed` is a Seed button: it draws a fresh seed, or uses
  // the one typed into its field, and its button shows it. Every module with
  // one shares this. A module that handles triggers of its own passes the rest
  // on with super.onTrigger(name, seed).
  onTrigger(name, seed) {
    if (name === 'reseed') this.randomize(seed);
  }

  // Whether a right-click turns the trigger's button into a seed field
  takesSeed(name) {
    return name === 'reseed';
  }

  // What the trigger's field makes of the text typed into it, passed on to
  // onTrigger(), or null when it isn't valid. A seed is hex digits.
  cleanSeed(name, text) {
    return cleanSeed(text);
  }

  // Text on a trigger param's button, and what its seed field opens with
  triggerText(name) {
    return name === 'reseed' ? (this.seed ?? '') : '';
  }

  // What a patch keeps of a node beyond its params, as plain JSON, or null for
  // nothing; it comes back through loadState() on load and duplication
  saveState() {
    return null;
  }

  loadState(state) {
    // Override in subclasses
  }

  dispose() {
    this.outputFBO = null;
    this.shader = null;
  }
}
