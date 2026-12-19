#!/usr/bin/env python3
"""Synthesises Arena Ledger's missing UI/gameplay sounds (stdlib only + ffmpeg).

Usage: python3 tools/gen_sfx.py
Writes mp3s into game/audio/ (footsteps, jump/land, dash/slide, dry fire,
reload tail, hitmarker/kill confirm, pickup/heal, UI click, round stinger,
bullet impact, ocean/wind ambience loops).
"""
import math
import os
import random
import struct
import subprocess
import tempfile
import wave

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "game", "audio")
TAU = math.pi * 2


def silence(seconds):
    return [0.0] * int(seconds * SR)


def noise(n, seed=1):
    rng = random.Random(seed)
    return [rng.uniform(-1, 1) for _ in range(n)]


def lowpass(buf, cutoff):
    a = 1.0 - math.exp(-TAU * cutoff / SR)
    out = []
    y = 0.0
    for x in buf:
        y += a * (x - y)
        out.append(y)
    return out


def highpass(buf, cutoff):
    lp = lowpass(buf, cutoff)
    return [x - y for x, y in zip(buf, lp)]


def bandpass(buf, lo, hi):
    return lowpass(highpass(buf, lo), hi)


def add(buf, src, start=0.0, gain=1.0):
    s = int(start * SR)
    for i, v in enumerate(src):
        j = s + i
        if 0 <= j < len(buf):
            buf[j] += v * gain
    return buf


def thump(f0, f1, dur, decay, gain=1.0):
    n = int(dur * SR)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        f = f0 + (f1 - f0) * (i / max(1, n - 1))
        phase += TAU * f / SR
        out.append(math.sin(phase) * math.exp(-t * decay) * gain)
    return out


def tone(freq, dur, decay, gain=1.0, attack=0.004, harmonic=0.0):
    n = int(dur * SR)
    out = []
    for i in range(n):
        t = i / SR
        env = math.exp(-t * decay) * min(1.0, t / max(attack, 1e-4))
        v = math.sin(TAU * freq * t)
        if harmonic:
            v += harmonic * math.sin(TAU * freq * 2 * t)
        out.append(v * env * gain)
    return out


def sweep(f0, f1, dur, decay, gain=1.0):
    n = int(dur * SR)
    phase = 0.0
    out = []
    for i in range(n):
        t = i / SR
        f = f0 * ((f1 / f0) ** (i / max(1, n - 1)))
        phase += TAU * f / SR
        out.append(math.sin(phase) * math.exp(-t * decay) * gain)
    return out


def burst(dur, lo, hi, decay, gain=1.0, attack=0.001, seed=1):
    n = int(dur * SR)
    src = bandpass(noise(n, seed), lo, hi) if lo > 30 else lowpass(noise(n, seed), hi)
    out = []
    for i, v in enumerate(src):
        t = i / SR
        env = math.exp(-t * decay) * min(1.0, t / max(attack, 1e-4))
        out.append(v * env * gain)
    return out


def normalize(buf, peak=0.85):
    m = max(1e-9, max(abs(v) for v in buf))
    k = peak / m
    return [v * k for v in buf]


def write_mp3(name, buf, peak=0.85, bitrate="112k"):
    data = normalize(buf, peak)
    n = len(data)
    pcm = b"".join(struct.pack("<h", int(max(-1, min(1, v)) * 32767)) for v in data)
    with tempfile.TemporaryDirectory() as tmp:
        wav_path = os.path.join(tmp, "s.wav")
        with wave.open(wav_path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm)
        out = os.path.join(OUT, name + ".mp3")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", wav_path, "-codec:a", "libmp3lame", "-b:a", bitrate, out],
            check=True,
        )
    return os.path.getsize(out), n / SR


def loopify(buf, fade_seconds, tail_extra=None):
    """Crossfades the tail into the head so an ambience buffer loops cleanly."""
    fade = int(fade_seconds * SR)
    n = len(buf) - fade
    out = buf[:n]
    for i in range(fade):
        w = i / fade
        out[i] = buf[i] * w + buf[n + i] * (1 - w)
    return out


# ---------------------------------------------------------------- footsteps --
def make_footstep(variant):
    rng = random.Random(100 + variant)
    dur = 0.15 + 0.02 * variant
    out = silence(dur)
    add(out, thump(92 + variant * 7, 46 + variant * 3, dur, 34, 0.9), 0)
    add(out, burst(dur, 0, 650 + variant * 110, 30, 0.75, 0.002, 11 + variant), 0)
    add(out, burst(0.07, 1500, 5200, 70, 0.16, 0.001, 21 + variant), 0.004)
    return out, 0.72


# ----------------------------------------------------------------- terrain ----
def make_jump():
    out = silence(0.3)
    n = int(0.26 * SR)
    src = lowpass(noise(n, 5), 1500)
    for i, v in enumerate(src):
        t = i / SR
        env = (1 - math.exp(-t * 70)) * math.exp(-t * 15)
        out[i] += v * env * 0.7
    add(out, sweep(210, 130, 0.2, 22, 0.35), 0)
    return out, 0.5


