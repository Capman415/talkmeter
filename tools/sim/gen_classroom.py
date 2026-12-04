#!/usr/bin/env python3
"""Generate classroom-style test audio for Talk Meter (dev tool; needs the speechnet-data corpora on this box).

Teacher = LibriSpeech talker (enrollment on a different set of her utterances, near-field, quiet room).
Kids    = N overlapping LibriSpeech talkers, sped up x1.35–1.7 (child-like pitch), each speaking ~45% of the time,
          through far-field room impulse responses (RIRS_NOISES), plus optional real FSD50K "Chatter" clips.
Room    = pink-ish HVAC hiss at a chosen RMS.
Outputs raw float32 16 kHz mono files + scenarios.json for tools/sim/run_classroom.js.
"""
import glob, json, random, sys
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly, fftconvolve, lfilter

SR = 16000
LIBRI = Path('/workspace/research/speechnet-data/openslr/LibriSpeech')
RIRD = Path('/workspace/research/speechnet-data/openslr/RIRS_NOISES')
FSDX = Path('/workspace/research/speechnet-data/fsd-extra')
OUT = Path('/tmp/tmsim')
OUT.mkdir(exist_ok=True)
rng = np.random.default_rng(7)
random.seed(7)

def rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-20))

def load16(path):
    x, sr = sf.read(str(path), dtype='float32', always_2d=False)
    if x.ndim > 1: x = x.mean(axis=1)
    if sr != SR:
        from math import gcd
        g = gcd(int(sr), SR)
        x = resample_poly(x, SR // g, int(sr) // g).astype('float32')
    return x

def speaker_files(split, spk):
    return sorted(glob.glob(str(LIBRI / split / spk / '*' / '*.flac')))

def active_rms(x, thr_db=-40):
    # RMS over frames that are speech-active (simple energy gate)
    fr = 320
    n = len(x) // fr
    if n == 0: return rms(x)
    e = np.array([rms(x[i*fr:(i+1)*fr]) for i in range(n)])
    keep = e > (e.max() * 10 ** (thr_db / 20))
    return float(np.sqrt(np.mean(np.square(e[keep])))) if keep.any() else rms(x)

def talker_track(files, secs, p_talk, speed=1.0, seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros(int(secs * SR), dtype='float32')
    t = int(r.uniform(0, 2) * SR)
    cache = {}
    while t < len(out):
        f = files[int(r.integers(len(files)))]
        if f not in cache: cache[f] = load16(f)
        u = cache[f]
        if speed != 1.0:
            u = resample_poly(u, 100, int(round(100 * speed))).astype('float32')
        # use a 1.5–6 s phrase
        L = int(r.uniform(1.5, 6.0) * SR)
        s0 = int(r.integers(0, max(1, len(u) - L))) if len(u) > L else 0
        seg = u[s0:s0 + L]
        seg = seg * np.hanning(len(seg)) ** 0.25
        end = min(len(out), t + len(seg))
        out[t:end] += seg[:end - t]
        gap = (len(seg) / SR) * (1 - p_talk) / p_talk * r.uniform(0.4, 1.6)
        t = end + int(gap * SR)
    return out

def rir(kind):
    base = RIRD / 'real_rirs_isotropic_noises'
    pats = {
        'near': 'RVB2014_type1_rir_mediumroom1_near_ang*.wav',
        'far': 'RVB2014_type1_rir_largeroom1_far_ang*.wav',
        'far2': 'RVB2014_type1_rir_largeroom2_far_ang*.wav',
        'smallfar': 'RVB2014_type1_rir_smallroom1_far_ang*.wav',
    }
    fs = sorted(glob.glob(str(base / pats[kind])))
    h = load16(fs[0])
    return h / (np.abs(h).max() + 1e-9)

def reverb(x, h):
    y = fftconvolve(x, h)[:len(x)].astype('float32')
    return y

def pink(secs, level, seed=3):
    r = np.random.default_rng(seed)
    w = r.standard_normal(int(secs * SR)).astype('float32')
    b = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
    a = [1, -2.494956002, 2.017265875, -0.522189400]
    p = lfilter(b, a, w).astype('float32')
    return p * (level / rms(p))

def scale_active(x, target):
    return x * (target / (active_rms(x) + 1e-12))

def main():
    SECS = int(sys.argv[1]) if len(sys.argv) > 1 else 240
    split = 'dev-clean'
    spks = sorted(p.name for p in (LIBRI / split).iterdir())
    teacher_spk = spks[3]
    kid_spks = [s for s in spks if s != teacher_spk]
    t_files = speaker_files(split, teacher_spk)
    # enrollment: 12 s from first utterances, near-field, quiet
    enr = np.concatenate([load16(f) for f in t_files[:6]])[:12 * SR]
    enr = scale_active(enr, 0.05)
    quiet = pink(3, 0.0015, 11)
    sf.write(OUT / 'enroll.wav', enr, SR, subtype='FLOAT')
    quiet.astype('float32').tofile(OUT / 'cal_quiet.f32')
    enr.astype('float32').tofile(OUT / 'enroll.f32')

    # Teacher over the class: speaks ~55% of the time, medium room, ~2 m
    teach = talker_track(t_files[6:], SECS, 0.55, 1.0, seed=21)
    teach = reverb(teach, rir('near'))
    # Kids: 12 talkers ~45% each (child-like, sped up)
    babble = np.zeros(int(SECS * SR), dtype='float32')
    rirs = [rir('far'), rir('far2'), rir('smallfar'), rir('near')]
    for k in range(12):
        sp = kid_spks[k % len(kid_spks)]
        tr = talker_track(speaker_files(split, sp), SECS, 0.45, float(rng.uniform(1.35, 1.7)), seed=100 + k)
        tr = reverb(tr, rirs[k % len(rirs)])
        babble += tr * float(10 ** (rng.uniform(-4, 4) / 20))
    # real FSD50K "Chatter" crowd clips (adults+kids, real rooms), looped
    chat = []
    import csv
    rows = list(csv.DictReader(open(FSDX / 'manifest.csv')))
    ch = [r for r in rows if r['class'] == 'Chatter'][:20]
    for r in ch:
        p = FSDX / 'audio' / (r['freesound_id'] + '.mp3')
        try:
            import subprocess
            tmp = OUT / ('c_%s.wav' % r['freesound_id'])
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(p), '-ar', str(SR), '-ac', '1', str(tmp)], check=True)
            chat.append(load16(tmp))
        except Exception as e:
            pass
    chat_all = np.concatenate(chat) if chat else np.zeros(SR, dtype='float32')
    reps = int(np.ceil(SECS * SR / len(chat_all)))
    chat_all = np.tile(chat_all, reps)[:SECS * SR].astype('float32')
    print('teacher', teacher_spk, 'active rms', active_rms(teach), 'babble active rms', active_rms(babble), 'chatter clips', len(chat), 'chatter secs', len(chat_all) / SR)

    # ground-truth activity masks (per 100 ms) from component tracks
    def mask(x, thr=0.12):
        f = 1600
        n = len(x) // f
        e = np.array([rms(x[i*f:(i+1)*f]) for i in range(n)])
        return (e > e.max() * thr).astype(int)

    np.save(OUT / 'mask_teacher.npy', mask(teach))
    np.save(OUT / 'mask_babble.npy', mask(babble, 0.08))
    np.save(OUT / 'mask_chatter.npy', mask(chat_all, 0.08))

    scenarios = []
    def add(name, kid_rms, teacher_rms, kid_kind='synth', hvac=0.0025, gain=1.0, note=''):
        t = scale_active(teach, teacher_rms) if teacher_rms else np.zeros_like(teach)
        if kid_kind == 'synth': k = scale_active(babble, kid_rms) if kid_rms else np.zeros_like(babble)
        else: k = scale_active(chat_all, kid_rms) if kid_rms else np.zeros_like(babble)
        x = (t + k + pink(SECS, hvac, 5)) * gain
        x = np.clip(x, -1, 1).astype('float32')
        fn = OUT / (name + '.f32')
        x.tofile(fn)
        scenarios.append({'name': name, 'file': str(fn), 'secs': SECS, 'kid_rms': kid_rms, 'teacher_rms': teacher_rms, 'kid_kind': kid_kind, 'hvac': hvac, 'gain': gain, 'note': note})

    T = 0.03
    # teacher talking over kids, kids progressively louder
    add('talkover_kids_quiet',  0.006, T, note='kids far/quiet, ~-14 dB re teacher')
    add('talkover_kids_mid',    0.015, T, note='kids ~ -6 dB re teacher')
    add('talkover_kids_loud',   0.03,  T, note='kids as loud as teacher')
    add('talkover_kids_roar',   0.06,  T, note='kids 6 dB louder than teacher')
    add('talkover_chatter_mid', 0.015, T, kid_kind='fsd', note='real FSD50K chatter clips, -6 dB')
    add('talkover_chatter_loud', 0.03, T, kid_kind='fsd', note='real FSD50K chatter clips, 0 dB')
    add('talkover_kids_mid_lowgain', 0.015, T, gain=0.25, note='whole mix at 1/4 gain (quiet mic)')
    # kids only (teacher silent): what does "noisy room" look like
    add('kids_only_mid',  0.015, 0, note='teacher silent; babble only')
    add('kids_only_loud', 0.03,  0, note='teacher silent; loud babble')
    add('teacher_only', 0, T, note='teacher talking in a quiet room')
    add('quiet_room', 0, 0, note='HVAC only')

    # ---------- hard negatives + realistic mixed classes ----------
    import hashlib, subprocess, csv as _csv
    def heldout(paths):
        return [q for q in paths if int(hashlib.md5(str(q).encode()).hexdigest()[:6], 16) % 5 == 0]
    FSDA = Path('/workspace/beatbots/level4/research/data/fsd50k')
    cand = []
    for r in _csv.DictReader(open(FSDA / 'manifest.csv')):
        if 'peech' in r['class'] or r['class'] in ('Conversation', 'Chatter', 'Whispering', 'Shout', 'Yell', 'Laughter', 'Cheering', 'Singing', 'Male_singing', 'Female_singing', 'Child_speech_and_kid_speaking'): continue
        q = list((FSDA / 'audio').glob(r['freesound_id'] + '.*'))
        if q: cand.append((r['class'], q[0]))
    held = [(c, q) for c, q in cand if int(hashlib.md5(str(q).encode()).hexdigest()[:6], 16) % 5 == 0]
    def decode(q):
        r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(q), '-ac', '1', '-ar', str(SR), '-f', 'f32le', 'pipe:1'], stdout=subprocess.PIPE)
        return np.frombuffer(r.stdout, dtype=np.float32).copy()
    def tile_clips(items, secs, seed):
        r = np.random.default_rng(seed); out = []; tot = 0
        while tot < secs * SR:
            c, q = items[int(r.integers(len(items)))]
            x = decode(q)
            if len(x) < SR // 4: continue
            x = x[:int(8 * SR)]
            out.append(x / (np.abs(x).max() + 1e-9)); out.append(np.zeros(int(r.uniform(0.2, 1.5) * SR), np.float32)); tot += len(out[-2]) + len(out[-1])
        return np.concatenate(out)[:secs * SR].astype(np.float32)
    noises = tile_clips(held, SECS, 5)          # unseen taps, chairs, fans, claps, music from FSD50K
    mus = []
    sing = []
    for r in _csv.DictReader(open(FSDX / 'manifest.csv')):
        if r['class'] in ('Music', 'Guitar', 'Piano', 'Singing', 'Female_singing', 'Male_singing'):
            q = FSDX / 'audio' / (r['freesound_id'] + '.mp3')
            if q.exists() and int(hashlib.md5(str(q).encode()).hexdigest()[:6], 16) % 5 == 0 and 'peech' not in r['labels']:
                (sing if 'ing' in r['class'] and 'ing' == r['class'][-3:] and 'sing' in r['class'].lower() else mus).append((r['class'], q))
    music = tile_clips(mus, SECS, 6) if mus else noises
    singing = tile_clips(sing, SECS, 8) if sing else noises
    print('held-out FSD non-speech clips', len(held), 'music clips', len(mus))

    def talkers(n, p_talk, spk_off, speed_lo, speed_hi, rirkinds, seed):
        out = np.zeros(int(SECS * SR), dtype='float32')
        for k in range(n):
            sp = kid_spks[(spk_off + k) % len(kid_spks)]
            tr = talker_track(speaker_files(split, sp), SECS, p_talk, float(rng.uniform(speed_lo, speed_hi)), seed=seed + k)
            tr = reverb(tr, rir(rirkinds[k % len(rirkinds)]))
            out += tr * float(10 ** (rng.uniform(-3, 3) / 20))
        return out

    def build(name, parts, hvac=0.0025, note='', gain=1.0, kid_kind='synth', kid_rms=0.0, teacher_rms=0.0):
        x = pink(SECS, hvac, 5)
        for sig, lvl in parts:
            x = x + scale_active(sig, lvl)
        x = np.clip(x * gain, -1, 1).astype('float32')
        fn = OUT / (name + '.f32'); x.tofile(fn)
        scenarios.append({'name': name, 'file': str(fn), 'secs': SECS, 'kid_rms': kid_rms, 'teacher_rms': teacher_rms, 'kid_kind': kid_kind, 'hvac': hvac, 'gain': gain, 'note': note, 'negative': True})

    teach_far = reverb(talker_track(t_files[6:], SECS, 0.55, 1.0, seed=21), rir('far'))
    build('neg_teacher_far', [(teach_far, 0.012)], note='teacher alone, far + reverberant, quiet', teacher_rms=0.012)
    build('neg_teacher_far_hvac', [(teach_far, 0.02)], hvac=0.008, note='teacher alone far, loud HVAC (rms .008)', teacher_rms=0.02)
    one_kid = talkers(1, 0.35, 20, 1.35, 1.5, ['near'], 700)
    build('neg_teacher_plus_one_kid', [(teach, T), (one_kid, 0.02)], note='teacher + one child answering (should stay calm)', teacher_rms=T)
    m2 = talkers(2, 0.35, 22, 1.35, 1.7, ['far', 'near'], 710)
    build('murmur_2_kids', [(teach, T), (m2, 0.01)], note='teacher + two kids whispering (mild)', teacher_rms=T)
    m3 = talkers(3, 0.4, 24, 1.35, 1.7, ['far', 'near', 'far2'], 720)
    build('murmur_3_kids', [(teach, T), (m3, 0.012)], note='teacher + three kids chatting', teacher_rms=T)
    quiet_work = talkers(5, 0.25, 26, 1.35, 1.7, ['far', 'far2', 'smallfar'], 730)
    build('quiet_work_5_soft', [(teach, 0.015), (quiet_work, 0.004)], note='independent work, 5 kids very softly (indoor voices)', teacher_rms=0.015)
    build('neg_music_playing', [(teach, T), (music, 0.03)], note='teacher over a music track (FSD50K held-out music)', teacher_rms=T)
    build('caveat_singing', [(teach, T), (singing, 0.03)], note='teacher over recorded SINGING (held-out FSD50K); expected weak spot', teacher_rms=T)
    build('neg_noises', [(teach, T), (noises, 0.03)], note='taps/chairs/claps/fans (held-out FSD50K) while teacher talks', teacher_rms=T)
    build('neg_noises_only', [(noises, 0.03)], note='non-speech room sounds only', teacher_rms=0.0)
    # classroom timeline: calm teaching / noisy / calm / noisy
    env = np.zeros(int(SECS * SR), dtype='float32')
    seg = SECS // 4
    for i, on in enumerate([0, 1, 0, 1]):
        env[i * seg * SR:(i + 1) * seg * SR] = on
    from scipy.ndimage import uniform_filter1d
    env = uniform_filter1d(env, size=2 * SR).astype('float32')
    bab_env = babble * env
    build('timeline_calm_noisy_calm_noisy', [(teach, T), (bab_env, 0.02)], note='quarters: calm / kids talking over / calm / kids talking over', teacher_rms=T, kid_rms=0.02)

    (OUT / 'scenarios.json').write_text(json.dumps(scenarios, indent=1))
    print('wrote', len(scenarios), 'scenarios to', OUT)

if __name__ == '__main__':
    main()
