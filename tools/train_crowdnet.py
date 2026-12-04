#!/usr/bin/env python3
"""Train CrowdNet v0.4.2: "one voice, a crowd of voices, or no voice?" on a 512 ms window.

Why: in classroom tests the v0.4.1 teacher-profile match could not tell a crowd of kids from the
teacher (babble sits near the average voice in MFCC space), and SpeechNet gave babble only ~0.4-0.6 P(speech).
CrowdNet reuses SpeechNet's 128-d log-mel summary (same JS front-end) with 3 classes:
  none   - silence/HVAC, music, claps, taps, chair noise, other sounds
  single - one talker (adult pitch and sped-up child-like pitch; dry and room-reverberant)
  multi  - 2-14 overlapping talkers (child-like pitch shifts, far-field RIRs) + real FSD50K "Chatter"
Train speakers: LibriSpeech test-clean + test-other (minus held-out speakers). The classroom simulator
(tools/sim) uses dev-clean speakers, so the engine-level test is speaker-disjoint from training.
No audio is stored in the model.
"""
from __future__ import annotations
import base64, csv, glob, hashlib, importlib.util, json, subprocess, sys
from multiprocessing import Pool
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly, fftconvolve, lfilter
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import confusion_matrix

ROOT = Path('/workspace/talkmeter')
DATA = Path('/workspace/research/speechnet-data')
LIBRI = DATA / 'openslr/LibriSpeech'
MUSAN = DATA / 'openslr/musan'
RIRS = DATA / 'openslr/RIRS_NOISES'
FSD_AUDIO = Path('/workspace/beatbots/level4/research/data/fsd50k/audio')
FSD_EXTRA = DATA / 'fsd-extra'
CACHE = Path('/tmp/tm-crowd-cache')
CACHE.mkdir(exist_ok=True)
MODEL = ROOT / 'assets/crowdnet.json'
REPORT = ROOT / 'docs/crowdnet_v0.4.2.md'

spec = importlib.util.spec_from_file_location('speechnet_v02', ROOT / 'tools/train_speechnet.py')
v02 = importlib.util.module_from_spec(spec); spec.loader.exec_module(v02)
SR, WIN = v02.SR, v02.WIN
feat = v02.feat
CLASSES = ['none', 'single', 'multi']
HELD_SPK_MOD = 5  # 1 in 5 speakers held out for validation

def rms(x): return float(np.sqrt(np.mean(np.square(x)) + 1e-12))

def load16(path):
    p = Path(path)
    c = CACHE / (hashlib.sha1(str(p).encode()).hexdigest()[:14] + '.f32')
    if c.exists(): return np.fromfile(c, dtype=np.float32)
    r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(p), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-acodec', 'pcm_f32le', 'pipe:1'], check=True, stdout=subprocess.PIPE)
    x = np.frombuffer(r.stdout, dtype=np.float32).copy(); c.write_bytes(x.tobytes()); return x

# ---------- pools ----------
def spk_pool(per_spk=8):
    pool = {}
    for split in ('test-clean', 'test-other'):
        for sd in sorted((LIBRI / split).iterdir()):
            fs = sorted(glob.glob(str(sd / '*' / '*.flac')))
            if not fs: continue
            rs = np.random.default_rng(int(sd.name))
            pick = [fs[i] for i in rs.permutation(len(fs))[:per_spk]]
            pool[split + '/' + sd.name] = pick
    return pool

def rir_pool():
    out = []
    cands = sorted(glob.glob(str(RIRS / 'real_rirs_isotropic_noises/RVB2014*rir*.wav')))
    cands += sorted(glob.glob(str(RIRS / 'simulated_rirs/*/Room0*/*.wav')))[:40]
    rs = np.random.default_rng(5); rs.shuffle(cands)
    for p in cands[:60]:
        try: h = load16(p)
        except Exception: continue
        if len(h) < 64: continue
        h = h[:6000]; out.append(h / (np.abs(h).max() + 1e-9))
    return out

