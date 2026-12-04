import sys
import unittest
import tempfile
import json
import types
from contextlib import contextmanager, redirect_stderr
from io import StringIO
from unittest.mock import MagicMock, patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import testmedia
import check_chunks
import verify_testmedia


@contextmanager
def generator_fixture(root, failure=None):
    real_run = testmedia.subprocess.run
    pipeline = root / 'pipeline'
    pipeline.mkdir()
    beat_map = root / 'content/beat-map/film.yaml'
    beat_map.parent.mkdir(parents=True)
    beat_map.write_text((testmedia.PIPELINE_DIR.parent / 'content/beat-map/film.yaml').read_text(encoding='utf-8'), encoding='utf-8')

    def render(folder):
        quads = {}
        for name, _ in testmedia.SHOTS:
            for aspect in testmedia.TIERS:
                quads[name, aspect] = [testmedia.QUAD] * 24
                for index in range(24):
                    (folder / f'{name}-{aspect}-{index}.png').write_bytes(f'{name}/{aspect}/{index}'.encode())
                for layer in testmedia.LAYERS:
                    (folder / f'{name}-{aspect}-lite-{layer}.png').write_bytes(layer.encode())
        return quads

    def run(command, **kwargs):
        if command[0] == 'node':
            return real_run(command, **kwargs)
        if command[1] == '-version':
            return types.SimpleNamespace(stdout='ffmpeg version 9.1', returncode=0)
        source = Path(command[command.index('-i') + 1])
        destination = Path(command[-1])
        if failure and destination.name == 'act-three-9x16-540-12.avif':
            if failure == 'launch':
                raise OSError('encoder unavailable')
            if failure == 'exit':
                return types.SimpleNamespace(returncode=1, stderr='encode failed')
            destination.write_bytes(b'invalid')
        else:
            payload = source.read_bytes() + destination.stem.encode()
            destination.write_bytes(b'\x00\x00\x00\x10ftypavif\x00\x00\x00\x00' + payload)
        return types.SimpleNamespace(returncode=0, stderr='')

    bpy = types.SimpleNamespace(app=types.SimpleNamespace(version=(5, 2, 1)))
    with patch.object(testmedia, 'PIPELINE_DIR', pipeline), patch.object(testmedia, 'render_sources', render), \
         patch.object(testmedia.subprocess, 'run', run), patch.dict(sys.modules, {'bpy': bpy}), \
         patch.object(testmedia.toolchain, 'read_pinned_version', return_value='5.2.1'):
        yield


