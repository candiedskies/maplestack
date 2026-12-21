import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type Theme = 'light' | 'dark';

type Color = {
  r: number;
  g: number;
  b: number;
  a: number;
};

type Specificity = [number, number, number];

type SelectorCheck = {
  name: string;
  selector: string;
  colorSelector?: string;
  backgroundSelector?: string;
  overlayBase?: string;
  min?: number;
  themes?: Theme[];
};

type Rule = {
  declarations: Record<string, string>;
  order: number;
};

const MIN_TEXT = 4.5;
const MIN_UI = 3;
const THEMES: Theme[] = ['light', 'dark'];
const STYLE_DIR = fileURLToPath(new URL('../src/styles/', import.meta.url));
const STYLES_ENTRY = fileURLToPath(
  new URL('../src/styles.css', import.meta.url),
);

function readStyle(name: string): string {
  return readFileSync(`${STYLE_DIR}${name}`, 'utf8');
}

function readStylesheets(): string[] {
  const entry = readFileSync(STYLES_ENTRY, 'utf8');
  const imports = [
    ...entry.matchAll(/@import\s+['"]\.\/styles\/([^'"]+)['"]\s*;/g),
  ].map((match) => match[1]);
  if (imports.length === 0) {
    throw new Error('No stylesheet imports found in src/styles.css');
  }
  if (imports[imports.length - 1] !== 'dark.css') {
    throw new Error('src/styles.css must import dark.css last');
  }
  return imports;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseDeclarations(block: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const part of block.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .replace(/!important\s*$/i, '')
      .trim();
    if (property && value) declarations[property] = value;
  }
  return declarations;
}

