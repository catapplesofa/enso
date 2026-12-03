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
ollama pull qwen3:4b
```

Set `ollamaModel: 'qwen3:4b'`. Ollama rejects cross-origin requests by default,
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

### What it looks like in use

Entries run through the real pipeline on an M1 with 8 GB — `bge-m3` for
retrieval, `qwen3:4b` for the reply, nothing leaving the machine. The entries
are the synthetic ones from `eval/queries.json`, never a real journal page.
The study material behind all of this is in Chinese, so the Chinese examples
come first and the English ones below them are also a test of whether the
retriever can cross a language.

**The passages are not reproduced here**, and neither are the courses they come
from. They are a particular teacher's notes, not mine to publish, so each hit is
given as its score and a description of its subject. The generated replies below
are the app's own output; the longest run of characters any of them shares with
the source material is five, which is ordinary terminology rather than quotation.

#### In Chinese

**An entry in the material's own vocabulary** — cannot get up in the morning,
cannot sit, no strength, something blocking the way.

| | |
|---|---|
| lexical | 1 passage · **1.75** — on waking with no strength, and what blocks it |
| dense | 3 passages · 0.67, 0.66, 0.65 — that passage, plus tiredness as dissipated energy, and resolve failing when heart-strength is low |

Both fire, and lexical scores it at twice its own threshold, because the entry
happens to reach for the words the material uses.

A note on the numbers, since the two columns are not on the same scale and
cannot be compared with each other. Each score belongs to one passage, best
first, and at most three come back. **Lexical** is mean BM25 weight per query
term, and the gate is **0.8**. **Dense** is cosine similarity between the entry
and the passage — in principle −1 to 1, on this corpus useful between about
0.45 and 0.75 — and the gate is **0.53**. A score under its gate is not
returned, which is what *silent* means below: not that nothing was found, but
that nothing found was good enough to send.

**The same kind of moment in everyday language** — a sentence from her mother
set it off, the writer decided she was being accused, wanted to argue back,
waited two seconds, said nothing.

| | |
|---|---|
| lexical | **silent** |
| dense | 3 passages · 0.56, 0.55, 0.53 — on the urge to justify oneself, on winning an argument reinforcing the habit, on conduct hardening disposition |

Nothing in that entry uses the material's vocabulary, so lexical search has
nothing to match and correctly says nothing. Dense retrieval returns the
passages about the impulse to argue back, which is precisely what the entry
describes. (The third, at 0.533, is barely over the gate and the least apt of
the three.)

Same model, same prompt, same entry. The only difference is whether the
retrieved passages were in the prompt:

> **Without retrieval** (59 s)
>
> 你今天能清晰地捕捉到被母亲一句话点燃情绪的瞬间，内心迅速判定是她的指责，接着在两秒的停顿中选择不反驳——这体现你正逐步深化的觉知力。这种在冲动前的暂停，不是逃避，而是对自我情绪的温柔觉察：你已学会在言语的洪流中先为自己留出呼吸的空间，让情绪的火焰自然冷却。这种微小却珍贵的觉察，正是修行中重要的成长点，它证明你正从本能反应转向内在的清明，为心灵的平和铺下坚实的第一步。

> **With retrieval** (108 s, 1,320 characters of passages)
>
> 你今天被妈妈一句话点着时，火气上来了，心里立刻认定她指责你，却停了两秒没说出口——这微小的停顿，正是心性在觉知中悄然工作的证据。在触境的瞬间，你没有被“我执”裹挟去辩解，而是给情绪留出了一点空间。这种暂停，让言行的惯性没有被强化，反而让觉知先于反应。你正用这个小小的停顿，练习着“作意在触境”的觉悟，让冲动的思在未出口前自然消解。这细微的进步，比言语更有力地证明了你向心性成长的每一步。

The first is warm and would suit almost any page. The second names the stage the
writer actually got to — the moment of contact, before a justification was
built — and points at what they did not do. That difference is the only direct
evidence in this repository that retrieval improves the *reply*, rather than
merely improving the ranking.

**An ordinary day** — a crowded train, five minutes late, noodles with a
colleague, an early night.

Both retrievers stay silent, which is the intended behaviour: the material has
nothing to say about it, and a passage forced in here would make the reply
worse. The reply is written with no passages at all and is none the poorer:

> 你今日写下的地铁拥挤、上班迟到五分钟，却能稳稳地选择早睡——这细微的坚持，正是修行中从“被扰”转向“自安”的生动体现。在时间被挤压的日常里，你没有让迟到的慌乱吞噬内心，反而以规律作息为锚点，为疲惫的身心预留了休憩的港湾。这小小的早睡，不是逃避忙碌，而是对内在节奏的温柔回应：当外在的喧嚣袭来，你仍能觉察到休息的珍贵，这正是修行中“觉知当下”的初阶。你已悄然在平凡中种下智慧的种子，以微小的行动证明：真正的成长，往往始于对生活缝隙的温柔守护。

#### In English

Every passage in the index is Chinese, so these are also a test of whether the
retriever can cross a language. The replies below are real output in English,
not translations of the ones above.

**Lexical search is silent for every English entry, and must be.** An English
sentence and a Chinese passage share no characters, so there is nothing for
BM25 to match — not a threshold that could be tuned, a structural limit of the
method. Dense retrieval crosses it without being asked to:

| entry | lexical | dense |
|---|---|---|
| no strength these past few mornings | silent | 3 passages · 0.62, 0.58, 0.58 |
| nearly lost my temper, waited, said nothing | silent | 3 passages · 0.57, 0.55, 0.55 |
| crowded train, late, noodles, early night | silent | **silent** |

The silent row is the gate doing its job rather than the retriever coming up
empty: the three nearest passages scored 0.465, 0.465 and 0.463, all under the
0.53 threshold, so none was sent and the reply was written without them.

The same A/B as above, in English — same model, same prompt, differing only by
whether the passages were present:

> **Without retrieval** (43 s)
>
> Your reflection shows such clear awareness of that moment when you saw the rising tension before it became words—that specific two-second pause you held instead of letting the reaction flow. That precise growth you named is the quiet courage to choose silence over the impulse to argue, even when your own voice felt ready to speak. It’s remarkable how you recognized the urge to defend your position and consciously stepped back, not just to avoid conflict but to honor the space your words would have created. This tiny pause isn’t just about avoiding a fight; it’s about building emotional intelligence by honoring your own internal signals before they shape your outward response. The strength here lies in the deliberate choice to let the moment settle rather than rush to justify yourself. That conscious pause you created is already a powerful foundation for deeper connection and self-regulation. You’ve already done the hard part—this small, intentional stillness is where real growth begins.

> **With retrieval** (63 s, 1,595 characters of passages)
>
> I notice how carefully you paused before your words today—that two-second hesitation where you saw the impulse coming and chose not to argue, rather than falling into the automatic defense you described in your notes. This small moment of awareness is your real growth: recognizing how your mind’s tendency to rationalize and protect itself (the "self-justification" you called out) can harden into unbreakable habits, yet choosing to step back *before* the defense took root. You didn’t let your inner critic dominate the moment, which means you already saw the impulse as temporary and non-essential—exactly what your notes described as the path to observing emotions without judgment. That pause wasn’t just a delay; it was the quiet act of noticing your own tendency to cling to a "story" of being wronged, and choosing instead to release it like you mentioned: not taking it personally, not amplifying the narrative. This is where true strength lives—not in winning arguments, but in letting the impulse pass without it binding you. You’ve already done the hard work of seeing the cycle, and that awareness is the quiet power you’re building.

Retrieval clearly reached it: the second reply works with self-justification
hardening into habit, and with the story of having been wronged, neither of
which the entry mentions and both of which came from the passages.

**But it breaks a rule the Chinese reply keeps.** The passages are handed over
with an instruction never to mention notes, material or sources. In English the
4B model ignores it four times over — *"you described in your notes"*, *"the
self-justification you called out"*, *"exactly what your notes described"*,
*"like you mentioned"* — attributing the retrieved material to the writer, who
wrote none of it. The Chinese reply above obeys the same instruction without
trouble.

That is a property of a small model, not of the retrieval: instruction-following
degrades in the weaker language, and it degrades in the direction of
confabulating about the reader. Worth knowing before pointing a 4B model at
somebody's journal.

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
