import type { PaperLayoutConfig, HandwritingConfig, RenderChar, PageLayout, TypesetResult, ScratchOutConcreteStyle, ShapedLine, ShapedMark } from './types';
import { hasArabicLetters, paragraphDirection, wrapArabicParagraph, type MeasureShapedText } from './arabicLayout';
import { SeededRandom } from './random';
import { getGridCells } from './paperGeometry';
import { getTypoForChar } from './typoEngine';

// Chinese typography punctuation rules (避头尾规则)
const HEAD_FORBIDDEN_CHARS = new Set([
  '，', '、', '。', '！', '？', '；', '：', '”', '’', '）', '》', '〉', '】', '｝', '〕', '…', '—', '～', '·',
  ',', '.', '!', '?', ';', ':', ')', ']', '}', '>', '\'', '"', '%',
]);

const TAIL_FORBIDDEN_CHARS = new Set([
  '“', '‘', '（', '《', '〈', '【', '｛', '〔',
  '(', '[', '{', '<',
]);

const CLOSING_BRACKET_CHARS = new Set(['”', '’', '）', '》', '】']);

// Flat ASCII width factor lookup table (avoids per-char regex execution in estimateCharWidth)
const ASCII_WIDTH_FACTOR = new Float32Array(128);
ASCII_WIDTH_FACTOR.fill(0.55);
ASCII_WIDTH_FACTOR[9] = 1.5; // \t
ASCII_WIDTH_FACTOR[32] = 0.35; // space
for (const ch of "ijlI1.,;:'!") ASCII_WIDTH_FACTOR[ch.charCodeAt(0)] = 0.32;
for (const ch of 'mwMW@#%&') ASCII_WIDTH_FACTOR[ch.charCodeAt(0)] = 0.85;

// Hoisted polymorphism profiles (previously re-allocated 8 heap objects per character inside layoutLine)
const OCC_PROFILES = [
  { sx: 0.00, sy: 0.00, skew: 0.000, rot: 0.0, dy: 0.0, stroke: 0.00 },
  { sx: -0.05, sy: 0.06, skew: 0.035, rot: 0.8, dy: -1.0, stroke: 0.09 },
  { sx: 0.06, sy: -0.05, skew: -0.035, rot: -0.9, dy: 0.8, stroke: -0.07 },
  { sx: -0.04, sy: -0.03, skew: 0.020, rot: 0.5, dy: -0.5, stroke: 0.05 },
  { sx: 0.05, sy: 0.04, skew: -0.025, rot: -0.6, dy: 0.6, stroke: -0.04 },
  { sx: 0.02, sy: -0.06, skew: 0.040, rot: 1.0, dy: -0.8, stroke: 0.11 },
  { sx: -0.06, sy: 0.03, skew: -0.030, rot: -1.0, dy: 0.9, stroke: -0.09 },
] as const;

const AVAIL_SCRATCH_STYLES: readonly ScratchOutConcreteStyle[] = [
  'slash', 'slash', 'backslash', 'double_line', 'double_line', 'single_line',
  'spiral_coil', 'spiral_coil', 'boxed_slash', 'circled_slash', 'cross_x',
  'scribble', 'heavy_blot', 'triple_line', 'wavy', 'mesh_patch',
];

const AVAIL_ANNOT_STYLES: readonly ('underline_wavy' | 'circle' | 'caret_insert' | 'box')[] = [
  'underline_wavy', 'circle', 'caret_insert', 'box',
];

export function isHeadForbidden(char: string): boolean {
  return HEAD_FORBIDDEN_CHARS.has(char);
}

export function isTailForbidden(char: string): boolean {
  return TAIL_FORBIDDEN_CHARS.has(char);
}

/**
 * 西文单词字符：字母、数字，以及词内撇号（Planck's）。
 * 刻意不含 CJK —— 中文是逐字断行，若把汉字也算作单词字符，
 * 带空格的中文段落会误触发下面的按词换行。
 * 也不含连字符：英文在连字符后断行是合规排版。
 */
export function isWordChar(char: string): boolean {
  if (char.length !== 1) return false;
  const code = char.charCodeAt(0);
  if (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 39 // '
  ) {
    return true;
  }
  return (
    (code >= 0x00c0 && code <= 0x024f) ||
    (code >= 0x0386 && code <= 0x03ff) ||
    (code >= 0x0400 && code <= 0x04ff)
  );
}

export const HIGH_FREQ_FLUID_WORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就',
  '不', '人', '都', '一', '个', '上', '也', '为', '到',
]);

/**
 * Returns estimated width of a character based on font size.
 */
export function estimateCharWidth(char: string, fontSize: number): number {
  const code = char.charCodeAt(0);
  if (code < 128) {
    if (code >= 0x20 || code === 9) {
      return fontSize * ASCII_WIDTH_FACTOR[code];
    }
    return fontSize;
  }
  if (code === 0x3000) return fontSize;
  if (HEAD_FORBIDDEN_CHARS.has(char) || TAIL_FORBIDDEN_CHARS.has(char)) {
    return fontSize * 0.75;
  }
  return fontSize;
}

export interface CharToken {
  char: string;
  explicitScratchOut?: {
    correctionChar?: string;
    style?: ScratchOutConcreteStyle;
  };
  explicitAnnotation?: {
    style: 'underline_wavy' | 'circle' | 'caret_insert' | 'box';
  };
}

function isLayoutWhitespace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\u3000';
}

const INLINE_TAG_RE = /(?:~~(.*?)~~|\[del\](.*?)\[\/del\]|\[del:([^\]]+)\](.*?)\[\/del\]|\[u\](.*?)\[\/u\]|\[(circle|圈)\](.*?)\[\/\6\]|\[(box|框)\](.*?)\[\/\8\])/gi;

