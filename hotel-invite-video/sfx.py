# 効果音を合成して1本のWAVにミックス（外部素材なし）
import json, sys, wave
import numpy as np
SR = 48000
spec = json.load(open(sys.argv[1]))
out = np.zeros(int(SR * (spec['dur'] + 1)))
def env(n, a=0.004, d=0.08):
    t = np.arange(n) / SR
    return np.minimum(1, t / a) * np.exp(-t / d)
def tone(f, dur, d=0.08, a=0.004):
    n = int(SR * dur); t = np.arange(n) / SR
    return np.sin(2 * np.pi * f * t) * env(n, a, d)
def sweep(f0, f1, dur, d=0.06):
    n = int(SR * dur); t = np.arange(n) / SR
    f = np.linspace(f0, f1, n); ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * env(n, 0.003, d)
def cat(*parts):
    return np.concatenate(parts)
rng = np.random.default_rng(1)
S = {
  'notif': 0.45 * cat(tone(1318, .11, .05), tone(1760, .35, .12)),
  'pop':   0.40 * (sweep(520, 980, .09, .035) + 0.4 * tone(1960, .09, .02)),
  'send':  0.35 * sweep(700, 1500, .12, .04),
  'tap':   0.25 * (rng.standard_normal(int(SR * .03)) * env(int(SR * .03), .001, .006)),
  'key':   0.18 * (rng.standard_normal(int(SR * .025)) * env(int(SR * .025), .001, .005)),
  'swipe': 0.18 * (rng.standard_normal(int(SR * .25)) * np.hanning(int(SR * .25))),
  'buzz':  0.30 * (np.sign(np.sin(2 * np.pi * 150 * np.arange(int(SR * .45)) / SR)) * np.hanning(int(SR * .45))
                   * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 9 * np.arange(int(SR * .45)) / SR)))),
}
# swipeは軽くローパス
k = np.ones(24) / 24; S['swipe'] = np.convolve(S['swipe'], k, 'same') * 3
for e in spec['sfx']:
    s = S[e['s']]; i = int(e['t'] * SR)
    out[i:i + len(s)] += s[:len(out) - i]
out = out[:int(SR * spec['dur'])]
out = np.clip(out, -1, 1)
pcm = (out * 32767).astype('<i2')
st = np.repeat(pcm[:, None], 2, axis=1)
with wave.open(sys.argv[2], 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(st.tobytes())
print('sfx ok', len(spec['sfx']), 'events')
