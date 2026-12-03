"""Inspect generated test media for frame uniqueness, flash and still decodability."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

from lib import pack


def manifest_stills(root, manifest):
    paths, errors = [], []
    prefix = manifest['mediaVersion'] + '/'
    for shot in manifest['shots']:
        refs = list(shot['plates'].values()) + [p for layers in shot['liteLayers'].values() for p in layers]
        for ref in refs:
            parts = ref.split('/')
            if not ref.startswith(prefix) or any(p in ('', '.', '..') for p in parts) or '\\' in ref:
                errors.append(f'invalid still path {ref}')
                continue
            path = root.joinpath(*parts[1:])
            if not path.is_file():
                errors.append(f'missing still {ref}')
            else:
                paths.append(path)
    return paths, errors


def main(root):
    root = Path(root)
    manifest = json.loads((root / 'asset-manifest.json').read_text())
    ffmpeg = pack.resolve_tool('ffmpeg')
    errors = []
    variants = 0
    for shot in manifest['shots']:
        for aspect in shot['aspects']:
            name = aspect['aspect']
            data = json.loads((root / 'frames' / (shot['act'] + '.' + name + '.json')).read_text())
            frames = next(s['frames'] for s in data['shots'] if s['id'] == shot['id'])
            for tier in aspect['tiers']:
                level = tier['tier']
                chunk = (root / shot['id'] / name / level / 'chunk-0000.bin').read_bytes()
                slots = [next(s for s in f['slices'] if s['tier'] == level) for f in frames]
                payloads = [chunk[s['offset']:s['offset'] + s['length']] for s in slots]
                unique = len({hashlib.sha256(p).digest() for p in payloads})
                variants += 1
                if unique != len(frames):
                    errors.append(f"{shot['id']} {name}/{level}: {unique} unique frames")
                if shot['id'] == 'act-three':
                    brightness = []
                    for index in (11, 12, 13):
                        cmd = [ffmpeg, '-v', 'error', '-i', 'pipe:0', '-vf', 'scale=64:64,format=gray',
                               '-f', 'rawvideo', 'pipe:1']
                        result = subprocess.run(cmd, input=payloads[index], capture_output=True, check=True)
                        brightness.append(sum(result.stdout) / len(result.stdout))
                    print(f'flash {name}/{level} frame 11/12/13: {brightness}')
                    if brightness[1] <= max(brightness[0], brightness[2]):
                        errors.append(f'flash is not brighter: {name}/{level}')
    stills, still_errors = manifest_stills(root, manifest)
    errors.extend(still_errors)
    for path in stills:
        result = subprocess.run([ffmpeg, '-v', 'error', '-xerror', '-i', str(path),
                                 '-frames:v', '1', '-f', 'null', '-'], capture_output=True)
        if result.returncode:
            errors.append(f'cannot decode {path}: {result.stderr.decode(errors="replace")}')
    print(f'{variants} variants checked for unique frames; {len(stills)} stills decoded')
    for error in errors:
        print('ERROR:', error)
    return bool(errors)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