def none_pool():
    paths = []
    man = list(csv.DictReader(open(FSD_AUDIO.parent / 'manifest.csv')))
    for r in man:
        if r['class'] in ('Speech', 'Conversation', 'Chatter') or 'speech' in r['class'].lower(): continue
        p = FSD_AUDIO / (r['freesound_id'] + '.wav')
        if not p.exists():
            m = glob.glob(str(FSD_AUDIO / (r['freesound_id'] + '.*')))
            if not m: continue
            p = Path(m[0])
        paths.append(p)
    man2 = list(csv.DictReader(open(FSD_EXTRA / 'manifest.csv')))
    for r in man2:
        labs = set(r['labels'].split(','))
        if labs & {'Speech', 'Conversation', 'Chatter', 'Male_speech_and_man_speaking', 'Female_speech_and_woman_speaking', 'Whispering', 'Shout', 'Yell', 'Child_speech_and_kid_speaking', 'Laughter'}: continue
        p = FSD_EXTRA / 'audio' / (r['freesound_id'] + '.mp3')
        if p.exists(): paths.append(p)
    paths += sorted(glob.glob(str(MUSAN / 'music/*/*.wav'))) + sorted(glob.glob(str(MUSAN / 'noise/*/*.wav')))
    # 1 in 5 files is kept out of training so the classroom simulator can use unseen non-speech sounds
    paths = [q for q in paths if int(hashlib.md5(str(q).encode()).hexdigest()[:6], 16) % 5 != 0]
    return paths

def chatter_pool():
    rows = [r for r in csv.DictReader(open(FSD_EXTRA / 'manifest.csv')) if r['class'] == 'Chatter']
    return [FSD_EXTRA / 'audio' / (r['freesound_id'] + '.mp3') for r in rows[20:]]  # first 20 are used by the classroom simulator

# ---------- worker state ----------
G = {}
def init(seed):
    G['rng'] = np.random.default_rng(seed)
    G['pool'] = SPK_POOL; G['rirs'] = RIRS_P; G['none'] = NONE_P; G['chat'] = CHAT_P; G['utt'] = {}

def utt(path):
    u = G['utt']
    if path not in u:
        if len(u) > 400: u.clear()
        u[path] = load16(path)
    return u[path]

def pink(n, rng):
    w = rng.standard_normal(n).astype(np.float32)
    p = lfilter([0.049922035, -0.095993537, 0.050612699, -0.004408786], [1, -2.494956002, 2.017265875, -0.522189400], w).astype(np.float32)
    return p / (rms(p) + 1e-9)

def talker(spk_keys, n, rng):
    spk = spk_keys[int(rng.integers(len(spk_keys)))]
    x = utt(G['pool'][spk][int(rng.integers(len(G['pool'][spk])))])
    r = rng.random()
    speed = 1.0 if r < 0.35 else (float(rng.uniform(0.9, 1.15)) if r < 0.5 else float(rng.uniform(1.3, 1.75)))
    if speed != 1.0: x = resample_poly(x, 100, int(round(100 * speed))).astype(np.float32)
    need = n
    s0 = int(rng.integers(0, max(1, len(x) - need))) if len(x) > need else 0
    seg = x[s0:s0 + need]
    if len(seg) < need: seg = np.pad(seg, (0, need - len(seg)))
    if rng.random() < 0.75 and G['rirs']:
        h = G['rirs'][int(rng.integers(len(G['rirs'])))]
        seg = fftconvolve(seg, h)[:need].astype(np.float32)
    return seg / (rms(seg) + 1e-9)

def mic_eq(y, rng):
    if rng.random() < 0.35:
        a = float(rng.uniform(0.25, 0.6)); mix = float(rng.uniform(0.3, 0.8))
        lp = lfilter([a], [1, -(1 - a)], y).astype(np.float32)
        y = (1 - mix) * y + mix * lp
    return y

def pick_window(y, rng, need_energy=True):
    L = len(y); n = WIN
    for _ in range(6):
        s = int(rng.integers(0, L - n + 1))
        w = y[s:s + n]
        if not need_energy or rms(w) > 0.35 * rms(y): return w.copy()
    return w.copy()

