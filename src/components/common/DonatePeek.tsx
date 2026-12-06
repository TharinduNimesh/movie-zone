import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Heart, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useVideoModalState } from "../../context/VideoModalContext";
import { isLowRamOrReducedMotion } from "../../utils/downloadCache";

const DISMISS_KEY = "mz:donate_peek_dismissed";
const INITIAL_DELAY_MS = 6000;
const VISIBLE_DURATION_MS = 6500;
const HIDDEN_INTERVAL_MS = 38000;

export default function DonatePeek() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isOpen: isVideoOpen } = useVideoModalState();
  const reduceMotion = isLowRamOrReducedMotion();

  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [isPeeking, setIsPeeking] = useState(false);
  const isHoveredRef = useRef(false);

  const isSuppressedRoute =
    location.pathname === "/donate" || location.pathname === "/reels";

  useEffect(() => {
    if (dismissed || isSuppressedRoute || isVideoOpen) {
      setIsPeeking(false);
      return;
    }

    let showTimer: number | null = null;
    let hideTimer: number | null = null;
    let cancelled = false;

    const clearTimers = () => {
      if (showTimer !== null) {
        window.clearTimeout(showTimer);
        showTimer = null;
      }
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
    };

    const scheduleHide = () => {
      hideTimer = window.setTimeout(() => {
        if (cancelled) return;
        // Keep visible while the user is hovering it
        if (isHoveredRef.current) {
          scheduleHide();
          return;
        }
        setIsPeeking(false);
        scheduleShow(HIDDEN_INTERVAL_MS);
      }, VISIBLE_DURATION_MS);
    };

    const scheduleShow = (delay: number) => {
      showTimer = window.setTimeout(() => {
        if (cancelled || document.hidden) {
          if (!cancelled) scheduleShow(HIDDEN_INTERVAL_MS);
          return;
        }
        setIsPeeking(true);
        scheduleHide();
      }, delay);
    };

    scheduleShow(INITIAL_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [dismissed, isSuppressedRoute, isVideoOpen]);

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDismissed(true);
    setIsPeeking(false);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage errors
    }
  };

  if (dismissed || isSuppressedRoute || isVideoOpen) return null;

  return (
    <div className="pointer-events-none fixed right-0 bottom-24 lg:bottom-8 z-30 overflow-hidden pl-4 py-2">
      <AnimatePresence>
        {isPeeking && (
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { x: "105%", opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { x: "105%", opacity: 0 }}
            transition={{
              type: "spring",
              stiffness: 340,
              damping: 30,
              mass: 0.85,
            }}
            onMouseEnter={() => {
              isHoveredRef.current = true;
            }}
            onMouseLeave={() => {
              isHoveredRef.current = false;
            }}
            className="pointer-events-auto flex items-center gap-2 rounded-l-full liquid-glass liquid-glass-strong border-r-0 pl-3 pr-2.5 py-2 shadow-[0_14px_38px_-10px_rgba(236,72,153,0.45)]"
          >
            <button
              type="button"
              onClick={() => navigate("/donate")}
              className="flex items-center gap-2.5 text-left focus:outline-none group"
            >
              <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500/30 to-rose-500/30 border border-fuchsia-300/35">
                <span className="absolute inset-0 rounded-full bg-fuchsia-400/25 animate-ping" />
                <Heart className="relative h-4 w-4 text-fuchsia-200 fill-fuchsia-400/70 group-hover:scale-110 transition-transform" />
              </span>
              <span className="flex flex-col leading-tight pr-1">
                <span className="text-xs font-semibold text-white whitespace-nowrap">
                  Support MovieZone
                </span>
                <span className="text-[10px] text-fuchsia-200/80 whitespace-nowrap">
                  Keep it free &amp; fast
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Hide donate reminder"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
