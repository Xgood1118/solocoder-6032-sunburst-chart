const measureTextWidth = (
  text,
  fontSize = 16,
  { strokeWidth = 1, fontFamily = 'sans-serif' } = {},
) => {
  const ctx = new OffscreenCanvas(0, 0).getContext('2d');
  if (!ctx) return 0;

  ctx.font = `${fontSize}px ${fontFamily}`;
  return ctx.measureText(text).width + strokeWidth;
};

const escapeHtml = (text) => {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
};

const ellipsisText = (
  availableWidthPx,
  text,
  fontSize,
  { minRealChars = 4, ...measureCfg } = {},
) => {
  const fullTextWidth = measureTextWidth(text, fontSize, measureCfg);
  if (fullTextWidth <= availableWidthPx) return text;

  const elChar = '…';
  const textSpace =
    availableWidthPx - measureTextWidth(elChar, fontSize, measureCfg);

  const getCharsWidth = numChars => measureTextWidth(text.slice(0, numChars), fontSize, measureCfg);

  let numChars = Math.ceil(text.length * (textSpace / fullTextWidth));
  while (getCharsWidth(numChars) < textSpace && numChars < text.length) numChars++;
  while (getCharsWidth(numChars) > textSpace && numChars > 0) numChars--;

  return numChars <= minRealChars ? '' : `${text.slice(0, numChars)}${elChar}`;
};

const wrapText = (
  availableWidthPx,
  text,
  fontSize,
  { maxLines = 3, minFontSize = 8, ...measureCfg } = {},
) => {
  const words = text.split(/\s+/).filter(w => w.length);
  if (!words.length) return { lines: [], fontSize: 0 };

  let currentFontSize = fontSize;
  let lines = [];

  const tryFit = (fs) => {
    const result = [];
    let currentLine = words[0];

    for (let i = 1; i < words.length; i++) {
      const testLine = `${currentLine} ${words[i]}`;
      if (measureTextWidth(testLine, fs, measureCfg) <= availableWidthPx) {
        currentLine = testLine;
      } else {
        result.push(currentLine);
        if (result.length >= maxLines) {
          const lastLine = ellipsisText(availableWidthPx, `${currentLine} ${words[i]}`, fs, { minRealChars: 2, ...measureCfg });
          result[result.length - 1] = lastLine || currentLine;
          return { lines: result, fits: false };
        }
        currentLine = words[i];
      }
    }
    result.push(currentLine);
    return { lines: result, fits: result.length <= maxLines };
  };

  let result = tryFit(currentFontSize);

  if (result.lines.length > maxLines || !result.fits) {
    const minFit = tryFit(minFontSize);
    if (minFit.lines.length > maxLines) {
      return { lines: [], fontSize: 0 };
    }

    let lo = minFontSize;
    let hi = currentFontSize;
    let best = minFontSize;

    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      const r = tryFit(mid);
      if (r.fits && r.lines.length <= maxLines) {
        best = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }

    currentFontSize = best;
    result = tryFit(currentFontSize);
  }

  if (!result.lines.length || (result.lines.length === 1 && !result.lines[0])) {
    return { lines: [], fontSize: 0 };
  }

  return { lines: result.lines, fontSize: currentFontSize };
};

const getFontSizeToFit = (
  availableWidthPx,
  text,
  { minFontSize = 5, maxFontSize = 18, ...measureCfg } = {},
) => {
  const fontSize =
    (availableWidthPx / measureTextWidth(text, 10, measureCfg)) * 10;
  return fontSize < minFontSize ? 0 : Math.min(maxFontSize, fontSize);
};

export { measureTextWidth, ellipsisText, wrapText, escapeHtml, getFontSizeToFit };
