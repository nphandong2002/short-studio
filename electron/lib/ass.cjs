// Build animated ASS subtitles (libass) for the 1080x1920 canvas.
const W = 1080, H = 1920;

function assColor(hex, alpha = 0) {
  const h = String(hex || '#FFFFFF').replace('#', '').padEnd(6, '0');
  const r = h.slice(0, 2), g = h.slice(2, 4), b = h.slice(4, 6);
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}
const c = (hex) => assColor(hex).replace(/^&H00/, '&H') + '&'; // inline \c form
function ts(t) {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
}
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, ' ');

// Group words into display lines.
function groupLines(words, perLine = 4) {
  const lines = [];
  let cur = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    cur.push(w);
    const next = words[i + 1];
    const gap = next ? next.s - w.e : 99;
    if (cur.length >= perLine || gap > 0.6 || /[.!?…。！？,，]$/.test(w.w)) { lines.push(cur); cur = []; }
  }
  if (cur.length) lines.push(cur);
  return lines.map((ws, i) => {
    const nextLine = lines[i + 1];
    const end = nextLine ? Math.min(ws[ws.length - 1].e + 0.4, nextLine[0].s) : ws[ws.length - 1].e + 0.4;
    return { words: ws, s: ws[0].s, e: Math.max(end, ws[ws.length - 1].e) };
  });
}

const EMOTION_STYLE = { excited: 'wordpop', funny: 'bounce', serious: 'classic', dramatic: 'neon', inspiring: 'karaoke', calm: 'minimal', shocking: 'hormozi' };
const RAINBOW = ['#FF4D4D', '#FFB020', '#FFE94D', '#4DFF88', '#4DD2FF', '#B36BFF'];

