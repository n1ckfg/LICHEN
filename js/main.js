import { ProcessingPipeline } from './pipeline.js';
import { NodeGraphUI } from './ui.js';
import { DEFAULT_FRAME_WIDTH, DEFAULT_FRAME_HEIGHT } from './frame.js';
// - - - SOURCES - - -
import './modules/CameraModule.js';
import './modules/CloudyModule.js';
import './modules/CoilsModule.js';
import './modules/CrystallineModule.js';
import './modules/InkDropsModule.js';
import './modules/LetterFormsModule.js';
import './modules/GridGuysModule.js';
import './modules/ImageModule.js';
import './modules/MeshModule.js';
import './modules/OscillatorModule.js';
import './modules/ProtozoaModule.js';
import './modules/SpiralGalaxyModule.js';
import './modules/SwarmModule.js';
import './modules/VideoModule.js';
import './modules/WhitneyModule.js';
// - - - CORE - - -
import './modules/AdderMultiplierModule.js';
import './modules/ColorEncoderModule.js';
import './modules/ComparatorModule.js';
import './modules/DifferentiatorModule.js';
import './modules/FunctionGeneratorModule.js';
import './modules/SyncGeneratorModule.js';
import './modules/ValueScramblerModule.js';
// - - - EFFECTS - - -
import './modules/BooleanLogicModule.js';
import './modules/BufferSmearModule.js';
import './modules/DeeSeventySixModule.js';
import './modules/DisplacerModule.js';
import './modules/DelayModule.js';
import './modules/CyberlaceModule.js';
import './modules/ESP32Module.js';
import './modules/InkMarkersModule.js';
import './modules/WetPaintModule.js';
import './modules/NTSCModule.js';
import './modules/FilmGrainModule.js';
import './modules/GameBoyModule.js';
import './modules/GlitchModule.js';
import './modules/HSFlowModule.js';
import './modules/HyperCardModule.js';
import './modules/LuminanceDelayModule.js';
import './modules/MaelstromModule.js';
import './modules/PixelVisionModule.js';
import './modules/RuttEtraModule.js';
import './modules/SlitscanModule.js';
import './modules/SlowscanJamModule.js';
import './modules/SpatialSliceModule.js';
import './modules/TimeTunnelModule.js';
import './modules/TVLinesModule.js';
import './modules/UnrealBloomModule.js';
import './modules/VHSCModule.js';
import './modules/VideoToastingModule.js';
// - - - CANON - - -
import './modules/ConwayModule.js';
import './modules/GRASSModule.js';
import './modules/LatkModule.js';
import './modules/TwoscilloscopeModule.js';
import './modules/YellowtailModule.js';
// - - - UTILITY - - -
import './modules/BlurModule.js';
import './modules/BrcosaModule.js';
import './modules/ChannelModule.js';
import './modules/ChromaKeyModule.js';
import './modules/CropModule.js';
import './modules/DitherModule.js';
import './modules/EdgesModule.js';
import './modules/InpainterModule.js';
import './modules/LevelsModule.js';
import './modules/LUTModule.js';
import './modules/MappingModule.js';
import './modules/MatteModule.js';
import './modules/MosaicModule.js';
import './modules/OpticalFlowModule.js';
import './modules/ResampleModule.js';
import './modules/RestoreModule.js';
import './modules/ScreenBlendModule.js';
import './modules/SharpenModule.js';
import './modules/NoiseReduceModule.js';
import './modules/TransformModule.js';
import './modules/VideoMixerModule.js';
// - - - CONTROL - - -
import './modules/CalculatorModule.js';
import './modules/ColorModule.js';
import './modules/ConstantModule.js';
import './modules/RandomModule.js';
import './modules/RemapModule.js';
import './modules/SkeletonModule.js';
// - - - IMG2IMG - - -
import './modules/DepthAnythingModule.js';
import './modules/InfrDrawingsModule.js';
import './modules/Pix2PixModule.js';
// - - - FORMATS - - -
import './modules/NAPLPSModule.js';
import './modules/PanoramaModule.js';
import './modules/QTVRModule.js';
import './modules/VRMLModule.js';
// - - - OUTPUT - - -
import './modules/MonitorModule.js';

let pipeline, ui, glCanvas;

/**
 * Parse and validate a shareable URL hash.
 * Returns { success: true, data } or { success: false, error }.
 */
function parseShareableURL() {
  const hash = window.location.hash;
  if (!hash || hash.length <= 1) {
    return { success: false, error: 'No hash in URL' };
  }

  const encoded = hash.slice(1); // Remove leading #
  if (!encoded) {
    return { success: false, error: 'Empty hash' };
  }

  try {
    const jsonStr = decodeURIComponent(escape(atob(encoded)));
    const data = JSON.parse(jsonStr);

    // Validate basic structure
    if (!data || typeof data !== 'object') {
      return { success: false, error: 'Invalid patch data: not an object' };
    }
    if (!Array.isArray(data.nodes)) {
      return { success: false, error: 'Invalid patch data: missing nodes array' };
    }
    if (!Array.isArray(data.connections)) {
      return { success: false, error: 'Invalid patch data: missing connections array' };
    }

    return { success: true, data };
  } catch (e) {
    return { success: false, error: 'Failed to decode URL: ' + e.message };
  }
}