function readBlock(css: string, header: string): string {
  const start = css.indexOf(header);
  if (start === -1) throw new Error(`Missing CSS block: ${header}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  throw new Error(`Unclosed CSS block: ${header}`);
}

function splitSelectors(raw: string): string[] {
  const selectors: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (const char of raw) {
    if (quote) {
      current += char;
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      selectors.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  selectors.push(current);
  return selectors;
}

// Reads only top-level style rules. Rules inside @media, @supports, @keyframes
// and other at-rules are skipped so a narrow-screen or motion override cannot
// replace the default value used by these checks.
function parseRules(css: string, dark: boolean): Map<string, Rule> {
  const rules = new Map<string, Rule>();
  const cleaned = stripComments(css);
  let order = 0;
  let prelude = '';
  let index = 0;

  while (index < cleaned.length) {
    const char = cleaned[index];
    if (char === '{') {
      let depth = 0;
      let end = -1;
      for (let cursor = index; cursor < cleaned.length; cursor += 1) {
        if (cleaned[cursor] === '{') depth += 1;
        else if (cleaned[cursor] === '}') {
          depth -= 1;
          if (depth === 0) {
            end = cursor;
            break;
          }
        }
      }
      if (end === -1) throw new Error('Unclosed CSS rule');
      const selectorText = prelude.trim();
      const block = cleaned.slice(index + 1, end);
      prelude = '';
      index = end + 1;
      if (!selectorText || selectorText.startsWith('@')) continue;
      const declarations = parseDeclarations(block);
      if (Object.keys(declarations).length === 0) continue;
      for (let selector of splitSelectors(selectorText)) {
        selector = selector.replace(/\s+/g, ' ').trim();
        if (!selector) continue;
        if (dark) {
          const prefix = "[data-theme='dark'] ";
          if (!selector.startsWith(prefix)) continue;
          selector = selector.slice(prefix.length).trim();
        }
        if (!selector) continue;
        order += 1;
        rules.set(selector, {
          declarations: {
            ...(rules.get(selector)?.declarations ?? {}),
            ...declarations,
          },
          order,
        });
      }
      continue;
    }
    if (char === ';' || char === '}') {
      prelude = '';
      index += 1;
      continue;
    }
    prelude += char;
    index += 1;
  }
  return rules;
}

function specificity(selector: string): Specificity {
  const expanded = selector
    .replace(/:not\(([^)]*)\)/g, ' $1 ')
    .replace(/"[^"]*"|'[^']*'/g, '');
  let ids = 0;
  let classes = 0;
  let elements = 0;
  elements += (expanded.match(/::[\w-]+/g) ?? []).length;
  const withoutPseudoElements = expanded.replace(/::[\w-]+/g, ' ');
  ids += (withoutPseudoElements.match(/#[\w-]+/g) ?? []).length;
  classes += (
    withoutPseudoElements.match(
      /\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+(?:\([^)]*\))?/g,
    ) ?? []
  ).length;
  const withoutSimple = withoutPseudoElements.replace(
    /#[\w-]+|\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+(?:\([^)]*\))?/g,
    ' ',
  );
  elements += (withoutSimple.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
  return [ids, classes, elements];
}

function withDarkTheme(selector: string): Specificity {
  const [ids, classes, elements] = specificity(selector);
  return [ids, classes + 1, elements];
}

function compareSpecificity(first: Specificity, second: Specificity): number {
  for (let index = 0; index < 3; index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return 0;
}

const stylesheets = readStylesheets();
const lightFiles = stylesheets.filter((name) => name !== 'dark.css');
const cleanBaseCss = stripComments(readStyle('base.css'));
const cleanDarkCss = stripComments(readStyle('dark.css'));
const lightTokens = parseDeclarations(readBlock(cleanBaseCss, ':root {'));
const darkTokenOverrides = parseDeclarations(
  readBlock(cleanDarkCss, ":root[data-theme='dark'] {"),
);
const tokens: Record<Theme, Record<string, string>> = {
  light: lightTokens,
  dark: { ...lightTokens, ...darkTokenOverrides },
};

const lightRules = new Map<string, Rule>();
let lightOrder = 0;
for (const file of lightFiles) {
  const rules = parseRules(readStyle(file), false);
  for (const [selector, rule] of rules) {
    const existing = lightRules.get(selector)?.declarations ?? {};
    lightOrder += 1;
    lightRules.set(selector, {
      declarations: { ...existing, ...rule.declarations },
      order: lightOrder,
    });
  }
}
const darkRules = parseRules(readStyle('dark.css'), true);

function parseHex(value: string): Color | null {
  const match = value.match(
    /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/,
  );
  if (!match) return null;
  let raw = match[1];
  if (raw.length === 3 || raw.length === 4) {
    raw = raw
      .split('')
      .map((char) => `${char}${char}`)
      .join('');
  }
  return {
    r: Number.parseInt(raw.slice(0, 2), 16),
    g: Number.parseInt(raw.slice(2, 4), 16),
    b: Number.parseInt(raw.slice(4, 6), 16),
    a: raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) / 255 : 1,
  };
}

function parseColorFunction(value: string): Color | null {
  const match = value.match(/^rgba?\((.+)\)$/i);
  if (!match) return null;
  const body = match[1].trim();
  let parts: string[];
  if (body.includes(',')) {
    parts = body.split(',').map((part) => part.trim());
  } else {
    const [channels, alpha] = body.split('/').map((part) => part.trim());
    parts = channels.split(/\s+/);
    if (alpha !== undefined) parts.push(alpha);
  }
  if (parts.length !== 3 && parts.length !== 4) return null;
  const channel = (part: string) =>
    part.endsWith('%') ? (Number(part.slice(0, -1)) / 100) * 255 : Number(part);
  const alpha = (part: string | undefined) => {
    if (part === undefined) return 1;
    return part.endsWith('%') ? Number(part.slice(0, -1)) / 100 : Number(part);
  };
  const r = channel(parts[0]);
  const g = channel(parts[1]);
  const b = channel(parts[2]);
  const a = alpha(parts[3]);
  if (![r, g, b, a].every(Number.isFinite) || a < 0 || a > 1) return null;
  return {
    r: Math.min(255, Math.max(0, r)),
    g: Math.min(255, Math.max(0, g)),
    b: Math.min(255, Math.max(0, b)),
    a,
  };
}

function parseColor(value: string, theme: Theme): Color | null {
  const trimmed = value.trim();
  const variable = trimmed.match(/^var\(\s*(--[a-z0-9-]+)\s*(?:,\s*(.+))?\)$/);
  if (variable) {
    const tokenValue = tokens[theme][variable[1]];
    if (tokenValue === undefined) {
      if (variable[2]) return parseColor(variable[2], theme);
      throw new Error(`Unknown token ${variable[1]} in the ${theme} theme`);
    }
    return parseColor(tokenValue, theme);
  }
  return parseHex(trimmed) ?? parseColorFunction(trimmed);
}

const UNSUPPORTED_COLOR =
  /\b(?:hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;

function extractColors(value: string, theme: Theme): Color[] {
  const single = parseColor(value, theme);
  if (single) return [single];
  if (UNSUPPORTED_COLOR.test(value)) {
    throw new Error(`Unsupported color syntax in: ${value}`);
  }
  const colors: Color[] = [];
  for (const match of value.matchAll(
    /var\(--[a-z0-9-]+\)|#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g,
  )) {
    const color = parseColor(match[0], theme);
    if (color) colors.push(color);
  }
  if (colors.length === 0) throw new Error(`Cannot read colors from: ${value}`);
  return colors;
}

function declaration(
  theme: Theme,
  selector: string,
  property: string,
): string | undefined {
  const lightValue = lightRules.get(selector)?.declarations[property];
  if (theme === 'light') return lightValue;

  let best:
    { value: string; specificity: Specificity; order: number } | undefined;
  const targetSpecificity = specificity(selector);
  for (const [darkSelector, rule] of darkRules) {
    const value = rule.declarations[property];
    if (value === undefined) continue;
    let applies = darkSelector === selector;
    if (!applies && selector.endsWith(darkSelector)) {
      const boundary =
        selector[selector.length - darkSelector.length - 1] ?? '';
      if ([' ', '>', '+', '~'].includes(boundary)) {
        applies =
          compareSpecificity(withDarkTheme(darkSelector), targetSpecificity) >=
          0;
      }
    }
    if (!applies) continue;
    const darkSpecificity = withDarkTheme(darkSelector);
    if (
      !best ||
      compareSpecificity(darkSpecificity, best.specificity) > 0 ||
      (compareSpecificity(darkSpecificity, best.specificity) === 0 &&
        rule.order > best.order)
    ) {
      best = { value, specificity: darkSpecificity, order: rule.order };
    }
  }
  return best?.value ?? lightValue;
}

function blend(foreground: Color, background: Color): Color {
  const alpha = foreground.a;
  return {
    r: Math.round(foreground.r * alpha + background.r * (1 - alpha)),
    g: Math.round(foreground.g * alpha + background.g * (1 - alpha)),
    b: Math.round(foreground.b * alpha + background.b * (1 - alpha)),
    a: 1,
  };
}

function colorKey(color: Color): string {
  return [color.r, color.g, color.b, color.a]
    .map((value) => Math.round(value * 1000))
    .join(',');
}

function dedupeColors(colors: Color[]): Color[] {
  const seen = new Set<string>();
  return colors.filter((color) => {
    const key = colorKey(color);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function applyOverlay(overlays: Color[], bases: Color[]): Color[] {
  const result: Color[] = [];
  for (const base of bases) {
    for (const overlay of overlays) {
      result.push(overlay.a < 1 ? blend(overlay, base) : overlay);
    }
  }
  return dedupeColors(result);
}

function panelColor(theme: Theme): Color {
  const panel = parseColor('var(--panel)', theme);
  if (!panel) throw new Error('--panel must resolve to a color');
  return panel;
}

function backgroundColors(
  theme: Theme,
  selector: string,
  overlayBase?: string,
): Color[] {
  const shorthand = declaration(theme, selector, 'background');
  const backgroundColor = declaration(theme, selector, 'background-color');
  const backgroundImage = declaration(theme, selector, 'background-image');

  if (shorthand !== undefined) {
    const colors = extractColors(shorthand, theme);
    if (colors.every((color) => color.a === 1)) return colors;
    const bases = overlayBase
      ? backgroundColors(theme, overlayBase)
      : [panelColor(theme)];
    return applyOverlay(
      colors.filter((color) => color.a > 0),
      bases,
    );
  }

  const under = overlayBase
    ? backgroundColors(theme, overlayBase)
    : [panelColor(theme)];
  let bases: Color[];
  if (backgroundColor === undefined) {
    bases = under;
  } else {
    const colorLayers = extractColors(backgroundColor, theme);
    bases = colorLayers.every((color) => color.a === 1)
      ? colorLayers
      : applyOverlay(
          colorLayers.filter((color) => color.a > 0),
          under,
        );
  }

  if (backgroundImage !== undefined && backgroundImage !== 'none') {
    const overlays = extractColors(backgroundImage, theme).filter(
      (color) => color.a > 0,
    );
    if (overlays.length > 0) return applyOverlay(overlays, bases);
  }
  if (backgroundColor === undefined && backgroundImage === undefined) {
    throw new Error(`Missing background for ${selector} (${theme})`);
  }
  return bases;
}

function channelLuminance(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(color: Color): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  );
}

function contrast(first: Color, second: Color): number {
  const lightest = Math.max(luminance(first), luminance(second));
  const darkest = Math.min(luminance(first), luminance(second));
  return (lightest + 0.05) / (darkest + 0.05);
}

function hex(color: Color): string {
  return `#${[color.r, color.g, color.b]
    .map((value) => Math.round(value).toString(16).padStart(2, '0'))
    .join('')}`;
}

const TOKEN_PAIRS: Array<[string, string, string]> = [
  ['text on bg', '--text', '--bg'],
  ['text on panel', '--text', '--panel'],
  ['text on panel-soft', '--text', '--panel-soft'],
  ['text on bg-deep', '--text', '--bg-deep'],
  ['soft text on bg', '--text-soft', '--bg'],
  ['soft text on panel', '--text-soft', '--panel'],
  ['soft text on panel-soft', '--text-soft', '--panel-soft'],
  ['soft text on bg-deep', '--text-soft', '--bg-deep'],
  ['muted text on bg', '--muted', '--bg'],
  ['muted text on panel', '--muted', '--panel'],
  ['muted text on panel-soft', '--muted', '--panel-soft'],
  ['muted text on bg-deep', '--muted', '--bg-deep'],
  ['muted text on gold-soft', '--muted', '--gold-soft'],
  ['accent text on bg', '--orange-strong', '--bg'],
  ['accent text on panel', '--orange-strong', '--panel'],
  ['accent text on orange-soft', '--orange-strong', '--orange-soft'],
  ['green text on bg', '--green-strong', '--bg'],
  ['green text on panel', '--green-strong', '--panel'],
  ['green text on green-soft', '--green-strong', '--green-soft'],
  ['brown text on gold-soft', '--brown', '--gold-soft'],
  ['footer text', '--footer-text', '--footer-bg'],
  ['footer muted text', '--footer-muted', '--footer-bg'],
  ['footer heading', '--footer-heading', '--footer-bg'],
  ['footer brand accent', '--footer-accent', '--footer-bg'],
];

const SELECTOR_CHECKS: SelectorCheck[] = [
  { name: 'primary button', selector: '.btn-primary' },
  {
    name: 'primary button hover',
    selector: '.btn-primary:hover',
    colorSelector: '.btn-primary',
  },
  { name: 'active filter pill', selector: '.pill.active' },
  { name: 'active filter pill hover', selector: '.pill.active:hover' },
  {
    name: 'filter count on inactive pill',
    selector: '.pill-count',
    colorSelector: '.pill',
    backgroundSelector: '.pill',
  },
  {
    name: 'filter count on active pill',
    selector: '.pill-count',
    colorSelector: '.pill.active',
    backgroundSelector: '.pill.active',
  },
  {
    name: 'card arrow hover',
    selector: '.project-card:hover .meta-arrow',
    min: MIN_UI,
  },
  { name: 'archived project badge', selector: '.project-badge-archived' },
  { name: 'license project badge', selector: '.project-badge-license' },
  { name: 'version tag', selector: '.tag-version' },
  { name: 'eyebrow pill', selector: '.eyebrow-pill' },
  {
    name: 'footer brand accent',
    selector: '.site-footer .brand-accent',
    backgroundSelector: '.site-footer',
  },
  { name: 'toast', selector: '.toast' },
  {
    name: 'project modal repo',
    selector: '.project-modal-repo',
    backgroundSelector: '.project-modal-head',
  },
  {
    name: 'project modal summary',
    selector: '.project-modal-summary',
    backgroundSelector: '.project-modal-head',
  },
  {
    name: 'submit modal intro',
    selector: '.submit-head p',
    backgroundSelector: '.submit-head',
  },
  {
    name: 'podium meta label',
    selector: '.meta-label',
    backgroundSelector: '.podium-card',
  },
  {
    name: 'podium meta label em',
    selector: '.meta-label em',
    colorSelector: '.meta-label',
    backgroundSelector: '.podium-card',
  },
  {
    name: 'winner podium meta label',
    selector: '.meta-label',
    colorSelector: '.rank-1 .meta-label',
    backgroundSelector: '.podium-card.rank-1',
  },
  {
    name: 'winner podium meta label em',
    selector: '.meta-label em',
    colorSelector: '.rank-1 .meta-label',
    backgroundSelector: '.podium-card.rank-1',
  },
  {
    name: 'search placeholder',
    selector: '.search-box input::placeholder',
    backgroundSelector: '.search-box input',
  },
  { name: 'icon start', selector: '.icon-start', min: MIN_UI },
  { name: 'icon wz', selector: '.icon-wz', min: MIN_UI },
  { name: 'icon client', selector: '.icon-client', min: MIN_UI },
  { name: 'icon server', selector: '.icon-server', min: MIN_UI },
  { name: 'icon community', selector: '.icon-community', min: MIN_UI },
  { name: 'icon reference', selector: '.icon-reference', min: MIN_UI },
  {
    name: 'launch path heading',
    selector: '.path-panel h2',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path intro',
    selector: '.path-intro',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path eyebrow',
    selector: '.path-eyebrow',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path step number',
    selector: '.step-num',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path step heading',
    selector: '.step-copy h3',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path step text',
    selector: '.step-copy p',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path done step heading',
    selector: '.path-step.done .step-copy h3',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path done step text',
    selector: '.path-step.done .step-copy p',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path reset',
    selector: '.path-reset',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path reset hover',
    selector: '.path-reset:hover:not(:disabled)',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'launch path progress label',
    selector: '.path-progress-row',
    backgroundSelector: '.path-progress',
    overlayBase: '.path-panel',
  },
  {
    name: 'launch path progress value',
    selector: '.path-progress-row strong',
    backgroundSelector: '.path-progress',
    overlayBase: '.path-panel',
  },
  {
    name: 'launch path link',
    selector: '.path-link',
    backgroundSelector: '.path-link',
    overlayBase: '.path-panel',
  },
  { name: 'launch path link hover', selector: '.path-link:hover' },
  {
    name: 'launch path step checkbox icon',
    selector: '.step-check',
    backgroundSelector: '.step-check',
    overlayBase: '.path-panel',
    min: MIN_UI,
  },
  { name: 'launch path done step checkbox', selector: '.step-check.done' },
  {
    name: 'CTA band eyebrow',
    selector: '.cta-copy .eyebrow',
    backgroundSelector: '.cta-band',
  },
  {
    name: 'CTA band heading',
    selector: '.cta-copy h2',
    backgroundSelector: '.cta-band',
  },
  {
    name: 'CTA band text',
    selector: '.cta-copy p',
    backgroundSelector: '.cta-band',
  },
  {
    name: 'rules band number',
    selector: '.rule-num',
    backgroundSelector: '.rules-band',
  },
  {
    name: 'rules band heading',
    selector: '.rules-head h2',
    backgroundSelector: '.rules-band',
  },
  {
    name: 'rules band intro',
    selector: '.rules-head p',
    backgroundSelector: '.rules-band',
  },
  {
    name: 'rule heading',
    selector: '.rule h3',
    backgroundSelector: '.rules-band',
  },
  {
    name: 'rule text',
    selector: '.rule p',
    backgroundSelector: '.rules-band',
  },
];

const FOCUS_SURFACES: Array<{
  name: string;
  selector: string;
  backgroundSelector: string;
}> = [
  {
    name: 'site footer',
    selector: '.site-footer :focus-visible',
    backgroundSelector: '.site-footer',
  },
  {
    name: 'launch path',
    selector: '.path-panel :focus-visible',
    backgroundSelector: '.path-panel',
  },
  {
    name: 'rules band',
    selector: '.rules-band :focus-visible',
    backgroundSelector: '.rules-band',
  },
  {
    name: 'CTA band',
    selector: '.cta-band :focus-visible',
    backgroundSelector: '.cta-band',
  },
];

let total = 0;
let failures = 0;

function report(
  theme: Theme,
  name: string,
  foreground: Color,
  backgrounds: Color[],
  min: number,
  opacity = 1,
): void {
  total += 1;
  let worst = Number.POSITIVE_INFINITY;
  let worstBackground = backgrounds[0];
  for (const background of backgrounds) {
    const fg = { ...foreground, a: foreground.a * opacity };
    const effective = fg.a < 1 ? blend(fg, background) : fg;
    const ratio = contrast(effective, background);
    if (ratio < worst) {
      worst = ratio;
      worstBackground = background;
    }
  }
  const passed = worst >= min;
  if (!passed) failures += 1;
  const status = passed ? 'ok  ' : 'FAIL';
  const opacityLabel = opacity < 1 ? ` @ ${opacity}` : '';
  console.log(
    `${status} ${theme.padEnd(5)} ${name.padEnd(34)} ${hex(
      foreground,
    )}${opacityLabel} on ${hex(worstBackground)} ${worst.toFixed(
      2,
    )}:1 (min ${min}:1)`,
  );
}

function opacityValue(theme: Theme, selector: string): number {
  const raw = declaration(theme, selector, 'opacity');
  if (raw === undefined) return 1;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Cannot parse opacity "${raw}" for ${selector} (${theme})`);
  }
  return value;
}

