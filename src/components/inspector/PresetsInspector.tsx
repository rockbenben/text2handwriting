import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { PRESET_TEMPLATES } from '../../engine/presets';

interface PresetsInspectorProps {
  activePresetId: string;
  onSelectLook: (presetId: string) => void;
  onLoadSample: () => void;
}

export const PresetsInspector: React.FC<PresetsInspectorProps> = ({
  activePresetId,
  onSelectLook,
  onLoadSample,
}) => {
  const { t } = useTranslation();

  return (
    <div className="inspector-sections">
      <section className="inspector-section">
        <p className="inspector-lead">{t('preset.subtitle')}</p>
        <div className="preset-list" role="group" aria-label={t('header.presets')}>
          {PRESET_TEMPLATES.map((preset) => {
            const isActive = activePresetId === preset.id;
            const name = t(`presetData.${preset.id}.name`, { defaultValue: preset.name });
            const badge = t(`presetData.${preset.id}.badge`, { defaultValue: preset.badge });
            const description = t(`presetData.${preset.id}.description`, {
              defaultValue: preset.description,
            });
            const paperLabel = t(`paperType.${preset.paper.type}`, {
              defaultValue: preset.paper.type,
            });

            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-card-btn ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                aria-label={t('preset.applyAria', { name })}
                onClick={() => onSelectLook(preset.id)}
              >
                <div className="preset-card-head">
                  <span className="preset-card-name">{name}</span>
                  <span className="preset-card-badge">{badge}</span>
                </div>
                <p className="preset-card-desc">{description}</p>
                <div className="preset-card-meta">
                  <span>
                    {t('preset.paperLabel')}: {paperLabel}
                  </span>
                  <span>
                    {t('preset.fontSizeLabel')}: {preset.handwriting.fontSize}px
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <button type="button" className="btn btn-secondary btn-sm preset-sample-btn" onClick={onLoadSample}>
          <RotateCcw size={12} aria-hidden="true" />
          <span>{t('editor.resetSample')}</span>
        </button>
      </section>
    </div>
  );
};
