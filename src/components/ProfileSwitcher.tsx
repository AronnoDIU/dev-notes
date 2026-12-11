import type { CSSProperties } from "react";
import type { Profile } from "../store/types";

interface ProfileSwitcherProps {
  profiles: Profile[];
  selectedProfile: string;
  onSelect: (profileId: string) => void;
  onCreate: () => void;
}

export function ProfileSwitcher({
  profiles,
  selectedProfile,
  onSelect,
  onCreate,
}: ProfileSwitcherProps) {
  return (
    <nav className="profile-switcher" aria-label="Profiles">
      <button
        className={`profile-tab all-tab ${selectedProfile === "all" ? "is-active" : ""}`}
        type="button"
        aria-current={selectedProfile === "all" ? "page" : undefined}
        onClick={() => onSelect("all")}
      >
        <span className="profile-icon all-icon" aria-hidden="true">
          ◷
        </span>
        <span>All notes</span>
      </button>
      <div className="profile-tab-list">
        {profiles.map((profile) => {
          const style = { "--profile-accent": profile.color } as CSSProperties;
          return (
            <button
              className={`profile-tab ${selectedProfile === profile.id ? "is-active" : ""}`}
              key={profile.id}
              type="button"
              style={style}
              aria-current={selectedProfile === profile.id ? "page" : undefined}
              onClick={() => onSelect(profile.id)}
              title={`${profile.name} · Ctrl+Alt+${profiles.indexOf(profile) + 1}`}
            >
              <span className="profile-icon" aria-hidden="true">
                {profile.icon}
              </span>
              <span>{profile.name}</span>
            </button>
          );
        })}
      </div>
      <button className="profile-add" type="button" onClick={onCreate}>
        <span aria-hidden="true">＋</span> New profile
      </button>
      <p className="shortcut-hint">Switch profiles with Ctrl + Alt + 1–9</p>
    </nav>
  );
}
