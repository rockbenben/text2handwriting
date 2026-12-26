import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Edit3, Sliders, Sparkles } from 'lucide-react';
import { SECTION_DEFAULTS } from '../../engine/storage';
import type {
  CorrectionPositionOption,
  HandwritingConfig,
  ScratchOutStyleOption,
} from '../../engine/types';
import {
  ColorChipRow,
  ControlGroupHeader,
  RangeField,
  SectionToggleRow,
} from './ControlFields';

interface SectionProps {
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
}

interface SliderSpec {
  key: keyof HandwritingConfig;
  labelKey: string;
  hintKey?: string;
  min: number;
  max: number;
  step: number;
  fallback: number;
  format: (v: number) => string;
}

const PERTURBATION_SLIDERS: readonly SliderSpec[] = [
  { key: 'fontSizeVariance', labelKey: 'editor.fontSizeVariance', min: 0, max: 2.5, step: 0.1, fallback: 1.0, format: (v) => `±${v} px` },
  { key: 'rotationVariance', labelKey: 'editor.rotationVariance', min: 0, max: 3.5, step: 0.1, fallback: 1.2, format: (v) => `±${v}°` },
  { key: 'xVariance', labelKey: 'editor.xVariance', min: 0, max: 2, step: 0.05, fallback: 0.8, format: (v) => `±${v} px` },
  { key: 'lineHeightVariance', labelKey: 'editor.lineHeightVariance', min: 0, max: 2, step: 0.1, fallback: 0.3, format: (v) => `±${v} px` },
  { key: 'opacityVariance', labelKey: 'editor.opacityVariance', min: 0, max: 0.28, step: 0.01, fallback: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'yVariance', labelKey: 'editor.baselineVariance', min: 0, max: 1.8, step: 0.1, fallback: 0.5, format: (v) => `±${v} px` },
  { key: 'letterSpacingVariance', labelKey: 'editor.spacingVariance', min: 0, max: 2.0, step: 0.1, fallback: 0.5, format: (v) => `±${v} px` },
  { key: 'lineTiltVariance', labelKey: 'editor.lineTiltVariance', min: 0, max: 0.4, step: 0.02, fallback: 0.1, format: (v) => `±${v}°` },
  { key: 'strokeWidthVariance', labelKey: 'editor.strokeVariance', min: 0, max: 0.6, step: 0.05, fallback: 0.15, format: (v) => `${Math.round(v * 100)}%` },
];

const PHYSICS_SLIDERS: readonly SliderSpec[] = [
  { key: 'glyphVariance', labelKey: 'editor.glyphVariance', hintKey: 'editor.glyphVarianceHint', min: 0, max: 1.0, step: 0.05, fallback: 0.4, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'inkBleed', labelKey: 'editor.inkBleed', min: 0, max: 1.0, step: 0.05, fallback: 0.35, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'wristArc', labelKey: 'editor.wristArc', min: 0, max: 1.0, step: 0.05, fallback: 0.3, format: (v) => `${Math.round(v * 100)}%` },
];

const ROUGHNESS_SLIDERS: readonly SliderSpec[] = [
  { key: 'positionDisarray', labelKey: 'editor.positionDisarray', min: 0, max: 2.0, step: 0.1, fallback: 0, format: (v) => `${v}` },
  { key: 'strokeRoughness', labelKey: 'editor.strokeRoughness', min: 0, max: 1.0, step: 0.05, fallback: 0, format: (v) => `${Math.round(v * 100)}%` },
];

const SCRATCH_GROUPS: ReadonlyArray<{ labelKey: string; options: readonly ScratchOutStyleOption[] }> = [
  { labelKey: 'editor.scratchGroupCommon', options: ['slash', 'backslash', 'cross_x', 'single_line', 'triple_line'] },
  { labelKey: 'editor.scratchGroupExam', options: ['double_line', 'boxed_slash', 'circled_slash'] },
  { labelKey: 'editor.scratchGroupHeavy', options: ['spiral_coil', 'scribble', 'heavy_blot', 'mesh_patch', 'wavy'] },
];

const ANNOTATION_STYLES = ['all', 'underline_wavy', 'circle', 'caret_insert', 'box'] as const;

const SliderList: React.FC<SectionProps & { specs: readonly SliderSpec[] }> = ({
  specs,
  handwriting,
  onHandwritingChange,
}) => {
  const { t } = useTranslation();
  return (
    <>
      {specs.map((spec) => {
        const val = (handwriting[spec.key] as number | undefined) ?? spec.fallback;
        return (
          <RangeField
            key={spec.key}
            label={t(spec.labelKey)}
            hint={spec.hintKey ? t(spec.hintKey) : undefined}
            valueText={spec.format(val)}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            value={val}
            onChange={(next) => onHandwritingChange({ ...handwriting, [spec.key]: next })}
          />
        );
      })}
    </>
  );
};

