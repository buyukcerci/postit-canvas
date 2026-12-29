import { RecentlyDeleted } from "./RecentlyDeleted";

export function Sidebar() {
  return (
    <aside className="sidebar" aria-label="Notes">
      <RecentlyDeleted />
    </aside>
  );
}
