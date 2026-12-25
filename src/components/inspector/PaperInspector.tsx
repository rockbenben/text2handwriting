import { useId, useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Upload, Maximize2, X } from 'lucide-react';
import {
  getGridCells,
  getPaperDimensions,
  HD_PAPER_PRESETS,
} from '../../engine/paper';
import { isCustomBackgroundTooLarge } from '../../engine/storage';
import type { PaperConfig, HandwritingConfig, PaperType, PaperSize } from '../../engine/types';
import type { RefObject } from 'react';

const STANDARD_PAPERS: Array<{ type: Exclude<PaperType, 'custom'>; labelKey: string }> = [
  { type: 'ruled', labelKey: 'paperType.ruled' },
  { type: 'grid', labelKey: 'paperType.grid' },
  { type: 'blank', labelKey: 'paperType.blank' },
  { type: 'english', labelKey: 'paperType.english' },
  { type: 'kraft', labelKey: 'paperType.kraft' },
  { type: 'dot', labelKey: 'paperType.dot' },
];

const TEXTURE_MODES: Array<{ value: NonNullable<PaperConfig['paperTexture']>; labelKey: string }> = [
  { value: 'clean', labelKey: 'studio.texShort_clean' },
  { value: 'photo', labelKey: 'studio.texShort_photo' },
  { value: 'creased', labelKey: 'studio.texShort_creased' },
  { value: 'vintage', labelKey: 'studio.texShort_vintage' },
];

interface PaperInspectorProps {
  paper: PaperConfig;
  onPaperChange: (paper: PaperConfig) => void;
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
  bgImageInputRef: RefObject<HTMLInputElement | null>;
  handleBgImageUpload: (file: File) => void;
  onFitPaperToBackground: () => void;
  showMarginGuides: boolean;
  onShowMarginGuidesChange: (show: boolean) => void;
  onMarginDragChange: (dragging: boolean) => void;
}

