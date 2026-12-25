import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, X } from 'lucide-react';

interface UndoToastProps {
  visible: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

export const UndoToast: React.FC<UndoToastProps> = ({ visible, onUndo, onDismiss }) => {
  const { t } = useTranslation();
  const onDismissRef = useRef(onDismiss);

  useLayoutEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => onDismissRef.current(), 6000);
    return () => window.clearTimeout(timer);
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="undo-toast" role="status" aria-live="polite">
      <span>{t('studio.clearedNotice')}</span>
      <button type="button" className="undo-toast-action" onClick={onUndo}>
        <RotateCcw size={13} aria-hidden="true" />
        <span>{t('studio.undo')}</span>
      </button>
      <button
        type="button"
        className="undo-toast-close"
        onClick={onDismiss}
        aria-label={t('preset.close')}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
};
