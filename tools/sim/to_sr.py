#!/usr/bin/env python3
"""Resample the 16 kHz classroom scenarios to a mic-like rate (default 48 kHz) and add broadband mic hiss above 8 kHz,
so the engine's own resampler and anti-alias path are exercised like a real USB mic."""
import json, sys
import numpy as np
from scipy.signal import resample_poly, butter, sosfilt
sr = int(sys.argv[1]) if len(sys.argv) > 1 else 48000
hiss = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0008
from math import gcd
g = gcd(sr, 16000)
rng = np.random.default_rng(11)
sos = butter(4, 8500, 'highpass', fs=sr, output='sos')
for sc in json.load(open('/tmp/tmsim/scenarios.json')):
    x = np.fromfile(sc['file'], dtype=np.float32)
    y = resample_poly(x, sr // g, 16000 // g).astype(np.float32)
    h = sosfilt(sos, rng.standard_normal(len(y))).astype(np.float32)
    y = y + h * (hiss / (np.sqrt(np.mean(h * h)) + 1e-12))
    y.astype(np.float32).tofile(sc['file'].replace('.f32', '_%d.f32' % sr))
print('done', sr)
