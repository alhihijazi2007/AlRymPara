import React from 'react';

export default function Footer() {
  return (
    <footer className="w-full bg-white border-t border-[#0E291A]/10 py-14">
      <div className="max-w-7xl mx-auto px-6 sm:px-10 md:px-14 flex flex-col sm:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-3.5">
          <span className="w-10 h-10 rounded-full overflow-hidden border-2 border-[#33B864] bg-[#1c2d19] shrink-0">
            <img
              src="/logo.jpg"
              alt="Pharmacy Al-Rym logo"
              className="w-full h-full object-cover object-[50%_34%] scale-125"
            />
          </span>
          <div>
            <p className="font-display text-xl font-semibold text-[#0E291A]">Pharmacy Al-Rym</p>
            <p className="text-xs text-[#0E291A]/55">Lebanon &middot; Skincare, Beauty Tools &amp; Body Care</p>
          </div>
        </div>

        <div className="flex items-center gap-6 text-xs text-[#0E291A]/60">
          <a href="#top" className="hover:text-[#33B864] transition-colors">
            back to top &uarr;
          </a>
          <span>&copy; 2026 Pharmacy Al-Rym</span>
        </div>
      </div>
    </footer>
  );
}
