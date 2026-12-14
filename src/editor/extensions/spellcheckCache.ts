export type SpellcheckLookup = (words: string[]) => Promise<Record<string, boolean>>;

export class SpellcheckCache {
  private readonly results = new Map<string, boolean>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly versions = new Map<string, number>();

  async check(language: string, words: string[], lookup: SpellcheckLookup) {
    const originals = new Map<string, string>();
    for (const word of words) {
      const normalized = word.toLowerCase();
      if (!originals.has(normalized)) originals.set(normalized, word);
    }
    const normalizedWords = [...originals.keys()];
    const missing = normalizedWords.filter((word) => {
      const key = this.key(language, word);
      return !this.results.has(key) && !this.inFlight.has(key);
    });

    if (missing.length > 0) {
      const requestVersions = new Map(
        missing.map((word) => {
          const key = this.key(language, word);
          return [key, this.versions.get(key) ?? 0] as const;
        }),
      );
      const batch = Promise.resolve()
        .then(() => lookup(missing.map((word) => originals.get(word) ?? word)))
        .then((response) => {
          const normalizedResponse = new Map(
            Object.entries(response).map(([word, correct]) => [word.toLowerCase(), correct]),
          );
          for (const word of missing) {
            const key = this.key(language, word);
            if ((this.versions.get(key) ?? 0) !== requestVersions.get(key)) continue;
            this.results.set(key, normalizedResponse.get(word) ?? true);
          }
        });
      const trackedBatch = batch.finally(() => {
        for (const word of missing) {
          const key = this.key(language, word);
          if (this.inFlight.get(key) === trackedBatch) this.inFlight.delete(key);
        }
      });
      for (const word of missing) this.inFlight.set(this.key(language, word), trackedBatch);
    }

    await Promise.all(
      normalizedWords
        .map((word) => this.inFlight.get(this.key(language, word)))
        .filter((pending): pending is Promise<void> => pending !== undefined),
    );

    return Object.fromEntries(
      words.map((word) => [word, this.results.get(this.key(language, word.toLowerCase())) ?? true]),
    );
  }

  set(language: string, word: string, correct: boolean) {
    const key = this.key(language, word.toLowerCase());
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.inFlight.delete(key);
    this.results.set(key, correct);
  }

  clear() {
    for (const key of new Set([...this.results.keys(), ...this.inFlight.keys()])) {
      this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    }
    this.results.clear();
    this.inFlight.clear();
  }

  private key(language: string, word: string) {
    return `${language.toLowerCase()}\u0000${word}`;
  }
}

export const spellcheckCache = new SpellcheckCache();