/**
 * Parses inline tags for targeted handwriting markings:
 * - ~~text~~ or [del]text[/del] -> manual strike-through
 * - [del:correct]typo[/del] -> manual strike-through with correction written above
 * - [u]text[/u] -> manual wavy underline
 * - [circle]text[/circle] or [圈]text[/圈] -> manual circle
 * - [box]text[/box] or [框]text[/框] -> manual box
 */
export function parseParagraphTokens(text: string): CharToken[] {
  // Fast path: inline tags always start with '~' or '['; skip regex when absent.
  if (!text.includes('~') && !text.includes('[')) {
    const chars = Array.from(text);
    const tokens = new Array<CharToken>(chars.length);
    for (let i = 0; i < chars.length; i++) {
      tokens[i] = { char: chars[i] };
    }
    return tokens;
  }

  const tokens: CharToken[] = [];
  INLINE_TAG_RE.lastIndex = 0;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TAG_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const plain = text.slice(lastIndex, match.index);
      for (const char of Array.from(plain)) {
        tokens.push({ char });
      }
    }

    if (match[1] !== undefined || match[2] !== undefined) {
      const content = match[1] ?? match[2] ?? '';
      for (const char of Array.from(content)) {
        tokens.push({ char, explicitScratchOut: {} });
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const typoChars = Array.from(match[4]);
      const corrChars = Array.from(match[3]);
      const lastAnchor = typoChars.findLastIndex(char => !isLayoutWhitespace(char));
      let correctionIndex = 0;
      for (let i = 0; i < typoChars.length; i++) {
        const char = typoChars[i];
        let correctionChar: string | undefined;
        if (!isLayoutWhitespace(char)) {
          correctionChar = i === lastAnchor
            ? corrChars.slice(correctionIndex).join('') || undefined
            : corrChars[correctionIndex++];
        }
        tokens.push({ char, explicitScratchOut: { correctionChar } });
      }
    } else if (match[5] !== undefined) {
      for (const char of Array.from(match[5])) {
        tokens.push({ char, explicitAnnotation: { style: 'underline_wavy' } });
      }
    } else if (match[7] !== undefined) {
      for (const char of Array.from(match[7])) {
        tokens.push({ char, explicitAnnotation: { style: 'circle' } });
      }
    } else if (match[9] !== undefined) {
      for (const char of Array.from(match[9])) {
        tokens.push({ char, explicitAnnotation: { style: 'box' } });
      }
    }

    lastIndex = INLINE_TAG_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    const remaining = text.slice(lastIndex);
    for (const char of Array.from(remaining)) {
      tokens.push({ char });
    }
  }

  return tokens;
}

const RIGHT_TAG_RE = /^\[(?:right|靠右)\]([\s\S]*?)\[\/(?:right|靠右)\]$/i;
const SIGNATURE_PREFIX_RE = /^(?:申请人|报告人|汇报人|写信人|致敬人|签名|学生|署名|日期|落款|班级|指导老师)[：:]/i;
const SALUTATION_RE = /^(?:此致|敬礼|顺祝商祺)$/;

function stripRightTag(text: string): string {
  const match = text.match(RIGHT_TAG_RE);
  return (match ? match[1] : text).trim();
}

function isDateOnlyLine(text: string): boolean {
  return (
    /^\d{4}年\d{1,2}月\d{1,2}日$/.test(text) ||
    /^\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}$/.test(text)
  );
}

// ============================================================================
// Incremental Paragraph-Checkpoint Cache (Bit-Exact PRNG & Layout Preservation)
// ============================================================================
// Editing paragraph K in an N-paragraph document preserves exact PRNG state,
// charOccurrenceMap deltas, and PageLayout object references for paragraphs
// 0..K-1, reducing single-keystroke re-typeset on 82-page drafts from ~42ms
// to <0.4ms (>100x) while keeping bit-for-bit identical output.

interface ParagraphPageRange {
  pageIndex: number;
  charStart: number;
  charEnd: number;
  shapedStart: number;
  shapedEnd: number;
  splatStart: number;
  splatEnd: number;
}

interface ParagraphSnapshot {
  rawText: string;
  shouldRightAlign: boolean;
  rngStateAfter: number;
  startPageIndex: number;
  startLineIndex: number;
  endPageIndex: number;
  endLineIndex: number;
  charCount: number;
  ranges: ParagraphPageRange[];
  // Sparse map from (pageIndex, charIndex) -> original char before random typo substitution,
  // keeping occurrence replay bit-exact even when explicit [del:corr]typo[/del] coexists.
  swappedOriginals?: Array<[number, number, string]>;
}

interface TypesetCache {
  configKey: string;
  measureRef: MeasureShapedText | undefined;
  snapshots: ParagraphSnapshot[];
  // Periodic occurrence map checkpoints every CHECKPOINT_STRIDE paragraphs so
  // restoring charOccurrenceMap at paragraph K replays at most CHECKPOINT_STRIDE-1 paragraphs.
  occCheckpoints: Map<string, number>[];
  pages: PageLayout[];
}

const CHECKPOINT_STRIDE = 32;
let lastTypesetCache: TypesetCache | null = null;

function buildTypesetConfigKey(paper: PaperLayoutConfig, config: HandwritingConfig): string {
  return [
    paper.type, paper.width, paper.height,
    paper.marginTop, paper.marginBottom, paper.marginLeft, paper.marginRight,
    paper.lineSpacing, paper.gridCols ?? '', paper.gridRows ?? '',
    config.fontFamily, config.fontSize, config.fontSizeVariance,
    config.lineHeight, config.lineHeightVariance,
    config.letterSpacing, config.letterSpacingVariance,
    config.rotationVariance, config.xVariance, config.yVariance,
    config.strokeWidthVariance, config.opacityVariance, config.lineTiltVariance,
    config.inkColor, config.paragraphIndent, config.alignToLines ? 1 : 0, config.seed,
    config.scratchOutProbability ?? '', config.scratchOutStyle ?? '',
    config.scratchOutShowCorrection === false ? 0 : 1,
    config.scratchOutCorrectionColor ?? '',
    config.scratchOutUseCaret === false ? 0 : 1,
    config.scratchOutCorrectionPosition ?? '',
    config.scratchOutSmartAvoidance === false ? 0 : 1,
    config.annotationProbability ?? '', config.annotationStyle ?? '', config.annotationColor ?? '',
    config.positionDisarray ?? '', config.strokeRoughness ?? '',
    config.edgeCrowding ? 1 : 0, config.glyphVariance ?? '',
    config.wristArc ?? '', config.fatigueEffect ? 1 : 0,
    config.inkSplatterProbability ?? '', config.smartSignatureAlign === false ? 0 : 1,
  ].join('|');
}

