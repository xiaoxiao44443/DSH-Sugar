#!/bin/bash
# Optional Sugar project test. Put Linux ARM64 ffmpeg and ffprobe on PATH.
# bash scripts/check-guest-ffmpeg.sh [--hevc]
set -euo pipefail
if (( $# > 1 )) || [[ -n ${1:-} && $1 != --hevc ]]; then
    echo "Usage: $0 [--hevc]" >&2
    exit 2
fi
for tool in ffmpeg ffprobe; do
    command -v "$tool" >/dev/null || { echo "Missing $tool on PATH" >&2; exit 127; }
    "$tool" -version | sed -n '1p'
done
start=$PWD
work=$(mktemp -d "${PWD%/}/.sugar-ffmpeg.XXXXXXXX")
trap 'cd -- "$start" && rm -rf -- "$work"' EXIT
cd "$work"

# All inputs are synthetic. No network, media library or device access.
media() { ffmpeg -nostdin -v error -xerror "$@"; }
media -f lavfi -i 'testsrc2=size=640x360:rate=30' -f lavfi -i 'sine=frequency=440:sample_rate=48000' \
    -t 2 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart source.mp4
media -ss 0.75 -i source.mp4 -frames:v 1 -update 1 frame.png
media -ss 0.5 -i source.mp4 -t 1 -vf 'scale=320:180,fps=15' -c:v libx264 -preset ultrafast \
    -pix_fmt yuv420p -c:a aac -b:a 64k clip.mp4
media -i clip.mp4 -f null -
media -i source.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le audio.wav

if [[ ${1:-} = --hevc ]]; then
    media -f lavfi -i 'testsrc2=size=1080x1920:rate=30' -t 1 -filter_threads 2 -pix_fmt yuv420p10le \
        -c:v libx265 -preset ultrafast -x265-params 'pools=2:frame-threads=2:log-level=error' -tag:v hvc1 hevc.mp4
    media -threads 2 -i hevc.mp4 -filter_threads 2 -vf 'scale=720:1280' -c:v libx264 -threads 2 \
        -preset ultrafast -pix_fmt yuv420p portrait.mp4
    media -ss 0.45 -threads 2 -i hevc.mp4 -vf scale=180:320 -frames:v 1 -update 1 thumb.jpg
fi

python3 -I - "$@" <<'PY'
import json
import subprocess
import sys
import wave

def check(name, video=None, audio=None, duration=None):
    fields = 'stream=codec_type,codec_name,width,height,pix_fmt,nb_read_frames,sample_rate:format=duration'
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-count_frames', '-show_entries', fields, '-of', 'json', name
    ]))
    streams = {s['codec_type']: s for s in info['streams']}
    assert len(info['streams']) == int(bool(video)) + int(bool(audio)), info
    if duration:
        assert abs(float(info['format']['duration']) - duration) < .06, info
    if video:
        v = streams['video']
        assert (v['codec_name'], v['width'], v['height'], int(v['nb_read_frames'])) == video, info
        if video[0] == 'hevc':
            assert v['pix_fmt'] == 'yuv420p10le', info
    if audio:
        a = streams['audio']
        assert (a['codec_name'], int(a['sample_rate'])) == audio, info
    print(name, video, audio)

check('source.mp4', ('h264', 640, 360, 60), ('aac', 48000), 2)
check('frame.png', ('png', 640, 360, 1))
check('clip.mp4', ('h264', 320, 180, 15), ('aac', 48000), 1)
check('audio.wav', audio=('pcm_s16le', 16000), duration=2)
with wave.open('audio.wav', 'rb') as w:
    assert w.getnchannels() == 1 and abs(w.getnframes() - 32000) < 512
    assert any(w.readframes(w.getnframes())), 'silent waveform'
if '--hevc' in sys.argv:
    check('hevc.mp4', ('hevc', 1080, 1920, 30), duration=1)
    check('portrait.mp4', ('h264', 720, 1280, 30), duration=1)
    check('thumb.jpg', ('mjpeg', 180, 320, 1))
PY
echo "Sugar FFmpeg OK"
