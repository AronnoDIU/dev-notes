import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  affectedParagraphRanges,
  mapSpellDecorations,
  spellTokensInCurrentParagraph,
} from "./spellcheck";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*" },
    text: {},
  },
});

describe("spellcheck decorations", () => {
  it("maps an underline range after an insertion in the paragraph", () => {
    const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("hello"))]);
    const state = EditorState.create({ schema, doc });
    const decorations = DecorationSet.create(doc, [
      Decoration.inline(1, 6, { class: "spell-error" }, { word: "hello" }),
    ]);
    const transaction = state.tr.insertText("x", 3);

    const mapped = mapSpellDecorations(decorations, transaction);
    expect(mapped.find().map(({ from, to }) => [from, to])).toEqual([[1, 7]]);
  });

  it("identifies only the paragraph changed by a transaction", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, schema.text("first paragraph")),
      schema.node("paragraph", null, schema.text("untouched paragraph")),
    ]);
    const state = EditorState.create({ schema, doc });
    const transaction = state.tr.insertText("x", 3);

    expect(affectedParagraphRanges(transaction, state, state.apply(transaction))).toEqual([
      { from: 1, to: 17 },
    ]);
  });

  it("returns absolute paragraph text offsets for spellcheck ranges", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, schema.text("mispeling deploy")),
    ]);
    const state = EditorState.create({ schema, doc });
    const result = spellTokensInCurrentParagraph({ state } as EditorView);

    expect(result.ranges).toEqual([
      { word: "mispeling", from: 1, to: 10 },
      { word: "deploy", from: 11, to: 17 },
    ]);
  });
});
