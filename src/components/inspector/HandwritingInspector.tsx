import { useState, useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pen,
  Feather,
  Pencil,
  PenTool,
  Plus,
  Search,
  RefreshCw,
  Upload,
  CheckCircle2,
  SlidersHorizontal,
} from 'lucide-react';
import { HANDWRITING_PERSONAS, applyPersonaToHandwriting } from '../../engine/presets';
import { getRecommendedFontSize } from '../../engine/paper';
import type { HandwritingConfig, PaperConfig, PenType } from '../../engine/types';
import type { FontOption } from '../../engine/fontLoader';
import type { RefObject } from 'react';
import { PerturbationSection } from '../editor/sections/PerturbationSection';
import { PhysicsSection } from '../editor/sections/PhysicsSection';
import { ScratchSection } from '../editor/sections/ScratchSection';
import { AnnotationSection } from '../editor/sections/AnnotationSection';
import { RoughnessSection } from '../editor/sections/RoughnessSection';

const INK_PRESETS = [
  { key: 'gelBlack', color: '#1e293b' },
  { key: 'pureBlack', color: '#09090b' },
  { key: 'blueInk', color: '#1d4ed8' },
  { key: 'blueBlack', color: '#1e3a5f' },
  { key: 'pencilGray', color: '#475569' },
  { key: 'gradingRed', color: '#dc2626' },
];

const PEN_OPTIONS: Array<{ id: PenType; Icon: typeof Pen }> = [
  { id: 'gel', Icon: Pen },
  { id: 'fountain', Icon: Feather },
  { id: 'pencil', Icon: Pencil },
  { id: 'ballpoint', Icon: PenTool },
];

interface HandwritingInspectorProps {
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
  paper: PaperConfig;
  customFontName: string;
  setCustomFontName: (v: string) => void;
  fontSearch: string;
  setFontSearch: (v: string) => void;
  isScanningFonts: boolean;
  scanNotice: string | null;
  fontInputRef: RefObject<HTMLInputElement | null>;
  handleScanFonts: () => void;
  handleAddCustomFontName: () => void;
  handleFontFileUpload: (file: File) => void;
  filteredFonts: FontOption[];
}

function estimateRealismLevel(hw: HandwritingConfig): number {
  const norm = (hw.rotationVariance / 2.2 + (hw.glyphVariance ?? 0.35) / 0.65 + (hw.positionDisarray ?? 0) / 1.0) / 3;
  return Math.max(0, Math.min(100, Math.round(norm * 100)));
}

function applyMasterRealism(hw: HandwritingConfig, pct: number): HandwritingConfig {
  const t = Math.max(0, Math.min(1, pct / 100));
  return {
    ...hw,
    fontSizeVariance: Number((0.2 + t * 1.3).toFixed(1)),
    rotationVariance: Number((0.3 + t * 2.0).toFixed(1)),
    xVariance: Number((0.25 + t * 1.1).toFixed(2)),
    yVariance: Number((0.2 + t * 0.7).toFixed(2)),
    letterSpacingVariance: Number((0.15 + t * 0.85).toFixed(2)),
    lineTiltVariance: Number((0.02 + t * 0.2).toFixed(2)),
    strokeWidthVariance: Number((0.08 + t * 0.22).toFixed(2)),
    glyphVariance: Number((0.15 + t * 0.5).toFixed(2)),
    inkBleed: Number((0.2 + t * 0.35).toFixed(2)),
    wristArc: Number((0.05 + t * 0.35).toFixed(2)),
    positionDisarray: Number((t * 0.7).toFixed(1)),
    strokeRoughness: Number((t * 0.45).toFixed(2)),
    fatigueEffect: t >= 0.45,
    edgeCrowding: t >= 0.5,
  };
}

