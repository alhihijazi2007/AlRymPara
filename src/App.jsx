import React, { useState } from 'react';
import Navbar from './components/Navbar.jsx';
import SerpentHero from './components/SerpentHero.jsx';
import Categories from './components/Categories.jsx';
import ProductCollection from './components/ProductCollection.jsx';
import OliveSanctuary from './components/OliveSanctuary.jsx';
import Footer from './components/Footer.jsx';

export default function App() {
  const [activeCategory, setActiveCategory] = useState('all');
  const [bagOpen, setBagOpen] = useState(false);
  const [bagItems, setBagItems] = useState([]);
  const [reserved, setReserved] = useState(false);

  const bagCount = bagItems.reduce((sum, item) => sum + item.qty, 0);
  const bagSubtotal = bagItems.reduce((sum, item) => sum + item.price * item.qty, 0);

  function handleSelectCategory(cat) {
    setActiveCategory(cat);
    const el = document.getElementById('products');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  function handleExploreCategories() {
    const el = document.getElementById('categories');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  function handleAddToBag(product) {
    setBagItems((prev) => {
      const existing = prev.find((p) => p.id === product.id);
      if (existing) {
        return prev.map((p) => (p.id === product.id ? { ...p, qty: p.qty + 1 } : p));
      }
      return [...prev, { ...product, qty: 1 }];
    });
  }

  function handleQtyChange(id, delta) {
    setBagItems((prev) =>
      prev
        .map((item) => (item.id === id ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0)
    );
  }

  return (
    <div className="min-h-screen bg-white text-[#0E291A]">
      <Navbar
        bagCount={bagCount}
        onOpenBag={() => setBagOpen(true)}
        onSelectCategory={handleSelectCategory}
      />

      <main>
        {/* Scroll-animated Bowl of Hygieia serpent + Pharmacy Al-Rym logo hero */}
        <SerpentHero onExploreCategories={handleExploreCategories} />

        {/* Exact Categories section with 3 full-height video cards & vertical titles */}
        <Categories onShopCategory={handleSelectCategory} />

        {/* Interactive product showcase connected directly to Categories */}
        <ProductCollection
          activeCategory={activeCategory}
          onSelectCategory={setActiveCategory}
          onAddToBag={handleAddToBag}
        />

        {/* Pharmacy Al-Rym Logo & Olive Tree Sanctuary */}
        <OliveSanctuary />
      </main>

      <Footer />

      {/* Slide-Over Shopping Bag Drawer */}
      {bagOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex justify-end"
          onClick={() => setBagOpen(false)}
        >
          <aside
            className="w-full max-w-md bg-white h-full p-7 flex flex-col justify-between shadow-2xl border-l border-[#33B864]/20"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between pb-5 border-b border-[#0E291A]/10">
                <h2 className="font-display text-3xl font-medium text-[#0E291A]">your bag</h2>
                <button
                  type="button"
                  onClick={() => setBagOpen(false)}
                  className="w-9 h-9 rounded-full border border-[#0E291A]/15 flex items-center justify-center text-xl hover:border-[#33B864] cursor-pointer"
                  aria-label="Close bag"
                >
                  &times;
                </button>
              </div>

              <div className="mt-6 space-y-4 overflow-y-auto max-h-[60vh] pr-1">
                {bagItems.length === 0 ? (
                  <p className="text-sm text-[#0E291A]/60 py-10">
                    Your bag is currently empty. Select a product from face, beauty tools, or body care.
                  </p>
                ) : (
                  bagItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 pb-4 border-b border-[#0E291A]/8"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={item.image}
                          alt={item.name}
                          className="w-14 h-14 rounded-xl object-cover bg-[#F4FAF6] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-sm text-[#0E291A] truncate lowercase">
                            {item.name}
                          </p>
                          <p className="text-xs text-[#33B864] font-semibold">
                            ${item.price.toFixed(2)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleQtyChange(item.id, -1)}
                          className="w-7 h-7 rounded-full border border-[#0E291A]/20 text-sm flex items-center justify-center cursor-pointer"
                        >
                          &minus;
                        </button>
                        <span className="text-sm font-medium w-5 text-center">{item.qty}</span>
                        <button
                          type="button"
                          onClick={() => handleQtyChange(item.id, 1)}
                          className="w-7 h-7 rounded-full border border-[#0E291A]/20 text-sm flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="pt-5 border-t border-[#0E291A]/10 space-y-4">
              <div className="flex items-center justify-between font-display text-2xl">
                <span>subtotal</span>
                <span className="font-semibold">${bagSubtotal.toFixed(2)}</span>
              </div>
              <button
                type="button"
                disabled={bagItems.length === 0}
                onClick={() => {
                  setReserved(true);
                  setTimeout(() => {
                    setReserved(false);
                    setBagOpen(false);
                  }, 1500);
                }}
                className="btn-primary w-full py-3.5 rounded-full bg-[#33B864] text-white text-sm font-medium disabled:opacity-45 cursor-pointer"
              >
                {reserved ? 'reserved at pharmacy al-rym ✓' : 'reserve in-store pickup'}
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
