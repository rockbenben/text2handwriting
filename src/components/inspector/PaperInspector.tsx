import { useId, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Upload, Maximize2, X } from 'lucide-react';
import {
  getGridCells,
  getPaperDimensions,
  HD_PAPER_PRESETS,
} from '../../engine/paper';
import { isCustomBackgroundTooLarge, SECTION_DEFAULTS } from '../../engine/storage';
import type { PaperConfig, HandwritingConfig, PaperType, PaperSize } from '../../engine/types';
import type { RefObject } from 'react';
import { ControlGroupHeader, RangeField, SectionReset, ToggleField } from './ControlFields';

const PAPER_TYPES: Array<{ type: PaperType; labelKey: string }> = [
  { type: 'ruled', labelKey: 'paperType.ruled' },
  { type: 'grid', labelKey: 'paperType.grid' },
  { type: 'blank', labelKey: 'paperType.blank' },
  { type: 'english', labelKey: 'paperType.english' },
  { type: 'kraft', labelKey: 'paperType.kraft' },
  { type: 'dot', labelKey: 'paperType.dot' },
  { type: 'custom', labelKey: 'paperType.custom' },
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
  const grid = paper.type === 'grid' ? getGridCells(paper) : null;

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
        <ControlGroupHeader
          title={t('editor.paperStyleTitle')}
          resetTitle={t('editor.paperStyleResetTitle')}
          onReset={() => onPaperChange({ ...paper, ...SECTION_DEFAULTS.paperStyle })}
        />
        <div className="paper-swatch-grid" role="group" aria-label={t('editor.paperTypeLabel')}>
          {PAPER_TYPES.map(({ type, labelKey }) => {
            const isActive = paper.type === type;
            return (
              <button
                key={type}
                type="button"
                className={`paper-tile paper-tile-${type} ${isActive ? 'active' : ''}`}
                title={t(`editor.ptype_${type}`)}
                aria-pressed={isActive}
                onClick={() => onPaperChange({ ...paper, type })}
              >
                {type === 'custom'
                  ? <Upload size={14} aria-hidden="true" />
                  : <span className={`paper-thumb paper-thumb-${type}`} aria-hidden="true" />}
                <span className="paper-tile-label">{t(labelKey)}</span>
              </button>
            );
          })}
        </div>

        <ControlGroupHeader
          title={t('editor.hdShowcaseTitle')}
          resetTitle={t('editor.hdShowcaseResetTitle')}
          onReset={() => {
            onPaperChange({
              ...paper,
              ...SECTION_DEFAULTS.customBg,
              type: 'ruled',
              paperTexture: 'clean',
              ...(paper.size === 'custom' ? SECTION_DEFAULTS.paperStyle : {}),
            });
          }}
        />
        <div className="hd-paper-grid" role="group" aria-label={t('editor.hdShowcaseTitle')}>
          {HD_PAPER_PRESETS.map((preset) => {
            const isActive = !!paper.customImageUrl && paper.hdPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`hd-paper-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => {
                  // Keep the fitted aspect ratio when changing just the paper stock.
                  const dataUrl = preset.createBackground(paper.width, paper.height);
                  onPaperChange({
                    ...paper,
                    type: 'custom',
                    hdPresetId: preset.id,
                    customImageUrl: dataUrl,
                    customImageAspectRatio: paper.width / paper.height,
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
        <div className="photo-upload-row" role="group" aria-label={t('editor.customBgTitle')}>
          <button
            type="button"
            className="btn btn-secondary btn-sm photo-upload-btn"
            title={t('editor.customBgUpload')}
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
                  ...SECTION_DEFAULTS.customBg,
                  type: paper.type === 'custom' ? 'ruled' : paper.type,
                  ...(paper.size === 'custom' ? { size: 'a4', ...getPaperDimensions('a4') } : {}),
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

            {(
              [
                { key: 'bgOpacity', labelKey: 'editor.bgOpacity', min: 0.1, max: 1.0 },
                { key: 'bgBrightness', labelKey: 'editor.bgBrightness', min: 0.6, max: 1.4 },
                { key: 'bgContrast', labelKey: 'editor.bgContrast', min: 0.6, max: 1.4 },
              ] as const
            ).map(({ key, labelKey, min, max }) => {
              const val = paper[key] ?? 1.0;
              return (
                <RangeField
                  key={key}
                  label={t(labelKey)}
                  valueText={`${Math.round(val * 100)}%`}
                  min={min}
                  max={max}
                  step={0.05}
                  value={val}
                  onChange={(next) => onPaperChange({ ...paper, [key]: next })}
                />
              );
            })}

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
          <span id={`${sliderLabelId}-size`} className="section-label">{t('editor.paperSizeLabel')}</span>
          <div className="segmented-inline" role="group" aria-labelledby={`${sliderLabelId}-size`}>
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

        {paper.size === 'custom' && (
          <div className="section-label">{t('editor.size_custom')} · {paper.width} × {paper.height}</div>
        )}

        <ControlGroupHeader
          title={t('editor.gridLinesTitle')}
          resetTitle={t('editor.gridLinesResetTitle')}
          onReset={() => {
            onPaperChange({ ...paper, ...SECTION_DEFAULTS.paperLines, gridCols: undefined, gridRows: undefined });
            onHandwritingChange({ ...handwriting, alignToLines: true });
          }}
        />
        {grid ? (
          <>
            <div className="control-item">
              <div className="control-label-row">
                <span id={`${sliderLabelId}-spacing`}>{t('editor.paperLineSpacing')}</span>
                <span className="control-value">{Math.round(grid.cellHeight)} px</span>
              </div>
            </div>
            <RangeField
              label={t('editor.gridCols')}
              valueText={t('editor.colsUnit', { n: grid.cols })}
              min={14}
              max={28}
              value={grid.cols}
              onChange={(gridCols) => onPaperChange({ ...paper, gridCols })}
            />
          </>
        ) : (
          <RangeField
            label={t('editor.paperLineSpacing')}
            valueText={`${paper.lineSpacing} px`}
            min={35}
            max={85}
            value={paper.lineSpacing}
            onChange={(lineSpacing) => onPaperChange({ ...paper, lineSpacing })}
          />
        )}

        <ToggleField
          label={t('editor.showLineGuide')}
          checked={paper.showLineGuide !== false}
          onChange={(showLineGuide) => onPaperChange({ ...paper, showLineGuide })}
        />

        <ToggleField
          label={t('editor.alignBaseline')}
          checked={handwriting.alignToLines}
          onChange={(alignToLines) => onHandwritingChange({ ...handwriting, alignToLines })}
        />

        {paper.type === 'ruled' && (
          <ToggleField
            title={t('editor.marginLineHint')}
            label={t('editor.showMarginLine')}
            checked={paper.showMarginLine !== false}
            onChange={(showMarginLine) => onPaperChange({ ...paper, showMarginLine })}
          />
        )}
      </section>

      {/* 3. Camera Lighting & Texture (merged from PhotoTab) */}
      <section className="inspector-section">
        <ControlGroupHeader
          title={t('editor.photoLightingTitle')}
          resetTitle={t('editor.photoLightingResetTitle')}
          onReset={() => onPaperChange({ ...paper, ...SECTION_DEFAULTS.photoEffects })}
        />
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

        <RangeField
          label={t('editor.shadowIntensity')}
          valueText={`${Math.round((paper.shadowIntensity ?? 0.2) * 100)}%`}
          min={0}
          max={0.6}
          step={0.05}
          value={paper.shadowIntensity ?? 0.2}
          onChange={(shadowIntensity) => onPaperChange({ ...paper, shadowIntensity })}
        />

        <ToggleField
          label={t('editor.vignette')}
          checked={paper.vignette ?? false}
          onChange={(vignette) => onPaperChange({ ...paper, vignette })}
        />
      </section>

      {/* 4. Margins (auto-shows canvas guides while dragging!) */}
      <details className="inspector-disclosure" open>
        <summary>{t('studio.marginsShort')}</summary>
        <div className="inspector-disclosure-body">
          <SectionReset
            resetTitle={t('editor.marginsResetTitle')}
            onReset={() => onPaperChange({ ...paper, ...SECTION_DEFAULTS.paperMargins })}
          />
          <div className="segmented-grid cols-3" role="group" aria-label={t('editor.marginsTitle')}>
            {(
              [
                { labelKey: 'editor.marginStandard', marginLeft: 110, marginRight: 90, marginTop: 140, marginBottom: 130 },
                { labelKey: 'editor.marginWideLeft', marginLeft: 160, marginRight: 80, marginTop: 140, marginBottom: 130 },
                { labelKey: 'editor.marginFullBleed', marginLeft: 50, marginRight: 50, marginTop: 70, marginBottom: 70 },
              ] as const
            ).map(({ labelKey, ...margins }) => (
              <button
                key={labelKey}
                type="button"
                className="segment-chip"
                title={t(`${labelKey}Title`)}
                onClick={() => onPaperChange({ ...paper, ...margins })}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>

          {(
            [
              { key: 'marginLeft', labelKey: 'editor.marginLeft', min: 20, max: 350 },
              { key: 'marginRight', labelKey: 'editor.marginRight', min: 20, max: 350 },
              { key: 'marginTop', labelKey: 'editor.marginTop', min: 30, max: 350 },
              { key: 'marginBottom', labelKey: 'editor.marginBottom', min: 30, max: 350 },
            ] as const
          ).map(({ key, labelKey, min, max }) => (
            <RangeField
              key={key}
              label={t(labelKey)}
              valueText={`${paper[key]} px`}
              min={min}
              max={max}
              value={paper[key]}
              onPointerDown={startMarginDrag}
              onPointerUp={() => onMarginDragChange(false)}
              onPointerCancel={() => onMarginDragChange(false)}
              onFocus={() => onMarginDragChange(true)}
              onBlur={() => onMarginDragChange(false)}
              onChange={(next) => onPaperChange({ ...paper, [key]: next })}
            />
          ))}

          <ToggleField
            title={t('preview.marginGuidesTitle')}
            label={t('preview.marginGuides')}
            checked={showMarginGuides}
            onChange={onShowMarginGuidesChange}
          />
        </div>
      </details>
    </div>
  );
};
