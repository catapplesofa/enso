#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cut your own study material into knowledge.local.js, which index.html
retrieves from when it writes a reply.

    python3 tools/build-knowledge.py notes.docx
    python3 tools/build-knowledge.py "Course One=one.docx" "Course Two=two.docx"

The label before the = is what the model sees as the source of a passage; left
out, the file name is used. Only .docx is read — a .docx is a zip of XML, so
this needs nothing installed.

Vectors are optional and make retrieval markedly better on entries written in
everyday language rather than in the material's own vocabulary:

    ollama pull bge-m3
    python3 tools/build-knowledge.py --embed bge-m3 notes.docx

Then set embedModel to the same model in config.local.js. Without them the page
falls back to lexical search, which needs nothing at all.

The output is gitignored. Nothing here uploads anything: --embed talks only to
Ollama on this machine.
"""
import argparse
import io
import json
import os
import re
import sys
import zipfile

MIN_CHUNK = 120          # merge paragraphs shorter than this into the next
MAX_CHUNK = 420          # and split anything longer on sentence ends
DROP_BELOW = 40          # a fragment this short carries no context
EMBED_BATCH = 16


def paragraphs(path):
    """Text of each <w:p> in a .docx, in order."""
    with zipfile.ZipFile(path) as z:
        xml = z.read('word/document.xml').decode('utf-8')
    for para in re.findall(r'<w:p[ >].*?</w:p>', xml, re.S):
        runs = re.findall(r'<w:t[^>]*>(.*?)</w:t>', para, re.S)
        text = re.sub(r'<[^>]+>', '', ''.join(runs)).strip()
        text = (text.replace('&amp;', '&').replace('&lt;', '<')
                    .replace('&gt;', '>').replace('&quot;', '"'))
        if text:
            yield text


def chunk(paras):
    """Passages of roughly MIN_CHUNK..MAX_CHUNK characters.

    Retrieval wants pieces big enough to stand on their own and small enough
    that most of what comes back is on the subject. Paragraph boundaries are
    the best cut available, so they are kept wherever the size allows.
    """
    out, buf = [], ''
    for para in paras:
        if len(para) > MAX_CHUNK:
            if buf:
                out.append(buf)
                buf = ''
            cur = ''
            for sentence in re.split(r'(?<=[。！？])', para):
                if cur and len(cur) + len(sentence) > MAX_CHUNK:
                    out.append(cur)
                    cur = ''
                cur += sentence
            if cur:
                out.append(cur)
            continue
        if buf and len(buf) + len(para) > MAX_CHUNK and len(buf) >= MIN_CHUNK:
            out.append(buf)
            buf = ''
        buf = (buf + ' ' + para).strip() if buf else para
    if buf:
        out.append(buf)
    return [c for c in out if len(c) >= DROP_BELOW]


def embed(texts, model, base):
    """Ollama embeddings, unit-normalised so the page can rank by dot product."""
    import urllib.request

    url = base.rstrip('/') + '/api/embed'
    vectors = []
    for start in range(0, len(texts), EMBED_BATCH):
        batch = texts[start:start + EMBED_BATCH]
        body = json.dumps({'model': model, 'input': batch}).encode('utf-8')
        req = urllib.request.Request(
            url, data=body, headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                data = json.loads(r.read().decode('utf-8'))
        except Exception as exc:                      # noqa: BLE001
            sys.exit('embedding failed at passage %d: %s\n'
                     'Is `ollama serve` running, and has `ollama pull %s` finished?'
                     % (start, exc, model))
        got = data.get('embeddings') or []
        if len(got) != len(batch):
            sys.exit('asked for %d embeddings, got %d' % (len(batch), len(got)))
        for vec in got:
            mag = sum(x * x for x in vec) ** 0.5 or 1.0
            vectors.append([round(x / mag, 5) for x in vec])
        sys.stderr.write('\r  embedded %d/%d' % (len(vectors), len(texts)))
        sys.stderr.flush()
    sys.stderr.write('\n')
    return vectors


def main():
    ap = argparse.ArgumentParser(
        description='Build knowledge.local.js from .docx study material.')
    ap.add_argument('sources', nargs='+', metavar='[LABEL=]FILE.docx')
    ap.add_argument('--out', default=None,
                    help='output path (default: knowledge.local.js beside index.html)')
    ap.add_argument('--embed', metavar='MODEL', default=None,
                    help='also store a vector per passage, via this Ollama model')
    ap.add_argument('--ollama', default='http://localhost:11434',
                    help='where Ollama is listening')
    args = ap.parse_args()

    out = args.out or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        'knowledge.local.js')

    passages = []
    for source in args.sources:
        label, _, path = source.rpartition('=')
        path = os.path.expanduser(path)
        if not label:
            label = re.sub(r'\.docx$', '', os.path.basename(path), flags=re.I)
        if not os.path.exists(path):
            sys.exit('no such file: %s' % path)
        if not path.lower().endswith('.docx'):
            sys.exit('only .docx is read, so this one cannot be: %s' % path)

        pieces = chunk(paragraphs(path))
        if not pieces:
            print('  %s: no text found — is it a scan rather than a document?' % label)
            continue
        for text in pieces:
            passages.append({'src': label, 'text': text})
        print('  %-24s %4d passages  %7d characters'
              % (label, len(pieces), sum(len(p) for p in pieces)))

    if not passages:
        sys.exit('nothing to index')

    meta = ''
    if args.embed:
        vectors = embed([p['text'] for p in passages], args.embed, args.ollama)
        for passage, vec in zip(passages, vectors):
            passage['vec'] = vec
        meta = ('window.ENSO_KNOWLEDGE_EMBED = %s;\n'
                % json.dumps({'model': args.embed, 'dim': len(vectors[0])},
                             ensure_ascii=False))

    body = json.dumps(passages, ensure_ascii=False, indent=0,
                      separators=(',', ':'))
    with io.open(out, 'w', encoding='utf-8') as fh:
        fh.write(
            "// knowledge.local.js — passages from your own study material.\n"
            "// Generated by tools/build-knowledge.py. Not in version control,\n"
            "// and never sent anywhere: index.html searches it on the device.\n"
            + meta
            + "window.ENSO_KNOWLEDGE = " + body + ";\n")

    size = os.path.getsize(out) / 1024.0
    print('\n%s\n  %d passages, %.0f KB%s'
          % (out, len(passages), size,
             ', with vectors' if args.embed else ', lexical search only'))
    if not args.embed:
        print('  Add --embed bge-m3 (after `ollama pull bge-m3`) for better matching\n'
              '  on entries that do not reuse the material’s own wording.')


if __name__ == '__main__':
    main()