def make_land():
    out = silence(0.28)
    add(out, thump(86, 38, 0.26, 22, 1.0), 0)
    add(out, burst(0.22, 0, 480, 26, 0.8, 0.002, 6), 0)
    add(out, burst(0.08, 1200, 3600, 80, 0.12, 0.001, 8), 0.005)
    return out, 0.82


# -------------------------------------------------------------- weapon misc --
def make_dry_fire():
    out = silence(0.11)
    add(out, burst(0.03, 2400, 6000, 220, 0.8, 0.0005, 3), 0)
    add(out, tone(1900, 0.05, 150, 0.35), 0)
    add(out, burst(0.04, 1600, 5000, 170, 0.7, 0.0005, 4), 0.034)
    add(out, tone(150, 0.06, 90, 0.3), 0.034)
    return out, 0.6


def make_reload_end():
    out = silence(0.3)
    add(out, burst(0.04, 1800, 6000, 160, 0.6, 0.0005, 31), 0.0)
    add(out, tone(2300, 0.08, 90, 0.25), 0.0)
    add(out, burst(0.12, 400, 1600, 45, 0.7, 0.002, 32), 0.075)
    add(out, thump(150, 90, 0.1, 45, 0.5), 0.075)
    add(out, tone(3100, 0.12, 48, 0.22, 0.002), 0.08)
    add(out, burst(0.16, 900, 3800, 26, 0.2, 0.03, 33), 0.1)
    return out, 0.7


# --------------------------------------------------------------- movement ----
def make_dash():
    out = silence(0.36)
    n = int(0.34 * SR)
    lo = lowpass(noise(n, 41), 850)
    hi = highpass(noise(n, 42), 1700)
    for i in range(n):
        t = i / SR
        env = (1 - math.exp(-t * 45)) * math.exp(-t * 9)
        mid = 0.5 + 0.5 * math.sin(min(1.0, t / 0.32) * math.pi)
        out[i] += (lo[i] * 0.85 + hi[i] * 0.4 * mid) * env * 0.7
    add(out, sweep(180, 90, 0.22, 16, 0.25), 0)
    return out, 0.58


def make_slide():
    out = silence(0.46)
    n = int(0.44 * SR)
    scr = bandpass(noise(n, 51), 520, 2300)
    low = lowpass(noise(n, 52), 380)
    for i in range(n):
        t = i / SR
        env = (1 - math.exp(-t * 60)) * math.exp(-t * 5.8)
        wobble = 1 + 0.28 * math.sin(TAU * 38 * t + 0.7 * math.sin(TAU * 9 * t))
        out[i] += (scr[i] * 0.8 * wobble + low[i] * 0.5) * env * 0.62
    return out, 0.55


def make_splash():
    out = silence(0.46)
    add(out, burst(0.42, 0, 1700, 10, 0.9, 0.004, 61), 0)
    add(out, burst(0.34, 1800, 6500, 17, 0.35, 0.002, 62), 0.008)
    rng = random.Random(63)
    for k in range(7):
        t0 = 0.03 + rng.random() * 0.26
        f0 = 420 + rng.random() * 420
        add(out, sweep(f0, f0 * 1.7, 0.045, 55, 0.22), t0)
    return out, 0.62


# -------------------------------------------------------------- feedback -----
def make_hitmarker():
    out = silence(0.1)
    add(out, tone(1500, 0.07, 70, 0.9, 0.0005, 0.25), 0)
    add(out, tone(3050, 0.05, 110, 0.25), 0)
    add(out, burst(0.025, 2800, 7000, 320, 0.35, 0.0004, 71), 0)
    return out, 0.7


def make_kill_confirm():
    out = silence(0.34)
    add(out, tone(1046.5, 0.2, 14, 0.8, 0.002, 0.3), 0)
    add(out, tone(1568.0, 0.24, 11, 0.7, 0.002, 0.25), 0.085)
    add(out, tone(2093.0, 0.18, 18, 0.25), 0.085)
    return out, 0.65


def make_pickup():
    out = silence(0.36)
    add(out, tone(784.0, 0.16, 16, 0.7, 0.004, 0.25), 0)
    add(out, tone(1174.7, 0.22, 13, 0.75, 0.004, 0.2), 0.075)
    add(out, tone(1568.0, 0.18, 20, 0.25), 0.12)
    return out, 0.65


def make_heal():
    out = silence(0.72)
    notes = [523.25, 659.25, 783.99, 1046.5]
    for k, f in enumerate(notes):
        add(out, tone(f, 0.45, 6.5, 0.55, 0.02, 0.18), 0.02 + k * 0.095)
    pad = tone(261.63, 0.7, 5.5, 0.28, 0.12, 0.1)
    add(out, pad, 0.01)
    add(out, burst(0.4, 2500, 6000, 14, 0.08, 0.05, 81), 0.05)
    return out, 0.6


