export type Priority = 0 | 1 | 2 | 3;

export interface Profile {
  id: string;
  name: string;
  icon: string;
  color: string;
  position: number;
  is_default: boolean;
  updated_at: number;
  deleted_at: number | null;
}

export interface Note {
  id: string;
  profile_id: string;
  title: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface Task {
  id: string;
  note_id: string;
  text: string;
  done: boolean;
  done_at: number | null;
  priority: Priority;
  position: number;
  updated_at: number;
  deleted_at: number | null;
}
