import { describe, expect, it } from "vitest";
import { formatEditedShort } from "./NoteList";

describe("formatEditedShort", () => {
  const now = new Date(2026, 11, 18, 15, 0);
  const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

  it("shows the time for an edit today", () => {
    const edited = new Date(2026, 11, 18, 9, 40);
    expect(formatEditedShort(seconds(edited), now)).toBe(
      new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(edited),
    );
  });

  it("shows the date for an earlier edit", () => {
    const edited = new Date(2026, 11, 17, 23, 59);
    expect(formatEditedShort(seconds(edited), now)).toBe(
      new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(edited),
    );
  });
});
