# FoundFirst

Ask questions about a folder of documents. Nothing to build first.

```bash
foundfirst "What was the part number of the new impeller?" --dir ./documents
```

FoundFirst searches the files on your computer, then sends the model your question together with the best passages. Most answers take one or two model calls, where an agent that opens the files itself usually needs three or four. That makes it faster and cheaper.

- **No build step.** No index, embeddings or database. Change a file and ask again.
- **Answers cite their files**, and a cited file that does not exist is caught and corrected.
- **"Not recorded" is not accepted too early.** The model has to search before it may say so.
- **Counts and totals over many similar documents** are worked out by code, not by the model.

## Install

You need Node.js 22 or newer, and either a [Claude Code](https://claude.com/claude-code) login on your computer or an `ANTHROPIC_API_KEY`. Every question uses your Claude plan or API credit.

```bash
git clone https://github.com/patricksmithlaravel/foundfirst.git
cd foundfirst
npm install
npm link
```

## Use

```bash
foundfirst "How long do we keep lost property?"
```

It reads the Markdown and text files (`.md`, `.markdown`, `.txt`) in the current folder and its subfolders. Hidden files, symbolic links and `node_modules` are left out. Convert PDF and Word files to text first.

| Option | |
|---|---|
| `-d`, `--dir <folder>` | Folder with the documents |
| `-m`, `--model <id>` | Claude model ID. Default: `FOUNDFIRST_MODEL`, or `claude-sonnet-5-6` |
| `-q`, `--quiet` | Print only the answer |

From code:

```ts
import { ask } from "foundfirst";

const answer = await ask("How long do we keep lost property?", "./documents");
```

`ask` also takes an array of `{ file, text }` in place of a folder, and `model` can be a function, so you can put any other model behind it. Only Claude models have been tested.

## How it works

1. **Read.** All documents are read from disk. Up to 40,000 characters together, they are sent whole and the search is skipped.
2. **Search, on your computer.** Telling words and names are taken from the question. Passages are ranked by word overlap (BM25), and lines with those words are collected.
3. **Tabulate, on your computer.** If many documents share a layout or hold similar tables, their facts are put in a table that code can filter, count and add up.
4. **Ask once.** The question goes to the model with what was found, at low effort and without tools.
5. **Look further if needed.** The model can reply with a search, a table query or documents to read instead of an answer. Your computer runs it and asks again, up to four times.

## What was measured

Average per question, against Claude alone: the same model at low effort with tools to read and search the files. Two sets of questions, each asked once.

| | Right | Cost | Time |
|---|---|---|---|
| **16 questions, 3 files, Sonnet 5.6** | | | |
| FoundFirst | 16 | $0.023 | 4.3 s |
| Claude alone | 16 | $0.043 | 5.8 s |
| **The same, Sonnet 5.5** | | | |
| FoundFirst | 16 | $0.015 | 2.4 s |
| Claude alone | 14 | $0.035 | 7.9 s |
| **120 unseen questions, 3 collections, Sonnet 5.6** | | | |
| FoundFirst | 115 | $0.024 to $0.056 | 4.1 to 8.9 s |
| Claude alone | 120 | $0.046 to $0.091 | 9.2 to 11.3 s |

Please read these with care:

- **Claude alone was more accurate on the unseen questions**, mostly on collections of messy tables. Some of those faults were fixed afterwards.
- The 16 questions were not new to the tool: their set had been used to find and fix faults.
- The figures were measured on the code FoundFirst was taken from. Its search gives the same results, but the figures were not measured again here. The test documents are not included.
- Costs are calculated from token use, with cached text at the 5-minute price. Your costs will differ.
- It has not been compared with other document search tools.

## Limits

- It matches words, not meaning. A question worded very differently from the documents, or in another language, may need extra searches or miss something. Some of the word handling is made for English.
- A file that bundles many documents can lead to the wrong one being named, because a file is introduced by its beginning. Separate files work better.
- Tables that are laid out very differently are not joined.
- Every question reads all the files again, so very large collections take longer to search.

## Privacy

The search runs on your computer, but the passages it finds, and any documents the model asks to read, are sent to the model's provider. Small collections are sent whole. Do not use it on documents you may not share with them.

## Dedication

FoundFirst is dedicated to [Atomic Strata](https://github.com/atomicstrata) and the LLM Wiki team, whose [llm-wiki-compiler](https://github.com/atomicstrata/llm-wiki-compiler) inspired it. FoundFirst began as an experiment inside a copy of their project. If you want your documents turned into a lasting, linked wiki rather than single answers, use theirs.

FoundFirst is an independent project and is not affiliated with or endorsed by Atomic Strata.

## Licence

[MIT](LICENSE), copyright Patrick Zweil. Parts derived from llm-wiki-compiler are covered by its own MIT notice, in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
