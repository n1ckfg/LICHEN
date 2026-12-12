import { createModule, createModuleByUid, getRegistry } from './moduleRegistry.js';
import { vertSrc } from './shaders/vert.js';
import { letterbox } from './frame.js';
import { seedField } from './seedField.js';
const blitFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;
void main() {
  gl_FragColor = texture2D(tex0, vec2(vTexCoord.x, 1.0 - vTexCoord.y));
}
`;

// A node's preview, drawn into its tile of glCanvas at the size it shows on
// screen, as the 2D canvas would draw a full-size copy of it: sampled at the
// same points, and an edge pixel faded by how much of it the preview covers
// (see Node Previews in ARCHITECTURE.md). vTexCoord.y runs up from the bottom
// of the tile and a framebuffer's v down from the top of its picture, which
// blitFrag's 1 - v undoes in one go only when the tile is the whole picture.
const previewFrag = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D tex0;
uniform vec2 uTile;   // the tile's size, in device pixels
uniform vec2 uOffset; // the preview's top-left corner, in device pixels from the tile's
uniform vec2 uSize;   // the preview's size, in device pixels
void main() {
  vec2 px = vec2(vTexCoord.x, 1.0 - vTexCoord.y) * uTile; // from the tile's top-left
  vec2 cover = clamp(min(px + 0.5, uOffset + uSize) - max(px - 0.5, uOffset), 0.0, 1.0);
  gl_FragColor = texture2D(tex0, (px - uOffset) / uSize) * min(cover.x, cover.y);
}
`;

const MODULE_CATEGORIES = {
  'Sources': ['Camera', 'Image', 'Mesh', 'Video'],
  'Sandin': ['AdderMultiplier', 'ColorEncoder', 'Comparator', 'Differentiator', 'FunctionGenerator', 'GRASS', 'Oscillator', 'SyncGenerator', 'ValueScrambler'],
  'Utility': ['Blur', 'Brcosa', 'Channel', 'ChromaKey', 'Crop', 'Delay', 'Displacer', 'Dither', 'Edges', 'Inpainter', 'Levels', 'LUT', 'Mapping', 'Mask', 'Matte', 'Mosaic', 'OpticalFlow', 'Resample', 'Restore', 'ScreenBlend', 'Sharpen', 'Slitscan', 'Transform', 'VideoMixer'],
  'Control': ['Calculator', 'Color', 'Constant', 'Random', 'Remap', 'Skeleton'],
  'Effects': ['BooleanLogic', 'BufferSmear', 'Cyberlace', 'FilmGrain', 'GameBoy', 'Glitch', 'HSFlow', 'HyperCard', 'LuminanceDelay', 'Maelstrom', 'PixelVision', 'SpatialSlice', 'TVLines', 'UnrealBloom', 'VHSC', 'VideoToasting'],
  'Generative': ['Cloudy', 'Coils', 'Conway', 'Crystalline', 'GridGuys', 'LetterForms', 'Protozoa', 'SpiralGalaxy', 'Swarm', 'TimeTunnel', 'Whitney', 'Yellowtail'],
  'Drawing': ['InkDrops', 'InkMarkers', 'WetPaint'],
  'Emulation': ['DeeSeventySix', 'ESP32', 'NTSC', 'RuttEtra', 'SlowscanJam', 'Twoscilloscope'],
  'img2img': ['DepthAnything', 'InfrDrawings', 'Pix2Pix'],
  'Formats': ['Latk', 'NAPLPS', 'Panorama', 'QTVR', 'VRML'],
  'Output': ['Monitor'],
};

const color_source = [34, 85, 170];
const color_grass = [34, 120, 68];
const color_generative = [170, 85, 136];
const color_sandin = [102, 102, 68];
const color_formats = [68, 102, 136];
const color_effect = [108, 102, 186];
const color_effect2 = [125, 85, 129];
const color_utility = [85, 120, 100];
const color_control = [96, 140, 56];
const color_output = [170, 85, 34];
const color_emulation = [30, 125, 135];
const color_drawing = [150, 105, 55];
const color_img2img = [150, 50, 80];

const MODULE_COLORS = {
  // - - - SOURCES - - -
  Camera: color_source,
  Image: color_source,
  Mesh: color_source,
  Video: color_source,
  // - - - UTILITY - - -
  Blur: color_utility,
  Brcosa: color_utility,
  Channel: color_utility,
  ChromaKey: color_utility,
  Crop: color_utility,
  Delay: color_utility,
  Displacer: color_utility,
  Dither: color_utility,
  Edges: color_utility,
  Inpainter: color_utility,
  Levels: color_utility,
  LUT: color_utility,
  Mapping: color_utility,
  Mask: color_utility,
  Matte: color_utility,
  Mosaic: color_utility,
  OpticalFlow: color_utility,
  Resample: color_utility,
  Restore: color_utility,
  ScreenBlend: color_utility,
  Sharpen: color_utility,
  Slitscan: color_utility,
  Transform: color_utility,
  VideoMixer: color_utility,
  // - - - CONTROL - - -
  Calculator: color_control,
  Color: color_control,
  Constant: color_control,
  Random: color_control,
  Remap: color_control,
  Skeleton: color_control,
  // - - - GENERATIVE - - -
  Cloudy: color_generative,
  Coils: color_generative,
  Conway: color_generative,
  Crystalline: color_generative,
  GridGuys: color_generative,
  LetterForms: color_generative,
  Protozoa: color_generative,
  SpiralGalaxy: color_generative,
  Swarm: color_generative,
  TimeTunnel: color_generative,
  Whitney: color_generative,
  Yellowtail: color_generative,
  // - - - DRAWING - - -
  InkDrops: color_drawing,
  InkMarkers: color_drawing,
  WetPaint: color_drawing,
  // - - - EMULATION - - -
  DeeSeventySix: color_emulation,
  ESP32: color_emulation,
  NTSC: color_emulation,
  RuttEtra: color_emulation,
  SlowscanJam: color_emulation,
  Twoscilloscope: color_emulation,
  // - - - SANDIN - - -
  AdderMultiplier: color_sandin,
  ColorEncoder: color_sandin,
  Comparator: color_sandin,
  Differentiator: color_sandin,
  FunctionGenerator: color_sandin,
  GRASS: color_grass,
  Oscillator: color_sandin,
  SyncGenerator: color_sandin,
  ValueScrambler: color_sandin,
  // - - - EFFECTS - - -
  BooleanLogic: color_effect,
  BufferSmear: color_effect,
  Cyberlace: color_effect,
  FilmGrain: color_effect,
  GameBoy: color_effect,
  Glitch: color_effect,
  HSFlow: color_effect,
  HyperCard: color_effect,
  Maelstrom: color_effect,
  PixelVision: color_effect,
  LuminanceDelay: color_effect,
  SpatialSlice: color_effect,
  TVLines: color_effect,
  UnrealBloom: color_effect,
  VHSC: color_effect,
  VideoToasting: color_effect,
  // - - - IMG2IMG - - -
  DepthAnything: color_img2img,
  InfrDrawings: color_img2img,
  Pix2Pix: color_img2img,
  // - - - FORMATS - - -
  Latk: color_formats,
  NAPLPS: color_formats,
  Panorama: color_formats,
  QTVR: color_formats,
  VRML: color_formats,
  // - - - OUTPUT - - -
  Monitor: color_output 
};

const MODULE_WIDTH = 160;
const HEADER_HEIGHT = 24;
const PORT_RADIUS = 7;
const PORT_SPACING = 24;
const PARAM_ROW_HEIGHT = 20;
const KNOB_RADIUS = 7;
const MONITOR_PREVIEW_W = 152;
const MONITOR_PREVIEW_H = 114;
const PREVIEW_W = 80;
const PREVIEW_H = 60;
const DROPDOWN_W = 92;
const DROPDOWN_H = 14;

// - - - Retro look (see docs/RETRO_NODES.md) - - -
// Win95-style chrome: flat faces, 2px nested bevels, sunken wells, in
// LICHEN's dark navy colours. The bevel edges are the faces' tints and shades.
// The fonts are @font-face aliases in css/style.css, since p5 quotes a
// family name with a space in it, which would break a CSS font stack.
const UI_FONT = 'LichenUI';     // MS Sans Serif-alike, for labels and buttons
const UI_MONO = 'LichenMono';   // Fixedsys-alike, for live value readouts
const FACE = [30, 30, 50];      // node body
const BUTTON = [60, 60, 90];    // button face
const HILITE = [120, 120, 165]; // outer highlight
const LIGHT = [80, 80, 118];    // inner highlight
const SHADOW = [14, 14, 26];    // inner shadow
const DARK = [0, 0, 0];         // outer shadow
const ACCENT = [100, 200, 255]; // knob arcs and inlets
const SELECT = [58, 90, 138];   // highlight behind selected text
const CTRL = [100, 255, 130];   // a param driven by a control cable
const INK = 200;                // button text
const LABEL = 170;              // param labels
const VALUE = 130;              // value readouts
const CABLE_VIDEO = [100, 180, 255];
const CABLE_CONTROL = [100, 255, 130];
const CABLE_PENDING = [255, 255, 100];

// Edge colours of a 2px nested bevel: [outer top-left, outer bottom-right, inner top-left, inner bottom-right]
const BEVELS = {
  raised: [HILITE, DARK, LIGHT, SHADOW],  // a node or button at rest
  pressed: [DARK, HILITE, SHADOW, LIGHT], // the same, pushed in
  field: [SHADOW, HILITE, DARK, LIGHT],   // a well: text box, knob, preview screen
};

// A 2px bevel around x, y, w, h, drawn with filled 1px rects so it stays crisp
function bevel(p, x, y, w, h, style = 'raised') {
  const [oTL, oBR, iTL, iBR] = BEVELS[style];
  p.noStroke();
  p.fill(oBR);
  p.rect(x, y + h - 1, w, 1);
  p.rect(x + w - 1, y, 1, h);
  p.fill(oTL);
  p.rect(x, y, w - 1, 1);
  p.rect(x, y, 1, h - 1);
  p.fill(iBR);
  p.rect(x + 1, y + h - 2, w - 2, 1);
  p.rect(x + w - 2, y + 1, 1, h - 2);
  p.fill(iTL);
  p.rect(x + 1, y + 1, w - 3, 1);
  p.rect(x + 1, y + 1, 1, h - 3);
}

// A 1px frame inside x, y, w, h
function frame(p, x, y, w, h, col) {
  p.noStroke();
  p.fill(col);
  p.rect(x, y, w, 1);
  p.rect(x, y + h - 1, w, 1);
  p.rect(x, y, 1, h);
  p.rect(x + w - 1, y, 1, h);
}

// A push button: face, bevel and centred label. A pressed button's label moves
// down and right a pixel, and a disabled one's is etched and dim, as in Win95.
function pushButton(p, x, y, w, h, label, { pressed = false, disabled = false, face = BUTTON, ink = INK, size = 9 } = {}) {
  p.noStroke();
  p.fill(face);
  p.rect(x, y, w, h);
  bevel(p, x, y, w, h, pressed ? 'pressed' : 'raised');
  p.textSize(size);
  p.textAlign(p.CENTER, p.CENTER);
  const tx = x + w / 2 + (pressed ? 1 : 0);
  const ty = y + h / 2 + (pressed ? 1 : 0);
  if (disabled) {
    p.fill(DARK);
    p.text(label, tx + 1, ty + 1);
    p.fill(110);
  } else {
    p.fill(ink);
  }
  p.text(label, tx, ty);
}

// A small sunken socket with a coloured centre: a param's control inlet
function inlet(p, x, y, col) {
  p.noStroke();
  p.fill(SHADOW);
  p.rect(x - 4, y - 4, 8, 8);
  p.fill(HILITE);
  p.rect(x - 3, y - 3, 7, 7);
  p.fill(col);
  p.rect(x - 3, y - 3, 6, 6);
}

// A square port pin: black rim, coloured raised face, and a dot once a cable is plugged in
function portPin(p, x, y, col, hovered, connected) {
  const s = PORT_RADIUS * 2 - 2;
  const x0 = x - s / 2, y0 = y - s / 2;
  p.noStroke();
  if (hovered) {
    p.fill(255, 255, 0);
    p.rect(x0 - 2, y0 - 2, s + 4, s + 4);
  }
  p.fill(0);
  p.rect(x0, y0, s, s);
  p.fill(col);
  p.rect(x0 + 1, y0 + 1, s - 2, s - 2);
  p.fill(255, 255, 255, 170);
  p.rect(x0 + 1, y0 + 1, s - 3, 1);
  p.rect(x0 + 1, y0 + 1, 1, s - 3);
  p.fill(0, 0, 0, 90);
  p.rect(x0 + 2, y0 + s - 2, s - 3, 1);
  p.rect(x0 + s - 2, y0 + 2, 1, s - 3);
  if (connected) {
    p.fill(0);
    p.rect(x - 2, y - 2, 4, 4);
  }
}

// A marching-ants rectangle: white under black dashes, legible on any background
function dashedRect(p, x, y, w, h, weight, dash) {
  p.noFill();
  p.strokeWeight(weight);
  p.stroke(255);
  p.rect(x, y, w, h);
  p.drawingContext.setLineDash([dash, dash]);
  p.stroke(0);
  p.rect(x, y, w, h);
  p.drawingContext.setLineDash([]);
}

// A param with widget: 'dropdown' is drawn as a menu of its valueLabels instead of a knob
function isDropdown(param) {
  return param.widget === 'dropdown' && Array.isArray(param.valueLabels);
}

// A param with widget: 'trigger' is drawn as a momentary button that calls mod.fireTrigger()
function isTrigger(param) {
  return param.widget === 'trigger';
}

// Text cut down with an ellipsis to fit maxW at the current text size
function fitText(p, text, maxW) {
  if (p.textWidth(text) <= maxW) return text;
  let s = text;
  while (s.length > 1 && p.textWidth(s + '…') > maxW) s = s.slice(0, -1);
  return s + '…';
}

// GridGuys takes the mouse in fullscreen only in 3D mode, to orbit
function isGridGuys3D(mod) {
  return mod.type === 'GridGuys' && mod.is3D();
}

