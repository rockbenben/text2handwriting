import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';

interface RangeFieldProps {
  id?: string;
  label: ReactNode;
  valueText: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  hint?: string;
  extraLabel?: ReactNode;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  onPointerCancel?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export const RangeField: React.FC<RangeFieldProps> = ({
  id,
  label,
  valueText,
  min,
  max,
  step,
  value,
  onChange,
  hint,
  extraLabel,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onFocus,
  onBlur,
}) => {
  const autoId = useId();
  const labelId = id ?? autoId;

  return (
    <div className="control-item">
      <div className="control-label-row">
        {extraLabel ? (
          <span className="label-with-chip">
            <span id={labelId}>{label}</span>
            {extraLabel}
          </span>
        ) : (
          <span id={labelId}>{label}</span>
        )}
        <span className="control-value">{valueText}</span>
      </div>
      <input
        type="range"
        aria-labelledby={labelId}
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <div style={{ fontSize: '11px', color: 'var(--text-subtle)', marginTop: '2px' }}>{hint}</div>}
    </div>
  );
};

interface ToggleFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
}

export const ToggleField: React.FC<ToggleFieldProps> = ({ label, checked, onChange, title }) => (
  <label className="toggle-row" title={title}>
    <span>{label}</span>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

interface SectionToggleRowProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: 'md' | 'sm';
  labelColor?: string;
  borderedTop?: boolean;
}

export const SectionToggleRow: React.FC<SectionToggleRowProps> = ({
  label,
  hint,
  checked,
  onChange,
  size = 'md',
  labelColor,
  borderedTop,
}) => {
  const labelId = useId();
  const box = size === 'sm' ? '16px' : '18px';
  const fontSize = size === 'sm' ? '12px' : '13px';

  return (
    <div
      className="control-item"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        ...(borderedTop ? { borderTop: '1px dashed var(--border-color)', paddingTop: '10px' } : {}),
      }}
    >
      <div>
        <span id={labelId} style={{ fontSize, fontWeight: 500, ...(labelColor ? { color: labelColor } : {}) }}>
          {label}
        </span>
        {hint && (
          <div style={{ fontSize: '11px', color: borderedTop ? 'var(--text-muted)' : 'var(--text-subtle)' }}>
            {hint}
          </div>
        )}
      </div>
      <input
        type="checkbox"
        aria-labelledby={labelId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: box, height: box, cursor: 'pointer' }}
      />
    </div>
  );
};

interface ControlGroupHeaderProps {
  icon?: ReactNode;
  title: string;
  color?: string;
  resetTitle: string;
  onReset: () => void;
}

export const ControlGroupHeader: React.FC<ControlGroupHeaderProps> = ({
  icon,
  title,
  color = 'var(--text-muted)',
  resetTitle,
  onReset,
}) => {
  return (
    <div className="group-title">
      <span style={{ color, display: 'flex', alignItems: 'center', gap: '4px' }}>
        {icon}
        {title}
      </span>
      <SectionReset resetTitle={resetTitle} onReset={onReset} />
    </div>
  );
};

export function SectionReset({ resetTitle, onReset }: Pick<ControlGroupHeaderProps, 'resetTitle' | 'onReset'>) {
  const { t } = useTranslation();
  return (
    <button type="button" className="inline-link-btn section-reset" onClick={onReset}
      title={resetTitle} aria-label={resetTitle}>
      <RotateCcw size={12} aria-hidden="true" />
      <span>{t('common.reset')}</span>
    </button>
  );
}

interface ColorChipRowProps {
  label: string;
  activeColor: string;
  options: ReadonlyArray<{ key: string; label: string; color: string }>;
  onSelect: (color: string) => void;
}

export const ColorChipRow: React.FC<ColorChipRowProps> = ({ label, activeColor, options, onSelect }) => {
  const labelId = useId();

  return (
    <div className="control-item">
      <div className="control-label-row">
        <span id={labelId}>{label}</span>
      </div>
      <div role="group" aria-labelledby={labelId} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
        {options.map((c) => {
          const isActive = activeColor === c.color;
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelect(c.color)}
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
              <span aria-hidden="true" style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: c.color }} />
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
