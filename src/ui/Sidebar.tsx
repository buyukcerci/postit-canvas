import { RecentlyDeleted } from "./RecentlyDeleted";
import { Search } from "./Search";
import { Tags } from "./Tags";

export function Sidebar() {
  return (
    <aside className="sidebar" aria-label="Notes">
      <Search />
      <Tags />
      <RecentlyDeleted />
    </aside>
  );
}