export const HandwritingInspector: React.FC<HandwritingInspectorProps> = ({
  handwriting,
  onHandwritingChange,
  paper,
  customFontName,
  setCustomFontName,
  fontSearch,
  setFontSearch,
  isScanningFonts,
  scanNotice,
  fontInputRef,
  handleScanFonts,
  handleAddCustomFontName,
  handleFontFileUpload,
  filteredFonts,
}) => {
  const { t } = useTranslation();
  const idPrefix = useId();
  const [showFontManager, setShowFontManager] = useState(false);

  const recommendedPx = getRecommendedFontSize(paper);
  const realismPct = estimateRealismLevel(handwriting);

  const getFontLabel = (f: FontOption) => {
    const cleanName = f.name.replace(/^本机:\s*/, '');
    const translated = f.nameKey ? t(f.nameKey, { defaultValue: cleanName }) : cleanName;
    if (f.id.startsWith('probe_')) {
      return t('editor.localFontPrefix', { name: translated });
    }
    return translated;
  };

  const bundledOffline = filteredFonts.filter((f) => f.category === 'bundled' && f.offline);
  const bundledOnline = filteredFonts.filter((f) => f.category === 'bundled' && !f.offline);
  const systemFonts = filteredFonts.filter((f) => f.category === 'system');
  const activePersonaId = HANDWRITING_PERSONAS.find(
    (p) =>
      p.config.rotationVariance === handwriting.rotationVariance &&
      p.config.positionDisarray === (handwriting.positionDisarray ?? 0)
  )?.id;

  return (
    <div className="inspector-sections">
      {/* 1. Unified Style Intensity (merges Personas + Roughness presets) */}
      <section className="inspector-section">
        <div className="section-label">{t('studio.personaShort')}</div>
        <div className="segmented-grid cols-4">
          {HANDWRITING_PERSONAS.map((persona) => {
            const isActive = activePersonaId === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                className={`segment-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => onHandwritingChange(applyPersonaToHandwriting(handwriting, persona))}
                title={t(`personaData.${persona.id}.description`, { defaultValue: persona.description })}
              >
                {t(`studio.persona_${persona.id}`)}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Font Picker + Progressive Font Manager */}
      <section className="inspector-section">
        <div className="section-row">
          <label className="section-label" htmlFor={`${idPrefix}-font`}>
            {t('editor.fontTitle')}
          </label>
          <button
            type="button"
            className="inline-link-btn"
            aria-expanded={showFontManager}
            onClick={() => setShowFontManager((open) => !open)}
          >
            <Plus size={12} aria-hidden="true" />
            <span>{t('studio.manageFonts')}</span>
          </button>
        </div>

        <select
          id={`${idPrefix}-font`}
          value={handwriting.fontFamily}
          onChange={(e) => onHandwritingChange({ ...handwriting, fontFamily: e.target.value })}
        >
          {bundledOffline.length > 0 && (
            <optgroup label={t('editor.groupBundledOffline', { count: bundledOffline.length })}>
              {bundledOffline.map((f) => (
                <option key={f.id} value={f.family}>
                  {getFontLabel(f)}
                </option>
              ))}
            </optgroup>
          )}
          {bundledOnline.length > 0 && (
            <optgroup label={t('editor.groupBundledOnline', { count: bundledOnline.length })}>
              {bundledOnline.map((f) => (
                <option key={f.id} value={f.family}>
                  {getFontLabel(f)}
                </option>
              ))}
            </optgroup>
          )}
          {systemFonts.length > 0 && (
            <optgroup label={t('editor.groupSystem', { count: systemFonts.length })}>
              {systemFonts.map((f) => (
                <option key={f.id} value={f.family}>
                  {getFontLabel(f)}
                </option>
              ))}
            </optgroup>
          )}
        </select>

        {filteredFonts.find((f) => f.family === handwriting.fontFamily)?.sessionOnly && (
          <p className="field-warning">{t('editor.importedFontSessionHint')}</p>
        )}

        {showFontManager && (
          <div className="subpanel">
            <div className="subpanel-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleScanFonts}
                disabled={isScanningFonts}
              >
                <RefreshCw size={12} className={isScanningFonts ? 'animate-spin' : ''} aria-hidden="true" />
                <span>{isScanningFonts ? t('editor.scanning') : t('editor.scanFonts')}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fontInputRef.current?.click()}
              >
                <Upload size={12} aria-hidden="true" />
                <span>{t('editor.importFile')}</span>
              </button>
            </div>

            {scanNotice && (
              <div className="scan-notice">
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>{scanNotice}</span>
              </div>
            )}

            <div className="search-field">
              <Search size={13} aria-hidden="true" />
              <input
                type="text"
                placeholder={t('editor.fontSearchPlaceholder')}
                value={fontSearch}
                onChange={(e) => setFontSearch(e.target.value)}
              />
              {fontSearch && (
                <button type="button" className="search-clear" onClick={() => setFontSearch('')}>
                  ×
                </button>
              )}
            </div>

            <div className="custom-font-row">
              <input
                type="text"
                placeholder={t('editor.customFontPlaceholder')}
                value={customFontName}
                onChange={(e) => setCustomFontName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddCustomFontName();
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleAddCustomFontName}
                disabled={!customFontName.trim()}
              >
                {t('common.apply')}
              </button>
            </div>

            <details className="mini-disclosure">
              <summary>{t('editor.fontGuideTitle')}</summary>
              <p className="font-guide">
                {t('editor.fontGuideBody')}{' '}
                <a href="https://www.calligraphr.com/" target="_blank" rel="noopener noreferrer">
                  {t('editor.fontGuideLink')}
                </a>
              </p>
            </details>
          </div>
        )}

        <input
          type="file"
          ref={fontInputRef}
          style={{ display: 'none' }}
          accept=".ttf,.otf,.woff,.woff2"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              handleFontFileUpload(e.target.files[0]);
            }
            e.target.value = '';
          }}
        />
      </section>

      {/* 3. Pen & Ink */}
      <section className="inspector-section">
        <div className="section-label">{t('editor.penTitle')}</div>
        <div className="segmented-grid cols-4">
          {PEN_OPTIONS.map(({ id, Icon }) => {
            const isActive = (handwriting.penType ?? 'gel') === id;
            return (
              <button
                key={id}
                type="button"
                className={`pen-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => onHandwritingChange({ ...handwriting, penType: id })}
                title={t(`editor.pen_${id}_desc`)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{t(`editor.pen_${id}_name`)}</span>
              </button>
            );
          })}
        </div>

        <div className="color-palette">
          {INK_PRESETS.map((p) => (
            <button
              key={p.color}
              type="button"
              className={`color-swatch ${handwriting.inkColor === p.color ? 'active' : ''}`}
              style={{ backgroundColor: p.color }}
              aria-pressed={handwriting.inkColor === p.color}
              aria-label={t(`editor.ink_${p.key}`)}
              onClick={() => onHandwritingChange({ ...handwriting, inkColor: p.color })}
              title={t(`editor.ink_${p.key}`)}
            />
          ))}
          <input
            type="color"
            className="color-picker-native"
            value={handwriting.inkColor}
            onChange={(e) => onHandwritingChange({ ...handwriting, inkColor: e.target.value })}
            aria-label={t('editor.customPalette')}
            title={t('editor.customPalette')}
          />
        </div>
      </section>

      {/* 4. Size, Spacing & Layout */}
      <section className="inspector-section">
        <div className="control-item">
          <div className="control-label-row">
            <span className="label-with-chip">
              <span id={`${idPrefix}-fontSize`}>{t('editor.fontSizeLabel')}</span>
              {handwriting.fontSize !== recommendedPx && (
                <button
                  type="button"
                  className="inline-chip"
                  onClick={() => onHandwritingChange({ ...handwriting, fontSize: recommendedPx })}
                  title={t('editor.fontSizeRecommendTitle', {
                    paperKind: paper.type === 'grid' ? t('editor.paperKindGrid') : t('editor.paperKindRuled'),
                    px: recommendedPx,
                  })}
                >
                  {recommendedPx}px
                </button>
              )}
            </span>
            <span className="control-value">{handwriting.fontSize} px</span>
          </div>
          <input
            type="range"
            aria-labelledby={`${idPrefix}-fontSize`}
            min="18"
            max="64"
            value={handwriting.fontSize}
            onChange={(e) => onHandwritingChange({ ...handwriting, fontSize: Number(e.target.value) })}
          />
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span id={`${idPrefix}-letterSpacing`}>{t('editor.letterSpacingLabel')}</span>
            <span className="control-value">{handwriting.letterSpacing} px</span>
          </div>
          <input
            type="range"
            aria-labelledby={`${idPrefix}-letterSpacing`}
            min="-2"
            max="16"
            value={handwriting.letterSpacing}
            onChange={(e) => onHandwritingChange({ ...handwriting, letterSpacing: Number(e.target.value) })}
          />
        </div>

        {!handwriting.alignToLines && (
          <div className="control-item">
            <div className="control-label-row">
              <span id={`${idPrefix}-lineHeight`}>{t('editor.lineHeightLabel')}</span>
              <span className="control-value">{handwriting.lineHeight} px</span>
            </div>
            <input
              type="range"
              aria-labelledby={`${idPrefix}-lineHeight`}
              min="35"
              max="100"
              value={handwriting.lineHeight}
              onChange={(e) => onHandwritingChange({ ...handwriting, lineHeight: Number(e.target.value) })}
            />
          </div>
        )}

        <div className="section-row">
          <span className="control-label-inline">{t('editor.indentSpacesLabel')}</span>
          <div className="segmented-inline">
            {[0, 2, 4].map((indent) => (
              <button
                key={indent}
                type="button"
                className={`segment-chip ${handwriting.paragraphIndent === indent ? 'active' : ''}`}
                aria-pressed={handwriting.paragraphIndent === indent}
                onClick={() => onHandwritingChange({ ...handwriting, paragraphIndent: indent })}
              >
                {t('editor.cellsUnit', { n: indent })}
              </button>
            ))}
          </div>
        </div>

        <label className="toggle-row" title={t('editor.smartSignatureTitle')}>
          <span>{t('editor.smartSignature')}</span>
          <input
            type="checkbox"
            checked={handwriting.smartSignatureAlign !== false}
            onChange={(e) => onHandwritingChange({ ...handwriting, smartSignatureAlign: e.target.checked })}
          />
        </label>
      </section>

      {/* 5. Progressive Disclosure: Realism, Corrections & Fine Physics */}
      <details className="inspector-disclosure">
        <summary>
          <SlidersHorizontal size={13} aria-hidden="true" />
          <span>{t('editor.advancedHandwriting')}</span>
        </summary>
        <div className="inspector-disclosure-body">
          <div className="control-item">
            <div className="control-label-row">
              <span id={`${idPrefix}-realism`}>{t('studio.masterRealism')}</span>
              <span className="control-value">{realismPct}%</span>
            </div>
            <input
              type="range"
              aria-labelledby={`${idPrefix}-realism`}
              min="0"
              max="100"
              value={realismPct}
              onChange={(e) => onHandwritingChange(applyMasterRealism(handwriting, Number(e.target.value)))}
            />
          </div>

          <ScratchSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
          <AnnotationSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />

          <details className="mini-disclosure">
            <summary>{t('studio.finePhysics')}</summary>
            <div className="advanced-settings">
              <PerturbationSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
              <PhysicsSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
              <RoughnessSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
            </div>
          </details>
        </div>
      </details>
    </div>
  );
};