function build(words, sub, { emotion, duration } = {}) {
  let style = sub.style || 'karaoke';
  if (style === 'auto') style = EMOTION_STYLE[emotion] || 'hormozi';
  const upper = sub.upper || style === 'hormozi';
  const size = Math.round((sub.size || 58) * (style === 'minimal' ? 0.75 : 1));
  const font = sub.font || 'Segoe UI';
  const base = sub.color || '#FFFFFF';
  const accent = sub.accent || '#FFD400';
  const outline = sub.outline || '#000000';
  const bord = style === 'minimal' ? 0 : style === 'hormozi' ? 7 : (sub.outlineWidth ?? 4);
  const y = Math.round(((sub.y ?? 72) / 100) * H);
  const pos = `\\an5\\pos(${W / 2},${y})`;
  const ws = words.map((w) => ({ ...w, w: upper ? w.w.toLocaleUpperCase() : w.w }));
  const lines = groupLines(ws, sub.wordsPerLine || 4);

  const styles = [
    `Style: Main,${font},${size},${assColor(base)},${assColor(accent)},${assColor(outline)},${assColor('#000000', 0.4)},-1,0,0,0,100,100,0,0,1,${bord},${style === 'minimal' ? 3 : 2},5,60,60,0,1`,
    `Style: Box,${font},${size},${assColor(base)},${assColor(accent)},${assColor(style === 'classic' ? '#000000' : accent, style === 'classic' ? 0.45 : 0)},${assColor('#000000', 1)},-1,0,0,0,100,100,0,0,3,${style === 'classic' ? 14 : 10},0,5,60,60,0,1`,
  ];
  const ev = [];
  const add = (layer, s, e, st, text) => { if (e - s > 0.01) ev.push(`Dialogue: ${layer},${ts(s)},${ts(e)},${st},,0,0,0,,${text}`); };

  const perWord = (line, fn, layer = 1, st = 'Main') => {
    line.words.forEach((_, k) => {
      const s = k === 0 ? line.s : line.words[k].s;
      const e = k === line.words.length - 1 ? line.e : line.words[k + 1].s;
      add(layer, s, e, st, fn(k));
    });
  };
  const join = (line, fn) => line.words.map((w, i) => fn(w, i)).join(' ');

  lines.forEach((line, li) => {
    switch (style) {
      case 'karaoke':
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i <= k ? `{\\c${c(accent)}}${esc(w.w)}` : `{\\c${c(base)}}${esc(w.w)}`));
        break;
      case 'wordpop':
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i === k
          ? `{\\c${c(accent)}\\fscx125\\fscy125\\t(0,120,\\fscx100\\fscy100)}${esc(w.w)}{\\c${c(base)}\\fscx100\\fscy100}`
          : esc(w.w)));
        break;
      case 'yellowbox':
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i === k ? `{\\1a&HFF&\\3a&H00&}${esc(w.w)}{\\3a&HFF&}` : `{\\1a&HFF&\\3a&HFF&}${esc(w.w)}`), 0, 'Box');
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i === k ? `{\\c&H000000&\\bord0\\shad0}${esc(w.w)}{\\c${c(base)}\\bord${bord}\\shad2}` : esc(w.w)), 1);
        break;
      case 'bounce':
        perWord(line, (k) => `{${pos}${k === 0 ? '\\fscx60\\fscy60\\t(0,140,\\fscx112\\fscy112)\\t(140,240,\\fscx100\\fscy100)' : ''}}` +
          join(line, (w, i) => i === k ? `{\\c${c(accent)}}${esc(w.w)}{\\c${c(base)}}` : esc(w.w)));
        break;
      case 'hormozi': {
        const acc = li % 2 === 0 ? accent : '#3CF56B';
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i === k ? `{\\c${c(acc)}\\fscx110\\fscy110}${esc(w.w)}{\\c${c(base)}\\fscx100\\fscy100}` : esc(w.w)));
        break;
      }
      case 'typewriter':
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i < k ? esc(w.w) : i === k ? `{\\c${c(accent)}}${esc(w.w)}{\\c${c(base)}}` : `{\\alpha&HFF&}${esc(w.w)}{\\alpha&H00&}`));
        break;
      case 'neon':
        add(0, line.s, line.e, 'Main', `{${pos}\\1a&HFF&\\3c${c(accent)}\\bord10\\blur12\\shad0}` + join(line, (w) => esc(w.w)));
        perWord(line, (k) => `{${pos}\\3c${c(accent)}\\bord2\\shad0}` + join(line, (w, i) => i === k ? `{\\c${c(accent)}\\3c&HFFFFFF&}${esc(w.w)}{\\c${c(base)}\\3c${c(accent)}}` : esc(w.w)));
        break;
      case 'classic':
        add(1, line.s, line.e, 'Box', `{${pos}}` + join(line, (w) => esc(w.w)));
        break;
      case 'rainbow':
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => `{\\c${c(RAINBOW[(li * 2 + i) % RAINBOW.length])}${i === k ? '\\fscx115\\fscy115' : '\\fscx100\\fscy100'}}${esc(w.w)}`));
        break;
      case 'minimal':
        add(1, line.s, line.e, 'Main', `{${pos}\\fad(120,120)}` + join(line, (w) => esc(w.w)));
        break;
      case 'dualline': {
        if (li % 2 === 1) break; // handled with the previous line
        const other = lines[li + 1];
        const both = [line, other].filter(Boolean);
        const end = both[both.length - 1].e;
        both.forEach((cur, ci) => {
          cur.words.forEach((_, k) => {
            const s = k === 0 ? cur.s : cur.words[k].s;
            const e = k === cur.words.length - 1 ? (ci === 0 && other ? other.s : end) : cur.words[k + 1].s;
            const txt = both.map((ln, lj) => ln.words.map((w, i) => lj === ci
              ? (i === k ? `{\\c${c(accent)}\\alpha&H00&}${esc(w.w)}{\\c${c(base)}}` : `{\\alpha&H00&}${esc(w.w)}`)
              : `{\\alpha&H80&}${esc(w.w)}`).join(' ')).join('\\N');
            add(1, s, e, 'Main', `{${pos}}` + txt);
          });
        });
        break;
      }
      default:
        perWord(line, (k) => `{${pos}}` + join(line, (w, i) => i === k ? `{\\c${c(accent)}}${esc(w.w)}{\\c${c(base)}}` : esc(w.w)));
    }
  });

  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${ev.join('\n')}
`;
}

module.exports = { build, groupLines, EMOTION_STYLE };
