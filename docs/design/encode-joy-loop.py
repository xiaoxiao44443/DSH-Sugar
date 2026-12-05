"""Encoding, pixel verification and review composites only. No artwork retouching."""
from pathlib import Path
import hashlib
import json
import sys
from PIL import Image, ImageChops, ImageStat, ImageDraw

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent
timeline = json.loads((ROOT / 'timeline.json').read_text(encoding='utf-8'))
base = Image.open(ROOT / 'static-render.png').convert('RGBA')
frames = [Image.open(ROOT / 'frames' / f'frame-{i:03}.png').convert('RGBA') for i in range(timeline['frames'])]
durations = [sample['durationMs'] for sample in timeline['samples']]
assert len(frames) == 72 and sum(durations) == 3000

def difference_mask(a, b):
    bands = ImageChops.difference(a, b).split()
    return ImageChops.lighter(ImageChops.lighter(bands[0], bands[1]), ImageChops.lighter(bands[2], bands[3]))

allowed = tuple(timeline['allowedAnimationBounds'])
union = None
base_solid = base.getchannel('A').point(lambda value: 255 if value >= 128 else 0)
hashes = []
for index, frame in enumerate(frames):
    hashes.append(hashlib.sha256(frame.tobytes()).hexdigest())
    mask = difference_mask(frame, base)
    bounds = mask.getbbox()
    if bounds:
        assert bounds[0] >= allowed[0] and bounds[1] >= allowed[1] and bounds[2] <= allowed[2] and bounds[3] <= allowed[3], (index, bounds)
        union = bounds if union is None else (min(union[0],bounds[0]), min(union[1],bounds[1]), max(union[2],bounds[2]), max(union[3],bounds[3]))
    changed = mask.point(lambda value: 255 if value else 0)
    assert ImageChops.multiply(changed, base_solid).getbbox() is None, ('zZ overlaps opaque artwork', index)
assert len(set(hashes)) == 72, 'Frames must contain genuine distinct zZ motion, not duplicated stills.'

frames[0].save(ROOT / 'joy-loop.webp', save_all=True, append_images=frames[1:], duration=durations,
               loop=0, lossless=True, method=6, exact=True, minimize_size=True)
frames[0].save(ROOT / 'joy-poster.webp', lossless=True, method=6, exact=True)

def composite(frame, color):
    result = Image.new('RGBA', frame.size, color)
    result.alpha_composite(frame)
    return result.convert('RGB')

decoded = Image.open(ROOT / 'joy-loop.webp')
assert decoded.n_frames == 72 and decoded.info.get('loop') == 0
decoded_frames = []
checks = []
for i, frame in enumerate(frames):
    decoded.seek(i); actual = decoded.convert('RGBA'); decoded_frames.append(actual)
    alpha_exact = ImageChops.difference(actual.getchannel('A'), frame.getchannel('A')).getbbox() is None
    visible_exact = all(ImageChops.difference(composite(actual,c),composite(frame,c)).getbbox() is None for c in ['#ffffff','#000000'])
    assert alpha_exact and visible_exact, ('Lossless verification failed', i)
    assert decoded.info['duration'] == durations[i]
    checks.append({'frame':i,'durationMs':decoded.info['duration'],'alphaExact':alpha_exact,'visiblePixelsExact':visible_exact})
poster = Image.open(ROOT / 'joy-poster.webp').convert('RGBA')
assert ImageChops.difference(poster.getchannel('A'),decoded_frames[0].getchannel('A')).getbbox() is None
assert all(ImageChops.difference(composite(poster,c),composite(decoded_frames[0],c)).getbbox() is None for c in ['#ffffff','#000000'])

steps = [sum(ImageStat.Stat(ImageChops.difference(frames[i],frames[(i+1)%72])).sum) for i in range(72)]
results = {'size':list(base.size),'frames':72,'uniqueRenderedFrames':len(set(hashes)),
           'durationMs':sum(durations),'fps':24,'loop':0,'posterIsExactFirstFrame':True,
           'changedPixelUnion':union,'allPixelsOutsideAnimationUnionStable':True,
           'animationOverlapsOpaqueArtwork':False,'artworkRetouchedByCode':False,
           'loopSeamDifference':steps[-1],'largestNormalStepDifference':max(steps[:-1]),
           'loopBytes':(ROOT/'joy-loop.webp').stat().st_size,'posterBytes':(ROOT/'joy-poster.webp').stat().st_size,'frameChecks':checks}
(ROOT / 'verification.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')

# Inspection artifacts only. They are not copied into app resources.
for name,color in [('white','#ffffff'),('dark','#111318')]:
    review = [composite(frame,color) for frame in frames]
    review[0].save(ROOT / f'preview-{name}.webp',save_all=True,append_images=review[1:],duration=durations,loop=0,lossless=True,method=6,minimize_size=True)
    composite(frames[0],color).save(ROOT / f'poster-{name}.png')
indices = [0,12,24,36,48,60]
contact = Image.new('RGB',(6*240,2*264+28),'#eeeeF2')
draw = ImageDraw.Draw(contact);draw.text((10,7),'72-frame zZ cycle | fixed artwork | 24 fps | 3 seconds',fill='#262630')
for row,color in enumerate(['#ffffff','#111318']):
    for column,index in enumerate(indices):
        review = composite(frames[index],color).resize((240,240),Image.Resampling.LANCZOS)
        x,y=column*240,28+row*264;contact.paste(review,(x,y));draw.text((x+8,y+244),f'{index/24:.1f}s - frame {index}',fill='#262630')
contact.save(ROOT / 'contact-cycle.png')
print(json.dumps({key:value for key,value in results.items() if key!='frameChecks'},ensure_ascii=False,indent=2))
