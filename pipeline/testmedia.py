"""Render and pack synthetic test media with headless Blender and ffmpeg.

Run: blender -b --factory-startup --python-exit-code 1 -P pipeline/testmedia.py -- --media-version test-2026-12-03
"""
from __future__ import annotations

import re
import json
import sys
import argparse
import subprocess
import tempfile
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from lib import pack, shot, toolchain

FRAME_COUNT = 24
CHUNK_SIZE = 72
LAYER_PLAN = (('sky', 0.95, 0.25), ('city', 0.72, 0.6), ('room', 0.33, 0.8), ('glass', 0.12, 1))
LAYERS = tuple(name for name, _, _ in LAYER_PLAN)
FLASH_TYPES = ('lightning', 'alarm-pulse', 'intrusion-blink', 'beacons', 'phone-glow', 'crt-line')
YAML_PARSER = Path(__file__).resolve().parent.parent / 'scripts/manifest/parse-beat-map.cjs'


def parse_beat_shots(text: str) -> list[str]:
    result = subprocess.check_output(['node', str(YAML_PARSER)], input=text, text=True)
    return json.loads(result)


def validate_version(version: str) -> None:
    if version == 'latest' or not re.fullmatch(r'[a-z0-9][a-z0-9.-]*', version):
        raise ValueError(f'invalid media version: {version!r}')


def manifest_shot(shot_id: str, act: str, version: str, chunk_bytes: dict, quads: dict) -> dict:
    """Construct one manifest entry from sizes measured from packed chunks."""
    validate_version(version)
    item = pack.build_manifest(version, shot_id, act, FRAME_COUNT, 24, CHUNK_SIZE, chunk_bytes)['shots'][0]
    item['plates'] = {aspect: f'{version}/{shot_id}/{aspect}/plate.avif' for aspect in ('16x9', '9x16')}
    item['liteLayers'] = {
        aspect: [{'url': f'{version}/{shot_id}/{aspect}/lite-{layer}.png', 'depth': depth, 'factor': factor,
                  **({'monitor': quads[(shot_id, aspect)][0]} if layer == 'glass' and quads[(shot_id, aspect)][0] is not None else {})}
                 for layer, depth, factor in LAYER_PLAN]
        for aspect in ('16x9', '9x16')
    }
    item['flashMarkers'] = [12] if shot_id == 'act-three' else []
    if shot_id == 'act-three':
        item['monitorFrames'] = '/film-frames/act-three.json'
    if shot_id == 'act-one':
        item['ambient'] = {'id': 'grain', 'frameCount': 8, 'fps': 6,
                           'breathAmplitude': 0.006, 'breathFrequency': 0.12}
        item['effectMask'] = {aspect: quads[(shot_id, aspect)][0]
                              for aspect in ('16x9', '9x16') if quads[(shot_id, aspect)][0] is not None}
    if shot_id == 'act-four':
        item['beaconAnchors'] = {aspect: beacon_anchors(aspect) for aspect in ('16x9', '9x16')}
    return item


def merge_frame_data(target: dict, addition: dict) -> None:
    """Append another shot to a per-act/aspect frame-data document."""
    target['shots'].extend(addition['shots'])


def pack_variant(frames: list[bytes]):
    """Pack a complete synthetic sequence into 72-frame chunks."""
    if len(frames) != FRAME_COUNT:
        raise ValueError(f'expected {FRAME_COUNT} frames, got {len(frames)}')
    if any(not frame for frame in frames):
        raise ValueError('empty frame payload')
    return pack.pack_chunks(frames, CHUNK_SIZE)


SHOTS = (('act-one', 'I'), ('act-two', 'II'), ('act-three', 'III'),
         ('act-four', 'IV'), ('act-five', 'V'), ('offer', 'V'))
