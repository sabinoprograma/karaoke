import { Star, Music, Disc, Mic2, History as HistoryIcon, Heart, Users } from 'lucide-react';

const ICONS = {
  star: Star,
  users: Users,
  music: Music,
  disc: Disc,
  mic: Mic2,
  history: HistoryIcon,
  heart: Heart,
};

export default function CategoryBar({ categories, activeCategoryId, isSearchActive, onSelectCategory }) {
  return (
    <nav className="py-2.5 px-4 border-b overflow-x-auto no-scrollbar bg-white border-slate-200 dark:bg-black dark:border-zinc-800 transition-colors">
      <div className="max-w-7xl mx-auto flex items-center gap-2 min-w-max">
        {categories.map((cat) => {
          const Icon = ICONS[cat.icon] || Music;
          const active = !isSearchActive && activeCategoryId === cat.id;
          return (
            <button
              type="button"
              key={cat.id}
              onClick={() => onSelectCategory(cat)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                active
                  ? 'bg-slate-900 text-white shadow-sm dark:bg-zinc-100 dark:text-black'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {cat.name}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
