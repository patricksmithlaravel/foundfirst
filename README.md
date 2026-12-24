<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner-light.svg" alt="FoundFirst: ask your documents. Your computer searches, then the model answers." width="100%">
</picture>

[![Tests](https://github.com/patricksmithlaravel/foundfirst/actions/workflows/test.yml/badge.svg)](https://github.com/patricksmithlaravel/foundfirst/actions/workflows/test.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-1d2433)](LICENSE)
[![Node 22 or newer](https://img.shields.io/badge/node-22%2B-1d2433)](package.json)

[Install](#install) · [Use](#use) · [How it works](#how-it-works) · [Results](#results) · [Limits](#limits)

</div>

FoundFirst answers questions about a folder of documents. It searches the files on your computer, then sends the model your question with the best passages. There is no index to build, so you can change a file and ask again.

An agent that opens the files itself usually needs three or four model calls for an answer. FoundFirst usually needs about two, so it costs less and answers sooner. It is also slightly less accurate: see the [results](#results).

![A terminal. The question is why the crane was out of use in May and what fixed it. The answer draws on two files and names both.](assets/example.svg)

## Install

You need Node.js 22 or newer, and either a [Claude Code](https://claude.com/claude-code) login on your computer or an `ANTHROPIC_API_KEY`. Each question uses your Claude plan or API credit.

```bash
git clone https://github.com/patricksmithlaravel/foundfirst.git
cd foundfirst
npm install
npm link
```

Try it on the four example files. One of them changes a price that another one gives:

```bash
foundfirst "What does a night cost for a visiting boat in July?" --dir examples/harbour
```

## Use

FoundFirst reads the Markdown and text files (`.md`, `.markdown`, `.txt`) in the current folder and its subfolders. It leaves out hidden files, symbolic links and `node_modules`. Convert PDF and Word files to text first.

| Option | What it does |
|---|---|
| `-d`, `--dir <folder>` | Reads another folder |
| `-m`, `--model <id>` | Uses another Claude model. The default is `FOUNDFIRST_MODEL`, or `claude-sonnet-5-6` |
| `-q`, `--quiet` | Prints only the answer |

You can also call it from code:

```ts
import { ask } from "foundfirst";

const answer = await ask("How long do we keep lost property?", "./documents");
```

`ask` takes an array of `{ file, text }` in place of a folder. Pass a function as `model` to use a model from another provider. I have only tested Claude models.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-dark.svg">
  <img src="assets/how-it-works-light.svg" alt="Your computer finds the best passages in your folder and sends them to the model with the question. The model can ask for more, up to four times. The answer names the files it used." width="100%">
</picture>

1. FoundFirst reads every document. If they come to 40,000 characters or less together, it sends them whole and skips the search.
2. It takes the telling words and names from your question, ranks passages by word overlap (BM25), and collects the lines that contain those words.
3. If many documents share a layout or hold similar tables, it puts their facts in one table. Code then does the filtering, counting and adding up.
4. It sends the question and what it found to the model, at low effort and without tools.
5. The model answers, or replies with a search, a table query or the documents it wants to read. Your computer runs that and asks again.

Two checks run on the answer. The model may not say that something isn't recorded until it has searched for it. If it cites a file that doesn't exist, FoundFirst asks it for the right name and corrects the answer.

## Results

I compared FoundFirst with Claude alone, which had the same model (Sonnet 5.6) and effort, plus tools to read and search the files.

The fairest test is the first one, on 60 papers of an invented instrument library. A separate AI agent wrote the papers, the questions and the answer key without knowing how FoundFirst works, and FoundFirst was not changed after it saw them. Each of the 40 questions was asked three times. FoundFirst cost 12% less and answered 18% sooner. It got 118 of 120 answers right, and Claude alone got all 120.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/results-dark.svg">
  <img src="assets/results-light.svg" alt="Bar chart of cost and time per question on five sets of questions with Sonnet 5.6. FoundFirst is cheaper and faster on all five. The table below has the values." width="100%">
</picture>

The table gives FoundFirst first and Claude alone second.

| Documents | Answers each | Right | Cost | Time |
|---|---|---|---|---|
| Instrument library | 120 | 118 vs 120 | $0.035 vs $0.040 | 5.2 s vs 6.4 s |
| Three bundled files | 16 | 16 vs 16 | $0.023 vs $0.039 | 3.4 s vs 4.8 s |
| Accident reports | 40 | 40 vs 40 | $0.026 vs $0.048 | 3.6 s vs 8.8 s |
| Leisure centres | 40 | 40 vs 40 | $0.035 vs $0.092 | 5.3 s vs 8.8 s |
| Fruit growers | 40 | 39 vs 40 | $0.063 vs $0.070 | 7.4 s vs 9.6 s |

I had used the last four sets to find and fix faults in FoundFirst, so expect its scores there to be better than on your own documents. When three of them were new, an earlier version got 115 of 120 right and Claude alone got all 120.

FoundFirst made three mistakes. It overlooked a later insurance change, said that a monthly register was missing when it was there, and left one farm out of a ranking. In two of the three, the answer itself said what it could not find or add up. The insurance answer was the only one stated as certain.

Six questions ran at a time, in random order. The time includes starting the command. Costs are worked out from token use at list prices, with cached text at the 5-minute price. Claude Opus 5.6 marked the answers against an answer key and the documents, without knowing who wrote them. I have not compared FoundFirst with other document search tools.

The library papers, the questions, every answer and every mark are in [`benchmark`](benchmark). The documents of the other four sets are not in this repository. To run the test yourself, use the commands below. They ask 80 questions and mark the answers, on your Claude plan or API credit.

```bash
node benchmark/run.mjs
node benchmark/judge.mjs
```

## Limits

- The search matches words and does not know synonyms. A question worded very differently from the documents, or in another language, may take extra calls or miss something. Some of the word handling only suits English.
- When one file bundles many documents, the answer can name the wrong one, because FoundFirst introduces a file by its first lines. Separate files work better.
- Tables with very different layouts are not joined.
- FoundFirst reads all files again for every question, so a very large collection takes longer.

## Privacy

The passages FoundFirst finds, and any documents the model asks to read, go to the model's provider. Small collections go there whole. Leave out documents you may not share with that provider.

## Dedication

FoundFirst is dedicated to [Atomic Strata](https://github.com/atomicstrata) and the LLM Wiki team. Their [llm-wiki-compiler](https://github.com/atomicstrata/llm-wiki-compiler) inspired it, and FoundFirst began as an experiment inside a copy of their project. If you want your documents turned into a linked wiki that you can browse and keep, use theirs.

FoundFirst is independent of Atomic Strata, who have not endorsed it.

## Licence

[MIT](LICENSE), copyright Patrick Zweil. The parts derived from llm-wiki-compiler carry their own MIT notice in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
