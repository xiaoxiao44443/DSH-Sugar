"""Offline WebP encoding/QA. Uses the renderer's single authoritative frame timeline.
Usage: JOY_ART_DIR=... python encode-joy-character-motion.py 640 92 4
No painted-pixel repair, masks, recoloring, morph or optical flow.
"""
from pathlib import Path
from PIL import Image, ImageChops
import sys,json,hashlib,time,os

ROOT=Path(os.environ.get('JOY_ART_DIR',Path(__file__).resolve().parent)).resolve()
size=int(sys.argv[1])
quality=int(sys.argv[2])
method=int(sys.argv[3]) if len(sys.argv)>3 else 4
if not 64 <= size <= 2048 or not 0 <= quality <= 100 or not 0 <= method <= 6:
    raise ValueError('Invalid size, quality or WebP method')
timing=json.loads((ROOT/'timeline.json').read_text(encoding='utf-8-sig'))
frame_count=timing['frames']
duration_ms=timing['durationMs']
entries=timing['timeline']
assert timing['mode']=='all', 'Run the renderer in all mode before encoding'
assert len(entries)==frame_count and [x['frame'] for x in entries]==list(range(frame_count))
duration=[x['durationMs'] for x in entries]
assert all(isinstance(x,int) and x>0 for x in duration)
assert sum(duration)==duration_ms
tag=f'{size}-'+('lossless' if quality==0 else f'q{quality}')
if len(sys.argv)>4:
    tag+='-'+sys.argv[4]
frames=[]
for i in range(frame_count):
    with Image.open(ROOT/'frames'/f'frame-{i:03d}.png') as source:
        assert source.size==(timing['width'],timing['height'])
        im=source.convert('RGBA')
    if im.size!=(size,size):
        resized=im.resize((size,size),Image.Resampling.LANCZOS)
        im.close()
        im=resized
    frames.append(im)
name='joy-loop-'+tag+'.webp'
target=ROOT/name
started=time.perf_counter()
frames[0].save(target,save_all=True,append_images=frames[1:],duration=duration,loop=0,
    lossless=quality==0,quality=quality or 100,method=method,exact=True,minimize_size=method==6)
encoding_seconds=time.perf_counter()-started
decoded=Image.open(target)
assert decoded.n_frames==frame_count and decoded.size==(size,size) and decoded.info['loop']==0
alpha_exact=True
visible_exact=True
actual=[]
hashes=[]
for i,original in enumerate(frames):
    decoded.seek(i)
    decoded.load()
    im=decoded.convert('RGBA')
    actual.append(decoded.info['duration'])
    alpha_exact &= ImageChops.difference(im.getchannel('A'),original.getchannel('A')).getbbox() is None
    hashes.append(hashlib.sha256(im.tobytes()).hexdigest())
    for color in ['white','#182030']:
        a=Image.new('RGBA',im.size,color)
        b=a.copy()
        a.alpha_composite(im)
        b.alpha_composite(original)
        visible_exact &= ImageChops.difference(a.convert('RGB'),b.convert('RGB')).getbbox() is None
        a.close()
        b.close()
    im.close()
assert actual==duration and alpha_exact
if quality==0:
    assert visible_exact
decoded.seek(0)
first=decoded.convert('RGBA')
poster=ROOT/('joy-poster-'+tag+'.webp')
first.save(poster,lossless=True,method=6,exact=True)
loaded=Image.open(poster).convert('RGBA')
assert ImageChops.difference(loaded.getchannel('A'),first.getchannel('A')).getbbox() is None
for color in ['white','#182030']:
    a=Image.new('RGBA',first.size,color)
    b=a.copy()
    a.alpha_composite(loaded)
    b.alpha_composite(first)
    assert ImageChops.difference(a.convert('RGB'),b.convert('RGB')).getbbox() is None
    a.close()
    b.close()
info={'file':name,'width':size,'height':size,'frames':frame_count,
      'fps':frame_count*1000/duration_ms,'durationMs':duration_ms,'durations':duration,
      'durationSource':'timeline.json (renderer Math.round; no independent Python rounding)',
      'loop':0,'bytes':target.stat().st_size,'posterBytes':poster.stat().st_size,'quality':quality or 'lossless',
      'alphaExact':alpha_exact,'visibleRgbExact':visible_exact,'posterExactDecodedFirstFrame':True,
      'uniqueDecodedFrames':len(set(hashes)),'encodingSeconds':encoding_seconds,'encodingMethod':method,
      'rawRgbaBytesPerFrame':size*size*4,'rawRgbaBytesAllFrames':size*size*4*frame_count,
      'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
      'posterSha256':hashlib.sha256(poster.read_bytes()).hexdigest()}
(ROOT/('metrics-'+tag+'.json')).write_text(json.dumps(info,indent=2),encoding='utf-8')
print(json.dumps(info|{'durations':None},indent=2))
for im in frames:
    im.close()
loaded.close()
first.close()
decoded.close()
