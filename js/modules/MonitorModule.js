import { Module } from './Module.js';
import { registerModule } from '../moduleRegistry.js';
import { DEFAULT_FRAME_WIDTH, DEFAULT_FRAME_HEIGHT, letterbox } from '../frame.js';

function isChromium() {
  const ua = navigator.userAgent;
  return /Chrome\//.test(ua) && !/Edg\//.test(ua) || /Chromium\//.test(ua);
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export class MonitorModule extends Module {
  static uid = 'b1f08cff';

  constructor(glCanvas, id) {
    super('Monitor', glCanvas, id);
    this.inputs = [{ id: '7ae7', name: 'in', type: 'video' }];
    this.displayTexture = null;
    this.isFullscreen = false;
    this._extWindow = null;
    this._extCanvas = null;
    this.lastFpsTime = performance.now();
    this.frameCount = 0;
    this.fps = 0;

    // Recording state
    this._recorder = null;
    this._recordingChunks = [];
    this._recordingMimeType = null;
    this._recordingCanvas = null; // Offscreen canvas for single-monitor recording

    this.params = {
      // The frame every module renders at, which all of a patch's Monitors
      // share (ProcessingPipeline._syncFrameSize)
      bufferWidth: {
        id: '45ca', value: DEFAULT_FRAME_WIDTH,
        min: 64,
        max: 3840,
        step: 8,
        label: 'Buffer Width'
      },
      bufferHeight: {
        id: '9593', value: DEFAULT_FRAME_HEIGHT,
        min: 48,
        max: 2160,
        step: 8,
        label: 'Buffer Height'
      },
      // Recording params
      width: {
        id: 'c3ae', value: 1440,
        min: 160,
        max: 3840,
        step: 160,
        label: 'Width'
      },
      height: {
        id: '7fda', value: 1080,
        min: 120,
        max: 2160,
        step: 120,
        label: 'Height'
      },
      bitrate: {
        id: '4786', value: 20,
        min: 5,
        max: 80,
        step: 5,
        label: 'Bitrate (M)'
      }
    };
    // A patch saved before Buffer Width and Height existed loads them as
    // declared, at the default size, which is how it ran (see graph.fromJSON)
    this.declared = Object.fromEntries(Object.entries(this.params).map(([k, p]) => [k, p.value]));
    // A Monitor placed in a patch takes up the frame size the patch has
    this.params.bufferWidth.value = glCanvas.width;
    this.params.bufferHeight.value = glCanvas.height;
  }

  process(graph, glCanvas) {
    const inputFBO = this.getInput(graph, 0);
    this.displayTexture = inputFBO;

    // Calculate FPS
    const now = performance.now();
    this.frameCount++;
    if (now - this.lastFpsTime >= 1000) {
      this.fps = Math.round((this.frameCount * 1000) / (now - this.lastFpsTime));
      this.frameCount = 0;
      this.lastFpsTime = now;
    }
  }

  toggleFullscreen() {
    this.isFullscreen = !this.isFullscreen;
  }

  /**
   * Attempt to open a fullscreen window on a second screen.
   * Returns true if the second-screen window was opened, false otherwise.
   */
  async trySecondScreenFullscreen(glCanvas) {
    if (!isChromium() || !('getScreenDetails' in window)) return false;

    let screenDetails;
    try {
      screenDetails = await window.getScreenDetails();
    } catch {
      return false;
    }

    const currentScreen = screenDetails.currentScreen;
    const otherScreen = screenDetails.screens.find(s => s !== currentScreen);
    if (!otherScreen) return false;

    this._openExtWindow(otherScreen, glCanvas);
    return true;
  }

  _openExtWindow(targetScreen, glCanvas) {
    // Close any existing external window
    this.closeExtWindow();

    const w = targetScreen.availWidth;
    const h = targetScreen.availHeight;
    const left = targetScreen.availLeft;
    const top = targetScreen.availTop;

    const extWin = window.open(
      '',
      '_blank',
      `left=${left},top=${top},width=${w},height=${h}`
    );
    if (!extWin) return;

    this._extWindow = extWin;

    extWin.document.title = 'LICHEN Monitor';
    extWin.document.body.style.cssText = 'margin:0;padding:0;background:#000;overflow:hidden;';
    // The canvas sits in a stage, which is what goes fullscreen. (Chrome
    // refuses the page's root element here, but not an element in it.)
    const stage = extWin.document.createElement('div');
    stage.style.cssText = 'width:100vw;height:100vh;background:#000;';
    extWin.document.body.appendChild(stage);
    this._extStage = stage;
    this._extCanvas = this._newExtCanvas(extWin);

    // This first request is refused, since the click that opened the window
    // was in the main one, so the window's own first click or key asks again
    const goFullscreen = () => {
      if (!extWin.document.fullscreenElement) stage.requestFullscreen({ screen: targetScreen }).catch(() => {});
    };
    goFullscreen();
    extWin.addEventListener('pointerdown', goFullscreen);

    // Close on ESC (closeExtWindow handles stopping recording)
    extWin.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeExtWindow();
      else goFullscreen();
    });

    // Detect if user closes the popup
    extWin.addEventListener('beforeunload', () => {
      if (this.isRecording()) {
        this.stopRecording();
      }
      this._extWindow = null;
      this._extCanvas = null;
      this._extStage = null;
    });
  }

  // A canvas for the second-screen window, at the recording's Width x Height
  _newExtCanvas(extWin) {
    const canvas = extWin.document.createElement('canvas');
    canvas.width = this.params.width.value;
    canvas.height = this.params.height.value;
    canvas.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;';
    this._extStage.appendChild(canvas);
    return canvas;
  }

  // srcCanvas holds the picture at full size (NodeGraphUI._fullSize)
  _blitToExtWindow(srcCanvas) {
    if (!this._extWindow || this._extWindow.closed || !this._extCanvas || !this.displayTexture) return;

    const canvas = this._extCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Letterbox: keep the frame's shape
    const { dx, dy, dw, dh } = letterbox(this.glCanvas.width, this.glCanvas.height, canvas.width, canvas.height);

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(srcCanvas, dx, dy, dw, dh);
  }

  // srcCanvas holds the picture at full size (NodeGraphUI._fullSize)
  _blitToRecordingCanvas(srcCanvas) {
    if (!this._recordingCanvas || !this.displayTexture) return;

    const canvas = this._recordingCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Draw to fill 1440x1080 (same 4:3 aspect as source)
    ctx.drawImage(srcCanvas, 0, 0, canvas.width, canvas.height);
  }

  /**
   * Save the picture as a PNG at Width x Height, stretched as the recording is.
   * @param {HTMLCanvasElement} srcCanvas - the picture at full size (NodeGraphUI._fullSize)
   */
  saveScreenshot(srcCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = this.params.width.value;
    canvas.height = this.params.height.value;
    canvas.getContext('2d').drawImage(srcCanvas, 0, 0, canvas.width, canvas.height);
    const filename = `lichen-screenshot-${timestamp()}.png`;
    canvas.toBlob((blob) => {
      if (!blob) {
        console.error('Screenshot failed');
        return;
      }
      downloadBlob(blob, filename);
      console.log(`Downloaded: ${filename}`);
    }, 'image/png');
  }

  closeExtWindow() {
    if (this.isRecording()) {
      this.stopRecording();
    }
    if (this._extWindow && !this._extWindow.closed) {
      this._extWindow.close();
    }
    this._extWindow = null;
    this._extCanvas = null;
    this._extStage = null;
  }

  hasExtWindow() {
    return this._extWindow !== null && !this._extWindow.closed;
  }

  /**
   * Start recording the monitor output to video.
   * @param {Object} glCanvas - The p5 WebGL canvas (used when no external window)
   * @param {number} fps - Frame rate for recording (default 30)
   * @returns {boolean} True if recording started successfully
   */
  startRecording(glCanvas, fps = 30) {
    if (this._recorder && this._recorder.state === 'recording') {
      console.warn('Already recording');
      return false;
    }

    // Determine which canvas to capture from
    let canvas = this._extCanvas;
    if (!canvas) {
      // Create offscreen recording canvas for single-monitor mode
      this._recordingCanvas = document.createElement('canvas');
      this._recordingCanvas.width = this.params.width.value;
      this._recordingCanvas.height = this.params.height.value;
      canvas = this._recordingCanvas;
    }
    if (!canvas) {
      console.error('No canvas available for recording');
      return false;
    }

    // Get the media stream from the canvas
    const stream = canvas.captureStream(fps);

    // Determine best available MIME type (prefer MP4, fallback to WebM)
    const mimeTypes = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];

    let selectedMimeType = null;
    for (const mimeType of mimeTypes) {
      if (MediaRecorder.isTypeSupported(mimeType)) {
        selectedMimeType = mimeType;
        break;
      }
    }

    if (!selectedMimeType) {
      console.error('No supported video MIME type found');
      return false;
    }

    this._recordingMimeType = selectedMimeType;
    this._recordingChunks = [];

    // Get bitrate from params (allow any value set via direct input)
    const bitrate = this.params.bitrate.value * 1000000;//Math.max(100000, Math.round(this.params.bitrate.value));

    try {
      this._recorder = new MediaRecorder(stream, {
        mimeType: selectedMimeType,
        videoBitsPerSecond: bitrate
      });
    } catch (e) {
      console.error('Failed to create MediaRecorder:', e);
      return false;
    }

    this._recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this._recordingChunks.push(e.data);
      }
    };

    this._recorder.onstop = () => {
      this._downloadRecording();
    };

    this._recorder.onerror = (e) => {
      console.error('MediaRecorder error:', e);
      this._recorder = null;
    };

    this._recorder.start(1000); // Collect data every second
    console.log(`Recording started (${selectedMimeType}, ${(bitrate / 1000000).toFixed(2)} Mbps)`);
    return true;
  }

  /**
   * Stop recording and trigger download.
   */
  stopRecording() {
    if (!this._recorder || this._recorder.state !== 'recording') {
      console.warn('Not currently recording');
      return;
    }
    this._recorder.stop();
    console.log('Recording stopped');
  }

  /**
   * Check if currently recording.
   * @returns {boolean}
   */
  isRecording() {
    return this._recorder && this._recorder.state === 'recording';
  }

  /**
   * Download the recorded video.
   * @private
   */
  _downloadRecording() {
    if (this._recordingChunks.length === 0) {
      console.warn('No recording data to download');
      return;
    }

    const blob = new Blob(this._recordingChunks, { type: this._recordingMimeType });
    const extension = this._recordingMimeType.includes('mp4') ? 'mp4' : 'webm';
    const filename = `lichen-recording-${timestamp()}.${extension}`;
    downloadBlob(blob, filename);

    // Clean up
    this._recordingChunks = [];
    this._recorder = null;
    this._recordingCanvas = null;
    console.log(`Downloaded: ${filename}`);
  }

  dispose() {
    if (this.isRecording()) {
      this._recorder.stop();
      this._recorder = null;
      this._recordingChunks = [];
      this._recordingCanvas = null;
    }
    this.closeExtWindow();
    this.displayTexture = null;
    super.dispose();
  }
}

registerModule('Monitor', MonitorModule);