def make_one(spec_):
    kind, seed = spec_
    rng = np.random.default_rng(seed)
    n = int(WIN * 2.2)
    train_keys = [k for k in G['pool'] if int(hashlib.md5(k.encode()).hexdigest()[:6], 16) % HELD_SPK_MOD != 0]
    held_keys = [k for k in G['pool'] if int(hashlib.md5(k.encode()).hexdigest()[:6], 16) % HELD_SPK_MOD == 0]
    held = kind.endswith('_h'); base = kind[:-2] if held else kind
    keys = held_keys if held else train_keys
    if base == 'none':
        r = rng.random()
        if r < 0.25:
            y = pink(n, rng) * float(rng.uniform(0.1, 1)); y = lfilter([1], [1, -float(rng.uniform(0, 0.95))], y).astype(np.float32)
        else:
            p = G['none'][int(rng.integers(len(G['none'])))]
            try: x = utt(p)
            except Exception: x = pink(n, rng)
            if len(x) < n: x = np.tile(x, int(np.ceil(n / max(len(x), 1))))
            s0 = int(rng.integers(0, len(x) - n + 1)); y = x[s0:s0 + n].astype(np.float32)
            if rng.random() < 0.4 and G['rirs']:
                y = fftconvolve(y, G['rirs'][int(rng.integers(len(G['rirs'])))])[:n].astype(np.float32)
        y = y / (rms(y) + 1e-9)
        w = pick_window(y, rng, False)
    else:
        if base == 'single': k = 1
        elif base == 'multi2': k = 2
        elif base == 'multi3': k = int(rng.integers(3, 6))
        elif base == 'multi6': k = int(rng.integers(6, 15))
        elif base == 'chat':
            p = G['chat'][int(rng.integers(len(G['chat'])))]
            x = utt(p)
            if len(x) < n: x = np.tile(x, int(np.ceil(n / max(len(x), 1))))
            s0 = int(rng.integers(0, len(x) - n + 1)); y = x[s0:s0 + n].astype(np.float32); y = y / (rms(y) + 1e-9); k = 0
        if k:
            y = np.zeros(n, np.float32)
            for j in range(k):
                g = 1.0 if j == 0 else 10 ** (float(rng.uniform(-7 if k == 2 else -10, 0)) / 20)
                if k > 5: g = 10 ** (float(rng.uniform(-6, 3)) / 20)
                y += talker(keys, n, rng) * g
        # room/hvac noise
        snr = float(rng.uniform(8, 40))
        y = y / (rms(y) + 1e-9)
        y = y + pink(n, rng) * 10 ** (-snr / 20)
        # a non-speech background (music, taps, fans) behind the talkers: one voice over music is still ONE voice
        if rng.random() < 0.0:  # background-music augmentation tried (25-45%): raised false 'crowd' on a lone teacher from 3% to 6%, so it is off
            bp = G['none'][int(rng.integers(len(G['none'])))]
            try:
                bx = utt(bp)
                if len(bx) < n: bx = np.tile(bx, int(np.ceil(n / max(len(bx), 1))))
                b0 = int(rng.integers(0, len(bx) - n + 1)); bg = bx[b0:b0 + n].astype(np.float32)
                y = y + bg / (rms(bg) + 1e-9) * 10 ** (-float(rng.uniform(8, 25)) / 20) * rms(y)
            except Exception:
                pass
        w = pick_window(y, rng)
    w = mic_eq(w, rng)
    return feat(w.astype(np.float32))

def build(counts, seed0):
    specs = []
    for kind, c in counts.items():
        for i in range(c): specs.append((kind, seed0 + len(specs) * 7919 + i))
    with Pool(8, initializer=init, initargs=(seed0,)) as p:
        X = p.map(make_one, specs, chunksize=64)
    y = []
    for kind, _ in specs:
        b = kind[:-2] if kind.endswith('_h') else kind
        y.append(0 if b == 'none' else 1 if b == 'single' else 2)
    return np.array(X, np.float32), np.array(y), [k for k, _ in specs]

