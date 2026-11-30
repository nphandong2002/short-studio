// Gemini API: highlight analysis, titles/captions, transcription fallback.
const fs = require('fs');
const { getSettings, logger } = require('./core.cjs');

const API = 'https://generativelanguage.googleapis.com/v1beta';
let keyIndex = 0;

function keys() { return (getSettings().geminiKeys || []).map((k) => k.trim()).filter(Boolean); }

async function call(model, body, signal) {
  const ks = keys();
  if (!ks.length) throw new Error('Chưa có Gemini API Key');
  let lastErr;
  for (let attempt = 0; attempt < ks.length * 2; attempt++) {
    const key = ks[keyIndex % ks.length];
    const res = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const j = await res.json();
      const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      if (!text) throw new Error('Gemini không trả về nội dung (' + (j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || 'rỗng') + ')');
      return text;
    }
    const errText = await res.text();
    lastErr = new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 300)}`);
    if (res.status === 429 || res.status >= 500 || res.status === 403) {
      keyIndex++;
      logger.warn('GEMINI', `Key #${(keyIndex - 1) % ks.length + 1} lỗi ${res.status}, đổi key / thử lại...`);
      await new Promise((r) => setTimeout(r, res.status === 429 ? 3000 : 1500));
      continue;
    }
    throw lastErr;
  }
  throw lastErr;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) return JSON.parse(m[0]);
  throw new Error('Không đọc được JSON từ Gemini');
}

async function listModels(key) {
  const k = key || keys()[0];
  if (!k) throw new Error('Chưa có API Key');
  const res = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': k } });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name))
    .map((m) => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name }));
}

// ---------- transcript helpers ----------
function wordsToLines(words, maxWords = 22) {
  const lines = [];
  let cur = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!cur) cur = { s: w.s, e: w.e, words: [] };
    cur.words.push(w.w); cur.e = w.e;
    const next = words[i + 1];
    const gap = next ? next.s - w.e : 99;
    if (/[.!?…。！？]$/.test(w.w) || gap > 0.8 || cur.words.length >= maxWords) { lines.push(cur); cur = null; }
  }
  if (cur) lines.push(cur);
  return lines.map((l) => ({ s: l.s, e: l.e, text: l.words.join(' ') }));
}

const LENGTHS = {
  auto: [20, 75], short: [15, 30], medium: [30, 60], long: [60, 90], xlong: [90, 180],
};
const MODE_TEXT = {
  viral: 'VIRAL SCRIPT REMIX: each clip may stitch 1-4 NON-contiguous segments into a tight narrative (hook → context → payoff/twist). The FIRST segment must be the strongest, most curiosity-inducing hook line. Keep segments in an order that still makes sense.',
  highlight: 'CONTINUOUS HIGHLIGHTS: each clip is exactly ONE contiguous segment with a strong opening line and a satisfying ending.',
  podcast: 'PODCAST QUOTES: each clip is one contiguous segment containing a complete, quotable insight, hot take or story from the conversation.',
  funny: 'FUNNY / REACTION MOMENTS: pick the funniest, most surprising or reaction-worthy moments, one contiguous segment each with setup and punchline.',
  edu: 'TIPS & KNOWLEDGE: pick self-contained useful tips, facts or explanations; one contiguous segment each, must make sense standalone.',
  story: 'EMOTIONAL STORYTELLING: pick emotional, inspiring or dramatic story moments; may stitch up to 3 segments to complete the arc.',
};
const LANG_NAMES = { vi: 'Vietnamese', en: 'English', ja: 'Japanese', zh: 'Chinese (Simplified)', ko: 'Korean', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', th: 'Thai', id: 'Indonesian', hi: 'Hindi', ru: 'Russian' };

const CLIP_SCHEMA = {
  type: 'OBJECT',
  properties: {
    clips: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          caption: { type: 'STRING' },
          hashtags: { type: 'ARRAY', items: { type: 'STRING' } },
          score: { type: 'INTEGER' },
          emotion: { type: 'STRING', enum: ['excited', 'funny', 'serious', 'dramatic', 'inspiring', 'calm', 'shocking'] },
          segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' } }, required: ['start', 'end'] } },
          reason: { type: 'STRING' },
        },
        required: ['title', 'caption', 'hashtags', 'score', 'emotion', 'segments'],
      },
    },
  },
  required: ['clips'],
};

