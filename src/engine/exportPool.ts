import type { PageComposition } from './exporter';
import { drawDoodles } from './doodle';
import { renderHandwritingPageFast2D, renderPaperBackground } from './paper';
import type { PageLayout } from './types';

// Lean self-contained encoder Worker: receives a rendered page ImageBitmap,
// encodes it to JPEG/PNG off the main thread via OffscreenCanvas.convertToBlob,
// and transfers raw binary bytes back (zero Base64 overhead, works offline & on any subpath).
const ENCODE_WORKER_SOURCE = `
self.onmessage = async (event) => {
  const { pageIndex, bitmap, mimeType, quality } = event.data;
  try {
    if (!self._canvas || self._canvas.width !== bitmap.width || self._canvas.height !== bitmap.height) {
      self._canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      self._ctx = self._canvas.getContext('2d');
    }
    self._ctx.clearRect(0, 0, bitmap.width, bitmap.height);
    self._ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await self._canvas.convertToBlob({ type: mimeType, quality });
    const buffer = await blob.arrayBuffer();
    self.postMessage({ type: 'done', pageIndex, buffer }, [buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', pageIndex, message: String(err) });
  }
};
`;

function yieldForProgressPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || document.hidden) {
      setTimeout(resolve, 0);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      window.clearTimeout(timeout);
      window.setTimeout(resolve, 0);
    });
    const timeout = window.setTimeout(() => {
      window.cancelAnimationFrame(frame);
      resolve();
    }, 100);
  });
}

async function encodeCanvasSerial(
  canvas: HTMLCanvasElement,
  mimeType: 'image/jpeg' | 'image/png',
  quality: number,
  pageNumber: number,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error(`toBlob returned null for page ${pageNumber}`));
      },
      mimeType,
      quality,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function buildPaperCache(composition: PageComposition): HTMLCanvasElement | null {
  const { paper, scale, customImage } = composition;
  const targetW = Math.round(paper.width * scale);
  const targetH = Math.round(paper.height * scale);
  const paperCanvas = document.createElement('canvas');
  paperCanvas.width = targetW;
  paperCanvas.height = targetH;
  const paperCtx = paperCanvas.getContext('2d');
  if (!paperCtx) return null;
  paperCtx.scale(scale, scale);
  renderPaperBackground(paperCtx, paper, customImage);
  return paperCanvas;
}

function renderOnePage(
  canvas: HTMLCanvasElement,
  page: PageLayout,
  composition: PageComposition,
  paperCache: HTMLCanvasElement | null,
): void {
  const { paper, handwriting, scale, customImage, doodles } = composition;
  renderHandwritingPageFast2D(canvas, page, paper, handwriting, scale, customImage, paperCache);
  const strokes = doodles[page.pageIndex];
  if (strokes && strokes.length > 0) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.scale(scale, scale);
      drawDoodles(ctx, strokes);
      ctx.restore();
    }
  }
}

async function renderPagesSerialFallback(
  pages: readonly PageLayout[],
  composition: PageComposition,
  mimeType: 'image/jpeg' | 'image/png',
  quality: number,
  onProgress?: (current: number, total: number) => void,
): Promise<Uint8Array[]> {
  const paperCache = buildPaperCache(composition);
  const offscreen = document.createElement('canvas');
  const results = new Array<Uint8Array>(pages.length);

  for (let i = 0; i < pages.length; i++) {
    renderOnePage(offscreen, pages[i], composition, paperCache);
    results[i] = await encodeCanvasSerial(offscreen, mimeType, quality, i + 1);
    if (onProgress) {
      onProgress(i + 1, pages.length);
      if (pages.length > 1) await yieldForProgressPaint();
    }
  }
  return results;
}

/**
 * Pipelined multi-page renderer & parallel Worker encoder:
 * - Pre-renders the paper background once across all pages.
 * - Renders each page via Fast2D (no per-char shadowBlur) and immediately hands
 *   its ImageBitmap to an idle OffscreenCanvas Worker for parallel JPEG/PNG encoding,
 *   overlapping main-thread rendering with multi-core image compression and avoiding
 *   main-thread Base64 toDataURL overhead.
 */
export async function renderPagesToEncodedBuffers(
  pages: readonly PageLayout[],
  composition: PageComposition,
  mimeType: 'image/jpeg' | 'image/png',
  quality: number,
  onProgress?: (current: number, total: number) => void,
): Promise<Uint8Array[]> {
  const canPipelineWorkers =
    pages.length >= 2 &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';

  if (!canPipelineWorkers) {
    return renderPagesSerialFallback(pages, composition, mimeType, quality, onProgress);
  }

  const workerCount = Math.min(
    pages.length,
    Math.max(2, Math.min(4, typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4)),
  );

  let workerUrl: string | null = null;
  const workers: Worker[] = [];

  try {
    workerUrl = URL.createObjectURL(new Blob([ENCODE_WORKER_SOURCE], { type: 'application/javascript' }));
    for (let i = 0; i < workerCount; i++) {
      workers.push(new Worker(workerUrl));
    }

    const paperCache = buildPaperCache(composition);
    const workCanvas = document.createElement('canvas');
    const results = new Array<Uint8Array>(pages.length);
    let completed = 0;
    const inflight: Promise<void>[] = [];
    const idleWorkers: Worker[] = [...workers];
    const waiters: Array<(w: Worker) => void> = [];

    const acquireWorker = (): Promise<Worker> => {
      const free = idleWorkers.pop();
      if (free) return Promise.resolve(free);
      return new Promise<Worker>((resolve) => waiters.push(resolve));
    };

    const releaseWorker = (w: Worker) => {
      const next = waiters.shift();
      if (next) next(w);
      else idleWorkers.push(w);
    };

    for (let i = 0; i < pages.length; i++) {
      const worker = await acquireWorker();
      renderOnePage(workCanvas, pages[i], composition, paperCache);
      const bitmap = await createImageBitmap(workCanvas);

      const job = new Promise<void>((resolve, reject) => {
        const onMsg = (ev: MessageEvent) => {
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          releaseWorker(worker);
          const msg = ev.data;
          if (msg?.type === 'done') {
            results[msg.pageIndex] = new Uint8Array(msg.buffer as ArrayBuffer);
            completed++;
            onProgress?.(completed, pages.length);
            resolve();
          } else {
            reject(new Error(msg?.message || `Worker encode failed for page ${i + 1}`));
          }
        };
        const onErr = (err: ErrorEvent) => {
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          releaseWorker(worker);
          reject(new Error(err.message || 'Encoder worker error'));
        };
        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', onErr);
        worker.postMessage({ pageIndex: i, bitmap, mimeType, quality }, [bitmap]);
      });

      inflight.push(job);
    }

    await Promise.all(inflight);
    return results;
  } catch (err) {
    console.warn('Parallel worker encoding unavailable, falling back to serial 2D export:', err);
    return renderPagesSerialFallback(pages, composition, mimeType, quality, onProgress);
  } finally {
    for (const w of workers) {
      w.terminate();
    }
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }
}
