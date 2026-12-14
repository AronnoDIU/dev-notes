import { useCallback, useEffect, useState } from "react";
import { listNotes, listProfiles } from "../store/ipc";
import type { Note, Profile } from "../store/types";

let initialWorkspaceRequest: Promise<{ profiles: Profile[]; notes: Note[] }> | null = null;

function loadInitialWorkspace() {
  if (!initialWorkspaceRequest) {
    const request = Promise.all([listProfiles(), listNotes(null)]).then(
      ([profiles, notes]) => {
        if (initialWorkspaceRequest === request) initialWorkspaceRequest = null;
        return { profiles, notes };
      },
      (reason: unknown) => {
        if (initialWorkspaceRequest === request) initialWorkspaceRequest = null;
        throw reason;
      },
    );
    initialWorkspaceRequest = request;
  }
  return initialWorkspaceRequest;
}

export function useWorkspace() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [selectedProfile, setSelectedProfile] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshNotes = useCallback(
    async (profileId: string | null = selectedProfile === "all" ? null : selectedProfile) => {
      try {
        const nextNotes = await listNotes(profileId);
        setNotes(nextNotes);
        return nextNotes;
      } catch (reason) {
        setError(String(reason));
        return [];
      }
    },
    [selectedProfile],
  );

  const refreshProfiles = useCallback(async () => {
    try {
      const nextProfiles = await listProfiles();
      setProfiles(nextProfiles);
      return nextProfiles;
    } catch (reason) {
      setError(String(reason));
      return [];
    }
  }, []);

  useEffect(() => {
    let active = true;
    loadInitialWorkspace()
      .then(({ profiles: nextProfiles, notes: nextNotes }) => {
        if (!active) return;
        setProfiles(nextProfiles);
        setNotes(nextNotes);
        const defaultProfile = nextProfiles.find((profile) => profile.is_default);
        setSelectedProfile(defaultProfile?.id ?? "all");
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return {
    profiles,
    setProfiles,
    notes,
    setNotes,
    selectedProfile,
    setSelectedProfile,
    loading,
    error,
    setError,
    refreshNotes,
    refreshProfiles,
  };
}