class GenerateIntegrationTests(unittest.TestCase):
    def test_existing_external_files_are_updated_for_new_version(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with generator_fixture(root):
                target = root / 'content/asset-manifest.json'
                target.write_text('existing')
                monitor = root / 'public/film-frames/act-three.json'
                monitor.parent.mkdir(parents=True)
                monitor.write_text('old monitor')
                testmedia.generate('test-conflict', root / 'out', 'ffmpeg', 4)
                self.assertEqual(json.loads(target.read_text())['mediaVersion'], 'test-conflict')
                self.assertEqual(len(json.loads(monitor.read_text())['frames']), 24)

    def test_external_write_failure_rolls_back_and_removes_new_version(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with generator_fixture(root):
                manifest = root / 'content/asset-manifest.json'
                manifest.write_bytes(b'old manifest')
                monitor = root / 'public/film-frames/act-three.json'
                monitor.parent.mkdir(parents=True)
                monitor.write_bytes(b'old monitor')
                real_write = testmedia.shot.write_atomic
                def fail_manifest(path, data):
                    if path == manifest and data != b'old manifest':
                        raise OSError('simulated write failure')
                    real_write(path, data)
                with patch.object(testmedia.shot, 'write_atomic', side_effect=fail_manifest):
                    with self.assertRaisesRegex(OSError, 'simulated write failure'):
                        testmedia.generate('test-rollback', root / 'out', 'ffmpeg', 4)
                self.assertEqual(manifest.read_bytes(), b'old manifest')
                self.assertEqual(monitor.read_bytes(), b'old monitor')
                self.assertFalse((root / 'out/test-rollback').exists())

    def test_generate_publishes_complete_matrix_and_matching_slices(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with generator_fixture(root):
                testmedia.generate('test-integration', root / 'out', 'ffmpeg', 4)
            output = root / 'out/test-integration'
            manifest = json.loads((output / 'asset-manifest.json').read_text())
            self.assertEqual([s['id'] for s in manifest['shots']], ['act-one', 'act-two', 'act-three', 'act-four', 'act-five', 'offer'])
            for entry in manifest['shots']:
                for aspect, tiers in {'16x9': ['1080', '720', '540'], '9x16': ['720', '540']}.items():
                    variant = next(a for a in entry['aspects'] if a['aspect'] == aspect)
                    self.assertEqual([t['tier'] for t in variant['tiers']], tiers)
                    doc = json.loads((output / f"frames/{entry['act']}.{aspect}.json").read_text())
                    frames = next(s['frames'] for s in doc['shots'] if s['id'] == entry['id'])
                    self.assertEqual(len(frames), 24)
                    for tier in variant['tiers']:
                        level = tier['tier']
                        chunk = (output / entry['id'] / aspect / level / 'chunk-0000.bin').read_bytes()
                        self.assertEqual(tier['chunkBytes'], [len(chunk)])
                        for index, frame in enumerate(frames):
                            slot = next(s for s in frame['slices'] if s['tier'] == level)
                            payload = chunk[slot['offset']:slot['offset'] + slot['length']]
                            expected = f"{entry['id']}/{aspect}/{index}{entry['id']}-{aspect}-{level}-{index}".encode()
                            self.assertEqual(payload[16:], expected)
                    stack = entry['liteLayers'][aspect]
                    self.assertEqual([layer['depth'] for layer in stack], [0.95, 0.72, 0.33, 0.12])
                    self.assertEqual(stack[-1]['monitor'], frames[0]['quad'])
                    for path in [entry['plates'][aspect], *(layer['url'] for layer in stack)]:
                        self.assertTrue((root / 'out' / path).is_file(), path)
            self.assertEqual(len(manifest['ambientClips']), 5)
            for item in [manifest['bench'], *manifest['ambientClips']]:
                data = (root / 'out' / item['url']).read_bytes()
                self.assertEqual(len(data), item['totalBytes'])
                self.assertTrue(all(data[s['offset']:s['offset'] + s['length']].startswith(b'\x00\x00\x00\x10ftypavif') for s in item['slices']))
            self.assertEqual(json.loads((root / 'content/asset-manifest.json').read_text()), manifest)
            self.assertEqual(len(json.loads((root / 'public/film-frames/act-three.json').read_text())['frames']), 24)

    def test_encoder_failures_name_shot_variant_and_frame_and_do_not_publish(self):
        for failure, detail in [('exit', 'encode failed'), ('invalid', 'invalid AVIF'), ('launch', 'encoder unavailable')]:
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                with generator_fixture(root, failure), patch.object(testmedia.pack, 'resolve_tool', return_value='ffmpeg'):
                    stderr = StringIO()
                    with redirect_stderr(stderr):
                        status = testmedia.main(['--media-version', 'test-failure', '--out', str(root / 'out'), '--jobs', '1'])
                self.assertEqual(status, 1)
                self.assertIn('act-three 9x16/540 frame 12', stderr.getvalue())
                self.assertIn(detail, stderr.getvalue())
                self.assertFalse((root / 'out/test-failure').exists())
                self.assertFalse((root / 'content/asset-manifest.json').exists())


class TestMediaPlanningTests(unittest.TestCase):
    def test_verifier_rejects_wrong_lite_png_dimensions_or_alpha(self):
        import struct
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'lite-glass.png'
            for width, height, color in [(961, 540, 6), (960, 540, 2)]:
                path.write_bytes(b'\x89PNG\r\n\x1a\n' + struct.pack('>I4sIIBBBBBI', 13, b'IHDR', width, height, 8, color, 0, 0, 0, 0))
                self.assertIsNotNone(verify_testmedia.lite_png_error(path, '16x9'))

    def test_verifier_requires_exact_glass_ownership_when_frame_zero_has_a_quad(self):
        glass = {'url': 'lite-glass.png'}
        room = {'url': 'lite-room.png'}
        quad = testmedia.QUAD
        self.assertIsNone(verify_testmedia.lite_anchor_error([glass, room], None))
        self.assertIsNone(verify_testmedia.lite_anchor_error([{**glass, 'monitor': quad}, room], quad))
        for stack in ([glass, room], [{**glass, 'monitor': quad[::-1]}, room], [glass, {**room, 'monitor': quad}], [{**glass, 'monitor': quad}, {**room, 'monitor': quad}]):
            self.assertIsNotNone(verify_testmedia.lite_anchor_error(stack, quad))
    def test_lite_render_resolution_matches_lowest_cinematic_tier(self):
        self.assertEqual(testmedia.lite_size('16x9'), (960, 540))
        self.assertEqual(testmedia.lite_size('9x16'), (540, 960))

    def test_still_verifier_reports_missing_manifest_references(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = {'mediaVersion': 'v1', 'shots': [{'id': 's', 'plates': {'16x9': 'v1/s/plate.avif'}, 'liteLayers': {'16x9': [{'url': 'v1/s/lite.png'}]}}]}
            paths, errors = verify_testmedia.manifest_stills(root, manifest)
            self.assertEqual(len(paths), 0)
            self.assertEqual(len(errors), 2)

    def test_beat_map_parser_accepts_yaml_lists_and_quotes(self):
        text = 'beats:\n  - id: I.1\n    shotIds:\n      - "act-one"\n      - act-two\n'
        self.assertEqual(testmedia.parse_beat_shots(text), ['act-one', 'act-two'])

    def test_lite_render_failure_names_shot_aspect_and_layer(self):
        bpy = MagicMock()
        bpy.ops.render.render.side_effect = RuntimeError('render failed')
        class Camera:
            rotation_euler = None
            @property
            def location(self):
                return MagicMock()
            @location.setter
            def location(self, value):
                pass
        bpy.data.objects.new.return_value = Camera()
        extras = types.ModuleType('bpy_extras')
        object_utils = types.ModuleType('bpy_extras.object_utils')
        object_utils.world_to_camera_view = MagicMock()
        mathutils = types.ModuleType('mathutils')
        mathutils.Vector = MagicMock()
        with patch.dict(sys.modules, {'bpy': bpy, 'bpy_extras': extras, 'bpy_extras.object_utils': object_utils, 'mathutils': mathutils}), \
             patch.object(testmedia, 'source_indices', return_value=[]):
            with self.assertRaisesRegex(RuntimeError, 'act-one 16x9.*lite-sky.*render failed'):
                testmedia.render_sources(Path('unused'))

    def test_validator_checks_auxiliary_slices_and_missing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'bench.bin').write_bytes(b'abcdef')
            manifest = {'mediaVersion': 'test', 'shots': [],
                        'bench': {'url': 'test/bench.bin', 'totalBytes': 6,
                                  'slices': [{'offset': 0, 'length': 3}]},
                        'ambientClips': [{'url': 'test/missing.bin', 'totalBytes': 3,
                                          'slices': [{'offset': 0, 'length': 3}]}]}
            jobs, failures, _ = check_chunks.collect(root, manifest)
            self.assertEqual(jobs[0][1], b'abc')
            self.assertTrue(any('missing.bin' in failure for failure in failures))

    def test_binary_validator_accepts_all_story_variants(self):
        for aspect, tiers in testmedia.TIERS.items():
            for tier in tiers:
                self.assertIn(tier, check_chunks.VALID_TIERS[aspect])

    def test_baked_flash_has_a_marker_in_the_generated_shot(self):
        sizes = {'16x9': {'1080': [1], '720': [1], '540': [1]}, '9x16': {'720': [1], '540': [1]}}
        entry = testmedia.manifest_shot('act-three', 'III', 'test-2026-12-03', sizes, {('act-three', a): [testmedia.QUAD] for a in sizes})
        self.assertTrue(entry['flashMarkers'])
        self.assertEqual(entry['flashMarkers'], [12])

    def test_builds_schema_compatible_shot_from_actual_chunk_sizes(self):
        sizes = {'16x9': {'1080': [12], '720': [9], '540': [8]},
                 '9x16': {'720': [7], '540': [6]}}
        entry = testmedia.manifest_shot('act-three', 'III', 'test-2026-12-03', sizes, {('act-three', a): [testmedia.QUAD] for a in sizes})
        self.assertEqual(entry['chunkSize'], 72)
        self.assertEqual(entry['frameCount'], 24)
        self.assertEqual(entry['aspects'][0]['tiers'][0]['totalBytes'], 12)
        self.assertEqual(entry['monitorFrames'], '/film-frames/act-three.json')
        self.assertEqual(len(entry['liteLayers']['9x16']), 4)

    def test_frame_data_merges_shots_in_the_same_act(self):
        first = {'shots': [{'id': 'act-five'}]}
        second = {'shots': [{'id': 'offer'}]}
        testmedia.merge_frame_data(first, second)
        self.assertEqual([s['id'] for s in first['shots']], ['act-five', 'offer'])

    def test_rejects_unsafe_version(self):
        for version in ('latest', '../other', ''):
            with self.subTest(version=version), self.assertRaises(ValueError):
                testmedia.validate_version(version)

    def test_pack_variant_preserves_every_frame_slice(self):
        frames = [bytes([i]) * (i + 1) for i in range(24)]
        slots, chunks = testmedia.pack_variant(frames)
        self.assertEqual(len(chunks), 1)
        for frame, slot in zip(frames, slots):
            self.assertEqual(chunks[slot.chunk][slot.offset:slot.offset + slot.length], frame)

    def test_pack_variant_rejects_missing_frames(self):
        with self.assertRaisesRegex(ValueError, '24'):
            testmedia.pack_variant([b'frame'])

    def test_source_indices_cover_every_frame(self):
        self.assertEqual(list(testmedia.source_indices()), list(range(24)))

    def test_lite_paths_are_distinct_transparent_images(self):
        sizes = {'16x9': {'1080': [1], '720': [1], '540': [1]}, '9x16': {'720': [1], '540': [1]}}
        entry = testmedia.manifest_shot('act-one', 'I', 'test-2026-12-03', sizes, {('act-one', a): [testmedia.QUAD] for a in sizes})
        layers = [layer['url'] for layer in entry['liteLayers']['16x9']]
        self.assertEqual(len(set(layers)), 4)
        self.assertTrue(all(path.endswith('.png') for path in layers))

    def test_auxiliary_chunk_records_real_frame_offsets(self):
        data, entry = testmedia.auxiliary_chunk('test-2026-12-03/bench/16x9/720/chunk-0000.bin', [b'aa', b'bbb'])
        self.assertEqual(data, b'aabbb')
        self.assertEqual(entry['slices'], [{'offset': 0, 'length': 2}, {'offset': 2, 'length': 3}])
        self.assertEqual(entry['totalBytes'], 5)


if __name__ == '__main__':
    unittest.main()