def make_ui_click():
    out = silence(0.08)
    add(out, tone(1120, 0.05, 95, 0.8, 0.0006, 0.2), 0)
    add(out, burst(0.02, 2500, 6500, 300, 0.25, 0.0004, 91), 0)
    return out, 0.45


def make_round_start():
    out = silence(1.45)
    add(out, thump(64, 36, 1.1, 4.2, 0.85), 0)
    horn = silence(1.1)
    n = int(0.95 * SR)
    for i in range(n):
        t = i / SR
        env = min(1.0, t / 0.09) * math.exp(-t * 3.0)
        v = 0.5 * math.sin(TAU * 146.83 * t) + 0.28 * math.sin(TAU * 293.66 * t) + 0.15 * math.sin(TAU * 440.5 * t) + 0.08 * math.sin(TAU * 587.3 * t)
        horn[i] += v * env * 0.55
    add(out, horn, 0.05)
    add(out, horn, 0.28, 0.32)
    add(out, horn, 0.5, 0.16)
    n2 = int(0.8 * SR)
    swell = lowpass(noise(n2, 101), 900)
    for i in range(n2):
        t = i / SR
        out[int(0.05 * SR) + i] += swell[i] * (1 - math.exp(-t * 18)) * math.exp(-t * 4.5) * 0.28
    return out, 0.78


def make_round_end():
    out = silence(1.2)
    for k, f in enumerate([392.0, 329.63, 261.63]):
        add(out, tone(f, 0.55, 5.5, 0.65, 0.008, 0.22), k * 0.16)
        add(out, tone(f, 0.55, 5.5, 0.22, 0.008, 0.2), k * 0.16 + 0.22)
    add(out, thump(70, 42, 0.9, 4.5, 0.5), 0)
    return out, 0.6


def make_impact():
    out = silence(0.16)
    add(out, burst(0.14, 1100, 5200, 95, 0.8, 0.0008, 111), 0)
    add(out, thump(175, 88, 0.12, 60, 0.45), 0)
    return out, 0.55


# -------------------------------------------------------------- ambience -----
def make_ocean():
    seconds = 9.0
    n = int(seconds * SR)
    base = lowpass(noise(n, 201), 480)
    wash = bandpass(noise(n, 202), 1200, 5200)
    out = []
    for i in range(n):
        t = i / SR
        swell = 0.42 + 0.30 * math.sin(TAU * t / 4.6 + 0.4) + 0.18 * math.sin(TAU * t / 2.3 + 1.7) + 0.08 * math.sin(TAU * t / 1.15)
        swell = max(0.05, swell)
        crash = max(0.0, math.sin(TAU * t / 4.6 + 0.4)) ** 4
        out.append(base[i] * 0.9 * swell + wash[i] * 0.5 * crash)
    out = loopify(out, 1.2)
    return out, 0.52


def make_wind():
    seconds = 9.0
    n = int(seconds * SR)
    low = lowpass(noise(n, 301), 300)
    mid = bandpass(noise(n, 302), 420, 1100)
    out = []
    for i in range(n):
        t = i / SR
        gust = 0.45 + 0.25 * math.sin(TAU * t / 6.5 + 1.1) + 0.16 * math.sin(TAU * t / 3.7 + 2.4) + 0.08 * math.sin(TAU * t / 1.9)
        whistle = 0.5 + 0.5 * math.sin(TAU * t / 5.1 + 0.3)
        out.append(low[i] * 1.1 * gust + mid[i] * 0.35 * whistle * gust)
    out = loopify(out, 1.2)
    return out, 0.4


BUILDERS = [
    ("footstep1", lambda: make_footstep(0)),
    ("footstep2", lambda: make_footstep(1)),
    ("footstep3", lambda: make_footstep(2)),
    ("footstep4", lambda: make_footstep(3)),
    ("jump", make_jump),
    ("land", make_land),
    ("dryFire", make_dry_fire),
    ("reloadEnd", make_reload_end),
    ("dash", make_dash),
    ("slide", make_slide),
    ("splash", make_splash),
    ("hitmarker", make_hitmarker),
    ("killConfirm", make_kill_confirm),
    ("pickup", make_pickup),
    ("heal", make_heal),
    ("uiClick", make_ui_click),
    ("roundStart", make_round_start),
    ("roundEnd", make_round_end),
    ("impact", make_impact),
    ("amb_ocean", make_ocean),
    ("amb_wind", make_wind),
]


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, builder in BUILDERS:
        buf, peak = builder()
        size, dur = write_mp3(name, buf, peak)
        print(f"{name:12s} {dur:5.2f}s {size / 1024:6.1f} KB")


if __name__ == "__main__":
    main()