TIERS = {'16x9': ('1080', '720', '540'), '9x16': ('720', '540')}
QUAD = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]]
BEACON_SIZE = 0.035
BEACON_POINTS = {
    '16x9': ((0.10, 0.20), (0.22, 0.20), (0.34, 0.20), (0.46, 0.20), (0.58, 0.20),
             (0.70, 0.20), (0.82, 0.20), (0.16, 0.30), (0.52, 0.32), (0.76, 0.28)),
    '9x16': ((0.16, 0.16), (0.38, 0.16), (0.60, 0.16), (0.80, 0.16), (0.26, 0.28),
             (0.50, 0.26), (0.72, 0.30), (0.20, 0.40), (0.44, 0.42), (0.66, 0.38)),
}


def beacon_anchors(aspect: str) -> list[list[list[list[float]]]]:
    quads = [[[x, y], [x + BEACON_SIZE, y], [x + BEACON_SIZE, y + BEACON_SIZE], [x, y + BEACON_SIZE]]
             for x, y in BEACON_POINTS[aspect]]
    return [quads[:1], quads[:2], quads]


def source_indices():
    return range(FRAME_COUNT)


def lite_size(aspect: str) -> tuple[int, int]:
    return shot.tier_size(aspect, '540')


def auxiliary_chunk(path: str, frames: list[bytes]):
    if not frames or any(not frame for frame in frames):
        raise ValueError('auxiliary chunk needs nonempty frames')
    slots, chunks = pack.pack_chunks(frames, CHUNK_SIZE)
    if len(chunks) != 1:
        raise ValueError('auxiliary chunk exceeds chunk size')
    return chunks[0], {'url': path, 'totalBytes': len(chunks[0]),
                       'slices': [{'offset': s.offset, 'length': s.length} for s in slots]}