async function analyze({ words, duration, language, cut, videoName, extra = '', signal }) {
  const s = getSettings();
  const lines = wordsToLines(words);
  const transcript = lines.map((l) => `[${l.s.toFixed(1)}-${l.e.toFixed(1)}] ${l.text}`).join('\n');
  const [minL, maxL] = LENGTHS[cut.length] || LENGTHS.auto;
  const count = cut.count === 'auto'
    ? `Choose the best number of clips yourself (roughly one per 2-4 minutes of strong content, between 1 and 12). Quality over quantity.`
    : `Return exactly ${cut.count} clips (fewer only if the video is too short).`;
  const titleLang = cut.titleLang === 'source' ? `the same language as the video (detected: ${language})` : LANG_NAMES[cut.titleLang] || cut.titleLang;
  const prompt = `You are a top short-form video editor (TikTok, YouTube Shorts, Reels) who knows exactly what goes viral.
Video file: "${videoName}" — duration ${duration.toFixed(1)}s, spoken language: ${language}.
Below is the timestamped transcript (seconds). Select the best moments to turn into vertical shorts.

MODE: ${MODE_TEXT[cut.mode] || MODE_TEXT.viral}
LENGTH: total duration of each clip (sum of its segments) must be between ${minL} and ${maxL} seconds.
COUNT: ${count}
RULES:
- Segment start/end must align with the transcript timestamps; never cut mid-sentence; start where a sentence starts and end where a sentence ends.
- Segments of one clip must not overlap. Different clips should not reuse the same lines.
- "title": a short scroll-stopping hook headline (max 8 words, no hashtags, no emojis) in ${titleLang}.
- "caption": a 1-2 sentence social post caption in ${titleLang}, may include 1-2 emojis.
- "hashtags": 3-6 relevant hashtags without spaces, each starting with #.
- "score": predicted virality 0-100 (be honest, spread scores out).
- "emotion": the dominant emotion of the clip.
- Sort clips by score descending.

${extra ? '\n' + extra + '\n' : ''}
TRANSCRIPT:
${transcript}`;
  const text = await call(s.geminiModel || 'gemini-2.5-flash', {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.6, responseMimeType: 'application/json', responseSchema: CLIP_SCHEMA },
  }, signal);
  return parseJson(text).clips || [];
}

// Fallback when no Gemini key: choose dense-speech windows aligned to sentences.
function heuristicClips({ words, duration, cut, activity }) {
  const lines = wordsToLines(words);
  const [minL, maxL] = LENGTHS[cut.length] || LENGTHS.auto;
  const target = Math.min(maxL, Math.max(minL, (minL + maxL) / 2));
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    let j = i, dur = 0, wc = 0;
    while (j < lines.length && lines[j].e - lines[i].s < target) { wc += lines[j].text.split(' ').length; j++; }
    if (j > i) {
      dur = lines[j - 1].e - lines[i].s;
      if (dur >= minL * 0.8) candidates.push({ i, j: j - 1, dur, density: wc / dur, q: /\?/.test(lines[i].text) ? 1.15 : 1 });
    }
  }
  const rank = (c) => c.density * c.q * (activity ? 1 + activity(lines[c.i].s, lines[c.j].e) : 1);
  candidates.sort((a, b) => rank(b) - rank(a));
  const want = cut.count === 'auto' ? Math.max(1, Math.min(8, Math.round(duration / 180))) : Number(cut.count);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= want) break;
    if (picked.some((p) => !(c.j < p.i || c.i > p.j))) continue;
    picked.push(c);
  }
  return picked.map((c, k) => {
    const first = lines[c.i].text.split(' ').slice(0, 7).join(' ').replace(/[,.;:]+$/, '');
    return {
      title: first, caption: lines[c.i].text, hashtags: ['#shorts', '#viral', '#fyp'],
      score: Math.max(50, Math.round(90 - k * 5)), emotion: 'excited',
      segments: [{ start: lines[c.i].s, end: lines[c.j].e }],
    };
  });
}