export const ScratchSection: React.FC<SectionProps> = ({ handwriting, onHandwritingChange }) => {
  const { t } = useTranslation();
  const idPrefix = useId();
  const pos = handwriting.scratchOutCorrectionPosition || 'top_right';
  const posLabel = pos === 'top' ? t('editor.posTop') : pos === 'random' ? t('editor.posRandom') : t('editor.posTopRight');
  const posDesc = pos === 'top' ? t('editor.posTopDesc') : pos === 'random' ? t('editor.posRandomDesc') : t('editor.posTopRightDesc');

  return (
    <div className="control-group">
      <ControlGroupHeader
        icon={<Edit3 size={14} aria-hidden="true" />}
        title={t('editor.scratchTitle')}
        color="var(--danger)"
        resetTitle={t('editor.scratchResetTitle')}
        onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.scratch })}
      />

      <SectionToggleRow
        label={t('editor.scratchEnable')}
        hint={t('editor.scratchEnableHint')}
        checked={(handwriting.scratchOutProbability ?? 0) > 0}
        onChange={(checked) =>
          onHandwritingChange({
            ...handwriting,
            scratchOutProbability: checked ? 0.015 : 0,
            scratchOutStyle: handwriting.scratchOutStyle || 'all',
          })
        }
      />

      {(handwriting.scratchOutProbability ?? 0) > 0 && (
        <>
          <RangeField
            label={t('editor.scratchProbability')}
            valueText={`${((handwriting.scratchOutProbability ?? 0.015) * 100).toFixed(1)}%`}
            min={0.002}
            max={0.05}
            step={0.002}
            value={handwriting.scratchOutProbability ?? 0.015}
            onChange={(v) => onHandwritingChange({ ...handwriting, scratchOutProbability: v })}
          />

          <div className="control-item">
            <label className="control-label-row" htmlFor={`${idPrefix}-scratchStyle`}>
              <span>{t('editor.scratchStyle')}</span>
            </label>
            <select
              id={`${idPrefix}-scratchStyle`}
              value={handwriting.scratchOutStyle || 'all'}
              onChange={(e) =>
                onHandwritingChange({ ...handwriting, scratchOutStyle: e.target.value as ScratchOutStyleOption })
              }
            >
              <option value="all">{t('editor.scratch_all')}</option>
              {SCRATCH_GROUPS.map((group) => (
                <optgroup key={group.labelKey} label={t(group.labelKey)}>
                  {group.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {t(`editor.scratch_${opt}`)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <SectionToggleRow
            label={t('editor.correctionEnable')}
            hint={t('editor.correctionHint')}
            labelColor="var(--danger)"
            borderedTop
            checked={handwriting.scratchOutShowCorrection !== false}
            onChange={(checked) => onHandwritingChange({ ...handwriting, scratchOutShowCorrection: checked })}
          />

          {handwriting.scratchOutShowCorrection !== false && (
            <>
              <SectionToggleRow
                size="sm"
                label={t('editor.caretLabel')}
                hint={t('editor.caretHint')}
                checked={handwriting.scratchOutUseCaret !== false}
                onChange={(checked) => onHandwritingChange({ ...handwriting, scratchOutUseCaret: checked })}
              />

              <div className="control-item">
                <div className="control-label-row">
                  <label htmlFor={`${idPrefix}-correctionPosition`}>{t('editor.correctionPosition')}</label>
                  <span className="control-value" style={{ fontSize: '11px', color: 'var(--primary)' }}>
                    {posLabel}
                  </span>
                </div>
                <select
                  id={`${idPrefix}-correctionPosition`}
                  value={pos}
                  onChange={(e) =>
                    onHandwritingChange({
                      ...handwriting,
                      scratchOutCorrectionPosition: e.target.value as CorrectionPositionOption,
                    })
                  }
                >
                  <option value="top_right">{t('editor.posTopRightOption')}</option>
                  <option value="random">{t('editor.posRandomOption')}</option>
                  <option value="top">{t('editor.posTopOption')}</option>
                </select>
                <div style={{ fontSize: '11px', color: 'var(--text-subtle)', marginTop: '2px' }}>{posDesc}</div>
              </div>

              <SectionToggleRow
                size="sm"
                label={t('editor.avoidanceLabel')}
                hint={t('editor.avoidanceHint')}
                checked={handwriting.scratchOutSmartAvoidance !== false}
                onChange={(checked) => onHandwritingChange({ ...handwriting, scratchOutSmartAvoidance: checked })}
              />

              <ColorChipRow
                label={t('editor.correctionColor')}
                activeColor={handwriting.scratchOutCorrectionColor || handwriting.inkColor}
                options={[
                  { key: 'sameInk', label: t('editor.corrColor_sameInk'), color: handwriting.inkColor },
                  { key: 'redPen', label: t('editor.corrColor_redPen'), color: '#dc2626' },
                  { key: 'deepBlue', label: t('editor.corrColor_deepBlue'), color: '#1d4ed8' },
                ]}
                onSelect={(color) => onHandwritingChange({ ...handwriting, scratchOutCorrectionColor: color })}
              />
            </>
          )}
        </>
      )}
    </div>
  );
};

export const AnnotationSection: React.FC<SectionProps> = ({ handwriting, onHandwritingChange }) => {
  const { t } = useTranslation();
  const idPrefix = useId();

  return (
    <div className="control-group">
      <ControlGroupHeader
        icon={<Sparkles size={14} aria-hidden="true" />}
        title={t('editor.annotationTitle')}
        color="var(--primary)"
        resetTitle={t('editor.annotationResetTitle')}
        onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.annotation })}
      />

      <SectionToggleRow
        label={t('editor.annotationEnable')}
        hint={t('editor.annotationEnableHint')}
        checked={(handwriting.annotationProbability ?? 0) > 0}
        onChange={(checked) =>
          onHandwritingChange({
            ...handwriting,
            annotationProbability: checked ? 0.02 : 0,
            annotationStyle: handwriting.annotationStyle || 'all',
          })
        }
      />

      {(handwriting.annotationProbability ?? 0) > 0 && (
        <>
          <RangeField
            label={t('editor.annotationProbability')}
            valueText={`${((handwriting.annotationProbability ?? 0.02) * 100).toFixed(1)}%`}
            min={0.005}
            max={0.08}
            step={0.005}
            value={handwriting.annotationProbability ?? 0.02}
            onChange={(v) => onHandwritingChange({ ...handwriting, annotationProbability: v })}
          />

          <div className="control-item">
            <label className="control-label-row" htmlFor={`${idPrefix}-annotationStyle`}>
              <span>{t('editor.annotationStyle')}</span>
            </label>
            <select
              id={`${idPrefix}-annotationStyle`}
              value={handwriting.annotationStyle || 'all'}
              onChange={(e) =>
                onHandwritingChange({
                  ...handwriting,
                  annotationStyle: e.target.value as (typeof ANNOTATION_STYLES)[number],
                })
              }
            >
              {ANNOTATION_STYLES.map((style) => (
                <option key={style} value={style}>
                  {t(`editor.anno_${style}`)}
                </option>
              ))}
            </select>
          </div>

          <ColorChipRow
            label={t('editor.annotationColor')}
            activeColor={handwriting.annotationColor || handwriting.inkColor}
            options={[
              { key: 'redPen', label: t('editor.annoColor_redPen'), color: '#dc2626' },
              { key: 'sameInk', label: t('editor.annoColor_sameInk'), color: handwriting.inkColor },
              { key: 'neutralBlue', label: t('editor.annoColor_neutralBlue'), color: '#2563eb' },
              { key: 'neonOrange', label: t('editor.annoColor_neonOrange'), color: '#ea580c' },
            ]}
            onSelect={(color) => onHandwritingChange({ ...handwriting, annotationColor: color })}
          />
        </>
      )}
    </div>
  );
};

