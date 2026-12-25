import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ShieldCheck,
  Download,
  Ellipsis,
  ChevronDown,
  FileText,
  Archive,
  Printer,
  Image as ImageIcon,
  Languages,
  LayoutGrid,
  SlidersHorizontal,
  CodeXml,
  RotateCcw,
  PenLine,
  Eye,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, FULLY_TRANSLATED } from '../i18n/languages';
import { setAppLanguage } from '../i18n';
import { QUICK_LOOK_IDS } from '../engine/presets';

const REPO_URL = 'https://github.com/rockbenben/text2handwriting';

const BrandMark: React.FC<{ size?: number }> = ({ size = 30 }) => (
  <svg
    className="brand-mark"
    width={size}
    height={size}
    viewBox="0 0 48 48"
    aria-hidden="true"
    focusable="false"
  >
    <rect width="48" height="48" rx="11" fill="#fdf6e9" />
    <rect width="48" height="48" rx="11" fill="none" stroke="#e8dcc4" strokeWidth="1" />
    <line x1="10.5" y1="7" x2="10.5" y2="41" stroke="#e2a8a4" strokeWidth="1.8" strokeLinecap="round" />
    <line x1="15" y1="14.5" x2="40" y2="14.5" stroke="#b9cede" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
    <line x1="15" y1="36" x2="40" y2="36" stroke="#b9cede" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
    <path
      d="M12 29 C 15 22, 19.5 20.5, 22.5 23.5 C 25.5 26.5, 23.5 30.5, 27.5 30 C 31.5 29.5, 32.5 24.5, 36.5 23.5 C 38.5 23, 40 23, 41.5 23.6"
      fill="none"
      stroke="#1e3a5f"
      strokeWidth="3.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M19 32 Q 21 30.5, 23 32 T 27 32 T 31 32"
      fill="none"
      stroke="#c0564e"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);

const GithubMark: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
  </svg>
);

