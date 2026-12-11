import { invoke } from "@tauri-apps/api/core";
import type { Note, Priority, Profile, Task } from "./types";

export const listProfiles = () => invoke<Profile[]>("list_profiles");

export const createProfile = (input: Pick<Profile, "name" | "icon" | "color" | "position">) =>
  invoke<Profile>("create_profile", input);

export const updateProfile = (profile: Profile) =>
  invoke<Profile>("update_profile", {
    profileId: profile.id,
    name: profile.name,
    icon: profile.icon,
    color: profile.color,
    position: profile.position,
  });

export const deleteProfile = (profileId: string) => invoke<void>("delete_profile", { profileId });

export const listNotes = (profileId: string | null) => invoke<Note[]>("list_notes", { profileId });

export const createNote = (profileId: string, title: string) =>
  invoke<Note>("create_note", { profileId, title });

export const updateNote = (noteId: string, title: string) =>
  invoke<Note>("update_note", { noteId, title });

export const moveNote = (noteId: string, profileId: string) =>
  invoke<Note>("move_note", { noteId, profileId });

export const deleteNote = (noteId: string) => invoke<void>("delete_note", { noteId });

export const listTasks = (noteId: string) => invoke<Task[]>("list_tasks", { noteId });

export const createTask = (noteId: string, text: string, position: number) =>
  invoke<Task>("create_task", { noteId, text, position });

export const updateTask = (task: Task) =>
  invoke<Task>("update_task", {
    taskId: task.id,
    text: task.text,
    done: task.done,
    priority: task.priority satisfies Priority,
    position: task.position,
  });

export const deleteTask = (taskId: string) => invoke<void>("delete_task", { taskId });

export const setWindowTitle = (title: string) => invoke<void>("set_window_title", { title });
