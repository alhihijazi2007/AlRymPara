import React from 'react';
import { useInView } from '../hooks/useInView.js';

export default function OliveSanctuary() {
  const { ref, isVisible } = useInView(0.15);

  return (
    <section id="sanctuary" className="w-full bg-[#ECF9F1]/65 py-24 sm:py-28 border-t border-[#33B864]/15">
      <div
        ref={ref}
        className={`max-w-7xl mx-auto px-6 sm:px-10 md:px-14 grid grid-cols-1 lg:grid-cols-12 items-center gap-12 transition-all duration-1000 ease-out ${
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10'
        }`}
      >
        {/* Prominent Pharmacy Al-Rym Logo Showcase Card */}
        <div className="lg:col-span-5 flex justify-center">
          <div className="relative p-8 sm:p-10 rounded-3xl bg-white border border-[#33B864]/25 shadow-[0_20px_60px_rgba(51,184,100,0.12)] flex flex-col items-center text-center max-w-sm w-full">
            <div className="w-56 h-56 sm:w-64 sm:h-64 rounded-full overflow-hidden border-4 border-[#33B864] shadow-[0_14px_38px_rgba(14,41,26,0.16)] bg-[#1d2e1b]">
              <img
                src="/logo.jpg"
                alt="Pharmacy Al-Rym official olive tree and pharmacy cross logo"
                className="w-full h-full object-cover"
              />
            </div>
            <span className="mt-6 text-xs font-bold uppercase tracking-[0.22em] text-[#33B864]">
              our signature emblem
            </span>
            <p className="mt-2 text-sm text-[#0E291A]/70 leading-relaxed">
              The living olive tree inside our pharmacy in Lebanon — inspiring our calm white and #33B864 emerald design.
            </p>
          </div>
        </div>

        {/* Sanctuary Story */}
        <div className="lg:col-span-7">
          <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#33B864]">
            <span className="w-5 h-[2px] bg-[#33B864] inline-block" />
            rooted in lebanon
          </span>
          <h2 className="mt-4 font-display text-4xl sm:text-5xl font-medium text-[#0E291A] leading-tight">
            a bright emerald space centered around a{' '}
            <span className="italic text-[#33B864]">living olive tree.</span>
          </h2>
          <p className="mt-6 text-base leading-relaxed text-[#0E291A]/75">
            Pharmacy Al-Rym brings together modern botanical face care, precision electrical beauty tools, and fine body rituals in an airy, light-filled space. Our digital showcase highlights our beauty, skincare, fragrance, and wellness devices — never prescription medicaments.
          </p>

          <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-8 border-t border-[#0E291A]/10">
            <div>
              <span className="font-display text-3xl font-semibold text-[#33B864]">face</span>
              <p className="mt-1 text-xs text-[#0E291A]/65">Barrier creams, serums &amp; dermocosmetics</p>
            </div>
            <div>
              <span className="font-display text-3xl font-semibold text-[#33B864]">beauty tools</span>
              <p className="mt-1 text-xs text-[#0E291A]/65">Sonic wands, LED sculptors &amp; ionic steamers</p>
            </div>
            <div>
              <span className="font-display text-3xl font-semibold text-[#33B864]">body</span>
              <p className="mt-1 text-xs text-[#0E291A]/65">Olive botanical oils &amp; fine perfumes</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
