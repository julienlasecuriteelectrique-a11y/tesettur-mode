-- Run once after setup.sql, only when the shop confirms the initial quantities.
begin;

create table public.product_inventory (
  product_id bigint primary key references public.products (id) on delete cascade,
  quantities jsonb not null default '{}'::jsonb,
  revision bigint not null default 1
);

alter table public.product_inventory enable row level security;
revoke all on public.product_inventory from public, anon, authenticated;
grant select, insert on public.product_inventory to authenticated;
grant update (quantities) on public.product_inventory to authenticated;

create policy "Admins can read product inventory"
on public.product_inventory for select to authenticated
using ((select public.is_store_admin()));
create policy "Admins can insert product inventory"
on public.product_inventory for insert to authenticated
with check ((select public.is_store_admin()));
create policy "Admins can update product inventory"
on public.product_inventory for update to authenticated
using ((select public.is_store_admin()))
with check ((select public.is_store_admin()));

create function public.validate_product_inventory()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed_sizes text[];
begin
  select case when cardinality(sizes) > 0 then sizes else array['Taille unique'] end
  into allowed_sizes from public.products where id = new.product_id;
  if not found then
    raise exception 'Product not found';
  end if;
  if jsonb_typeof(new.quantities) <> 'object' then
    raise exception 'Inventory must be an object';
  end if;
  if exists (
    select 1 from jsonb_each(new.quantities) as entry
    where not exists (select 1 from unnest(allowed_sizes) as allowed(size) where allowed.size = entry.key)
       or case
            when jsonb_typeof(entry.value) = 'number'
                 and entry.value::text ~ '^(0|[1-9][0-9]{0,6})$'
            then (entry.value::text)::numeric > 1000000
            else true
          end
  ) then
    raise exception 'Invalid size or quantity';
  end if;
  if tg_op = 'UPDATE' then
    new.revision = old.revision + 1;
  else
    new.revision = 1;
  end if;
  return new;
end;
$$;

create trigger validate_product_inventory
before insert or update on public.product_inventory
for each row execute function public.validate_product_inventory();

insert into public.product_inventory (product_id, quantities)
select products.id, jsonb_object_agg(sizes.size, 1)
from public.products
cross join lateral unnest(
  case when cardinality(products.sizes) > 0 then products.sizes else array['Taille unique'] end
) as sizes(size)
group by products.id;

commit;
