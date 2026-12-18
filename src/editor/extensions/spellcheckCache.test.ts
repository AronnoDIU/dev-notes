import { describe, expect, it, vi } from "vitest";
import { SpellcheckCache } from "./spellcheckCache";

describe("SpellcheckCache", () => {
  it("checks each normalized word once and reuses the result per language", async () => {
    const cache = new SpellcheckCache();
    const lookup = vi.fn(async (words: string[]) =>
      Object.fromEntries(words.map((word) => [word, word.toLowerCase() !== "mispelled"])),
    );

    await expect(
      cache.check("en_US", ["Mispelled", "mispelled", "correct"], lookup),
    ).resolves.toEqual({
      Mispelled: false,
      mispelled: false,
      correct: true,
    });
    await cache.check("en_US", ["mispelled", "correct"], lookup);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(["Mispelled", "correct"]);
  });

  it("coalesces overlapping requests and keeps languages separate", async () => {
    const cache = new SpellcheckCache();
    const lookup = vi.fn(async (words: string[]) =>
      Object.fromEntries(words.map((word) => [word, word.toLowerCase() !== "colour"])),
    );

    const [first, second] = await Promise.all([
      cache.check("en_GB", ["colour"], lookup),
      cache.check("en_GB", ["COLOUR"], lookup),
    ]);
    await cache.check("en_US", ["colour"], lookup);

    expect(first.colour).toBe(false);
    expect(second.COLOUR).toBe(false);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("replaces a cached misspelling after a dictionary update", async () => {
    const cache = new SpellcheckCache();
    const lookup = vi.fn(async () => ({ mispelled: false }));

    await expect(cache.check("en_US", ["mispelled"], lookup)).resolves.toEqual({
      mispelled: false,
    });
    cache.set("en_US", "mispelled", true);

    await expect(cache.check("en_US", ["mispelled"], lookup)).resolves.toEqual({
      mispelled: true,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite a dictionary addition with an older pending check", async () => {
    const cache = new SpellcheckCache();
    let resolveLookup: (result: Record<string, boolean>) => void = () => undefined;
    const lookup = vi.fn(
      () =>
        new Promise<Record<string, boolean>>((resolve) => {
          resolveLookup = resolve;
        }),
    );

    const pending = cache.check("en_US", ["mispelled"], lookup);
    await Promise.resolve();
    cache.set("en_US", "mispelled", true);
    resolveLookup({ mispelled: false });

    await expect(pending).resolves.toEqual({ mispelled: true });
    expect(await cache.check("en_US", ["mispelled"], lookup)).toEqual({ mispelled: true });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
