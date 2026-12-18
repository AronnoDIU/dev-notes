import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyedDebounce } from "./keyedDebounce";

describe("KeyedDebounce", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("coalesces repeated schedules for a key into one trailing write", () => {
    const write = vi.fn();
    const saves = new KeyedDebounce<string>(400, write);
    for (const text of ["a", "ab", "abc"]) {
      saves.schedule("task-1", text);
      vi.advanceTimersByTime(100);
    }
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("abc");
  });

  it("keeps keys independent", () => {
    const write = vi.fn();
    const saves = new KeyedDebounce<string>(400, write);
    saves.schedule("a", "1");
    saves.schedule("b", "2");
    vi.advanceTimersByTime(400);
    expect(write.mock.calls).toEqual([["1"], ["2"]]);
  });

  it("flush writes every pending value once and nothing fires later", () => {
    const write = vi.fn();
    const saves = new KeyedDebounce<string>(400, write);
    saves.schedule("a", "1");
    saves.schedule("b", "2");
    saves.flush();
    expect(write.mock.calls).toEqual([["1"], ["2"]]);
    expect(saves.size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("cancel drops a pending write (deleted task, immediate save)", () => {
    const write = vi.fn();
    const saves = new KeyedDebounce<string>(400, write);
    saves.schedule("a", "1");
    saves.cancel("a");
    saves.flush();
    vi.advanceTimersByTime(1000);
    expect(write).not.toHaveBeenCalled();
  });
});
