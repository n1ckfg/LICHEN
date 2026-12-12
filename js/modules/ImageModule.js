import { Module } from './Module.js';
import { passthroughFrag } from '../shaders/passthrough.js';
import { registerModule } from '../moduleRegistry.js';
import { polylinePieces, XYOutputs } from './latk/strokes.js';
import { readSVGShapes } from './image/svgShapes.js';

const SAMPLE_RATE = 44100;   // of the X and Y outputs, as Latk's and NAPLPS's
const MAX_DT = 0.1;          // clamp long stalls so a tab switch doesn't jump the beam
const BLACK_AS_WHITE = 1;    // Color option: black shapes get no colour, so Twoscilloscope draws them white

function isSVG(file) {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
}

// A still image, drawn centred at Width x Height. An SVG's shapes also come
// out on X and Y as one loop of XY audio, as NAPLPS's do, to drive
// Twoscilloscope.
export class ImageModule extends Module {
  static uid = '90ab4d59';

  constructor(glCanvas, id) {
    super('Image', glCanvas, id);
    this.outputs = [
      { id: '6382', name: 'out', type: 'video' },
      { id: '99e9', name: 'x', type: 'control' },
      { id: '4520', name: 'y', type: 'control' },
    ];
    this.params = {
      width:  { id: '798b', value: 0, min: 0, max: 7680, step: 1, label: 'Width' },
      height: { id: '310a', value: 0, min: 0, max: 4320, step: 1, label: 'Height' },
      // Loops a second on X and Y. A lower rate gives the drawing more samples
      loopHz: { id: '9a63', value: 5, min: 1, max: 100, step: 0.1, label: 'Loop Hz' },
      // The colours on X and Y. An SVG with no colours set is filled black,
      // which the beam can't show. Patches save the index, so a new option is appended
      color: {
        id: '58d8', value: 0, min: 0, max: 1, step: 1, label: 'Color', widget: 'dropdown',
        valueLabels: ['Original', 'Black as White'],
      },
    };
    this.img = null;
    this.imgReady = false;
    this.hasAlpha = false;
    this.svgShapes = [];  // an SVG's shapes in the image's px (see image/svgShapes.js)
    this.pieces = [];     // those shapes where the image is drawn, for X and Y
    this._piecesKey = '';
    this._loadToken = 0;
    this._disposed = false;
    this.xy = new XYOutputs(SAMPLE_RATE);
    this.lastTime = performance.now() / 1000;
    this.createShader(passthroughFrag);
    this.createOutputFBO();
    this._createFileInput();
  }

  _createFileInput() {
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'image/*';
    this.fileInput.style.display = 'none';
    document.body.appendChild(this.fileInput);
    this.fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) this.loadImage(file);
    });
  }

  pickFile() {
    this.fileInput.click();
  }

  async loadImage(file) {
    const token = ++this._loadToken;
    let svgText = null;
    if (isSVG(file)) {
      try {
        svgText = await file.text();
      } catch (e) {
        console.error(`Could not read ${file.name}`, e);
      }
      if (this._disposed || token !== this._loadToken) return;
    }

    // An SVG decodes as an image only with its MIME type, which a file may lack
    const blob = svgText !== null ? new Blob([svgText], { type: 'image/svg+xml' }) : file;
    const url = URL.createObjectURL(blob);
    const p = this.glCanvas._pInst;
    p.loadImage(url, (img) => {
      URL.revokeObjectURL(url);
      if (this._disposed || token !== this._loadToken) return;
      this.img = img;
      this.hasAlpha = this._hasAlpha(img);

      // Set width/height params to the image's native dimensions
      this.params.width.value = img.width;
      this.params.height.value = img.height;

      // An SVG's shapes, placed as in the image just decoded; none for any other file
      this.svgShapes = [];
      if (svgText !== null) {
        try {
          this.svgShapes = readSVGShapes(svgText, img.width, img.height);
        } catch (e) {
          console.error(`Could not read the shapes of ${file.name}`, e);
        }
      }
      this._piecesKey = '';

      if (!this.pg) {
        this.pg = p.createGraphics(this.glCanvas.width, this.glCanvas.height);
      }
      this.imgReady = true;
    }, () => URL.revokeObjectURL(url));
  }

  // Whether any pixel of the image is less than fully opaque. Only such an
  // image is drawn over a clear buffer; an opaque one keeps its black surround
  _hasAlpha(img) {
    img.loadPixels();
    const px = img.pixels;
    for (let i = 3; i < px.length; i += 4) {
      if (px[i] < 255) return true;
    }
    return false;
  }

  process(graph, glCanvas) {
    const now = performance.now() / 1000;
    const dt = Math.min(Math.max(now - this.lastTime, 0), MAX_DT);
    this.lastTime = now;

    const fw = glCanvas.width;
    const fh = glCanvas.height;
    const w = this.params.width.value;
    const h = this.params.height.value;

    if (this.imgReady && this.img && this.pg) {
      // Redraw the image into pg at the user-specified dimensions, centered,
      // over black, or over transparency when the image has an alpha channel
      if (this.hasAlpha) this.pg.clear();
      else this.pg.background(0);
      this.pg.image(this.img,
        (this.pg.width - w) / 2, (this.pg.height - h) / 2,
        w, h);

      this.outputFBO.begin();
      glCanvas.clear();
      glCanvas.shader(this.shader);
      this.shader.setUniform('tex0', this.pg);
      this.renderQuad();
      this.outputFBO.end();
    }

    // The SVG's shapes as one loop of XY audio on the X and Y outputs. With no
    // SVG in, the loop is all blank, so the beam rests unlit in the middle.
    this._placeShapes(fw, fh, w, h);
    this.xy.publish(this, this.pieces, fw, fh, dt, this.params.loopHz.value);
  }

  // The shapes where the image is drawn in an fw x fh frame, as pieces for
  // X and Y, made again only when the size, placement or Color changes
  _placeShapes(fw, fh, w, h) {
    // rounded, as the drop-down rounds a cable's value
    const blackAsWhite = Math.round(this.params.color.value) === BLACK_AS_WHITE;
    const key = `${fw}x${fh} ${w}x${h} ${blackAsWhite}`;
    if (key === this._piecesKey) return;
    this._piecesKey = key;
    this.pieces = [];
    if (!this.img || this.svgShapes.length === 0 || !(this.img.width > 0 && this.img.height > 0)) return;
    const sx = w / this.img.width, sy = h / this.img.height;
    const ox = (fw - w) / 2, oy = (fh - h) / 2;
    for (const shape of this.svgShapes) {
      const pts = shape.points.map((pt) => ({ x: ox + pt.x * sx, y: oy + pt.y * sy }));
      const c = shape.color;
      const color = blackAsWhite && c && c[0] === 0 && c[1] === 0 && c[2] === 0 ? null : c;
      for (const piece of polylinePieces(pts, color, fw, fh)) this.pieces.push(piece);
    }
  }

  // The image is drawn centred in a buffer of the frame's size
  frameResized(w, h) {
    if (this.pg) this.pg.resizeCanvas(w, h, true);
  }

  dispose() {
    this._disposed = true;
    this._loadToken++;
    if (this.pg) this.pg.remove();
    if (this.fileInput) this.fileInput.remove();
    super.dispose();
  }
}

registerModule('Image', ImageModule);
