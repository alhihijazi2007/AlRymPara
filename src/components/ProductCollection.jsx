import React, { useState } from 'react';
import { useInView } from '../hooks/useInView.js';

export const PRODUCTS = [
  {
    id: 'olive-hydra-cream',
    name: 'olive leaf hydra barrier cream',
    category: 'face',
    subtitle: '50 ml · cold-pressed olive polyphenols & ceramides',
    price: 38,
    image: '/images/face-serum.jpg',
    notes: 'Restores skin barrier calm with Mediterranean olive leaf extract, plant squalane, and biomimetic ceramides.'
  },
  {
    id: 'vitc-glow-serum',
    name: 'éclat vitamin c brightening drops',
    category: 'face',
    subtitle: '30 ml · 15% stabilized vitamin c & olive essence',
    price: 52,
    image: '/images/clinical-care.jpg',
    notes: 'Featherlight daily clinical radiance serum designed for luminous, even-toned skin in Mediterranean sun.'
  },
  {
    id: 'lumina-sonic-wand',
    name: 'lumina sonic & led facial sculptor',
    category: 'beauty tools',
    subtitle: 'usb-c · microcurrent + dual emerald & red led',
    price: 115,
    image: '/images/ritual-lab.jpg',
    notes: 'Precision ergonomic electrical beauty wand combining gentle thermal infusion, microcurrent lift, and soothing LED light.'
  },
  {
    id: 'nano-ionic-mister',
    name: 'nano-mist ultrasonic facial steamer',
    category: 'beauty tools',
    subtitle: 'portable ionic mist · 120 khz cold hydration',
    price: 46,
    image: '/images/clinical-care.jpg',
    notes: 'Pocket-sized electrical nano-mister transforming mineral water into ultra-fine hydration clouds over skin.'
  },
  {
    id: 'cedre-olive-oil',
    name: 'botanical olive & neroli body oil',
    category: 'body',
    subtitle: '100 ml · silky dry botanical oil & fine fragrance',
    price: 64,
    image: '/images/olive-oil.jpg',
    notes: 'Cold-pressed Lebanese olive botanical oil perfumed with orange blossom neroli and warm Mount Lebanon cedar.'
  },
  {
    id: 'damask-body-souffle',
    name: 'damask rose & olive body soufflé',
    category: 'body',
    subtitle: '200 ml · whipped botanical moisture & perfume veil',
    price: 48,
    image: '/images/face-serum.jpg',
    notes: 'Airy whipped body balm infused with Bekaa damask rose distillate and rich olive squalane.'
  }
];

const TABS = ['all', 'face', 'beauty tools', 'body'];