const sketch = (p) => {
  p.setup = () => {
    const canvas = p.createCanvas(p.windowWidth, p.windowHeight);
    canvas.elt.addEventListener('contextmenu', (e) => e.preventDefault());

    // The frame every module renders at; a patch's Monitors resize it (see Frame Size in ARCHITECTURE.md)
    glCanvas = p.createGraphics(DEFAULT_FRAME_WIDTH, DEFAULT_FRAME_HEIGHT, p.WEBGL);
    pipeline = new ProcessingPipeline(glCanvas);
    ui = new NodeGraphUI(pipeline, p);

    // Try to load patch from URL hash
    const urlPatch = parseShareableURL();
    if (urlPatch.success) {
      try {
        ui.fromJSON(urlPatch.data);
        // Clear the hash after successful load to avoid reloading on refresh
        history.replaceState(null, '', window.location.pathname);
      } catch (e) {
        console.error('Failed to load patch from URL:', e);
        // Continue with empty patch - don't block normal operation
      }
    } else if (window.location.hash.length > 1) {
      // Only log error if there was actually a hash (not just empty or missing)
      console.error('Failed to parse URL patch:', urlPatch.error);
    }
  };

  p.draw = () => {
    // Transparent, so the page's dithered desktop pattern (css/style.css) shows through
    p.clear();
    pipeline.processFrame();
    ui.draw();
  };

  p.mousePressed = (e) => {
    ui.mousePressed(p.mouseX, p.mouseY, p.mouseButton, e);
  };

  p.mouseDragged = (e) => {
    ui.mouseDragged(p.mouseX, p.mouseY, e);
  };

  p.mouseReleased = (e) => {
    ui.mouseReleased(p.mouseX, p.mouseY);
  };

  p.doubleClicked = (e) => {
    ui.mouseDoubleClicked(p.mouseX, p.mouseY);
  };

  p.mouseWheel = (e) => {
    // Let menu scroll naturally when mouse is over it
    const palette = document.getElementById('module-palette');
    if (palette && palette.matches(':hover')) {
      return true; // Allow default scroll behavior
    }
    ui.mouseWheel(e.delta);
    return false;
  };

  p.windowResized = () => {
    p.resizeCanvas(p.windowWidth, p.windowHeight);
  };

  p.keyPressed = () => {
    // When a GRASS, Conway, InkDrops, InkMarkers, WetPaint, Panorama, Twoscilloscope, ChromaKey or Mapping module is fullscreened it owns all keyboard input
    if (ui.fullscreenMonitor !== null) {
      const fsmod = pipeline.graph.nodes.get(ui.fullscreenMonitor);
      if (fsmod && fsmod.type === 'GRASS') {
        // ESC while editor is open saves the macro (editor handles it); stay fullscreen
        // ESC otherwise exits fullscreen, and running macros carry on (the
        // node's Stop button breaks them)
        if ((p.keyCode === 27) && !fsmod.editor.active) {
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'Conway') {
        // ESC exits fullscreen
        if (p.key === 'Escape') {
          fsmod.hideFullscreenUI();
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'Yellowtail') {
        if (p.key === 'Escape') {
          fsmod.hideFullscreenUI();
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && (fsmod.type === 'InkMarkers' || fsmod.type === 'WetPaint')) {
        // ESC exits fullscreen and hides the toolbar; the rest are the sketch's keys
        if (p.key === 'Escape') {
          fsmod.hideFullscreenUI();
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'Mapping') {
        // ESC exits fullscreen; Delete and Backspace remove the selected points or mask,
        // or on the output side put output points back on their input points
        if (p.key === 'Escape') {
          fsmod.hideFullscreenUI();
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'ChromaKey') {
        // ESC exits fullscreen and hides the eyedropper toolbar
        if (p.key === 'Escape') {
          fsmod.hideFullscreenUI();
          ui.fullscreenMonitor = null;
        }
        return false;
      }
      if (fsmod && fsmod.type === 'InkDrops') {
        // ESC exits fullscreen; C clears the sheet back to bare paper
        if (p.key === 'Escape') {
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'Panorama') {
        // ESC exits fullscreen; W, A, S, D, Q and E move the viewpoint while held
        if (p.key === 'Escape') {
          fsmod.releaseKeys();
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      if (fsmod && fsmod.type === 'Twoscilloscope') {
        // ESC exits fullscreen; the rest are the example's keys
        if (p.key === 'Escape') {
          ui.fullscreenMonitor = null;
        } else {
          fsmod.handleKey(p.key, p.keyCode, p);
        }
        return false;
      }
      // Other fullscreen modules: ESC exits and stops recording
      if (p.key === 'Escape') {
        if (fsmod && fsmod.isRecording && fsmod.isRecording()) {
          fsmod.stopRecording();
        }
        ui.fullscreenMonitor = null;
        return false;
      }
      return false;
    }
    if (p.key === 'Delete' || p.key === 'Backspace') {
      if (ui.selectedNodes.size > 0) {
        for (const id of [...ui.selectedNodes]) {
          ui._deleteNode(id);
        }
        return false;
      }
    }
    if (p.key === 'a' && (p.keyIsDown(p.CONTROL) || p.keyIsDown(91))) {
      ui.selectAll();
      return false;
    }
    if (p.key === 's' && (p.keyIsDown(p.CONTROL) || p.keyIsDown(91))) {
      const data = ui.toJSON();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.download = `lichen-patch_${timestamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      return false;
    }
    if (p.key === 'o' && (p.keyIsDown(p.CONTROL) || p.keyIsDown(91))) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json';
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const data = JSON.parse(ev.target.result);
          ui.fromJSON(data);
        };
        reader.readAsText(file);
      };
      input.click();
      return false;
    }
  };

  // A fullscreen Panorama moves only while its keys are held
  p.keyReleased = () => {
    if (ui.fullscreenMonitor === null) return;
    const fsmod = pipeline.graph.nodes.get(ui.fullscreenMonitor);
    if (fsmod && fsmod.type === 'Panorama') fsmod.handleKeyUp(p.key);
  };
};

new p5(sketch);
