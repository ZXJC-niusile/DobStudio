"""Versioned task boundary: standard library only, validated before imports."""
import math
from pathlib import Path

PROTOCOL_VERSION = 1
SUPPORTED_ENGINES = ('cosyvoice', 'xtts')
SUPPORTED_DEVICES = ('cpu', 'cuda')
DEFAULT_ENGINE = 'cosyvoice'
DEFAULT_SEPARATE_BGM = False
DEFAULT_DUCKING = True
DEFAULT_BGM_VOLUME = 0.3
AUDIO_SAMPLE_RATE = 24000
MIN_REFERENCE_SECONDS = 0.5
MAX_REFERENCE_SECONDS = 29.0
MAX_SPEECH_ATEMPO = 1.25


def validate_manifest(data):
    if not isinstance(data, dict) or data.get('version') != PROTOCOL_VERSION:
        raise ValueError('Unsupported task manifest version')
    engine = data.get('engine')
    if engine is not None and engine not in SUPPORTED_ENGINES:
        raise ValueError("engine must be either 'cosyvoice' or 'xtts'")
    data.setdefault('engine', DEFAULT_ENGINE)

    separate_bgm = data.get('separateBgm')
    if separate_bgm is not None and not isinstance(separate_bgm, bool):
        raise ValueError('separateBgm must be a boolean')
    data.setdefault('separateBgm', DEFAULT_SEPARATE_BGM)

    ducking = data.get('ducking')
    if ducking is not None and not isinstance(ducking, bool):
        raise ValueError('ducking must be a boolean')
    data.setdefault('ducking', DEFAULT_DUCKING)

    bgm_volume = data.get('bgmVolume')
    if bgm_volume is not None:
        if (
            isinstance(bgm_volume, bool)
            or not isinstance(bgm_volume, (int, float))
            or not (0.0 <= bgm_volume <= 1.0)
        ):
            raise ValueError('bgmVolume must be a float between 0.0 and 1.0')
    data.setdefault('bgmVolume', DEFAULT_BGM_VOLUME)

    req_paths = ('mediaPath', 'outputDir', 'referencePath', 'ffmpeg', 'ffprobe', 'modelPath')
    for key in req_paths:
        if not isinstance(data.get(key), str) or not Path(data[key]).is_absolute():
            raise ValueError(f'{key} must be an absolute path')
    if data.get('device') not in SUPPORTED_DEVICES:
        raise ValueError('Device must be cpu or cuda')
    for key in ('targetLanguage', 'referenceLanguage', 'referenceText'):
        if not isinstance(data.get(key), str):
            raise ValueError(f'{key} must be a string')
    if not data['targetLanguage'].strip():
        raise ValueError('Target language is required')

    cues = data.get('cues')
    if not isinstance(cues, list) or not cues:
        raise ValueError('No subtitles to synthesize')
    end = 0
    for cue in cues:
        start, stop = cue.get('startMs'), cue.get('endMs')
        if (
            any(
                isinstance(v, bool)
                or not isinstance(v, (int, float))
                or not math.isfinite(v)
                for v in (start, stop)
            )
            or start < end
            or stop <= start
        ):
            raise ValueError('Subtitle intervals must be finite, ordered and non-overlapping')
        if not isinstance(cue.get('translation'), str) or not cue['translation'].strip():
            raise ValueError('Every subtitle requires translated speech text')
        end = stop
    return data