// No captions: let Gemini watch the public YouTube video itself (no download), in chunks of up to 2h.
async function analyzeYoutube({ url, duration, cut, videoName, extra = '', signal }) {
  const s = getSettings();
  const [minL, maxL] = LENGTHS[cut.length] || LENGTHS.auto;
  const CHUNK = 7200;
  const chunks = [];
  for (let t = 0; t < Math.max(duration, 1); t += CHUNK) chunks.push([t, Math.min(duration || CHUNK, t + CHUNK)]);
  const titleLang = cut.titleLang === 'source' ? 'the same language as the video' : LANG_NAMES[cut.titleLang] || cut.titleLang;
  const per = cut.count === 'auto' ? null : Math.max(1, Math.ceil(Number(cut.count) / chunks.length));
  let all = [];
  for (const [a, b] of chunks) {
    logger.info('AI', `Gemini xem trực tiếp video qua link: ${Math.round(a / 60)}-${Math.round(b / 60)} phút...`);
    const prompt = `You are a top short-form video editor. Watch this part of the video "${videoName}" (from ${a}s to ${b}s of the full video) and pick the best moments for vertical shorts.
MODE: ${MODE_TEXT[cut.mode] || MODE_TEXT.viral}
LENGTH: total duration of each clip must be between ${minL} and ${maxL} seconds.
COUNT: ${per ? `exactly ${per} clips` : 'choose the best number yourself (about one per 5-10 minutes of strong content, max 10)'}.
IMPORTANT: all start/end values are in SECONDS FROM THE START OF THE FULL VIDEO (so between ${a} and ${b}). Cut at sentence boundaries.
"title": short hook headline (max 8 words) in ${titleLang}. "caption": 1-2 sentence post caption in ${titleLang}. "hashtags": 3-6. "score": virality 0-100. Sort by score.${extra ? '\n' + extra : ''}`;
    const text = await call(s.geminiModel || 'gemini-2.5-flash', {
      contents: [{ role: 'user', parts: [
        { fileData: { fileUri: url }, videoMetadata: { startOffset: `${a}s`, endOffset: `${b}s` } },
        { text: prompt },
      ] }],
      generationConfig: { temperature: 0.6, mediaResolution: 'MEDIA_RESOLUTION_LOW', responseMimeType: 'application/json', responseSchema: CLIP_SCHEMA },
    }, signal);
    let clips = parseJson(text).clips || [];
    // If the model answered relative to the chunk, shift into the full-video timeline.
    const segs = clips.flatMap((c) => c.segments || []);
    if (a > 0 && segs.length && segs.every((g) => g.end <= b - a + 5) && segs.some((g) => g.start < a)) {
      clips = clips.map((c) => ({ ...c, segments: c.segments.map((g) => ({ start: g.start + a, end: g.end + a })) }));
    }
    all = all.concat(clips.map((c) => ({ ...c, segments: (c.segments || []).filter((g) => g.end > g.start && g.start >= a - 5 && g.end <= b + 5) })));
  }
  all.sort((x, y) => (y.score || 0) - (x.score || 0));
  return cut.count === 'auto' ? all : all.slice(0, Number(cut.count));
}

async function transcribeAudio(mp3, signal) {
  const s = getSettings();
  const data = fs.readFileSync(mp3).toString('base64');
  const text = await call(s.geminiModel || 'gemini-2.5-flash', {
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: 'audio/mp3', data } },
      { text: 'Transcribe this audio verbatim in its original language. Return JSON {"language":"<ISO code>","segments":[{"start":sec,"end":sec,"text":"..."}]} with accurate timestamps in seconds; segments of at most ~10 words.' },
    ] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
  }, signal);
  const j = parseJson(text);
  const words = [];
  for (const seg of j.segments || []) {
    const ws = String(seg.text || '').trim().split(/\s+/).filter(Boolean);
    const d = Math.max(0.1, (seg.end - seg.start) / Math.max(1, ws.length));
    ws.forEach((w, i) => words.push({ w, s: seg.start + i * d, e: seg.start + (i + 1) * d }));
  }
  return { language: j.language || 'auto', words };
}

async function rewriteTitle(title, lang) {
  const s = getSettings();
  const text = await call(s.geminiModel || 'gemini-2.5-flash', {
    contents: [{ role: 'user', parts: [{ text: `Rewrite this short-video hook title to be more scroll-stopping (max 8 words, same language${lang ? ' ' + lang : ''}). Return only the title.\n\n${title}` }] }],
    generationConfig: { temperature: 0.9 },
  });
  return text.trim().replace(/^"|"$/g, '');
}

module.exports = { analyze, analyzeYoutube, heuristicClips, transcribeAudio, listModels, rewriteTitle, wordsToLines, hasKey: () => keys().length > 0 };
