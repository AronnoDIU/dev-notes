import { Select } from "../design/Select";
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
      <div className="all-view-filter">
        <span id="filter-priority">Priority</span>
        <Select<AllViewFilters["priority"]>
          labelledBy="filter-priority"
          value={filters.priority}
          options={[
            { value: "any", label: "Any priority" },
            { value: "high", label: "High" },
            { value: "medium", label: "Medium" },
            { value: "low", label: "Low" },
            { value: "none", label: "None" },
          ]}
          onChange={(priority) => patch({ priority })}
        />
      </div>
      <div className="all-view-filter">
        <span id="filter-status">Status</span>
        <Select<AllViewFilters["status"]>
          labelledBy="filter-status"
          value={filters.status}
          options={[
            { value: "pending", label: "Pending" },
            { value: "done", label: "Done" },
            { value: "all", label: "All" },
          ]}
          onChange={(status) => patch({ status })}
        />
      </div>
      <div className="all-view-filter">
        <span id="filter-sort">Sort</span>
        <Select<AllViewFilters["sort"]>
          labelledBy="filter-sort"
          value={filters.sort}
          options={[
            { value: "priority", label: "Priority" },
            { value: "updated", label: "Updated" },
          ]}
          onChange={(sort) => patch({ sort })}
        />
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
