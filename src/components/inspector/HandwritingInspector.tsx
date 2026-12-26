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
import {
  HANDWRITING_PERSONAS,
  applyPersonaToHandwriting,
  estimateRealismLevel,
  applyMasterRealism,
} from '../../engine/presets';
import { getRecommendedFontSize } from '../../engine/paper';
import type { HandwritingConfig, PaperConfig, PenType } from '../../engine/types';
import type { FontOption } from '../../engine/fontLoader';
import type { RefObject } from 'react';
import { AnnotationSection, FinePhysicsSections, ScratchSection } from './AdvancedHandwritingSections';
import { SECTION_DEFAULTS } from '../../engine/storage';
import { ControlGroupHeader, RangeField, SectionReset, ToggleField } from './ControlFields';

const REALISM_PRESETS = [
  { label: 'editor.presetNeat', config: {
    positionDisarray: 0,
    strokeRoughness: 0,
    edgeCrowding: false,
    glyphVariance: 0.15,
    inkBleed: 0.2,
    wristArc: 0.08,
    fatigueEffect: false,
    inkSplatterProbability: 0,
    scratchOutProbability: 0,
    annotationProbability: 0,
  } },
  { label: 'editor.presetNatural', config: {
    positionDisarray: 0.6,
    strokeRoughness: 0.35,
    edgeCrowding: true,
    glyphVariance: 0.45,
    inkBleed: 0.35,
    wristArc: 0.35,
    fatigueEffect: true,
    inkSplatterProbability: 0.006,
    scratchOutProbability: 0.008,
    scratchOutStyle: 'all',
    annotationProbability: 0.015,
    annotationStyle: 'underline_wavy',
  } },
  { label: 'editor.presetDraft', config: {
    positionDisarray: 1.3,
    strokeRoughness: 0.65,
    edgeCrowding: true,
    glyphVariance: 0.7,
    inkBleed: 0.5,
    wristArc: 0.55,
    fatigueEffect: true,
    inkSplatterProbability: 0.012,
    scratchOutProbability: 0.018,
    scratchOutStyle: 'all',
    annotationProbability: 0.035,
    annotationStyle: 'all',
    annotationColor: '#dc2626',
  } },
] as const;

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
  const activePersona = HANDWRITING_PERSONAS.find(({ config }) =>
    Object.entries(config).every(([key, value]) => handwriting[key as keyof HandwritingConfig] === value)
  );

  return (
    <div className="inspector-sections">
      {/* 1. Writing personas */}
      <section className="inspector-section">
        <div className="section-label">{t('studio.personaShort')}</div>
        <div className="persona-grid" role="group" aria-label={t('editor.personaTitle')}>
          {HANDWRITING_PERSONAS.map((persona) => {
            const isActive = activePersona?.id === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                className={`segment-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => onHandwritingChange(applyPersonaToHandwriting(handwriting, persona))}
                title={t(`personaData.${persona.id}.description`, { defaultValue: persona.description })}
              >
                <span>{t(`personaData.${persona.id}.name`, { defaultValue: persona.name })}</span>
                <small>{t(`personaData.${persona.id}.badge`, { defaultValue: persona.badge })}</small>
              </button>
            );
          })}
        </div>
        {activePersona && (
          <p className="font-guide">
            {t(`personaData.${activePersona.id}.description`, { defaultValue: activePersona.description })}
          </p>
        )}
      </section>

      <details className="inspector-disclosure">
        <summary>
          <SlidersHorizontal size={13} aria-hidden="true" />
          <span>{t('editor.advancedHandwriting')}</span>
        </summary>
        <div className="inspector-disclosure-body">
          <div className="realism-presets" role="group" aria-label={t('studio.masterRealism')}>
            {REALISM_PRESETS.map(({ label, config }) => (
              <button
                key={label}
                type="button"
                className="segment-chip"
                onClick={() => onHandwritingChange({ ...handwriting, ...config })}
              >
                {t(label)}
              </button>
            ))}
          </div>
          <RangeField
            label={t('studio.masterRealism')}
            valueText={`${realismPct}%`}
            min={0}
            max={100}
            value={realismPct}
            onChange={(pct) => onHandwritingChange(applyMasterRealism(handwriting, pct))}
          />

          <ScratchSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
          <AnnotationSection handwriting={handwriting} onHandwritingChange={onHandwritingChange} />

          <div className="section-label">{t('studio.finePhysics')}</div>
          <div className="advanced-settings">
            <FinePhysicsSections handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
          </div>
        </div>
      </details>

      {/* 2. Font Picker + Progressive Font Manager */}
      <section className="inspector-section">
        <div className="section-row">
          <label className="section-label" htmlFor={`${idPrefix}-font`}>
            {t('editor.fontTitle')}
          </label>
          <SectionReset
            resetTitle={t('editor.resetFontTitle')}
            onReset={() => {
              setFontSearch('');
              onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.font });
            }}
          />
        </div>
        <div className="section-row">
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
                title={t('editor.scanFontsTitle')}
                onClick={handleScanFonts}
                disabled={isScanningFonts}
              >
                <RefreshCw size={12} className={isScanningFonts ? 'animate-spin' : ''} aria-hidden="true" />
                <span>{isScanningFonts ? t('editor.scanning') : t('editor.scanFonts')}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                title={t('editor.importFontTitle')}
                onClick={() => fontInputRef.current?.click()}
              >
                <Upload size={12} aria-hidden="true" />
                <span>{t('editor.importFile')}</span>
              </button>
            </div>

            {scanNotice && (
              <div className="scan-notice" role="status" aria-live="polite">
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>{scanNotice}</span>
              </div>
            )}

            <search className="search-field">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                aria-label={t('editor.fontSearchPlaceholder')}
                placeholder={t('editor.fontSearchPlaceholder')}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={fontSearch}
                onChange={(e) => setFontSearch(e.target.value)}
              />
              {fontSearch && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label={t('common.clear')}
                  onClick={() => setFontSearch('')}
                >
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </search>

            <form
              className="custom-font-row"
              onSubmit={(e) => {
                e.preventDefault();
                handleAddCustomFontName();
              }}
            >
              <input
                type="text"
                aria-label={t('editor.customFontPlaceholder')}
                aria-describedby={`${idPrefix}-custom-font-hint`}
                placeholder={t('editor.customFontPlaceholder')}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                value={customFontName}
                onChange={(e) => setCustomFontName(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                title={t('editor.applyFontTitle')}
                disabled={!customFontName.trim()}
              >
                {t('common.apply')}
              </button>
            </form>

            <p id={`${idPrefix}-custom-font-hint`} className="font-guide">{t('editor.customFontHint')}</p>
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
        <ControlGroupHeader
          title={t('editor.penTitle')}
          resetTitle={t('editor.penResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.ink })}
        />
        <div className="segmented-grid cols-4" role="group" aria-label={t('editor.penSimLabel')}>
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

        <div className="color-palette" role="group" aria-label={t('editor.inkColorLabel')}>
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
        <ControlGroupHeader
          title={t('editor.typographyTitle')}
          resetTitle={t('editor.typographyResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.typography })}
        />
        <RangeField
          label={t('editor.fontSizeLabel')}
          valueText={`${handwriting.fontSize} px`}
          min={18}
          max={64}
          value={handwriting.fontSize}
          onChange={(fontSize) => onHandwritingChange({ ...handwriting, fontSize })}
          extraLabel={
            handwriting.fontSize !== recommendedPx ? (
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
            ) : undefined
          }
        />

        <RangeField
          label={t('editor.letterSpacingLabel')}
          valueText={`${handwriting.letterSpacing} px`}
          min={-2}
          max={16}
          value={handwriting.letterSpacing}
          onChange={(letterSpacing) => onHandwritingChange({ ...handwriting, letterSpacing })}
        />

        {paper.type !== 'grid' && (
          <RangeField
            label={t('editor.lineHeightLabel')}
            valueText={`${handwriting.alignToLines ? paper.lineSpacing : handwriting.lineHeight} px`}
            min={35}
            max={100}
            value={handwriting.alignToLines ? paper.lineSpacing : handwriting.lineHeight}
            onChange={(lineHeight) => onHandwritingChange({ ...handwriting, lineHeight, alignToLines: false })}
          />
        )}
      </section>

      <section className="inspector-section">
        <ControlGroupHeader
          title={t('editor.freeformTitle')}
          resetTitle={t('editor.freeformResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.freeform })}
        />
        <RangeField
          label={t('editor.indentSpacesLabel')}
          valueText={t('editor.cellsUnit', { n: handwriting.paragraphIndent })}
          min={0}
          max={4}
          value={handwriting.paragraphIndent}
          onChange={(paragraphIndent) => onHandwritingChange({ ...handwriting, paragraphIndent })}
        />
        <div className="segmented-grid cols-3" role="group" aria-label={t('editor.indentSpacesLabel')}>
          {([[0, 'freeInput'], [2, 'indent2'], [4, 'indent4']] as const).map(([indent, label]) => (
            <button
              key={indent}
              type="button"
              className={`segment-chip ${handwriting.paragraphIndent === indent ? 'active' : ''}`}
              aria-pressed={handwriting.paragraphIndent === indent}
              title={t(`editor.${label}Title`)}
              onClick={() => onHandwritingChange({ ...handwriting, paragraphIndent: indent })}
            >
              {t(`editor.${label}`)}
            </button>
          ))}
        </div>
        <ToggleField
          label={t('editor.snapLines')}
          checked={handwriting.alignToLines}
          onChange={(alignToLines) => onHandwritingChange({ ...handwriting, alignToLines })}
        />
        <ToggleField
          label={t('editor.smartSignature')}
          title={t('editor.smartSignatureTitle')}
          checked={handwriting.smartSignatureAlign !== false}
          onChange={(smartSignatureAlign) => onHandwritingChange({ ...handwriting, smartSignatureAlign })}
        />
      </section>
    </div>
  );
};
