import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect } from "react";

interface TaskTextEditorProps {
  taskId: string;
  text: string;
  number: number;
  focusWhenCreated: boolean;
  onTextChange: (taskId: string, text: string) => void;
  onAddTask: () => void;
  onFocused: (taskId: string) => void;
}

export function TaskTextEditor({
  taskId,
  text,
  number,
  focusWhenCreated,
  onTextChange,
  onAddTask,
  onFocused,
}: TaskTextEditorProps) {
  const editor = useEditor(
    {
      extensions: [StarterKit],
      content: text,
      editorProps: {
        attributes: {
          class: "task-text",
          "aria-label": `Task ${number} text`,
          role: "textbox",
          "aria-multiline": "false",
        },
        handleKeyDown: (_view, event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            onAddTask();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: currentEditor }) => onTextChange(taskId, currentEditor.getText()),
    },
    [taskId],
  );

  useEffect(() => {
    if (editor && editor.getText() !== text && !editor.isFocused) {
      editor.commands.setContent(text, { emitUpdate: false });
    }
  }, [editor, text]);

  useEffect(() => {
    if (editor && focusWhenCreated) {
      editor.commands.focus("end");
      onFocused(taskId);
    }
  }, [editor, focusWhenCreated, onFocused, taskId]);

  return <EditorContent editor={editor} />;
}
