import { vertSrc } from '../shaders/vert.js';
import { StringSeed } from '../stringseed.js';

// A param's seed candidates: its step grid over the whole range (random: true)
// or over a narrower [lo, hi]. toPrecision drops the float drift of lo + i*step.
function seedCandidates(param) {
  const [lo, hi] = Array.isArray(param.random) ? param.random : [param.min, param.max];
  const n = Math.floor((hi - lo) / param.step + 1e-9) + 1;
  return Array.from({ length: n }, (_, i) => parseFloat((lo + i * param.step).toPrecision(12)));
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

  // Seeded randomization (StringSeed, js/stringseed.js). Every param with a
  // `random` key is one axis, in declaration order, so axis i always reads
  // slice i of the seed. Omit `seed` to draw a fresh one sized to the axes.
  randomize(seed) {
    const ss = new StringSeed();
    for (const [name, param] of Object.entries(this.params)) {
      if (param.random) ss.addAxis(name, seedCandidates(param));
    }
    if (ss.axes.length === 0) return [];
    // Keep the values the first draw replaces. In a module that draws in its
    // constructor these are the declared ones, which ConnectionGraph.fromJSON
    // puts back for a param added since the patch was saved.
    this.declared ??= Object.fromEntries(Object.entries(this.params).map(([k, p]) => [k, p.value]));
    this.seed = seed ?? StringSeed.generateSeed(ss.requiredSeedBytes());
    const results = ss.resolve(this.seed);
    for (const r of results) this.setParam(r.axis, r.choice);
    return results;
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
