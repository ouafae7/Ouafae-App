'use strict';
/* تغيير الصوت في المقاطع الصوتية: تحويل نغمة الصوت مع الحفاظ على المدة تقريباً.
   دوال نقية على Float32Array باش تتختبر حتى في Node. */
(function (root) {
  const PRESETS = {
    natural: { pitch: 1.0 },
    girl:    { pitch: 1.35, bright: 0.35 },   // بنت: نغمة أعلى وأوضح
    boy:     { pitch: 0.85, bright: 0.1 },    // ولد: نغمة أخفض شوية
    child:   { pitch: 1.65, bright: 0.45 },   // طفل صغير: نغمة عالية بزاف
    man:     { pitch: 0.68, dark: 0.5 },      // رجل كبير: نغمة غليظة
    robot:   { pitch: 1.0, robot: true },     // روبوت: تعديل حلقي + تكسير خفيف
  };

  // إعادة أخذ العينات: pitch>1 كيرفع النغمة وكيقصر المدة
  function resample(data, factor) {
    const outLen = Math.max(1, Math.floor(data.length / factor));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * factor;
      const i0 = Math.floor(pos), i1 = Math.min(data.length - 1, i0 + 1);
      const frac = pos - i0;
      out[i] = data[i0] * (1 - frac) + data[i1] * frac;
    }
    return out;
  }

  // تمديد/تقصير المدة بلا تغيير النغمة (OLA بحبيبات متداخلة ونافذة هان)
  function timeStretch(data, factor) {
    if (Math.abs(factor - 1) < 0.01) return Float32Array.from(data);
    const grain = 2048, hopOut = 512;
    const outLen = Math.floor(data.length * factor);
    const out = new Float32Array(outLen);
    const norm = new Float32Array(outLen);
    const win = new Float32Array(grain);
    for (let i = 0; i < grain; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grain - 1)));
    for (let outPos = 0; outPos < outLen; outPos += hopOut) {
      const inPos = Math.floor(outPos / factor);
      for (let i = 0; i < grain; i++) {
        const oi = outPos + i, ii = inPos + i;
        if (oi >= outLen || ii >= data.length) break;
        out[oi] += data[ii] * win[i];
        norm[oi] += win[i];
      }
    }
    for (let i = 0; i < outLen; i++) if (norm[i] > 0.001) out[i] /= norm[i];
    return out;
  }

  // تغيير النغمة مع الحفاظ على المدة: resample + timeStretch عكسي
  function pitchShift(data, factor) {
    if (Math.abs(factor - 1) < 0.01) return Float32Array.from(data);
    return timeStretch(resample(data, factor), factor);
  }

  function lowpass(data, alpha) {
    const out = new Float32Array(data.length);
    let y = 0;
    for (let i = 0; i < data.length; i++) { y += alpha * (data[i] - y); out[i] = y; }
    return out;
  }

  function applyPreset(data, sampleRate, presetName) {
    const p = PRESETS[presetName] || PRESETS.natural;
    let out = pitchShift(data, p.pitch);
    if (p.bright) { // إبراز الحدة: نزيد جزء من الترددات العالية
      const low = lowpass(out, 0.25);
      for (let i = 0; i < out.length; i++) out[i] += p.bright * (out[i] - low[i]);
    }
    if (p.dark) { // صوت أغلظ: نخفف الحدة
      const low = lowpass(out, 0.35);
      for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - p.dark) + low[i] * p.dark;
    }
    if (p.robot) {
      const freq = 45; // تعديل حلقي
      for (let i = 0; i < out.length; i++) {
        const ring = out[i] * Math.sin((2 * Math.PI * freq * i) / sampleRate);
        let v = 0.45 * out[i] + 0.75 * ring;
        v = Math.tanh(1.6 * v);                       // تشبع خفيف
        v = Math.round(v * 24) / 24;                  // تكسير رقمي خفيف
        out[i] = v;
      }
    }
    // تطبيع مستوى الصوت بلا ما يتقطع
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    if (peak > 0.98) { const g = 0.98 / peak; for (let i = 0; i < out.length; i++) out[i] *= g; }
    return out;
  }

  // تحويل تردد العينة (مثال 48000 -> 16000 باش يصغار حجم wav)
  function convertSampleRate(data, fromRate, toRate) {
    if (fromRate === toRate) return Float32Array.from(data);
    return resample(data, fromRate / toRate);
  }

  // ترميز WAV أحادي 16-bit
  function encodeWav(data, sampleRate) {
    const buf = new ArrayBuffer(44 + data.length * 2);
    const v = new DataView(buf);
    const wstr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    wstr(0, 'RIFF'); v.setUint32(4, 36 + data.length * 2, true); wstr(8, 'WAVE');
    wstr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    wstr(36, 'data'); v.setUint32(40, data.length * 2, true);
    for (let i = 0; i < data.length; i++) {
      const s = Math.max(-1, Math.min(1, data[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buf;
  }

  const VoiceFX = { PRESETS, resample, timeStretch, pitchShift, applyPreset, convertSampleRate, encodeWav };
  root.VoiceFX = VoiceFX;
  if (typeof module !== 'undefined' && module.exports) module.exports = VoiceFX;
})(typeof window !== 'undefined' ? window : globalThis);
