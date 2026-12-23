-- Run only after setup.sql. Order creation requires a trusted payment integration,
-- which is not yet implemented; browser clients cannot insert orders.
begin;

create table public.orders (
  id bigint generated always as identity primary key,
  customer_id uuid references auth.users (id) on delete restrict,
  customer_email text not null check (char_length(customer_email) between 1 and 320),
  recipient_name text not null check (char_length(recipient_name) between 1 and 200),
  phone text not null check (char_length(phone) between 1 and 40),
  delivery_address text not null check (char_length(delivery_address) between 1 and 1000),
  delivery_method text not null default 'home' check (delivery_method in ('home', 'pickup')),
  pickup_carrier text,
  pickup_location_id text,
  subtotal numeric(10, 2) not null check (subtotal >= 0),
  shipping_total numeric(10, 2) not null check (shipping_total >= 0),
  total numeric(10, 2) not null check (total = subtotal + shipping_total),
  paid_at timestamptz not null,
  status text not null default 'to_prepare' check (status in ('to_prepare', 'preparing', 'shipped')),
  tracking_carrier text not null default '' check (char_length(tracking_carrier) <= 100),
  tracking_number text not null default '' check (char_length(tracking_number) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (delivery_method = 'home' and pickup_carrier is null and pickup_location_id is null)
    or (delivery_method = 'pickup' and pickup_carrier is not null and pickup_location_id is not null
        and char_length(pickup_carrier) between 1 and 100
        and char_length(pickup_location_id) between 1 and 100)
  )
);

create index orders_customer_id_id_idx on public.orders (customer_id, id desc);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders (id) on delete cascade,
  product_id bigint references public.products (id) on delete set null,
  product_name text not null check (char_length(product_name) between 1 and 120),
  size text not null default '' check (char_length(size) <= 100),
  color text not null default '' check (char_length(color) <= 100),
  quantity integer not null check (quantity > 0),
  unit_price numeric(10, 2) not null check (unit_price >= 0)
);

create index order_items_order_id_idx on public.order_items (order_id);

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
revoke all on public.orders, public.order_items from public, anon, authenticated;
grant select on public.orders, public.order_items to authenticated;
grant update (status, tracking_carrier, tracking_number) on public.orders to authenticated;

create policy "Customers and admins can read orders"
on public.orders for select to authenticated
using (customer_id = (select auth.uid()) or (select public.is_store_admin()));

create policy "Admins can update order fulfillment"
on public.orders for update to authenticated
using ((select public.is_store_admin()))
with check ((select public.is_store_admin()));

create policy "Customers and admins can read order items"
on public.order_items for select to authenticated
using (exists (select 1 from public.orders where orders.id = order_items.order_id));

create function public.set_order_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = clock_timestamp();
  return new;
end;
$$;

create trigger set_order_updated_at
before update on public.orders
for each row execute function public.set_order_updated_at();

commit;