export default function ProductCollection({ activeCategory, onSelectCategory, onAddToBag }) {
  const { ref, isVisible } = useInView(0.1);
  const [addedId, setAddedId] = useState(null);
  const [quickItem, setQuickItem] = useState(null);

  const visibleProducts =
    activeCategory === 'all'
      ? PRODUCTS
      : PRODUCTS.filter((p) => p.category === activeCategory);

  function handleAdd(product) {
    onAddToBag(product);
    setAddedId(product.id);
    setTimeout(() => {
      setAddedId((cur) => (cur === product.id ? null : cur));
    }, 1100);
  }

  return (
    <section id="products" className="w-full bg-white py-24 sm:py-32">
      <div className="max-w-7xl mx-auto px-6 sm:px-10 md:px-14">
        {/* Section Header + Category Filter Pills */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-12 border-b border-[#0E291A]/10">
          <div>
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#33B864]">
              <span className="w-5 h-[2px] bg-[#33B864] inline-block" />
              curated showcase · zero medicaments
            </span>
            <h2 className="mt-3 font-display text-4xl sm:text-5xl font-medium text-[#0E291A]">
              pharmacy al-rym <span className="italic text-[#33B864]">collection</span>
            </h2>
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter products">
            {TABS.map((tab) => {
              const isAct = activeCategory === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={isAct}
                  onClick={() => onSelectCategory(tab)}
                  className={`px-5 py-2.5 rounded-full text-xs sm:text-sm font-medium transition-all duration-300 cursor-pointer ${
                    isAct
                      ? 'bg-[#33B864] text-white shadow-[0_6px_20px_rgba(51,184,100,0.28)]'
                      : 'bg-[#ECF9F1] text-[#0E291A] hover:bg-[#33B864]/15'
                  }`}
                >
                  {tab}
                </button>
              );
            })}
          </div>
        </div>

        {/* Product Grid with One-Shot IntersectionObserver Motion */}
        <div
          ref={ref}
          className={`mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 transition-all duration-1000 ease-out ${
            isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-12'
          }`}
        >
          {visibleProducts.map((product, index) => (
            <article
              key={product.id}
              style={{ transitionDelay: `${index * 120}ms` }}
              className={`group flex flex-col bg-white rounded-2xl border border-[#0E291A]/10 overflow-hidden transition-all duration-500 hover:border-[#33B864] hover:shadow-[0_18px_46px_rgba(14,41,26,0.08)] hover:-translate-y-1.5 ${
                isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
              }`}
            >
              <div
                onClick={() => setQuickItem(product)}
                className="relative h-64 w-full overflow-hidden bg-[#F4FAF6] cursor-pointer"
              >
                <img
                  src={product.image}
                  alt={product.name}
                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
                <span className="absolute top-4 left-4 px-3.5 py-1 rounded-full bg-white/90 backdrop-blur-sm text-[11px] font-semibold lowercase tracking-wide text-[#0E291A] border border-[#33B864]/25">
                  {product.category}
                </span>
                <span className="absolute bottom-4 right-4 px-3.5 py-1.5 rounded-full bg-white/90 text-[#0E291A] text-xs font-medium opacity-0 translate-y-2 transition-all duration-300 group-hover:opacity-100 group-hover:translate-y-0">
                  quick view
                </span>
              </div>

              <div className="p-6 flex flex-col flex-1">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#33B864]">
                  {product.subtitle}
                </span>
                <h3 className="mt-2 font-display text-2xl font-medium text-[#0E291A] lowercase">
                  {product.name}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#0E291A]/65 flex-1">
                  {product.notes}
                </p>

                <div className="mt-6 pt-5 border-t border-[#0E291A]/8 flex items-center justify-between gap-4">
                  <span className="font-display text-2xl font-semibold text-[#0E291A]">
                    ${product.price.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAdd(product)}
                    className={`btn-primary px-6 py-2.5 rounded-full text-xs font-medium cursor-pointer ${
                      addedId === product.id
                        ? 'bg-[#0E291A] text-white'
                        : 'bg-[#33B864] text-white'
                    }`}
                  >
                    {addedId === product.id ? 'added ✓' : 'add to bag'}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      {/* Quick View Modal */}
      {quickItem && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setQuickItem(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-[#33B864]/20 grid grid-cols-1 md:grid-cols-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-64 md:h-auto bg-[#F4FAF6]">
              <img
                src={quickItem.image}
                alt={quickItem.name}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-7 flex flex-col justify-between gap-5">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.16em] text-[#33B864]">
                    {quickItem.category}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickItem(null)}
                    className="w-8 h-8 rounded-full border border-[#0E291A]/15 flex items-center justify-center text-lg text-[#0E291A] hover:border-[#33B864] cursor-pointer"
                    aria-label="Close quick view"
                  >
                    &times;
                  </button>
                </div>
                <h3 className="mt-3 font-display text-3xl font-medium text-[#0E291A] lowercase">
                  {quickItem.name}
                </h3>
                <p className="mt-1 text-xs text-[#0E291A]/55">{quickItem.subtitle}</p>
                <p className="mt-4 text-sm leading-relaxed text-[#0E291A]/75">{quickItem.notes}</p>
              </div>
              <div className="flex items-center justify-between pt-4 border-t border-[#0E291A]/10">
                <span className="font-display text-2xl font-semibold text-[#0E291A]">
                  ${quickItem.price.toFixed(2)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    handleAdd(quickItem);
                    setQuickItem(null);
                  }}
                  className="btn-primary px-7 py-3 rounded-full bg-[#33B864] text-white text-sm font-medium cursor-pointer"
                >
                  add to bag
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
