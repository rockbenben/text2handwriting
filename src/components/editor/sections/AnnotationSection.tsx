import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Sparkles } from 'lucide-react';
import { SECTION_DEFAULTS } from '../../../engine/storage';
import type { HandwritingConfig } from '../../../engine/types';

interface AnnotationSectionProps {
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
}

/** 微调抽屉「笔迹 -> 高级」内的批注区块：波浪下划线 / 圈画 / 插入脱字符 / 方框。 */
export const AnnotationSection: React.FC<AnnotationSectionProps> = ({
  handwriting,
  onHandwritingChange,
}) => {
  const { t } = useTranslation();
  const idPrefix = useId();

  return (
    <>
      <div className="control-group">
        <div className="group-title">
          <span style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Sparkles size={14} />
            {t('editor.annotationTitle')}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ fontSize: '11px', padding: '2px 7px', height: '22px' }}
            onClick={() => onHandwritingChange({
              ...handwriting,
              annotationProbability: SECTION_DEFAULTS.annotation.annotationProbability,
              annotationStyle: SECTION_DEFAULTS.annotation.annotationStyle,
              annotationColor: SECTION_DEFAULTS.annotation.annotationColor,
            })}
            title={t('editor.annotationResetTitle')}
          >
            <RotateCcw size={11} />
            <span>{t('common.reset')}</span>
          </button>
        </div>

        <div className="control-item" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span id={`${idPrefix}-annotationEnable`} style={{ fontSize: '13px', fontWeight: 500 }}>{t('editor.annotationEnable')}</span>
            <div style={{ fontSize: '11px', color: 'var(--text-subtle)' }}>{t('editor.annotationEnableHint')}</div>
          </div>
          <input
            type="checkbox"
            aria-labelledby={`${idPrefix}-annotationEnable`}
            checked={(handwriting.annotationProbability ?? 0) > 0}
            onChange={(e) => onHandwritingChange({
              ...handwriting,
              annotationProbability: e.target.checked ? 0.02 : 0,
              annotationStyle: handwriting.annotationStyle || 'all',
            })}
            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
          />
        </div>

        {(handwriting.annotationProbability ?? 0) > 0 && (
          <>
            <div className="control-item">
              <div className="control-label-row">
                <span id={`${idPrefix}-annotationProbability`}>{t('editor.annotationProbability')}</span>
                <span className="control-value">{((handwriting.annotationProbability ?? 0.02) * 100).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                aria-labelledby={`${idPrefix}-annotationProbability`}
                min="0.005"
                max="0.08"
                step="0.005"
                value={handwriting.annotationProbability ?? 0.02}
                onChange={(e) => onHandwritingChange({ ...handwriting, annotationProbability: Number(e.target.value) })}
              />
            </div>

            <div className="control-item">
              <label className="control-label-row" htmlFor={`${idPrefix}-annotationStyle`}>
                <span>{t('editor.annotationStyle')}</span>
              </label>
              <select
                id={`${idPrefix}-annotationStyle`}
                value={handwriting.annotationStyle || 'all'}
                onChange={(e) => onHandwritingChange({
                  ...handwriting,
                  annotationStyle: e.target.value as 'all' | 'underline_wavy' | 'circle' | 'caret_insert' | 'box'
                })}
              >
                <option value="all">{t('editor.anno_all')}</option>
                <option value="underline_wavy">{t('editor.anno_underline_wavy')}</option>
                <option value="circle">{t('editor.anno_circle')}</option>
                <option value="caret_insert">{t('editor.anno_caret_insert')}</option>
                <option value="box">{t('editor.anno_box')}</option>
              </select>
            </div>

            <div className="control-item">
              <div className="control-label-row">
                <span>{t('editor.annotationColor')}</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                {[
                  { key: 'redPen', color: '#dc2626' },
                  { key: 'sameInk', color: handwriting.inkColor },
                  { key: 'neutralBlue', color: '#2563eb' },
                  { key: 'neonOrange', color: '#ea580c' },
                ].map((c) => {
                  const isActive = (handwriting.annotationColor || handwriting.inkColor) === c.color;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => onHandwritingChange({ ...handwriting, annotationColor: c.color })}
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        border: `1px solid ${isActive ? 'var(--primary)' : 'var(--border-color)'}`,
                        boxShadow: isActive ? 'inset 0 0 0 1px var(--primary)' : 'none',
                        background: isActive ? 'var(--selection)' : 'var(--bg-input)',
                        color: 'var(--text-main)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: c.color }} />
                      {t(`editor.annoColor_${c.key}`)}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};
