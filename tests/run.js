#!/usr/bin/env node
/*
 * node tests/run.js
 *
 * No framework and nothing to install, matching the app. Every test here
 * guards something that has actually broken at least once.
 */
'use strict';

const h = require('./harness.js');

let passed = 0;
const failures = [];
let group = '';

const describe = (name) => { group = name; console.log('\n' + name); };
const test = (name, body) => {
  try { body(); passed++; console.log('  ok    ' + name); }
  catch (e) { failures.push({ group, name, message: e.message });
              console.log('  FAIL  ' + name + '\n        ' + e.message); }
};
const eq = (got, want, what) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) throw new Error(`${what || 'value'}: expected ${b}, got ${a}`);
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

/* ------------------------------------------------------------------- page */
describe('the page itself');
{
  test('the inline script parses', () => {
    /* The whole app is one script tag. A syntax error anywhere in it leaves a
       blank page, and since there is no build step nothing else would catch
       it. Compiled, not run — it needs a DOM to run. */
    const blocks = [...h.src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    ok(blocks.length > 0, 'expected at least one inline script');
    blocks.forEach((code, i) => {
      try { new Function(code); }
      catch (e) { throw new Error(`inline script ${i} does not parse: ${e.message}`); }
    });
  });

  test('the page declares its encoding', () => {
    /* Opened from a disk with no charset the Chinese renders as mojibake,
       which is how it shipped once. */
    ok(/<meta\s+charset=["']?utf-8/i.test(h.src), 'no <meta charset="utf-8">');
  });

  test('private files are optional, never required', () => {
    /* A clone has no prompt.local.js, knowledge.local.js or config.local.js.
       Each must fail softly or the page breaks for everyone but its author. */
    for (const f of ['prompt.local.js', 'knowledge.local.js', 'config.local.js']) {
      const tag = h.src.match(new RegExp(`<script[^>]*src="${f}"[^>]*>`));
      ok(tag, `${f} is not loaded at all`);
      ok(/onerror=/.test(tag[0]), `${f} is loaded without an onerror guard`);
    }
  });
}

/* ------------------------------------------------------------- demo mode */
describe('demo mode');
{
  /* The path every visitor to the public page takes, and the one path none of
     the first twenty-four tests touched. A bundled sample was printed under a
     real journal entry with no label on it, so it read as the app replying to
     something the writer had not written. */
  const demo = h.build([h.obj('DEMO_SAMPLES'), h.fn('demoEntryFor')],
                       { lang: 'zh', demoMode: true });

  test('every bundled sample carries the entry it answers', () => {
    for (const [code, pool] of Object.entries(demo.DEMO_SAMPLES)) {
      ok(pool.length > 0, `${code} has no samples`);
      pool.forEach((sample, i) => {
        ok(sample.entry && sample.entry.length > 20, `${code}[${i}] has no sample entry`);
        ok(sample.reply && sample.reply.length > 20, `${code}[${i}] has no reply`);
      });
    }
  });

  test('a sample reply can always be traced back to its entry', () => {
    for (const pool of Object.values(demo.DEMO_SAMPLES)) {
      for (const sample of pool) {
        eq(demo.demoEntryFor(sample.reply), sample.entry, 'lookup for a bundled reply');
      }
    }
    eq(demo.demoEntryFor('a real reply from a real model'), '',
       'a genuine reply must not be labelled as a sample');
  });

  test('the label survives the reply appearing', () => {
    /* The note had two branches. Before asking it said "demo mode"; once a
       reply was on screen it was overwritten with "asking again re-sends this
       page" — the label vanished exactly when it was needed, and the text
       replacing it was false, because demo mode sends nothing. */
    const shown = h.src.slice(h.src.indexOf('    if (saved) {'),
                              h.src.indexOf('    } else {', h.src.indexOf('    if (saved) {')));
    ok(shown.includes('buddha.noteDemoAfter'),
       'the branch that shows a reply must still say when it is a demo');
    ok(!/note\.textContent = t\('buddha\.noteAgain'\);/.test(shown),
       'that branch must not claim the page was sent without checking demoMode');
  });

  test('nothing in demo mode claims the page was sent', () => {
    const i18n = h.build([h.obj('STR')], { lang: 'zh' });
    for (const key of ['buddha.noteDemo', 'buddha.noteDemoAfter', 'buddha.demoFor']) {
      const row = i18n.STR[key];
      ok(Array.isArray(row) && row[0] && row[1], `${key} is missing a translation`);
    }
    const after = i18n.STR['buddha.noteDemoAfter'];
    ok(/not read|nothing was sent/i.test(after[0]), 'the English note should say nothing was sent');
    ok(after[1].includes('\u6ca1'), 'the Chinese note should say nothing was sent');
  });

  test('the demo notice is marked out, ordinary hints are not', () => {
    /* It used to be set in the same faint 11.5px as every other hint, which is
       how a bundled sample came to be read as a reply to someone's own page.
       The styling hook and the badge are what make it a notice. */
    const el = { cls: new Set(), kids: [], textContent: '',
                 classList: { toggle(n, on) { on ? el.cls.add(n) : el.cls.delete(n); } },
                 appendChild(n) { el.kids.push(n); } };
    const doc = { createElement: () => ({ textContent: '' }),
                  createTextNode: (v) => ({ textContent: v }), getElementById: () => el };
    const mod = h.build([h.obj('STR'), h.fn('t'), h.fn('setNote')],
                        { lang: 'en', document: doc });

    mod.setNote(el, 'buddha.noteDemoAfter', true);
    ok(el.cls.has('demo'), 'a demo notice needs the styling hook');
    ok(el.kids.length === 2, 'it should carry a badge and the sentence');
    eq(el.kids[0].textContent, 'Demo mode', 'the badge');
    ok(/nothing was sent/i.test(el.kids[1].textContent), 'and the sentence');

    el.kids = [];
    mod.setNote(el, 'buddha.noteSend', false);
    ok(!el.cls.has('demo'), 'an ordinary hint must stay an ordinary hint');
    ok(el.kids.length === 0, 'and carry no badge');
  });

  test('the notice is styled apart from ordinary hints', () => {
    ok(/\.buddha-note\.demo\s*\{/.test(h.src), 'no .buddha-note.demo rule exists');
    const rule = h.src.slice(h.src.indexOf('.buddha-note.demo {'));
    const body = rule.slice(0, rule.indexOf('}'));
    ok(/border-left/.test(body) && /background/.test(body),
       'the notice should be set apart, not merely recoloured');
    const base = h.src.slice(h.src.indexOf('.buddha-note {'));
    const baseSize = parseFloat((base.match(/font-size:\s*([\d.]+)px/) || [])[1]);
    const demoSize = parseFloat((body.match(/font-size:\s*([\d.]+)px/) || [])[1]);
    ok(demoSize > baseSize, `the notice (${demoSize}px) should be larger than a hint (${baseSize}px)`);
  });

  test('the sample is shown with its own question, not bare', () => {
    const box = { hidden: true, textContent: '', kids: [],
                  appendChild(n) { this.kids.push(n); } };
    const doc = {
      createElement: () => ({ textContent: '' }),
      createTextNode: (value) => ({ textContent: value }),
      getElementById: () => box
    };
    const build = (demoMode) => h.build(
      [h.obj('DEMO_SAMPLES'), h.fn('demoEntryFor'), h.fn('showDemoNote')],
      { lang: 'zh', demoMode, document: doc, t: (k) => k === 'buddha.demoFor' ? '示例' : k });

    const mod = build(true);
    const sample = mod.DEMO_SAMPLES.zh[0];
    mod.showDemoNote(sample.reply);
    ok(box.hidden === false, 'the sample entry should be visible');
    const parts = box.kids.map((n) => n.textContent);
    ok(parts.includes('示例'), 'it should carry the "example" label');
    ok(parts.includes(sample.entry), 'it should show the entry the sample answers');

    /* and a real reply must never be dressed up as an example */
    box.hidden = false; box.kids = [];
    build(false).showDemoNote(sample.reply);
    ok(box.hidden === true, 'outside demo mode the block must stay hidden');
  });
}

/* ---------------------------------------------------------------- consent */
describe('the consent card tells the truth');
{
  /* It used to name Claude whatever was actually answering. With Ollama the
     writing never leaves the machine; with an endpoint it goes to a server the
     reader chose; in demo mode nothing is sent at all. Three readers in four
     were told the wrong destination, on the one card whose entire job is to
     say where their journal goes. */
  const consentFor = (backendKind, cfg, lang = 'en') => h.build(
    [h.obj('STR'), h.fn('t'), h.fn('consentText')],
    { lang, backendKind, ENSO_CONFIG: cfg, URL }
  ).consentText();

  const OLLAMA = { ollamaModel: 'qwen3:4b', aiEndpoint: '' };
  const ENDPOINT = { ollamaModel: '', aiEndpoint: 'https://reply.example.com/v1/ask' };

  test('only the Claude backend claims to send anything to Claude', () => {
    ok(consentFor('claude', {}).includes('Claude'), 'the Claude backend should say so');
    for (const [kind, cfg] of [['ollama', OLLAMA], ['endpoint', ENDPOINT], ['demo', {}]]) {
      ok(!consentFor(kind, cfg).includes('Claude'),
         `the ${kind} backend must not tell the reader their journal goes to Claude`);
    }
  });

  test('a local model is described as staying local', () => {
    const text = consentFor('ollama', OLLAMA);
    ok(text.includes('qwen3:4b'), 'it should name the model');
    ok(/no further|this computer/.test(text), 'it should say the writing stays on the machine');
  });

  test('an endpoint is named by host, never by full URL with path', () => {
    const text = consentFor('endpoint', ENDPOINT);
    ok(text.includes('reply.example.com'), 'it should name the host');
    ok(!text.includes('/v1/ask'), 'the path is noise on a consent card');
  });

  test('demo mode promises nothing is sent', () => {
    const text = consentFor('demo', {});
    ok(/nowhere/.test(text), 'it should say the writing goes nowhere');
    const zh = consentFor('demo', {}, 'zh');
    ok(zh.includes('不会发到任何地方'), 'and the same in Chinese');
  });

  test('a malformed endpoint does not break the card', () => {
    const text = consentFor('endpoint', { aiEndpoint: 'not a url', ollamaModel: '' });
    ok(text.length > 80, 'the card must still render');
    ok(text.includes('not a url'), 'falling back to the raw value is fine; throwing is not');
  });

  test('the card is built at render time, not filled in statically', () => {
    /* Which backend answered is only known once the Claude capability has
       resolved, so a static data-i18n fill would always show the wrong one. */
    ok(!/data-i18n-html="buddha\.consent/.test(h.src),
       'the consent paragraph must not be filled from a static key');
    ok(h.src.includes("consent.querySelector('p').innerHTML = consentText()"),
       'renderBuddha should build it');
  });
}

/* ------------------------------------------------------------------ lotus */
describe('the lotus');
{
  const lotus = h.build([h.line('TIERS'), h.line('CLOSED_RATIO'),
                         h.fn('bloomPlan'), h.fn('ringsFor'), h.fn('setPetal')]);

  test('a tier is exactly as many petals as it claims', () => {
    for (const size of lotus.TIERS) {
      const total = lotus.ringsFor(size).reduce((n, r) => n + r.count, 0);
      eq(total, size, `rings for a ${size}-petal flower`);
    }
  });

  test('every ring a flower builds has a base fill rule', () => {
    /* The 32-petal rework renamed .petal.outer/.inner to .petal.r0..r3 and the
       CSS was not renamed with it, so every petal fell back to the SVG default
       of black and the flower rendered as a dark star. Nothing caught it; it
       shipped, and was only noticed in a screenshot weeks later.

       Checking that the string ".petal.rN" appears somewhere is not enough —
       it does, in the .tier-2 and .tier-3 gold overrides, which is how an
       earlier version of this test passed against the bug it was written for.
       The rule that matters is an unscoped one that sets a fill. */
    const filled = new Set();
    for (const [, selector, body] of h.src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/\bfill\s*:/.test(body)) continue;
      for (const part of selector.split(',').map((x) => x.trim())) {
        /* Only an unqualified, unscoped selector counts. ".tier-2 .petal.r0"
           is a gold override and ".mini-lotus .petal" styles the small flowers
           on the shelf — neither saves a petal in the main lotus. */
        if (part === '.petal') filled.add(0);
        const ring = part.match(/^\.petal\.r(\d+)$/);
        if (ring) filled.add(Number(ring[1]));
      }
    }
    for (const size of lotus.TIERS) {
      lotus.ringsFor(size).forEach((_, r) => {
        ok(filled.has(r) || (r > 0 && filled.has(0)) ,
           `a ${size}-petal flower builds ring r${r}, but no unscoped rule gives it a fill`);
      });
    }
    ok(filled.has(0), 'the base .petal rule must set a fill');
  });

  test('days accumulate into flowers, oldest finished first', () => {
    eq(lotus.bloomPlan(0),  { size: 16, open: 0,  done: [] },         'no days');
    eq(lotus.bloomPlan(15), { size: 16, open: 15, done: [] },         'part-way');
    eq(lotus.bloomPlan(16), { size: 16, open: 16, done: [] },         'first flower full');
    eq(lotus.bloomPlan(17), { size: 32, open: 1,  done: [16] },       'second begins');
    eq(lotus.bloomPlan(48), { size: 32, open: 32, done: [16] },       'second full');
    eq(lotus.bloomPlan(49), { size: 64, open: 1,  done: [16, 32] },   'third begins');
  });

  test('an open petal reaches its full size, a closed one does not', () => {
    const made = [];
    const petal = { angle: 45, openScale: 0.62,
                    el: { style: { setProperty() {},
                          set transform(v) { made.push(v); }, set opacity(v) {} } } };
    lotus.setPetal(petal, 1);
    ok(made[0].includes('scale(0.620)'), `fully open should be scale(0.620), got ${made[0]}`);
    lotus.setPetal(petal, 0);
    const closed = (0.62 * lotus.CLOSED_RATIO).toFixed(3);
    ok(made[1].includes(`scale(${closed})`), `closed should be scale(${closed}), got ${made[1]}`);
  });
}

/* ------------------------------------------------------------- earned days */
describe('which days count');
{
  const make = (state) => h.build([h.fn('practiceChants'), h.fn('chantCount'), h.fn('earnedDays')],
                                  { state });

  test('a day counts only when every chant has met its target', () => {
    /* Reported as "a petal is missing". Petals used to be stamped at the
       moment the last chant was logged, so a day finished in two sittings,
       or edited later, was lost for good. They are derived from the log now. */
    const app = make({
      chants: [{ id: 'a', target: 3 }, { id: 'b', target: 1 }],
      chantLog: { a: { '2026-01-01': 3, '2026-01-02': 2, '2026-01-03': 3 },
                  b: { '2026-01-01': 1, '2026-01-02': 1 } },
      completedDays: {}
    });
    eq(app.earnedDays(), ['2026-01-01'], 'only the day where both targets were met');
  });

  test('days stamped by an older version are never dropped', () => {
    const app = make({
      chants: [{ id: 'a', target: 3 }],
      chantLog: { a: {} },
      completedDays: { '2025-12-25': true }
    });
    eq(app.earnedDays(), ['2025-12-25'], 'a legacy stamp survives');
  });

  test('a dedication is not part of the daily set', () => {
    const app = make({
      chants: [{ id: 'a', target: 1 }, { id: 'd', target: 9, kind: 'dedication' }],
      chantLog: { a: { '2026-02-01': 1 }, d: {} },
      completedDays: {}
    });
    eq(app.earnedDays(), ['2026-02-01'], 'an unmet dedication must not block the day');
  });
}

/* --------------------------------------------------------------- language */
describe('both languages');
{
  const i18n = (lang) => h.build([h.obj('STR'), h.fn('t')], { lang });
  const en = i18n('en');

  test('every key the page asks for exists', () => {
    const used = new Set();
    for (const m of h.src.matchAll(/\bt\(\s*'([^']+)'/g)) used.add(m[1]);
    for (const m of h.src.matchAll(/data-i18n(?:-ph|-aria|-html)?="([^"]+)"/g)) used.add(m[1]);
    const missing = [...used].filter((k) => !(k in en.STR));
    eq(missing, [], 'keys used but never defined');
  });

  /* One string is empty on purpose. Listing it here rather than relaxing the
     rule keeps the guard on every other key. */
  const DELIBERATELY_EMPTY = {
    'journal.subtitle': 'hidden in Chinese — the epigraph above already is this line'
  };

  test('no entry is accidentally missing a translation', () => {
    const bad = Object.entries(en.STR)
      .filter(([k, v]) => !Array.isArray(v) || v.length !== 2 || !v[0] ||
                          (!v[1] && !(k in DELIBERATELY_EMPTY)))
      .map(([k]) => k);
    eq(bad, [], 'entries without both an English and a Chinese string');
  });

  test('the same key gives different text in each language', () => {
    eq(i18n('en').t('nav.journal'), 'Journal');
    ok(i18n('zh').t('nav.journal') !== 'Journal', 'Chinese should not be the English string');
  });

  test('placeholders are filled in', () => {
    ok(en.t('lotus.petals', { a: 3, b: 16 }).includes('3'), 'should substitute {a}');
    ok(!en.t('lotus.petals', { a: 3, b: 16 }).includes('{'), 'no placeholder should survive');
  });
}

/* -------------------------------------------------------------- retrieval */
describe('retrieval mechanics');
{
  const corpus = [
    { src: 'fixture', text: '清晨起来心里没有力气，什么都不想做，像是被什么堵住了，这是一种常见的障碍。' },
    { src: 'fixture', text: '与人比较的时候，心里会生出一种优越或者不如人的感觉，这种比较本身就是苦的来源。' },
    { src: 'fixture', text: '吃饭的时候专心吃饭，走路的时候专心走路，这是最基础的训练方法之一。' }
  ];
  const load = (extra) => {
    const win = { ENSO_KNOWLEDGE: corpus, ...extra };
    return h.build([h.RETRIEVAL], {
      window: win, lang: 'zh',
      ENSO_CONFIG: { ollamaUrl: '', embedModel: '', aiEndpoint: '', ollamaModel: '' },
      Promise, fetch: () => Promise.reject(new Error('offline'))
    });
  };

  test('Chinese is cut into overlapping pairs, English into words', () => {
    const r = load();
    eq(r.gramsOf('心性'), ['心性'], 'two characters make one bigram');
    eq(r.gramsOf('没有力气'), ['没有', '有力', '力气'], 'overlapping, not segmented');
    ok(r.gramsOf('the morning').includes('morning'), 'Latin words come through whole');
  });

  /* Ranking and the gate are tested apart. The shipped gate is a number
     calibrated against a hundred-odd passages; on a three-passage fixture the
     IDF scale is completely different, so asserting it here would be
     measuring the fixture. Whether the gate is set well is the job of
     tools/eval-retrieval.js, against the real corpus. */
  test('the right passage ranks first when the entry uses its words', () => {
    const hits = load().lexicalHits('今天心里没有力气，什么都不想做，被堵住了', 3, 0);
    ok(hits.length > 0, 'should have ranked something');
    ok(hits[0].text.includes('没有力气'), `wrong passage first: ${hits[0].text.slice(0, 30)}`);
  });

  test('an unrelated entry does not rank a passage first by accident', () => {
    const hits = load().lexicalHits('与人比较的时候心里生出优越感', 3, 0);
    ok(hits[0].text.includes('比较'), `wrong passage first: ${hits[0].text.slice(0, 30)}`);
  });

  test('nothing is returned for an entry too short to judge', () => {
    eq(load().lexicalHits('今天还好。', 3), [], 'a five-character entry');
  });

  test('the gate is a parameter, which is what makes it measurable', () => {
    const r = load();
    const entry = '今天心里没有力气，什么都不想做，被堵住了';
    const scored = r.lexicalHits(entry, 3, 0);
    ok(scored.length > 0, 'with the gate open, something scores');
    eq(r.lexicalHits(entry, 3, 99), [], 'with it shut, nothing passes');
  });

  test('vectors are ignored unless the index was built with them', () => {
    return load().vectorHits('任何内容', 3).then((hits) => {
      eq(hits, null, 'null means the dense path could not run, so lexical is used');
    });
  });

  test('results come back best first', () => {
    const hits = load().lexicalHits('与人比较生出优越感，这种比较是苦的来源', 3, 0);
    for (let i = 1; i < hits.length; i++) {
      ok(hits[i - 1].score >= hits[i].score, 'scores must descend');
    }
  });
}

/* ------------------------------------------------------- local generation */
describe('the local model');
{
  const o = h.build([h.OLLAMA], { ENSO_CONFIG: {}, Promise, fetch: () => Promise.reject(),
                                  TextDecoder });

  test('a reasoning model never shows its working', () => {
    eq(o.ollamaClean('<think>weighing it up</think>the reply'), 'the reply');
    eq(o.ollamaClean('<think>a</think>one<think>b</think>two'), 'onetwo');
    eq(o.ollamaClean('plain text'), 'plain text');
  });

  test('a half-written thought is held back, not shown mid-stream', () => {
    eq(o.ollamaClean('<think>still reasoning and not finished'), '',
       'an unclosed think block must hide everything after it');
  });

  test('a line of the stream yields its token', () => {
    eq(o.ollamaPiece('{"response":"好","done":false}'), '好');
    eq(o.ollamaPiece(''), '', 'blank lines are skipped');
    eq(o.ollamaPiece('{half a json object'), '', 'a split line must not throw');
  });
}

/* ------------------------------------------------------------------ done */
Promise.resolve().then(() => {
  console.log('\n' + '-'.repeat(60));
  if (failures.length) {
    console.log(`${passed} passed, ${failures.length} failed\n`);
    for (const f of failures) console.log(`  ${f.group} / ${f.name}\n    ${f.message}`);
    process.exit(1);
  }
  console.log(`${passed} passed`);
});
