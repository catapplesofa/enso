# Ensō

[![CI](https://github.com/catapplesofa/enso/actions/workflows/ci.yml/badge.svg)](https://github.com/catapplesofa/enso/actions/workflows/ci.yml)

**[Open it →](https://catapplesofa.github.io/enso/)**  Everything works; the
reply runs in demo mode, since the model and the author's study material are
not part of a public page.

![Sixteen days of practice, one petal at a time](docs/demo.gif)

A daily practice tracker and reflection journal, built for one person's Buddhist
practice and then made general enough to hand to someone else.

Two things are tracked, and they are tracked differently on purpose. Chanting
earns a lotus petal for each day the day's goals are met — sixteen petals for the
first flower, thirty-two for the second, sixty-four from the third on, finished
flowers kept on a shelf below. Reflection stills a lake: the waves flatten as the
journal fills, and a lotus mirrored on the surface, torn into ribbons while the
water is rough, reassembles as it settles.

Copying sutras earns nothing. It is only counted, because a practice with no
goal cannot be broken.

**One HTML file. No build step, no framework, no runtime dependencies.** The only
thing it ever fetches is a webfont; everything else — the lotus, the lake, the
ruled paper, all of the state — is in the file. Open it from a disk and it works.

---

## Running it

Open `index.html`. That is the whole procedure.

To serve it instead:

```bash
python3 -m http.server 8000
```

## Tests

```bash
node tests/run.js
```

No framework, nothing to install — the same stance as the app. The tests do not
keep their own copy of the logic: each function is cut out of `index.html` by
name and run, so a rename fails loudly here instead of passing against a stale
duplicate.

Every test guards something that has actually broken at least once — petals
that stopped accumulating from the log, a flower that rendered black after a
CSS class was renamed, a reasoning model leaking its `<think>` block onto the
page. The suite was checked by reintroducing each of those bugs and confirming
it went red; the first version of the black-petal test did **not** catch its own
bug, because it searched for a string that still appeared elsewhere in the file.

---

## The AI reply

Writing a journal entry and pressing *I have finished for today* sends that page
to a model, which replies in 150–200 words — naming the specific growth in what
was written rather than offering advice.

Four backends, tried in order:

| | When it is used | What it costs | Where the journal goes |
|---|---|---|---|
| **Your own endpoint** | `aiEndpoint` is set | whatever your provider charges | your server |
| **Ollama** | `ollamaModel` is set | nothing | nowhere — it stays on the machine |
| **Claude artifact capability** | the page is running as a Claude artifact | the viewer's own account | Anthropic |
| **Bundled samples** | none of the above | nothing | nowhere |

So a visitor who clones this repo, or opens the page above, still sees what the
feature produces. Nothing is sent anywhere.

A sample reply printed under somebody's own journal page reads as the app having
misunderstood them — it talks about tiredness and resentment to a person who
wrote about cooking dinner, and no label above it undoes that impression. So
each bundled sample is stored together with the entry it was written for, and
demo mode shows both: an example that carries its own question cannot be
mistaken for an answer to yours.

Configuration goes in `config.local.js`, which is gitignored:

```bash
cp config.local.js.example config.local.js
```

To wire a hosted model, stand up a function that accepts `POST {prompt}` and
returns `{reply}`, keep the key on the server, and rate-limit per caller. Never
put the key in the page.

To run the model locally instead, pull one and point at it:

```bash
ollama pull qwen3:8b
```

Set `ollamaModel: 'qwen3:8b'`. Ollama rejects cross-origin requests by default,
including from a page opened straight off a disk, so start it with this page's
origin allowed:

```bash
OLLAMA_ORIGINS='*' ollama serve
```

This is the only configuration in which the reply is as private as the rest of
the app.

Measured with `qwen3:4b` on an M1 with 8 GB: a 1,500-character prompt takes
about **130 seconds** to answer, streaming throughout. That is slow enough to
matter for something you do once a day, and it is the real cost of keeping the
journal on the device. Reasoning models wrap their scratch work in `<think>`
tags; it is stripped as it streams, so none of it reaches the screen.

Replies from a 4B model are plainer than from a frontier one. Retrieval is what
closes most of that gap, because it supplies the vocabulary the small model does
not have.

### Replacing the prompt

The prompt that ships here is deliberately generic. Mine is not — it works
through a particular teacher's framework, and that material is not mine to
publish, so it lives in `prompt.local.js`, which is gitignored.

```bash
cp prompt.local.js.example prompt.local.js
```

Write your own framework into it. `index.html` picks it up when the file is
present and falls back to the built-in prompt when it is not.

### Retrieval over your own notes

A reply is better when it reasons in the terms you actually study, so the page
searches your own material and hands the model the passages closest to the
entry. The pipeline is five pieces, all of them in this repo:

```
.docx ──► tools/build-knowledge.py ──► knowledge.local.js ──► index.html
          unzip + strip XML              passages (+vectors)     retrieve
          chunk 120–420 chars                                    gate
                                                                 assemble prompt
                                                                      │
                                      endpoint │ Ollama │ Claude ◄────┘
```

Ingestion is stdlib only — a `.docx` is a zip of XML, so nothing is installed
to read one. Chunking cuts on paragraph boundaries where the size allows and on
sentence ends when a paragraph runs long, aiming at passages big enough to
stand alone and small enough to be about one thing.

```bash
python3 tools/build-knowledge.py "Course One=notes.docx"
```

`knowledge.local.js` is gitignored, so study material stays on your machine. The
search runs in the page; nothing is uploaded.

**Two retrievers.** Lexical is BM25 over character bigrams, so Chinese needs no
segmenter, nothing is downloaded, and a hundred-odd passages are searched in
well under a millisecond. Dense is `bge-m3` through Ollama, vectors precomputed
at build time and the entry embedded at reply time:

```bash
ollama pull bge-m3
python3 tools/build-knowledge.py --embed bge-m3 "Course One=notes.docx"
```

Name the same model as `embedModel` in `config.local.js`. The page falls back to
lexical whenever the vectors are missing, the model does not match, or the call
fails.

**A gate, not just a ranking.** A retriever that returns its three best guesses
for every entry scores well on rank metrics and makes the replies worse, because
the model has been told to use what it is given and will oblige. So a passage is
only sent when the match clears a floor; below it the prompt goes out exactly as
it would have.

### What retrieval actually does

Guessing at thresholds is how you end up with a number that looks tuned and is
not. There is a labelled set of thirteen journal entries in `eval/queries.json`
and a harness that runs them:

```bash
node tools/eval-retrieval.js --verbose
```

It does not reimplement anything. The retrieval code is lifted out of
`index.html` at run time and executed as-is, so what is measured is what ships.
`--scores` disables the gate and prints every raw score, which is how the
threshold was chosen; `--min-recall N` turns it into a regression guard.

The entries fall into three groups, and the harness keeps them apart because
they fail for different reasons:

| | what it is | lexical | dense (`bge-m3`) |
|---|---|---|---|
| **vocabulary** | the entry uses the material's own terms | 3/5 | **5/5** |
| **paraphrase** | the material covers it, in everyday words | 0/5 | **5/5** |
| **off-topic** | the material has nothing to say | 3/3 quiet | **3/3 quiet** |

Two of the paraphrase entries are written in English against an entirely Chinese
corpus, and the dense retriever finds the right passage for both. Nothing in the
pipeline was built for that; it falls out of a multilingual embedding model.

Only one of those rows is a failure condition. Never handing the model an
irrelevant passage is the invariant; finding more of them is a metric. Failing
the build on recall would only invite moving the threshold until the number
improved — and on this data that means tuning it into a 0.005 gap above the
nearest false positive, which is not a retriever, it is a fitted constant.

The interesting result is the middle row. An entry that narrates a row with
your mother shares almost no characters with a passage about how irritation
arises, even though that passage is exactly the one you want. Worse, in a
corpus this small a meaningless fragment is *rare*, so IDF rates it precious
and drags in something unrelated. Lexical search cannot reach these, and the
honest behaviour is silence.

That row is the entire argument for the dense path, and 0/5 against 5/5 is
what 1.2 GB on disk buys.

The gates were set the same way, from the measurement rather than from taste,
and the two cases came out very differently. Lexically there is no threshold
that admits every vocabulary match and still rejects everything off-topic: the
bands overlap, and the best available separation is a 0.005 gap above a single
false positive, so the gate stays conservative and the two it cannot reach stay
unreached. With vectors there is a real gap — everything worth sending scored
0.544 or better, nothing off-topic got above 0.509 — so the gate sits in the
middle of it at 0.53.

That number belongs to `bge-m3`, not to the method. Another embedding model
puts its similarities on a different scale, so recalibrate with `--scores`
before trusting it.

Costs, on an M1 with 8 GB: lexical search is under a millisecond; a dense query
is ~260 ms, nearly all of it the embedding call; building the index over 104
passages takes 27 seconds and produces a 1.1 MB file.

---


## Bilingual

English and 中文, switched from the top right, remembered per device, detected
from the browser on first open. The switch covers more than labels: dates and
the calendar's weekday row change locale, the typeface changes (PingFang for the
interface, Songti for scripture, Kaiti on the ruled paper), and the model is
given a separate prompt per language rather than a translated one.

---

## Privacy

Everything is written to `localStorage`. There are no accounts, no analytics, and
no telemetry. The only bytes that ever leave the device are the journal page you
explicitly send for a reply, and only if you have turned that on — it is off
until you are told what it does and choose it.

A journal touching religious practice is sensitive material. The design takes the
position that the safest way to hold it is not to receive it.

---

## Notes on the build

Some things that were more interesting than they look:

**The ruled paper.** A textarea's background does not scroll with its text, so
ruled lines drawn on it drift away from the writing immediately. The line height
is pinned to an exact 34px and the background is offset by the scroll position on
every scroll event, which keeps every line of writing sitting on a rule.

**The lotus** is generated, not drawn — rings of a single bezier petal placed by
angle and scale, so a sixteen-petal and a sixty-four-petal flower come from the
same twelve lines of code, and each petal can be opened independently by its own
transform.

**The lake** is a canvas with layered sine waves whose amplitude, wavelength and
count are functions of how settled the water is. The reflection is a lotus
rendered once to an offscreen canvas and then redrawn scanline by scanline, each
row displaced horizontally — the way water actually breaks an image.

**The icons** were generated by a small pure-Python PNG encoder, because the
machine this was built on had no image library.

**The reply used to be formulaic**, and fixing that was mostly deleting: it had
been given four mandatory beats, one of which was the same reassurance every
single day. A fixed purpose is not a formula; a fixed shape is.

---

## Licence

MIT, for the code. The sutra texts are ancient and in the public domain; the
pinyin for the 大悲咒 was transcribed from a copy published by buddhagate.org.
