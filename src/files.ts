/** Read the text documents in a folder. */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { SourceDocument } from "./search/document-overview.js";

/** The kinds of file that are read. */
const TEXT_FILE = /\.(?:md|markdown|txt)$/i;

/** Folders that hold no documents of the user's own. */
const SKIPPED_FOLDERS = new Set(["node_modules"]);

/** How many files are read at once. */
const READ_BATCH = 32;

/** What a folder holds. */
export interface Folder {
  documents: SourceDocument[];
  /** Files that were passed over because they are of another kind. */
  skipped: string[];
}

/** The files below `root`, as paths with forward slashes. Hidden entries and symbolic links are left out. */
async function filesIn(root: string, below = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, below), { withFileTypes: true });
  const found = await Promise.all(entries.map(async (entry) => {
    if (entry.name.startsWith(".") || SKIPPED_FOLDERS.has(entry.name)) return [];
    const relative = below ? `${below}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return filesIn(root, relative);
    return entry.isFile() ? [relative] : [];
  }));
  return found.flat();
}

/** Read every Markdown and text file in `root` and its subfolders, in name order. Empty ones are left out. */
export async function readFolder(root: string): Promise<Folder> {
  const files = (await filesIn(root)).sort();
  const readable = files.filter((file) => TEXT_FILE.test(file));
  const documents: SourceDocument[] = [];
  for (let start = 0; start < readable.length; start += READ_BATCH) {
    const batch = readable.slice(start, start + READ_BATCH);
    const texts = await Promise.all(batch.map((file) => readFile(path.join(root, file), "utf8")));
    texts.forEach((content, index) => {
      const text = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
      if (text) documents.push({ file: batch[index], text });
    });
  }
  return { documents, skipped: files.filter((file) => !TEXT_FILE.test(file)) };
}
