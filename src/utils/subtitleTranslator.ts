export interface ParsedCue {
  header?: string;
  timing: string;
  text: string;
}

export interface TranslateLanguageOption {
  code: string;
  label: string;
}

export type TranslateEngine = "ai" | "standard";

export const AUTO_TRANSLATE_LANGUAGES: TranslateLanguageOption[] = [
  { code: "si", label: "සිංහල (Sinhala)" },
  { code: "ta", label: "தமிழ் (Tamil)" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "ar", label: "العربية" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh-CN", label: "中文" },
  { code: "ru", label: "Русский" },
  { code: "pt", label: "Português" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ms", label: "Bahasa Melayu" },
  { code: "th", label: "ไทย" },
  { code: "tr", label: "Türkçe" },
  { code: "it", label: "Italiano" },
  { code: "vi", label: "Tiếng Việt" },
];

const translatedVttCache = new Map<
  string,
  { vtt: string; engine: TranslateEngine }
>();

/**
 * Parse WebVTT (or SRT-converted) content into structured cues.
 */
function parseVttCues(vtt: string): ParsedCue[] {
  const normalized = vtt.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedCue[] = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block || /^WEBVTT\b/i.test(block) || /^NOTE\b/i.test(block)) {
      continue;
    }

    const lines = block.split("\n");
    const timingIdx = lines.findIndex((l) => l.includes("-->"));
    if (timingIdx === -1) continue;

    const timing = lines[timingIdx].trim();
    const textLines = lines.slice(timingIdx + 1);
    const rawText = textLines.join("\n").trim();
    if (!rawText) continue;

    cues.push({ timing, text: rawText });
  }

  return cues;
}

/**
 * Clean a cue's text before translation:
 * - Strip HTML/ASS formatting tags so the translator doesn't corrupt them
 * - Merge wrapped lines into full sentences (crucial for natural Sinhala SOV word order)
 * - Keep dialogue speaker dashes separate so two speakers aren't merged
 */
function cleanCueForTranslation(raw: string): string {
  const noTags = raw
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();

  const lines = noTags
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length <= 1) return lines[0] || "";

  // Preserve two-speaker dialogue lines (starting with "- ")
  const isDialogue = lines.some((l) => /^[-–—]\s*/.test(l));
  if (isDialogue) {
    return lines.join(" / ");
  }

  // Otherwise join broken lines into one complete sentence for better Sinhala grammar
  return lines.join(" ");
}

/**
 * Convert formal textbook Sinhala words/phrases emitted by Google Translate
 * into natural everyday spoken Sinhala (කථන සිංහල) using Safari-safe capture groups.
 */
