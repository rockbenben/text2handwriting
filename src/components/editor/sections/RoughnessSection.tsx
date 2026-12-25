import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Sliders, RotateCcw } from 'lucide-react';
import { SECTION_DEFAULTS } from '../../../engine/storage';
import type { HandwritingConfig } from '../../../engine/types';

interface RoughnessSectionProps {
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
}

/** 微调抽屉「笔迹 -> 高级 -> 单项物理与扰动」内的粗糙度区块：控制字位凌乱、笔画毛糙与行末挤字。 */
export const RoughnessSection: React.FC<RoughnessSectionProps> = ({
  handwriting,
  onHandwritingChange,
}) => {
  const { t } = useTranslation();
  const idPrefix = useId();

  return (
    <>
      <div className="control-group">
        <div className="group-title">
          <span style={{ color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Sliders size={14} />
            {t('editor.roughnessTitle')}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ fontSize: '11px', padding: '2px 7px', height: '22px' }}
            onClick={() => onHandwritingChange({
              ...handwriting,
              positionDisarray: SECTION_DEFAULTS.roughness.positionDisarray,
              strokeRoughness: SECTION_DEFAULTS.roughness.strokeRoughness,
              edgeCrowding: SECTION_DEFAULTS.roughness.edgeCrowding,
            })}
            title={t('editor.roughnessResetTitle')}
          >
            <RotateCcw size={11} />
            <span>{t('common.reset')}</span>
          </button>
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span id={`${idPrefix}-positionDisarray`}>{t('editor.positionDisarray')}</span>
            <span className="control-value">{handwriting.positionDisarray ?? 0}</span>
          </div>
          <input
            type="range"
            aria-labelledby={`${idPrefix}-positionDisarray`}
            min="0"
            max="2.0"
            step="0.1"
            value={handwriting.positionDisarray ?? 0}
            onChange={(e) => onHandwritingChange({ ...handwriting, positionDisarray: Number(e.target.value) })}
          />
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span id={`${idPrefix}-strokeRoughness`}>{t('editor.strokeRoughness')}</span>
            <span className="control-value">{Math.round((handwriting.strokeRoughness ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            aria-labelledby={`${idPrefix}-strokeRoughness`}
            min="0"
            max="1.0"
            step="0.05"
            value={handwriting.strokeRoughness ?? 0}
            onChange={(e) => onHandwritingChange({ ...handwriting, strokeRoughness: Number(e.target.value) })}
          />
        </div>

        <div className="control-item" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span id={`${idPrefix}-edgeCrowding`} style={{ fontSize: '13px', fontWeight: 500 }}>{t('editor.edgeCrowding')}</span>
            <div style={{ fontSize: '11px', color: 'var(--text-subtle)' }}>{t('editor.edgeCrowdingHint')}</div>
          </div>
          <input
            type="checkbox"
            aria-labelledby={`${idPrefix}-edgeCrowding`}
            checked={!!handwriting.edgeCrowding}
            onChange={(e) => onHandwritingChange({ ...handwriting, edgeCrowding: e.target.checked })}
            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
          />
        </div>
      </div>
    </>
  );
};
