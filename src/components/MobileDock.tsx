import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Bookmark,
  CalendarDays,
  Clapperboard,
  Film,
  Heart,
  Home,
  LayoutGrid,
  Radio,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import { FaDiscord, FaTelegramPlane } from "react-icons/fa";

interface DockTab {
  id: string;
  label: string;
  icon: React.ElementType;
  href?: string;
}

const DOCK_TABS: DockTab[] = [
  { id: "home", label: "Home", icon: Home, href: "/" },
  { id: "movies", label: "Movies", icon: Film, href: "/movies" },
  { id: "tv", label: "TV", icon: Tv, href: "/tv" },
  { id: "anime", label: "Anime", icon: Sparkles, href: "/anime" },
  { id: "more", label: "More", icon: LayoutGrid },
];

const MORE_ITEMS = [
  {
    label: "Clips & Reels",
    icon: Clapperboard,
    href: "/reels",
    accent: "text-sky-300",
    live: false,
  },
  {
    label: "Sports Live",
    icon: Radio,
    href: "/sports",
    accent: "text-rose-400",
    live: true,
  },
  {
    label: "My List",
    icon: Bookmark,
    href: "/my-list",
    accent: "text-amber-300",
    live: false,
  },
  {
    label: "Coming Up",
    icon: CalendarDays,
    href: "/upcoming",
    accent: "text-fuchsia-300",
    live: false,
  },
  {
    label: "Donate",
    icon: Heart,
    href: "/donate",
    accent: "text-pink-400",
    live: false,
  },
];

const MORE_PATHS = new Set(MORE_ITEMS.map((item) => item.href));

export const MobileDock: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [moreOpen]);

  const directIndex = DOCK_TABS.findIndex(
    (tab) => tab.href && tab.href === location.pathname
  );
  const activeIndex =
    moreOpen || MORE_PATHS.has(location.pathname) ? 4 : directIndex;

  return (
    <div
      ref={dockRef}
      className="fixed bottom-3 inset-x-3.5 mx-auto max-w-[390px] z-40 lg:hidden pointer-events-auto"
      style={{
        paddingBottom: "env(safe-area-inset-bottom)",
        contain: "layout style",
      }}
    >
      {/* Floating "More" Liquid Glass Sheet */}
      <AnimatePresence>
        {moreOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
            className="liquid-glass liquid-dock mb-2.5 rounded-[28px] p-3 origin-bottom"
          >
            <div className="grid grid-cols-2 gap-2">
              {MORE_ITEMS.map(({ label, icon: Icon, href, accent, live }) => {
                const active = location.pathname === href;
                return (
                  <button
                    key={href}
                    type="button"
                    onClick={() => {
                      navigate(href);
                      setMoreOpen(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-[18px] px-3.5 py-2.5 text-left text-xs font-medium border transition-colors ${
                      active
                        ? "bg-white/15 border-white/30 text-white font-semibold"
                        : "bg-white/[0.05] border-white/10 text-neutral-200 hover:bg-white/10"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${accent}`} />
                    <span className="truncate">{label}</span>
                    {live && (
                      <span className="ml-auto h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="my-2.5 border-t border-white/10" />

            <div className="grid grid-cols-2 gap-2">
              <a
                href="https://discord.gg/HdNtzXg22"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMoreOpen(false)}
                className="flex items-center justify-center gap-2 rounded-[16px] bg-white/[0.05] border border-white/10 py-2 text-xs font-medium text-neutral-200 active:scale-[0.97] transition-all"
              >
                <FaDiscord className="w-4 h-4 text-[#7289DA]" />
                <span>Discord</span>
              </a>
              <a
                href="https://t.me/MovieZoneOfficialChannel"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMoreOpen(false)}
                className="flex items-center justify-center gap-2 rounded-[16px] bg-white/[0.05] border border-white/10 py-2 text-xs font-medium text-neutral-200 active:scale-[0.97] transition-all"
              >
                <FaTelegramPlane className="w-3.5 h-3.5 text-[#29B6F6]" />
                <span>Telegram</span>
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Soft vibrant pink & purple ambient glow underneath the dock */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 w-[90%] h-20 rounded-full"
        style={{
          background:
            "radial-gradient(closest-side, rgba(236, 72, 153, 0.42), rgba(168, 85, 247, 0.28) 48%, transparent 80%)",
        }}
      />

      {/* Compact Single-Row Frosted Floating Dock */}
      <div className="liquid-glass liquid-dock relative rounded-[32px] p-1.5">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-9 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 bottom-0 h-px bg-gradient-to-r from-transparent via-fuchsia-400/75 to-transparent"
        />

        <nav
          aria-label="Mobile Navigation"
          className="relative grid grid-cols-5 items-center p-1 rounded-[26px] bg-black/45 border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_6px_16px_rgba(0,0,0,0.48)]"
        >
          {activeIndex >= 0 && (
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{ x: `${activeIndex * 100}%` }}
              transition={{
                type: "spring",
                stiffness: 480,
                damping: 34,
                mass: 0.75,
              }}
              style={{ width: "calc((100% - 8px) / 5)" }}
              className="liquid-refract pointer-events-none absolute inset-y-1 left-1 rounded-[22px] bg-white/[0.12] border border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_2px_8px_-2px_rgba(0,0,0,0.5)]"
            />
          )}

          {DOCK_TABS.map((tab, idx) => {
            const isMore = tab.id === "more";
            const Icon = isMore && moreOpen ? X : tab.icon;
            const active = activeIndex === idx;
            return (
              <motion.button
                key={tab.id}
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  if (isMore) {
                    setMoreOpen((v) => !v);
                  } else if (tab.href) {
                    navigate(tab.href);
                  }
                }}
                aria-expanded={isMore ? moreOpen : undefined}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-2 rounded-[22px] transition-colors duration-200 focus:outline-none ${
                  active
                    ? "text-white"
                    : "text-neutral-300/80 hover:text-white"
                }`}
              >
                <Icon
                  className={`relative z-10 w-[18px] h-[18px] transition-transform duration-200 ${
                    active ? "scale-105 text-white" : ""
                  }`}
                />
                <span className="relative z-10 text-[10px] font-medium tracking-tight leading-none mt-0.5">
                  {tab.label}
                </span>
              </motion.button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};

export default MobileDock;
