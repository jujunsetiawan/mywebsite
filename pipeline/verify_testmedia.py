"""Inspect generated test media for frame uniqueness, flash and still decodability."""
import hashlib
import json
import subprocess
import struct
import sys
from pathlib import Path

from lib import pack


def manifest_stills(root, manifest):
    paths, errors = [], []
    prefix = manifest['mediaVersion'] + '/'
    for shot in manifest['shots']:
        refs = list(shot['plates'].values()) + [layer['url'] for layers in shot['liteLayers'].values() for layer in layers]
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


def lite_png_error(path, aspect):
    with path.open('rb') as source:
        header = source.read(33)
    width, height = (960, 540) if aspect == '16x9' else (540, 960)
    if (len(header) != 33 or header[:16] != b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'
            or struct.unpack('>II', header[16:24]) != (width, height) or header[25] != 6):
        return f'expected a pinned RGBA Lite plate at {width}x{height}: {path}'
    return None


def lite_anchor_error(stack, frame_zero_quad):
    anchored = [(Path(layer['url']).name, layer['monitor']) for layer in stack if 'monitor' in layer]
    expected = [] if frame_zero_quad is None else [('lite-glass.png', frame_zero_quad)]
    if anchored != expected:
        return 'Lite monitor must match frame zero exactly and belong only to glass'
    return None


def main(root, manifest_path=None):
    root = Path(root)
    manifest = json.loads(Path(manifest_path or root / 'asset-manifest.json').read_text())
    ffmpeg = pack.resolve_tool('ffmpeg')
    errors = []
    variants = 0
    for shot in manifest['shots']:
        for aspect in shot['aspects']:
            name = aspect['aspect']
            data = json.loads((root / 'frames' / (shot['act'] + '.' + name + '.json')).read_text())
            frames = next(s['frames'] for s in data['shots'] if s['id'] == shot['id'])
            anchor_error = lite_anchor_error(shot['liteLayers'][name], frames[0]['quad'])
            if anchor_error:
                errors.append(f"{shot['id']} {name}: {anchor_error}")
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
        if path.suffix == '.png':
            png_error = lite_png_error(path, path.parent.name)
            if png_error:
                errors.append(png_error)
        result = subprocess.run([ffmpeg, '-v', 'error', '-xerror', '-i', str(path),
                                 '-frames:v', '1', '-f', 'null', '-'], capture_output=True)
        if result.returncode:
            errors.append(f'cannot decode {path}: {result.stderr.decode(errors="replace")}')
    print(f'{variants} variants checked for unique frames; {len(stills)} stills decoded')
    for error in errors:
        print('ERROR:', error)
    return bool(errors)


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:]))
