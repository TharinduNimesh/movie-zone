import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Heart, Sparkles, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useVideoModalState } from "../../context/VideoModalContext";
import { isLowRamOrReducedMotion } from "../../utils/downloadCache";

const DISMISS_KEY = "mz:donate_peek_dismissed";
const INITIAL_DELAY_MS = 6000;
const VISIBLE_DURATION_MS = 7000;
const HIDDEN_INTERVAL_MS = 38000;

const CUTE_PROMPTS = [
  { title: "Buy us a popcorn?", sub: "Keep MovieZone free & cozy" },
  { title: "Enjoying the vibe?", sub: "Fuel our fast servers ♥" },
  { title: "Love MovieZone?", sub: "Drop a tiny tip ✨" },
];

/** Cute kawaii popcorn-cup mascot that peeks out and smiles happily on hover */
function CutePopcornMascot({
  hovered,
  reduceMotion,
}: {
  hovered: boolean;
  reduceMotion: boolean;
}) {
  return (
    <motion.div
      animate={
        reduceMotion
          ? undefined
          : hovered
          ? { y: [0, -3, 0], rotate: [0, -6, 6, 0] }
          : { y: [0, -1.8, 0] }
      }
      transition={
        hovered
          ? { duration: 0.55, ease: "easeInOut" }
          : { duration: 2.6, repeat: Infinity, ease: "easeInOut" }
      }
      className="relative h-10 w-10 shrink-0 flex items-center justify-center"
    >
      {/* Soft warm glow behind mascot */}
      <span className="absolute inset-0.5 rounded-full bg-gradient-to-br from-rose-400/35 via-fuchsia-400/25 to-amber-300/30 blur-sm" />

      {/* Floating mini heart on hover */}
      <AnimatePresence>
        {hovered && !reduceMotion && (
          <motion.span
            initial={{ opacity: 0, y: 4, scale: 0.6 }}
            animate={{ opacity: 1, y: -11, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.5 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="pointer-events-none absolute -top-1 right-0 z-10"
          >
            <Heart className="h-3 w-3 text-rose-300 fill-rose-400 drop-shadow-[0_0_6px_rgba(251,113,133,0.9)]" />
          </motion.span>
        )}
      </AnimatePresence>

      <svg
        viewBox="0 0 44 44"
        fill="none"
        aria-hidden="true"
        className="relative h-10 w-10 drop-shadow-[0_4px_10px_rgba(244,114,182,0.35)]"
      >
        {/* Fluffy popcorn puffs on top */}
        <circle cx="15" cy="14" r="5" fill="#FFF7D6" />
        <circle cx="22" cy="11.5" r="5.5" fill="#FFFBEB" />
        <circle cx="29" cy="14" r="5" fill="#FEF08A" />
        <circle cx="18.5" cy="16" r="4.5" fill="#FEF3C7" />
        <circle cx="26" cy="16" r="4.5" fill="#FFFBEB" />

        {/* Cute striped popcorn bucket */}
        <path
          d="M11 18.5C11 17.67 11.67 17 12.5 17H31.5C32.33 17 33 17.67 33 18.5L30.6 35.2C30.38 36.8 29.01 38 27.4 38H16.6C14.99 38 13.62 36.8 13.4 35.2L11 18.5Z"
          fill="url(#mzPopcornGrad)"
          stroke="rgba(255,255,255,0.45)"
          strokeWidth="1.1"
        />

        {/* Soft pastel stripes */}
        <path
          d="M16.2 17.5L17.4 37.5"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M27.8 17.5L26.6 37.5"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />

        {/* Kawaii face */}
        {hovered ? (
          <>
            {/* Happy ^ ^ eyes */}
            <path
              d="M16.3 26.8C16.9 25.5 18.3 25.5 18.9 26.8"
              stroke="#2A1220"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M25.1 26.8C25.7 25.5 27.1 25.5 27.7 26.8"
              stroke="#2A1220"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        ) : (
          <>
            {/* Cute glossy eyes */}
            <circle cx="17.6" cy="26.4" r="1.55" fill="#2A1220" />
            <circle cx="26.4" cy="26.4" r="1.55" fill="#2A1220" />
            <circle cx="18.1" cy="25.9" r="0.55" fill="#FFFFFF" />
            <circle cx="26.9" cy="25.9" r="0.55" fill="#FFFFFF" />
          </>
        )}

        {/* Rosy cheeks */}
        <ellipse cx="14.7" cy="28.6" rx="1.7" ry="1" fill="#FDA4AF" opacity="0.85" />
        <ellipse cx="29.3" cy="28.6" rx="1.7" ry="1" fill="#FDA4AF" opacity="0.85" />

        {/* Tiny smile */}
        <path
          d="M20.2 28.8C21 30 23 30 23.8 28.8"
          stroke="#2A1220"
          strokeWidth="1.4"
          strokeLinecap="round"
        />

        <defs>
          <linearGradient
            id="mzPopcornGrad"
            x1="12"
            y1="17"
            x2="32"
            y2="38"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#FB7185" />
            <stop offset="0.55" stopColor="#EC4899" />
            <stop offset="1" stopColor="#C026D3" />
          </linearGradient>
        </defs>
      </svg>
    </motion.div>
  );
}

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
  const [isHovered, setIsHovered] = useState(false);
  const [promptIndex, setPromptIndex] = useState(0);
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
        if (isHoveredRef.current) {
          scheduleHide();
          return;
        }
        setIsPeeking(false);
        setIsHovered(false);
        scheduleShow(HIDDEN_INTERVAL_MS);
      }, VISIBLE_DURATION_MS);
    };

    const scheduleShow = (delay: number) => {
      showTimer = window.setTimeout(() => {
        if (cancelled || document.hidden) {
          if (!cancelled) scheduleShow(HIDDEN_INTERVAL_MS);
          return;
        }
        setPromptIndex((prev) => (prev + 1) % CUTE_PROMPTS.length);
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

  const prompt = CUTE_PROMPTS[promptIndex];

  return (
    <div className="pointer-events-none fixed right-0 bottom-24 lg:bottom-8 z-30 overflow-visible pl-6 py-3">
      <AnimatePresence>
        {isPeeking && (
          <motion.div
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { x: "110%", opacity: 0, rotate: 2 }
            }
            animate={{ x: 0, opacity: 1, rotate: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { x: "110%", opacity: 0, rotate: 2 }
            }
            whileHover={reduceMotion ? undefined : { x: -4 }}
            transition={{
              type: "spring",
              stiffness: 320,
              damping: 24,
              mass: 0.8,
            }}
            onMouseEnter={() => {
              isHoveredRef.current = true;
              setIsHovered(true);
            }}
            onMouseLeave={() => {
              isHoveredRef.current = false;
              setIsHovered(false);
            }}
            className="pointer-events-auto relative flex items-center gap-2 rounded-l-[28px] bg-[#14101c]/78 backdrop-blur-2xl border border-r-0 border-rose-200/25 pl-2.5 pr-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_16px_42px_-10px_rgba(244,114,182,0.5)]"
          >
            {/* Subtle pastel shimmer accent inside the glass pill */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-l-[28px] bg-gradient-to-r from-rose-500/[0.14] via-fuchsia-500/[0.08] to-amber-300/[0.08]"
            />

            <button
              type="button"
              onClick={() => navigate("/donate")}
              className="relative z-10 flex items-center gap-2 text-left focus:outline-none group"
            >
              <CutePopcornMascot
                hovered={isHovered}
                reduceMotion={reduceMotion}
              />

              <span className="flex flex-col leading-tight pr-1">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-white whitespace-nowrap">
                  <span>{prompt.title}</span>
                  <Sparkles className="h-3 w-3 text-amber-200/90 group-hover:rotate-12 transition-transform" />
                </span>
                <span className="text-[10px] text-rose-200/85 whitespace-nowrap">
                  {prompt.sub}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Hide donate reminder"
              className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-white/15 hover:text-white transition-colors"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
