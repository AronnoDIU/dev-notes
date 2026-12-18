import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions";

/**
 * Tasks are stored as plain text (`editor.getText()`), so the editor schema is
 * plain text too. StarterKit's lists, headings and marks were dead weight
 * (bundle) and harmful: their input rules restructured "- " or "1. " prefixes.
 */
export const taskSchemaExtensions = [Document, Paragraph, Text, UndoRedo];