export class NodeGraphUI {
  constructor(pipeline, p) {
    this.pipeline = pipeline;
    this.p = p;
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1.0;
    this.draggingNode = null;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
    this.dragOffsets = new Map(); // offsets for all selected nodes during multi-drag
    this.dragStartX = 0;      // screen coords at drag mousedown
    this.dragStartY = 0;
    this.dragActive = false;  // true only after mouse moves beyond dead zone
    this.draggingCable = null;
    this.pendingCable = null;     // click-to-connect: cable follows mouse after click-release on outlet
    this._pendingTarget = null;   // input port being clicked while pendingCable is active
    this.draggingKnob = null;
    // Any release ends a knob's edit: mouse, touch or pen, and also over a DOM
    // overlay, which keeps the mouseup from p5 (see _endKnobEdit)
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, () => this._endKnobEdit(), true);
    }
    this._fullscreenExitTime = 0; // prevents double-click from immediately re-entering fullscreen
    this.isPanning = false;
    this.panStartX = 0;
    this.panStartY = 0;
    this.panStartPanX = 0;
    this.panStartPanY = 0;
    this.selectedNodes = new Set();
    this.fullscreenMonitor = null;
    this._drivenWindows = new WeakSet(); // second-screen windows drawing frames (_keepDrawingFrom)
    this._drawingForPopOut = false;      // this draw() is one a pop-out asked for
    this._loopDrawTime = 0;               // performance.now() of the last draw() p5's own loop ran
    this._blitShader = null;
    this._previewShader = null;
    this._previewSlots = new Map(); // module -> its tile this frame, or null when off screen
    this._previewPages = [];       // tiles that share glCanvas at once, in drawing order
    this._previewPage = -1;        // the page glCanvas holds now, or -1 for none
    this._activeParamInput = null; // currently active inline text input
    this._dropdownMenu = null;     // { el, nodeId, paramName, highlighted } for the open dropdown param
    this._drawTime = 0;            // performance.now() of this frame's draw() and the one before,
    this._prevDrawTime = 0;        // so a trigger that fired between them flashes however slow the frame
    this._seedField = null;        // { el, nodeId, paramName }: the Seed button a right-click made a text field

    this._createPalette();
    this._addDefaultNodes();
    this._searchPopup = null;
    this._allModuleTypes = Object.values(MODULE_CATEGORIES).flat().sort();
    this._placingModule = null; // module currently following mouse, waiting to be placed
    this._dyingNodes = new Map(); // id -> { mod, startTime } for fade-out animation
    this._selectionBox = null; // { startX, startY, endX, endY } in world coords
    this._hoveredPort = null; // { nodeId, portType, portIndex } for hover highlight
    this._infoPopup = null;   // node id whose historical-info popup is open
    this._historicalInfo = new Map(); // name -> { title, body } HTML
    this._infoEl = null;      // DOM overlay for the open popup (created lazily)
    this._infoElNode = null;  // node id the overlay's contents were filled from
    this._loadHistoricalInfo();
    this._mouseWorld = { x: 0, y: 0 }; // pointer in world coords, for header hover
    // Canvas text doesn't load a web font by itself, so ask for the aliases up front
    document.fonts?.load(`11px ${UI_FONT}`).catch(() => {});
    document.fonts?.load(`bold 11px ${UI_FONT}`).catch(() => {});
    document.fonts?.load(`9px ${UI_MONO}`).catch(() => {});
  }

  // Load js/historical-info.json (name -> entry) for the info button popups
  async _loadHistoricalInfo() {
    try {
      const url = new URL('historical-info.json', import.meta.url);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const entries = await res.json();
      for (const entry of entries) {
        if (entry && entry.name) this._historicalInfo.set(entry.name, entry);
      }
    } catch (e) {
      console.warn('Could not load historical-info.json:', e);
    }
  }

  // A module's entry name in js/historical-info.json: its historicalInfo, else
  // its type when an entry has that name. Null hides the info button.
  _infoName(mod) {
    if (mod.historicalInfo) return mod.historicalInfo;
    return this._historicalInfo.has(mod.type) ? mod.type : null;
  }

  // Keep frames coming while a Monitor's second-screen window is open. Every
  // frame, the pop-outs' included, is drawn from the main page's animation
  // frames, and Chrome pauses those while the page can't be seen: with a
  // pop-out fullscreen on each display, nothing showed the main window, and
  // both pop-outs froze. So each pop-out runs animation frames of its own,
  // and draws the frame itself while the main page is hidden, or its own
  // loop has drawn nothing for a second, until that loop draws again. Two
  // pop-outs ticking together draw one frame: a tick right after a draw passes.
  _keepDrawingFrom(win) {
    if (this._drivenWindows.has(win)) return;
    this._drivenWindows.add(win);
    const tick = () => {
      if (win.closed) return;
      const now = performance.now();
      const paused = document.visibilityState === 'hidden' || now - this._loopDrawTime > 1000;
      if (paused && now - this._drawTime > 12) {
        this._drawingForPopOut = true;
        try {
          this.p.redraw();
        } finally {
          this._drawingForPopOut = false;
        }
      }
      win.requestAnimationFrame(tick);
    };
    win.requestAnimationFrame(tick);
  }

  // Render a Framebuffer onto the P2D main canvas from a copy of it at full
  // size. Returns the canvas holding that copy.
  _drawFBO(fbo, x, y, w, h) {
    if (!fbo) return null;
    const full = this._fullSize(fbo);
    const g = this.pipeline.glCanvas;
    if (full === g.elt) this.p.image(g, x, y, w, h);
    else this.p.drawingContext.drawImage(full, x, y, w, h);
    return full;
  }

  // A canvas holding a Framebuffer whole, to copy from. That is glCanvas,
  // unless the picture has more pixels than glCanvas does, as an upscaling
  // Restore's has. Then it is drawn into glCanvas a tile at a time, one pixel
  // to one, and the tiles are put together on a 2D canvas of the picture's size.
  _fullSize(fbo) {
    const g = this.pipeline.glCanvas;
    const gl = g.drawingContext;
    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
    const w = Math.round(fbo.width * fbo.density), h = Math.round(fbo.height * fbo.density);
    if (!(w > bw || h > bh)) {
      this._blitFBO(fbo);
      return g.elt;
    }
    if (!this._fullCanvas) this._fullCanvas = document.createElement('canvas');
    const canvas = this._fullCanvas;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    // Last frame's copy is still there, and would show through a tile's alpha
    ctx.clearRect(0, 0, w, h);
    if (!this._previewShader) {
      this._previewShader = g.createShader(vertSrc, previewFrag);
    }
    const sh = this._previewShader;
    g.shader(sh);
    g.noStroke();
    g.blendMode(g.REPLACE);
    for (let y = 0; y < h; y += bh) {
      for (let x = 0; x < w; x += bw) {
        const tw = Math.min(bw, w - x), th = Math.min(bh, h - y);
        // The tile goes in glCanvas's top-left corner, and GL counts rows from the bottom
        gl.viewport(0, bh - th, tw, th);
        sh.setUniform('tex0', fbo);
        sh.setUniform('uTile', [tw, th]);
        sh.setUniform('uOffset', [-x, -y]);
        sh.setUniform('uSize', [w, h]);
        g.rect(-g.width / 2, -g.height / 2, g.width, g.height);
        ctx.drawImage(g.elt, 0, 0, tw, th, x, y, tw, th);
      }
    }
    gl.viewport(0, 0, bw, bh);
    g.blendMode(g.BLEND);
    this._previewPage = -1;
    return canvas;
  }

  // Fill glCanvas with a Framebuffer, for a copy at full size. It replaces
  // what was there, alpha included: glCanvas still holds the preview tiles,
  // which would show through a picture with alpha below 1, as Delay's is
  _blitFBO(fbo) {
    const g = this.pipeline.glCanvas;
    if (!this._blitShader) {
      this._blitShader = g.createShader(vertSrc, blitFrag);
    }
    g.shader(this._blitShader);
    this._blitShader.setUniform('tex0', fbo);
    g.noStroke();
    g.blendMode(g.REPLACE);
    g.rect(-g.width / 2, -g.height / 2, g.width, g.height);
    g.blendMode(g.BLEND);
    this._previewPage = -1;
  }

  // Where a node shows its picture, in world units: { fbo, x, y, w, h }, or
  // null for none. fbo is null while a Monitor has no input.
  _previewRect(mod) {
    if (mod.collapsed) return null;
    const portSection = this._portSection(mod);
    const paramSection = Object.keys(mod.params).length * PARAM_ROW_HEIGHT;
    const y = mod.y + HEADER_HEIGHT + portSection + paramSection + 6;
    if (mod.type === 'Monitor') {
      return { fbo: mod.displayTexture, x: mod.x + 4, y, w: MONITOR_PREVIEW_W, h: MONITOR_PREVIEW_H };
    }
    if (mod.type === 'GRASS' || mod.type === 'Conway' || mod.type === 'Yellowtail') {
      return { fbo: mod.outputFBO, x: mod.x + 4, y, w: MONITOR_PREVIEW_W, h: MONITOR_PREVIEW_H };
    }
    if (!mod.outputFBO) return null;
    return { fbo: mod.outputFBO, x: mod.x + (MODULE_WIDTH - PREVIEW_W) / 2, y, w: PREVIEW_W, h: PREVIEW_H };
  }

  // Copying glCanvas onto the 2D canvas costs about a millisecond each time
  // glCanvas has changed, so every preview this frame is first drawn into its
  // own tile of glCanvas, at its size on screen, and then copied from there.
  // A tile is the device pixels whose centres the preview covers, as drawImage
  // fills them, cut to the canvas. Tiles that don't all fit go on later pages,
  // in drawing order, each drawn when the first of its tiles is needed.
  _planPreviews(mods) {
    const ctx = this.p.drawingContext;
    const m = ctx.getTransform();
    const gl = this.pipeline.glCanvas.drawingContext;
    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
    this._previewSlots.clear();
    this._previewPages = [];
    this._previewPage = -1;
    let page = null, ax = 0, ay = 0, rowH = 0;
    for (const mod of mods) {
      const r = this._previewRect(mod);
      if (!r || !r.fbo) continue;
      const x = m.a * r.x + m.e, y = m.d * r.y + m.f, w = m.a * r.w, h = m.d * r.h;
      const c0 = Math.max(0, Math.ceil(x - 0.5)), c1 = Math.min(ctx.canvas.width, Math.ceil(x + w - 0.5));
      const r0 = Math.max(0, Math.ceil(y - 0.5)), r1 = Math.min(ctx.canvas.height, Math.ceil(y + h - 0.5));
      const tw = c1 - c0, th = r1 - r0;
      if (tw <= 0 || th <= 0) {
        this._previewSlots.set(mod, null);
        continue;
      }
      // A tile bigger than glCanvas is copied on its own (see _drawPreview)
      if (tw > bw || th > bh) continue;
      if (ax + tw > bw) {
        ax = 0;
        ay += rowH;
        rowH = 0;
      }
      if (!page || ay + th > bh) {
        page = [];
        this._previewPages.push(page);
        ax = ay = rowH = 0;
      }
      const slot = { page: this._previewPages.length - 1, fbo: r.fbo, ax, ay, tw, th, dx: c0, dy: r0, ox: x - c0, oy: y - r0, w, h };
      page.push(slot);
      this._previewSlots.set(mod, slot);
      ax += tw;
      rowH = Math.max(rowH, th);
    }
  }

  _drawPreviewPage(index) {
    const g = this.pipeline.glCanvas;
    const gl = g.drawingContext;
    if (!this._previewShader) {
      this._previewShader = g.createShader(vertSrc, previewFrag);
    }
    const sh = this._previewShader;
    g.shader(sh);
    g.noStroke();
    // A tile replaces what was there, alpha included
    g.blendMode(g.REPLACE);
    for (const s of this._previewPages[index]) {
      // GL counts rows from the bottom
      gl.viewport(s.ax, gl.drawingBufferHeight - s.ay - s.th, s.tw, s.th);
      try {
        sh.setUniform('tex0', s.fbo);
        sh.setUniform('uTile', [s.tw, s.th]);
        sh.setUniform('uOffset', [s.ox, s.oy]);
        sh.setUniform('uSize', [s.w, s.h]);
        g.rect(-g.width / 2, -g.height / 2, g.width, g.height);
      } catch (e) { /* FBO may not be ready yet */ }
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    g.blendMode(g.BLEND);
    this._previewPage = index;
  }

  // Copy a node's preview, planned by _planPreviews, onto the 2D canvas
  _drawPreview(mod, r) {
    const slot = this._previewSlots.get(mod);
    if (slot === null) return; // off screen
    if (slot === undefined) {
      this._drawFBO(r.fbo, r.x, r.y, r.w, r.h);
      return;
    }
    if (this._previewPage !== slot.page) this._drawPreviewPage(slot.page);
    const ctx = this.p.drawingContext;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.pipeline.glCanvas.elt, slot.ax, slot.ay, slot.tw, slot.th, slot.dx, slot.dy, slot.tw, slot.th);
    ctx.restore();
  }

  _createPalette() {
    // Configure which sections start open (true) or closed (false)
    const sectionInitialState = {
      'Sources': true,
      'Utility': true,
      'Control': true,
      'Generative': true,
      'Emulation': true,
      'Sandin': true,
      'Effects': true,
      'img2img': true,
      'Formats': true,
      'Output': true,
    };

    const palette = document.createElement('div');
    palette.id = 'module-palette';

    const bannerLink = document.createElement('a');
    bannerLink.className = 'palette-banner-link';
    bannerLink.href = 'https://fox-gieg.com/lichen.html';
    bannerLink.target = '_blank';
    bannerLink.rel = 'noopener noreferrer';

    const banner = document.createElement('img');
    banner.className = 'palette-banner';
    banner.src = './images/lichen_banner_small.png';
    banner.alt = 'LICHEN';
    bannerLink.appendChild(banner);

    // p5 binds its mouse handlers to window, so without this a click, double-click,
    // or scroll on the palette would also register on the graph behind it.
    // While placing a module, let clicks pass through so clicking over the palette
    // still finalizes or cancels placement.
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel']) {
      bannerLink.addEventListener(type, e => e.stopPropagation());
      palette.addEventListener(type, e => {
        if (this._placingModule === null) e.stopPropagation();
      });
    }

    palette.appendChild(bannerLink);

    const title = document.createElement('h3');
    title.textContent = 'Modules';
    palette.appendChild(title);

    for (const [category, types] of Object.entries(MODULE_CATEGORIES)) {
      const section = document.createElement('div');
      section.className = 'palette-section';

      // Set initial collapsed state
      const isOpen = sectionInitialState[category] !== false;
      if (!isOpen) {
        section.classList.add('collapsed');
      }

      const sectionTitle = document.createElement('div');
      sectionTitle.className = 'palette-section-title';

      // Add triangle icon
      const triangle = document.createElement('span');
      triangle.className = 'triangle';
      sectionTitle.appendChild(triangle);

      const titleText = document.createElement('span');
      titleText.textContent = category;
      sectionTitle.appendChild(titleText);

      section.appendChild(sectionTitle);

      // Wrap buttons in a content container
      const content = document.createElement('div');
      content.className = 'palette-section-content';

      for (const typeName of types) {
        const btn = document.createElement('button');
        btn.textContent = typeName;
        const color = MODULE_COLORS[typeName];
        if (color) {
          btn.style.backgroundColor = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
        }
        btn.addEventListener('click', () => this._addModule(typeName));
        content.appendChild(btn);
      }

      // Set max-height for smooth animation
      const expandedHeight = `${types.length * 28}px`;
      content.style.maxHeight = isOpen ? expandedHeight : '0';

      // Toggle on click
      sectionTitle.addEventListener('click', () => {
        const isCollapsed = section.classList.toggle('collapsed');
        content.style.maxHeight = isCollapsed ? '0' : expandedHeight;
      });

      section.appendChild(content);
      palette.appendChild(section);
    }

    document.body.appendChild(palette);
    this._paletteEl = palette;
  }

  _addDefaultNodes() {
    const mod = createModule('Monitor', this.pipeline.glCanvas, this.pipeline.graph.nextId);
    const h = this.getModuleHeight(mod);
    // Halfway between window center and lower-right corner = 75% of each dimension,
    // raised as far as it takes to keep the whole node on screen
    const margin = 20;
    mod.x = this.p.width * 0.75 - MODULE_WIDTH / 2;
    mod.y = Math.max(margin, Math.min(this.p.height * 0.75 - h / 2, this.p.height - h - margin));
    this.pipeline.graph.addNode(mod);
  }

  _addModule(typeName) {
    const graph = this.pipeline.graph;
    const glCanvas = this.pipeline.glCanvas;
    const mod = createModule(typeName, glCanvas, graph.nextId);
    // Start at current mouse position, module follows cursor until clicked
    const world = this.screenToWorld(this.p.mouseX, this.p.mouseY);
    const h = this.getModuleHeight(mod);
    mod.x = world.x - MODULE_WIDTH / 2;
    mod.y = world.y - h / 2;
    graph.addNode(mod);
    this._placingModule = mod.id;
    this.selectedNodes.clear();
    this.selectedNodes.add(mod.id);
    this._paletteEl.style.opacity = '0.5';
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.panX) / this.zoom,
      y: (sy - this.panY) / this.zoom,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: wx * this.zoom + this.panX,
      y: wy * this.zoom + this.panY,
    };
  }

  // Inputs share one row under the header and outputs sit on the bottom
  // edge, so only a node with inputs reserves space under its header.
  _portSection(mod) {
    return mod.inputs.length ? 28 : 0;
  }

  getModuleHeight(mod) {
    if (mod.collapsed) {
      return HEADER_HEIGHT;
    }
    const portSection = this._portSection(mod);
    const paramCount = Object.keys(mod.params).length;
    const paramSection = paramCount * PARAM_ROW_HEIGHT;
    if (mod.type === 'Monitor') {
      // 6px above preview + preview + 136px for FPS counter & buttons + 8px bottom margin
      return HEADER_HEIGHT + portSection + paramSection + 6 + MONITOR_PREVIEW_H + 144;
    }
    const isLargePreview = mod.type === 'GRASS' || mod.type === 'Conway' || mod.type === 'Yellowtail';
    const hasPreview = Boolean(mod.outputFBO) && !isLargePreview;
    const hasFileBtn = mod.type === 'Video' || mod.type === 'NAPLPS' || mod.type === 'Image' || mod.type === 'LUT' ||
      mod.type === 'QTVR' || mod.type === 'VRML' || mod.type === 'Latk' || mod.type === 'Mesh';
    let contentH = 1;
    if (isLargePreview) {
      // GRASS has a row of Load and Save buttons under its preview, then Play, Stop and Reset
      contentH = 6 + MONITOR_PREVIEW_H + (mod.type === 'GRASS' ? 50 : 0);
    } else if (hasPreview) {
      contentH = 6 + PREVIEW_H + (hasFileBtn ? 26 : 0);
    }
    // Output ports and their labels sit below the preview/button (or last param)
    const outputSection = mod.outputs.length > 0 ? 35 : 8;
    return HEADER_HEIGHT + portSection + paramSection + contentH + outputSection;
  }

  getInputPortPos(mod, index) {
    const count = mod.inputs.length;
    if (mod.collapsed) {
      // Inputs along top edge when collapsed
      return {
        x: mod.x + (index + 1) * MODULE_WIDTH / (count + 1),
        y: mod.y,
      };
    }
    return {
      x: mod.x + (index + 1) * MODULE_WIDTH / (count + 1),
      y: mod.y + HEADER_HEIGHT + 13,
    };
  }

  getOutputPortPos(mod, index) {
    const count = mod.outputs.length;
    if (mod.collapsed) {
      // Outputs along bottom edge when collapsed
      return {
        x: mod.x + (index + 1) * MODULE_WIDTH / (count + 1),
        y: mod.y + HEADER_HEIGHT,
      };
    }
    const h = this.getModuleHeight(mod);
    return {
      x: mod.x + (index + 1) * MODULE_WIDTH / (count + 1),
      y: mod.y + h - 13,
    };
  }

  getParamKnobPos(mod, paramIndex) {
    const paramCount = Object.keys(mod.params).length;
    if (mod.collapsed) {
      // Params along left edge when collapsed
      return {
        x: mod.x,
        y: mod.y + (paramIndex + 1) * HEADER_HEIGHT / (paramCount + 1),
      };
    }
    return {
      x: mod.x + 16,
      y: this.getParamY(mod, paramIndex) + 4,
    };
  }

  getParamY(mod, paramIndex) {
    const portSection = this._portSection(mod);
    return mod.y + HEADER_HEIGHT + portSection + paramIndex * PARAM_ROW_HEIGHT + 10;
  }

  hitTestPort(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      for (let i = 0; i < mod.inputs.length; i++) {
        const pos = this.getInputPortPos(mod, i);
        if (Math.hypot(wx - pos.x, wy - pos.y) < PORT_RADIUS + 4) {
          return { nodeId: id, portType: 'input', portIndex: i };
        }
      }
      for (let i = 0; i < mod.outputs.length; i++) {
        const pos = this.getOutputPortPos(mod, i);
        if (Math.hypot(wx - pos.x, wy - pos.y) < PORT_RADIUS + 4) {
          return { nodeId: id, portType: 'output', portIndex: i };
        }
      }
    }
    return null;
  }

  hitTestNode(wx, wy) {
    const graph = this.pipeline.graph;
    // Check in reverse order (top-most first)
    const ids = Array.from(graph.nodes.keys()).reverse();
    for (const id of ids) {
      const mod = graph.nodes.get(id);
      const h = this.getModuleHeight(mod);
      if (wx >= mod.x && wx <= mod.x + MODULE_WIDTH &&
          wy >= mod.y && wy <= mod.y + h) {
        return id;
      }
    }
    return null;
  }

  hitTestKnob(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.collapsed) continue;
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        // A dropdown's or trigger's inlet dot is not a knob to drag; it only matters once a cable is plugged in
        const param = mod.params[paramNames[i]];
        if ((isDropdown(param) || isTrigger(param)) && !this._isControlled(id, paramNames[i])) continue;
        const pos = this.getParamKnobPos(mod, i);
        if (Math.hypot(wx - pos.x, wy - pos.y) < KNOB_RADIUS + 4) {
          // A value typed past the range drags from the end it is past
          const { value, min, max } = param;
          return { nodeId: id, paramName: paramNames[i], startY: wy, startValue: Math.max(min, Math.min(max, value)) };
        }
      }
    }
    return null;
  }

  hitTestKnobPort(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        const pos = this.getParamKnobPos(mod, i);
        if (Math.hypot(wx - pos.x, wy - pos.y) < KNOB_RADIUS + 4) {
          return { nodeId: id, paramName: paramNames[i] };
        }
      }
    }
    return null;
  }

  hitTestParamValue(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.collapsed) continue;
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        const param = mod.params[paramNames[i]];
        if (isDropdown(param) || isTrigger(param)) continue; // the menu box or button replaces the value text
        const py = this.getParamY(mod, i);
        const ky = py + 4;
        const rx = mod.x + MODULE_WIDTH - 8;
        // Value text region: roughly 40px wide, 14px tall, right-aligned
        if (wx >= rx - 40 && wx <= rx && wy >= ky - 7 && wy <= ky + 7) {
          return { nodeId: id, paramName: paramNames[i], paramIndex: i };
        }
      }
    }
    return null;
  }

  // Dropdown box, right-aligned where a knob's value text would be, narrowed if
  // needed so it never overlaps a longer parameter label (e.g. Projection, Posterize).
  _dropdownRect(mod, paramIndex) {
    const ky = this.getParamY(mod, paramIndex) + 4;
    const right = mod.x + MODULE_WIDTH - 8;
    let w = DROPDOWN_W;
    const name = Object.keys(mod.params)[paramIndex];
    const param = name ? mod.params[name] : null;
    if (param && this.p) {
      this.p.textSize(9);
      const labelW = Math.ceil(this.p.textWidth(param.label || name));
      const minX = mod.x + 16 + KNOB_RADIUS + 6 + labelW + 5;
      w = Math.max(48, Math.min(DROPDOWN_W, right - minX));
    }
    return {
      x: right - w,
      y: ky - DROPDOWN_H / 2,
      w,
      h: DROPDOWN_H,
    };
  }

  hitTestDropdown(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.collapsed) continue;
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        if (!isDropdown(mod.params[paramNames[i]])) continue;
        const r = this._dropdownRect(mod, i);
        if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h) {
          return { nodeId: id, paramName: paramNames[i] };
        }
      }
    }
    return null;
  }

  // Trigger button: the same box a dropdown draws
  hitTestTrigger(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.collapsed) continue;
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        if (!isTrigger(mod.params[paramNames[i]])) continue;
        const r = this._dropdownRect(mod, i);
        if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h) {
          return { nodeId: id, paramName: paramNames[i] };
        }
      }
    }
    return null;
  }

  // A Seed button as a text field holding its seed (see js/seedField.js).
  // Enter fires the trigger with the seed typed there; Escape or a click
  // elsewhere leaves it be. _updateSeedField() keeps the field on the button
  // through pan and zoom.
  _openSeedField(nodeId, paramName) {
    this._closeSeedField();
    const mod = this.pipeline.graph.nodes.get(nodeId);
    const el = seedField(String(mod.triggerText(paramName) ?? ''), {
      clean: (text) => mod.cleanSeed(paramName, text),
      close: () => { if (this._seedField?.el === el) this._seedField = null; },
      apply: (seed) => this.pipeline.graph.nodes.get(nodeId)?.fireTrigger(paramName, seed),
    });
    el.classList.add('on-node');
    this._seedField = { el, nodeId, paramName };
    document.body.appendChild(el);
    this._updateSeedField();
    el.focusAll();
  }

  _updateSeedField() {
    const field = this._seedField;
    if (!field) return;
    const mod = this.pipeline.graph.nodes.get(field.nodeId);
    const paramIndex = mod ? Object.keys(mod.params).indexOf(field.paramName) : -1;
    // Close once the node is gone or folded up, or something is fullscreen
    if (paramIndex < 0 || mod.collapsed || this.fullscreenMonitor !== null) {
      this._closeSeedField();
      return;
    }
    const r = this._dropdownRect(mod, paramIndex);
    const at = this.worldToScreen(r.x, r.y);
    const el = field.el;
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
    el.style.transform = `scale(${this.zoom})`;
  }

  _closeSeedField() {
    // Without applying anything
    const field = this._seedField;
    this._seedField = null;
    field?.el.cancel();
  }

  _isControlled(nodeId, paramName) {
    return this.pipeline.graph.controlConnections.some(
      c => c.toId === nodeId && c.paramName === paramName
    );
  }

  _openParamInput(nodeId, paramName, paramIndex) {
    this._closeParamInput();
    const mod = this.pipeline.graph.nodes.get(nodeId);
    if (!mod) return;
    const param = mod.params[paramName];
    if (!param) return;

    const py = this.getParamY(mod, paramIndex);
    const ky = py + 4;
    const rx = mod.x + MODULE_WIDTH - 8;

    // Convert world coords to screen
    const screen = this.worldToScreen(rx - 44, ky - 8);
    const inputW = 48 * this.zoom;
    const inputH = 16 * this.zoom;

    const input = document.createElement('input');
    input.type = 'text';
    input.value = param.step >= 1 ? param.value.toFixed(0) : param.value.toFixed(2);
    Object.assign(input.style, {
      position: 'absolute',
      left: screen.x + 'px',
      top: screen.y + 'px',
      width: inputW + 'px',
      height: inputH + 'px',
      fontSize: (9 * this.zoom) + 'px',
      fontFamily: '"Lucida Console", Monaco, "Courier New", monospace',
      textAlign: 'right',
      background: '#1a1a2a',
      color: '#fff',
      border: 'none',
      borderRadius: '0',
      // Sunken text field
      boxShadow: 'inset 1px 1px #0e0e1a, inset -1px -1px #7878a5, inset 2px 2px #000, inset -2px -2px #505076',
      padding: '0 3px',
      outline: 'none',
      zIndex: '1000',
      boxSizing: 'border-box',
    });

    const commit = () => {
      // A typed number isn't held to the knob's range
      const val = parseFloat(input.value);
      if (Number.isFinite(val)) {
        mod.setParam(paramName, val, false);
        mod.paramEdited(paramName);
      }
      this._closeParamInput();
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); this._closeParamInput(); }
      e.stopPropagation();
    });
    input.addEventListener('blur', commit);

    document.body.appendChild(input);
    input.select();
    input.focus();
    this._activeParamInput = { el: input, nodeId, paramName };
  }

  _closeParamInput() {
    if (this._activeParamInput) {
      const el = this._activeParamInput.el;
      this._activeParamInput = null;
      if (el.parentNode) {
        el.remove();
      }
    }
  }

  // Dropdown menu: a DOM list under the param's box. Like the info popup it is
  // sized in world units and scaled with zoom; _updateDropdownMenu() keeps it
  // pinned to the box every frame.
  _openDropdownMenu(nodeId, paramName) {
    this._closeDropdownMenu();
    const mod = this.pipeline.graph.nodes.get(nodeId);
    const param = mod && mod.params[paramName];
    if (!param || !isDropdown(param)) return;

    const el = document.createElement('div');
    el.className = 'param-dropdown';

    const current = Math.round(param.value);
    const menu = { el, nodeId, paramName, highlighted: current, keyHandler: null };

    const highlight = (i) => {
      menu.highlighted = i;
      el.childNodes.forEach((item, j) => item.classList.toggle('highlighted', j === i));
    };
    const choose = (i) => {
      mod.setParam(paramName, i);
      mod.paramEdited(paramName);
      this._closeDropdownMenu();
    };

    param.valueLabels.forEach((label, i) => {
      const item = document.createElement('div');
      item.className = 'param-dropdown-item';
      if (i === current) item.classList.add('selected');
      item.textContent = label;
      item.addEventListener('mouseenter', () => highlight(i));
      item.addEventListener('click', () => choose(i));
      el.appendChild(item);
    });
    highlight(current);

    // p5 binds its mouse handlers to window, so without this a click on an
    // item would also reach the graph and close the menu before it chose.
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel']) {
      el.addEventListener(type, e => e.stopPropagation());
    }
    // Keys go to the open menu wherever focus is: capturing on window runs ahead
    // of p5's own keydown handler, so Backspace/Delete can't delete the node.
    menu.keyHandler = (e) => {
      const last = param.valueLabels.length - 1;
      if (e.key === 'ArrowDown') { e.preventDefault(); highlight(Math.min(menu.highlighted + 1, last)); }
      if (e.key === 'ArrowUp') { e.preventDefault(); highlight(Math.max(menu.highlighted - 1, 0)); }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(menu.highlighted); }
      if (e.key === 'Escape') { e.preventDefault(); this._closeDropdownMenu(); }
      e.stopPropagation();
    };
    window.addEventListener('keydown', menu.keyHandler, true);

    document.body.appendChild(el);
    this._dropdownMenu = menu;
    this._updateDropdownMenu();
  }

  _updateDropdownMenu() {
    const menu = this._dropdownMenu;
    if (!menu) return;
    const mod = this.pipeline.graph.nodes.get(menu.nodeId);
    const paramIndex = mod ? Object.keys(mod.params).indexOf(menu.paramName) : -1;

    // Close once the node is gone or folded up, or a control cable takes over the param
    if (paramIndex < 0 || mod.collapsed || this.fullscreenMonitor !== null ||
        !isDropdown(mod.params[menu.paramName]) || this._isControlled(menu.nodeId, menu.paramName)) {
      this._closeDropdownMenu();
      return;
    }

    const r = this._dropdownRect(mod, paramIndex);
    const el = menu.el;
    el.style.minWidth = `${r.w}px`; // at least the box's width, wider for long options
    el.style.transform = `scale(${this.zoom})`;

    // Drop down below the box, or open upward when there's no room underneath
    const below = this.worldToScreen(r.x, r.y + r.h + 2);
    const sh = el.offsetHeight * this.zoom;
    const top = below.y + sh <= this.p.height
      ? below.y
      : this.worldToScreen(r.x, r.y - 2).y - sh;
    el.style.left = `${below.x}px`;
    el.style.top = `${top}px`;
  }

  _closeDropdownMenu() {
    if (this._dropdownMenu) {
      window.removeEventListener('keydown', this._dropdownMenu.keyHandler, true);
      this._dropdownMenu.el.remove();
      this._dropdownMenu = null;
    }
  }

  _openSearchPopup(screenX, screenY) {
    this._closeSearchPopup();

    const world = this.screenToWorld(screenX, screenY);

    const container = document.createElement('div');
    container.className = 'module-search-popup';
    Object.assign(container.style, {
      position: 'absolute',
      left: screenX + 'px',
      top: screenY + 'px',
      background: '#1a1a2a',
      border: 'none',
      borderRadius: '0',
      padding: '4px',
      zIndex: '1001',
      minWidth: '160px',
      // Raised window bevel
      boxShadow: 'inset 1px 1px #7878a5, inset -1px -1px #000, inset 2px 2px #505076, inset -2px -2px #0e0e1a',
    });

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Search modules...';
    Object.assign(input.style, {
      width: '100%',
      padding: '6px 8px',
      fontSize: '12px',
      fontFamily: '"Microsoft Sans Serif", "MS Sans Serif", Tahoma, Geneva, sans-serif',
      background: '#252535',
      color: '#fff',
      border: 'none',
      borderRadius: '0',
      boxShadow: 'inset 1px 1px #0e0e1a, inset -1px -1px #7878a5, inset 2px 2px #000, inset -2px -2px #505076',
      outline: 'none',
      boxSizing: 'border-box',
    });

    const resultsList = document.createElement('div');
    Object.assign(resultsList.style, {
      marginTop: '4px',
      maxHeight: '200px',
      overflowY: 'auto',
      background: '#12121e',
      boxShadow: 'inset 1px 1px #0e0e1a, inset -1px -1px #7878a5, inset 2px 2px #000, inset -2px -2px #505076',
      padding: '2px',
    });

    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel']) {
      container.addEventListener(type, e => e.stopPropagation());
    }

    container.appendChild(input);
    container.appendChild(resultsList);
    document.body.appendChild(container);

    let selectedIndex = 0;
    let filteredModules = [...this._allModuleTypes];

    const updateSelection = () => {
      const items = resultsList.children;
      for (let i = 0; i < items.length; i++) {
        items[i].style.color = i === selectedIndex ? '#fff' : '#aaa';
        items[i].style.background = i === selectedIndex ? '#3a5a8a' : 'transparent';
      }
    };

    const renderResults = () => {
      resultsList.innerHTML = '';
      filteredModules.forEach((mod, i) => {
        const item = document.createElement('div');
        item.textContent = mod;
        Object.assign(item.style, {
          padding: '6px 8px',
          cursor: 'pointer',
          fontSize: '11px',
          fontFamily: '"Microsoft Sans Serif", "MS Sans Serif", Tahoma, Geneva, sans-serif',
          color: i === selectedIndex ? '#fff' : '#aaa',
          background: i === selectedIndex ? '#3a5a8a' : 'transparent',
          borderRadius: '0',
        });
        item.addEventListener('mouseenter', () => {
          selectedIndex = i;
          updateSelection();
        });
        item.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this._addModuleAt(mod, world.x, world.y);
          this._closeSearchPopup();
        });
        resultsList.appendChild(item);
      });
    };

    const updateFilter = () => {
      const query = input.value.toLowerCase();
      filteredModules = this._allModuleTypes.filter(m => m.toLowerCase().includes(query));
      selectedIndex = 0;
      renderResults();
    };

    input.addEventListener('input', updateFilter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIndex = Math.min(selectedIndex + 1, filteredModules.length - 1);
        updateSelection();
        resultsList.children[selectedIndex]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIndex = Math.max(selectedIndex - 1, 0);
        updateSelection();
        resultsList.children[selectedIndex]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filteredModules.length > 0) {
          this._addModuleAt(filteredModules[selectedIndex], world.x, world.y);
          this._closeSearchPopup();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this._closeSearchPopup();
      }
      e.stopPropagation();
    });

    // Close on click outside
    const closeOnClickOutside = (e) => {
      if (!container.contains(e.target)) {
        this._closeSearchPopup();
        document.removeEventListener('mousedown', closeOnClickOutside);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', closeOnClickOutside), 0);

    renderResults();
    const rect = container.getBoundingClientRect();
    const clampedX = Math.max(8, Math.min(screenX, window.innerWidth - rect.width - 8));
    const clampedY = Math.max(8, Math.min(screenY, window.innerHeight - rect.height - 8));
    container.style.left = clampedX + 'px';
    container.style.top = clampedY + 'px';
    input.focus();
    this._searchPopup = { el: container, closeHandler: closeOnClickOutside };
  }

  _closeSearchPopup() {
    if (this._searchPopup) {
      document.removeEventListener('mousedown', this._searchPopup.closeHandler);
      this._searchPopup.el.remove();
      this._searchPopup = null;
    }
  }

  _addModuleAt(typeName, worldX, worldY) {
    const graph = this.pipeline.graph;
    const glCanvas = this.pipeline.glCanvas;
    const mod = createModule(typeName, glCanvas, graph.nextId);
    mod.x = worldX;
    mod.y = worldY;
    graph.addNode(mod);
  }

  hitTestMonitorDblClick(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      const r = this._previewRect(mod);
      if (!r) continue;
      if (wx >= r.x && wx <= r.x + r.w &&
          wy >= r.y && wy <= r.y + r.h) {
        return id;
      }
    }
    return null;
  }

  hitTestFileBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.collapsed) continue;
      if (mod.type !== 'Video' && mod.type !== 'NAPLPS' && mod.type !== 'Image' && mod.type !== 'LUT' &&
        mod.type !== 'QTVR' && mod.type !== 'VRML' && mod.type !== 'Latk' && mod.type !== 'Mesh') continue;
      const preview = this._previewRect(mod);
      const btnY = preview
        ? preview.y + PREVIEW_H + 6
        : mod.y + HEADER_HEIGHT + this._portSection(mod) + Object.keys(mod.params).length * PARAM_ROW_HEIGHT + 6;
      if (wx >= mod.x + 10 && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  // The GRASS node's buttons under its preview: Load and Save, then Play,
  // Stop and Reset. Each { action, x, y, w, label }, 20 high
  _grassButtons(mod) {
    const btnY = this._previewRect(mod).y + MONITOR_PREVIEW_H + 6;
    const halfW = (MODULE_WIDTH - 24) / 2;
    const thirdW = (MODULE_WIDTH - 28) / 3;
    const third = (i) => mod.x + 10 + i * (thirdW + 4);
    return [
      { action: 'load', x: mod.x + 10, y: btnY, w: halfW, label: 'Load .grass' },
      { action: 'save', x: mod.x + 14 + halfW, y: btnY, w: halfW, label: 'Save .grass' },
      { action: 'play', x: third(0), y: btnY + 24, w: thirdW, label: 'Play' },
      { action: 'stop', x: third(1), y: btnY + 24, w: thirdW, label: 'Stop' },
      { action: 'reset', x: third(2), y: btnY + 24, w: thirdW, label: 'Reset' },
    ];
  }

  // GRASS's buttons: { id, action: 'load' | 'save' | 'play' | 'stop' | 'reset' } or null
  hitTestGrassScriptBtn(wx, wy) {
    for (const [id, mod] of this.pipeline.graph.nodes) {
      if (mod.type !== 'GRASS' || mod.collapsed) continue;
      for (const b of this._grassButtons(mod)) {
        if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + 20) return { id, action: b.action };
      }
    }
    return null;
  }

  hitTestRecordBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 44; // Below fullscreen button
      if (wx >= mod.x + 10 && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  hitTestScreenshotBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 68; // Below record button
      if (wx >= mod.x + 10 && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  hitTestFullscreenBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 20; // Below FPS counter
      if (wx >= mod.x + 10 && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  hitTestLoadBtn(wx, wy) {
    const graph = this.pipeline.graph;
    const halfW = (MODULE_WIDTH - 24) / 2;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 92; // Below screenshot button
      if (wx >= mod.x + 10 && wx <= mod.x + 10 + halfW &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  hitTestSaveBtn(wx, wy) {
    const graph = this.pipeline.graph;
    const halfW = (MODULE_WIDTH - 24) / 2;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 92; // Same row as load button
      if (wx >= mod.x + 14 + halfW && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  hitTestLinkBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (mod.type !== 'Monitor' || mod.collapsed) continue;
      const py = this._previewRect(mod).y;
      const btnY = py + MONITOR_PREVIEW_H + 116; // Below load/save row
      if (wx >= mod.x + 10 && wx <= mod.x + MODULE_WIDTH - 10 &&
          wy >= btnY && wy <= btnY + 20) {
        return id;
      }
    }
    return null;
  }

  generateShareableURL() {
    const data = this.toJSON();
    const jsonStr = JSON.stringify(data);

    // Use base64 encoding for URL-safe transport
    let encoded;
    try {
      encoded = btoa(unescape(encodeURIComponent(jsonStr)));
    } catch (e) {
      return { success: false, error: 'Failed to encode patch data: ' + e.message };
    }

    const url = 'https://fox-gieg.com/lichen/#' + encoded;

    // Validate URL length (most browsers support at least 2000 chars, many support 8000+)
    const MAX_URL_LENGTH = 8000;
    if (url.length > MAX_URL_LENGTH) {
      return {
        success: false,
        error: `URL too long (${url.length} chars). Maximum is ${MAX_URL_LENGTH}. Try removing some modules.`
      };
    }

    // Validate that we can decode it back
    try {
      const decoded = decodeURIComponent(escape(atob(encoded)));
      JSON.parse(decoded);
    } catch (e) {
      return { success: false, error: 'Validation failed: generated URL is corrupted' };
    }

    return { success: true, url };
  }

  async copyLinkToClipboard() {
    const result = this.generateShareableURL();

    if (!result.success) {
      console.error('Error generating URL:', result.error);
      alert('Error generating URL');
      return;
    }

    try {
      await navigator.clipboard.writeText(result.url);
      alert('Link copied to clipboard');
    } catch (e) {
      console.error('Failed to copy to clipboard:', e);
      alert('Error generating URL');
    }
  }

  draw() {
    const p = this.p;
    const graph = this.pipeline.graph;
    this._prevDrawTime = this._drawTime;
    this._drawTime = performance.now();
    if (!this._drawingForPopOut) this._loopDrawTime = this._drawTime;

    // Show/hide sidebar based on fullscreen state
    this._paletteEl.style.display = this.fullscreenMonitor !== null ? 'none' : '';

    // Historical-info popup and dropdown menu are DOM overlays, so they update outside the canvas passes
    this._updateInfoPopup();
    this._updateDropdownMenu();
    this._updateSeedField();

    // Draw fullscreen module if active
    if (this.fullscreenMonitor !== null) {
      const mod = graph.nodes.get(this.fullscreenMonitor);
      if (mod) {
        p.background(0);
        const g = this.pipeline.glCanvas;
        const { dx, dy, dw, dh } = letterbox(g.width, g.height, p.width, p.height);

        if (mod.type === 'GRASS') {
          // Joystick 1 reads the arrow keys and mouse while GRASS is fullscreened
          mod.updateJoystick(p);
          if (mod.outputFBO) {
            this._drawFBO(mod.outputFBO, dx, dy, dw, dh);
          }
          // Render terminal/REPL overlays on top of the clean video
          mod.renderOverlays(p);
        } else if (mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'ChromaKey' || mod.type === 'InkDrops' || mod.type === 'InkMarkers' || mod.type === 'WetPaint') {
          if (mod.outputFBO) {
            this._drawFBO(mod.outputFBO, dx, dy, dw, dh);
          }
          mod.showFullscreenUI();
        } else if (mod.type === 'Crop') {
          this._drawFBO(mod.fullscreenFBO(), dx, dy, dw, dh);
          mod.drawFullscreenOverlay(p, dx, dy, dw, dh);
        } else if (mod.type === 'Mask') {
          this._drawFBO(mod.fullscreenFBO(), dx, dy, dw, dh);
          mod.drawFullscreenOverlay(p, dx, dy, dw, dh);
          mod.showFullscreenUI();
        } else if (mod.type === 'Mapping') {
          // Two panes: the input with its masks, and the output
          for (const pane of mod.fullscreenPanes(p.width, p.height)) {
            this._drawFBO(pane.fbo, pane.dx, pane.dy, pane.dw, pane.dh);
          }
          mod.drawFullscreenOverlay(p);
          mod.showFullscreenUI();
        } else if (mod.type === 'Monitor') {
          if (mod.displayTexture) {
            const full = this._drawFBO(mod.displayTexture, dx, dy, dw, dh);
            // Blit to recording canvas for single-monitor recording
            if (mod._recordingCanvas && mod.isRecording && mod.isRecording()) {
              mod._blitToRecordingCanvas(full);
            }
          }
        } else if (mod.outputFBO) {
          this._drawFBO(mod.outputFBO, dx, dy, dw, dh);
        }
      }
      return;
    }

    // Update placing module to follow mouse
    if (this._placingModule !== null) {
      const mod = graph.nodes.get(this._placingModule);
      if (mod) {
        const world = this.screenToWorld(p.mouseX, p.mouseY);
        const h = this.getModuleHeight(mod);
        mod.x = world.x - MODULE_WIDTH / 2;
        mod.y = world.y - h / 2;
      }
    }

    // Track hovered port for highlight
    const mouseWorld = this.screenToWorld(p.mouseX, p.mouseY);
    this._hoveredPort = this.hitTestPort(mouseWorld.x, mouseWorld.y);
    this._mouseWorld = mouseWorld;

    // Which ports have a cable in, for the dot in a connected pin
    this._connectedPorts = new Set();
    for (const c of graph.connections) {
      this._connectedPorts.add(`${c.fromId}:o${c.fromPort}`);
      this._connectedPorts.add(`${c.toId}:i${c.toPort}`);
    }
    for (const cc of graph.controlConnections) {
      this._connectedPorts.add(`${cc.fromId}:o${cc.fromPort}`);
    }

    p.push();
    p.translate(this.panX, this.panY);
    p.scale(this.zoom);
    p.textFont(UI_FONT);
    p.textStyle(p.NORMAL);

    // Draw cables
    for (const conn of graph.connections) {
      const fromMod = graph.nodes.get(conn.fromId);
      const toMod = graph.nodes.get(conn.toId);
      if (!fromMod || !toMod) continue;
      const from = this.getOutputPortPos(fromMod, conn.fromPort);
      const to = this.getInputPortPos(toMod, conn.toPort);
      // A cable into a control input pin is green, as control cables to knobs are
      const isControl = toMod.inputs[conn.toPort]?.type === 'control';
      this._drawCable(p, from.x, from.y, to.x, to.y, isControl ? CABLE_CONTROL : CABLE_VIDEO);
    }

    // Draw control cables (green)
    for (const cc of graph.controlConnections) {
      const fromMod = graph.nodes.get(cc.fromId);
      const toMod = graph.nodes.get(cc.toId);
      if (!fromMod || !toMod) continue;
      const from = this.getOutputPortPos(fromMod, cc.fromPort);
      const paramNames = Object.keys(toMod.params);
      const paramIdx = paramNames.indexOf(cc.paramName);
      if (paramIdx < 0) continue;
      const to = this.getParamKnobPos(toMod, paramIdx);
      this._drawCable(p, from.x, from.y, to.x, to.y, CABLE_CONTROL);
    }

    // Draw in-progress cable (drag or click-to-connect)
    const activeCable = this.draggingCable || this.pendingCable;
    if (activeCable) {
      const world = this.screenToWorld(p.mouseX, p.mouseY);
      if (activeCable.isInlet) {
        // Inlet cable: draw from mouse to inlet
        this._drawCable(p, world.x, world.y, activeCable.x, activeCable.y, CABLE_PENDING);
      } else {
        // Outlet cable: draw from outlet to mouse
        this._drawCable(p, activeCable.x, activeCable.y, world.x, world.y, CABLE_PENDING);
      }
    }

    // Dying nodes fade out over FADE_DURATION
    const FADE_DURATION = 300; // ms
    const now = performance.now();
    for (const [id, dying] of this._dyingNodes) {
      if (now - dying.startTime >= FADE_DURATION) this._finalizeDyingNode(id);
    }
    this._planPreviews([...graph.nodes.values(), ...[...this._dyingNodes.values()].map(d => d.mod)]);

    // Draw modules
    for (const [id, mod] of graph.nodes) {
      this._drawModule(p, mod, id);
    }

    // Draw dying nodes with fade-out
    for (const [id, dying] of this._dyingNodes) {
      const opacity = 1 - ((now - dying.startTime) / FADE_DURATION);
      this._drawModule(p, dying.mod, id, opacity);
    }

    // Draw selection box
    if (this._selectionBox) {
      const box = this._selectionBox;
      const x = Math.min(box.startX, box.endX);
      const y = Math.min(box.startY, box.endY);
      const w = Math.abs(box.endX - box.startX);
      const h = Math.abs(box.endY - box.startY);
      // Dotted rubber band, as a 90s desktop drew it
      dashedRect(p, x, y, w, h, 1 / this.zoom, 2 / this.zoom);
    }

    p.pop();
  }

  // Follow links in a new tab so the patch isn't torn down
  _openLinksInNewTab(el) {
    for (const a of el.querySelectorAll('a')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
  }

  // Info box over the node: 2x the node's width and height, centered on it.
  // It is a DOM overlay rather than canvas text so the JSON body can be HTML
  // (links, emphasis, images). Position/scale track the node's pan and zoom.
  _updateInfoPopup() {
    const mod = this._infoPopup !== null && this.fullscreenMonitor === null
      ? this.pipeline.graph.nodes.get(this._infoPopup)
      : null;

    if (!mod) {
      // Node deleted out from under the popup (fullscreen just hides it)
      if (this._infoPopup !== null && this.fullscreenMonitor === null) {
        this._infoPopup = null;
      }
      if (this._infoEl) this._infoEl.style.display = 'none';
      this._infoElNode = null;
      return;
    }

    const el = this._infoEl ?? this._createInfoPopupEl();

    // Refill only when the popup opens on a different node
    if (this._infoElNode !== this._infoPopup) {
      this._infoElNode = this._infoPopup;
      const name = this._infoName(mod);
      const entry = this._historicalInfo.get(name);
      const title = el.querySelector('.info-popup-title');
      const body = el.querySelector('.info-popup-body');
      // The JSON title is HTML too (it usually links out), so render it as markup
      if (entry?.title) {
        title.innerHTML = entry.title;
        this._openLinksInNewTab(title);
      } else {
        title.textContent = name;
      }
      // Year follows the title as plain text, outside any link: "Telidon (1978)"
      if (entry?.year != null) title.append(` (${entry.year})`);
      if (entry == null) {
        body.textContent = `No entry for "${name}".`;
      } else {
        body.innerHTML = entry.body ?? '';
        this._openLinksInNewTab(body);
      }
      el.scrollTop = 0;
    }

    // Dimensions of the popup window
    const nodeH = this.getModuleHeight(mod);
    const w = MODULE_WIDTH * 2;
    const h = nodeH + 2;
    const MARGIN = 8;

    // Sized in world units, then scaled by zoom, so it matches the node the
    // same way the old canvas-drawn box did.
    el.style.display = '';
    el.style.width = `${w}px`;
    el.style.minHeight = `${h}px`;
    el.style.maxHeight = `${Math.max(h, (this.p.height - MARGIN * 2) / this.zoom)}px`;
    el.style.transform = `scale(${this.zoom})`;

    // Centered on the node, then nudged so the whole box stays on screen.
    // Clamping happens in screen space (on-screen size depends on zoom).
    const screen = this.worldToScreen(
      mod.x + MODULE_WIDTH / 2 - w / 2,
      mod.y + nodeH / 2 - h / 2
    );
    const sw = w * this.zoom;
    const sh = el.offsetHeight * this.zoom; // actual height once content wraps
    // When the box is wider/taller than the viewport, this pins it to the
    // top-left margin rather than overshooting the opposite edge.
    el.style.left = `${Math.max(MARGIN, Math.min(screen.x, this.p.width - MARGIN - sw))}px`;
    el.style.top = `${Math.max(MARGIN, Math.min(screen.y, this.p.height - MARGIN - sh))}px`;
  }

  _createInfoPopupEl() {
    const el = document.createElement('div');
    el.className = 'info-popup';
    el.style.display = 'none';

    const title = document.createElement('div');
    title.className = 'info-popup-title';
    const body = document.createElement('div');
    body.className = 'info-popup-body';
    el.appendChild(title);
    el.appendChild(body);

    // p5 binds its mouse handlers to window, so without this a click on the
    // popup would dismiss it before a link could be followed (and the wheel
    // would zoom the graph instead of scrolling the text).
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel']) {
      el.addEventListener(type, e => e.stopPropagation());
    }

    document.body.appendChild(el);
    this._infoEl = el;
    return el;
  }

  _drawCable(p, x1, y1, x2, y2, color) {
    const dy = Math.abs(y2 - y1);
    const cpOffset = Math.max(40, dy * 0.5);
    p.noFill();
    // A black casing keeps the cable legible over the dithered desktop and the gray nodes
    p.stroke(0);
    p.strokeWeight(4.5);
    p.bezier(x1, y1, x1, y1 + cpOffset, x2, y2 - cpOffset, x2, y2);
    p.stroke(color[0], color[1], color[2]);
    p.strokeWeight(2.5);
    p.bezier(x1, y1, x1, y1 + cpOffset, x2, y2 - cpOffset, x2, y2);
  }

  _drawModule(p, mod, id, opacity = 1) {
    const h = this.getModuleHeight(mod);
    const col = MODULE_COLORS[mod.type] || [80, 80, 80];
    const isSelected = this.selectedNodes.has(id);
    // A node being dragged or placed sinks into the desktop
    const isDragged = this._placingModule === id ||
      (this.draggingNode !== null && this.dragActive && isSelected);
    const connected = this._connectedPorts || new Set();
    const isHoveredPort = (type, i) => this._hoveredPort &&
      this._hoveredPort.nodeId === id &&
      this._hoveredPort.portType === type &&
      this._hoveredPort.portIndex === i;

    // Apply opacity for dying nodes
    const prevAlpha = p.drawingContext.globalAlpha;
    p.drawingContext.globalAlpha = opacity;

    // Selection: marching ants just outside the frame
    if (isSelected) {
      dashedRect(p, mod.x - 4, mod.y - 4, MODULE_WIDTH + 8, h + 8, 2, 4);
    }

    // When collapsed, draw pins first so the frame covers their inner half
    // and they protrude from the top and bottom edges
    if (mod.collapsed) {
      for (let i = 0; i < mod.inputs.length; i++) {
        const pos = this.getInputPortPos(mod, i);
        portPin(p, pos.x, pos.y, mod.inputs[i].type === 'control' ? CABLE_CONTROL : [68, 136, 255],
          isHoveredPort('input', i), connected.has(`${id}:i${i}`));
      }
      for (let i = 0; i < mod.outputs.length; i++) {
        const pos = this.getOutputPortPos(mod, i);
        portPin(p, pos.x, pos.y, mod.outputs[i].type === 'control' ? CABLE_CONTROL : [255, 136, 68],
          isHoveredPort('output', i), connected.has(`${id}:o${i}`));
      }
    }

    // Body: a flat face with a 2px nested bevel
    p.noStroke();
    p.fill(FACE);
    p.rect(mod.x, mod.y, MODULE_WIDTH, h);
    bevel(p, mod.x, mod.y, MODULE_WIDTH, h, isDragged ? 'pressed' : 'raised');

    // Parameter control connection points (left edge) when collapsed
    if (mod.collapsed) {
      const paramNames = Object.keys(mod.params);
      for (let i = 0; i < paramNames.length; i++) {
        const pos = this.getParamKnobPos(mod, i);
        inlet(p, pos.x, pos.y, this._isControlled(id, paramNames[i]) ? CABLE_CONTROL : ACCENT);
      }
    }

    // Title bar, inset inside the frame like a window's caption
    const tbX = mod.x + 3, tbY = mod.y + 3, tbW = MODULE_WIDTH - 6, tbH = HEADER_HEIGHT - 6;
    p.noStroke();
    p.fill(col[0], col[1], col[2]);
    p.rect(tbX, tbY, tbW, tbH);

    // Title (centered, nudged left only if a long name would collide with header buttons)
    const hasInfo = Boolean(this._infoName(mod));
    p.textSize(11);
    p.textStyle(p.BOLD);
    p.textAlign(p.CENTER, p.CENTER);
    const titleRightLimit = hasInfo ? MODULE_WIDTH - 36 : MODULE_WIDTH - 20;
    const titleHalfW = p.textWidth(mod.type) / 2;
    const titleX = mod.x + Math.min(MODULE_WIDTH / 2, titleRightLimit - titleHalfW);

    // Grip ridges either side of the title, brighter while the pointer is over the header
    const mw = this._mouseWorld;
    const overHeader = mw.x >= mod.x && mw.x <= mod.x + MODULE_WIDTH && mw.y >= mod.y && mw.y <= mod.y + HEADER_HEIGHT;
    const mix = (a, t) => [0, 1, 2].map(k => col[k] + (a - col[k]) * t);
    const ridgeDark = mix(0, 0.45);
    const ridgeLight = mix(255, overHeader ? 0.6 : 0.3);
    const buttonsLeft = mod.x + (hasInfo ? MODULE_WIDTH - 34 : MODULE_WIDTH - 18);
    const spans = [
      [tbX + 4, titleX - titleHalfW - 5],
      [titleX + titleHalfW + 5, buttonsLeft - 4],
    ];
    for (const [x0, x1] of spans) {
      const rx0 = Math.round(x0), rw = Math.round(x1) - rx0;
      if (rw < 6) continue;
      for (let k = 0; k < 4; k++) {
        const ry = mod.y + 7 + k * 3;
        p.fill(ridgeDark);
        p.rect(rx0, ry, rw, 1);
        p.fill(ridgeLight);
        p.rect(rx0, ry + 1, rw, 1);
      }
    }

    p.fill(255);
    p.text(mod.type, titleX, mod.y + HEADER_HEIGHT / 2);
    p.textStyle(p.NORMAL);

    // Caption buttons: collapse toggle ("-" when expanded, "+" when collapsed) and info "?"
    const btnX = mod.x + MODULE_WIDTH - 12;
    const btnY = mod.y + HEADER_HEIGHT / 2;
    const captionButton = (cx) => {
      p.noStroke();
      p.fill(BUTTON);
      p.rect(cx - 6, btnY - 6, 12, 12);
      bevel(p, cx - 6, btnY - 6, 12, 12, 'raised');
    };
    captionButton(btnX);
    p.fill(INK);
    p.rect(btnX - 3, btnY - 1, 6, 2);
    if (mod.collapsed) {
      p.rect(btnX - 1, btnY - 3, 2, 6);
    }

    // Historical-info toggle (only when the module has an entry, see _infoName)
    if (hasInfo) {
      const infoX = mod.x + MODULE_WIDTH - 28;
      captionButton(infoX);
      p.fill(INK);
      p.textSize(9);
      p.textStyle(p.BOLD);
      p.textAlign(p.CENTER, p.CENTER);
      p.text('?', infoX, btnY - 0.5);
      p.textStyle(p.NORMAL);
    }

    // Skip remaining content if collapsed
    if (mod.collapsed) {
      // Restore opacity
      p.drawingContext.globalAlpha = prevAlpha;
      return;
    }

    // Chiseled groove under the title bar
    p.fill(SHADOW);
    p.rect(mod.x + 3, mod.y + HEADER_HEIGHT - 2, MODULE_WIDTH - 6, 1);
    p.fill(LIGHT);
    p.rect(mod.x + 3, mod.y + HEADER_HEIGHT - 1, MODULE_WIDTH - 6, 1);

    // Params
    const paramNames = Object.keys(mod.params);
    for (let i = 0; i < paramNames.length; i++) {
      const name = paramNames[i];
      const param = mod.params[name];
      const py = this.getParamY(mod, i);
      const kx = mod.x + 16;
      const ky = py + 4;

      const controlled = this._isControlled(id, name);

      if (isDropdown(param) || isTrigger(param)) {
        // Control inlet where the knob would be: a cable can still drive the menu or fire the trigger
        inlet(p, kx, ky, controlled ? CABLE_CONTROL : ACCENT);

        // Label
        p.noStroke();
        p.fill(LABEL);
        p.textSize(9);
        p.textAlign(p.LEFT, p.CENTER);
        p.text(param.label || name, kx + KNOB_RADIUS + 6, ky);

        const r = this._dropdownRect(mod, i);

        if (isTrigger(param)) {
          // Button, flashing each time it fires: fully lit and pushed in on the first frame after, then fading over 250 ms
          const fired = mod.triggeredAt[name] ?? -Infinity;
          const flash = fired > this._prevDrawTime ? 1 : Math.max(0, 1 - (this._drawTime - fired) / 250);
          const face = p.lerpColor(p.color(...BUTTON), p.color(...ACCENT), flash);
          p.textSize(8);
          pushButton(p, r.x, r.y, r.w, r.h, fitText(p, mod.triggerText(name) ?? '', r.w - 10),
            { pressed: flash > 0.5, face, size: 8 });
          if (controlled) frame(p, r.x + 2, r.y + 2, r.w - 4, r.h - 4, CTRL);
          continue;
        }

        // Combo box: sunken field with the selected option, and a drop button at its right
        const menu = this._dropdownMenu;
        const open = menu && menu.nodeId === id && menu.paramName === name;
        p.noStroke();
        p.fill(controlled ? 30 : 50);
        p.rect(r.x, r.y, r.w, r.h);
        bevel(p, r.x, r.y, r.w, r.h, 'field');
        if (controlled) frame(p, r.x + 2, r.y + 2, r.w - 15, r.h - 4, CTRL);
        // The open menu's box shows its option selected, white on the highlight
        if (open) {
          p.fill(SELECT);
          p.rect(r.x + 3, r.y + 3, r.w - 17, r.h - 6);
        }
        p.fill(open ? 255 : controlled ? 130 : INK);
        p.textSize(8);
        p.textAlign(p.LEFT, p.CENTER);
        const option = param.valueLabels[Math.round(param.value)] ?? '';
        p.text(fitText(p, option, r.w - 19), r.x + 5, ky); // stop short of the caret

        // Drop button with its caret
        const bx = r.x + r.w - 13, by = r.y + 2, bw = 11, bh = r.h - 4;
        p.fill(BUTTON);
        p.rect(bx, by, bw, bh);
        bevel(p, bx, by, bw, bh, 'raised');
        const cx = r.x + r.w - 8;
        p.fill(controlled ? 100 : LABEL);
        p.triangle(cx - 3, ky - 1.5, cx + 3, ky - 1.5, cx, ky + 2);
        continue;
      }

      // Knob: a round sunken well, its value as an arc
      p.noStroke();
      p.fill(controlled ? 30 : 50);
      p.ellipse(kx, ky, KNOB_RADIUS * 2);
      p.noFill();
      p.strokeWeight(1);
      if (controlled) {
        p.stroke(...CTRL);
        p.ellipse(kx, ky, KNOB_RADIUS * 2 - 1);
      } else {
        p.stroke(...SHADOW);
        p.arc(kx, ky, KNOB_RADIUS * 2 - 1, KNOB_RADIUS * 2 - 1, p.PI * 0.75, p.PI * 1.75);
        p.stroke(...HILITE);
        p.arc(kx, ky, KNOB_RADIUS * 2 - 1, KNOB_RADIUS * 2 - 1, -p.PI * 0.25, p.PI * 0.75);
      }

      // Knob arc (value indicator)
      // A value typed past the range shows as the end it is past
      const norm = Math.max(0, Math.min(1, (param.value - param.min) / (param.max - param.min)));
      const startAngle = -p.PI * 0.75;
      const endAngle = startAngle + norm * p.PI * 1.5;
      p.stroke(...(controlled ? CTRL : ACCENT));
      p.strokeWeight(2);
      p.arc(kx, ky, KNOB_RADIUS * 2 - 4, KNOB_RADIUS * 2 - 4, startAngle, endAngle);

      // Value — a param may name its discrete settings via valueLabels
      const optLabel = param.valueLabels && param.valueLabels[Math.round(param.value)];
      const displayVal = optLabel ? optLabel : (param.step >= 1 ? param.value.toFixed(0) : param.value.toFixed(2));
      p.noStroke();
      p.fill(VALUE);
      p.textFont(UI_MONO);
      p.textSize(optLabel ? 8 : 9);
      const valW = p.textWidth(displayVal);
      p.textAlign(p.RIGHT, p.CENTER);
      p.text(displayVal, mod.x + MODULE_WIDTH - 8, ky);
      p.textFont(UI_FONT);

      // Label
      p.fill(LABEL);
      p.textSize(9);
      p.textAlign(p.LEFT, p.CENTER);
      const maxLabelW = (MODULE_WIDTH - 8 - valW - 4) - (16 + KNOB_RADIUS + 6);
      p.text(fitText(p, param.label || name, maxLabelW), kx + KNOB_RADIUS + 6, ky);
    }

    const preview = this._previewRect(mod);

    // A preview is a black screen sunk into the node
    const screenWell = (r) => {
      bevel(p, r.x - 2, r.y - 2, r.w + 4, r.h + 4, 'field');
      p.fill(0);
      p.rect(r.x, r.y, r.w, r.h);
    };

    // Monitor preview
    if (mod.type === 'Monitor') {
      const py = preview.y;
      screenWell(preview);
      if (mod.displayTexture) {
        this._drawPreview(mod, preview);
        // The second-screen window and the recording copy the picture whole, so they need it at full size
        const ext = mod.hasExtWindow && mod.hasExtWindow();
        if (ext) this._keepDrawingFrom(mod._extWindow);
        const rec = mod._recordingCanvas && mod.isRecording && mod.isRecording();
        const full = (ext || rec) ? this._fullSize(mod.displayTexture) : null;
        // Blit to external second-screen window if open
        if (ext) {
          mod._blitToExtWindow(full);
        }
        // Blit to recording canvas for single-monitor recording
        if (rec) {
          mod._blitToRecordingCanvas(full);
        }
      }

      // FPS display
      p.noStroke();
      p.fill(150);
      p.textFont(UI_MONO);
      p.textSize(10);
      p.textAlign(p.LEFT, p.TOP);
      p.text(`FPS: ${mod.fps || 0}`, mod.x + 8, py + MONITOR_PREVIEW_H + 4);
      p.textFont(UI_FONT);

      // Fullscreen button
      const fsBtnY = py + MONITOR_PREVIEW_H + 20;
      pushButton(p, mod.x + 10, fsBtnY, MODULE_WIDTH - 20, 20, 'Fullscreen');

      // Record button: latched in, red, while recording
      const btnY = py + MONITOR_PREVIEW_H + 44;
      const isRec = mod.isRecording && mod.isRecording();
      pushButton(p, mod.x + 10, btnY, MODULE_WIDTH - 20, 20, isRec ? 'Stop Recording' : 'Record',
        isRec ? { pressed: true, face: [180, 40, 40], ink: 255 } : {});

      // Screenshot button
      const shotBtnY = py + MONITOR_PREVIEW_H + 68;
      pushButton(p, mod.x + 10, shotBtnY, MODULE_WIDTH - 20, 20, 'Screenshot');

      // Load and Save buttons (side by side)
      const lsBtnY = py + MONITOR_PREVIEW_H + 92;
      const halfW = (MODULE_WIDTH - 24) / 2;
      pushButton(p, mod.x + 10, lsBtnY, halfW, 20, 'Load');
      pushButton(p, mod.x + 14 + halfW, lsBtnY, halfW, 20, 'Save');

      // Link button (full width below Load/Save)
      const linkBtnY = py + MONITOR_PREVIEW_H + 116;
      pushButton(p, mod.x + 10, linkBtnY, MODULE_WIDTH - 20, 20, 'Link');
    }

    // GRASS, Conway and Yellowtail preview (clean video output, same size as Monitor preview)
    if (mod.type === 'GRASS' || mod.type === 'Conway' || mod.type === 'Yellowtail') {
      screenWell(preview);
      if (mod.outputFBO) {
        try {
          this._drawPreview(mod, preview);
        } catch (e) { /* FBO may not be ready yet */ }
      }
    }

    // GRASS buttons under the preview: Load and Save, then Play, Stop and
    // Reset. Play is grayed out with nothing stopped, Stop with nothing running
    if (mod.type === 'GRASS') {
      const dim = {
        play: !mod.session.hasStopped(),
        stop: !mod.session.isRunning(),
      };
      p.textSize(9);
      for (const b of this._grassButtons(mod)) {
        const label = b.action === 'load' && mod.fileName ? fitText(p, mod.fileName, b.w - 10) : b.label;
        pushButton(p, b.x, b.y, b.w, 20, label, { disabled: dim[b.action] });
      }
    }

    // Module preview thumbnail (for non-Monitor, non-GRASS, non-Conway, non-Yellowtail modules with FBO)
    if (mod.outputFBO && mod.type !== 'Monitor' && mod.type !== 'GRASS' && mod.type !== 'Conway' && mod.type !== 'Yellowtail') {
      screenWell(preview);
      try {
        this._drawPreview(mod, preview);
      } catch (e) {
        // FBO may not be ready yet
      }
    }

    // File picker button (Video, NAPLPS, Image, LUT, QTVR, VRML, Latk, Mesh)
    if (mod.type === 'Video' || mod.type === 'NAPLPS' || mod.type === 'Image' || mod.type === 'LUT' ||
        mod.type === 'QTVR' || mod.type === 'VRML' || mod.type === 'Latk' || mod.type === 'Mesh') {
      const btnY = preview
        ? preview.y + PREVIEW_H + 6
        : mod.y + HEADER_HEIGHT + this._portSection(mod) + paramNames.length * PARAM_ROW_HEIGHT + 6;
      p.textSize(9);
      // A loaded LUT, NAPLPS, panorama, world or drawing names itself on the button, which still opens the picker
      const btnLabel = mod.type === 'NAPLPS' ? (mod.fileName ? fitText(p, mod.fileName, MODULE_WIDTH - 32) : 'Load .nap...')
        : mod.type === 'Image' ? 'Load Image...'
        : mod.type === 'LUT' ? (mod.lutName ? fitText(p, mod.lutName, MODULE_WIDTH - 32) : 'Load LUT...')
        : mod.type === 'QTVR' ? (mod.fileName ? fitText(p, mod.fileName, MODULE_WIDTH - 32) : 'Load Panorama...')
        : mod.type === 'VRML' ? (mod.fileName ? fitText(p, mod.fileName, MODULE_WIDTH - 32) : 'Load .wrl...')
        : mod.type === 'Latk' ? (mod.fileName ? fitText(p, mod.fileName, MODULE_WIDTH - 32) : 'Load .latk...')
        : mod.type === 'Mesh' ? (mod.fileName ? fitText(p, mod.fileName, MODULE_WIDTH - 32) : 'Load .glb...')
        : 'Load Video...';
      pushButton(p, mod.x + 10, btnY, MODULE_WIDTH - 20, 20, btnLabel);
    }

    // Input ports (normal mode)
    for (let i = 0; i < mod.inputs.length; i++) {
      const pos = this.getInputPortPos(mod, i);
      portPin(p, pos.x, pos.y, mod.inputs[i].type === 'control' ? CABLE_CONTROL : [68, 136, 255],
        isHoveredPort('input', i), connected.has(`${id}:i${i}`));
      p.fill(180);
      p.textSize(8);
      p.textAlign(p.CENTER, p.TOP);
      p.text(mod.inputs[i].name, pos.x, pos.y + PORT_RADIUS + 2);
    }

    // Output ports (normal mode)
    for (let i = 0; i < mod.outputs.length; i++) {
      const pos = this.getOutputPortPos(mod, i);
      portPin(p, pos.x, pos.y, mod.outputs[i].type === 'control' ? CABLE_CONTROL : [255, 136, 68],
        isHoveredPort('output', i), connected.has(`${id}:o${i}`));
      p.fill(180);
      p.textSize(8);
      p.textAlign(p.CENTER, p.BOTTOM);
      p.text(mod.outputs[i].name, pos.x, pos.y - PORT_RADIUS - 2);
    }

    // Restore opacity
    p.drawingContext.globalAlpha = prevAlpha;
  }

  mousePressed(mx, my, button, event) {
    if (this.fullscreenMonitor !== null) {
      const mod = this.pipeline.graph.nodes.get(this.fullscreenMonitor);
      // Conway / InkDrops / InkMarkers / WetPaint / QTVR / Panorama / VRML / Latk / Mesh / RuttEtra / ChromaKey / Transform / Crop / Mask / Mapping: handle the click instead of exiting fullscreen
      if (mod && (mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'InkDrops' || mod.type === 'InkMarkers' || mod.type === 'WetPaint' ||
                  mod.type === 'QTVR' || mod.type === 'Panorama' || mod.type === 'VRML' || mod.type === 'Latk' || mod.type === 'Mesh' || mod.type === 'RuttEtra' || mod.type === 'ChromaKey' ||
                  mod.type === 'Transform' || mod.type === 'Crop' || mod.type === 'Mask' || mod.type === 'Mapping' || isGridGuys3D(mod))) {
        const btnName = button === this.p.RIGHT ? 'right' : 'left';
        // Mask and Mapping read the press's Shift, Ctrl and Alt
        mod.handleMouseDown(mx, my, this.p.width, this.p.height, btnName, event);
        return;
      }
      // GRASS: the mouse button is the joystick's trigger, so a click stays (ESC leaves)
      if (mod && mod.type === 'GRASS') return;
      // Stop recording if exiting fullscreen
      if (mod && mod.isRecording && mod.isRecording()) {
        mod.stopRecording();
      }
      this.fullscreenMonitor = null;
      this._fullscreenExitTime = performance.now();
      return;
    }

    // Any click dismisses an open historical-info popup
    if (this._infoPopup !== null) {
      this._infoPopup = null;
      return;
    }

    // Likewise an open dropdown menu (clicks inside the menu never reach here)
    if (this._dropdownMenu !== null) {
      this._closeDropdownMenu();
      return;
    }

    // Placing module: left-click to finalize, right-click to cancel
    if (this._placingModule !== null) {
      if (button === this.p.RIGHT) {
        this._deleteNode(this._placingModule);
      }
      this._placingModule = null;
      this._paletteEl.style.opacity = '1';
      return;
    }

    const world = this.screenToWorld(mx, my);

    // Click-to-connect: pending cable is active
    if (this.pendingCable) {
      const portHit = this.hitTestPort(world.x, world.y);

      // Handle pending inlet cable (looking for outlet)
      if (this.pendingCable.isInlet) {
        if (portHit && portHit.portType === 'output') {
          // Clicked on an outlet — record target, wait for release to confirm
          this._pendingTarget = portHit;
          return;
        }
        // Clicked anywhere else — cancel
        this.pendingCable = null;
        this._pendingTarget = null;
        return;
      }

      // Handle pending outlet cable (looking for inlet or knob)
      if (portHit && portHit.portType === 'input') {
        // Clicked on an inlet — record target, wait for release to confirm
        this._pendingTarget = portHit;
        return;
      }
      // Check if clicking a knob for control connection
      const srcMod = this.pipeline.graph.nodes.get(this.pendingCable.fromId);
      const isControl = srcMod && srcMod.outputs[this.pendingCable.fromPort]?.type === 'control';
      if (isControl) {
        const knobHit = this.hitTestKnobPort(world.x, world.y);
        if (knobHit) {
          this._pendingTarget = knobHit;
          return;
        }
      }
      // Clicked anywhere else — cancel
      this.pendingCable = null;
      this._pendingTarget = null;
      return;
    }

    // Alt+click on a module: duplicate it (or all selected if part of selection)
    if (this.p.keyIsDown(this.p.ALT)) {
      const nodeHit = this.hitTestNode(world.x, world.y);
      if (nodeHit !== null) {
        // Determine which nodes to duplicate
        const nodesToDup = this.selectedNodes.has(nodeHit) && this.selectedNodes.size > 1
          ? [...this.selectedNodes]
          : [nodeHit];

        // Duplicate all nodes
        const newIds = [];
        for (const srcId of nodesToDup) {
          const dupId = this._duplicateNode(srcId);
          if (dupId !== null) {
            newIds.push(dupId);
          }
        }

        if (newIds.length > 0) {
          // Use the first duplicated node as the drag anchor
          const anchorMod = this.pipeline.graph.nodes.get(newIds[0]);
          this.draggingNode = newIds[0];
          this.dragOffsetX = world.x - anchorMod.x;
          this.dragOffsetY = world.y - anchorMod.y;
          this.dragStartX = mx;
          this.dragStartY = my;
          this.dragActive = true;

          // Select all new nodes and set up drag offsets
          this.selectedNodes.clear();
          this.dragOffsets.clear();
          for (const id of newIds) {
            const mod = this.pipeline.graph.nodes.get(id);
            this.selectedNodes.add(id);
            this.dragOffsets.set(id, { x: world.x - mod.x, y: world.y - mod.y });
          }
        }
        return;
      }
    }

    // Middle-click or Alt+click (on empty space): pan
    if (button === this.p.CENTER || this.p.keyIsDown(this.p.ALT)) {
      this.isPanning = true;
      this.panStartX = mx;
      this.panStartY = my;
      this.panStartPanX = this.panX;
      this.panStartPanY = this.panY;
      return;
    }

    // Right-click: edit a Seed button's seed, disconnect control cable on knob, or delete cable/node
    if (button === this.p.RIGHT) {
      // A Seed button becomes a text field. Other trigger buttons ignore it.
      const triggerHit = this.hitTestTrigger(world.x, world.y);
      if (triggerHit) {
        if (this.pipeline.graph.nodes.get(triggerHit.nodeId).takesSeed(triggerHit.paramName)) {
          // After the press: its default action moves focus to the page, which
          // would blur, and so close, a field focused now
          setTimeout(() => this._openSeedField(triggerHit.nodeId, triggerHit.paramName));
        }
        return;
      }
      const knobHit = this.hitTestKnobPort(world.x, world.y);
      if (knobHit && this._isControlled(knobHit.nodeId, knobHit.paramName)) {
        const cc = this.pipeline.graph.controlConnections.find(
          c => c.toId === knobHit.nodeId && c.paramName === knobHit.paramName
        );
        if (cc) {
          this.pipeline.graph.disconnectControl(cc.fromId, cc.fromPort, cc.toId, cc.paramName);
        }
        return;
      }
      this._handleRightClick(world);
      return;
    }

    // Check historical-info toggle hit (circle in header)
    const infoHit = this._hitTestInfoBtn(world.x, world.y);
    if (infoHit !== null) {
      this._infoPopup = infoHit;
      return;
    }

    // Check collapse toggle hit (circle in header)
    const collapseHit = this._hitTestCollapseBtn(world.x, world.y);
    if (collapseHit !== null) {
      const mod = this.pipeline.graph.nodes.get(collapseHit);
      if (mod) mod.collapsed = !mod.collapsed;
      return;
    }

    // Check file picker button
    const vpHit = this.hitTestFileBtn(world.x, world.y);
    if (vpHit !== null) {
      const mod = this.pipeline.graph.nodes.get(vpHit);
      if (mod && mod.pickFile) mod.pickFile();
      return;
    }

    // Check GRASS Load / Save / Play / Stop / Reset buttons
    const grassHit = this.hitTestGrassScriptBtn(world.x, world.y);
    if (grassHit !== null) {
      const mod = this.pipeline.graph.nodes.get(grassHit.id);
      if (mod) {
        if (grassHit.action === 'load') mod.pickScript();
        else if (grassHit.action === 'save') mod.saveScript();
        else if (grassHit.action === 'play') mod.play();
        else if (grassHit.action === 'stop') mod.stop();
        else mod.reset();
      }
      return;
    }

    // Check Monitor record button
    const recHit = this.hitTestRecordBtn(world.x, world.y);
    if (recHit !== null) {
      const mod = this.pipeline.graph.nodes.get(recHit);
      if (mod) {
        if (mod.isRecording && mod.isRecording()) {
          mod.stopRecording();
        } else if (mod.startRecording) {
          // Try second screen; if unavailable, go fullscreen on current monitor
          mod.trySecondScreenFullscreen(this.pipeline.glCanvas).then(opened => {
            if (!opened) {
              this.fullscreenMonitor = recHit;
            }
            mod.startRecording(this.pipeline.glCanvas);
          });
        }
      }
      return;
    }

    // Check Monitor screenshot button
    const shotHit = this.hitTestScreenshotBtn(world.x, world.y);
    if (shotHit !== null) {
      const mod = this.pipeline.graph.nodes.get(shotHit);
      if (mod && mod.displayTexture) {
        mod.saveScreenshot(this._fullSize(mod.displayTexture));
      }
      return;
    }

    // Check Monitor fullscreen button
    const fsHit = this.hitTestFullscreenBtn(world.x, world.y);
    if (fsHit !== null) {
      const mod = this.pipeline.graph.nodes.get(fsHit);
      if (mod && mod.type === 'Monitor') {
        mod.trySecondScreenFullscreen(this.pipeline.glCanvas).then(opened => {
          if (!opened) {
            this.fullscreenMonitor = fsHit;
          }
        });
      }
      return;
    }

    // Check Monitor load button
    const loadHit = this.hitTestLoadBtn(world.x, world.y);
    if (loadHit !== null) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json';
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const data = JSON.parse(ev.target.result);
          this.fromJSON(data);
        };
        reader.readAsText(file);
      };
      input.click();
      return;
    }

    // Check Monitor save button
    const saveHit = this.hitTestSaveBtn(world.x, world.y);
    if (saveHit !== null) {
      const data = this.toJSON();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.download = `lichen-patch_${timestamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    // Check Monitor link button
    const linkHit = this.hitTestLinkBtn(world.x, world.y);
    if (linkHit !== null) {
      this.copyLinkToClipboard();
      return;
    }

    // Check dropdown box — opens its menu unless a control cable is driving the param
    const dropdownHit = this.hitTestDropdown(world.x, world.y);
    if (dropdownHit) {
      if (!this._isControlled(dropdownHit.nodeId, dropdownHit.paramName)) {
        this._openDropdownMenu(dropdownHit.nodeId, dropdownHit.paramName);
      }
      return;
    }

    // Check trigger button — firing leaves the value alone, so it works under a cable too
    const triggerHit = this.hitTestTrigger(world.x, world.y);
    if (triggerHit) {
      this.pipeline.graph.nodes.get(triggerHit.nodeId).fireTrigger(triggerHit.paramName);
      return;
    }

    // Check knob — if controlled, disconnect and start re-plugging the control cable
    const knobHit = this.hitTestKnob(world.x, world.y);
    if (knobHit) {
      if (this._isControlled(knobHit.nodeId, knobHit.paramName)) {
        const cc = this.pipeline.graph.controlConnections.find(
          c => c.toId === knobHit.nodeId && c.paramName === knobHit.paramName
        );
        if (cc) {
          this.pipeline.graph.disconnectControl(cc.fromId, cc.fromPort, cc.toId, cc.paramName);
          const srcMod = this.pipeline.graph.nodes.get(cc.fromId);
          const pos = this.getOutputPortPos(srcMod, cc.fromPort);
          this.draggingCable = {
            fromId: cc.fromId,
            fromPort: cc.fromPort,
            x: pos.x,
            y: pos.y,
          };
        }
      } else {
        this.draggingKnob = knobHit;
      }
      return;
    }

    // Check output port (start cable)
    const portHit = this.hitTestPort(world.x, world.y);
    if (portHit && portHit.portType === 'output') {
      const mod = this.pipeline.graph.nodes.get(portHit.nodeId);
      const pos = this.getOutputPortPos(mod, portHit.portIndex);
      this.draggingCable = {
        fromId: portHit.nodeId,
        fromPort: portHit.portIndex,
        x: pos.x,
        y: pos.y,
      };
      return;
    }

    // Check input port (disconnect existing cable, or start inlet cable)
    if (portHit && portHit.portType === 'input') {
      const conns = this.pipeline.graph.getInputConnections(portHit.nodeId);
      const existing = conns.find(c => c.toPort === portHit.portIndex);
      if (existing) {
        // Disconnect and start dragging from the source
        this.pipeline.graph.disconnect(existing.fromId, existing.fromPort, existing.toId, existing.toPort);
        const srcMod = this.pipeline.graph.nodes.get(existing.fromId);
        const pos = this.getOutputPortPos(srcMod, existing.fromPort);
        this.draggingCable = {
          fromId: existing.fromId,
          fromPort: existing.fromPort,
          x: pos.x,
          y: pos.y,
        };
        return;
      } else {
        // No existing connection - start cable from inlet
        const mod = this.pipeline.graph.nodes.get(portHit.nodeId);
        const pos = this.getInputPortPos(mod, portHit.portIndex);
        this.draggingCable = {
          toId: portHit.nodeId,
          toPort: portHit.portIndex,
          x: pos.x,
          y: pos.y,
          isInlet: true,
        };
        return;
      }
    }

    // Check node body (drag)
    const nodeHit = this.hitTestNode(world.x, world.y);
    if (nodeHit !== null) {
      const mod = this.pipeline.graph.nodes.get(nodeHit);

      // Ctrl+click: deselect module
      if (this.p.keyIsDown(this.p.CONTROL)) {
        this.selectedNodes.delete(nodeHit);
        return;
      }

      // Shift+click: add to selection
      if (this.p.keyIsDown(this.p.SHIFT) && this.selectedNodes.size > 0) {
        this.selectedNodes.add(nodeHit);
      } else if (!this.selectedNodes.has(nodeHit)) {
        // Regular click: clear selection and select only this node
        this.selectedNodes.clear();
        this.selectedNodes.add(nodeHit);
      }

      // Set up dragging
      this.draggingNode = nodeHit;
      this.dragOffsetX = world.x - mod.x;
      this.dragOffsetY = world.y - mod.y;
      this.dragStartX = mx;
      this.dragStartY = my;
      this.dragActive = false;

      // Store offsets for all selected nodes for group dragging
      this.dragOffsets.clear();
      for (const id of this.selectedNodes) {
        const m = this.pipeline.graph.nodes.get(id);
        if (m) {
          this.dragOffsets.set(id, { x: world.x - m.x, y: world.y - m.y });
        }
      }
      return;
    }

    // Clicked on empty space - start selection box
    this.selectedNodes.clear();
    this._selectionBox = {
      startX: world.x,
      startY: world.y,
      endX: world.x,
      endY: world.y
    };
  }

  mouseDragged(mx, my, event) {
    // Conway: handle mouse drawing in fullscreen (QTVR / Panorama / VRML / Latk / Mesh / RuttEtra: turn the view; Transform: move, or turn with Alt; Crop: draw the box; Mask: edit the masks)
    if (this.fullscreenMonitor !== null) {
      const mod = this.pipeline.graph.nodes.get(this.fullscreenMonitor);
      if (mod && (mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'InkDrops' || mod.type === 'InkMarkers' || mod.type === 'WetPaint' || mod.type === 'QTVR' || mod.type === 'Panorama' || mod.type === 'VRML' ||
                  mod.type === 'Latk' || mod.type === 'Mesh' || mod.type === 'RuttEtra' || mod.type === 'Transform' || mod.type === 'Crop' || mod.type === 'Mask' || mod.type === 'Mapping' || isGridGuys3D(mod))) {
        mod.handleMouseDrag(mx, my, this.p.width, this.p.height, Boolean(event && event.altKey), event);
        return;
      }
    }

    if (this.isPanning) {
      this.panX = this.panStartPanX + (mx - this.panStartX);
      this.panY = this.panStartPanY + (my - this.panStartY);
      return;
    }

    const world = this.screenToWorld(mx, my);

    if (this.draggingNode !== null) {
      // Apply a small dead zone so micro-movements during clicks/double-clicks
      // don't displace the node and break hit-tests for the subsequent events.
      if (!this.dragActive) {
        if (Math.hypot(mx - this.dragStartX, my - this.dragStartY) < 4) return;
        this.dragActive = true;
      }
      // Move all selected nodes together
      for (const id of this.selectedNodes) {
        const mod = this.pipeline.graph.nodes.get(id);
        const offset = this.dragOffsets.get(id);
        if (mod && offset) {
          mod.x = world.x - offset.x;
          mod.y = world.y - offset.y;
        }
      }
      return;
    }

    if (this.draggingKnob) {
      const dk = this.draggingKnob;
      const mod = this.pipeline.graph.nodes.get(dk.nodeId);
      if (mod && mod.params[dk.paramName]) {
        const param = mod.params[dk.paramName];
        const delta = (dk.startY - world.y) / (150 / this.zoom);
        const range = param.max - param.min;
        const newVal = dk.startValue + delta * range;
        mod.setParam(dk.paramName, newVal);
      }
      return;
    }

    // Update selection box
    if (this._selectionBox) {
      this._selectionBox.endX = world.x;
      this._selectionBox.endY = world.y;
    }
  }

  mouseReleased(mx, my) {
    // A knob let go ends its edit, which may rewrite the node's seed
    this._endKnobEdit();

    // Conway: handle mouse release in fullscreen
    if (this.fullscreenMonitor !== null) {
      const mod = this.pipeline.graph.nodes.get(this.fullscreenMonitor);
      if (mod && (mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'InkDrops' || mod.type === 'InkMarkers' || mod.type === 'WetPaint' || mod.type === 'QTVR' || mod.type === 'Panorama' || mod.type === 'VRML' ||
                  mod.type === 'Latk' || mod.type === 'Mesh' || mod.type === 'RuttEtra' || mod.type === 'Transform' || mod.type === 'Crop' || mod.type === 'Mask' || mod.type === 'Mapping' || isGridGuys3D(mod))) {
        mod.handleMouseUp();
        return;
      }
    }

    if (this.isPanning) {
      this.isPanning = false;
      return;
    }

    // Click-to-connect: release on target completes the connection
    if (this.pendingCable && this._pendingTarget) {
      const world = this.screenToWorld(mx, my);

      // Handle pending inlet cable (target is an outlet)
      if (this.pendingCable.isInlet) {
        const portHit = this.hitTestPort(world.x, world.y);
        if (portHit && portHit.portType === 'output' &&
            portHit.nodeId === this._pendingTarget.nodeId &&
            portHit.portIndex === this._pendingTarget.portIndex) {
          this.pipeline.graph.connect(
            portHit.nodeId,
            portHit.portIndex,
            this.pendingCable.toId,
            this.pendingCable.toPort
          );
        }
        this.pendingCable = null;
        this._pendingTarget = null;
        return;
      }

      // Handle pending outlet cable (target is inlet or knob)
      if (this._pendingTarget.paramName) {
        // Target is a knob
        const knobHit = this.hitTestKnobPort(world.x, world.y);
        if (knobHit && knobHit.nodeId === this._pendingTarget.nodeId &&
            knobHit.paramName === this._pendingTarget.paramName) {
          this.pipeline.graph.connectControl(
            this.pendingCable.fromId,
            this.pendingCable.fromPort,
            knobHit.nodeId,
            knobHit.paramName
          );
        }
      } else {
        const portHit = this.hitTestPort(world.x, world.y);
        if (portHit && portHit.portType === 'input' &&
            portHit.nodeId === this._pendingTarget.nodeId &&
            portHit.portIndex === this._pendingTarget.portIndex) {
          this.pipeline.graph.connect(
            this.pendingCable.fromId,
            this.pendingCable.fromPort,
            portHit.nodeId,
            portHit.portIndex
          );
        }
      }
      this.pendingCable = null;
      this._pendingTarget = null;
      return;
    }

    if (this.draggingCable) {
      const world = this.screenToWorld(mx, my);
      const portHit = this.hitTestPort(world.x, world.y);

      // Handle inlet cable (dragging from an input port)
      if (this.draggingCable.isInlet) {
        if (portHit && portHit.portType === 'output') {
          // Dragged to an output port — connect
          this.pipeline.graph.connect(
            portHit.nodeId,
            portHit.portIndex,
            this.draggingCable.toId,
            this.draggingCable.toPort
          );
          this.draggingCable = null;
        } else if (portHit && portHit.portType === 'input' &&
                   portHit.nodeId === this.draggingCable.toId &&
                   portHit.portIndex === this.draggingCable.toPort) {
          // Released on the same inlet — convert to click-to-connect pending cable
          this.pendingCable = this.draggingCable;
          this.draggingCable = null;
        } else {
          this.draggingCable = null;
        }
        return;
      }

      // Handle outlet cable (dragging from an output port)
      // Check if dropped on a knob (control connection)
      const srcMod = this.pipeline.graph.nodes.get(this.draggingCable.fromId);
      const isControl = srcMod && srcMod.outputs[this.draggingCable.fromPort]?.type === 'control';
      if (isControl) {
        const knobHit = this.hitTestKnobPort(world.x, world.y);
        if (knobHit) {
          this.pipeline.graph.connectControl(
            this.draggingCable.fromId,
            this.draggingCable.fromPort,
            knobHit.nodeId,
            knobHit.paramName
          );
          this.draggingCable = null;
          return;
        }
      }
      if (portHit && portHit.portType === 'input') {
        // Dragged to an input port — connect (existing behavior)
        this.pipeline.graph.connect(
          this.draggingCable.fromId,
          this.draggingCable.fromPort,
          portHit.nodeId,
          portHit.portIndex
        );
        this.draggingCable = null;
      } else if (portHit && portHit.portType === 'output' &&
                 portHit.nodeId === this.draggingCable.fromId &&
                 portHit.portIndex === this.draggingCable.fromPort) {
        // Released on the same outlet — convert to click-to-connect pending cable
        this.pendingCable = this.draggingCable;
        this.draggingCable = null;
      } else {
        this.draggingCable = null;
      }
      return;
    }

    // Finalize selection box
    if (this._selectionBox) {
      const box = this._selectionBox;
      const minX = Math.min(box.startX, box.endX);
      const maxX = Math.max(box.startX, box.endX);
      const minY = Math.min(box.startY, box.endY);
      const maxY = Math.max(box.startY, box.endY);

      // Select all nodes that intersect with the box
      for (const [id, mod] of this.pipeline.graph.nodes) {
        const modH = this.getModuleHeight(mod);
        const modRight = mod.x + MODULE_WIDTH;
        const modBottom = mod.y + modH;

        // Check if module intersects with selection box
        if (mod.x < maxX && modRight > minX && mod.y < maxY && modBottom > minY) {
          this.selectedNodes.add(id);
        }
      }

      this._selectionBox = null;
    }

    this.draggingNode = null;
    this.dragActive = false;
    this.draggingKnob = null;
  }

  // Tell the module a knob drag changed its param (Module.paramEdited). Clears
  // the drag, so a second release can't report it twice.
  _endKnobEdit() {
    const dk = this.draggingKnob;
    if (!dk) return;
    this.draggingKnob = null;
    const mod = this.pipeline.graph.nodes.get(dk.nodeId);
    const param = mod && mod.params[dk.paramName];
    if (param && param.value !== dk.startValue) mod.paramEdited(dk.paramName);
  }

  mouseWheel(delta) {
    // Conway: handle scroll wheel for cell size in fullscreen (QTVR / Panorama / VRML / Latk / Mesh / RuttEtra: zoom; Transform: scale)
    if (this.fullscreenMonitor !== null) {
      const mod = this.pipeline.graph.nodes.get(this.fullscreenMonitor);
      if (mod && (mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'InkMarkers' || mod.type === 'WetPaint' || mod.type === 'QTVR' || mod.type === 'Panorama' || mod.type === 'VRML' ||
                  mod.type === 'Latk' || mod.type === 'Mesh' || mod.type === 'RuttEtra' || mod.type === 'Transform' || isGridGuys3D(mod))) {
        mod.handleWheel(delta);
        return;
      }
    }

    const p = this.p;
    const wx = (p.mouseX - this.panX) / this.zoom;
    const wy = (p.mouseY - this.panY) / this.zoom;
    const zoomFactor = delta > 0 ? 0.95 : 1.05;
    this.zoom *= zoomFactor;
    this.zoom = Math.max(0.2, Math.min(3.0, this.zoom));
    this.panX = p.mouseX - wx * this.zoom;
    this.panY = p.mouseY - wy * this.zoom;
  }

  mouseDoubleClicked(mx, my) {
    // If this double-click is part of the gesture that just exited fullscreen
    // (i.e. the first click exited it), don't immediately re-enter.
    if (performance.now() - this._fullscreenExitTime < 400) return;

    // Latk / Mesh / RuttEtra / GridGuys in 3D: a double-click in fullscreen resets the camera
    if (this.fullscreenMonitor !== null) {
      const mod = this.pipeline.graph.nodes.get(this.fullscreenMonitor);
      if (mod && (mod.type === 'Latk' || mod.type === 'Mesh' || mod.type === 'RuttEtra' || isGridGuys3D(mod))) {
        mod.handleDoubleClick();
      }
      // Mask, Mapping: a double-click on a point shows its mask's transform box
      if (mod && (mod.type === 'Mask' || mod.type === 'Mapping')) {
        mod.handleDoubleClick(mx, my, this.p.width, this.p.height);
      }
      // The graph is hidden, so a double-click mustn't reach its nodes
      return;
    }

    const world = this.screenToWorld(mx, my);

    // Double-click on param value: open inline editor (unless controlled)
    const valHit = this.hitTestParamValue(world.x, world.y);
    if (valHit && !this._isControlled(valHit.nodeId, valHit.paramName)) {
      this._openParamInput(valHit.nodeId, valHit.paramName, valHit.paramIndex);
      return;
    }

    const monitorHit = this.hitTestMonitorDblClick(world.x, world.y);
    if (monitorHit !== null) {
      const mod = this.pipeline.graph.nodes.get(monitorHit);
      if (mod && mod.type === 'Monitor') {
        // Attempt second-screen fullscreen on Chrome/Chromium; fall back to inline
        mod.trySecondScreenFullscreen(this.pipeline.glCanvas).then(opened => {
          if (!opened) {
            this.fullscreenMonitor = monitorHit;
          }
        });
      } else {
        this.fullscreenMonitor = monitorHit;
      }
      return;
    }

    // Double-click on empty canvas: fit all nodes in view
    const nodeHit = this.hitTestNode(world.x, world.y);
    if (nodeHit === null) {
      this._fitAllNodes();
    }
  }

  _fitAllNodes() {
    const graph = this.pipeline.graph;
    if (graph.nodes.size === 0) return;

    // Account for left-hand module menu (160px width + 10px margin + 8px padding)
    const menuWidth = 180;

    // Calculate bounding box of all nodes
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [id, mod] of graph.nodes) {
      const h = this.getModuleHeight(mod);
      minX = Math.min(minX, mod.x);
      minY = Math.min(minY, mod.y);
      maxX = Math.max(maxX, mod.x + MODULE_WIDTH);
      maxY = Math.max(maxY, mod.y + h);
    }

    // Add padding
    const padding = 50;
    minX -= padding;
    minY -= padding;
    maxX += padding;
    maxY += padding;

    const boxW = maxX - minX;
    const boxH = maxY - minY;

    // Calculate available viewport (excluding menu)
    const availableWidth = this.p.width - menuWidth;
    const availableHeight = this.p.height;

    // Calculate zoom to fit
    const scaleX = availableWidth / boxW;
    const scaleY = availableHeight / boxH;
    this.zoom = Math.min(scaleX, scaleY, 1.5); // Cap zoom at 1.5x

    // Center the bounding box in the available area (offset by menu)
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    this.panX = menuWidth + availableWidth / 2 - centerX * this.zoom;
    this.panY = availableHeight / 2 - centerY * this.zoom;
  }

  _handleRightClick(world) {
    const graph = this.pipeline.graph;
    // Check if clicking near a control cable to delete it
    for (let i = graph.controlConnections.length - 1; i >= 0; i--) {
      const cc = graph.controlConnections[i];
      const fromMod = graph.nodes.get(cc.fromId);
      const toMod = graph.nodes.get(cc.toId);
      if (!fromMod || !toMod) continue;
      const from = this.getOutputPortPos(fromMod, cc.fromPort);
      const paramNames = Object.keys(toMod.params);
      const paramIdx = paramNames.indexOf(cc.paramName);
      if (paramIdx < 0) continue;
      const to = this.getParamKnobPos(toMod, paramIdx);
      if (this._distToCable(world.x, world.y, from.x, from.y, to.x, to.y) < 10) {
        graph.controlConnections.splice(i, 1);
        return;
      }
    }
    // Check if clicking near a regular cable to delete it
    for (let i = graph.connections.length - 1; i >= 0; i--) {
      const conn = graph.connections[i];
      const fromMod = graph.nodes.get(conn.fromId);
      const toMod = graph.nodes.get(conn.toId);
      if (!fromMod || !toMod) continue;
      const from = this.getOutputPortPos(fromMod, conn.fromPort);
      const to = this.getInputPortPos(toMod, conn.toPort);
      if (this._distToCable(world.x, world.y, from.x, from.y, to.x, to.y) < 10) {
        graph.connections.splice(i, 1);
        graph.topologicalSort();
        return;
      }
    }

    // Right-click on empty space: open search popup
    const nodeHit = this.hitTestNode(world.x, world.y);
    if (nodeHit === null) {
      const screen = this.worldToScreen(world.x, world.y);
      this._openSearchPopup(screen.x, screen.y);
    }
  }

  _distToCable(px, py, x1, y1, x2, y2) {
    // Approximate: sample bezier at intervals
    let minDist = Infinity;
    for (let t = 0; t <= 1; t += 0.05) {
      const dy = Math.abs(y2 - y1);
      const cpOffset = Math.max(40, dy * 0.5);
      const it = 1 - t;
      const bx = it*it*it*x1 + 3*it*it*t*x1 + 3*it*t*t*x2 + t*t*t*x2;
      const by = it*it*it*y1 + 3*it*it*t*(y1+cpOffset) + 3*it*t*t*(y2-cpOffset) + t*t*t*y2;
      const d = Math.hypot(px - bx, py - by);
      if (d < minDist) minDist = d;
    }
    return minDist;
  }

  _hitTestInfoBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      if (!this._infoName(mod)) continue;
      // Circle just left of the collapse toggle
      const cx = mod.x + MODULE_WIDTH - 28;
      const cy = mod.y + HEADER_HEIGHT / 2;
      if (Math.hypot(wx - cx, wy - cy) <= 8) {
        return id;
      }
    }
    return null;
  }

  _hitTestCollapseBtn(wx, wy) {
    const graph = this.pipeline.graph;
    for (const [id, mod] of graph.nodes) {
      // Circle in upper right corner of header
      const cx = mod.x + MODULE_WIDTH - 12;
      const cy = mod.y + HEADER_HEIGHT / 2;
      if (Math.hypot(wx - cx, wy - cy) <= 8) {
        return id;
      }
    }
    return null;
  }

  _duplicateNode(id) {
    const src = this.pipeline.graph.nodes.get(id);
    if (!src) return null;
    const graph = this.pipeline.graph;
    const glCanvas = this.pipeline.glCanvas;
    const mod = createModule(src.type, glCanvas, graph.nextId);
    if (!mod) return null;
    mod.x = src.x + 20;
    mod.y = src.y + 20;
    for (const [k, v] of Object.entries(src.params)) {
      mod.setParam(k, v.value, false);
    }
    mod.seed = src.seed;
    const state = src.saveState();
    if (state) mod.loadState(state);
    return graph.addNode(mod);
  }

  _deleteNode(id) {
    const mod = this.pipeline.graph.nodes.get(id);
    if (mod) {
      // Hide Conway UI if deleting a fullscreened Conway
      if ((mod.type === 'Conway' || mod.type === 'Yellowtail' || mod.type === 'ChromaKey' || mod.type === 'InkDrops' || mod.type === 'InkMarkers' || mod.type === 'WetPaint') && mod.hideFullscreenUI) {
        mod.hideFullscreenUI();
      }
      // Start fade-out animation
      this._dyingNodes.set(id, { mod, startTime: performance.now() });
      this.pipeline.graph.removeNode(id); // also calls disconnectAllControl
      this.selectedNodes.delete(id);
      if (this.fullscreenMonitor === id) this.fullscreenMonitor = null;
    }
  }

  _finalizeDyingNode(id) {
    const dying = this._dyingNodes.get(id);
    if (dying) {
      dying.mod.dispose();
      this._dyingNodes.delete(id);
    }
  }

  selectAll() {
    this.selectedNodes.clear();
    for (const id of this.pipeline.graph.nodes.keys()) {
      this.selectedNodes.add(id);
    }
  }

  toJSON() {
    return this.pipeline.graph.toJSON();
  }

  // A load replaces every node, so the old ones are disposed first, as a
  // deleted node is. Otherwise what they hold outlives the patch: a Camera's
  // stream (and the camera's light), a Monitor's second-screen window, workers,
  // audio output, DOM panels and GPU buffers. graph.fromJSON() drops them from
  // the graph before it builds anything, so a load that fails part way loses
  // them either way. Nodes still fading out after a delete aren't in the graph,
  // and are disposed when their fade ends.
  fromJSON(data) {
    const glCanvas = this.pipeline.glCanvas;
    for (const mod of this.pipeline.graph.nodes.values()) mod.dispose();
    this.pipeline.graph.fromJSON(data, (uid, id, savedType) => {
      return createModuleByUid(uid, glCanvas, id, savedType);
    });
  }
}
