-- TEST ONLY. Do not deploy until the payment and reconciliation service is complete.
-- Requires product-inventory.sql. Reservation expiry alone does not release stock.
begin;

create table public.stock_reservations (
  id uuid primary key,
  items jsonb not null,
  status text not null check (status in ('held', 'committed', 'released')),
  expires_at timestamptz not null
);

create table public.stock_reservation_items (
  reservation_id uuid not null references public.stock_reservations(id) on delete cascade,
  product_id bigint not null references public.product_inventory(product_id) on delete restrict,
  size text not null,
  quantity integer not null check (quantity between 1 and 100),
  primary key (reservation_id, product_id, size)
);

create index stock_reservation_items_product_idx on public.stock_reservation_items (product_id, size);
alter table public.stock_reservations enable row level security;
alter table public.stock_reservation_items enable row level security;
revoke all on public.stock_reservations, public.stock_reservation_items from public, anon, authenticated;

create function public.guard_reserved_inventory()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.stock_reservation_items i
    join public.stock_reservations r on r.id = i.reservation_id
    where i.product_id = new.product_id and r.status = 'held'
    group by i.size
    having not (new.quantities ? i.size)
       or (new.quantities ->> i.size)::numeric < sum(i.quantity)
  ) then
    raise exception 'Le stock ne peut pas être inférieur aux réservations en cours.';
  end if;
  return new;
end;
$$;

create trigger guard_reserved_inventory
before update of quantities on public.product_inventory
for each row execute function public.guard_reserved_inventory();

create function public.guard_reserved_product_sizes()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.stock_reservation_items i
    join public.stock_reservations r on r.id = i.reservation_id
    where i.product_id = new.id and r.status = 'held'
      and not (i.size = any (case when cardinality(new.sizes) > 0 then new.sizes else array['Taille unique'] end))
  ) then
    raise exception 'Une taille réservée ne peut pas être supprimée.';
  end if;
  return new;
end;
$$;

create trigger guard_reserved_product_sizes
before update of sizes on public.products
for each row execute function public.guard_reserved_product_sizes();

create function public.reserve_checkout_stock(p_id uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item jsonb;
  normalized jsonb;
  existing public.stock_reservations%rowtype;
  available integer;
  held bigint;
  expires timestamptz;
begin
  if p_id is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Panier invalide.';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'product_id') is distinct from 'number'
       or (item->>'product_id') !~ '^[1-9][0-9]{0,15}$'
       or (item->>'product_id')::numeric > 9007199254740991
       or jsonb_typeof(item->'size') is distinct from 'string'
       or char_length(item->>'size') not between 1 and 100
       or jsonb_typeof(item->'quantity') is distinct from 'number'
       or (item->>'quantity') !~ '^[1-9][0-9]{0,2}$'
       or (item->>'quantity')::integer > 100 then
      raise exception 'Article invalide.';
    end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(p_items) e
    group by (e->>'product_id')::bigint, e->>'size' having count(*) > 1
  ) then
    raise exception 'Taille en double dans le panier.';
  end if;
  select jsonb_agg(jsonb_build_object('product_id', (e->>'product_id')::bigint,
    'size', e->>'size', 'quantity', (e->>'quantity')::integer)
    order by (e->>'product_id')::bigint, e->>'size')
  into normalized from jsonb_array_elements(p_items) e;

  insert into public.stock_reservations (id, items, status, expires_at)
  values (p_id, normalized, 'held', clock_timestamp() + interval '30 minutes')
  on conflict (id) do nothing;
  if not found then
    select * into existing from public.stock_reservations where id = p_id for update;
    if existing.items <> normalized then
      raise exception 'Identifiant de réservation déjà utilisé pour un autre panier.';
    end if;
    return jsonb_build_object('status', existing.status, 'expires_at', existing.expires_at);
  end if;

  perform p.id from public.products p
  where p.id in (select (e->>'product_id')::bigint from jsonb_array_elements(normalized) e)
  order by p.id for share;
  perform s.product_id from public.product_inventory s
  where s.product_id in (select (e->>'product_id')::bigint from jsonb_array_elements(normalized) e)
  order by s.product_id for update;

  for item in select value from jsonb_array_elements(normalized) loop
    select (s.quantities->>(item->>'size'))::integer into available
    from public.product_inventory s join public.products p on p.id = s.product_id
    where s.product_id = (item->>'product_id')::bigint and p.is_published
      and (item->>'size') = any (case when cardinality(p.sizes) > 0 then p.sizes else array['Taille unique'] end);
    if not found or available is null then
      raise exception 'Stock non renseigné ou article indisponible.';
    end if;
    select coalesce(sum(i.quantity), 0) into held
    from public.stock_reservation_items i
    join public.stock_reservations r on r.id = i.reservation_id
    where i.product_id = (item->>'product_id')::bigint and i.size = item->>'size'
      and r.status = 'held';
    if available - held < (item->>'quantity')::integer then
      raise exception 'Stock disponible insuffisant.';
    end if;
    insert into public.stock_reservation_items (reservation_id, product_id, size, quantity)
    values (p_id, (item->>'product_id')::bigint, item->>'size', (item->>'quantity')::integer);
  end loop;

  expires := clock_timestamp() + interval '30 minutes';
  update public.stock_reservations set expires_at = expires where id = p_id;
  return jsonb_build_object('status', 'held', 'expires_at', expires);
end;
$$;

create function public.confirm_checkout_stock(p_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  current_status text;
  item record;
begin
  select status into current_status from public.stock_reservations where id = p_id for update;
  if not found then raise exception 'Réservation introuvable.'; end if;
  if current_status = 'committed' then return current_status; end if;
  if current_status <> 'held' then raise exception 'Réservation déjà libérée.'; end if;

  perform s.product_id from public.product_inventory s
  where s.product_id in (select i.product_id from public.stock_reservation_items i where i.reservation_id = p_id)
  order by s.product_id for update;
  update public.stock_reservations set status = 'committed' where id = p_id;
  for item in select * from public.stock_reservation_items where reservation_id = p_id order by product_id, size loop
    update public.product_inventory
    set quantities = jsonb_set(quantities, array[item.size],
      to_jsonb((quantities->>item.size)::integer - item.quantity))
    where product_id = item.product_id
      and (quantities->>item.size)::integer >= item.quantity;
    if not found then raise exception 'Stock réservé indisponible.'; end if;
  end loop;
  delete from public.stock_reservation_items where reservation_id = p_id;
  return 'committed';
end;
$$;

create function public.release_checkout_stock(p_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  current_status text;
begin
  select status into current_status from public.stock_reservations where id = p_id for update;
  if not found then raise exception 'Réservation introuvable.'; end if;
  if current_status = 'released' then return current_status; end if;
  if current_status <> 'held' then raise exception 'Réservation déjà confirmée.'; end if;
  update public.stock_reservations set status = 'released' where id = p_id;
  delete from public.stock_reservation_items where reservation_id = p_id;
  return 'released';
end;
$$;

revoke all on function public.guard_reserved_inventory() from public, anon, authenticated;
revoke all on function public.guard_reserved_product_sizes() from public, anon, authenticated;
revoke all on function public.reserve_checkout_stock(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.confirm_checkout_stock(uuid) from public, anon, authenticated;
revoke all on function public.release_checkout_stock(uuid) from public, anon, authenticated;
grant execute on function public.reserve_checkout_stock(uuid, jsonb) to service_role;
grant execute on function public.confirm_checkout_stock(uuid) to service_role;
grant execute on function public.release_checkout_stock(uuid) to service_role;

commit;
