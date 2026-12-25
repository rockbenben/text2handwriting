import { afterEach, expect, it, vi } from 'vitest';
import { GlyphAtlas } from '../glyphAtlas';

afterEach(() => vi.unstubAllGlobals());

function atlasForPage() {
  const ctx = { setTransform: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const atlas = new GlyphAtlas(4096);
  atlas.configure('serif', 38, 2);
  return atlas;
}

const chars = (start: number, length: number) =>
  Array.from({ length }, (_, i) => ({ char: String.fromCharCode(0x4e00 + start + i) }));

it('keeps shared glyphs when changing pages requires eviction, including back navigation', () => {
  const atlas = atlasForPage();
  const first = chars(0, 400);
  const second = chars(300, 400);
  for (const page of [first, second, first]) {
    expect(atlas.ensureChars(page)).toBe(true);
    expect(page.every(({ char }) => atlas.get(char))).toBe(true);
  }
});

it('signals whole-page fallback before evicting any glyph of an oversized page', () => {
  const atlas = atlasForPage();
  const full = chars(0, 16 * Math.floor(4096 / atlas.cellSize));
  expect(atlas.ensureChars([...full, ...full])).toBe(true);
  const version = atlas.version;
  expect(atlas.ensureChars(chars(0, full.length + 1))).toBe(false);
  expect(atlas.version).toBe(version);
  expect(full.every(({ char }) => atlas.get(char))).toBe(true);
});
