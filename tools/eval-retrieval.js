#!/usr/bin/env node
/*
 * Measure what retrieval actually does, against eval/queries.json.
 *
 *   node tools/eval-retrieval.js                  # lexical, the zero-setup path
 *   node tools/eval-retrieval.js --embed bge-m3   # vectors, needs Ollama
 *   node tools/eval-retrieval.js --verbose        # show what came back
 *
 * The retrieval code is not reimplemented here. It is lifted out of index.html
 * at run time and executed as-is, so the thing measured is the thing shipped
 * and the two cannot drift apart.
 *
 * What is being measured is mostly a gate. A retriever that returns its three
 * best guesses for every entry scores well on rank metrics and makes the replies
 * worse, because the model is told to use what it is given. So the question
 * here is not only "is the right passage near the top" but "did it stay quiet
 * when it had nothing" — and the two kinds of silence are not the same:
 *
 *   off-topic   the material has nothing to say. Silence is correct, always.
 *   paraphrase  the material covers it, in other words. Lexical search cannot
 *               see it and silence is the honest answer; vectors should find
 *               it, and every one recovered is the vector path earning its GB.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const VERBOSE = args.includes('--verbose');
const SCORES = args.includes('--scores');   // ignore the gate, print raw scores
const MIN_RECALL = parseInt(opt('--min-recall', '-1'), 10);
const EMBED = opt('--embed', '');
const OLLAMA = opt('--ollama', 'http://localhost:11434');
const KNOWLEDGE = path.resolve(ROOT, opt('--knowledge', 'knowledge.local.js'));
const QUERIES = path.resolve(ROOT, opt('--queries', 'eval/queries.json'));

function die(msg) { console.error(msg); process.exit(2); }

if (!fs.existsSync(KNOWLEDGE)) {
  die(`No index at ${KNOWLEDGE}\nBuild one:  python3 tools/build-knowledge.py "Label=notes.docx"`);
}

/* ---- load the shipped retriever ------------------------------------- */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const OPEN = '  /* ---------- retrieval over your own notes ----------';
const CLOSE = '  /* ---------- the prompt ----------';
const from = html.indexOf(OPEN), to = html.indexOf(CLOSE);
if (from < 0 || to < 0 || to < from) die('Could not find the retrieval block in index.html');

global.window = {};
new Function('window', fs.readFileSync(KNOWLEDGE, 'utf8'))(global.window);

const CONFIG = { ollamaUrl: OLLAMA, embedModel: EMBED, aiEndpoint: '', ollamaModel: '' };
const retriever = (lang) => new Function(
  'window', 'lang', 'ENSO_CONFIG', 'Promise', 'fetch',
  html.slice(from, to) + '\nreturn { lexicalHits, vectorHits, kbIndex, KB_K: KB_K };'
)(global.window, lang, CONFIG, Promise, globalThis.fetch);

const kb = retriever('zh').kbIndex();
const spec = JSON.parse(fs.readFileSync(QUERIES, 'utf8'));

console.log('index      %d passages from %s', kb.docs.length, path.basename(KNOWLEDGE));
console.log('retriever  %s', EMBED
  ? `vectors via ${EMBED}`
  : 'lexical (BM25 over character bigrams)');
if (EMBED && !kb.vectors) {
  die('\nThis index has no vectors. Rebuild it:\n'
    + `  python3 tools/build-knowledge.py --embed ${EMBED} "Label=notes.docx"`);
}
console.log('');

/* ---- run ------------------------------------------------------------- */
(async () => {
  const rows = [];
  for (const q of spec.queries) {
    const r = retriever(q.lang || 'zh');
    let hits;
    if (EMBED) {
      hits = await r.vectorHits(q.text, r.KB_K);
      if (hits === null) die('The vector path refused to run — does embedModel match the index?');
    } else {
      hits = r.lexicalHits(q.text, r.KB_K, SCORES ? 0 : undefined);
    }
    const fired = hits.length > 0;
    const want = q.expect === 'hit';
    const paraphrase = q.why === 'paraphrase';
    /* A paraphrase entry is labelled 'reject' because that is the honest
       answer for lexical search. When the dense retriever finds it, that is
       the whole point of the dense retriever, not a failure. */
    rows.push({ q, hits, fired, want, paraphrase,
                mark: (fired === want) ? '  ' : (paraphrase && fired ? '+ ' : '! ') });
  }

  const pad = (s, n) => String(s).padEnd(n);
  if (SCORES) console.log('(--scores: gate disabled, every query shows its best match)\n');
  console.log(pad('id', 12) + pad('expect', 9) + pad('fired', 7) + pad('top score', 11) + 'topic');
  console.log('-'.repeat(78));
  /*  '!' a problem   '+' a paraphrase the dense retriever recovered  */
  for (const r of rows) {
    console.log(
      r.mark + pad(r.q.id, 10) + pad(r.q.expect, 9) +
      pad(r.fired ? 'yes' : 'no', 7) +
      pad(r.hits.length ? r.hits[0].score.toFixed(2) : '–', 11) +
      (r.q.topic || ''));
    if (VERBOSE && r.hits.length) {
      for (const h of r.hits) {
        console.log('      %s %s  %s', h.score.toFixed(2), '[' + h.src + ']',
          h.text.slice(0, 68).replace(/\s+/g, ' '));
      }
    }
  }

  /* ---- score ----------------------------------------------------------- */
  const hitRows = rows.filter(r => r.want);
  const offTopic = rows.filter(r => !r.want && r.q.why === 'off-topic');
  const paraphrase = rows.filter(r => !r.want && r.q.why === 'paraphrase');

  const recall = hitRows.filter(r => r.fired).length;
  const falseFire = offTopic.filter(r => r.fired).length;
  const recovered = paraphrase.filter(r => r.fired).length;

  console.log('\n' + '-'.repeat(78));
  console.log("('+' marks a paraphrase the retriever recovered; '!' marks a problem)");
  console.log('vocabulary matches  %d/%d fired        (should all fire)',
    recall, hitRows.length);
  console.log('off-topic           %d/%d stayed quiet (must all stay quiet)',
    offTopic.length - falseFire, offTopic.length);
  console.log('paraphrased         %d/%d found        (%s)',
    recovered, paraphrase.length,
    EMBED ? 'what the vectors are for'
          : 'lexical cannot reach these — run with --embed');

  /* The invariant and the metric are different things, and only one of them
     is a failure. Never handing the model an irrelevant passage is the
     invariant: the reply is worse for it, every time. How many it finds is a
     metric to push up, and a retriever that finds fewer than it could is
     merely not finished. Failing the run on recall would only invite someone
     to move the threshold until the number looked better, which on this data
     means tuning it into the 0.005 gap above the nearest false positive. */
  const failures = [];
  if (falseFire) {
    failures.push(`${falseFire} off-topic ${falseFire === 1 ? 'entry' : 'entries'} pulled a passage — the gate is too loose`);
  }
  if (MIN_RECALL >= 0 && recall < MIN_RECALL) {
    failures.push(`recall fell to ${recall}, below the ${MIN_RECALL} this was passing at`);
  }

  if (SCORES) { console.log('\n(--scores run: pass/fail not meaningful)'); return; }
  if (failures.length) {
    console.log('\nFAIL: ' + failures.join('; '));
    process.exit(1);
  }
  console.log('\nPASS');
})().catch(e => die('\n' + (e && e.stack || e)));