interface HeaderProps {
  activePresetId: string;
  onSelectLook: (presetId: string) => void;
  isInspectorOpen: boolean;
  onToggleInspector: () => void;
  onTogglePresets: () => void;
  presetsOpen: boolean;
  inspectorButtonRef: React.RefObject<HTMLButtonElement | null>;
  exportScale: number;
  onSetExportScale: (scale: number) => void;
  onExportCurrentPage: (format: 'png' | 'jpeg') => void;
  onExportAllZip: () => void;
  onExportAllPdf: () => void;
  onPrint: () => void;
  onShowMarkup: () => void;
  onLoadSample: () => void;
  isExporting: boolean;
  totalPages: number;
  mobilePreview: boolean;
  onSetMobilePreview: (preview: boolean) => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePresetId,
  onSelectLook,
  isInspectorOpen,
  onToggleInspector,
  onTogglePresets,
  presetsOpen,
  inspectorButtonRef,
  exportScale,
  onSetExportScale,
  onExportCurrentPage,
  onExportAllZip,
  onExportAllPdf,
  onPrint,
  onShowMarkup,
  onLoadSample,
  isExporting,
  totalPages,
  mobilePreview,
  onSetMobilePreview,
}) => {
  const { t, i18n } = useTranslation();
  const [pendingLanguage, setPendingLanguage] = useState<{ code: string } | null>(null);
  const [openPanel, setOpenPanel] = useState<'more' | 'export' | null>(null);
  const showExportMenu = openPanel === 'export';
  const showMoreMenu = openPanel === 'more';
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const exportMenuButtonRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  const primaryFormat = totalPages > 1 ? 'pdf' : 'png';

  const handleLanguageChange = async (code: string) => {
    const selection = { code };
    setPendingLanguage(selection);
    try {
      await setAppLanguage(code);
    } catch (error) {
      console.error('Could not change language:', error);
    } finally {
      setPendingLanguage((current) => (current === selection ? null : current));
    }
  };

  useEffect(() => {
    function handleClickOutside(event: PointerEvent) {
      if (actionsRef.current && !actionsRef.current.contains(event.target as Node)) {
        setOpenPanel(null);
      }
    }
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  const handlePrimaryExport = () => {
    setOpenPanel(null);
    if (primaryFormat === 'pdf') {
      onExportAllPdf();
    } else {
      onExportCurrentPage('png');
    }
  };

  return (
    <header className="app-header">
      <div className="header-brand">
        <BrandMark size={28} />
        <h1 className="brand-title">{t('studio.brandShort')}</h1>
      </div>

      {/* Narrow screens (<=900px) switch between writing and preview in the same single header */}
      <div className="mobile-view-switch" role="group" aria-label={t('editor.workspaceEdit')}>
        <button
          type="button"
          className={`segment-btn ${!mobilePreview ? 'active' : ''}`}
          aria-pressed={!mobilePreview}
          onClick={() => onSetMobilePreview(false)}
        >
          <PenLine size={14} aria-hidden="true" />
          <span>{t('editor.workspaceEdit')}</span>
        </button>
        <button
          type="button"
          className={`segment-btn ${mobilePreview ? 'active' : ''}`}
          aria-pressed={mobilePreview}
          onClick={() => onSetMobilePreview(true)}
        >
          <Eye size={14} aria-hidden="true" />
          <span>{t('preview.title')}</span>
        </button>
      </div>

      {/* Center: 4 one-click style looks + Customize drawer toggle */}
      <nav className="header-looks" aria-label={t('header.presets')}>
        <div className="look-pills" role="group" aria-label={t('header.presets')}>
          {QUICK_LOOK_IDS.map((id) => {
            const isActive = activePresetId === id;
            return (
              <button
                key={id}
                type="button"
                className={`look-pill ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                onClick={() => onSelectLook(id)}
                title={t(`presetData.${id}.description`)}
              >
                {t(`studio.look_${id}`)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-secondary preset-trigger"
          aria-controls="inspector-drawer"
          aria-expanded={presetsOpen}
          aria-label={t('header.presets')}
          title={t('header.presetsTitle')}
          onClick={onTogglePresets}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>{t('header.presets')}</span>
        </button>
        <button
          ref={inspectorButtonRef}
          type="button"
          className={`btn btn-secondary customize-trigger ${isInspectorOpen && !presetsOpen ? 'active' : ''}`}
          aria-expanded={isInspectorOpen && !presetsOpen}
          aria-controls="inspector-drawer"
          onClick={onToggleInspector}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>{t('studio.customize')}</span>
        </button>
      </nav>

      {/* Right: Split Primary Export CTA + Overflow menu */}
      <div
        className="header-actions"
        ref={actionsRef}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !openPanel) return;
          event.preventDefault();
          setOpenPanel(null);
          (showExportMenu ? exportMenuButtonRef : moreButtonRef).current?.focus();
        }}
      >
        <div className="split-export">
          <button
            type="button"
            className="btn btn-primary split-export-main"
            onClick={handlePrimaryExport}
            disabled={isExporting}
            title={
              isExporting
                ? t('header.exporting')
                : primaryFormat === 'pdf'
                  ? t('header.exportPdf')
                  : t('preview.savePage')
            }
          >
            <Download size={14} aria-hidden="true" />
            <span>
              {isExporting
                ? t('header.exporting')
                : primaryFormat === 'pdf'
                  ? t('studio.downloadPdf')
                  : t('studio.downloadPng')}
            </span>
          </button>
          <button
            ref={exportMenuButtonRef}
            type="button"
            className="btn btn-primary split-export-toggle"
            aria-label={t('header.export')}
            aria-expanded={showExportMenu}
            aria-controls="export-options"
            onClick={() => setOpenPanel(showExportMenu ? null : 'export')}
            disabled={isExporting}
            title={t('header.export')}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>

          <div id="export-options" className="dropdown-menu" hidden={!showExportMenu}>
            <label className="export-quality">
              <span>{t('header.quality')}</span>
              <select
                aria-label={t('header.quality')}
                value={exportScale}
                onChange={(e) => onSetExportScale(Number(e.target.value))}
              >
                <option value="1">{t('header.qualityStandard')}</option>
                <option value="2">{t('header.qualityHigh')}</option>
                <option value="3">{t('header.qualityUltra')}</option>
              </select>
            </label>
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onExportCurrentPage('png');
              }}
            >
              <ImageIcon size={14} aria-hidden="true" />
              <span>{t('header.exportPng')}</span>
            </button>
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onExportCurrentPage('jpeg');
              }}
            >
              <ImageIcon size={14} aria-hidden="true" />
              <span>{t('header.exportJpg')}</span>
            </button>
            <hr className="dropdown-divider" />
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onExportAllPdf();
              }}
            >
              <FileText size={14} aria-hidden="true" />
              <span>{t('header.exportPdf')}</span>
            </button>
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onExportAllZip();
              }}
            >
              <Archive size={14} aria-hidden="true" />
              <span>{t('header.exportZip')}</span>
            </button>
            <hr className="dropdown-divider" />
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onPrint();
              }}
            >
              <Printer size={14} aria-hidden="true" />
              <span>{t('header.printPage')}</span>
            </button>
          </div>
        </div>

        <div className="header-more-wrap">
          <button
            type="button"
            ref={moreButtonRef}
            className="btn btn-secondary btn-icon"
            aria-label={t('common.more')}
            aria-expanded={showMoreMenu}
            aria-controls="header-more-menu"
            onClick={() => setOpenPanel(showMoreMenu ? null : 'more')}
            title={t('common.more')}
          >
            <Ellipsis size={17} aria-hidden="true" />
          </button>

          <div id="header-more-menu" className="dropdown-menu more-menu" hidden={!showMoreMenu}>
            <label className="more-language">
              <span className="more-language-head">
                <Languages size={14} aria-hidden="true" />
                <span>{t('header.languageTitle')}</span>
              </span>
              <select
                value={pendingLanguage?.code ?? i18n.language}
                onChange={(e) => void handleLanguageChange(e.target.value)}
                aria-label={t('header.languageTitle')}
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                    {FULLY_TRANSLATED.has(l.code) ? '' : ' (EN)'}
                  </option>
                ))}
              </select>
            </label>
            <hr className="dropdown-divider" />
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onShowMarkup();
              }}
            >
              <CodeXml size={14} aria-hidden="true" />
              <span>{t('editor.tagInsert')}</span>
            </button>
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                setOpenPanel(null);
                onLoadSample();
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>{t('editor.resetSample')}</span>
            </button>
            <a
              className="dropdown-item"
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpenPanel(null)}
            >
              <GithubMark size={14} />
              <span>{t('header.githubTitle')}</span>
            </a>
            <div className="more-privacy-note">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>{t('app.badge')}</span>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
