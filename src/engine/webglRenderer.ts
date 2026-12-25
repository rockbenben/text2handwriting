import type { HandwritingConfig, PageLayout, PaperConfig, PenType } from './types';
import { GlyphAtlas } from './glyphAtlas';
import { drawShapedLinesToContext, renderPageSparseOverlays, renderPaperBackground } from './paper';

const PEN_TYPE_INDEX: Record<PenType, number> = {
  gel: 0,
  fountain: 1,
  pencil: 2,
  ballpoint: 3,
};

const INSTANCE_FLOATS = 14;
const INSTANCE_STRIDE = INSTANCE_FLOATS * 4;

const VS_FULLSCREEN = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos[4] = vec2[4](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
  vec2 p = pos[gl_VertexID];
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FS_COPY = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vUv);
}`;

const VS_GLYPH = `#version 300 es
layout(location = 0) in vec4 aPosSize;   // x, y, fontSize, strokeWidth
layout(location = 1) in vec4 aUvRect;    // u0, v0, uw, vh
layout(location = 2) in vec4 aDeform;    // rotation, scaleX, scaleY, skewX
layout(location = 3) in vec2 aMeta;      // opacity, cellScale (fontSize / atlasBaseFontSize)

uniform vec2 uPageSize;
uniform vec3 uCellMetrics; // cellLogicalSize, originX, originY

out vec2 vUv;
out float vOpacity;
out float vStroke;

void main() {
  vec2 quad[4] = vec2[4](vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(1.0, 1.0));
  vec2 q = quad[gl_VertexID];

  float ratio = aMeta.y;
  vec2 local = (q * uCellMetrics.x - uCellMetrics.yz) * ratio;

  // Optical-center glyph deformation (matches paper.ts halfW = 0.48*fs, halfH = 0.38*fs)
  vec2 anchor = vec2(aPosSize.z * 0.48, -aPosSize.z * 0.38);
  vec2 rel = local - anchor;
  vec2 deformed = vec2(rel.x * aDeform.y + rel.y * aDeform.w, rel.y * aDeform.z) + anchor;

  float c = cos(aDeform.x);
  float s = sin(aDeform.x);
  vec2 rotated = vec2(deformed.x * c - deformed.y * s, deformed.x * s + deformed.y * c);

  vec2 world = aPosSize.xy + rotated;
  vec2 clip = (world / uPageSize) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);

  vUv = aUvRect.xy + q * aUvRect.zw;
  vOpacity = aMeta.x;
  vStroke = aPosSize.w;
}`;

const FS_GLYPH = `#version 300 es
precision mediump float;
uniform sampler2D uAtlas;
uniform vec2 uAtlasTexel;
uniform vec3 uInkColor;
uniform int uPenType;
uniform float uInkBleed;

in vec2 vUv;
in float vOpacity;
in float vStroke;

