-- ============================================================================
-- AL-RYM PARA — LOCKED SUPABASE POSTGRES SCHEMA & ROW-LEVEL SECURITY (RLS)
-- ============================================================================
-- Status: Ready-to-deploy template. Currently NO Supabase/Firebase DB is wired.
-- When connecting Supabase later:
--   1. Put SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY ONLY inside:
--        - local: .env/secrets.env (gitignored)
--        - prod:  Vercel -> Settings -> Environment Variables -> "Sensitive"
--   2. NEVER put service_role keys in index.html, admin.html, or VITE_* vars.
--   3. Always use parameterized queries (supabase-js / pg $1,$2 placeholders).
-- ============================================================================

-- 1) Public catalog table (read-only for visitors; writes strictly server-side)
create table if not exists public.products (
  id text primary key,
  name text not null,
  description text not null default '',
  brand text not null,
  category text not null,
  vol text not null default '',
  price numeric(10, 2) not null default 0 check (price >= 0),
  discount_price numeric(10, 2) check (discount_price is null or discount_price >= 0),
  stock integer not null default 0 check (stock >= 0),
  in_stock boolean not null default true,
  image text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2) Private customer orders (STRICTLY isolated — zero public reads!)
create table if not exists public.orders (
  id text primary key,
  user_id uuid references auth.users(id) on delete set null,
  customer_name text not null,
  customer_phone text not null,
  fulfillment text not null check (fulfillment in ('delivery', 'pickup')),
  city text not null default '',
  address text not null default '',
  location_url text not null default '',
  payment_method text not null check (payment_method in ('Cash on Delivery', 'Cash on Pickup', 'Whish Money')),
  payment_currency text not null default 'USD' check (payment_currency in ('USD', 'LBP')),
  notes text not null default '',
  items jsonb not null,
  subtotal numeric(10, 2) not null default 0 check (subtotal >= 0),
  delivery_fee numeric(10, 2) not null default 0 check (delivery_fee >= 0),
  has_unpriced_items boolean not null default false,
  currency text not null default '$',
  total numeric(10, 2) not null default 0 check (total >= 0),
  status text not null default 'Pending' check (status in ('Pending', 'Processing', 'Completed', 'Cancelled')),
  source text not null default 'Online Delivery',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3) Private visitor aggregates (NO raw visitor IDs or IPs exposed to clients)
create table if not exists public.daily_visitors (
  day date primary key,
  visitors integer not null default 0 check (visitors >= 0),
  views integer not null default 0 check (views >= 0)
);

-- 4) Store settings (private admin table; public subset served only via server API)
create table if not exists public.store_settings (
  id integer primary key default 1 check (id = 1),
  store_name text not null default 'AL-RYM PARA',
  whatsapp_number text not null default '96181865489',
  instagram_handle text not null default 'alrym_parapharmacy',
  maps_url text not null default '',
  currency text not null default '$' check (currency in ('$', '€', 'LBP')),
  delivery_fee numeric(10, 2) not null default 3 check (delivery_fee >= 0),
  free_delivery_threshold numeric(10, 2) not null default 50 check (free_delivery_threshold >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 1),
  store_notice text not null default '',
  updated_at timestamptz not null default now()
);

-- 5) Server-only revoked admin session IDs
create table if not exists public.revoked_sessions (
  session_id text primary key,
  expires_at timestamptz not null
);

-- ============================================================================
-- LOCK DOWN PRIVILEGES & ENABLE ROW-LEVEL SECURITY (DEFAULT DENY ALL!)
-- ============================================================================
revoke all on table public.products from anon, authenticated;
revoke all on table public.orders from anon, authenticated;
revoke all on table public.daily_visitors from anon, authenticated;
revoke all on table public.store_settings from anon, authenticated;
revoke all on table public.revoked_sessions from anon, authenticated;

alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.daily_visitors enable row level security;
alter table public.store_settings enable row level security;
alter table public.revoked_sessions enable row level security;

alter table public.products force row level security;
alter table public.orders force row level security;
alter table public.daily_visitors force row level security;
alter table public.store_settings force row level security;
alter table public.revoked_sessions force row level security;

-- Public storefront can ONLY read active catalog products (zero writes!)
grant select on table public.products to anon, authenticated;
drop policy if exists "products_public_read" on public.products;
create policy "products_public_read"
  on public.products
  for select
  to anon, authenticated
  using (true);

-- If customer accounts are added later, each authenticated user can ONLY read his OWN orders.
-- Anonymous callers have ZERO access to public.orders.
grant select on table public.orders to authenticated;
drop policy if exists "orders_owner_read_only" on public.orders;
create policy "orders_owner_read_only"
  on public.orders
  for select
  to authenticated
  using (auth.uid() is not null and auth.uid() = user_id);

-- All writes (orders, products CRUD, settings, visitors, revoked_sessions) happen
-- strictly on the server via the private SUPABASE_SERVICE_ROLE_KEY stored in .env/ / Vercel Sensitive env.