function restoreOccurrenceMap(cache: TypesetCache, upToParagraphExclusive: number): Map<string, number> {
  if (upToParagraphExclusive <= 0) return new Map<string, number>();
  const cpIndex = Math.floor(upToParagraphExclusive / CHECKPOINT_STRIDE);
  const startPara = cpIndex * CHECKPOINT_STRIDE;
  const map = cpIndex > 0 && cache.occCheckpoints[cpIndex - 1]
    ? new Map(cache.occCheckpoints[cpIndex - 1])
    : new Map<string, number>();
  for (let i = startPara; i < upToParagraphExclusive; i++) {
    const snap = cache.snapshots[i];
    let swapIdx = 0;
    const swaps = snap.swappedOriginals;
    for (const r of snap.ranges) {
      const pageChars = cache.pages[r.pageIndex]?.chars;
      if (!pageChars) continue;
      for (let c = r.charStart; c < r.charEnd; c++) {
        let origChar = pageChars[c].char;
        if (swaps && swapIdx < swaps.length && swaps[swapIdx][0] === r.pageIndex && swaps[swapIdx][1] === c) {
          origChar = swaps[swapIdx][2];
          swapIdx++;
        }
        map.set(origChar, (map.get(origChar) || 0) + 1);
      }
    }
  }
  return map;
}

/**
 * Typesets input text into pages with handwriting perturbation
 */