out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float a0 = texture(uAtlas, vUv).a;
  float alpha = a0;
  vec3 col = uInkColor;

  if (uPenType == 2) {
    // Pencil: matte graphite with deterministic paper-tooth grain and zero ink bleed
    float aOff = texture(uAtlas, vUv - vec2(0.25, 0.20) * uAtlasTexel).a;
    float grain = 0.84 + 0.16 * hash12(floor(gl_FragCoord.xy));
    alpha = clamp(a0 * 0.88 * grain + aOff * 0.22, 0.0, 1.0) * vOpacity;
  } else {
    float bleedScale = uPenType == 1 ? 1.15 : (uPenType == 3 ? 0.25 : 1.0);
    float radius = max(0.0, vStroke * 0.65 + uInkBleed * 0.75 * bleedScale);
    if (radius > 0.08) {
      vec2 d = uAtlasTexel * min(2.2, radius * 1.1);
      float halo = 0.25 * (
        texture(uAtlas, vUv + vec2(d.x, 0.0)).a +
        texture(uAtlas, vUv - vec2(d.x, 0.0)).a +
        texture(uAtlas, vUv + vec2(0.0, d.y)).a +
        texture(uAtlas, vUv - vec2(0.0, d.y)).a
      );
      if (uPenType == 1) {
        alpha = clamp(a0 * 0.86 + halo * 0.42 + pow(a0, 2.0) * 0.28, 0.0, 1.0) * vOpacity;
      } else if (uPenType == 3) {
        alpha = clamp(a0 * 0.94 + halo * 0.12, 0.0, 1.0) * vOpacity;
      } else {
        alpha = clamp(a0 + halo * (0.28 * clamp(uInkBleed + 0.2, 0.0, 1.0)), 0.0, 1.0) * vOpacity;
      }
    } else {
      alpha = a0 * (uPenType == 3 ? 0.94 : 1.0) * vOpacity;
    }
  }

  if (alpha < 0.004) discard;
  outColor = vec4(col, alpha);
}`;

const FS_OVERLAY = `#version 300 es
precision mediump float;
uniform sampler2D uOverlay;
uniform float uPhotoSheen;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 ov = texture(uOverlay, vUv);
  if (uPhotoSheen > 0.0) {
    float outA = uPhotoSheen + ov.a * (1.0 - uPhotoSheen);
    vec3 outRgb = outA > 0.0001
      ? (vec3(uPhotoSheen) + ov.rgb * ov.a * (1.0 - uPhotoSheen)) / outA
      : vec3(1.0);
    outColor = vec4(outRgb, outA);
  } else {
    outColor = ov;
  }
}`;

function parseHexColor(cssColor: string): [number, number, number] {
  const s = cssColor.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16) / 255,
        parseInt(hex[1] + hex[1], 16) / 255,
        parseInt(hex[2] + hex[2], 16) / 255,
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
      ];
    }
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return [30 / 255, 41 / 255, 59 / 255];
}

function paperTextureKey(paper: PaperConfig, scale: number, customImage?: HTMLImageElement | null): string {
  return [
    paper.type, paper.width, paper.height, scale,
    paper.marginTop, paper.marginBottom, paper.marginLeft, paper.marginRight,
    paper.lineSpacing, paper.gridCols ?? '', paper.gridRows ?? '',
    paper.showLineGuide === false ? 0 : 1, paper.lineColor ?? '',
    paper.showMarginLine === false ? 0 : 1, paper.marginLineColor ?? '',
    paper.paperTexture ?? 'clean', paper.shadowIntensity ?? 0.25, paper.vignette ? 1 : 0,
    customImage && customImage.complete && customImage.naturalWidth > 0 ? customImage.src.length : 0,
    customImage?.naturalWidth ?? 0, customImage?.naturalHeight ?? 0,
    paper.bgOpacity ?? 1, paper.bgBrightness ?? 1, paper.bgContrast ?? 1, paper.bgFit ?? 'cover',
  ].join('|');
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown error';
    gl.deleteShader(shader);
    throw new Error(`WebGL shader compile failed: ${log}`);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown error';
    gl.deleteProgram(prog);
    throw new Error(`WebGL program link failed: ${log}`);
  }
  return prog;
}

function createTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create WebGL texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/**
 * Offscreen hardware-accelerated WebGL2 instanced renderer.
 * Renders into a private offscreen WebGL2 canvas (~1ms on GPU) and blits into the
 * visible 2D preview canvas so `.getContext('2d')`, `getImageData`, and Arabic native
 * 2D shaping remain 100% compatible.
 */
export class WebGLPageRenderer {
  private readonly glCanvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly atlas: GlyphAtlas;
  private readonly paperCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;

  private readonly progCopy: WebGLProgram;
  private readonly progGlyph: WebGLProgram;
  private readonly progOverlay: WebGLProgram;

  private readonly texPaper: WebGLTexture;
  private readonly texAtlas: WebGLTexture;
  private readonly texOverlay: WebGLTexture;

  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly glyphVao: WebGLVertexArrayObject;
  private readonly instanceBuf: WebGLBuffer;
  private instanceData: Float32Array;
  private instanceCapacity = 0;

  private lastPaperKey = '';
  private lastAtlasVersion = -1;
  private lastOverlayPage: PageLayout | null = null;
  private lastOverlayKey = '';
  private lastHasOverlay = false;
  private lastFramePage: PageLayout | null = null;
  private lastFrameKey = '';
  private disposed = false;

  private readonly uGlyphPageSize: WebGLUniformLocation | null;
  private readonly uGlyphCellMetrics: WebGLUniformLocation | null;
  private readonly uGlyphAtlasTexel: WebGLUniformLocation | null;
  private readonly uGlyphInkColor: WebGLUniformLocation | null;
  private readonly uGlyphPenType: WebGLUniformLocation | null;
  private readonly uGlyphInkBleed: WebGLUniformLocation | null;
  private readonly uOverlayPhotoSheen: WebGLUniformLocation | null;

  private constructor(glCanvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.glCanvas = glCanvas;
    this.gl = gl;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.atlas = new GlyphAtlas(maxTex);
    this.paperCanvas = document.createElement('canvas');
    this.overlayCanvas = document.createElement('canvas');

    this.progCopy = linkProgram(gl, VS_FULLSCREEN, FS_COPY);
    this.progGlyph = linkProgram(gl, VS_GLYPH, FS_GLYPH);
    this.progOverlay = linkProgram(gl, VS_FULLSCREEN, FS_OVERLAY);

    this.texPaper = createTexture(gl);
    this.texAtlas = createTexture(gl);
    this.texOverlay = createTexture(gl);

    const emptyVao = gl.createVertexArray();
    const glyphVao = gl.createVertexArray();
    const instanceBuf = gl.createBuffer();
    if (!emptyVao || !glyphVao || !instanceBuf) {
      throw new Error('Failed to allocate WebGL2 buffers');
    }
    this.emptyVao = emptyVao;
    this.glyphVao = glyphVao;
    this.instanceBuf = instanceBuf;

    this.instanceData = new Float32Array(1024 * INSTANCE_FLOATS);
    this.instanceCapacity = 1024;

    gl.bindVertexArray(this.glyphVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INSTANCE_STRIDE, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, INSTANCE_STRIDE, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, INSTANCE_STRIDE, 32);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, INSTANCE_STRIDE, 48);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    this.uGlyphPageSize = gl.getUniformLocation(this.progGlyph, 'uPageSize');
    this.uGlyphCellMetrics = gl.getUniformLocation(this.progGlyph, 'uCellMetrics');
    this.uGlyphAtlasTexel = gl.getUniformLocation(this.progGlyph, 'uAtlasTexel');
    this.uGlyphInkColor = gl.getUniformLocation(this.progGlyph, 'uInkColor');
    this.uGlyphPenType = gl.getUniformLocation(this.progGlyph, 'uPenType');
    this.uGlyphInkBleed = gl.getUniformLocation(this.progGlyph, 'uInkBleed');
    this.uOverlayPhotoSheen = gl.getUniformLocation(this.progOverlay, 'uPhotoSheen');
  }

  /** Creates an offscreen hardware-accelerated WebGL2 renderer; returns null on software GPUs or unsupported hosts. */
  static create(): WebGLPageRenderer | null {
    if (typeof document === 'undefined') return null;
    try {
      const glCanvas = document.createElement('canvas');
      const gl = glCanvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: true,
      });
      if (!gl) return null;
      // Explicitly reject CPU software WebGL rasterizers (e.g. SwiftShader Vulkan in headless Chromium),
      // where software-emulated 2400x3394 shaders + readback are slower than native Canvas 2D.
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererName = String(
        dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      );
      if (/swiftshader|subzero|llvmpipe|softpipe|software|basic render driver/i.test(rendererName)) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return null;
      }
      return new WebGLPageRenderer(glCanvas, gl);
    } catch {
      return null;
    }
  }

  isContextLost(): boolean {
    return this.disposed || this.gl.isContextLost();
  }

  invalidateFonts(): void {
    this.atlas.invalidate();
    this.lastAtlasVersion = -1;
    this.lastOverlayKey = '';
    this.lastFrameKey = '';
  }

  /**
   * Renders the page on the offscreen WebGL2 surface and blits it into `targetCanvas` (2D).
   */
  renderToCanvas2D(
    targetCanvas: HTMLCanvasElement,
    pageLayout: PageLayout,
    paper: PaperConfig,
    config: HandwritingConfig,
    scale: number,
    customImage?: HTMLImageElement | null,
    showMarginGuides = false,
  ): boolean {
    if (this.isContextLost()) return false;
    const targetCtx = targetCanvas.getContext('2d');
    if (!targetCtx) return false;

    const targetW = Math.round(paper.width * scale);
    const targetH = Math.round(paper.height * scale);
    if (targetCanvas.width !== targetW || targetCanvas.height !== targetH) {
      targetCanvas.width = targetW;
      targetCanvas.height = targetH;
    }

    const pKey = paperTextureKey(paper, scale, customImage);
    const frameKey = `${pKey}|${config.fontFamily}|${config.fontSize}|${config.inkColor}|${config.penType ?? 'gel'}|${config.inkBleed ?? 0.35}|${config.scratchOutCorrectionColor ?? ''}|${config.annotationColor ?? ''}|${showMarginGuides ? 1 : 0}`;

    // Skip GPU work completely when pageLayout and all visual/paper params are unchanged
    if (this.lastFramePage !== pageLayout || this.lastFrameKey !== frameKey) {
      this.atlas.configure(config.fontFamily, config.fontSize, scale);
      if (!this.atlas.ensureChars(pageLayout.chars)) return false;
      this.renderOffscreenGL(pageLayout, paper, config, scale, targetW, targetH, pKey, customImage, showMarginGuides);
      this.lastFramePage = pageLayout;
      this.lastFrameKey = frameKey;
    }

    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.clearRect(0, 0, targetW, targetH);
    targetCtx.drawImage(this.glCanvas, 0, 0);

    // Draw Arabic/RTL shaped lines directly on the 2D target canvas for native bidi shaping fidelity
    if (pageLayout.shapedLines && pageLayout.shapedLines.length > 0) {
      targetCtx.save();
      targetCtx.scale(scale, scale);
      drawShapedLinesToContext(targetCtx, pageLayout, config);
      targetCtx.restore();
    }
    return true;
  }

  private renderOffscreenGL(
    pageLayout: PageLayout,
    paper: PaperConfig,
    config: HandwritingConfig,
    scale: number,
    targetW: number,
    targetH: number,
    pKey: string,
    customImage?: HTMLImageElement | null,
    showMarginGuides = false,
  ): void {
    const gl = this.gl;
    if (this.glCanvas.width !== targetW || this.glCanvas.height !== targetH) {
      this.glCanvas.width = targetW;
      this.glCanvas.height = targetH;
    }

    // 1. Update cached paper texture (exact Canvas 2D paper + effects for pixel parity with export)
    if (pKey !== this.lastPaperKey) {
      if (this.paperCanvas.width !== targetW || this.paperCanvas.height !== targetH) {
        this.paperCanvas.width = targetW;
        this.paperCanvas.height = targetH;
      }
      const pCtx = this.paperCanvas.getContext('2d');
      if (pCtx) {
        pCtx.setTransform(1, 0, 0, 1, 0, 0);
        pCtx.clearRect(0, 0, targetW, targetH);
        pCtx.save();
        pCtx.scale(scale, scale);
        renderPaperBackground(pCtx, paper, customImage);
        pCtx.restore();

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texPaper);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.paperCanvas);
        this.lastPaperKey = pKey;
      }
    }

    // 2. Ensure glyph atlas contains all unique characters and upload only dirty rows
    const chars = pageLayout.chars;
    if (this.atlas.version !== this.lastAtlasVersion) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texAtlas);
      if (this.atlas.needsFullUpload || this.lastAtlasVersion === -1) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
      } else if (this.atlas.dirtyMaxY > this.atlas.dirtyMinY) {
        const dirtyH = this.atlas.dirtyMaxY - this.atlas.dirtyMinY;
        const srcCtx = this.atlas.canvas.getContext('2d');
        if (srcCtx) {
          const strip = srcCtx.getImageData(0, this.atlas.dirtyMinY, this.atlas.canvas.width, dirtyH);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.atlas.dirtyMinY, this.atlas.canvas.width, dirtyH, gl.RGBA, gl.UNSIGNED_BYTE, strip.data);
        }
      }
      this.atlas.clearDirty();
      this.lastAtlasVersion = this.atlas.version;
    }

    // 3. Draw paper background texture
    gl.viewport(0, 0, targetW, targetH);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progCopy);
    gl.bindVertexArray(this.emptyVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texPaper);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 4. Pack & draw all glyphs in a single instanced draw call
    if (chars.length > 0) {
      if (chars.length > this.instanceCapacity) {
        this.instanceCapacity = Math.max(chars.length, this.instanceCapacity * 2);
        this.instanceData = new Float32Array(this.instanceCapacity * INSTANCE_FLOATS);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
      }

      const data = this.instanceData;
      const invAw = 1 / this.atlas.canvas.width;
      const invAh = 1 / this.atlas.canvas.height;
      const invBaseFs = 1 / this.atlas.baseFontSize;
      let count = 0;

      for (let i = 0; i < chars.length; i++) {
        const item = chars[i];
        const slot = this.atlas.get(item.char);
        if (!slot) continue;
        const o = count * INSTANCE_FLOATS;
        data[o] = item.x;
        data[o + 1] = item.y;
        data[o + 2] = item.fontSize;
        data[o + 3] = item.strokeWidth;
        data[o + 4] = slot.sx * invAw;
        data[o + 5] = slot.sy * invAh;
        data[o + 6] = slot.cellSize * invAw;
        data[o + 7] = slot.cellSize * invAh;
        data[o + 8] = item.rotation;
        data[o + 9] = item.scaleX ?? 1.0;
        data[o + 10] = item.scaleY ?? 1.0;
        data[o + 11] = item.skewX ?? 0.0;
        data[o + 12] = item.opacity;
        data[o + 13] = item.fontSize * invBaseFs;
        count++;
      }

      if (count > 0) {
        const [r, g, b] = parseHexColor(config.inkColor);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.progGlyph);
        gl.bindVertexArray(this.glyphVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texAtlas);

        gl.uniform2f(this.uGlyphPageSize, paper.width, paper.height);
        gl.uniform3f(
          this.uGlyphCellMetrics,
          this.atlas.cellSize / this.atlas.atlasScale,
          this.atlas.originX,
          this.atlas.originY,
        );
        gl.uniform2f(this.uGlyphAtlasTexel, invAw, invAh);
        gl.uniform3f(this.uGlyphInkColor, r, g, b);
        gl.uniform1i(this.uGlyphPenType, PEN_TYPE_INDEX[config.penType ?? 'gel']);
        gl.uniform1f(this.uGlyphInkBleed, config.inkBleed ?? 0.35);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * INSTANCE_FLOATS));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      }
    }

    // 5. Sparse 2D overlays (scratch-outs, annotations, splatters, margin guides; shapedLines drawn on target 2D)
    const overlayKey = [
      paper.width, paper.height, scale,
      paper.marginLeft, paper.marginRight, paper.marginTop, paper.marginBottom,
      config.fontFamily, config.inkColor, config.penType ?? 'gel', config.inkBleed ?? 0.35,
      config.scratchOutCorrectionColor ?? '', config.annotationColor ?? '',
      showMarginGuides ? 1 : 0,
    ].join('|');

    if (this.lastOverlayPage !== pageLayout || this.lastOverlayKey !== overlayKey) {
      this.lastHasOverlay = renderPageSparseOverlays(
        this.overlayCanvas,
        pageLayout,
        paper,
        config,
        scale,
        showMarginGuides,
        false,
      );
      this.lastOverlayPage = pageLayout;
      this.lastOverlayKey = overlayKey;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texOverlay);
      if (this.lastHasOverlay) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.overlayCanvas);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      }
    }

    const photoSheen = paper.paperTexture === 'photo' ? 0.03 : 0.0;
    if (this.lastHasOverlay || photoSheen > 0) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.progOverlay);
      gl.bindVertexArray(this.emptyVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texOverlay);
      gl.uniform1f(this.uOverlayPhotoSheen, photoSheen);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteTexture(this.texPaper);
    gl.deleteTexture(this.texAtlas);
    gl.deleteTexture(this.texOverlay);
    gl.deleteBuffer(this.instanceBuf);
    gl.deleteVertexArray(this.emptyVao);
    gl.deleteVertexArray(this.glyphVao);
    gl.deleteProgram(this.progCopy);
    gl.deleteProgram(this.progGlyph);
    gl.deleteProgram(this.progOverlay);
  }
}
