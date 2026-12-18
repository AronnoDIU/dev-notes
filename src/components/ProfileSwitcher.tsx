import { memo, type CSSProperties } from "react";
import type { Profile } from "../store/types";
import { PerfProfiler } from "../editor/PerfProfiler";
import { onAccentColor } from "../design/color";
import { Icon } from "../design/Icon";

interface ProfileSwitcherProps {
  profiles: Profile[];
  selectedProfile: string;
  pendingHighCounts: Record<string, number>;
  onSelect: (profileId: string) => void;
  onCreate: () => void;
}

interface ProfileTabProps {
  profile: Profile;
  index: number;
  selected: boolean;
  pendingHighCount: number;
  onSelect: (profileId: string) => void;
}

const ProfileTab = memo(function ProfileTab({
  profile,
  index,
  selected,
  pendingHighCount,
  onSelect,
}: ProfileTabProps) {
  const style = {
    "--profile-accent": profile.color,
    "--profile-on-accent": onAccentColor(profile.color),
  } as CSSProperties;
  return (
    <button
      className={`profile-tab ${selected ? "is-active" : ""}`}
      type="button"
      style={style}
      aria-current={selected ? "page" : undefined}
      onClick={() => onSelect(profile.id)}
      title={`${profile.name} · Ctrl+Alt+${index + 1}`}
    >
      <span className="profile-icon" aria-hidden="true">
        {profile.icon}
      </span>
      <span>{profile.name}</span>
      {pendingHighCount > 0 ? (
        <span className="profile-high-badge priority-3">
          <span className="priority-mark" aria-hidden="true" />
          <span aria-hidden="true">{pendingHighCount}</span>
          <span className="sr-only">{`, ${pendingHighCount} pending high-priority tasks`}</span>
        </span>
      ) : null}
    </button>
  );
});

export const ProfileSwitcher = memo(function ProfileSwitcher({
  profiles,
  selectedProfile,
  pendingHighCounts,
  onSelect,
  onCreate,
}: ProfileSwitcherProps) {
  const allPendingHigh = profiles.reduce(
    (total, profile) => total + (pendingHighCounts[profile.id] ?? 0),
    0,
  );
  return (
    <PerfProfiler id="badges">
      <nav className="profile-switcher" aria-label="Profiles">
        <button
          className={`profile-tab all-tab ${selectedProfile === "all" ? "is-active" : ""}`}
          type="button"
          aria-current={selectedProfile === "all" ? "page" : undefined}
          onClick={() => onSelect("all")}
        >
          <span className="profile-icon all-icon" aria-hidden="true">
            <Icon name="all" />
          </span>
          <span>All notes</span>
          {allPendingHigh > 0 ? (
            <span className="profile-high-badge priority-3">
              <span className="priority-mark" aria-hidden="true" />
              <span aria-hidden="true">{allPendingHigh}</span>
              <span className="sr-only">{`, ${allPendingHigh} pending high-priority tasks`}</span>
            </span>
          ) : null}
        </button>
        <div className="profile-tab-list">
          {profiles.map((profile, index) => (
            <ProfileTab
              key={profile.id}
              profile={profile}
              index={index}
              selected={selectedProfile === profile.id}
              pendingHighCount={pendingHighCounts[profile.id] ?? 0}
              onSelect={onSelect}
            />
          ))}
        </div>
        <button className="profile-add" type="button" onClick={onCreate}>
          <span className="profile-icon all-icon" aria-hidden="true">
            <Icon name="plus" />
          </span>
          New profile
        </button>
        <p className="shortcut-hint">Ctrl+Alt+1–9 switches profiles</p>
      </nav>
    </PerfProfiler>
  );
});
