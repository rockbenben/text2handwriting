import { afterEach, expect, it, vi } from 'vitest';
import { renderPagesToEncodedBuffers } from '../exportPool';
import { PRESET_TEMPLATES } from '../presets';

vi.mock('../paper', () => ({
  renderHandwritingPageFast2D: vi.fn(),
  renderPaperBackground: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(['error', 'messageerror', 'encode', 'throw', 'timeout'])(
  'terminates workers before serial retry and preserves progress on %s',
  async (failure) => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const terminated = vi.fn();
    const posted: number[] = [];
    class Encoder {
      terminate = terminated;
      onmessage!: (event: { data: object }) => void;
      onerror!: (event: { message: string }) => void;
      onmessageerror!: () => void;

      postMessage({ pageIndex }: { pageIndex: number }) {
        posted.push(pageIndex);
        if (pageIndex < 2) {
          this.onmessage({ data: { type: 'done', pageIndex, buffer: new ArrayBuffer(1) } });
        } else if (failure === 'throw') {
          throw new Error('transfer failed');
        } else if (failure === 'error') {
          this.onerror({ message: 'worker failed' });
        } else if (failure === 'messageerror') {
          this.onmessageerror();
        } else if (failure === 'encode') {
          this.onmessage({ data: { type: 'error' } });
        }
      }
    }
    let serial = 0;
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
    vi.stubGlobal('Worker', Encoder);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', async () => ({ close: vi.fn() }));
    vi.stubGlobal('document', {
      hidden: true,
      createElement: () => ({
        getContext: () => ({ scale: vi.fn() }),
        toBlob: (done: (blob: Blob) => void) => {
          expect(terminated).toHaveBeenCalledTimes(2);
          done(new Blob([new Uint8Array([serial++])]));
        },
      }),
    });
    const pages = Array.from({ length: 6 }, (_, pageIndex) => ({ pageIndex, chars: [], lineCount: 1 }));
    const progress: number[] = [];
    const output = renderPagesToEncodedBuffers(
      pages, { ...PRESET_TEMPLATES[0], scale: 1, doodles: {} },
      'image/jpeg', 0.9, (n) => progress.push(n),
    );
    await vi.runAllTimersAsync();
    expect((await output).map(bytes => bytes[0])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(posted).toEqual(failure === 'timeout' ? [0, 1, 2, 3] : [0, 1, 2]);
    expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
    expect(vi.getTimerCount()).toBe(0);
  },
);
