import { describe, it, expect } from 'vitest';
import { PRESET_TEMPLATES, applyMasterRealism, estimateRealismLevel } from '../presets';

describe('Preset templates', () => {
  it('defines all required preset templates with valid configs', () => {
    expect(PRESET_TEMPLATES.length).toBeGreaterThanOrEqual(5);

    for (const preset of PRESET_TEMPLATES) {
      expect(preset.id).toBeTruthy();
      expect(preset.name).toBeTruthy();
      expect(preset.sampleText.length).toBeGreaterThan(20);
      expect(preset.paper.width).toBeGreaterThan(0);
      expect(preset.paper.height).toBeGreaterThan(0);
      expect(preset.handwriting.fontSize).toBeGreaterThan(10);
      expect(preset.handwriting.seed).toBeGreaterThan(0);
    }
  });

  it('contains specific popular templates', () => {
    const ids = PRESET_TEMPLATES.map(p => p.id);
    expect(ids).toContain('notes');
    expect(ids).toContain('reflection');
    expect(ids).toContain('composition');
    expect(ids).toContain('english_notebook');
    expect(ids).toContain('vintage_letter');
    expect(ids).toContain('photo_realism');
  });
});

describe('Master realism slider round-trip', () => {
  const baseHw = PRESET_TEMPLATES[0].handwriting;

  it('round-trips every integer percentage from 0 to 100 without clipping or jumping', () => {
    for (let pct = 0; pct <= 100; pct++) {
      const updated = applyMasterRealism(baseHw, pct);
      expect(estimateRealismLevel(updated)).toBe(pct);
    }
  });

  it('clamps extreme manual handwriting values into 0..100', () => {
    expect(
      estimateRealismLevel({
        ...baseHw,
        rotationVariance: 0,
        glyphVariance: 0,
        positionDisarray: 0,
      })
    ).toBe(0);
    expect(
      estimateRealismLevel({
        ...baseHw,
        rotationVariance: 5,
        glyphVariance: 1,
        positionDisarray: 2,
      })
    ).toBe(100);
  });
});
