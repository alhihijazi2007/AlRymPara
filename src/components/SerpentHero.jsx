import React, { useEffect, useRef } from 'react';
import Hygieia3D from './Hygieia3D.jsx';

export default function SerpentHero({ onExploreCategories }) {
  const trackRef = useRef(null);
  const logoWrapRef = useRef(null);
  const progressRef = useRef(0);
  const pointerRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;

    function onScroll() {
      const rect = track.getBoundingClientRect();
      const scrollable = Math.max(1, rect.height - window.innerHeight);
      progressRef.current = Math.max(0, Math.min(1, -rect.top / scrollable));
    }

    function onPointerMove(e) {
      pointerRef.current.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointerRef.current.y = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    }

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    function loop() {
      rafId = requestAnimationFrame(loop);
      if (logoWrapRef.current && !reducedMotion) {
        const p = progressRef.current;
        const sc = 1.0 + p * 0.04;
        const tx = -pointerRef.current.x * 6;
        const ty = -pointerRef.current.y * 5;
        logoWrapRef.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(4)})`;
      }
    }
    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return (
    <section id="top" ref={trackRef} className="relative min-h-[240vh] bg-white">
      <div className="sticky top-0 h-screen w-full overflow-hidden bg-white flex items-center">
        {/* =================================================================
            LEFT 2/3 BACKGROUND: Crystal-clear, uncropped Pharmacy Al-Rym logo
            (+ cross with the olive tree inside clearly visible behind the words)
            feathered smoothly into pure white on the right for the fixed chalice
        ================================================================= */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-full lg:w-[66.6667%] overflow-hidden bg-[#22341f]"
          style={{
            WebkitMaskImage:
              'linear-gradient(90deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,1) 66%, rgba(0,0,0,0.55) 84%, rgba(0,0,0,0) 100%)',
            maskImage:
              'linear-gradient(90deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,1) 66%, rgba(0,0,0,0.55) 84%, rgba(0,0,0,0) 100%)'
          }}
        >
          {/* Full uncropped Pharmacy Al-Rym Logo so the mint (+) cross & olive tree are 100% visible */}
          <div
            ref={logoWrapRef}
            className="absolute inset-0 flex items-center justify-center lg:justify-end pt-14 pb-6 lg:pr-[10%] will-change-transform"
          >
            <img
              src="/logo.jpg"
              alt=""
              className="h-[84%] max-h-[760px] w-auto max-w-none object-contain select-none"
            />
          </div>

          {/* Gentle luminous white blend strictly on outer edges — leaves the (+) cross & olive tree razor sharp! */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(90deg, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0.22) 34%, rgba(255,255,255,0.04) 58%, rgba(255,255,255,0.68) 86%, rgba(255,255,255,1) 100%)'
            }}
          />

          {/* Soft white blend at very top (under navbar) and bottom edge */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(255,255,255,0.92) 0%, rgba(255,255,255,0.12) 13%, rgba(255,255,255,0) 24%, rgba(255,255,255,0) 86%, rgba(255,255,255,0.92) 100%)'
            }}
          />
        </div>

        {/* =================================================================
            FOREGROUND 2/3 + 1/3 SPLIT STAGE
        ================================================================= */}
        <div className="relative z-10 w-full max-w-[1440px] mx-auto px-6 sm:px-10 md:px-14 pt-20 grid grid-cols-1 lg:grid-cols-12 items-center gap-6 lg:gap-4 h-full">
          {/* LEFT 2/3: Clean editorial words floating directly in front of the clear logo (no blurry box hiding the tree!) */}
          <div className="lg:col-span-7 flex flex-col items-start justify-center py-6">
            <span className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-white/92 border border-[#33B864]/40 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#1D8744] shadow-[0_6px_22px_rgba(14,41,26,0.10)]">
              <span className="w-2 h-2 rounded-full bg-[#33B864]" />
              Pharmacy Al-Rym &middot; Lebanon
            </span>

            <h1
              className="mt-5 font-display text-5xl sm:text-6xl xl:text-[78px] font-semibold tracking-tight leading-[1.01] text-[#092213]"
              style={{
                textShadow:
                  '0 2px 26px rgba(255,255,255,0.95), 0 0 12px rgba(255,255,255,0.85)'
              }}
            >
              where nature heals,
              <br />
              <span
                className="italic text-[#33B864]"
                style={{
                  textShadow:
                    '0 2px 24px rgba(255,255,255,0.98), 0 1px 6px rgba(255,255,255,0.9)'
                }}
              >
                beauty awakens.
              </span>
            </h1>

            <p
              className="mt-5 max-w-md text-sm sm:text-base font-medium leading-relaxed text-[#092213]"
              style={{
                textShadow:
                  '0 1px 18px rgba(255,255,255,0.98), 0 0 8px rgba(255,255,255,0.92)'
              }}
            >
              Rooted around a living olive tree at the heart of our pharmacy in Lebanon — curating face skincare, beauty tools, and botanical body rituals.
            </p>

            {/* Primary Actions (clean, zero progress/loading bars) */}
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onExploreCategories}
                className="btn-primary px-8 py-3.5 rounded-full bg-[#33B864] text-white text-sm font-medium cursor-pointer"
              >
                explore categories
              </button>
              <a
                href="#products"
                className="px-7 py-3.5 rounded-full bg-white/95 border border-[#092213]/15 text-[#092213] text-sm font-medium hover:border-[#33B864] hover:text-[#33B864] transition-colors shadow-[0_6px_20px_rgba(14,41,26,0.08)]"
              >
                shop collection
              </a>
            </div>
          </div>

          {/* RIGHT 1/3 (pure white stage): FIXED Alabaster Marble Chalice + Realistic 3D Emerald Serpent Coiling Bottom -> Top on Scroll */}
          <div className="lg:col-span-5 relative flex items-center justify-center h-[46vh] sm:h-[56vh] lg:h-[84vh]">
            {/* Soft radial #33B864 studio aura behind the fixed marble chalice */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(56% 56% at 50% 50%, rgba(51, 184, 100, 0.11) 0%, rgba(255, 255, 255, 0) 74%)'
              }}
            />
            <div className="relative w-full h-full">
              <Hygieia3D progressRef={progressRef} pointerRef={pointerRef} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