export const FinePhysicsSections: React.FC<SectionProps> = ({ handwriting, onHandwritingChange }) => {
  const { t } = useTranslation();

  return (
    <>
      <div className="control-group">
        <ControlGroupHeader
          icon={<Sparkles size={14} aria-hidden="true" />}
          title={t('editor.perturbationTitle')}
          color="var(--primary)"
          resetTitle={t('editor.perturbationResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.disarray })}
        />
        <SliderList specs={PERTURBATION_SLIDERS} handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
      </div>

      <div className="control-group">
        <ControlGroupHeader
          icon={<Sparkles size={14} aria-hidden="true" />}
          title={t('editor.physicsTitle')}
          color="var(--accent-purple)"
          resetTitle={t('editor.physicsResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.realism })}
        />
        <SliderList specs={PHYSICS_SLIDERS} handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
        <SectionToggleRow
          label={t('editor.fatigueLabel')}
          hint={t('editor.fatigueHint')}
          checked={handwriting.fatigueEffect !== false}
          onChange={(checked) => onHandwritingChange({ ...handwriting, fatigueEffect: checked })}
        />
        <SectionToggleRow
          label={t('editor.splatterLabel')}
          hint={t('editor.splatterHint')}
          checked={(handwriting.inkSplatterProbability ?? 0) > 0}
          onChange={(checked) => onHandwritingChange({ ...handwriting, inkSplatterProbability: checked ? 0.008 : 0 })}
        />
      </div>

      <div className="control-group">
        <ControlGroupHeader
          icon={<Sliders size={14} aria-hidden="true" />}
          title={t('editor.roughnessTitle')}
          color="var(--warning)"
          resetTitle={t('editor.roughnessResetTitle')}
          onReset={() => onHandwritingChange({ ...handwriting, ...SECTION_DEFAULTS.roughness })}
        />
        <SliderList specs={ROUGHNESS_SLIDERS} handwriting={handwriting} onHandwritingChange={onHandwritingChange} />
        <SectionToggleRow
          label={t('editor.edgeCrowding')}
          hint={t('editor.edgeCrowdingHint')}
          checked={!!handwriting.edgeCrowding}
          onChange={(checked) => onHandwritingChange({ ...handwriting, edgeCrowding: checked })}
        />
      </div>
    </>
  );
};
