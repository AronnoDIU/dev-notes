import type { SuggestionIndexSnapshot, SuggestionResponse } from "../store/types";

interface WordStats {
  frequency: number;
  updated_at: number;
  developer: boolean;
}

interface BigramStats {
  frequency: number;
  updated_at: number;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  candidate?: WordStats;
}

interface DocumentStats {
  terms: Map<string, number>;
  bigrams: Map<string, number>;
}

export class SuggestionEngine {
  private readonly root: TrieNode = { children: new Map() };
  private readonly terms = new Map<string, WordStats>();
  private readonly bigrams = new Map<string, BigramStats>();
  private readonly documents = new Map<string, DocumentStats>();
  private readonly dismissals = new Map<string, number>();

  load(snapshot: SuggestionIndexSnapshot) {
    this.terms.clear();
    this.bigrams.clear();
    this.documents.clear();
    this.dismissals.clear();
    this.root.children.clear();
    this.root.candidate = undefined;

    for (const term of snapshot.terms) {
      this.setTerm(term.word, {
        frequency: term.frequency,
        updated_at: term.updated_at,
        developer: term.developer,
      });
    }
    for (const bigram of snapshot.bigrams) {
      this.bigrams.set(bigramKey(bigram.previous_word, bigram.word), {
        frequency: bigram.frequency,
        updated_at: bigram.updated_at,
      });
    }
    for (const [word, count] of Object.entries(snapshot.dismissals)) {
      this.dismissals.set(word, count);
    }
  }

  suggest(
    prefix: string,
    previousWord: string | null,
    requestId: number,
    now = Math.floor(Date.now() / 1000),
  ): SuggestionResponse {
    return {
      request_id: requestId,
      suggestion: this.bestMatch(prefix, previousWord, now),
    };
  }

  dismiss(word: string) {
    const normalized = word.toLowerCase();
    this.dismissals.set(normalized, (this.dismissals.get(normalized) ?? 0) + 1);
  }

  replaceDocument(documentId: string, previousText: string, nextText: string, updatedAt: number) {
    const previousDocument = this.documents.get(documentId) ?? countDocument(previousText);
    const nextDocument = countDocument(nextText);
    for (const [word, frequency] of previousDocument.terms) {
      this.adjustTerm(word, -frequency, updatedAt);
    }
    for (const [word, frequency] of nextDocument.terms) {
      this.adjustTerm(word, frequency, updatedAt);
    }
    for (const [pair, frequency] of previousDocument.bigrams) {
      this.adjustBigram(pair, -frequency, updatedAt);
    }
    for (const [pair, frequency] of nextDocument.bigrams) {
      this.adjustBigram(pair, frequency, updatedAt);
    }
    this.documents.set(documentId, nextDocument);
  }

  private bestMatch(prefix: string, previousWord: string | null, now: number) {
    const normalizedPrefix = prefix.toLowerCase();
    let node = this.root;
    for (const character of normalizedPrefix) {
      const child = node.children.get(character);
      if (!child) return null;
      node = child;
    }

    const normalizedPrevious = previousWord?.toLowerCase();
    const candidates: Array<{ word: string; stats: WordStats }> = [];
    if (normalizedPrefix.length === 0) {
      if (!normalizedPrevious) return null;
      for (const pair of this.bigrams.keys()) {
        const separator = pair.indexOf("\u0000");
        if (pair.slice(0, separator) !== normalizedPrevious) continue;
        const word = pair.slice(separator + 1);
        const stats = this.terms.get(word);
        if (stats) candidates.push({ word, stats });
      }
    } else {
      const collect = (current: TrieNode, word: string) => {
        if (current.candidate) candidates.push({ word, stats: current.candidate });
        for (const [character, child] of current.children) collect(child, word + character);
      };
      collect(node, normalizedPrefix);
    }

    return (
      candidates
        .filter(({ word }) => (this.dismissals.get(word) ?? 0) < 3)
        .map(({ word, stats }) => {
          const bigram = normalizedPrevious
            ? this.bigrams.get(bigramKey(normalizedPrevious, word))
            : undefined;
          if (normalizedPrefix.length === 0 && !bigram) return null;
          const ageDays = Math.max(0, now - stats.updated_at) / 86_400;
          const recency = stats.updated_at === 0 ? 0 : Math.floor(100 / (Math.floor(ageDays) + 1));
          const bigramScore = (bigram?.frequency ?? 0) * 25;
          const completionQuality = Math.floor(100 / ([...word].length + 1));
          const score =
            stats.frequency * 10 +
            recency +
            bigramScore +
            completionQuality +
            Number(stats.developer);
          return { word, score };
        })
        .filter((candidate): candidate is { word: string; score: number } => candidate !== null)
        .sort(
          (left, right) => right.score - left.score || compareCodePoints(left.word, right.word),
        )[0]?.word ?? null
    );
  }

  private setTerm(word: string, stats: WordStats | null) {
    if (stats) this.terms.set(word, stats);
    else this.terms.delete(word);

    let node = this.root;
    for (const character of word) {
      let child = node.children.get(character);
      if (!child) {
        child = { children: new Map() };
        node.children.set(character, child);
      }
      node = child;
    }
    node.candidate = stats ?? undefined;
  }

  private adjustTerm(word: string, delta: number, updatedAt: number) {
    const current = this.terms.get(word) ?? {
      frequency: 0,
      updated_at: 0,
      developer: false,
    };
    const frequency = Math.max(0, current.frequency + delta);
    if (frequency === 0 && !current.developer) {
      this.setTerm(word, null);
      return;
    }
    this.setTerm(word, {
      ...current,
      frequency,
      updated_at: delta > 0 ? Math.max(current.updated_at, updatedAt) : current.updated_at,
    });
  }

  private adjustBigram(pair: string, delta: number, updatedAt: number) {
    const current = this.bigrams.get(pair) ?? { frequency: 0, updated_at: 0 };
    const frequency = Math.max(0, current.frequency + delta);
    if (frequency === 0) {
      this.bigrams.delete(pair);
      return;
    }
    this.bigrams.set(pair, {
      frequency,
      updated_at: delta > 0 ? Math.max(current.updated_at, updatedAt) : current.updated_at,
    });
  }
}

function countDocument(text: string): DocumentStats {
  const words = tokenize(text);
  const terms = new Map<string, number>();
  const bigrams = new Map<string, number>();
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    terms.set(word, (terms.get(word) ?? 0) + 1);
    if (index > 0) {
      const pair = bigramKey(words[index - 1], word);
      bigrams.set(pair, (bigrams.get(pair) ?? 0) + 1);
    }
  }
  return { terms, bigrams };
}

function tokenize(text: string) {
  const words: string[] = [];
  let current = "";
  for (const character of text) {
    if (/[\p{L}\p{N}]/u.test(character)) current += character.toLowerCase();
    else if (current) {
      words.push(current);
      current = "";
    }
  }
  if (current) words.push(current);
  return words;
}

function bigramKey(previousWord: string, word: string) {
  return `${previousWord}\u0000${word}`;
}

function compareCodePoints(left: string, right: string) {
  const leftCharacters = [...left];
  const rightCharacters = [...right];
  const length = Math.min(leftCharacters.length, rightCharacters.length);
  for (let index = 0; index < length; index += 1) {
    const difference =
      leftCharacters[index].codePointAt(0)! - rightCharacters[index].codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return leftCharacters.length - rightCharacters.length;
}

export const suggestionEngine = new SuggestionEngine();