def quantize(a):
    s = float(np.max(np.abs(a)) / 127.0) or 1.0
    return np.round(a / s).clip(-127, 127).astype(np.int8), s

def main():
    global SPK_POOL, RIRS_P, NONE_P, CHAT_P
    SPK_POOL = spk_pool(); RIRS_P = rir_pool(); NONE_P = none_pool(); CHAT_P = chatter_pool()
    print('speakers', len(SPK_POOL), 'rirs', len(RIRS_P), 'none files', len(NONE_P), 'chatter clips', len(CHAT_P), flush=True)
    tr_counts = {'none': 5000, 'single': 6500, 'multi2': 1800, 'multi3': 2400, 'multi6': 2800, 'chat': 500}
    va_counts = {'none_h': 800, 'single_h': 1200, 'multi2_h': 350, 'multi3_h': 450, 'multi6_h': 500, 'chat_h': 100}
    Xtr, ytr, ktr = build(tr_counts, 1000)
    Xva, yva, kva = build(va_counts, 900000)
    print('built', Xtr.shape, Xva.shape, flush=True)
    mu = Xtr.mean(0); sd = Xtr.std(0) + 1e-6
    clf = MLPClassifier(hidden_layer_sizes=(64, 32), activation='relu', alpha=1e-3, max_iter=300, early_stopping=True, random_state=1)
    clf.fit((Xtr - mu) / sd, ytr)
    P = clf.predict_proba((Xva - mu) / sd)
    pred = P.argmax(1)
    cm = confusion_matrix(yva, pred)
    print('acc', (pred == yva).mean()); print(cm)
    kva = np.array(kva)
    lines = []
    for k in sorted(set(kva)):
        m = kva == k; lines.append((k, m.sum(), float((pred[m] == (0 if k.startswith('none') else 1 if k.startswith('single') else 2)).mean()), [float(x) for x in P[m].mean(0)]))
    for l in lines: print(l)
    # multi-decision operating points: P(multi)
    pm = P[:, 2]
    ops = []
    for th in (0.4, 0.5, 0.6, 0.7, 0.8):
        ops.append({'th': th,
                    'single_fp': float((pm[yva == 1] >= th).mean()),
                    'none_fp': float((pm[yva == 0] >= th).mean()),
                    'multi2_tp': float((pm[kva == 'multi2_h'] >= th).mean()),
                    'multi3_tp': float((pm[kva == 'multi3_h'] >= th).mean()),
                    'multi6_tp': float((pm[kva == 'multi6_h'] >= th).mean()),
                    'chat_tp': float((pm[kva == 'chat_h'] >= th).mean())})
    for o in ops: print(o)
    layers = []
    for W, b in zip(clf.coefs_, clf.intercepts_):
        q, s = quantize(W)
        layers.append({'shape': [int(W.shape[0]), int(W.shape[1])], 'w8': base64.b64encode(q.tobytes()).decode(), 's': s, 'b': [float(x) for x in b]})
    model = {'v': 'crowdnet-042', 'sr': 16000, 'win': 8192, 'nmel': 32, 'nfr': 16, 'hop': 512, 'fft': 512, 'classes': CLASSES,
             'mu': [float(x) for x in mu], 'sd': [float(x) for x in sd], 'layers': layers, 'th': 0.6, 'margin': 0.0,
             'notes': 'CrowdNet v0.4.2: none/single/multi talker windows. Trained on LibriSpeech test-clean+test-other speakers (some pitch-shifted), RIRS_NOISES reverb, FSD50K chatter; no audio inside.'}
    MODEL.write_text(json.dumps(model))
    print('wrote', MODEL, MODEL.stat().st_size, 'bytes')
    (Path('/tmp/tmsim') / 'crowdnet_eval.json').write_text(json.dumps({'cm': cm.tolist(), 'per_kind': [[str(a), int(b), float(c), d] for a, b, c, d in lines], 'ops': ops}))

if __name__ == '__main__':
    main()