function runTokenChecks(): void {
  for (const theme of THEMES) {
    for (const [name, foregroundToken, backgroundToken] of TOKEN_PAIRS) {
      const foreground = parseColor(`var(${foregroundToken})`, theme);
      const background = parseColor(`var(${backgroundToken})`, theme);
      if (!foreground || !background) {
        throw new Error(`Missing color token for ${name} (${theme})`);
      }
      report(theme, name, foreground, [background], MIN_TEXT);
    }
  }
}

function runSelectorChecks(): void {
  for (const check of SELECTOR_CHECKS) {
    for (const theme of check.themes ?? THEMES) {
      const colorSelector = check.colorSelector ?? check.selector;
      const rawColor = declaration(theme, colorSelector, 'color');
      if (rawColor === undefined) {
        throw new Error(
          `Missing color for ${colorSelector} (${theme}) for check "${check.name}"`,
        );
      }
      const foreground = parseColor(rawColor, theme);
      if (!foreground) {
        throw new Error(`Cannot parse color "${rawColor}" for ${check.name}`);
      }
      const backgrounds = backgroundColors(
        theme,
        check.backgroundSelector ?? check.selector,
        check.overlayBase,
      );
      let opacity = 1;
      for (const selector of new Set([check.selector, colorSelector])) {
        opacity *= opacityValue(theme, selector);
      }
      report(
        theme,
        check.name,
        foreground,
        backgrounds,
        check.min ?? MIN_TEXT,
        opacity,
      );
    }
  }
}

