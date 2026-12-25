import { downloadBlob, getPdfPageFormat, type PageComposition } from './exporter';
import { renderPagesToEncodedBuffers } from './exportPool';
import type { PageLayout } from './types';

const PT_PER_MM = 72 / 25.4;
const textEncoder = new TextEncoder();

function encodeAscii(text: string): Uint8Array {
  return textEncoder.encode(text);
}

/** Parses width and height from a baseline/progressive JPEG SOF marker. */
function parseJpegDimensions(bytes: Uint8Array, fallbackW: number, fallbackH: number): { width: number; height: number } {
  let i = 2; // Skip SOI (FF D8)
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    while (i < bytes.length && bytes[i] === 0xff) i++;
    if (i >= bytes.length) break;
    const marker = bytes[i++];
    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 2 > bytes.length) break;
    const segLen = (bytes[i] << 8) | bytes[i + 1];
    // SOF0 (C0), SOF1 (C1), SOF2 (C2) contain height at offset +3 and width at offset +5
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 7 <= bytes.length) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        if (width > 0 && height > 0) return { width, height };
      }
      break;
    }
    if (segLen < 2) break;
    i += segLen;
  }
  return { width: fallbackW, height: fallbackH };
}

/**
 * Builds a standards-compliant ISO 32000-1 (PDF 1.4) Blob embedding raw JPEG
 * streams directly with /Filter /DCTDecode via zero-copy Blob parts.
 * Eliminates ~2s of main-thread string concatenation and removes the 400 kB jsPDF chunk.
 */
export function buildJpegPdfBlob(
  jpegPages: readonly Uint8Array[],
  widthMm: number,
  heightMm: number,
  fallbackPxW = 1200,
  fallbackPxH = 1697,
): Blob {
  const wPt = (widthMm * PT_PER_MM).toFixed(2);
  const hPt = (heightMm * PT_PER_MM).toFixed(2);
  const parts: BlobPart[] = [];
  const offsets: number[] = [0]; // Object 0 is the free head entry
  let bytePos = 0;

  const pushBytes = (chunk: Uint8Array) => {
    // Copy into a fresh ArrayBuffer view only for TypeScript's BlobPart typing; JPEG chunks are untouched.
    parts.push(chunk as unknown as BlobPart);
    bytePos += chunk.byteLength;
  };
  const pushAscii = (text: string) => pushBytes(encodeAscii(text));

  // Header + 4-byte binary comment per PDF 1.4 spec
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object 1: Catalog
  offsets.push(bytePos);
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages tree
  const kidRefs = jpegPages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets.push(bytePos);
  pushAscii(`2 0 obj\n<< /Type /Pages /Kids [${kidRefs}] /Count ${jpegPages.length} >>\nendobj\n`);

  // Per-page objects: Page (3+i*3), Content stream (4+i*3), Image XObject (5+i*3)
  for (let i = 0; i < jpegPages.length; i++) {
    const jpeg = jpegPages[i];
    const { width: pxW, height: pxH } = parseJpegDimensions(jpeg, fallbackPxW, fallbackPxH);
    const pageId = 3 + i * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;

    offsets.push(bytePos);
    pushAscii(
      `${pageId} 0 obj\n` +
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] ` +
      `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\n` +
      `endobj\n`,
    );

    const contentStream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(bytePos);
    pushAscii(
      `${contentId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
    );

    offsets.push(bytePos);
    pushAscii(
      `${imageId} 0 obj\n` +
      `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\n` +
      `stream\n`,
    );
    pushBytes(jpeg);
    pushAscii('\nendstream\nendobj\n');
  }

  // Exact 20-byte xref entries
  const xrefOffset = bytePos;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < offsets.length; id++) {
    xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  pushAscii(xref);

  return new Blob(parts, { type: 'application/pdf' });
}

function yieldOneFrame(): Promise<void> {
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

/**
 * 将全部页面导出为高质量多页 PDF 文档。
 *
 * 多页渲染与 JPEG 编码在 OffscreenCanvas Worker 池中流水线并行完成，
 * 再通过零拷贝二进制流直接封装为标准 PDF 1.4（无需主线程 Base64 编码或 400 kB jsPDF）。
 */
export async function exportAllPagesAsPdf(
  pages: readonly PageLayout[],
  composition: PageComposition,
  onProgress?: (current: number, total: number) => void,
  fileBaseName = 'handwriting'
): Promise<void> {
  const { paper, scale } = composition;
  const { widthMm, heightMm } = getPdfPageFormat(paper.size, paper.width, paper.height);

  let reportedStep = 0;
  const encodedPages = await renderPagesToEncodedBuffers(
    pages,
    composition,
    'image/jpeg',
    0.92,
    onProgress
      ? (current, total) => {
          const capped = total > 1 ? Math.min(current, total - 1) : current;
          if (capped > reportedStep) {
            reportedStep = capped;
            onProgress(capped, total);
          }
        }
      : undefined,
  );

  if (onProgress && encodedPages.length > 1) {
    const mid = Math.max(reportedStep, Math.floor(encodedPages.length / 2));
    onProgress(Math.min(mid, encodedPages.length - 1), encodedPages.length);
    await yieldOneFrame();
  }

  const pdfBlob = buildJpegPdfBlob(
    encodedPages,
    widthMm,
    heightMm,
    Math.round(paper.width * scale),
    Math.round(paper.height * scale),
  );
  onProgress?.(encodedPages.length, encodedPages.length);
  downloadBlob(pdfBlob, `${fileBaseName}_${pages.length}pages_${Date.now()}.pdf`);
}