function humanizeSinhalaCue(text: string): string {
  const B_START = `(^|[\\s"'(\\-–—])`;
  const B_END = `($|[\\s.,!?;:"')\\]\\-–—])`;

  const replacements: Array<[RegExp, string]> = [
    // Multi-word phrases first
    [new RegExp(`${B_START}කුමක්\\s+සිදු\\s+වූයේද${B_END}`, "g"), "$1මොකද වුණේ$2"],
    [new RegExp(`${B_START}මොකක්\\s+සිදු\\s+වූයේද${B_END}`, "g"), "$1මොකද වුණේ$2"],
    [new RegExp(`${B_START}කුමක්\\s+සිදුවූයේද${B_END}`, "g"), "$1මොකද වුණේ$2"],
    [new RegExp(`${B_START}සිදු\\s+වූයේද${B_END}`, "g"), "$1වුණේ$2"],
    [new RegExp(`${B_START}සිදුවූයේද${B_END}`, "g"), "$1වුණේ$2"],
    [new RegExp(`${B_START}සිදු\\s+වූයේ${B_END}`, "g"), "$1වුණේ$2"],
    [new RegExp(`${B_START}සිදුවූයේ${B_END}`, "g"), "$1වුණේ$2"],
    [new RegExp(`${B_START}සිදු\\s+වුණා${B_END}`, "g"), "$1වුණා$2"],
    [new RegExp(`${B_START}සිදුවුණා${B_END}`, "g"), "$1වුණා$2"],
    [new RegExp(`${B_START}කළ\\s+නොහැකිය${B_END}`, "g"), "$1කරන්න බෑ$2"],
    [new RegExp(`${B_START}කළ\\s+නොහැක${B_END}`, "g"), "$1කරන්න බෑ$2"],
    [new RegExp(`${B_START}කළ\\s+හැකිය${B_END}`, "g"), "$1කරන්න පුළුවන්$2"],
    [new RegExp(`${B_START}කළ\\s+හැක${B_END}`, "g"), "$1කරන්න පුළුවන්$2"],
    [new RegExp(`${B_START}මම\\s+නොදනිමි${B_END}`, "g"), "$1මම දන්නේ නෑ$2"],
    [new RegExp(`${B_START}මම\\s+දනිමි${B_END}`, "g"), "$1මම දන්නවා$2"],
    [new RegExp(`${B_START}මම\\s+සිතමි${B_END}`, "g"), "$1මට හිතෙන්නේ$2"],
    [new RegExp(`${B_START}මට\\s+තේරෙන්නේ\\s+නැත${B_END}`, "g"), "$1මට තේරෙන්නේ නෑ$2"],

    // Single-word formal -> spoken conversions
    [new RegExp(`${B_START}නොමැත${B_END}`, "g"), "$1නෑ$2"],
    [new RegExp(`${B_START}කෙසේද${B_END}`, "g"), "$1කොහොමද$2"],
    [new RegExp(`${B_START}කුමක්ද${B_END}`, "g"), "$1මොකක්ද$2"],
    [new RegExp(`${B_START}සමාවන්න${B_END}`, "g"), "$1සමාවෙන්න$2"],
    [new RegExp(`${B_START}මාගේ${B_END}`, "g"), "$1මගේ$2"],
    [new RegExp(`${B_START}ඔබගේ${B_END}`, "g"), "$1ඔයාගේ$2"],
    [new RegExp(`${B_START}ඔබේ${B_END}`, "g"), "$1ඔයාගේ$2"],
    [new RegExp(`${B_START}ඔබට${B_END}`, "g"), "$1ඔයාට$2"],
    [new RegExp(`${B_START}ඔබව${B_END}`, "g"), "$1ඔයාව$2"],
    [new RegExp(`${B_START}ඔබ${B_END}`, "g"), "$1ඔයා$2"],
    [new RegExp(`${B_START}ඔවුන්ගේ${B_END}`, "g"), "$1එයාලගේ$2"],
    [new RegExp(`${B_START}ඔවුන්ට${B_END}`, "g"), "$1එයාලට$2"],
    [new RegExp(`${B_START}ඔවුන්ව${B_END}`, "g"), "$1එයාලව$2"],
    [new RegExp(`${B_START}ඔවුන්${B_END}`, "g"), "$1එයාලා$2"],
    [new RegExp(`${B_START}එය${B_END}`, "g"), "$1ඒක$2"],
    [new RegExp(`${B_START}මෙය${B_END}`, "g"), "$1මේක$2"],
    [new RegExp(`${B_START}කරයි${B_END}`, "g"), "$1කරනවා$2"],
    [new RegExp(`${B_START}සිටියි${B_END}`, "g"), "$1ඉන්නවා$2"],
    [new RegExp(`${B_START}පවසයි${B_END}`, "g"), "$1කියනවා$2"],
    [new RegExp(`${B_START}පැවසීය${B_END}`, "g"), "$1කිව්වා$2"],
    [new RegExp(`${B_START}ගියේය${B_END}`, "g"), "$1ගියා$2"],
    [new RegExp(`${B_START}ආවේය${B_END}`, "g"), "$1ආවා$2"],
    [new RegExp(`${B_START}කළේය${B_END}`, "g"), "$1කළා$2"],
    [new RegExp(`${B_START}විය${B_END}`, "g"), "$1වුණා$2"],
    [new RegExp(`${B_START}තිබේ${B_END}`, "g"), "$1තියෙනවා$2"],
  ];

  let out = text;
  for (const [pattern, replacement] of replacements) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Post-process translated subtitle text for clean on-screen readability.
 */
function polishCue(translated: string, wasDialogue: boolean): string {
  let out = translated
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (wasDialogue && out.includes(" / ")) {
    out = out
      .split(/\s*\/\s*/)
      .map((part) => (part.startsWith("-") ? part : `- ${part}`))
      .join("\n");
  }

  return out;
}

async function googleTranslateRaw(
  text: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
    targetLang
  )}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Translate HTTP ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return (data[0] as Array<[string, ...unknown[]]>)
      .map((seg) => (typeof seg?.[0] === "string" ? seg[0] : ""))
      .join("");
  }
  return text;
}

