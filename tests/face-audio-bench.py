"""What Rhubarb hears in synthetic speech, clean and in noise, against the synthesizer's own phone times (flite -psdur).
A measurement, not an accuracy claim: machine voices only, and no pass threshold beyond "it ran".
Needs flite, espeak-ng, ffmpeg and RHUBARB=<path to a built rhubarb>. SCULTA_OUT keeps the WAVs, cue files and report."""
import array, json, math, os, random, subprocess, tempfile, wave
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

out = Path(os.environ.get('SCULTA_OUT') or tempfile.mkdtemp()); out.mkdir(parents=True, exist_ok=True)
RATE = 16000
TEXTS = ['Five very fine fish move over the river.', 'Bob may bring my big blue map. Pop, pop.',
         'Every evening Vivian gives fresh coffee to four friends.']
BABBLE = 'The weather report says there will be clouds in the north and sunshine along the coast all afternoon.'
FLITE, ESPEAK = ['kal16', 'awb', 'rms', 'slt'], ['en-us', 'en-gb', 'en-us+f3']

def read(path):
    with wave.open(str(path)) as w: return array.array('h', w.readframes(w.getnframes()))
def write(path, data):
    with wave.open(str(path), 'wb') as w:
        w.setparams((1, 2, RATE, 0, 'NONE', '')); w.writeframes(array.array('h', (max(-32768, min(32767, int(v))) for v in data)).tobytes())
def convert(source, target):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(source), '-ar', str(RATE), '-ac', '1', '-c:a', 'pcm_s16le', str(target)], check=True)

def flite(voice, text, path):
    # Returns [(phone, start, end)] on the timeline of the written file.
    raw = path.with_suffix('.raw.wav')
    listing = subprocess.run(['flite', '-voice', voice, '-psdur', '-t', text, '-o', str(raw)], check=True, capture_output=True, text=True).stdout
    convert(raw, path)
    phones, start = [], 0.0
    for item in listing.split():
        name, end = item.rsplit(':', 1); phones.append((name, start, float(end))); start = float(end)
    return phones
def espeak(voice, text, path):
    raw = path.with_suffix('.raw.wav')
    subprocess.run(['espeak-ng', '-v', voice, '-s', '150', '-w', str(raw), text], check=True); convert(raw, path)

def rms(data): return math.sqrt(sum(v * v for v in data) / max(1, len(data)))
def mix(speech, noise, snr):
    # Level is set against the whole take, pauses included.
    noise = [noise[i % len(noise)] for i in range(len(speech))]
    gain = rms(speech) / (rms(noise) * 10 ** (snr / 20))
    return [s + gain * n for s, n in zip(speech, noise)]

def rhubarb(path, text=None):
    args = [os.environ['RHUBARB'], '-q', '-f', 'json', str(path)]
    if text:
        dialog = path.with_suffix('.txt'); dialog.write_text(text); args += ['-d', str(dialog)]
    cues = json.loads(subprocess.run(args, check=True, capture_output=True, text=True).stdout)['mouthCues']
    path.with_suffix('.dialog.json' if text else '.json').write_text(json.dumps({'mouthCues': cues}))
    return cues

def overlap(a, b, c, d): return max(0.0, min(b, d) - max(a, c))
def score(phones, cues, slack=.05):
    def hits(names, shape):
        wanted = [(a, b) for n, a, b in phones if n in names]
        return [sum(any(c['value'] == shape and overlap(a - slack, b + slack, c['start'], c['end']) > 0 for c in cues) for a, b in wanted), len(wanted)]
    pauses = [(a, b) for n, a, b in phones if n == 'pau']
    rest = sum(overlap(a, b, c['start'], c['end']) for a, b in pauses for c in cues if c['value'] == 'X')
    total = sum(b - a for a, b in pauses)
    g = [c for c in cues if c['value'] == 'G']
    true_g = sum(any(n in ('f', 'v') and overlap(a - slack, b + slack, c['start'], c['end']) > 0 for n, a, b in phones) for c in g)
    return {'FV as G': hits(('f', 'v'), 'G'), 'G on FV': [true_g, len(g)], 'PBM as A': hits(('p', 'b', 'm'), 'A'), 'pause as X': [round(rest, 2), round(total, 2)]}

jobs = []  # (voice, condition, wav, phones or None, dialog text or None)
random.seed(1)
flite('slt', BABBLE, out / 'babble.wav'); babble = read(out / 'babble.wav')
for voice in FLITE:
    for i, text in enumerate(TEXTS):
        clean = out / f'{voice}-{i}-clean.wav'; phones = flite(voice, text, clean); speech = read(clean)
        jobs.append((voice, 'clean', clean, phones, None)); jobs.append((voice, 'clean with transcript', clean, phones, text))
        white = [random.gauss(0, 1000) for _ in speech]
        for name, noise, snr in [('white 20 dB', white, 20), ('white 10 dB', white, 10), ('white 0 dB', white, 0), ('second voice 10 dB', babble, 10)]:
            path = out / f'{voice}-{i}-{name.replace(" ", "")}.wav'; write(path, mix(speech, noise, snr)); jobs.append((voice, name, path, phones, None))
for voice in ESPEAK:
    for i, text in enumerate(TEXTS):
        path = out / f'espeak-{voice}-{i}.wav'; espeak(voice, text, path); jobs.append(('espeak ' + voice, 'clean', path, None, None))
for name, level in [('silence only', 0), ('noise only', 1000)]:
    path = out / (name.replace(' ', '-') + '.wav'); write(path, [random.gauss(0, level) if level else 0 for _ in range(3 * RATE)])
    jobs.append(('none', name, path, None, None))

with ThreadPoolExecutor(2) as pool: results = list(pool.map(lambda j: rhubarb(j[2], j[4]), jobs))

report = {}
for (voice, condition, path, phones, _), cues in zip(jobs, results):
    group = condition if phones else f'{voice}: {condition}'
    row = report.setdefault(group, {'takes': 0, 'G cues': 0, 'non-X seconds': 0.0})
    row['takes'] += 1; row['G cues'] += sum(c['value'] == 'G' for c in cues)
    row['non-X seconds'] = round(row['non-X seconds'] + sum(c['end'] - c['start'] for c in cues if c['value'] != 'X'), 2)
    if phones:
        for key, (hit, of) in score(phones, cues).items():
            was = row.get(key, [0, 0]); row[key] = [round(was[0] + hit, 2), round(was[1] + of, 2)]
assert len(results) == len(jobs) and all(results)
(out / 'face-audio-bench.json').write_text(json.dumps(report, indent=1))
for group, row in report.items(): print(group, json.dumps(row))
print('files in', out)
