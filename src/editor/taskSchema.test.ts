import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { taskSchemaExtensions } from "./taskSchema";

describe("task editor schema", () => {
  it("is plain single-paragraph text, matching how tasks are stored", () => {
    const schema = getSchema(taskSchemaExtensions);
    expect(Object.keys(schema.nodes).sort()).toEqual(["doc", "paragraph", "text"]);
    // No marks, lists or headings: markdown input rules such as "- " or "1. "
    // would otherwise restructure the task and lose the prefix on save.
    expect(Object.keys(schema.marks)).toEqual([]);
  });
});
