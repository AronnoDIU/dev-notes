import type { AllViewFilters, Profile } from "../store/types";

interface AllViewFiltersPanelProps {
  filters: AllViewFilters;
  profiles: Profile[];
  onChange: (filters: AllViewFilters) => void;
}

export function AllViewFiltersPanel({ filters, profiles, onChange }: AllViewFiltersPanelProps) {
  const patch = (change: Partial<AllViewFilters>) => onChange({ ...filters, ...change });
  return (
    <section className="all-view-filters" aria-label="All view filters">
      <label>
        Priority
        <select
          value={filters.priority}
          onChange={(event) =>
            patch({ priority: event.currentTarget.value as AllViewFilters["priority"] })
          }
        >
          <option value="any">Any priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="none">None</option>
        </select>
      </label>
      <div className="all-view-filter-row">
        <label>
          Status
          <select
            value={filters.status}
            onChange={(event) =>
              patch({ status: event.currentTarget.value as AllViewFilters["status"] })
            }
          >
            <option value="pending">Pending</option>
            <option value="done">Done</option>
            <option value="all">All</option>
          </select>
        </label>
        <label>
          Sort
          <select
            value={filters.sort}
            onChange={(event) =>
              patch({ sort: event.currentTarget.value as AllViewFilters["sort"] })
            }
          >
            <option value="priority">Priority</option>
            <option value="updated">Updated</option>
          </select>
        </label>
      </div>
      <details className="all-view-profile-filter">
        <summary>Profiles ({filters.profile_ids.length || "all"})</summary>
        <div className="all-view-profile-options">
          {profiles.map((profile) => {
            const selected = filters.profile_ids.includes(profile.id);
            return (
              <label key={profile.id}>
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => {
                    const selectedIds = new Set(filters.profile_ids);
                    if (selected) selectedIds.delete(profile.id);
                    else selectedIds.add(profile.id);
                    patch({ profile_ids: [...selectedIds] });
                  }}
                />
                <span
                  className="profile-dot"
                  style={{ "--note-accent": profile.color } as React.CSSProperties}
                />
                {profile.name}
              </label>
            );
          })}
        </div>
      </details>
    </section>
  );
}