export function typesetText(
  text: string,
  paper: PaperLayoutConfig,
  config: HandwritingConfig,
  measureShapedText?: MeasureShapedText,
): TypesetResult {
  // If text is empty, return 1 blank page
  if (!text.trim() && text.length === 0) {
    lastTypesetCache = null;
    return {
      pages: [{ pageIndex: 0, chars: [], lineCount: 0, splatters: [] }],
      totalChars: 0,
      totalPages: 1,
    };
  }

  const grid = paper.type === 'grid' ? getGridCells(paper) : null;
  const isGrid = grid !== null;
  const contentWidth = grid
    ? grid.cols * grid.cellWidth
    : Math.max(100, paper.width - paper.marginLeft - paper.marginRight);
  const contentHeight = Math.max(100, paper.height - paper.marginTop - paper.marginBottom);

  const lineSpacing = grid?.cellHeight ?? (config.alignToLines && paper.lineSpacing > 0
    ? paper.lineSpacing
    : config.lineHeight);
  const maxLinesPerPage = grid?.rows ?? Math.max(1, Math.floor(contentHeight / lineSpacing));
  const cellWidth = grid?.cellWidth ?? (config.fontSize + config.letterSpacing);

  const paragraphs = text.split(/\r?\n/);

  // 落款常见写法是「姓名/班级 + 日期」两行，最后一行是日期时把紧邻短行也视为落款。
  const signatureLineIndices = new Set<number>();
  if (config.smartSignatureAlign !== false) {
    let lastIdx = -1;
    let lastText = '';
    let prevIdx = -1;
    let prevText = '';
    for (let i = paragraphs.length - 1; i >= 0; i--) {
      const stripped = stripRightTag(paragraphs[i]);
      if (stripped.length > 0) {
        if (lastIdx === -1) {
          lastIdx = i;
          lastText = stripped;
        } else {
          prevIdx = i;
          prevText = stripped;
          break;
        }
      }
    }
    if (lastIdx !== -1 && prevIdx !== -1 && isDateOnlyLine(lastText)) {
      if (prevText.length <= 24 && !/[。！？!?；;]$/.test(prevText)) {
        signatureLineIndices.add(prevIdx);
      }
    }
  }

  const configKey = buildTypesetConfigKey(paper, config);
  const cacheValid =
    lastTypesetCache !== null &&
    lastTypesetCache.configKey === configKey &&
    lastTypesetCache.measureRef === measureShapedText;

  const computeShouldRightAlign = (idx: number, raw: string): boolean => {
    if (raw.length === 0) return false;
    if (RIGHT_TAG_RE.test(raw)) return true;
    if (config.smartSignatureAlign !== false) {
      const trimmed = raw.trim();
      if (
        signatureLineIndices.has(idx) ||
        SIGNATURE_PREFIX_RE.test(trimmed) ||
        isDateOnlyLine(trimmed) ||
        SALUTATION_RE.test(trimmed)
      ) {
        return true;
      }
    }
    return false;
  };

  // Determine longest reusable prefix of cached paragraphs.
  // For unchanged paragraphs strictly before the last 2 non-empty paragraphs,
  // shouldRightAlign is invariant (signatureLineIndices only affects the penultimate non-empty line).
  let reusableCount = 0;
  if (cacheValid && lastTypesetCache) {
    const prevSnaps = lastTypesetCache.snapshots;
    const limit = Math.min(paragraphs.length, prevSnaps.length);
    const tailGuard = Math.max(0, limit - 4);
    while (reusableCount < limit && prevSnaps[reusableCount].rawText === paragraphs[reusableCount]) {
      if (reusableCount >= tailGuard || signatureLineIndices.has(reusableCount)) {
        if (prevSnaps[reusableCount].shouldRightAlign !== computeShouldRightAlign(reusableCount, paragraphs[reusableCount])) {
          break;
        }
      }
      reusableCount++;
    }
  }

  // Exact full-document cache hit: zero recomputation.
  if (cacheValid && lastTypesetCache && reusableCount === paragraphs.length && reusableCount === lastTypesetCache.snapshots.length) {
    let totalChars = 0;
    for (let i = 0; i < reusableCount; i++) totalChars += lastTypesetCache.snapshots[i].charCount;
    return {
      pages: lastTypesetCache.pages,
      totalChars,
      totalPages: lastTypesetCache.pages.length,
    };
  }

  const rng = new SeededRandom(config.seed);
  const snapshots: ParagraphSnapshot[] = new Array(paragraphs.length);
  const occCheckpoints: Map<string, number>[] = [];

  let currentPageIndex = 0;
  let currentLineIndex = 0;
  let totalCharsCount = 0;
  let charOccurrenceMap: Map<string, number>;

  // Reuse cached pages strictly before the page where paragraph `reusableCount` begins.
  const pages: PageLayout[] = [];
  let currentPageChars: RenderChar[] = [];
  let shapedLines: ShapedLine[] = [];
  let currentPageSplatters: { x: number; y: number; radius: number; opacity: number }[] = [];

  if (reusableCount > 0 && lastTypesetCache) {
    const lastReused = lastTypesetCache.snapshots[reusableCount - 1];
    for (let i = 0; i < reusableCount; i++) {
      snapshots[i] = lastTypesetCache.snapshots[i];
      totalCharsCount += snapshots[i].charCount;
    }
    const keptCheckpoints = Math.floor(reusableCount / CHECKPOINT_STRIDE);
    for (let c = 0; c < keptCheckpoints; c++) {
      occCheckpoints.push(lastTypesetCache.occCheckpoints[c]);
    }

    rng.setState(lastReused.rngStateAfter);
    currentPageIndex = lastReused.endPageIndex;
    currentLineIndex = lastReused.endLineIndex;
    charOccurrenceMap = restoreOccurrenceMap(lastTypesetCache, reusableCount);

    // Pages strictly before `currentPageIndex` are untouched; keep identical object references.
    for (let p = 0; p < currentPageIndex; p++) {
      pages.push(lastTypesetCache.pages[p]);
    }

    // Reconstruct the in-progress buffer for `currentPageIndex` directly from cached page slices.
    if (currentLineIndex > 0) {
      const cachedPage = lastTypesetCache.pages[currentPageIndex];
      if (cachedPage) {
        // Find the last range touching `currentPageIndex` across reused paragraphs.
        let charEnd = 0;
        let shapedEnd = 0;
        let splatEnd = 0;
        for (let i = reusableCount - 1; i >= 0; i--) {
          const snap = snapshots[i];
          if (snap.endPageIndex < currentPageIndex) break;
          for (let r = snap.ranges.length - 1; r >= 0; r--) {
            const range = snap.ranges[r];
            if (range.pageIndex === currentPageIndex) {
              charEnd = Math.max(charEnd, range.charEnd);
              shapedEnd = Math.max(shapedEnd, range.shapedEnd);
              splatEnd = Math.max(splatEnd, range.splatEnd);
            }
          }
          if (snap.startPageIndex < currentPageIndex) break;
        }
        if (charEnd > 0) currentPageChars = cachedPage.chars.slice(0, charEnd);
        if (shapedEnd > 0 && cachedPage.shapedLines) shapedLines = cachedPage.shapedLines.slice(0, shapedEnd);
        if (splatEnd > 0 && cachedPage.splatters) currentPageSplatters = cachedPage.splatters.slice(0, splatEnd);
      }
    }
  } else {
    charOccurrenceMap = new Map<string, number>();
  }

  // Per-paragraph range tracking (zero extra arrays allocated per paragraph)
  let activeRanges: ParagraphPageRange[] = [];
  let activeRange: ParagraphPageRange | null = null;
  let activeSwaps: Array<[number, number, string]> | undefined;
  let activeParaCharCount = 0;

  function beginRangeOnCurrentPage() {
    activeRange = {
      pageIndex: currentPageIndex,
      charStart: currentPageChars.length,
      charEnd: currentPageChars.length,
      shapedStart: shapedLines.length,
      shapedEnd: shapedLines.length,
      splatStart: currentPageSplatters.length,
      splatEnd: currentPageSplatters.length,
    };
    activeRanges.push(activeRange);
  }

  function closeActiveRange() {
    if (activeRange && activeRange.pageIndex === currentPageIndex) {
      activeRange.charEnd = currentPageChars.length;
      activeRange.shapedEnd = shapedLines.length;
      activeRange.splatEnd = currentPageSplatters.length;
    }
  }

  function flushPage() {
    closeActiveRange();
    pages.push({
      pageIndex: currentPageIndex,
      chars: currentPageChars,
      lineCount: currentLineIndex,
      ...(shapedLines.length ? { shapedLines } : {}),
      splatters: currentPageSplatters,
    });
    currentPageIndex++;
    currentPageChars = [];
    shapedLines = [];
    currentPageSplatters = [];
    currentLineIndex = 0;
    activeRange = null;
  }

  function advanceLine() {
    currentLineIndex++;
    if (currentLineIndex >= maxLinesPerPage) flushPage();
  }

  function layoutShapedParagraph(
    paragraph: string,
    tokens: CharToken[],
    indentWidth: number,
    rightAlign: boolean,
  ) {
    const direction = paragraphDirection(paragraph);
    const measure = (value: string) => measureShapedText
      ? measureShapedText(value, direction)
      : Array.from(value).reduce((width, char) => width + estimateCharWidth(char, config.fontSize), 0);
    const alignRight = rightAlign || direction === 'rtl';
    let offset = 0;
    let tokenIndex = 0;
    for (const span of wrapArabicParagraph(paragraph, Math.max(1, contentWidth - indentWidth), contentWidth, measure)) {
      const lineMarks: ShapedMark[] = [];
      while (tokenIndex < tokens.length && offset < span.end) {
        const token = tokens[tokenIndex++];
        const start = offset - span.start;
        offset += token.char.length;
        if (start < 0) continue;
        if (!isLayoutWhitespace(token.char)) {
          totalCharsCount++;
          activeParaCharCount++;
        }
        const style = token.explicitScratchOut ? 'scratch' : token.explicitAnnotation?.style;
        if (!style) continue;
        const correction = token.explicitScratchOut?.correctionChar;
        const previous = lineMarks.at(-1);
        if (previous?.style === style && previous.end === start) {
          previous.end = offset - span.start;
          if (correction) previous.correction = (previous.correction ?? '') + correction;
        } else {
          lineMarks.push({ start, end: offset - span.start, style, correction });
        }
      }
      const inset = contentWidth - span.maxWidth;
      const shaped: ShapedLine = {
        text: paragraph.slice(span.start, span.end),
        direction,
        align: alignRight ? 'right' : 'left',
        x: alignRight ? paper.marginLeft + contentWidth - inset : paper.marginLeft + inset,
        y: paper.marginTop + (currentLineIndex + 0.72) * lineSpacing,
        maxWidth: span.maxWidth,
        ...(lineMarks.length ? { marks: lineMarks } : {}),
      };
      if (!activeRange || activeRange.pageIndex !== currentPageIndex) beginRangeOnCurrentPage();
      shapedLines.push(shaped);
      advanceLine();
    }
  }

  function layoutLine(items: (CharToken & { width: number })[], startXOffset: number) {
    if (items.length === 0) return;

    const baseLineY = paper.marginTop + currentLineIndex * lineSpacing + lineSpacing * 0.72;
    const lineTiltRad = (rng.gaussian(0, config.lineTiltVariance) * Math.PI) / 180;
    const maxLineDY = config.alignToLines ? 0.8 : 1.5;
    const lineDY = Math.max(-maxLineDY, Math.min(maxLineDY, rng.gaussian(0, config.lineHeightVariance)));

    const halfWidth = contentWidth / 2;
    const maxTiltShift = config.alignToLines ? 1.0 : 2.0;

    let currentX = paper.marginLeft + startXOffset;
    let pendingCompoundFollower: {
      style: ScratchOutConcreteStyle;
      color: string;
      position?: 'top_right' | 'top';
      compoundWidth: number;
    } | null = null;

    if (!activeRange || activeRange.pageIndex !== currentPageIndex) beginRangeOnCurrentPage();
    const glyphVar = config.glyphVariance ?? 0;
    const wristArcFactor = config.wristArc ?? 0;
    const scratchProb = config.scratchOutProbability ?? 0;
    const annotProb = config.annotationProbability ?? 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const char = item.char;

      if (isLayoutWhitespace(char)) {
        currentX += item.width;
        continue;
      }

      const maxX = 2.0;
      const dX = Math.max(-maxX, Math.min(maxX, rng.gaussian(0, config.xVariance)));

      const maxY = config.alignToLines ? 1.2 : 2.2;
      const dY = Math.max(-maxY, Math.min(maxY, rng.gaussian(0, config.yVariance)));

      const dSize = Math.max(-2.5, Math.min(2.5, rng.gaussian(0, config.fontSizeVariance)));
      const maxRot = (Math.min(config.rotationVariance, 5) * 1.5 * Math.PI) / 180;
      const rawRot = (rng.gaussian(0, config.rotationVariance) * Math.PI) / 180;
      const dRot = Math.max(-maxRot, Math.min(maxRot, rawRot));

      const dOpacity = Math.max(0.72, Math.min(1.0, 1.0 - Math.abs(rng.gaussian(0, config.opacityVariance))));
      const dStroke = Math.max(0.1, rng.gaussian(0, config.strokeWidthVariance));

      let finalStroke = dStroke;
      if (config.strokeRoughness && config.strokeRoughness > 0) {
        const roughnessFactor = config.strokeRoughness;
        const inkFluctuation = rng.gaussian(0, roughnessFactor * 0.35);
        finalStroke = Math.max(0.05, finalStroke + inkFluctuation + (rng.next() - 0.5) * roughnessFactor * 0.2);
      }

      const rawTiltShift = Math.sin(lineTiltRad) * (currentX - paper.marginLeft - halfWidth);
      const tiltYShift = Math.max(-maxTiltShift, Math.min(maxTiltShift, rawTiltShift));

      let disarrayY = 0;
      let disarrayX = 0;
      let disarrayRot = 0;
      if (config.positionDisarray && config.positionDisarray > 0) {
        const lineProg = Math.min(1, Math.max(0, (currentX - paper.marginLeft) / contentWidth));
        const waveY = Math.sin(lineProg * Math.PI * 2.5 + currentLineIndex * 0.7) * (config.positionDisarray * 1.5);
        const jitterY = rng.gaussian(0, config.positionDisarray * 0.9);
        disarrayY = waveY + jitterY;
        disarrayX = rng.gaussian(0, config.positionDisarray * 0.6);
        disarrayRot = (rng.gaussian(0, config.positionDisarray * 1.5) * Math.PI) / 180;
      }

      let edgeCrowdScale = 1.0;
      let edgeSpacingReduction = 0;
      if (config.edgeCrowding) {
        const rightEdgeDist = (paper.width - paper.marginRight) - currentX;
        if (rightEdgeDist < 220) {
          const crowdRatio = Math.max(0, Math.min(1, 1 - (rightEdgeDist / 220)));
          edgeCrowdScale = Math.max(0.85, 1 - crowdRatio * 0.15);
          edgeSpacingReduction = crowdRatio * 3.5;
        }
      }

      const totalVOffset = lineDY + dY + tiltYShift;
      const maxTotalVOffset = config.alignToLines ? 2.5 : 4.0;
      const clampedVOffset = Math.max(-maxTotalVOffset, Math.min(maxTotalVOffset, totalVOffset));

      const occ = charOccurrenceMap.get(char) || 0;
      charOccurrenceMap.set(char, occ + 1);

      let scaleX = 1.0;
      let scaleY = 1.0;
      let skewX = 0.0;
      let occRot = 0;
      let occDY = 0;
      let occStroke = 0;
      if (glyphVar > 0) {
        const prof = OCC_PROFILES[occ % OCC_PROFILES.length];
        const dScaleX = prof.sx * glyphVar + rng.gaussian(0, glyphVar * 0.035);
        const dScaleY = prof.sy * glyphVar + rng.gaussian(0, glyphVar * 0.035);
        scaleX = Math.max(0.88, Math.min(1.12, 1.0 + dScaleX));
        scaleY = Math.max(0.88, Math.min(1.12, 1.0 + dScaleY));

        const rawSkew = prof.skew * glyphVar + rng.gaussian(0, glyphVar * 0.025);
        skewX = Math.max(-0.08, Math.min(0.08, rawSkew));

        occRot = (prof.rot * glyphVar * Math.PI) / 180;
        occDY = prof.dy * glyphVar;
        occStroke = prof.stroke * glyphVar;
      }

      if (HIGH_FREQ_FLUID_WORDS.has(char)) {
        skewX = Math.max(-0.08, Math.min(0.08, skewX + (glyphVar > 0 ? 0.018 * glyphVar : 0.01)));
        finalStroke = Math.max(0.05, finalStroke - 0.03);
      }

      finalStroke = Math.max(0.05, finalStroke + occStroke);

      let wristArcY = 0;
      if (wristArcFactor > 0) {
        const lineProg = Math.min(1, Math.max(0, (currentX - paper.marginLeft) / contentWidth));
        wristArcY = Math.sin(lineProg * Math.PI) * (wristArcFactor * 2.2);
      }

      let fatigueDY = 0;
      let fatigueSpacing = 0;
      if (config.fatigueEffect) {
        const pageProg = Math.min(1, currentLineIndex / maxLinesPerPage);
        fatigueDY = rng.gaussian(0, pageProg * 0.35);
        fatigueSpacing = pageProg * 0.35;
      }

      const inkDensity = Math.max(0.85, Math.min(1.15, 1.0 + rng.gaussian(0, 0.06)));

      let charY = baseLineY + clampedVOffset + disarrayY + wristArcY + fatigueDY + occDY;
      let finalFontSize = Math.max(10, config.fontSize + dSize) * edgeCrowdScale;

      if (isHeadForbidden(char)) {
        finalFontSize *= 0.9;
        charY += config.fontSize * 0.04;
      }

      const charX = currentX + dX + disarrayX;
      let charToRender = char;

      let scratchOut: RenderChar['scratchOut'] | undefined;
      const isExplicitScratch = item.explicitScratchOut !== undefined;
      const isExplicitAnnot = item.explicitAnnotation !== undefined;
      const isEligibleForScratch = isExplicitScratch || (
        !isExplicitAnnot && scratchProb > 0 && !isHeadForbidden(char) && !isTailForbidden(char)
      );

      if (isEligibleForScratch) {
        const isFollower = pendingCompoundFollower !== null;
        const willTrigger = isExplicitScratch || isFollower || (rng.random() < scratchProb);

        if (willTrigger) {
          let chosenStyle: ScratchOutConcreteStyle;
          let compoundTotal = 1;
          let compoundIndex = 0;
          let isCompoundLeader = true;
          let compoundWidth = item.width;
          let inheritedPos: 'top_right' | 'top' | undefined;

          if (isFollower && pendingCompoundFollower) {
            chosenStyle = pendingCompoundFollower.style;
            compoundTotal = 2;
            compoundIndex = 1;
            isCompoundLeader = false;
            compoundWidth = pendingCompoundFollower.compoundWidth;
            inheritedPos = pendingCompoundFollower.position;
            pendingCompoundFollower = null;
          } else {
            chosenStyle =
              !config.scratchOutStyle || config.scratchOutStyle === 'all'
                ? AVAIL_SCRATCH_STYLES[Math.floor(rng.next() * AVAIL_SCRATCH_STYLES.length)]
                : config.scratchOutStyle;

            const nextItem = i + 1 < items.length ? items[i + 1] : undefined;
            const nextChar = nextItem?.char;
            const canFormCompound = nextChar &&
              !isLayoutWhitespace(nextChar) &&
              (isExplicitScratch
                ? nextItem?.explicitScratchOut !== undefined
                : (!nextItem?.explicitScratchOut && !nextItem?.explicitAnnotation &&
                    !isHeadForbidden(nextChar) && !isTailForbidden(nextChar)));

            if (canFormCompound && rng.next() < 0.35) {
              compoundTotal = 2;
              compoundIndex = 0;
              isCompoundLeader = true;
              compoundWidth = item.width + nextItem.width;
            }
          }

          const hasExplicitCorrection = item.explicitScratchOut?.correctionChar !== undefined;
          const showCorrection = hasExplicitCorrection || (!isExplicitScratch && config.scratchOutShowCorrection !== false);
          let correctionChar: string | undefined;
          let correctionColor: string | undefined;
          let showCaret: boolean | undefined;
          let resolvedPos: 'top_right' | 'top' | undefined;
          let offsetDX: number | undefined;
          let offsetDY: number | undefined;
          let tiltAngle: number | undefined;
          let caretX: number | undefined;
          let caretY: number | undefined;
          const isFirstLine = currentLineIndex === 0;
          const isNearRightMargin = currentX + item.width * 1.5 >= paper.width - paper.marginRight;

          if (showCorrection) {
            if (hasExplicitCorrection) {
              correctionChar = item.explicitScratchOut!.correctionChar;
              charToRender = char;
            } else {
              correctionChar = char;
              const typo = getTypoForChar(char, () => rng.next());
              if (typo) {
                charToRender = typo;
              } else if (/[a-zA-Z]/.test(char)) {
                const isUpper = char === char.toUpperCase() && char !== char.toLowerCase();
                charToRender = isUpper ? (char === 'A' ? 'O' : 'A') : (char === 'e' ? 'c' : 'e');
              } else if (/\d/.test(char)) {
                charToRender = char === '0' ? '8' : '0';
              } else {
                charToRender = '之';
              }
            }

            correctionColor = config.scratchOutCorrectionColor || config.inkColor;
            showCaret = config.scratchOutUseCaret !== false;

            const posOption = config.scratchOutCorrectionPosition || 'top_right';
            const smartAvoidance = config.scratchOutSmartAvoidance !== false;

            if (inheritedPos) {
              resolvedPos = inheritedPos;
            } else if (posOption === 'random') {
              resolvedPos = rng.next() < 0.65 ? 'top_right' : 'top';
            } else {
              resolvedPos = posOption;
            }

            if (smartAvoidance && isNearRightMargin && resolvedPos === 'top_right') {
              resolvedPos = 'top';
            }

            if (resolvedPos === 'top_right') {
              const dxJitter = rng.gaussian(0, 0.04);
              const dyJitter = rng.gaussian(0, 0.03);
              offsetDX = Math.max(0.35, Math.min(0.75, 0.52 + dxJitter));
              offsetDY = isFirstLine && smartAvoidance
                ? Math.max(-0.72, Math.min(-0.55, -0.63 + dyJitter))
                : Math.max(-0.95, Math.min(-0.75, -0.85 + dyJitter));
              tiltAngle = Math.max(0.01, Math.min(0.08, (rng.gaussian(2.2, 0.6) * Math.PI) / 180));
              caretX = Math.max(0.40, Math.min(0.65, 0.52 + rng.gaussian(0, 0.03)));
              caretY = isFirstLine && smartAvoidance ? -0.52 : -0.68;
            } else {
              const dxJitter = rng.gaussian(0, 0.03);
              const dyJitter = rng.gaussian(0, 0.03);
              offsetDX = Math.max(0.0, Math.min(0.22, 0.08 + dxJitter));
              offsetDY = isFirstLine && smartAvoidance
                ? Math.max(-0.72, Math.min(-0.55, -0.62 + dyJitter))
                : Math.max(-0.92, Math.min(-0.74, -0.82 + dyJitter));
              tiltAngle = Math.max(-0.03, Math.min(0.03, (rng.gaussian(0, 0.6) * Math.PI) / 180));
              caretX = 0.46;
              caretY = isFirstLine && smartAvoidance ? -0.52 : -0.68;
            }
          }

          if (compoundTotal > 1 && isCompoundLeader) {
            pendingCompoundFollower = {
              style: chosenStyle,
              color: config.inkColor,
              position: resolvedPos,
              compoundWidth,
            };
          }

          scratchOut = {
            style: chosenStyle,
            color: config.inkColor,
            correctionChar,
            correctionColor,
            showCaret,
            position: resolvedPos,
            offsetDX,
            offsetDY,
            tiltAngle,
            caretX,
            caretY,
            isFirstLine,
            isNearRightMargin,
            compoundTotal,
            compoundIndex,
            compoundWidth,
            isCompoundLeader,
          };
        }
      } else {
        pendingCompoundFollower = null;
      }

      let annotation: RenderChar['annotation'] | undefined;
      if (
        (isExplicitAnnot || annotProb > 0) &&
        !scratchOut &&
        (isExplicitAnnot || (!isHeadForbidden(char) && !isTailForbidden(char)))
      ) {
        if (isExplicitAnnot || rng.next() < annotProb) {
          const chosenStyle = isExplicitAnnot
            ? item.explicitAnnotation!.style
            : (!config.annotationStyle || config.annotationStyle === 'all'
                ? AVAIL_ANNOT_STYLES[Math.floor(rng.next() * AVAIL_ANNOT_STYLES.length)]
                : config.annotationStyle);
          annotation = {
            style: chosenStyle,
            color: config.annotationColor || config.inkColor,
          };
        }
      }

      if (config.inkSplatterProbability && rng.next() < config.inkSplatterProbability) {
        currentPageSplatters.push({
          x: charX + item.width * (0.8 + rng.next() * 0.3),
          y: charY + rng.gaussian(0, 5),
          radius: 0.4 + rng.next() * 0.6,
          opacity: 0.25 + rng.next() * 0.35,
        });
      }

      if (charToRender !== char) {
        if (!activeSwaps) activeSwaps = [];
        activeSwaps.push([currentPageIndex, currentPageChars.length, char]);
      }

      currentPageChars.push({
        char: charToRender,
        x: charX,
        y: charY,
        fontSize: finalFontSize,
        rotation: dRot + lineTiltRad * 0.3 + disarrayRot + occRot,
        opacity: Math.min(1.0, dOpacity * inkDensity),
        strokeWidth: finalStroke,
        color: config.inkColor,
        scaleX,
        scaleY,
        skewX,
        inkDensity,
        scratchOut,
        annotation,
      });

      totalCharsCount++;
      activeParaCharCount++;
      const dSpacing = Math.max(-1.5, Math.min(1.5, rng.gaussian(0, config.letterSpacingVariance)));
      currentX += isGrid
        ? item.width
        : Math.max(item.width * 0.65, item.width - edgeSpacingReduction) + dSpacing + fatigueSpacing;
    }
  }

  for (let pIdx = reusableCount; pIdx < paragraphs.length; pIdx++) {
    const rawParagraph = paragraphs[pIdx];
    const shouldRightAlign = computeShouldRightAlign(pIdx, rawParagraph);
    const startPageIndex = currentPageIndex;
    const startLineIndex = currentLineIndex;
    activeRanges = [];
    activeRange = null;
    activeSwaps = undefined;
    activeParaCharCount = 0;

    if (rawParagraph.length === 0) {
      advanceLine();
    } else {
      let cleanedParagraph = rawParagraph;
      const rightTagMatch = cleanedParagraph.match(RIGHT_TAG_RE);
      if (rightTagMatch) {
        cleanedParagraph = rightTagMatch[1].trim();
      }

      let lineChars: (CharToken & { width: number })[] = [];
      let currentLineWidth = 0;

      const indent = shouldRightAlign ? 0 : config.paragraphIndent;
      const indentCells = grid ? Math.max(0, Math.min(grid.cols - 1, Math.floor(indent))) : 0;
      const indentWidth = (grid ? indentCells : indent) * cellWidth;
      let isFirstLineOfParagraph = true;
      let availableWidth = contentWidth - indentWidth;

      const lineStartX = (charCount: number, lineWidth: number): number => {
        if (!shouldRightAlign) return isFirstLineOfParagraph ? indentWidth : 0;
        if (grid) return (grid.cols - charCount) * cellWidth;
        return Math.max(0, contentWidth - lineWidth - 20);
      };

      const tokens = parseParagraphTokens(cleanedParagraph);
      let handledAsShaped = false;
      if (hasArabicLetters(cleanedParagraph)) {
        const paragraphText = tokens.map(token => token.char).join('');
        if (hasArabicLetters(paragraphText)) {
          layoutShapedParagraph(paragraphText, tokens, indentWidth, shouldRightAlign);
          handledAsShaped = true;
        }
      }

      if (!handledAsShaped) {
        for (let cIdx = 0; cIdx < tokens.length; cIdx++) {
          const token = tokens[cIdx];
          const char = token.char;
          const prevChar = cIdx > 0 ? tokens[cIdx - 1].char : '';
          const nextChar = cIdx + 1 < tokens.length ? tokens[cIdx + 1].char : '';
          let charWidth = isGrid ? cellWidth : estimateCharWidth(char, config.fontSize) + config.letterSpacing;

          const isPrecedingClosingQuote = !isGrid &&
            (HEAD_FORBIDDEN_CHARS.has(char) || TAIL_FORBIDDEN_CHARS.has(char)) &&
            CLOSING_BRACKET_CHARS.has(nextChar);

          const isConsecutivePunctuation = !isGrid &&
            HEAD_FORBIDDEN_CHARS.has(char) &&
            (HEAD_FORBIDDEN_CHARS.has(prevChar) || TAIL_FORBIDDEN_CHARS.has(prevChar));

          if (isPrecedingClosingQuote || isConsecutivePunctuation) {
            charWidth = Math.max(8, charWidth * 0.45);
          }

          const canHangPunctuation = !isGrid && isHeadForbidden(char) && (currentLineWidth + charWidth <= availableWidth + charWidth * 0.95);
          const isLastCharOfPara = cIdx === tokens.length - 1;
          const canSqueezeLastChar = !isGrid && isLastCharOfPara && (currentLineWidth + charWidth <= availableWidth + charWidth * 0.7);
          if (canSqueezeLastChar) {
            charWidth = Math.max(12, charWidth * 0.82);
          }

          const lineIsFull = grid
            ? lineChars.length >= grid.cols - (isFirstLineOfParagraph ? indentCells : 0)
            : currentLineWidth + charWidth > availableWidth;
          if (!canHangPunctuation && !canSqueezeLastChar && lineIsFull && lineChars.length > 0) {
            let breakIndex = lineChars.length;

            while (
              breakIndex > 1 &&
              (
                (breakIndex === lineChars.length && isHeadForbidden(char)) ||
                isTailForbidden(lineChars[breakIndex - 1].char)
              )
            ) {
              breakIndex--;
            }

            if (
              !isGrid &&
              breakIndex === lineChars.length &&
              lineChars.length > 0 &&
              isWordChar(char) &&
              isWordChar(lineChars[lineChars.length - 1].char)
            ) {
              for (let k = lineChars.length - 1; k > 0; k--) {
                const c = lineChars[k].char;
                if (c === ' ' || c === '\t') {
                  breakIndex = k + 1;
                  break;
                }
              }
            }

            const toEmit = lineChars.slice(0, breakIndex);
            const toCarryOver = lineChars.slice(breakIndex);

            let emitWidth = 0;
            for (let k = 0; k < toEmit.length; k++) emitWidth += toEmit[k].width;
            const startX = lineStartX(toEmit.length, emitWidth);
            layoutLine(toEmit, startX);

            lineChars = toCarryOver;
            currentLineWidth = 0;
            for (let k = 0; k < lineChars.length; k++) currentLineWidth += lineChars[k].width;

            advanceLine();
            isFirstLineOfParagraph = false;
            availableWidth = contentWidth;
          }

          lineChars.push({ ...token, width: charWidth });
          currentLineWidth += charWidth;
        }

        if (lineChars.length > 0) {
          const startX = lineStartX(lineChars.length, currentLineWidth);
          layoutLine(lineChars, startX);
          advanceLine();
        }
      }
    }

    closeActiveRange();
    snapshots[pIdx] = {
      rawText: rawParagraph,
      shouldRightAlign,
      rngStateAfter: rng.getState(),
      startPageIndex,
      startLineIndex,
      endPageIndex: currentPageIndex,
      endLineIndex: currentLineIndex,
      charCount: activeParaCharCount,
      ranges: activeRanges,
      ...(activeSwaps ? { swappedOriginals: activeSwaps } : {}),
    };

    if ((pIdx + 1) % CHECKPOINT_STRIDE === 0) {
      occCheckpoints.push(new Map(charOccurrenceMap));
    }
  }

  if (currentPageChars.length > 0 || shapedLines.length > 0 || pages.length === 0) {
    flushPage();
  }

  lastTypesetCache = {
    configKey,
    measureRef: measureShapedText,
    snapshots,
    occCheckpoints,
    pages,
  };

  return {
    pages,
    totalChars: totalCharsCount,
    totalPages: pages.length,
  };
}
