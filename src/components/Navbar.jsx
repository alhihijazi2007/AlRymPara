import React, { useEffect, useState } from 'react';

export default function Navbar({ bagCount, onOpenBag, onSelectCategory }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
        scrolled
          ? 'bg-white/90 backdrop-blur-md border-b border-[#33B864]/15 py-3 shadow-[0_6px_28px_rgba(14,41,26,0.05)]'
          : 'bg-white/75 backdrop-blur-sm py-4'
      }`}
    >
      <div className="max-w-7xl mx-auto px-5 sm:px-8 md:px-12 flex items-center justify-between gap-4">
        {/* Pharmacy Al-Rym Logo + Wordmark */}
        <a href="#top" className="inline-flex items-center gap-3 group">
          <span className="w-11 h-11 rounded-full overflow-hidden border-2 border-[#33B864] shadow-[0_4px_14px_rgba(51,184,100,0.22)] bg-[#1c2d19] shrink-0 transition-transform duration-300 group-hover:scale-105">
            <img
              src="/logo.jpg"
              alt="Pharmacy Al-Rym logo"
              className="w-full h-full object-cover object-[50%_34%] scale-125"
            />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-display text-[22px] font-semibold tracking-tight text-[#0E291A]">
              Pharmacy Al-Rym
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#33B864]">
              Lebanon &middot; Botanical Care
            </span>
          </span>
        </a>

        {/* Navigation Links */}
        <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-[#0E291A]/80">
          <a href="#top" className="hover:text-[#33B864] transition-colors">
            emblem
          </a>
          <a href="#categories" className="hover:text-[#33B864] transition-colors">
            categories
          </a>
          <button
            type="button"
            onClick={() => onSelectCategory('face')}
            className="hover:text-[#33B864] transition-colors cursor-pointer"
          >
            face
          </button>
          <button
            type="button"
            onClick={() => onSelectCategory('beauty tools')}
            className="hover:text-[#33B864] transition-colors cursor-pointer"
          >
            beauty tools
          </button>
          <button
            type="button"
            onClick={() => onSelectCategory('body')}
            className="hover:text-[#33B864] transition-colors cursor-pointer"
          >
            body
          </button>
          <a href="#sanctuary" className="hover:text-[#33B864] transition-colors">
            our olive tree
          </a>
        </nav>

        {/* Bag Button */}
        <button
          type="button"
          onClick={onOpenBag}
          className="btn-primary inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-[#33B864] text-white text-xs sm:text-sm font-medium cursor-pointer"
        >
          <span>bag</span>
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-white text-[#0E291A] text-[11px] font-bold inline-flex items-center justify-center">
            {bagCount}
          </span>
        </button>
      </div>
    </header>
  );
}
