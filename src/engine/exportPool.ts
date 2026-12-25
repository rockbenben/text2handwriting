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
  const timers = new Map<Worker, ReturnType<typeof setTimeout>>();
  let completed = 0;
  let nextPage = 0;
  let stopped = false;

  try {
    workerUrl = URL.createObjectURL(new Blob([ENCODE_WORKER_SOURCE], { type: 'application/javascript' }));
    const paperCache = buildPaperCache(composition);
    const workCanvas = document.createElement('canvas');
    const results = new Array<Uint8Array>(pages.length);

    // Install error handlers at construction, including during bitmap creation.
    // A failed worker must never return to an idle queue.
    const run = (worker: Worker) => new Promise<void>((resolve, reject) => {
      const fail = (error: unknown) => {
        stopped = true;
        reject(error);
      };
      worker.onerror = (event) => fail(new Error(event.message || 'Encoder worker error'));
      worker.onmessageerror = () => fail(new Error('Unreadable encoder response'));

      const dispatch = async () => {
        if (stopped || nextPage >= pages.length) {
          resolve();
          return;
        }
        const pageIndex = nextPage++;
        renderOnePage(workCanvas, pages[pageIndex], composition, paperCache);
        const bitmap = await createImageBitmap(workCanvas);
        if (stopped) {
          bitmap.close();
          return;
        }
        // Some browsers drop worker startup errors. Bound the wait for an encoder reply.
        timers.set(worker, setTimeout(() => fail(new Error('Encoder timed out')), 30_000));
        worker.onmessage = ({ data }) => {
          clearTimeout(timers.get(worker));
          timers.delete(worker);
          if (stopped) return;
          if (data?.type !== 'done' || data.pageIndex !== pageIndex || !(data.buffer instanceof ArrayBuffer)) {
            fail(new Error(data?.message || 'Invalid encoder response'));
            return;
          }
          results[pageIndex] = new Uint8Array(data.buffer);
          completed++;
          onProgress?.(completed, pages.length);
          void yieldForProgressPaint().then(dispatch).catch(fail);
        };
        try {
          worker.postMessage({ pageIndex, bitmap, mimeType, quality }, [bitmap]);
        } catch (error) {
          bitmap.close();
          throw error;
        }
      };
      void dispatch().catch(fail);
    });

    for (let i = 0; i < workerCount; i++) workers.push(new Worker(workerUrl));
    await Promise.all(workers.map(run));
    return results;
  } catch (err) {
    console.warn('Parallel worker encoding unavailable, falling back to serial 2D export:', err);
  } finally {
    stopped = true;
    for (const timer of timers.values()) clearTimeout(timer);
    for (const w of workers) w.terminate();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }

  // Restart in page order without reporting the already displayed progress twice.
  return renderPagesSerialFallback(pages, composition, mimeType, quality, (current, total) => {
    if (current > completed) onProgress?.(current, total);
  });
}
