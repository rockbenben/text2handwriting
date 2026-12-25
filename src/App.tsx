import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Header } from './components/Header';
import { WritingPane } from './components/WritingPane';
import { PreviewPanel } from './components/PreviewPanel';
import { InspectorDrawer, type InspectorTab } from './components/InspectorDrawer';
import { UndoToast } from './components/UndoToast';
import { PRESET_TEMPLATES, type PresetTemplate } from './engine/presets';
import { BUILTIN_FONTS, type FontOption, deduplicateFontList } from './engine/fontLoader';
import { typesetText } from './engine/typeset';
import { hasArabicLetters } from './engine/arabicLayout';
import { createShapedTextMeasurer } from './engine/paper';
import {
  composeOutputPage,
  exportCanvasAsImage,
  exportAllPagesAsZip,
  printPageImage,
  getPdfPageFormat,
} from './engine/exporter';
import type { DoodleMap, DoodleStroke, PaperConfig, HandwritingConfig } from './engine/types';
import {
  loadStoredSettings,
  loadStoredCustomFonts,
  saveStoredCustomFonts,
} from './engine/storage';
import { useDraftPersistence } from './useDraftPersistence';
import { usePaperBackground } from './usePaperBackground';

type OutputFormat = 'png' | 'jpeg' | 'zip' | 'pdf' | 'print';

const outputErrors = {
  png: 'errors.exportFailed',
  jpeg: 'errors.exportFailed',
  zip: 'errors.zipExportFailed',
  pdf: 'errors.pdfExportFailed',
  print: 'errors.printFailed',
} as const;

