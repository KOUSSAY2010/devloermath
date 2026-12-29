import fs from "node:fs";
import path from "node:path";

/**
 * Audio and Caption Validation Module for Cinematic Shorts Pipeline
 * Strictly validates WAV files and words.json without silent fallbacks or fake audio.
 */

export function validateWavFile(wavPath) {
  if (!fs.existsSync(wavPath)) {
    throw new Error(`[Audio Validation] ملف الصوت غير موجود: ${wavPath}`);
  }

  const stats = fs.statSync(wavPath);
  if (stats.size === 0) {
    throw new Error(`[Audio Validation] ملف الصوت فارغ (حجمه صفر): ${wavPath}`);
  }

  const buffer = fs.readFileSync(wavPath);
  if (buffer.length < 44) {
    throw new Error(`[Audio Validation] ملف WAV غير صالح (حجم أقل من ترويسة 44 بايت): ${wavPath}`);
  }

  const riff = buffer.toString("ascii", 0, 4);
  const wave = buffer.toString("ascii", 8, 12);

  if (riff !== "RIFF" || wave !== "WAVE") {
    throw new Error(`[Audio Validation] ترويسة ملف WAV تالفة أو غير مطابقة للمعايير القياسية: ${wavPath}`);
  }

  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let bitsPerSample = 0;
  let dataSize = 0;
  let pcmDataStart = 0;
  let foundFmt = false;
  let foundData = false;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;

    if (chunkId === "fmt " && payloadStart + 16 <= buffer.length) {
      channels = buffer.readUInt16LE(payloadStart + 2);
      sampleRate = buffer.readUInt32LE(payloadStart + 4);
      byteRate = buffer.readUInt32LE(payloadStart + 8);
      bitsPerSample = buffer.readUInt16LE(payloadStart + 14);
      foundFmt = true;
    } else if (chunkId === "data") {
      dataSize = chunkSize;
      pcmDataStart = payloadStart;
      foundData = true;
      break;
    }

    offset = payloadStart + chunkSize + (chunkSize % 2);
  }

  if (!foundFmt || !foundData) {
    throw new Error(`[Audio Validation] ملف WAV يفتقد إلى مقطع fmt أو data: ${wavPath}`);
  }

  if (channels <= 0 || channels > 8) {
    throw new Error(`[Audio Validation] عدد قنوات الصوت غير صالح (${channels}): ${wavPath}`);
  }

  if (sampleRate < 8000 || sampleRate > 192000) {
    throw new Error(`[Audio Validation] معدل العينة (Sample Rate) غير صالح (${sampleRate} Hz): ${wavPath}`);
  }

  if (dataSize <= 0) {
    throw new Error(`[Audio Validation] حجم بيانات الصوت في ملف WAV يساوي صفر: ${wavPath}`);
  }

  const durationSec = byteRate > 0 ? dataSize / byteRate : 0;
  if (durationSec <= 0) {
    throw new Error(`[Audio Validation] مدة الصوت غير صالحة أو صفر ثانية: ${wavPath}`);
  }

  const pcmBytes = buffer.subarray(pcmDataStart, Math.min(buffer.length, pcmDataStart + dataSize));
  let sumSquares = 0;
  let sampleCount = 0;
  const step = bitsPerSample === 16 ? 2 : (bitsPerSample === 32 ? 4 : 2);

  for (let i = 0; i <= pcmBytes.length - step; i += step) {
    let sample = 0;
    if (bitsPerSample === 16) {
      sample = pcmBytes.readInt16LE(i) / 32768.0;
    } else if (bitsPerSample === 32) {
      sample = pcmBytes.readFloatLE ? pcmBytes.readFloatLE(i) : (pcmBytes.readInt32LE(i) / 2147483648.0);
    } else {
      sample = (pcmBytes[i] - 128) / 128.0;
    }
    sumSquares += sample * sample;
    sampleCount++;
  }

  const rms = sampleCount > 0 ? Math.sqrt(sumSquares / sampleCount) : 0;
  if (rms < 0.000001) {
    throw new Error(`[Audio Validation] ملف الصوت صامت تماماً (RMS energy = ${rms}): ${wavPath}`);
  }

  return {
    valid: true,
    durationSec,
    sampleRate,
    channels,
    bitsPerSample,
    rms
  };
}

export function validateWordsJson(wordsJsonPath, audioDurationSec) {
  if (!fs.existsSync(wordsJsonPath)) {
    throw new Error(`[Caption Validation] ملف التوقيت غير موجود: ${wordsJsonPath}`);
  }

  let words;
  try {
    const content = fs.readFileSync(wordsJsonPath, "utf8");
    words = JSON.parse(content);
  } catch (e) {
    throw new Error(`[Caption Validation] ملف words.json يحتوي على هيكل JSON غير صالح: ${e.message}`);
  }

  if (!Array.isArray(words)) {
    throw new Error(`[Caption Validation] ملف words.json يجب أن يكون مصفوفة (Array).`);
  }

  if (words.length === 0) {
    throw new Error(`[Caption Validation] ملف words.json فارغ لا يحتوي على كلمات.`);
  }

  let previousEnd = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const wordText = w.word || w.w;
    const startTime = typeof w.start === "number" ? w.start : w.s;
    const endTime = typeof w.end === "number" ? w.end : w.e;

    if (!wordText || typeof wordText !== "string" || wordText.trim() === "") {
      throw new Error(`[Caption Validation] كلمة فارغة أو غير صالحة في الفهرس ${i}`);
    }

    if (typeof startTime !== "number" || typeof endTime !== "number" || isNaN(startTime) || isNaN(endTime)) {
      throw new Error(`[Caption Validation] طوابع زمنية غير صالحة للكلمة "${wordText}" في الفهرس ${i}`);
    }

    if (endTime <= startTime) {
      throw new Error(`[Caption Validation] وقت النهاية (${endTime}) أقل من أو يساوي وقت البداية (${startTime}) للكلمة "${wordText}"`);
    }

    if (startTime < previousEnd - 0.05) {
      throw new Error(`[Caption Validation] تداخل زمني في الكلمة "${wordText}" عند الفهرس ${i}`);
    }

    if (audioDurationSec && endTime > audioDurationSec + 0.5) {
      throw new Error(`[Caption Validation] وقت نهاية الكلمة "${wordText}" (${endTime}s) يتجاوز مدة الصوت الإجمالية (${audioDurationSec}s)`);
    }

    previousEnd = endTime;
  }

  return { valid: true, wordCount: words.length };
}
