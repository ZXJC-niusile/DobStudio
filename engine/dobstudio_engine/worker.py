"""Isolated dubbing pipeline worker: validation, optional BGM separation, TTS, and muxing."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import wave

from .protocol import (
    AUDIO_SAMPLE_RATE,
    DEFAULT_BGM_VOLUME,
    DEFAULT_DUCKING,
    DEFAULT_ENGINE,
    DEFAULT_SEPARATE_BGM,
    MAX_REFERENCE_SECONDS,
    MAX_SPEECH_ATEMPO,
    MIN_REFERENCE_SECONDS,
)


def command(args, timeout=600):
    done = subprocess.run(
        [str(a) for a in args],
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
        check=False,
        timeout=timeout,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    if done.returncode:
        raise RuntimeError(done.stderr[-4000:] or f'Process exited {done.returncode}')
    return done.stdout


def probe_duration(ffprobe, media_path):
    return float(
        command([
            ffprobe,
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            media_path,
        ]).strip()
    )


def silence(wav, frames):
    block = b'\0' * (AUDIO_SAMPLE_RATE * 2)
    while frames > 0:
        n = min(frames, AUDIO_SAMPLE_RATE)
        wav.writeframesraw(block[: n * 2])
        frames -= n


def mux_video_audio(ffmpeg, video_path, audio_path, duration, output_path):
    command([
        ffmpeg,
        '-v', 'error',
        '-y',
        '-i', video_path,
        '-i', audio_path,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-movflags', '+faststart',
        '-t', str(duration),
        output_path,
    ])


def _validate_inputs(data):
    for key in ('mediaPath', 'referencePath', 'ffmpeg', 'ffprobe'):
        if not Path(data[key]).is_file():
            raise ValueError(f'{key} does not exist')
    with wave.open(data['referencePath'], 'rb') as ref:
        seconds = ref.getnframes() / ref.getframerate()
        if not MIN_REFERENCE_SECONDS <= seconds <= MAX_REFERENCE_SECONDS:
            raise ValueError(
                'Reference WAV must contain a complete 0.5–29 second utterance'
            )
    duration = probe_duration(data['ffprobe'], data['mediaPath'])
    if data['cues'][-1]['endMs'] > duration * 1000 + 50:
        raise ValueError('Subtitles extend beyond the source video')
    return duration


def _separate_background(data, out, emit):
    emit({'type': 'stage', 'stage': 'separating-bgm'})
    instruments = out / 'instruments.wav'
    if importlib.util.find_spec('demucs') is None:
        raise RuntimeError(
            'Background separation requires Demucs. '
            'Install engine/requirements-bgm.txt in the selected Python environment.'
        )
    # Give Demucs an explicit PCM source: it need not locate ffmpeg on PATH.
    source_audio = out / 'separation_input.wav'
    command([
        data['ffmpeg'], '-v', 'error', '-y', '-i', data['mediaPath'],
        '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', source_audio,
    ])
    temp_demucs = out / 'demucs_temp'
    try:
        command([
            sys.executable, '-m', 'demucs', '--two-stems=vocals',
            '-n', 'htdemucs', '-d', data['device'], '-o', temp_demucs,
            source_audio,
        ], timeout=24 * 3600)
        stem = temp_demucs / 'htdemucs' / source_audio.stem / 'no_vocals.wav'
        if not stem.is_file():
            raise RuntimeError('Demucs returned no accompaniment stem')
        command([
            data['ffmpeg'], '-v', 'error', '-y', '-i', stem,
            '-ar', str(AUDIO_SAMPLE_RATE), '-ac', '2', '-c:a', 'pcm_s16le', instruments,
        ])
    except Exception as error:
        raise RuntimeError(f'Background separation failed: {error}') from error
    return instruments


def _create_synthesizer(data):
    engine_name = data.get('engine', DEFAULT_ENGINE)
    if engine_name == 'xtts':
        from .xtts_adapter import Synthesizer
        return Synthesizer(
            data['modelPath'],
            data['device'],
            target_language=data['targetLanguage'],
        )
    from .cosyvoice_adapter import Synthesizer
    return Synthesizer(data['modelPath'], data['device'])


def _synthesize_dubbing_track(data, out, duration, engine, emit):
    # User supplies the verbatim text of this exact WAV; cross-language uses audio only.
    prompt = (
        data['referenceText'].strip()
        if data['referenceLanguage'] == data['targetLanguage']
        else ''
    )
    audio = out / 'dubbing.wav'
    frames_per_ms = AUDIO_SAMPLE_RATE // 1000
    with wave.open(str(audio), 'wb') as track:
        track.setnchannels(1)
        track.setsampwidth(2)
        track.setframerate(AUDIO_SAMPLE_RATE)
        cursor = 0
        total = len(data['cues'])
        for i, cue in enumerate(data['cues']):
            emit({'type': 'stage', 'stage': f'synthesizing {i + 1}/{total}'})
            raw = out / f'segment-{i:05d}.wav'
            aligned = out / f'aligned-{i:05d}.wav'
            engine.synthesize(cue['translation'], data['referencePath'], prompt, raw)
            length = probe_duration(data['ffprobe'], raw)
            slot = (cue['endMs'] - cue['startMs']) / 1000
            ratio = max(1.0, length / slot)
            if ratio > MAX_SPEECH_ATEMPO:
                raise ValueError(
                    f'Subtitle {i + 1} needs {length:.2f}s in a {slot:.2f}s interval. '
                    'Shorten its translation or extend its interval.'
                )
            command([
                data['ffmpeg'], '-v', 'error', '-y',
                '-i', raw,
                '-af', f'atempo={ratio:.8f},apad',
                '-t', str(slot),
                '-ar', str(AUDIO_SAMPLE_RATE),
                '-ac', '1',
                '-c:a', 'pcm_s16le',
                aligned,
            ])
            start = round(cue['startMs'] * frames_per_ms)
            silence(track, max(0, start - cursor))
            cursor = max(start, cursor)
            with wave.open(str(aligned), 'rb') as segment:
                frames = segment.getnframes()
                track.writeframesraw(segment.readframes(frames))
                cursor += frames
        silence(track, max(0, round(duration * AUDIO_SAMPLE_RATE) - cursor))
    return audio


def _mix_dubbing_with_bgm(data, out, voice_audio, instruments, duration):
    bgm_volume = float(data.get('bgmVolume', DEFAULT_BGM_VOLUME))
    ducking = bool(data.get('ducking', DEFAULT_DUCKING))
    audio_with_bgm = out / 'dubbing_with_bgm.wav'
    fmt = f'aformat=sample_fmts=s16:sample_rates={AUDIO_SAMPLE_RATE}:channel_layouts=stereo'

    if ducking:
        filter_complex = (
            f'[0:a]{fmt}[voice];'
            f'[1:a]volume={bgm_volume:.4f},{fmt}[bgm];'
            f'[bgm][voice]sidechaincompress=threshold=0.03:ratio=4:attack=100:release=500[ducked];'
            f'[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0[aout]'
        )
    else:
        filter_complex = (
            f'[0:a]{fmt}[voice];'
            f'[1:a]volume={bgm_volume:.4f},{fmt}[bgm];'
            f'[voice][bgm]amix=inputs=2:duration=first:dropout_transition=0[aout]'
        )

    command([
        data['ffmpeg'], '-v', 'error', '-y',
        '-i', voice_audio,
        '-i', instruments,
        '-filter_complex', filter_complex,
        '-map', '[aout]',
        '-c:a', 'pcm_s16le',
        '-t', str(duration),
        audio_with_bgm,
    ])
    return audio_with_bgm


def render(data, emit):
    if data['device'] == 'cpu':
        os.environ['CUDA_VISIBLE_DEVICES'] = ''
    out = Path(data['outputDir'])
    out.mkdir(parents=True, exist_ok=True)
    duration = _validate_inputs(data)

    separate_bgm = bool(data.get('separateBgm', DEFAULT_SEPARATE_BGM))
    instruments = _separate_background(data, out, emit) if separate_bgm else None

    emit({'type': 'stage', 'stage': 'loading-model'})
    engine = _create_synthesizer(data)
    audio = _synthesize_dubbing_track(data, out, duration, engine, emit)

    emit({'type': 'stage', 'stage': 'exporting-video'})
    video = out / 'dubbed.mp4'
    mux_video_audio(data['ffmpeg'], data['mediaPath'], audio, duration, video)

    result = {
        'videoPath': str(video),
        'audioPath': str(audio),
        'cueCount': len(data['cues']),
        'backgroundAudio': 'not-included',
    }
    if instruments is not None:
        audio_with_bgm = _mix_dubbing_with_bgm(data, out, audio, instruments, duration)
        video_with_bgm = out / 'dubbed_with_bgm.mp4'
        mux_video_audio(
            data['ffmpeg'], data['mediaPath'], audio_with_bgm, duration, video_with_bgm
        )
        result.update({
            'videoPathWithBgm': str(video_with_bgm),
            'audioPathWithBgm': str(audio_with_bgm),
            'bgmPath': str(instruments),
            'backgroundAudio': 'included',
        })

    (out / 'result.json').write_text(
        json.dumps(result, indent=2, ensure_ascii=False), encoding='utf-8'
    )
    return result
