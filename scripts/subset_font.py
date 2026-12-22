#!/usr/bin/env python3
"""Subset Noto Sans TC (OFL) to the characters the game actually draws.
Source: npm package @expo-google-fonts/noto-sans-tc (NotoSansTC_900Black.ttf)."""
import glob, json, os, re, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'sources', 'fonts', 'NotoSansTC_900Black.ttf')
chars = set()
for f in glob.glob(os.path.join(ROOT, 'game', 'src', '**', '*.ts'), recursive=True) + glob.glob(os.path.join(ROOT, 'game', 'public', 'data', '*.json')) + [os.path.join(ROOT, 'game', 'index.html')]:
    chars |= set(re.findall(r'[\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]', open(f, encoding='utf-8').read()))
for f in glob.glob(os.path.join(ROOT, 'game', 'public', 'data', 'chunks', '*.json')):
    chars |= set(re.findall(r'[\u2e80-\u9fff]', open(f, encoding='utf-8').read()))
ascii_ = ''.join(chr(c) for c in range(32, 127))
text = ascii_ + ''.join(sorted(chars)) + '・—–$'
out = os.path.join(ROOT, 'game', 'public', 'fonts', 'nhtc.woff2')
os.makedirs(os.path.dirname(out), exist_ok=True)
subprocess.check_call(['pyftsubset', src, '--text=' + text, '--flavor=woff2', '--output-file=' + out, '--layout-features=*'])
print(len(chars), 'CJK chars ->', out, os.path.getsize(out), 'bytes')
