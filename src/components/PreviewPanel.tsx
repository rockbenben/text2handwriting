import { useRef, useEffect, useLayoutEffect, useState, useCallback, useId } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Minus,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  PenLine,
  Eraser,
  Trash2,
  Dice5,
  LayoutGrid,
  SlidersHorizontal,
} from 'lucide-react';
import type { PaperConfig, HandwritingConfig, PageLayout, DoodleStroke, DoodlePoint } from '../engine/types';
import { renderHandwritingPageFast2D, renderPaperBackground, drawMarginGuides } from '../engine/paper';
import { WebGLPageRenderer } from '../engine/webglRenderer';
import { drawDoodles, drawDoodleIncrement, eraseStrokesAt } from '../engine/doodle';
import { QUICK_LOOK_IDS } from '../engine/presets';

interface PreviewPanelProps {
  currentPage: PageLayout | null;
  layoutToken: unknown;
  documentRevision: number;
  currentPageIndex: number;
  totalPages: number;
  onPageChange: (index: number) => void;
  paper: PaperConfig;
  handwriting: HandwritingConfig;
  customImage: HTMLImageElement | null;
  isExporting: boolean;
  exportProgress?: { current: number; total: number };
  doodles: DoodleStroke[];
  onDoodlesChange: (strokes: DoodleStroke[]) => void;
  onShuffleSeed: () => void;
  showMarginGuides: boolean;
  isDraggingMargins: boolean;
  activePresetId: string;
  onSelectLook: (presetId: string) => void;
  onToggleInspector: () => void;
  onTogglePresets: () => void;
  presetsOpen: boolean;
  isInspectorOpen: boolean;
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({
  currentPage,
  layoutToken,
  documentRevision,
  currentPageIndex,
  totalPages,
  onPageChange,
  paper,
  handwriting,
  customImage,
  isExporting,
  exportProgress,
  doodles,
  onDoodlesChange,
  onShuffleSeed,
  showMarginGuides,
  isDraggingMargins,
  activePresetId,
  onSelectLook,
  onToggleInspector,
  onTogglePresets,
  presetsOpen,
  isInspectorOpen,
}) => {
  const { t } = useTranslation();
  const idPrefix = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.5);
  const [showZoomMenu, setShowZoomMenu] = useState(false);
  const [showPageStrip, setShowPageStrip] = useState(false);
  const zoomWrapRef = useRef<HTMLDivElement>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement>(null);
  const thumbnailStripRef = useRef<HTMLDivElement>(null);