export const PaperInspector: React.FC<PaperInspectorProps> = ({
  paper,
  onPaperChange,
  handwriting,
  onHandwritingChange,
  bgImageInputRef,
  handleBgImageUpload,
  onFitPaperToBackground,
  showMarginGuides,
  onShowMarginGuidesChange,
  onMarginDragChange,
}) => {
  const { t } = useTranslation();
  const sliderLabelId = useId();
  const [selectedHdPreset, setSelectedHdPreset] = useState<{ id: string; url: string } | null>(null);
  const grid = paper.type === 'grid' ? getGridCells(paper) : null;
  const activeHdPresetId =
    selectedHdPreset && paper.type === 'custom' && paper.customImageUrl === selectedHdPreset.url
      ? selectedHdPreset.id
      : null;

  const dragCleanupRef = useRef<(() => void) | null>(null);

  // Ensure margin guides never remain stuck when switching tabs or unmounting while focused/dragging.
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      onMarginDragChange(false);
    };
  }, [onMarginDragChange]);

  const startMarginDrag = () => {
    dragCleanupRef.current?.();
    onMarginDragChange(true);
    const stop = () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      dragCleanupRef.current = null;
      onMarginDragChange(false);
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    dragCleanupRef.current = () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      dragCleanupRef.current = null;
    };
  };

  const handleSizeSelect = (newSize: PaperSize) => {
    if (newSize === 'custom') {
      onPaperChange({ ...paper, size: 'custom' });
      return;
    }
    const dims = getPaperDimensions(newSize);
    onPaperChange({
      ...paper,
      size: newSize,
      width: dims.width,
      height: dims.height,
    });
  };

  return (
    <div className="inspector-sections">
      {/* 1. Unified Paper & Real-Paper Gallery */}
      <section className="inspector-section">
        <div className="section-label">{t('editor.paperTypeLabel')}</div>
        <div className="paper-swatch-grid">
          {STANDARD_PAPERS.map(({ type, labelKey }) => {
            const isActive = paper.type === type && !paper.customImageUrl;
            return (
              <button
                key={type}
                type="button"
                className={`paper-tile ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() =>
                  onPaperChange({
                    ...paper,
                    type,
                    customImageUrl: undefined,
                    customImageAspectRatio: undefined,
                    ...(paper.size === 'custom' ? { size: 'a4', width: 1200, height: 1697 } : {}),
                  })
                }
              >
                <span className={`paper-thumb paper-thumb-${type}`} aria-hidden="true" />
                <span className="paper-tile-label">{t(labelKey)}</span>
              </button>
            );
          })}
        </div>

        <div className="section-label section-sublabel">{t('editor.hdShowcaseTitle')}</div>
        <div className="hd-paper-grid">
          {HD_PAPER_PRESETS.map((preset) => {
            const isActive = activeHdPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`hd-paper-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => {
                  const targetSize = paper.size === 'custom' ? 'a4' : paper.size;
                  const dims = paper.size === 'custom' ? getPaperDimensions('a4') : { width: paper.width || 1200, height: paper.height || 1697 };
                  const dataUrl = preset.createBackground(dims.width, dims.height);
                  setSelectedHdPreset({ id: preset.id, url: dataUrl });
                  onPaperChange({
                    ...paper,
                    type: 'custom',
                    size: targetSize,
                    width: dims.width,
                    height: dims.height,
                    customImageUrl: dataUrl,
                    customImageAspectRatio: undefined,
                    paperTexture: 'photo',
                    shadowIntensity: 0.2,
                  });
                }}
                title={t(`paperPreset.${preset.id}.description`, { defaultValue: preset.description })}
              >
                <span className="hd-dot" style={{ background: preset.previewColor }} aria-hidden="true" />
                <span>{t(`paperPreset.${preset.id}.name`, { defaultValue: preset.name })}</span>
              </button>
            );
          })}
        </div>

        {/* Upload own paper photo */}
        <div className="photo-upload-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm photo-upload-btn"
            onClick={() => bgImageInputRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" />
            <span>{paper.customImageUrl ? t('editor.customBgChange') : t('editor.uploadPaperPhoto')}</span>
          </button>
          {paper.customImageUrl && (
            <button
              type="button"
              className="btn btn-secondary btn-sm btn-icon-sm"
              onClick={() =>
                onPaperChange({
                  ...paper,
                  customImageUrl: undefined,
                  customImageAspectRatio: undefined,
                  type: paper.type === 'custom' ? 'ruled' : paper.type,
                  ...(paper.size === 'custom' ? { size: 'a4', width: 1200, height: 1697 } : {}),
                })
              }
              aria-label={t('editor.customBgResetTitle')}
              title={t('editor.customBgResetTitle')}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
        <input
          type="file"
          ref={bgImageInputRef}
          style={{ display: 'none' }}
          accept="image/*"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              handleBgImageUpload(e.target.files[0]);
            }
            e.target.value = '';
          }}
        />

        {isCustomBackgroundTooLarge(paper) && (
          <p className="field-warning">{t('editor.customBgLargeHint')}</p>
        )}

        {paper.customImageUrl && (
          <div className="subpanel">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onFitPaperToBackground}
              title={t('editor.bgFitSizeTitle')}
            >
              <Maximize2 size={12} aria-hidden="true" />
              <span>{t('editor.bgFitSize')}</span>
            </button>

            <div className="control-item">
              <div className="control-label-row">
                <span id={`${sliderLabelId}-bgOpacity`}>{t('editor.bgOpacity')}</span>
                <span className="control-value">{Math.round((paper.bgOpacity ?? 1.0) * 100)}%</span>
              </div>
              <input
                type="range"
                aria-labelledby={`${sliderLabelId}-bgOpacity`}
                min="0.1"
                max="1.0"
                step="0.05"
                value={paper.bgOpacity ?? 1.0}
                onChange={(e) => onPaperChange({ ...paper, bgOpacity: Number(e.target.value) })}
              />
            </div>

            <div className="control-item">
              <div className="control-label-row">
                <span id={`${sliderLabelId}-bgBrightness`}>{t('editor.bgBrightness')}</span>
                <span className="control-value">{Math.round((paper.bgBrightness ?? 1.0) * 100)}%</span>
              </div>
              <input
                type="range"
                aria-labelledby={`${sliderLabelId}-bgBrightness`}
                min="0.6"
                max="1.4"
                step="0.05"
                value={paper.bgBrightness ?? 1.0}
                onChange={(e) => onPaperChange({ ...paper, bgBrightness: Number(e.target.value) })}
              />
            </div>

            <div className="control-item">
              <div className="control-label-row">
                <span id={`${sliderLabelId}-bgContrast`}>{t('editor.bgContrast')}</span>
                <span className="control-value">{Math.round((paper.bgContrast ?? 1.0) * 100)}%</span>
              </div>
              <input
                type="range"
                aria-labelledby={`${sliderLabelId}-bgContrast`}
                min="0.6"
                max="1.4"
                step="0.05"
                value={paper.bgContrast ?? 1.0}
                onChange={(e) => onPaperChange({ ...paper, bgContrast: Number(e.target.value) })}
              />
            </div>

            <div className="control-item">
              <label className="control-label-row" htmlFor={`${sliderLabelId}-bgFit`}>
                <span>{t('editor.bgFitLabel')}</span>
              </label>
              <select
                id={`${sliderLabelId}-bgFit`}
                value={paper.bgFit || 'cover'}
                onChange={(e) =>
                  onPaperChange({ ...paper, bgFit: e.target.value as 'cover' | 'contain' | 'stretch' })
                }
              >
                <option value="cover">{t('editor.bgfit_cover')}</option>
                <option value="contain">{t('editor.bgfit_contain')}</option>
                <option value="stretch">{t('editor.bgfit_stretch')}</option>
              </select>
            </div>
          </div>
        )}
      </section>

      {/* 2. Size & Grid/Line Geometry */}
      <section className="inspector-section">
        <div className="section-row">
          <span className="section-label">{t('editor.paperSizeLabel')}</span>
          <div className="segmented-inline">
            {(['a4', 'b5', 'a5'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                className={`segment-chip ${paper.size === sz ? 'active' : ''}`}
                aria-pressed={paper.size === sz}
                onClick={() => handleSizeSelect(sz)}
              >
                {sz.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span id={`${sliderLabelId}-spacing`}>{t('editor.paperLineSpacing')}</span>
            <span className="control-value">{grid ? Math.round(grid.cellHeight) : paper.lineSpacing} px</span>
          </div>
          {!grid && (
            <input
              type="range"
              aria-labelledby={`${sliderLabelId}-spacing`}
              min="35"
              max="85"
              value={paper.lineSpacing}
              onChange={(e) => onPaperChange({ ...paper, lineSpacing: Number(e.target.value) })}
            />
          )}
        </div>

        {grid && (
          <div className="control-item">
            <div className="control-label-row">
              <span id={`${sliderLabelId}-columns`}>{t('editor.gridCols')}</span>
              <span className="control-value">{t('editor.colsUnit', { n: grid.cols })}</span>
            </div>
            <input
              type="range"
              aria-labelledby={`${sliderLabelId}-columns`}
              min="14"
              max="28"
              value={grid.cols}
              onChange={(e) => onPaperChange({ ...paper, gridCols: Number(e.target.value) })}
            />
          </div>
        )}

        <label className="toggle-row">
          <span>{t('editor.showLineGuide')}</span>
          <input
            type="checkbox"
            checked={paper.showLineGuide !== false}
            onChange={(e) => onPaperChange({ ...paper, showLineGuide: e.target.checked })}
          />
        </label>

        <label className="toggle-row">
          <span>{t('editor.alignBaseline')}</span>
          <input
            type="checkbox"
            checked={handwriting.alignToLines}
            onChange={(e) => onHandwritingChange({ ...handwriting, alignToLines: e.target.checked })}
          />
        </label>

        {paper.type === 'ruled' && (
          <label className="toggle-row">
            <span>{t('editor.showMarginLine')}</span>
            <input
              type="checkbox"
              checked={paper.showMarginLine !== false}
              onChange={(e) => onPaperChange({ ...paper, showMarginLine: e.target.checked })}
            />
          </label>
        )}
      </section>

      {/* 3. Camera Lighting & Texture (merged from PhotoTab) */}
      <section className="inspector-section">
        <div className="section-label">{t('editor.photoLightingTitle')}</div>
        <div className="segmented-grid cols-4" role="group" aria-label={t('editor.textureMode')}>
          {TEXTURE_MODES.map(({ value, labelKey }) => {
            const isActive = (paper.paperTexture || 'clean') === value;
            return (
              <button
                key={value}
                type="button"
                className={`segment-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                data-texture={value}
                onClick={() => onPaperChange({ ...paper, paperTexture: value })}
              >
                {t(labelKey)}
              </button>
            );
          })}
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span id={`${sliderLabelId}-shadow`}>{t('editor.shadowIntensity')}</span>
            <span className="control-value">{Math.round((paper.shadowIntensity ?? 0.2) * 100)}%</span>
          </div>
          <input
            type="range"
            aria-labelledby={`${sliderLabelId}-shadow`}
            min="0"
            max="0.6"
            step="0.05"
            value={paper.shadowIntensity ?? 0.2}
            onChange={(e) => onPaperChange({ ...paper, shadowIntensity: Number(e.target.value) })}
          />
        </div>

        <label className="toggle-row">
          <span>{t('editor.vignette')}</span>
          <input
            type="checkbox"
            checked={paper.vignette ?? false}
            onChange={(e) => onPaperChange({ ...paper, vignette: e.target.checked })}
          />
        </label>
      </section>

      {/* 4. Margins (auto-shows canvas guides while dragging!) */}
      <details className="inspector-disclosure" open>
        <summary>{t('studio.marginsShort')}</summary>
        <div className="inspector-disclosure-body">
          <div className="segmented-grid cols-3">
            <button
              type="button"
              className="segment-chip"
              onClick={() =>
                onPaperChange({
                  ...paper,
                  marginLeft: 110,
                  marginRight: 90,
                  marginTop: 140,
                  marginBottom: 130,
                })
              }
            >
              {t('editor.marginStandard')}
            </button>
            <button
              type="button"
              className="segment-chip"
              onClick={() =>
                onPaperChange({
                  ...paper,
                  marginLeft: 160,
                  marginRight: 80,
                  marginTop: 140,
                  marginBottom: 130,
                })
              }
            >
              {t('editor.marginWideLeft')}
            </button>
            <button
              type="button"
              className="segment-chip"
              onClick={() =>
                onPaperChange({
                  ...paper,
                  marginLeft: 50,
                  marginRight: 50,
                  marginTop: 70,
                  marginBottom: 70,
                })
              }
            >
              {t('editor.marginFullBleed')}
            </button>
          </div>

          {(
            [
              { key: 'marginLeft', labelKey: 'editor.marginLeft', min: 20, max: 350 },
              { key: 'marginRight', labelKey: 'editor.marginRight', min: 20, max: 350 },
              { key: 'marginTop', labelKey: 'editor.marginTop', min: 30, max: 350 },
              { key: 'marginBottom', labelKey: 'editor.marginBottom', min: 30, max: 350 },
            ] as const
          ).map(({ key, labelKey, min, max }) => (
            <div className="control-item" key={key}>
              <div className="control-label-row">
                <span id={`${sliderLabelId}-${key}`}>{t(labelKey)}</span>
                <span className="control-value">{paper[key]} px</span>
              </div>
              <input
                type="range"
                aria-labelledby={`${sliderLabelId}-${key}`}
                min={min}
                max={max}
                value={paper[key]}
                onPointerDown={startMarginDrag}
                onPointerUp={() => onMarginDragChange(false)}
                onPointerCancel={() => onMarginDragChange(false)}
                onFocus={() => onMarginDragChange(true)}
                onBlur={() => onMarginDragChange(false)}
                onChange={(e) => onPaperChange({ ...paper, [key]: Number(e.target.value) })}
              />
            </div>
          ))}

          <label className="toggle-row">
            <span>{t('preview.marginGuides')}</span>
            <input
              type="checkbox"
              checked={showMarginGuides}
              onChange={(e) => onShowMarginGuidesChange(e.target.checked)}
            />
          </label>
        </div>
      </details>
    </div>
  );
};
