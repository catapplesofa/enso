/*
 * Lifts pieces out of index.html and makes them callable.
 *
 * The app is one file with no build step and no exports, which is the point of
 * it — but it leaves nothing to require(). Rather than keep a second copy of
 * the logic in a test file, where the two would quietly disagree within a
 * month, each function is cut out of the page by name and evaluated with
 * whatever globals it needs stubbed. What the tests exercise is therefore the
 * code that ships, and a function that is renamed or deleted fails loudly here
 * instead of passing against a stale duplicate.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const INDEX = path.join(path.dirname(__dirname), 'index.html');
const src = fs.readFileSync(INDEX, 'utf8');

/* Every top-level declaration inside the page's IIFE sits at two spaces, so a
   line of exactly "  }" closes one. Nested blocks are indented further. */
function declaration(name, open, close) {
  const start = src.indexOf('\n' + open);
  if (start < 0) throw new Error(`index.html no longer declares ${name}`);
  const end = src.indexOf('\n' + close, start);
  if (end < 0) throw new Error(`could not find the end of ${name}`);
  return src.slice(start + 1, end + 1 + close.length);
}

const fn = (name) => declaration(name, `  function ${name}(`, '  }');
const obj = (name) => declaration(name, `  var ${name} = {`, '  };');

function line(name) {
  const m = src.match(new RegExp(`^  var ${name} = .*?;`, 'm'));
  if (!m) throw new Error(`index.html no longer declares var ${name}`);
  return m[0];
}

/* The retrieval code is taken as a block, the way tools/eval-retrieval.js
   takes it, so both read the same region. */
function region(openMark, closeMark) {
  const a = src.indexOf(openMark), b = src.indexOf(closeMark);
  if (a < 0 || b < 0 || b < a) throw new Error('could not slice ' + openMark.trim());
  return src.slice(a, b);
}

const RETRIEVAL = region(
  '  /* ---------- retrieval over your own notes ----------',
  '  /* ---------- the prompt ----------');

const OLLAMA = region(
  '  /* Ollama serves a model from this machine',
  '  function connectAI() {');

/* Build a module from chosen pieces, with globals supplied by the caller. */
function build(pieces, globals = {}) {
  const exported = new Set();
  for (const piece of pieces) {
    for (const m of piece.matchAll(/^  function ([A-Za-z0-9_$]+)\s*\(/gm)) exported.add(m[1]);
    for (const m of piece.matchAll(/^  var ([A-Za-z0-9_$]+) =/gm)) exported.add(m[1]);
  }
  const names = Object.keys(globals);
  const body = pieces.join('\n\n') + `\nreturn { ${[...exported].join(', ')} };`;
  return new Function(...names, body)(...names.map((n) => globals[n]));
}

module.exports = { src, fn, obj, line, region, build, RETRIEVAL, OLLAMA, INDEX };
