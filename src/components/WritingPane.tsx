import { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, X } from 'lucide-react';
import { parseDocumentFile, isSupportedDocFile } from '../engine/docParser';

interface WritingPaneProps {
  markupDialogRef: React.RefObject<HTMLDialogElement | null>;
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
  markupDialogRef,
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
  const toolbarRef = useRef<HTMLDivElement>(null);
  const replaceDocumentRef = useRef(onReplaceDocument);
  const docImportSeqRef = useRef(0);
  const pendingSelectionRef = useRef<{ pos: number; scrollTop: number } | null>(null);

  useLayoutEffect(() => {
    replaceDocumentRef.current = onReplaceDocument;
  }, [onReplaceDocument]);

  useLayoutEffect(() => {
    docImportSeqRef.current++;
  }, [documentRevision]);

  // Restore caret and scroll position before paint after inserting markup so long drafts never jump.
  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(pending.pos, pending.pos);
    el.scrollTop = pending.scrollTop;
  }, [text]);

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
      if (!el) {
        setHasSelection(false);
        return;
      }
      if (document.activeElement !== el) {
        if (!toolbarRef.current?.contains(document.activeElement)) {
          setHasSelection(false);
        }
        return;
      }
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      setHasSelection(end > start && el.value.slice(start, end).trim().length > 0);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  // Roving tabindex fallback for browsers without native focusgroup support.
  useEffect(() => {
    if (!hasSelection) return;
    const bar = toolbarRef.current;
    if (!bar || 'focusgroup' in HTMLElement.prototype || 'focusGroup' in HTMLElement.prototype) return;
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
    if (items.length === 0) return;

    items.forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLButtonElement | null;
      if (target && items.includes(target)) {
        items.forEach((btn) => {
          btn.tabIndex = btn === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (currentIdx === -1) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (currentIdx + (rtl ? -1 : 1) + items.length) % items.length;
      else if (e.key === 'ArrowLeft') nextIdx = (currentIdx + (rtl ? 1 : -1) + items.length) % items.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;

      if (nextIdx !== null) {
        e.preventDefault();
        items[nextIdx].focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [hasSelection]);

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g. Safari).
  useEffect(() => {
    const dialog = markupDialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [markupDialogRef]);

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
    pendingSelectionRef.current = {
      pos: start + prefix.length + selected.length + suffix.length,
      scrollTop: el.scrollTop,
    };
    onTextChange(nextText);
    setHasSelection(false);
  };

  const marks = [
    { name: 'Scratch', open: '~~', close: '~~', word: 'typo', demo: 'scratch' },
    { name: 'Correct', open: t('editor.token.delCorrect'), close: '[/del]', word: 'typo', demo: 'correct' },
    { name: 'Underline', open: '[u]', close: '[/u]', word: 'keyword', demo: 'underline' },
    { name: 'Circle', open: '[circle]', close: '[/circle]', word: 'keyword', demo: 'circle' },
    { name: 'Box', open: '[box]', close: '[/box]', word: 'boxed', demo: 'box' },
    { name: 'Right', open: '[right]', close: '[/right]', word: 'signature', demo: null },
  ];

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
      aria-label={t('editor.textTitle')}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHasSelection(false);
        }
      }}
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
              e.preventDefault();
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

      {/* Fixed-height footer: swaps in-place to contextual markup actions on selection so textarea never shifts */}
      <div className={`writing-footer ${hasSelection ? 'has-selection' : ''}`}>
        {hasSelection ? (
          <div
            ref={toolbarRef}
            className="selection-popover"
            role="toolbar"
            aria-label={t('editor.tagInsert')}
            aria-controls="document-text"
            {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
            onMouseDown={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setHasSelection(false);
                textareaRef.current?.focus({ preventScroll: true });
              }
            }}
          >
            {marks.map(({ name, open, close, word }) => (
              <button
                key={name}
                type="button"
                className="selection-chip"
                onClick={() => handleInsertTag(open, close, t(`editor.insertWord.${word}`))}
                title={t(`editor.tag${name}Title`)}
              >
                {t(`editor.tag${name}`)}
              </button>
            ))}
          </div>
        ) : (
          <>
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
              {hasText && (
                <button
                  type="button"
                  className="ghost-action"
                  onClick={() => {
                    onClearWithUndo();
                    textareaRef.current?.focus();
                  }}
                  title={isUntouchedSample ? t('studio.sampleCue') : t('editor.clearTitle')}
                >
                  <X size={14} aria-hidden="true" />
                  <span>{t('common.clear')}</span>
                </button>
              )}
            </div>

            <span className="writing-stats" title={isUntouchedSample ? t('studio.sampleCue') : undefined}>
              {t('app.stats', { chars: totalChars, pages: totalPages })}
            </span>
          </>
        )}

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
      <dialog
        className="markup-guide"
        ref={markupDialogRef}
        aria-labelledby="markup-title"
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="section-row">
          <h2 id="markup-title" className="markup-guide-title">{t('editor.tagHintSummary')}</h2>
          <button type="button" className="btn btn-icon" aria-label={t('preset.close')}
            onClick={() => markupDialogRef.current?.close()}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {marks.map(({ name, open, close, word, demo }) => (
          <button
            key={name}
            type="button"
            className="markup-example"
            onClick={() => {
              markupDialogRef.current?.close();
              handleInsertTag(open, close, t(`editor.insertWord.${word}`));
            }}
          >
            <span>{demo ? t(`editor.tagDesc${name}`) : t('editor.tagRight')}</span>
            <code dir="auto">
              {demo ? t(`editor.tagDemo.${demo}`) : t('editor.supportsRightTag')}
              {name === 'Scratch' && ` · ${t('editor.tagDemo.del')}`}
            </code>
          </button>
        ))}
      </dialog>
    </aside>
  );
};
