# -*- coding: utf-8 -*-
"""Seed the real app to each day of a sixteen-day stretch and screenshot it.

Reduced motion is forced on. Each frame is a fresh page load, so without it the
shot lands partway through the bloom — petals open on a staggered delay and the
ones still waiting sit at opacity 0.2, which is what made the finished flower
look half-closed even on the frame labelled "in full bloom".
"""
import io, os, shutil, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(HERE, 'index.html')
WORK = os.path.join(tempfile.gettempdir(), 'enso-demo-capture')
FRAMES = os.path.join(WORK, 'frames')
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
PORT = 8787

shutil.rmtree(WORK, ignore_errors=True)
os.makedirs(FRAMES)

SEED = r"""<script>
(function () {
  var q = new URLSearchParams(location.search);
  var n = parseInt(q.get('seed') || '0', 10);
  var lang = q.get('lang') || 'en';
  try { localStorage.setItem('enso-lang', lang); } catch (e) {}

  function iso(d) {
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function back(k) { var d = new Date(); d.setDate(d.getDate() - k); return d; }

  var c1 = 'c_dabei', c2 = 'c_xinjing', s1 = 's_xinjing';
  var log1 = {}, log2 = {}, done = {}, journal = {}, cop = {};

  for (var i = 0; i < n; i++) {
    var day = iso(back(n - 1 - i));
    log1[day] = 3;
    log2[day] = 1;
    done[day] = true;
    if (i % 2 === 0) {
      journal[day] = [{
        id: 'e' + i,
        text: lang === 'zh'
          ? '今天差点又因为一句话上火。火起来之前我先看见了它，停了两秒，没说出口。'
          : 'Nearly lost my temper over a sentence today. I saw it coming before it reached my mouth, waited two seconds, and let it go.',
        comment: ''
      }];
    }
    if (i % 3 === 0) cop[day] = 1;
  }

  var state = {
    chants: [
      { id: c1, name: '大悲咒 Dabeizhou', target: 3 },
      { id: c2, name: '心经 Heart Sutra', target: 1 }
    ],
    chantLog: {},
    completedDays: done,
    sutras: [{ id: s1, name: '心经 Heart Sutra' }],
    sutraLog: {},
    journal: journal,
    goal: n > 0 ? { text: lang === 'zh' ? '少动情绪' : 'to be less reactive', days: 30, start: iso(back(Math.min(n, 29))) } : null,
    goalsPast: [],
    paperOn: true,
    buddhaOn: true,
    buddhaAsked: true,
    readerSize: 21,
    showPinyin: true,
    seedVersion: 3,
    updatedAt: Date.now()
  };
  state.chantLog[c1] = log1;
  state.chantLog[c2] = log2;
  state.sutraLog[s1] = cop;

  try { localStorage.setItem('enso-practice-v3', JSON.stringify(state)); } catch (e) {}
})();
</script>
"""

html = io.open(SRC, encoding='utf-8').read()
io.open(os.path.join(WORK, 'index.html'), 'w', encoding='utf-8').write(SEED + html)

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)],
                       cwd=WORK, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)

try:
    plan = list(range(0, 17)) + [16, 16, 16, 16]   # hold on the finished flower
    for idx, n in enumerate(plan):
        out = os.path.join(FRAMES, 'f%02d.png' % idx)
        subprocess.run([
            CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars',
            '--force-prefers-reduced-motion',
            '--force-device-scale-factor=2',
            '--window-size=840,700',
            '--virtual-time-budget=4000',
            '--screenshot=' + out,
            'http://localhost:%d/?seed=%d&lang=en' % (PORT, n)
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
        ok = os.path.exists(out) and os.path.getsize(out) > 2000
        print('frame %02d  seed=%-3d %s' % (idx, n, 'ok' if ok else 'FAILED'))
        if not ok:
            sys.exit('capture failed')
finally:
    srv.terminate()

print('\nNow encode them:\n'
      '  cd %s\n'
      '  ffmpeg -y -framerate 2.5 -i f%%02d.png \\\n'
      '    -vf "scale=600:-1:flags=lanczos,split[s0][s1];'
      '[s0]palettegen=max_colors=128:stats_mode=diff[p];'
      '[s1][p]paletteuse=dither=bayer:bayer_scale=4" \\\n'
      '    -loop 0 %s/docs/demo.gif' % (FRAMES, HERE))