def render_sources(folder: Path) -> dict:
    """Render all frames, isolated RGBA layers and projected monitor corners."""
    import bpy
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Vector

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1))
    cube = bpy.context.object
    objects = {'room': cube}
    camera_data = bpy.data.cameras.new('TestCamera')
    camera = bpy.data.objects.new('TestCamera', camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = (5, -7, 4)
    camera.rotation_euler = (Vector((0, 0, 1)) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera_data.type = 'ORTHO'
    camera_data.ortho_scale = 5
    scene = bpy.context.scene
    scene.camera = camera
    scene.render.engine = 'BLENDER_WORKBENCH'
    # Workbench defaults to eight accumulation samples per frame. These are
    # small synthetic fixtures, so avoid that cost before tier upscaling.
    scene.display.render_aa = 'OFF'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'OBJECT'
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.film_transparent = True
    scene.render.resolution_percentage = 100
    for layer, location, scale, color in (
        ('city', (-1, 0, -0.4), (0.35, 0.35, 1.2), (0.2, 0.4, 0.5, 1)),
        ('sky', (1.1, 0, 1.8), (0.35, 0.35, 0.35), (0.7, 0.6, 0.2, 1)),
    ):
        bpy.ops.mesh.primitive_cube_add(size=1, location=location)
        obj = bpy.context.object
        obj.scale = scale
        obj.color = color
        objects[layer] = obj
    bpy.ops.mesh.primitive_plane_add(size=1, location=Vector((0, 0, 1)) + camera.location.normalized() * 1.6)
    screen = bpy.context.object
    screen.rotation_euler = camera.rotation_euler
    screen.color = (0.05, 0.8, 0.75, 1)
    objects['glass'] = screen
    quads = {}
    for number, (name, _) in enumerate(SHOTS):
        cube.color = (0.15 + number * 0.1, 0.34, 0.7 - number * 0.07, 1)
        for aspect in TIERS:
            scene.render.resolution_x, scene.render.resolution_y = ((320, 180) if aspect == '16x9' else (180, 320))
            quads[(name, aspect)] = []
            for frame in source_indices():
                cube.rotation_euler[2] = number * 0.2 + frame * 0.027
                # One authored bright frame; the manifest marker follows the same index.
                cube.color = (1, 1, 1, 1) if name == 'act-three' and frame == 12 else (0.15 + number * 0.1, 0.34, 0.7 - number * 0.07, 1)
                screen.location.x = frame * 0.004
                bpy.context.view_layer.update()
                corners = [(-0.5, 0.5, 0), (0.5, 0.5, 0), (0.5, -0.5, 0), (-0.5, -0.5, 0)]
                projected = [world_to_camera_view(scene, camera, screen.matrix_world @ Vector(p)) for p in corners]
                quads[(name, aspect)].append([[round(p.x, 6), round(1 - p.y, 6)] for p in projected])
                scene.render.filepath = str(folder / f'{name}-{aspect}-{frame}.png')
                try:
                    bpy.ops.render.render(write_still=True)
                except Exception as exc:
                    raise RuntimeError(f'{name} {aspect} frame {frame}: {exc}') from exc
            # Match the plate, which is encoded from source frame zero.
            cube.rotation_euler[2] = number * 0.2
            cube.color = (0.15 + number * 0.1, 0.34, 0.7 - number * 0.07, 1)
            screen.location.x = 0
            bpy.context.view_layer.update()
            scene.render.resolution_x, scene.render.resolution_y = lite_size(aspect)
            for layer in LAYERS:
                for key, obj in objects.items():
                    obj.hide_render = key != layer
                scene.render.filepath = str(folder / f'{name}-{aspect}-lite-{layer}.png')
                try:
                    bpy.ops.render.render(write_still=True)
                except Exception as exc:
                    raise RuntimeError(f'{name} {aspect} lite-{layer}: {exc}') from exc
            for obj in objects.values():
                obj.hide_render = False
    return quads


def generate(version: str, out: Path, ffmpeg: str, jobs: int) -> None:
    validate_version(version)
    if jobs < 1:
        raise ValueError('jobs must be positive')
    current = subprocess.run([ffmpeg, '-version'], capture_output=True, text=True, check=True).stdout
    if pack.parse_ffmpeg_version(current) != pack.FFMPEG_VERSION:
        raise ValueError(f'ffmpeg must be version {pack.FFMPEG_VERSION}')
    import bpy
    running = toolchain.format_version(bpy.app.version)
    if running != toolchain.read_pinned_version():
        raise ValueError(f'Blender {running} does not match pinned {toolchain.read_pinned_version()}')
    beat_text = (PIPELINE_DIR.parent / 'content/beat-map/film.yaml').read_text(encoding='utf-8')
    beat_shots = parse_beat_shots(beat_text)
    if beat_shots != [name for name, _ in SHOTS]:
        raise ValueError('beat map shot ids differ from synthetic shot plan')
    settings = pack.EncodeSettings(cpu_used=8)
    planned = {}
    entries = []
    frame_data = {}
    with tempfile.TemporaryDirectory(prefix='testmedia-') as temp:
        work = Path(temp)
        quads = render_sources(work)
        tasks = [(name, aspect, tier, index) for name, _ in SHOTS for aspect, tiers in TIERS.items()
                 for tier in tiers for index in source_indices()]

        def encode(task):
            name, aspect, tier, index = task
            src = work / f'{name}-{aspect}-{index}.png'
            dst = work / f'{name}-{aspect}-{tier}-{index}.avif'
            try:
                result = subprocess.run(pack.encode_command(ffmpeg, src, dst, settings, shot.tier_size(aspect, tier)),
                                        capture_output=True, text=True)
            except OSError as exc:
                raise RuntimeError(f'{name} {aspect}/{tier} frame {index}: {exc}') from exc
            if result.returncode:
                raise RuntimeError(f'{name} {aspect}/{tier} frame {index}: {result.stderr}')
            data = dst.read_bytes()
            if not pack.is_avif(data):
                raise RuntimeError(f'{name} {aspect}/{tier} frame {index}: invalid AVIF')
            return task, data

        with ThreadPoolExecutor(max_workers=jobs) as pool:
            encoded = dict(pool.map(encode, tasks))
        bench_data, bench = auxiliary_chunk(f'{version}/bench/16x9/720/chunk-0000.bin',
                                            [encoded[('act-one', '16x9', '720', i)] for i in (0, 8, 16)])
        planned['bench/16x9/720/chunk-0000.bin'] = bench_data
        ambient_clips = []
        for name, act in SHOTS[:5]:
            path = f'ambient-{act.lower()}/16x9/540/chunk-0000.bin'
            data, clip = auxiliary_chunk(f'{version}/{path}',
                                         [encoded[(name, '16x9', '540', i)] for i in range(8)])
            planned[path] = data
            ambient_clips.append({'act': act, 'id': f'ambient-{act.lower()}', 'fps': 8, **clip})
        for name, act in SHOTS:
            sizes = {}
            for aspect, tiers in TIERS.items():
                slots_by_tier = {}
                sizes[aspect] = {}
                for tier in tiers:
                    frames = [encoded[(name, aspect, tier, i)] for i in source_indices()]
                    slots, chunks = pack_variant(frames)
                    slots_by_tier[tier] = slots
                    sizes[aspect][tier] = [len(chunk) for chunk in chunks]
                    for index, chunk in enumerate(chunks):
                        planned[f'{name}/{aspect}/{tier}/chunk-{index:04d}.bin'] = chunk
                still = encoded[(name, aspect, tiers[-1], 0)]
                planned[f'{name}/{aspect}/plate.avif'] = still
                for layer in LAYERS:
                    planned[f'{name}/{aspect}/lite-{layer}.png'] = (work / f'{name}-{aspect}-lite-{layer}.png').read_bytes()
                data = pack.build_frame_data(version, act, aspect, name, quads[(name, aspect)], slots_by_tier)
                key = f'frames/{act}.{aspect}.json'
                if key in frame_data:
                    merge_frame_data(frame_data[key], data)
                else:
                    frame_data[key] = data
            entry = manifest_shot(name, act, version, sizes, quads)
            entry['flashCues'] = [FLASH_TYPES[len(entries)]]
            entries.append(entry)
            print(f'[testmedia] packed {name}', flush=True)
    manifest = {'schemaVersion': 1, 'mediaVersion': version, 'assetTier': 'placeholder', 'shots': entries,
                'bench': bench, 'ambientClips': ambient_clips}
    planned.update({key: pack.json_bytes(value) for key, value in frame_data.items()})
    planned['asset-manifest.json'] = pack.json_bytes(manifest)
    external = {
        PIPELINE_DIR.parent / 'content/asset-manifest.json': pack.json_bytes(manifest),
        PIPELINE_DIR.parent / 'public/film-frames/act-three.json': pack.json_bytes({'frames': quads[('act-three', '16x9')]}),
    }
    version_dir = out / version
    shot.ensure_publishable(version_dir, planned)
    existed = version_dir.exists()
    previous_files = {p for p in version_dir.rglob('*') if p.is_file()} if existed else set()
    previous_external = {path: path.read_bytes() if path.exists() else None for path in external}
    updated = []
    try:
        shot.publish(version_dir, planned)
        # Publish the manifest last, after its monitor data and immutable media exist.
        for path in reversed(external):
            shot.write_atomic(path, external[path])
            updated.append(path)
    except Exception:
        for path in reversed(updated):
            old = previous_external[path]
            if old is None:
                path.unlink(missing_ok=True)
            else:
                shot.write_atomic(path, old)
        if not existed:
            shutil.rmtree(version_dir, ignore_errors=True)
        elif version_dir.is_dir():
            for path in version_dir.rglob('*'):
                if path.is_file() and path not in previous_files:
                    path.unlink()
        raise
    print(f'[testmedia] wrote {len(planned)} objects to {out / version}', flush=True)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--media-version', required=True)
    parser.add_argument('--out', type=Path, default=PIPELINE_DIR / 'out')
    parser.add_argument('--ffmpeg', default=None)
    parser.add_argument('--jobs', type=int, default=4)
    args = parser.parse_args(argv)
    try:
        generate(args.media_version, args.out, pack.resolve_tool('ffmpeg', args.ffmpeg), args.jobs)
    except Exception as exc:
        print(f'testmedia: {exc}', file=sys.stderr, flush=True)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]))