  const previewDpr = useRef(Math.min(2, Math.max(1, window.devicePixelRatio || 1))).current;
  const webglRendererRef = useRef<WebGLPageRenderer | null>(null);
  const webglInitAttemptedRef = useRef(false);
  const paper2DCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);

  const doodleCanvasRef = useRef<HTMLCanvasElement>(null);
  const [doodleMode, setDoodleMode] = useState<'off' | 'pen' | 'eraser'>('off');
  const activeStrokeRef = useRef<DoodleStroke | null>(null);
  const drawingRef = useRef(false);
  const doodleColor = handwriting.inkColor;
  const doodlesRef = useRef(doodles);
  doodlesRef.current = doodles;

  const guidesVisible = showMarginGuides || isDraggingMargins;

  useLayoutEffect(() => {
    drawingRef.current = false;
    activeStrokeRef.current = null;
  }, [documentRevision]);

  useEffect(() => {
    if (doodles.length === 0 && doodleMode === 'eraser') {
      setDoodleMode('off');
    }
  }, [doodles.length, doodleMode]);

  useEffect(() => {
    if (!showZoomMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!zoomWrapRef.current?.contains(event.target as Node)) {
        setShowZoomMenu(false);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [showZoomMenu]);

  useEffect(() => {
    if (totalPages <= 1 && showPageStrip) {
      setShowPageStrip(false);
    }
  }, [totalPages, showPageStrip]);

  const DOODLE_WIDTH = 2.6;
  const ERASER_RADIUS = Math.max(10, paper.width * 0.018);

  const redrawDoodles = (extra: DoodleStroke | null = null) => {
    const c = doodleCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    if (c.width !== Math.round(paper.width * previewDpr)) c.width = Math.round(paper.width * previewDpr);
    if (c.height !== Math.round(paper.height * previewDpr)) c.height = Math.round(paper.height * previewDpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.save();
    ctx.scale(previewDpr, previewDpr);
    drawDoodles(ctx, doodlesRef.current);
    if (extra && extra.points.length > 0) drawDoodles(ctx, [extra]);
    ctx.restore();
  };

  useEffect(() => {
    redrawDoodles(activeStrokeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doodles, paper.width, paper.height, previewDpr, currentPageIndex]);

  const eventToPaperPoint = (e: React.PointerEvent): DoodlePoint | null => {
    const c = doodleCanvasRef.current;
    if (!c) return null;
    const rect = c.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((e.clientX - rect.left) / rect.width) * paper.width,
      y: ((e.clientY - rect.top) / rect.height) * paper.height,
    };
  };

  const drawActiveIncrement = (stroke: DoodleStroke) => {
    const c = doodleCanvasRef.current;
    if (!c) return;
    const expectedW = Math.round(paper.width * previewDpr);
    const expectedH = Math.round(paper.height * previewDpr);
    if (c.width !== expectedW || c.height !== expectedH) {
      redrawDoodles(stroke);
      return;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(previewDpr, 0, 0, previewDpr, 0, 0);
    drawDoodleIncrement(ctx, stroke);
  };

  const handleDoodleDown = (e: React.PointerEvent) => {
    if (doodleMode === 'off') return;
    const p = eventToPaperPoint(e);
    if (!p) return;
    drawingRef.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (doodleMode === 'eraser') {
      const next = eraseStrokesAt(doodlesRef.current, p, ERASER_RADIUS);
      if (next.length !== doodlesRef.current.length) onDoodlesChange(next);
    } else {
      activeStrokeRef.current = { points: [p], color: doodleColor, width: DOODLE_WIDTH };
      drawActiveIncrement(activeStrokeRef.current);
    }
  };

  const handleDoodleMove = (e: React.PointerEvent) => {
    if (!drawingRef.current || doodleMode === 'off') return;
    const p = eventToPaperPoint(e);
    if (!p) return;
    if (doodleMode === 'eraser') {
      const next = eraseStrokesAt(doodlesRef.current, p, ERASER_RADIUS);
      if (next.length !== doodlesRef.current.length) onDoodlesChange(next);
      return;
    }
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const last = stroke.points[stroke.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) < 1) return;
    stroke.points.push(p);
    drawActiveIncrement(stroke);
  };

  const handleDoodleUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (doodleMode === 'pen' && activeStrokeRef.current && activeStrokeRef.current.points.length > 0) {
      onDoodlesChange([...doodlesRef.current, activeStrokeRef.current]);
    }
    activeStrokeRef.current = null;
  };

  useEffect(() => {
    return () => {
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      webglInitAttemptedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const render = (invalidateFonts = false) => {
      const canvas = canvasRef.current;
      if (!canvas || !currentPage || !active) return;

      if (!webglInitAttemptedRef.current) {
        webglInitAttemptedRef.current = true;
        webglRendererRef.current = WebGLPageRenderer.create();
      }

      const webgl = webglRendererRef.current;
      if (webgl && !webgl.isContextLost() && currentPage.chars.length > 0) {
        if (invalidateFonts) webgl.invalidateFonts();
        if (webgl.renderToCanvas2D(canvas, currentPage, paper, handwriting, previewDpr, customImage, guidesVisible)) return;
      }

      // Fast cached-paper Canvas 2D path for blank/Arabic-only pages or software GPUs
      const paperKey = JSON.stringify([
        paper.type, paper.width, paper.height, previewDpr,
        paper.marginTop, paper.marginBottom, paper.marginLeft, paper.marginRight,
        paper.lineSpacing, paper.gridCols, paper.gridRows,
        paper.showLineGuide, paper.lineColor, paper.showMarginLine, paper.marginLineColor,
        paper.paperTexture, paper.shadowIntensity, paper.vignette,
        paper.bgOpacity, paper.bgBrightness, paper.bgContrast, paper.bgFit,
        customImage?.complete ? customImage.src.length : 0,
      ]);
      let cachedPaper = paper2DCacheRef.current;
      if (!cachedPaper || cachedPaper.key !== paperKey) {
        const bgCanvas = cachedPaper?.canvas ?? document.createElement('canvas');
        bgCanvas.width = Math.round(paper.width * previewDpr);
        bgCanvas.height = Math.round(paper.height * previewDpr);
        const bgCtx = bgCanvas.getContext('2d');
        if (bgCtx) {
          bgCtx.setTransform(previewDpr, 0, 0, previewDpr, 0, 0);
          renderPaperBackground(bgCtx, paper, customImage);
        }
        cachedPaper = { key: paperKey, canvas: bgCanvas };
        paper2DCacheRef.current = cachedPaper;
      }

      renderHandwritingPageFast2D(
        canvas,
        currentPage,
        paper,
        handwriting,
        previewDpr,
        customImage,
        cachedPaper.canvas,
      );

      if (guidesVisible) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(previewDpr, previewDpr);
          drawMarginGuides(ctx, paper);
          ctx.restore();
        }
      }
    };

    render(false);

    if (document.fonts?.status === 'loading') {
      void document.fonts.ready.then(() => render(true));
    }

    return () => {
      active = false;
    };
  }, [currentPage, layoutToken, paper, handwriting, customImage, guidesVisible, previewDpr]);

  const autoFitRef = useRef(true);

  const handleAutoFit = useCallback(() => {
    autoFitRef.current = true;
    const container = containerRef.current;
    if (!container?.clientWidth || !container.clientHeight) return;
    const styles = getComputedStyle(container);
    const availableWidth = container.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
    const availableHeight = container.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
    const fit = Math.min(availableWidth / paper.width, availableHeight / paper.height, 1.2);
    setZoom(Math.max(0.01, Math.floor(fit * 100) / 100));
  }, [paper.width, paper.height]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (autoFitRef.current) {
      handleAutoFit();
    }
    const observer = new ResizeObserver(() => {
      if (autoFitRef.current) {
        handleAutoFit();
      }
    });
    observer.observe(container, { box: 'border-box' });
    return () => observer.disconnect();
  }, [handleAutoFit]);

  useEffect(() => {
    const strip = thumbnailStripRef.current;
    if (!strip) return;
    const active = strip.querySelector<HTMLElement>('.thumb-item.active');
    if (!active) return;
    const stripRect = strip.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const centered =
      strip.scrollLeft +
      (activeRect.left - stripRect.left) -
      (strip.clientWidth - activeRect.width) / 2;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({ left: centered, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [currentPageIndex, totalPages, showPageStrip]);

  const handleZoomIn = useCallback(() => {
    autoFitRef.current = false;
    setZoom((prev) => Math.min(1.5, Math.round((prev + 0.1) * 100) / 100));
  }, []);
  const handleZoomOut = useCallback(() => {
    autoFitRef.current = false;
    setZoom((prev) => Math.max(0.01, Math.round((prev - 0.1) * 100) / 100));
  }, []);

  // React attaches JSX onWheel passively in Chromium/WebKit, which ignores preventDefault();
  // bind a native non-passive listener so Ctrl/Cmd + wheel zooms the paper instead of the page.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) handleZoomIn();
      else handleZoomOut();
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [handleZoomIn, handleZoomOut]);

  const showDoodleExtras = doodleMode !== 'off' || doodles.length > 0;

  return (
    <main className="preview-viewport">
      {/* Narrow-screen quick style bar (hidden on desktop where top header owns it) */}
      <div className="mobile-looks-bar" role="region" aria-label={t('header.presets')}>
        <div className="mobile-looks-scroll">
          {QUICK_LOOK_IDS.map((id) => {
            const isActive = activePresetId === id;
            return (
              <button
                key={id}
                type="button"
                className={`look-pill ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => onSelectLook(id)}
              >
                {t(`studio.look_${id}`)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-secondary preset-trigger"
          aria-controls="inspector-drawer"
          aria-expanded={presetsOpen}
          aria-label={t('header.presets')}
          title={t('header.presetsTitle')}
          onClick={onTogglePresets}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>{t('header.presets')}</span>
        </button>
        <button
          type="button"
          className={`btn btn-secondary btn-sm mobile-customize-btn ${isInspectorOpen && !presetsOpen ? 'active' : ''}`}
          aria-expanded={isInspectorOpen && !presetsOpen}
          aria-controls="inspector-drawer"
          onClick={onToggleInspector}
        >
          <SlidersHorizontal size={13} aria-hidden="true" />
          <span>{t('studio.customize')}</span>
        </button>
      </div>

      {/* Drawings are session-only, so show reminder only while drawing or marks exist */}
      {showDoodleExtras && (
        <div className="doodle-session-hint" role="note">
          {t('preview.doodleSessionHint')}
        </div>
      )}

      {/* Full-height quiet desk canvas */}
      <div className="preview-canvas-container" ref={containerRef}>
        <div
          className="paper-canvas-wrapper"
          style={{
            width: paper.width * zoom,
            height: paper.height * zoom,
          }}
        >
          <canvas
            ref={canvasRef}
            className="preview-canvas"
            width={paper.width}
            height={paper.height}
          />
          <canvas
            ref={doodleCanvasRef}
            className="doodle-canvas"
            style={{
              pointerEvents: doodleMode === 'off' ? 'none' : 'auto',
              cursor: doodleMode === 'eraser' ? 'cell' : 'crosshair',
              touchAction: 'none',
            }}
            onPointerDown={handleDoodleDown}
            onPointerMove={handleDoodleMove}
            onPointerUp={handleDoodleUp}
            onPointerCancel={handleDoodleUp}
          />
        </div>
      </div>

      {/* Expandable page jump strip (only when multi-page & toggled) */}
      {totalPages > 1 && showPageStrip && (
        <div id={`${idPrefix}-page-strip`} className="floating-page-strip" ref={thumbnailStripRef}>
          {Array.from({ length: totalPages }).map((_, index) => (
            <button
              key={index}
              type="button"
              className={`thumb-item ${currentPageIndex === index ? 'active' : ''}`}
              aria-current={currentPageIndex === index ? 'page' : undefined}
              onClick={() => onPageChange(index)}
              title={t('preview.gotoPage', { page: index + 1 })}
            >
              {index + 1}
            </button>
          ))}
        </div>
      )}

      {/* Minimal translucent floating desk dock: zero disabled dead buttons on 1-page resting state */}
      <div className="desk-dock" role="toolbar" aria-label={t('preview.tools')}>
        {totalPages > 1 && (
          <div className="dock-group dock-pagination">
            <button
              type="button"
              className="dock-btn"
              onClick={() => onPageChange(Math.max(0, currentPageIndex - 1))}
              disabled={currentPageIndex <= 0}
              aria-label={t('preview.prevPage')}
              title={t('preview.prevPage')}
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="dock-page-btn"
              aria-live="polite"
              aria-label={t('preview.pageIndicator', { current: currentPageIndex + 1, total: totalPages })}
              aria-expanded={showPageStrip}
              aria-controls={`${idPrefix}-page-strip`}
              onClick={() => setShowPageStrip((open) => !open)}
              title={t('preview.pageIndicator', { current: currentPageIndex + 1, total: totalPages })}
            >
              <span className="page-full">{t('preview.pageIndicator', { current: currentPageIndex + 1, total: totalPages })}</span>
              <bdi className="page-short" dir="ltr">{currentPageIndex + 1} / {totalPages}</bdi>
            </button>
            <button
              type="button"
              className="dock-btn"
              onClick={() => onPageChange(Math.min(totalPages - 1, currentPageIndex + 1))}
              disabled={currentPageIndex >= totalPages - 1}
              aria-label={t('preview.nextPage')}
              title={t('preview.nextPage')}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Eraser & Clear appear dynamically to the left of Shuffle/Pen so right-anchored dock controls never shift */}
        {showDoodleExtras && doodles.length > 0 && (
          <div className="dock-drawing">
            <button
              type="button"
              className={`dock-btn ${doodleMode === 'eraser' ? 'active' : ''}`}
              aria-label={t('preview.doodleEraser')}
              aria-pressed={doodleMode === 'eraser'}
              onClick={() => setDoodleMode((m) => (m === 'eraser' ? 'off' : 'eraser'))}
              title={t('preview.doodleEraser')}
            >
              <Eraser size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="dock-btn"
              aria-label={t('preview.doodleClear')}
              onClick={() => {
                onDoodlesChange([]);
                if (doodleMode === 'eraser') setDoodleMode('off');
              }}
              title={t('preview.doodleClear')}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <button
          type="button"
          className="dock-btn dock-btn-label"
          onClick={onShuffleSeed}
          title={t('header.shuffleTitle')}
          aria-label={t('header.shuffle')}
        >
          <Dice5 size={14} aria-hidden="true" />
          <span>{t('studio.shuffleShort')}</span>
        </button>

        <button
          type="button"
          className={`dock-btn dock-btn-label ${doodleMode === 'pen' ? 'active' : ''}`}
          aria-label={t('preview.doodlePen')}
          aria-pressed={doodleMode === 'pen'}
          onClick={() => setDoodleMode((m) => (m === 'pen' ? 'off' : 'pen'))}
          title={t('preview.doodlePen')}
        >
          <PenLine size={14} aria-hidden="true" />
          <span>{t('preview.pen')}</span>
        </button>

        <div
          className="dock-zoom-wrap"
          ref={zoomWrapRef}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !showZoomMenu) return;
            e.preventDefault();
            setShowZoomMenu(false);
            zoomTriggerRef.current?.focus();
          }}
        >
          <button
            ref={zoomTriggerRef}
            type="button"
            className="dock-btn dock-zoom-trigger"
            aria-expanded={showZoomMenu}
            aria-controls={`${idPrefix}-zoom-popover`}
            aria-label={t('preview.resetZoom')}
            onClick={() => setShowZoomMenu((open) => !open)}
            title={t('preview.resetZoom')}
          >
            {Math.round(zoom * 100)}%
          </button>

          {showZoomMenu && (
            <div id={`${idPrefix}-zoom-popover`} className="zoom-popover" role="group" aria-label={t('preview.resetZoom')}>
              <button
                type="button"
                className="dock-btn"
                onClick={handleZoomOut}
                disabled={zoom <= 0.01}
                aria-label={t('preview.zoomOut')}
                title={t('preview.zoomOut')}
              >
                <Minus size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="dock-btn dock-btn-label"
                onClick={() => {
                  handleAutoFit();
                  setShowZoomMenu(false);
                }}
                title={t('preview.resetZoom')}
              >
                <Maximize2 size={13} aria-hidden="true" />
                <span>{t('preview.fitPage')}</span>
              </button>
              <button
                type="button"
                className="dock-btn"
                onClick={handleZoomIn}
                disabled={zoom >= 1.5}
                aria-label={t('preview.zoomIn')}
                title={t('preview.zoomIn')}
              >
                <Plus size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Exporting Progress Overlay */}
      {isExporting && exportProgress && createPortal(
        <div className="modal-backdrop">
          <div
            className="modal-card progress-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${idPrefix}-export-title`}
          >
            <Loader2 size={34} className="animate-spin" color="var(--primary)" aria-hidden="true" />
            <div>
              <h2 id={`${idPrefix}-export-title`}>{t('preview.generatingTitle')}</h2>
              <p role="status" aria-live="polite">
                {t('preview.progress', { current: exportProgress.current, total: exportProgress.total })}
              </p>
            </div>
            <progress
              className="progress-bar"
              value={exportProgress.current}
              max={Math.max(1, exportProgress.total)}
              aria-labelledby={`${idPrefix}-export-title`}
            />
          </div>
        </div>,
        document.body
      )}
    </main>
  );
};
