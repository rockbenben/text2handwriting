import { useTranslation } from 'react-i18next';
import { Sliders, RotateCcw } from 'lucide-react';
import { SECTION_DEFAULTS } from '../../../engine/storage';
import type { HandwritingConfig } from '../../../engine/types';

interface RoughnessSectionProps {
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
}

/** 笔迹 Tab 高级折叠区内的「粗糙度」区块，并集中放置三档手写真实感快捷预设。 */
export const RoughnessSection: React.FC<RoughnessSectionProps> = ({
  handwriting,
  onHandwritingChange,
}) => {
  const { t } = useTranslation();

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
            <span>{t('editor.positionDisarray')}</span>
            <span className="control-value">{handwriting.positionDisarray ?? 0}</span>
          </div>
          <input 
            type="range" 
            min="0" 
            max="2.0" 
            step="0.1"
            value={handwriting.positionDisarray ?? 0}
            onChange={(e) => onHandwritingChange({ ...handwriting, positionDisarray: Number(e.target.value) })}
          />
        </div>

        <div className="control-item">
          <div className="control-label-row">
            <span>{t('editor.strokeRoughness')}</span>
            <span className="control-value">{Math.round((handwriting.strokeRoughness ?? 0) * 100)}%</span>
          </div>
          <input 
            type="range" 
            min="0" 
            max="1.0" 
            step="0.05"
            value={handwriting.strokeRoughness ?? 0}
            onChange={(e) => onHandwritingChange({ ...handwriting, strokeRoughness: Number(e.target.value) })}
          />
        </div>

        <div className="control-item" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span style={{ fontSize: '13px', fontWeight: 500 }}>{t('editor.edgeCrowding')}</span>
            <div style={{ fontSize: '11px', color: 'var(--text-subtle)' }}>{t('editor.edgeCrowdingHint')}</div>
          </div>
          <input 
            type="checkbox" 
            checked={!!handwriting.edgeCrowding}
            onChange={(e) => onHandwritingChange({ ...handwriting, edgeCrowding: e.target.checked })}
            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
          />
        </div>
      </div>
    </>
  );
};