function focusOutline(theme: Theme, selector: string): string {
  const raw =
    declaration(theme, selector, 'outline-color') ??
    declaration(theme, selector, 'outline');
  if (raw === undefined) {
    throw new Error(`Missing focus outline for ${selector} (${theme})`);
  }
  return raw;
}

function runFocusChecks(): void {
  for (const theme of THEMES) {
    const [outline] = extractColors(
      focusOutline(theme, ':focus-visible'),
      theme,
    );
    for (const tokenName of ['--bg', '--panel'] as const) {
      const background = parseColor(`var(${tokenName})`, theme);
      if (!background) throw new Error(`Missing ${tokenName} token`);
      report(
        theme,
        `focus outline on ${tokenName.slice(2)}`,
        outline,
        [background],
        MIN_UI,
      );
    }
    for (const surface of FOCUS_SURFACES) {
      const [color] = extractColors(
        focusOutline(theme, surface.selector),
        theme,
      );
      report(
        theme,
        `focus outline on ${surface.name}`,
        color,
        backgroundColors(theme, surface.backgroundSelector),
        MIN_UI,
      );
    }
  }
}

try {
  console.log(
    'Contrast check (WCAG AA: normal text 4.5:1, large text and UI 3:1)',
  );
  runTokenChecks();
  runSelectorChecks();
  runFocusChecks();
  console.log(
    `\nChecked ${total} color pairs: ${total - failures} passed, ${failures} failed.`,
  );
  if (failures > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
