import { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, X } from 'lucide-react';
import { parseDocumentFile, isSupportedDocFile } from '../engine/docParser';

interface WritingPaneProps {
  text: string;
  onTextChange: (text: string) => void;
  onClearWithUndo: () => void;
  onReplaceDocument: (nextText: string, confirmation: string) => boolean;
  documentRevision: number;
  isUntouchedSample: boolean;
  totalChars: number;
  totalPages: number;
}

export const WritingPane: React.FC<WritingPaneProps> = ({
  text,
  onTextChange,
  onClearWithUndo,
  onReplaceDocument,
  documentRevision,
  isUntouchedSample,
  totalChars,
  totalPages,
}) => {
  const { t } = useTranslation();
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const replaceDocumentRef = useRef(onReplaceDocument);
  const docImportSeqRef = useRef(0);

  useLayoutEffect(() => {
    replaceDocumentRef.current = onReplaceDocument;
  }, [onReplaceDocument]);

  useLayoutEffect(() => {
    docImportSeqRef.current++;
  }, [documentRevision]);

  const syncSelectionState = () => {
    const el = textareaRef.current;
    if (!el || document.activeElement !== el) {
      setHasSelection(false);
      return;
    }
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    setHasSelection(end > start && el.value.slice(start, end).trim().length > 0);
  };

  useEffect(() => {
    const onSelectionChange = () => {
      const el = textareaRef.current;
      if (!el || document.activeElement !== el) {
        setHasSelection(false);
        return;
      }
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      setHasSelection(end > start && el.value.slice(start, end).trim().length > 0);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  const handleInsertTag = (prefix: string, suffix: string, defaultText = '') => {
    const el = textareaRef.current;
    if (!el) {
      onTextChange(text + `${prefix}${defaultText}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const selected = text.slice(start, end) || defaultText;
    const replacement = `${prefix}${selected}${suffix}`;
    const nextText = text.slice(0, start) + replacement + text.slice(end);
    onTextChange(nextText);
    setHasSelection(false);
    setTimeout(() => {
      el.focus();
      const newCursor = start + prefix.length + selected.length + suffix.length;
      el.setSelectionRange(newCursor, newCursor);
    }, 0);
  };

  const handleDocFileUpload = async (file: File) => {
    if (!isSupportedDocFile(file)) {
      alert(t('editor.unsupportedDoc', { name: file.name }));
      return;
    }
    const requestId = ++docImportSeqRef.current;
    try {
      const extractedText = await parseDocumentFile(file);
      if (requestId !== docImportSeqRef.current) return;
      if (!extractedText.trim()) {
        alert(t('editor.docEmpty', { name: file.name }));
        return;
      }
      replaceDocumentRef.current(extractedText, t('editor.docReplaceConfirm', { name: file.name }));
    } catch (err) {
      if (requestId !== docImportSeqRef.current) return;
      console.error('Failed to parse document:', err);
      const msg = err instanceof Error ? err.message : '';
      const isChunkFail = /Failed to fetch dynamically imported module|Import maps|Loading chunk/i.test(msg);
      alert(isChunkFail ? t('editor.docChunkFail') : t('editor.docParseFail'));
    }
  };

  const hasText = text.length > 0;

  return (
    <aside
      className={`writing-pane ${isDraggingFile ? 'is-dragover' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          e.preventDefault();
          setIsDraggingFile(false);
          void handleDocFileUpload(e.dataTransfer.files[0]);
        } else {
          setIsDraggingFile(false);
        }
      }}
    >
      {/* Subtle non-blocking cue for first-visit untouched sample */}
      {isUntouchedSample && hasText && (
        <div className="sample-cue">
          <span>{t('studio.sampleCue')}</span>
          <button
            type="button"
            className="sample-cue-clear"
            onClick={() => {
              onClearWithUndo();
              textareaRef.current?.focus();
            }}
          >
            {t('common.clear')}
          </button>
        </div>
      )}

      {/* Contextual markup popover: only revealed when the user selects text */}
      {hasSelection && (
        <div
          className="selection-popover"
          role="toolbar"
          aria-label={t('editor.tagInsert')}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag('~~', '~~', t('editor.insertWord.typo'))}
            title={t('editor.tagScratchTitle')}
          >
            <s>{t('editor.tagScratch')}</s>
          </button>
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag(t('editor.token.delCorrect'), '[/del]', t('editor.insertWord.typo'))}
            title={t('editor.tagCorrectTitle')}
          >
            {t('editor.tagCorrect')}
          </button>
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag('[u]', '[/u]', t('editor.insertWord.keyword'))}
            title={t('editor.tagUnderlineTitle')}
          >
            <u>{t('editor.tagUnderline')}</u>
          </button>
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag('[circle]', '[/circle]', t('editor.insertWord.keyword'))}
            title={t('editor.tagCircleTitle')}
          >
            {t('editor.tagCircle')}
          </button>
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag('[box]', '[/box]', t('editor.insertWord.boxed'))}
            title={t('editor.tagBoxTitle')}
          >
            {t('editor.tagBox')}
          </button>
          <button
            type="button"
            className="selection-chip"
            onClick={() => handleInsertTag('[right]', '[/right]', t('editor.insertWord.signature'))}
            title={t('editor.tagRightTitle')}
          >
            {t('editor.tagRight')}
          </button>
        </div>
      )}

      <div className="writing-body">
        <textarea
          ref={textareaRef}
          id="document-text"
          dir="auto"
          className="writing-textarea"
          aria-label={t('editor.textTitle')}
          placeholder={t('editor.textareaPlaceholder')}
          value={text}
          onChange={(e) => {
            onTextChange(e.target.value);
            setHasSelection(false);
          }}
          onSelect={syncSelectionState}
          onKeyUp={syncSelectionState}
          onMouseUp={syncSelectionState}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && hasSelection) {
              setHasSelection(false);
            }
          }}
        />

        {isDraggingFile && (
          <div className="writing-drop-overlay" aria-hidden="true">
            <FileUp size={24} />
            <span>{t('editor.importFile')} (.docx, .txt, .md)</span>
          </div>
        )}
      </div>

      {/* Single quiet footer bar */}
      <div className="writing-footer">
        <div className="writing-footer-actions">
          <button
            type="button"
            className="ghost-action"
            onClick={() => fileInputRef.current?.click()}
            title={`${t('editor.importFile')} (.docx, .txt, .md)`}
          >
            <FileUp size={14} aria-hidden="true" />
            <span>{t('studio.importShort')}</span>
          </button>
          {hasText && !isUntouchedSample && (
            <button
              type="button"
              className="ghost-action"
              onClick={() => {
                onClearWithUndo();
                textareaRef.current?.focus();
              }}
              title={t('editor.clearTitle')}
            >
              <X size={14} aria-hidden="true" />
              <span>{t('common.clear')}</span>
            </button>
          )}
        </div>

        <span className="writing-stats">
          {t('app.stats', { chars: totalChars, pages: totalPages })}
        </span>

        <input
          type="file"
          ref={fileInputRef}
          style={{ display: 'none' }}
          accept=".docx,.txt,.md"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              void handleDocFileUpload(e.target.files[0]);
            }
            e.target.value = '';
          }}
        />
      </div>
    </aside>
  );
};
