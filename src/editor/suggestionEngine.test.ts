import { describe, expect, it } from "vitest";
import { SuggestionEngine } from "./suggestionEngine";
import type { SuggestionIndexSnapshot } from "../store/types";

const snapshot: SuggestionIndexSnapshot = {
  terms: [
    { word: "design", frequency: 5, updated_at: 1_000, developer: false },
    { word: "developer", frequency: 5, updated_at: 1_000, developer: true },
    { word: "deploy", frequency: 5, updated_at: 1_000, developer: false },
    { word: "alpha", frequency: 2, updated_at: 1_000, developer: false },
    { word: "beta", frequency: 2, updated_at: 1_000, developer: false },
    { word: "gamma", frequency: 1, updated_at: 1_000, developer: false },
  ],
  bigrams: [
    { previous_word: "review", word: "design", frequency: 1, updated_at: 1_000 },
    { previous_word: "alpha", word: "beta", frequency: 2, updated_at: 1_000 },
  ],
  dismissals: {},
};

describe("SuggestionEngine", () => {
  it("uses prefix, bigram, and deterministic ranking without an IPC request", () => {
    const engine = new SuggestionEngine();
    engine.load(snapshot);

    expect(engine.suggest("de", "review", 7, 1_000).suggestion).toBe("design");
    expect(engine.suggest("", "review", 8, 1_000).suggestion).toBe("design");
    expect(engine.suggest("", null, 9, 1_000).suggestion).toBeNull();
  });

  it("updates term and bigram counts when a saved document changes", () => {
    const engine = new SuggestionEngine();
    engine.load(snapshot);
    engine.replaceDocument("task:one", "alpha beta", "alpha gamma", 2_000);

    expect(engine.suggest("gam", null, 1, 2_000).suggestion).toBe("gamma");
    expect(engine.suggest("bet", null, 2, 2_000).suggestion).toBe("beta");
    expect(engine.suggest("", "alpha", 3, 2_000).suggestion).toBe("gamma");
  });

  it("suppresses a suggestion after repeated dismissals", () => {
    const engine = new SuggestionEngine();
    engine.load(snapshot);
    engine.dismiss("design");
    engine.dismiss("design");
    engine.dismiss("design");

    expect(engine.suggest("des", null, 1, 1_000).suggestion).toBeNull();
  });
});