/**
 * Translate a batch of strings together using a rare marker token
 * so Google Translate keeps surrounding sentence context while preserving alignment.
 */
async function translateBatch(
  texts: string[],
  targetLang: string,
  signal?: AbortSignal
): Promise<string[]> {
  if (texts.length === 0) return [];
  const DELIM = "\n⟪MZSEP⟫\n";
  const joined = texts.join(DELIM);

  try {
    const translated = await googleTranslateRaw(joined, targetLang, signal);
    const parts = translated.split(/\s*⟪\s*MZSEP\s*⟫\s*/i);
    if (parts.length === texts.length) {
      return parts.map((p, idx) => p.trim() || texts[idx]);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // Fallback: translate in smaller sub-batches or individually if delimiter count drifted
  if (texts.length > 1) {
    const mid = Math.ceil(texts.length / 2);
    const left = await translateBatch(texts.slice(0, mid), targetLang, signal);
    const right = await translateBatch(texts.slice(mid), targetLang, signal);
    return [...left, ...right];
  }

  try {
    return [await googleTranslateRaw(texts[0], targetLang, signal)];
  } catch (err) {
    if (signal?.aborted) throw err;
    return [texts[0]];
  }
}

function shouldMergeWithNext(
  current: { text: string; isDialogue: boolean },
  next: { text: string; isDialogue: boolean },
  currentGroupSize: number
): boolean {
  if (currentGroupSize >= 3) return false;
  if (current.isDialogue || next.isDialogue) return false;

  const cur = current.text.trim();
  const nxt = next.text.trim();
  if (!cur || !nxt) return false;
  if (/[.?!…:"')\]—]$/.test(cur)) return false;
  if (/^[\[(*♪\-–—]/.test(nxt)) return false;

  return /^[a-z]/.test(nxt) || /[,;–—-]$/.test(cur);
}

function splitTranslatedAcrossCues(
  translated: string,
  originalLengths: number[]
): string[] {
  const count = originalLengths.length;
  if (count <= 1) return [translated.trim()];

  const words = translated.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return originalLengths.map(() => "");
  if (words.length <= count) {
    return originalLengths.map((_, i) => words[i] ?? "");
  }

  const totalOrig = originalLengths.reduce((sum, len) => sum + Math.max(1, len), 0);
  const totalWordsChars = words.reduce((sum, w) => sum + w.length, 0);

  const result: string[] = [];
  let wordIdx = 0;
  let accOrig = 0;
  let accChars = 0;

  for (let part = 0; part < count; part++) {
    if (part === count - 1) {
      result.push(words.slice(wordIdx).join(" "));
      break;
    }

    accOrig += Math.max(1, originalLengths[part]);
    const targetChars = (accOrig / totalOrig) * totalWordsChars;
    const partWords: string[] = [];

    // Always give each cue at least 1 word while leaving enough for remaining cues
    while (wordIdx < words.length - (count - 1 - part)) {
      const w = words[wordIdx];
      partWords.push(w);
      accChars += w.length;
      wordIdx++;
      if (accChars >= targetChars) break;
    }

    result.push(partWords.join(" "));
  }

  return result;
}

async function translateCuesWithGoogle(
  cues: Array<{ text: string; isDialogue: boolean }>,
  targetLang: string,
  onSliceProgress?: (doneCount: number) => void,
  signal?: AbortSignal
): Promise<string[]> {
  if (cues.length === 0) return [];

  // Merge multi-cue sentences (up to 3 cues) so SOV languages receive full sentence context
  const groups: Array<{ indices: number[]; mergedText: string }> = [];
  let i = 0;
  while (i < cues.length) {
    const indices = [i];
    const parts = [cues[i].text];
    while (
      i + 1 < cues.length &&
      shouldMergeWithNext(cues[i], cues[i + 1], indices.length)
    ) {
      i++;
      indices.push(i);
      parts.push(cues[i].text);
    }
    groups.push({ indices, mergedText: parts.join(" ") });
    i++;
  }

  const batches: Array<{ startGroupIdx: number; items: string[]; cueCount: number }> = [];
  let curItems: string[] = [];
  let curChars = 0;
  let curCueCount = 0;
  let startGroupIdx = 0;

  for (let g = 0; g < groups.length; g++) {
    const t = groups[g].mergedText;
    if (curItems.length > 0 && (curChars + t.length > 1350 || curItems.length >= 18)) {
      batches.push({ startGroupIdx, items: curItems, cueCount: curCueCount });
      curItems = [];
      curChars = 0;
      curCueCount = 0;
      startGroupIdx = g;
    }
    curItems.push(t);
    curChars += t.length + 10;
    curCueCount += groups[g].indices.length;
  }
  if (curItems.length > 0) {
    batches.push({ startGroupIdx, items: curItems, cueCount: curCueCount });
  }

  const outCues = new Array<string>(cues.length);
  const CONCURRENCY = 3;
  const isSinhala = targetLang.toLowerCase() === "si";

  for (let b = 0; b < batches.length; b += CONCURRENCY) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const slice = batches.slice(b, b + CONCURRENCY);
    await Promise.all(
      slice.map(async (batch) => {
        const translatedGroups = await translateBatch(batch.items, targetLang, signal);
        translatedGroups.forEach((translatedGroupText, offset) => {
          const group = groups[batch.startGroupIdx + offset];
          const splitParts = splitTranslatedAcrossCues(
            translatedGroupText,
            group.indices.map((idx) => cues[idx].text.length)
          );
          group.indices.forEach((cueIdx, pIdx) => {
            const rawPart = splitParts[pIdx] ?? "";
            const humanized = isSinhala ? humanizeSinhalaCue(rawPart) : rawPart;
            outCues[cueIdx] = polishCue(humanized, cues[cueIdx].isDialogue);
          });
        });
        onSliceProgress?.(batch.cueCount);
      })
    );
  }

  return outCues;
}

async function translateBatchWithGemini(
  lines: string[],
  targetLang: string,
  targetLangName?: string,
  signal?: AbortSignal
): Promise<{ available: true; translations: string[] } | { available: false }> {
  try {
    const res = await fetch("/api/translate-sub", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lines, targetLang, targetLangName }),
    });
    if (!res.ok) return { available: false };
    const data = (await res.json()) as {
      available?: boolean;
      translations?: unknown;
    };
    if (
      data.available &&
      Array.isArray(data.translations) &&
      data.translations.length === lines.length
    ) {
      return {
        available: true,
        translations: data.translations.map((t, idx) =>
          typeof t === "string" && t.trim() ? t.trim() : lines[idx]
        ),
      };
    }
    return { available: false };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { available: false };
  }
}

/**
 * Fetches a VTT/SRT subtitle URL, translates all cues to any target language
 * using Gemini AI when configured (falling back seamlessly to multi-cue
 * context-merged + spoken-Sinhala-humanized free translation), and returns a WebVTT string.
 */
export async function translateSubtitleTrack(
  sourceUrl: string,
  targetLang: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
  onEngineDetected?: (engine: TranslateEngine) => void
): Promise<string> {
  const cacheKey = `${sourceUrl}::${targetLang}`;
  const cached = translatedVttCache.get(cacheKey);
  if (cached) {
    onEngineDetected?.(cached.engine);
    onProgress?.(100);
    return cached.vtt;
  }

  const res = await fetch(sourceUrl, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch subtitle (${res.status})`);
  }
  const raw = await res.text();
  // Ensure SRT timestamps are normalized to VTT if needed
  const asVtt = raw.trimStart().startsWith("WEBVTT")
    ? raw
    : "WEBVTT\n\n" +
      raw
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n")
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");

  const cues = parseVttCues(asVtt);
  if (cues.length === 0) {
    throw new Error("No subtitle cues found");
  }

  const cleaned = cues.map((c) => {
    const isDialogue = c.text
      .split("\n")
      .some((l) => /^[-–—]\s*/.test(l.trim()));
    return {
      timing: c.timing,
      text: cleanCueForTranslation(c.text),
      isDialogue,
    };
  });

  const targetLangName = AUTO_TRANSLATE_LANGUAGES.find(
    (l) => l.code.toLowerCase() === targetLang.toLowerCase()
  )?.label;

  // Build larger AI batches (~2400 chars / up to 35 cues) for better scene context
  const aiBatches: Array<{ startIdx: number; items: string[] }> = [];
  let curItems: string[] = [];
  let curChars = 0;
  let startIdx = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const t = cleaned[i].text;
    if (curItems.length > 0 && (curChars + t.length > 2400 || curItems.length >= 35)) {
      aiBatches.push({ startIdx, items: curItems });
      curItems = [];
      curChars = 0;
      startIdx = i;
    }
    curItems.push(t);
    curChars += t.length + 12;
  }
  if (curItems.length > 0) {
    aiBatches.push({ startIdx, items: curItems });
  }

  const translatedTexts = new Array<string>(cleaned.length);
  let completed = 0;
  const reportProgress = (delta: number) => {
    completed += delta;
    onProgress?.(Math.min(99, Math.round((completed / cleaned.length) * 100)));
  };

  let usedEngine: TranslateEngine = "standard";

  // Probe/translate first batch with Gemini AI endpoint
  const firstBatch = aiBatches[0];
  const firstAiRes = await translateBatchWithGemini(
    firstBatch.items,
    targetLang,
    targetLangName,
    signal
  );

  if (firstAiRes.available) {
    usedEngine = "ai";
    onEngineDetected?.("ai");

    firstAiRes.translations.forEach((txt, offset) => {
      const idx = firstBatch.startIdx + offset;
      translatedTexts[idx] = polishCue(txt, cleaned[idx].isDialogue);
    });
    reportProgress(firstBatch.items.length);

    const AI_CONCURRENCY = 2;
    for (let b = 1; b < aiBatches.length; b += AI_CONCURRENCY) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const slice = aiBatches.slice(b, b + AI_CONCURRENCY);
      await Promise.all(
        slice.map(async (batch) => {
          const batchRes = await translateBatchWithGemini(
            batch.items,
            targetLang,
            targetLangName,
            signal
          );
          if (batchRes.available) {
            batchRes.translations.forEach((txt, offset) => {
              const idx = batch.startIdx + offset;
              translatedTexts[idx] = polishCue(txt, cleaned[idx].isDialogue);
            });
            reportProgress(batch.items.length);
          } else {
            // Per-batch fallback if AI rate-limited or errored mid-track
            const subCues = cleaned.slice(
              batch.startIdx,
              batch.startIdx + batch.items.length
            );
            const fallbackOut = await translateCuesWithGoogle(
              subCues,
              targetLang,
              reportProgress,
              signal
            );
            fallbackOut.forEach((txt, offset) => {
              translatedTexts[batch.startIdx + offset] = txt;
            });
          }
        })
      );
    }
  } else {
    usedEngine = "standard";
    onEngineDetected?.("standard");
    const fallbackAll = await translateCuesWithGoogle(
      cleaned,
      targetLang,
      reportProgress,
      signal
    );
    fallbackAll.forEach((txt, idx) => {
      translatedTexts[idx] = txt;
    });
  }

  const vttLines = ["WEBVTT", ""];
  for (let i = 0; i < cleaned.length; i++) {
    vttLines.push(cleaned[i].timing);
    vttLines.push(translatedTexts[i] ?? cleaned[i].text);
    vttLines.push("");
  }

  const finalVtt = vttLines.join("\n");
  if (translatedVttCache.size >= 20) {
    const oldest = translatedVttCache.keys().next().value;
    if (oldest !== undefined) translatedVttCache.delete(oldest);
  }
  translatedVttCache.set(cacheKey, { vtt: finalVtt, engine: usedEngine });
  onProgress?.(100);
  return finalVtt;
}

export async function translateSubtitleTrackToSinhala(
  sourceUrl: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<string> {
  return translateSubtitleTrack(sourceUrl, "si", onProgress, signal);
}
