import { beforeEach, describe, expect, it, vi } from "vitest";

const { tauriInvoke, recordIpcInvocation, recordIpcResponse } = vi.hoisted(() => ({
  tauriInvoke: vi.fn(),
  recordIpcInvocation: vi.fn(),
  recordIpcResponse: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriInvoke }));
vi.mock("../editor/devPerf", () => ({ recordIpcInvocation, recordIpcResponse }));

import { invoke } from "./tauri";

describe("Tauri IPC single-flight", () => {
  beforeEach(() => {
    tauriInvoke.mockReset();
    recordIpcInvocation.mockReset();
    recordIpcResponse.mockReset();
  });

  it("coalesces identical reads briefly and refreshes after the short cache expires", async () => {
    tauriInvoke.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(["profile"]), 10)),
    );

    const first = invoke<string[]>("list_profiles");
    const second = invoke<string[]>("list_profiles");
    expect(second).toBe(first);
    expect(tauriInvoke).toHaveBeenCalledTimes(1);
    expect(recordIpcInvocation).toHaveBeenCalledTimes(1);
    await expect(first).resolves.toEqual(["profile"]);

    await invoke<string[]>("list_profiles");
    expect(tauriInvoke).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await invoke<string[]>("list_profiles");
    expect(tauriInvoke).toHaveBeenCalledTimes(2);
  });

  it("does not coalesce writes even when their arguments match", async () => {
    tauriInvoke.mockResolvedValue({ id: "task" });

    await Promise.all([
      invoke("create_task", { noteId: "note", text: "same", position: 0 }),
      invoke("create_task", { noteId: "note", text: "same", position: 0 }),
    ]);

    expect(tauriInvoke).toHaveBeenCalledTimes(2);
    expect(recordIpcInvocation).toHaveBeenCalledTimes(2);
  });
});
