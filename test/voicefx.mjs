// اختبار وحدة تغيير الصوت: النغمة كتتبدل والمدة كتبقى، الروبوت كيبدل الموجة، WAV صحيح
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const VoiceFX = require('../public/voicefx.js');
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };

const SR = 16000;
const sine = (freq, secs = 1) => {
  const d = new Float32Array(Math.floor(SR * secs));
  for (let i = 0; i < d.length; i++) d[i] = 0.6 * Math.sin((2 * Math.PI * freq * i) / SR);
  return d;
};
// تقدير النغمة بعدد مرات عبور الصفر
const estFreq = (d) => {
  let crossings = 0;
  for (let i = 1; i < d.length; i++) if ((d[i - 1] < 0) !== (d[i] < 0)) crossings++;
  return (crossings / 2) / (d.length / SR);
};
const base = sine(200);
check('base freq ~200Hz', Math.abs(estFreq(base) - 200) < 10);

const girl = VoiceFX.applyPreset(base, SR, 'girl');
check('girl: duration preserved', Math.abs(girl.length - base.length) / base.length < 0.02);
check('girl: pitch raised ~1.35x', estFreq(girl) > 200 * 1.2 && estFreq(girl) < 200 * 1.55);

const man = VoiceFX.applyPreset(base, SR, 'man');
check('man: duration preserved', Math.abs(man.length - base.length) / base.length < 0.02);
check('man: pitch lowered ~0.68x', estFreq(man) < 200 * 0.85 && estFreq(man) > 200 * 0.5);

const child = VoiceFX.applyPreset(base, SR, 'child');
check('child: pitch raised more than girl', estFreq(child) > estFreq(girl));

const natural = VoiceFX.applyPreset(base, SR, 'natural');
check('natural: unchanged pitch', Math.abs(estFreq(natural) - 200) < 10);

const robot = VoiceFX.applyPreset(base, SR, 'robot');
let diff = 0;
for (let i = 0; i < base.length; i++) diff += Math.abs(robot[i] - base[i]);
check('robot: waveform changed', diff / base.length > 0.05);
check('robot: no clipping', robot.every((v) => Math.abs(v) <= 1));

const wav = VoiceFX.encodeWav(girl, SR);
const view = new DataView(wav);
const tag = (off) => String.fromCharCode(...new Uint8Array(wav, off, 4));
check('wav header RIFF/WAVE', tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(36) === 'data');
check('wav sample rate + size', view.getUint32(24, true) === SR && wav.byteLength === 44 + girl.length * 2);

const down = VoiceFX.convertSampleRate(sine(200, 1), SR, 8000);
check('downsample halves length', Math.abs(down.length - SR / 2) < 4);

console.log(failures ? `\n❌ ${failures} اختبارات فشلو` : '\n🎉 اختبارات تغيير الصوت نجحو');
process.exit(failures ? 1 : 0);
