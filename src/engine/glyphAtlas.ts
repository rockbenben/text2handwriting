import { buildCanvasFont } from './paper';

export interface GlyphSlot {
  /** Pixel coordinates in the atlas texture */
  readonly sx: number;
  readonly sy: number;
  readonly cellSize: number;
  /** Baseline origin inside the cell in logical page pixels (at baseFontSize) */
  readonly originX: number;
  readonly originY: number;
}

/**
 * Monochrome alpha glyph atlas shared across preview and export.
 *
 * Glyphs are rasterized once in pure white onto a transparent offscreen canvas so
 * ink color, pen type (gel/fountain/pencil/ballpoint), and ink bleed can be applied
 * at zero re-rasterization cost via GPU fragment shaders.
 */
export class GlyphAtlas {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly slots = new Map<string, GlyphSlot>();

  fontFamily = '';
  baseFontSize = 38;
  atlasScale = 2;
  cellSize = 144;
  originX = 15;
  originY = 49;

  private cols = 1;
  private rows = 1;
  private nextIndex = 0;

  /** Increments on every rasterization or reset so WebGL knows whether to re-upload. */
  version = 0;
  /** True when dimensions changed and full texImage2D upload is required. */
  needsFullUpload = true;
  /** Dirty pixel row range [dirtyMinY, dirtyMaxY) for partial texSubImage2D uploads. */
  dirtyMinY = 0;
  dirtyMaxY = 0;

  private readonly maxTextureSize: number;

  constructor(maxTextureSize = 4096) {
    this.maxTextureSize = Math.min(4096, Math.max(1024, maxTextureSize));
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 256;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D context unavailable for GlyphAtlas');
    this.ctx = ctx;
  }

  /**
   * Ensures the atlas matches the target font family, base size, and rasterization scale.
   * Quantizes baseFontSize to 2px buckets so minor size tweaks reuse cached glyphs cleanly.
   */
  configure(fontFamily: string, fontSize: number, scale: number): void {
    const quantizedSize = Math.max(16, Math.round(fontSize / 2) * 2);
    const quantizedScale = Math.min(3, Math.max(1, Math.round(scale * 2) / 2));
    if (
      this.fontFamily === fontFamily &&
      this.baseFontSize === quantizedSize &&
      this.atlasScale === quantizedScale &&
      this.slots.size > 0
    ) {
      return;
    }

    this.fontFamily = fontFamily;
    this.baseFontSize = quantizedSize;
    this.atlasScale = quantizedScale;
    this.resetLayout();
  }

  /** Clears cached glyphs (e.g. after a webfont finishes loading). */
  invalidate(): void {
    if (!this.fontFamily) return;
    this.resetLayout();
  }

  private resetLayout(): void {
    this.slots.clear();
    this.nextIndex = 0;

    // Generous padding around each glyph prevents clipping brush tails and wide italic overhang.
    const renderPx = this.baseFontSize * this.atlasScale;
    this.cellSize = Math.ceil(renderPx * 1.9);
    this.originX = this.baseFontSize * 0.42;
    this.originY = this.baseFontSize * 1.32;

    const targetWidth = Math.min(this.maxTextureSize, Math.max(512, this.cellSize * 16));
    this.cols = Math.max(1, Math.floor(targetWidth / this.cellSize));
    this.rows = Math.max(1, Math.min(Math.floor(this.maxTextureSize / this.cellSize), 8));

    this.canvas.width = this.cols * this.cellSize;
    this.canvas.height = this.rows * this.cellSize;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    this.needsFullUpload = true;
    this.dirtyMinY = 0;
    this.dirtyMaxY = this.canvas.height;
    this.version++;
  }

  // Never evict a glyph halfway through a page. Oversized pages use Canvas 2D.
  ensureChars(chars: readonly { char: string }[]): boolean {
    const capacity = this.cols * Math.floor(this.maxTextureSize / this.cellSize);
    const page = new Set<string>();
    let missing = 0;
    for (const { char } of chars) {
      if (page.has(char)) continue;
      page.add(char);
      if (page.size > capacity) return false;
      if (!this.slots.has(char)) missing++;
    }
    if (!missing) return true;
    if (this.slots.size + missing > capacity) this.resetLayout();
    this.preparePaintContext();
    for (const char of page) {
      if (!this.slots.has(char)) this.rasterizeGlyph(char);
    }
    return true;
  }

  get(char: string): GlyphSlot | undefined {
    return this.slots.get(char);
  }

  private preparePaintContext(): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = buildCanvasFont(this.baseFontSize * this.atlasScale, this.fontFamily);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
  }

  private growIfNeeded(): void {
    const capacity = this.cols * this.rows;
    if (this.nextIndex < capacity) return;

    const maxRows = Math.floor(this.maxTextureSize / this.cellSize);
    const nextRows = Math.min(maxRows, this.rows * 2);
    const snapshot = document.createElement('canvas');
    snapshot.width = this.canvas.width;
    snapshot.height = this.canvas.height;
    snapshot.getContext('2d')?.drawImage(this.canvas, 0, 0);

    this.rows = nextRows;
    this.canvas.height = this.rows * this.cellSize;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.drawImage(snapshot, 0, 0);
    this.preparePaintContext();

    this.needsFullUpload = true;
    this.dirtyMinY = 0;
    this.dirtyMaxY = this.canvas.height;
  }

  private rasterizeGlyph(char: string): void {
    this.growIfNeeded();
    const idx = this.nextIndex++;
    const col = idx % this.cols;
    const row = Math.floor(idx / this.cols);
    const sx = col * this.cellSize;
    const sy = row * this.cellSize;

    const drawX = sx + this.originX * this.atlasScale;
    const drawY = sy + this.originY * this.atlasScale;
    this.ctx.fillText(char, drawX, drawY);

    this.slots.set(char, {
      sx,
      sy,
      cellSize: this.cellSize,
      originX: this.originX,
      originY: this.originY,
    });

    if (!this.needsFullUpload) {
      if (this.dirtyMaxY === 0) {
        this.dirtyMinY = sy;
        this.dirtyMaxY = sy + this.cellSize;
      } else {
        this.dirtyMinY = Math.min(this.dirtyMinY, sy);
        this.dirtyMaxY = Math.max(this.dirtyMaxY, sy + this.cellSize);
      }
    }
    this.version++;
  }

  clearDirty(): void {
    this.needsFullUpload = false;
    this.dirtyMinY = 0;
    this.dirtyMaxY = 0;
  }
}