export function App() {
  const { t } = useTranslation();
  const [mobilePreview, setMobilePreview] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab | null>(null);
  const isInspectorOpen = inspectorTab !== null;
  const toggleInspector = () => setInspectorTab((tab) => tab && tab !== 'presets' ? null : 'handwriting');
  const togglePresets = () => setInspectorTab((tab) => tab === 'presets' ? null : 'presets');
  const [showMarginGuides, setShowMarginGuides] = useState(false);
  const [isDraggingMargins, setIsDraggingMargins] = useState(false);
  const markupDialogRef = useRef<HTMLDialogElement>(null);
  const inspectorButtonRef = useRef<HTMLButtonElement>(null);

  const defaultPreset = PRESET_TEMPLATES[0];
  const initialSettings = useMemo(() => loadStoredSettings(), []);

  const [text, setText] = useState<string>(() => {
    if (initialSettings.storedText !== null) return initialSettings.text;
    return t(`samples.${PRESET_TEMPLATES[0].id}`, { defaultValue: initialSettings.text });
  });
  const [isUntouchedSample, setIsUntouchedSample] = useState<boolean>(
    () => initialSettings.storedText === null
  );
  const [undoSnapshot, setUndoSnapshot] = useState<{ text: string; doodles: DoodleMap } | null>(null);

  const [paper, setPaper] = useState<PaperConfig>(() => initialSettings.paper);
  const [handwriting, setHandwriting] = useState<HandwritingConfig>(() => initialSettings.handwriting);
  const [fontList, setFontList] = useState<FontOption[]>(() => {
    const savedCustom = loadStoredCustomFonts();
    if (savedCustom.length > 0) {
      return deduplicateFontList([...BUILTIN_FONTS, ...savedCustom]);
    }
    return BUILTIN_FONTS;
  });
  const [activePresetId, setActivePresetId] = useState<string>(() => initialSettings.activePresetId);

  const [currentPageIndex, setCurrentPageIndex] = useState<number>(0);
  const [exportScale, setExportScale] = useState<number>(() => initialSettings.exportScale);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | undefined>();

  const [doodles, setDoodles] = useState<DoodleMap>({});
  const [documentRevision, setDocumentRevision] = useState(0);

  const handleDoodlesChange = (pageIndex: number, strokes: DoodleStroke[]) => {
    setDoodles((prev) => {
      const next = { ...prev };
      if (strokes.length === 0) {
        delete next[pageIndex];
      } else {
        next[pageIndex] = strokes;
      }
      return next;
    });
  };

  const draft = useMemo(
    () => ({
      text,
      paper,
      handwriting,
      exportScale,
      activePresetId,
    }),
    [text, paper, handwriting, exportScale, activePresetId]
  );
  const draftStatus = useDraftPersistence(draft, initialSettings.storedText);

  const { load: loadBackground, image: customImage } = usePaperBackground(paper.customImageUrl);

  const shapesText = useMemo(() => hasArabicLetters(text), [text]);
  const [fontRevision, setFontRevision] = useState(0);
  useEffect(() => {
    if (!shapesText || !document.fonts) return;
    const refreshFontMetrics = () => setFontRevision((revision) => revision + 1);
    document.fonts.addEventListener('loadingdone', refreshFontMetrics);
    return () => document.fonts.removeEventListener('loadingdone', refreshFontMetrics);
  }, [shapesText]);

  const measureShapedText = useMemo(() => {
    if (shapesText) return createShapedTextMeasurer(handwriting.fontSize, handwriting.fontFamily);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Loaded font metrics can change without changing the CSS font string.
  }, [shapesText, handwriting.fontSize, handwriting.fontFamily, fontRevision]);

  const {
    type,
    width,
    height,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    lineSpacing,
    gridCols,
    gridRows,
  } = paper;

  const {
    fontFamily,
    fontSize,
    fontSizeVariance,
    lineHeight,
    lineHeightVariance,
    letterSpacing,
    letterSpacingVariance,
    rotationVariance,
    xVariance,
    yVariance,
    strokeWidthVariance,
    opacityVariance,
    lineTiltVariance,
    paragraphIndent,
    alignToLines,
    seed,
    scratchOutProbability,
    scratchOutStyle,
    scratchOutShowCorrection,
    scratchOutUseCaret,
    scratchOutCorrectionPosition,
    scratchOutSmartAvoidance,
    annotationProbability,
    annotationStyle,
    positionDisarray,
    strokeRoughness,
    edgeCrowding,
    glyphVariance,
    wristArc,
    fatigueEffect,
    inkSplatterProbability,
    smartSignatureAlign,
  } = handwriting;

  // Keep layout memoization bound strictly to geometry & stochastic fields so purely visual
  // adjustments (inkColor, penType, inkBleed, correction/annotation color, brightness, vignette,
  // shadow) never trigger expensive re-typesetting across multi-page drafts.
  const typesetResult = useMemo(() => {
    return typesetText(
      text,
      {
        type,
        width,
        height,
        marginTop,
        marginBottom,
        marginLeft,
        marginRight,
        lineSpacing,
        gridCols,
        gridRows,
      },
      {
        fontFamily,
        fontSize,
        fontSizeVariance,
        lineHeight,
        lineHeightVariance,
        letterSpacing,
        letterSpacingVariance,
        rotationVariance,
        xVariance,
        yVariance,
        strokeWidthVariance,
        opacityVariance,
        lineTiltVariance,
        inkColor: '#1e293b',
        paragraphIndent,
        alignToLines,
        seed,
        scratchOutProbability,
        scratchOutStyle,
        scratchOutShowCorrection,
        scratchOutUseCaret,
        scratchOutCorrectionPosition,
        scratchOutSmartAvoidance,
        annotationProbability,
        annotationStyle,
        positionDisarray,
        strokeRoughness,
        edgeCrowding,
        glyphVariance,
        wristArc,
        fatigueEffect,
        inkSplatterProbability,
        smartSignatureAlign,
      },
      measureShapedText
    );
  }, [
    text,
    measureShapedText,
    type,
    width,
    height,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    lineSpacing,
    gridCols,
    gridRows,
    fontFamily,
    fontSize,
    fontSizeVariance,
    lineHeight,
    lineHeightVariance,
    letterSpacing,
    letterSpacingVariance,
    rotationVariance,
    xVariance,
    yVariance,
    strokeWidthVariance,
    opacityVariance,
    lineTiltVariance,
    paragraphIndent,
    alignToLines,
    seed,
    scratchOutProbability,
    scratchOutStyle,
    scratchOutShowCorrection,
    scratchOutUseCaret,
    scratchOutCorrectionPosition,
    scratchOutSmartAvoidance,
    annotationProbability,
    annotationStyle,
    positionDisarray,
    strokeRoughness,
    edgeCrowding,
    glyphVariance,
    wristArc,
    fatigueEffect,
    inkSplatterProbability,
    smartSignatureAlign,
  ]);

  if (currentPageIndex >= typesetResult.totalPages) {
    setCurrentPageIndex(Math.max(0, typesetResult.totalPages - 1));
  }

  const currentPage = typesetResult.pages[currentPageIndex] || null;

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    if (isUntouchedSample) setIsUntouchedSample(false);
    if (undoSnapshot) setUndoSnapshot(null);
  };

  const handleShuffleSeed = () => {
    const newSeed = Math.floor(Math.random() * 900000) + 1000;
    setHandwriting((prev) => ({
      ...prev,
      seed: newSeed,
    }));
  };

  const localizedSample = (preset: PresetTemplate): string =>
    t(`samples.${preset.id}`, { defaultValue: preset.sampleText });

  const replaceDocument = (nextText: string, confirmation: string): boolean => {
    const hasDoodles = Object.keys(doodles).length > 0;
    const requiresConfirmation = hasDoodles || (text.trim() !== '' && text !== nextText);
    const message = hasDoodles ? `${confirmation}\n\n${t('confirm.replaceDoodles')}` : confirmation;
    if (requiresConfirmation && !window.confirm(message)) return false;

    setText(nextText);
    setDoodles({});
    setCurrentPageIndex(0);
    setDocumentRevision((revision) => revision + 1);
    setIsUntouchedSample(false);
    setUndoSnapshot(null);
    return true;
  };

  // One-click Clear with reversible Undo Toast (zero blocking native confirm)
  const handleClearWithUndo = () => {
    if (!text && Object.keys(doodles).length === 0) return;
    setUndoSnapshot({ text, doodles });
    setText('');
    setDoodles({});
    setCurrentPageIndex(0);
    setDocumentRevision((revision) => revision + 1);
    setIsUntouchedSample(false);
  };

  const handleCloseInspector = useCallback(() => {
    setInspectorTab(null);
    setIsDraggingMargins(false);
  }, []);

  const handleDismissUndo = useCallback(() => {
    setUndoSnapshot(null);
  }, []);

  const handleUndoClear = () => {
    if (!undoSnapshot) return;
    setText(undoSnapshot.text);
    setDoodles(undoSnapshot.doodles);
    setDocumentRevision((revision) => revision + 1);
    setUndoSnapshot(null);
  };

  // Style switching is strictly decoupled from document text: it NEVER overwrites user text.
  const handleSelectLook = (presetId: string) => {
    const preset = PRESET_TEMPLATES.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setPaper({ ...preset.paper });
    setHandwriting({ ...preset.handwriting });
  };

  const handleResetActiveLook = () => {
    const preset = PRESET_TEMPLATES.find((p) => p.id === activePresetId) || defaultPreset;
    setPaper({ ...preset.paper });
    setHandwriting({ ...preset.handwriting });
  };

  const handleLoadSample = () => {
    const currentPreset = PRESET_TEMPLATES.find((p) => p.id === activePresetId) || defaultPreset;
    replaceDocument(localizedSample(currentPreset), t('confirm.resetSample'));
  };

  const handleAddCustomFont = (font: FontOption) => {
    if (!font || !font.family) {
      console.warn('Ignored invalid custom font entry', font);
      return;
    }
    setFontList((prev) => {
      const updated = [font, ...prev];
      saveStoredCustomFonts(updated);
      return updated;
    });
  };

  const handleAddMultipleFonts = (newFonts: FontOption[]) => {
    const valid = (newFonts || []).filter((f) => f && f.family);
    if (valid.length === 0) return;
    setFontList((prev) => {
      const updated = deduplicateFontList([...prev, ...valid]);
      saveStoredCustomFonts(updated);
      return updated;
    });
  };

  const runOutput = async (format: OutputFormat) => {
    if (!currentPage || isExporting) return;
    const snapshot = {
      page: currentPage,
      pages: typesetResult.pages,
      paper,
      handwriting,
      scale: exportScale,
      doodles,
    };
    const fileBaseName = t('file.baseName');
    const trackProgress = (current: number, total: number) => setExportProgress({ current, total });
    if (format !== 'print') setIsExporting(true);
    if (format === 'pdf' || format === 'zip') trackProgress(0, snapshot.pages.length);

    try {
      const [background] = await Promise.all([loadBackground?.(), document.fonts?.ready]);
      const composition = { ...snapshot, customImage: background };
      if (format === 'zip') {
        await exportAllPagesAsZip(snapshot.pages, composition, trackProgress, fileBaseName);
        return;
      }
      if (format === 'pdf') {
        const { exportAllPagesAsPdf } = await import('./engine/pdfExporter');
        await exportAllPagesAsPdf(snapshot.pages, composition, trackProgress, fileBaseName);
        return;
      }

      const offscreen = document.createElement('canvas');
      composeOutputPage(offscreen, snapshot.page, composition);
      if (format === 'print') {
        const { size, width: pageW, height: pageH } = snapshot.paper;
        const { widthMm, heightMm } = getPdfPageFormat(size, pageW, pageH);
        await printPageImage(offscreen.toDataURL('image/png'), widthMm, heightMm);
        return;
      }

      const ext = format === 'jpeg' ? 'jpg' : 'png';
      const filename = t('file.pageName', {
        base: fileBaseName,
        page: snapshot.page.pageIndex + 1,
        timestamp: Date.now(),
        ext,
      });
      await exportCanvasAsImage(offscreen, filename, format, 0.95);
    } catch (err) {
      console.error(`Could not output ${format}:`, err);
      alert(t(outputErrors[format]));
    } finally {
      if (format !== 'print') {
        setIsExporting(false);
        setExportProgress(undefined);
      }
    }
  };

  return (
    <div className="app-frame">
      <div className="app-shell">
        <Header
          activePresetId={activePresetId}
          onSelectLook={handleSelectLook}
          isInspectorOpen={isInspectorOpen}
          onToggleInspector={toggleInspector}
          onTogglePresets={togglePresets}
          presetsOpen={inspectorTab === 'presets'}
          inspectorButtonRef={inspectorButtonRef}
          exportScale={exportScale}
          onSetExportScale={setExportScale}
          onExportCurrentPage={runOutput}
          onExportAllZip={() => runOutput('zip')}
          onExportAllPdf={() => runOutput('pdf')}
          onPrint={() => runOutput('print')}
          onShowMarkup={() => {
            if (window.matchMedia('(max-width: 900px)').matches) {
              setMobilePreview(false);
              handleCloseInspector();
            }
            markupDialogRef.current?.showModal();
          }}
          onLoadSample={handleLoadSample}
          isExporting={isExporting}
          totalPages={typesetResult.totalPages}
          mobilePreview={mobilePreview}
          onSetMobilePreview={setMobilePreview}
        />

        {draftStatus && (
          <div className="draft-save-status" role="status">
            {t(draftStatus === 'conflict' ? 'errors.draftConflict' : 'errors.draftSaveFailed')}
          </div>
        )}

        <div
          className={`app-main ${isInspectorOpen ? 'has-inspector' : ''}`}
          data-mobile-view={mobilePreview ? 'preview' : 'editor'}
        >
          <WritingPane
            markupDialogRef={markupDialogRef}
            text={text}
            onTextChange={handleTextChange}
            onClearWithUndo={handleClearWithUndo}
            onReplaceDocument={replaceDocument}
            documentRevision={documentRevision}
            isUntouchedSample={isUntouchedSample}
            totalChars={typesetResult.totalChars}
            totalPages={typesetResult.totalPages}
          />

          <PreviewPanel
            currentPage={currentPage}
            layoutToken={typesetResult}
            documentRevision={documentRevision}
            currentPageIndex={currentPageIndex}
            totalPages={typesetResult.totalPages}
            onPageChange={setCurrentPageIndex}
            paper={paper}
            handwriting={handwriting}
            customImage={customImage}
            isExporting={isExporting}
            exportProgress={exportProgress}
            doodles={doodles[currentPageIndex] ?? []}
            onDoodlesChange={(strokes) => handleDoodlesChange(currentPageIndex, strokes)}
            onShuffleSeed={handleShuffleSeed}
            showMarginGuides={showMarginGuides}
            isDraggingMargins={isDraggingMargins}
            activePresetId={activePresetId}
            onSelectLook={handleSelectLook}
            onToggleInspector={toggleInspector}
            onTogglePresets={togglePresets}
            presetsOpen={inspectorTab === 'presets'}
            isInspectorOpen={isInspectorOpen}
          />

          <InspectorDrawer
            isOpen={isInspectorOpen}
            activeTab={inspectorTab ?? 'handwriting'}
            setActiveTab={setInspectorTab}
            onClose={handleCloseInspector}
            triggerRef={inspectorButtonRef}
            paper={paper}
            onPaperChange={setPaper}
            handwriting={handwriting}
            onHandwritingChange={setHandwriting}
            fontList={fontList}
            onAddCustomFont={handleAddCustomFont}
            onAddMultipleFonts={handleAddMultipleFonts}
            activePresetId={activePresetId}
            onSelectLook={handleSelectLook}
            onLoadSample={handleLoadSample}
            onResetLook={handleResetActiveLook}
            customImage={customImage}
            showMarginGuides={showMarginGuides}
            onShowMarginGuidesChange={setShowMarginGuides}
            onMarginDragChange={setIsDraggingMargins}
          />
        </div>
      </div>

      <UndoToast
        visible={undoSnapshot !== null}
        onUndo={handleUndoClear}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}

export default App;
