import { useState, useRef, useMemo, useLayoutEffect, useEffect, useId, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { X, RotateCcw } from 'lucide-react';
import type { PaperConfig, HandwritingConfig } from '../engine/types';
import { loadCustomFontFromFile, createCustomFontOption, type FontOption } from '../engine/fontLoader';
import { scanLocalSystemFonts } from '../engine/fontScanner';
import { calculatePaperDimensionsFromImage } from '../engine/paper';
import { CUSTOM_BG_PERSIST_MAX_CHARS } from '../engine/storage';
import { HandwritingInspector } from './inspector/HandwritingInspector';
import { PaperInspector } from './inspector/PaperInspector';
import { PresetsInspector } from './inspector/PresetsInspector';

function compressPaperPhoto(img: HTMLImageElement, originalUrl: string): string {
  if (originalUrl.length <= CUSTOM_BG_PERSIST_MAX_CHARS) return originalUrl;

  const attempts = [
    { maxEdge: 2000, quality: 0.85 },
    { maxEdge: 1600, quality: 0.75 },
  ];

  try {
    for (const { maxEdge, quality } of attempts) {
      const longest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return originalUrl;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL('image/jpeg', quality);
      if (compressed.length <= CUSTOM_BG_PERSIST_MAX_CHARS) return compressed;
    }
  } catch (err) {
    console.warn('Background image compression failed, using the original:', err);
  }

  return originalUrl;
}

interface InspectorDrawerProps {
  isOpen: boolean;
  activeTab: InspectorTab;
  setActiveTab: (tab: InspectorTab) => void;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  paper: PaperConfig;
  onPaperChange: (paper: PaperConfig) => void;
  handwriting: HandwritingConfig;
  onHandwritingChange: (handwriting: HandwritingConfig) => void;
  fontList: FontOption[];
  onAddCustomFont: (font: FontOption) => void;
  onAddMultipleFonts: (fonts: FontOption[]) => void;
  activePresetId: string;
  onSelectLook: (presetId: string) => void;
  onLoadSample: () => void;
  onResetLook: () => void;
  customImage: HTMLImageElement | null;
  showMarginGuides: boolean;
  onShowMarginGuidesChange: (show: boolean) => void;
  onMarginDragChange: (dragging: boolean) => void;
}

export type InspectorTab = 'handwriting' | 'paper' | 'presets';
const INSPECTOR_TABS: readonly InspectorTab[] = ['handwriting', 'paper', 'presets'];

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  isOpen,
  activeTab,
  setActiveTab,
  onClose,
  triggerRef,
  paper,
  onPaperChange,
  handwriting,
  onHandwritingChange,
  fontList,
  onAddCustomFont,
  onAddMultipleFonts,
  activePresetId,
  onSelectLook,
  onLoadSample,
  onResetLook,
  customImage,
  showMarginGuides,
  onShowMarginGuidesChange,
  onMarginDragChange,
}) => {
  const { t } = useTranslation();
  const idPrefix = useId();
  const [customFontName, setCustomFontName] = useState('');
  const [fontSearch, setFontSearch] = useState('');
  const [isScanningFonts, setIsScanningFonts] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const fontInputRef = useRef<HTMLInputElement>(null);
  const bgImageInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Partial<Record<InspectorTab, HTMLButtonElement | null>>>({});

  const paperRef = useRef(paper);
  const handwritingRef = useRef(handwriting);
  const fontUploadSeqRef = useRef(0);
  const bgUploadSeqRef = useRef(0);

  useLayoutEffect(() => {
    paperRef.current = paper;
    handwritingRef.current = handwriting;
  }, [paper, handwriting]);

  // Capture whichever trigger (desktop header button or mobile preview button) opened the drawer
  // so focus returns to a visible element on close across all viewports.
  useLayoutEffect(() => {
    if (isOpen) {
      const active = document.activeElement;
      previousFocusRef.current = active instanceof HTMLElement ? active : null;
    }
  }, [isOpen]);

  const closeAndRestoreFocus = useCallback(() => {
    onClose();
    const target = previousFocusRef.current;
    if (target && target.isConnected && target.getClientRects().length > 0) {
      target.focus();
      return;
    }
    triggerRef.current?.focus();
  }, [onClose, triggerRef]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.stopPropagation();
      closeAndRestoreFocus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeAndRestoreFocus]);

  const handlePaperChange = (nextPaper: PaperConfig) => {
    paperRef.current = nextPaper;
    onPaperChange(nextPaper);
  };

  const handleHandwritingChange = (nextHandwriting: HandwritingConfig) => {
    handwritingRef.current = nextHandwriting;
    onHandwritingChange(nextHandwriting);
  };

  const handleScanFonts = async () => {
    setIsScanningFonts(true);
    setScanNotice(null);
    try {
      const result = await scanLocalSystemFonts();
      if (result.fonts.length > 0) {
        onAddMultipleFonts(result.fonts);
        setScanNotice(t('editor.scanFound', { count: result.totalFound }));
      } else {
        setScanNotice(t('editor.scanNone'));
      }
    } catch (e) {
      console.error('Scan fonts error:', e);
      setScanNotice(t('editor.scanFallback'));
    } finally {
      setIsScanningFonts(false);
    }
  };

  const filteredFonts = useMemo(() => {
    if (!fontSearch.trim()) return fontList;
    const q = fontSearch.toLowerCase().trim();
    const matches = fontList.filter(
      (f) => f.name.toLowerCase().includes(q) || f.family.toLowerCase().includes(q)
    );
    const selected = fontList.find((f) => f.family === handwriting.fontFamily);
    if (selected && !matches.some((f) => f.family === selected.family)) {
      return [selected, ...matches];
    }
    return matches;
  }, [fontList, fontSearch, handwriting.fontFamily]);

  const handleAddCustomFontName = () => {
    if (!customFontName.trim()) return;
    const opt = createCustomFontOption(customFontName.trim());
    onAddCustomFont(opt);
    handleHandwritingChange({
      ...handwritingRef.current,
      fontFamily: opt.family,
    });
    setCustomFontName('');
  };

  const handleFontFileUpload = async (file: File) => {
    const requestId = ++fontUploadSeqRef.current;
    try {
      const customFont = await loadCustomFontFromFile(file);
      if (requestId !== fontUploadSeqRef.current) return;
      onAddCustomFont(customFont);
      handleHandwritingChange({
        ...handwritingRef.current,
        fontFamily: customFont.family,
      });
    } catch (err) {
      if (requestId !== fontUploadSeqRef.current) return;
      console.error('Failed to load font:', err);
      alert(t('editor.fontLoadFail'));
    }
  };

  const handleBgImageUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      alert(t('editor.imageTypeFail', { name: file.name }));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      alert(t('editor.imageTooLarge'));
      return;
    }
    const requestId = ++bgUploadSeqRef.current;
    const reader = new FileReader();
    reader.onerror = () => {
      if (requestId !== bgUploadSeqRef.current) return;
      alert(t('editor.imageReadFail', { name: file.name }));
    };
    reader.onload = (e) => {
      const url = e.target?.result as string;
      const img = new Image();
      img.onerror = () => {
        if (requestId !== bgUploadSeqRef.current) return;
        alert(t('editor.imageDecodeFail', { name: file.name }));
      };
      img.onload = () => {
        if (requestId !== bgUploadSeqRef.current) return;
        const currentPaper = paperRef.current;
        const dims = calculatePaperDimensionsFromImage(
          img.naturalWidth,
          img.naturalHeight,
          currentPaper.width || 1200
        );
        handlePaperChange({
          ...currentPaper,
          type: 'custom',
          size: 'custom',
          hdPresetId: undefined,
          customImageUrl: compressPaperPhoto(img, url),
          customImageAspectRatio: dims.aspectRatio,
          width: dims.width,
          height: dims.height,
        });
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  const handleFitPaperToBackground = () => {
    const currentPaper = paperRef.current;
    if (!currentPaper.customImageUrl) return;
    if (customImage && customImage.naturalWidth > 0 && customImage.naturalHeight > 0) {
      const dims = calculatePaperDimensionsFromImage(
        customImage.naturalWidth,
        customImage.naturalHeight,
        currentPaper.width
      );
      handlePaperChange({
        ...currentPaper,
        size: 'custom',
        width: dims.width,
        height: dims.height,
        customImageAspectRatio: dims.aspectRatio,
      });
      return;
    }

    const requestId = ++bgUploadSeqRef.current;
    const targetUrl = currentPaper.customImageUrl;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (requestId !== bgUploadSeqRef.current) return;
      const latestPaper = paperRef.current;
      if (latestPaper.customImageUrl !== targetUrl) return;
      const dims = calculatePaperDimensionsFromImage(img.naturalWidth, img.naturalHeight, latestPaper.width);
      handlePaperChange({
        ...latestPaper,
        size: 'custom',
        width: dims.width,
        height: dims.height,
        customImageAspectRatio: dims.aspectRatio,
      });
    };
    img.src = targetUrl;
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = INSPECTOR_TABS.indexOf(activeTab);
    if (idx === -1) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + INSPECTOR_TABS.length) % INSPECTOR_TABS.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + INSPECTOR_TABS.length) % INSPECTOR_TABS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = INSPECTOR_TABS.length - 1;
    if (nextIdx === null) return;
    event.preventDefault();
    const nextTab = INSPECTOR_TABS[nextIdx];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  if (!isOpen) return null;

  const tabMeta: Array<{ id: InspectorTab; label: string }> = [
    { id: 'handwriting', label: t('studio.tabHandwritingShort') },
    { id: 'paper', label: t('studio.tabPaperShort') },
    { id: 'presets', label: t('header.presets') },
  ];

  return (
    <aside
      id="inspector-drawer"
      className="inspector-drawer"
      aria-label={t('studio.customize')}
    >
      <div className="inspector-header">
        <div
          className="inspector-tabs"
          role="tablist"
          aria-label={t('studio.customize')}
          onKeyDown={handleTabKeyDown}
        >
          {tabMeta.map(({ id, label }) => {
            const isSelected = activeTab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                id={`${idPrefix}-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`${idPrefix}-panel-${id}`}
                tabIndex={isSelected ? 0 : -1}
                className={`inspector-tab ${isSelected ? 'active' : ''}`}
                onClick={() => setActiveTab(id)}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="inspector-close"
          onClick={closeAndRestoreFocus}
          aria-label={t('preset.close')}
          title={t('preset.closeTitle')}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div
        id={`${idPrefix}-panel-${activeTab}`}
        key={activeTab}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-${activeTab}`}
        className="inspector-body"
      >
        {activeTab === 'handwriting' ? (
          <HandwritingInspector
            handwriting={handwriting}
            onHandwritingChange={handleHandwritingChange}
            paper={paper}
            customFontName={customFontName}
            setCustomFontName={setCustomFontName}
            fontSearch={fontSearch}
            setFontSearch={setFontSearch}
            isScanningFonts={isScanningFonts}
            scanNotice={scanNotice}
            fontInputRef={fontInputRef}
            handleScanFonts={handleScanFonts}
            handleAddCustomFontName={handleAddCustomFontName}
            handleFontFileUpload={handleFontFileUpload}
            filteredFonts={filteredFonts}
          />
        ) : activeTab === 'paper' ? (
          <PaperInspector
            paper={paper}
            onPaperChange={handlePaperChange}
            handwriting={handwriting}
            onHandwritingChange={handleHandwritingChange}
            bgImageInputRef={bgImageInputRef}
            handleBgImageUpload={handleBgImageUpload}
            onFitPaperToBackground={handleFitPaperToBackground}
            showMarginGuides={showMarginGuides}
            onShowMarginGuidesChange={onShowMarginGuidesChange}
            onMarginDragChange={onMarginDragChange}
          />
        ) : (
          <PresetsInspector
            activePresetId={activePresetId}
            onSelectLook={onSelectLook}
            onLoadSample={onLoadSample}
          />
        )}
      </div>

      <div className="inspector-footer">
        <button type="button" className="inspector-reset-btn" onClick={onResetLook}>
          <RotateCcw size={13} aria-hidden="true" />
          <span>{t('studio.resetStyle')}</span>
        </button>
      </div>
    </aside>
  );
};
