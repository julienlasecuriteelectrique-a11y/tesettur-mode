-- Run against an isolated database after the order, inventory and checkout scripts.
begin;

insert into public.products (id, name, category, price, images, sizes, is_published)
values (1, 'Article test', 'Test', 20, array['test.jpg'], array['M'], true),
       (2, 'Article seuil', 'Test', 39.99, array['test.jpg'], array['M'], true);
insert into public.product_inventory (product_id, quantities) values (1, '{"M":2}'), (2, '{"M":2}');
insert into auth.users (id, is_anonymous) values
  ('00000000-0000-0000-0000-000000000001', false),
  ('00000000-0000-0000-0000-000000000002', true);

create function public.reject_test_order() returns trigger language plpgsql as $$
begin
  if current_setting('test.fail_order_insert', true) = '1' then raise exception 'Test failure'; end if;
  return new;
end;
$$;
create trigger reject_test_order before insert on public.orders
for each row execute function public.reject_test_order();

do $$
declare
  first_id uuid := '10000000-0000-0000-0000-000000000001';
  second_id uuid := '10000000-0000-0000-0000-000000000002';
  customer uuid := '00000000-0000-0000-0000-000000000001';
  basket jsonb := '[{"product_id":1,"size":"M","quantity":1}]';
  lines jsonb := '[{"product_id":1,"name":"Article test","size":"M","quantity":1,"unit_price_cents":2000}]';
  quote jsonb;
  result bigint;
  failed boolean;
begin
  if has_function_privilege('authenticated',
      'public.finalize_paid_checkout(uuid,text,uuid,text,text,text,text,jsonb,bigint,bigint,timestamptz,text,text,text)', 'execute')
     or has_function_privilege('anon',
      'public.finalize_paid_checkout(uuid,text,uuid,text,text,text,text,jsonb,bigint,bigint,timestamptz,text,text,text)', 'execute')
     or has_function_privilege('authenticated',
      'public.prepare_checkout(uuid,uuid,jsonb,bigint,text,text,text,text,text,text,text)', 'execute')
     or has_function_privilege('authenticated',
      'public.bind_checkout_session(uuid,uuid,text)', 'execute')
     or not has_function_privilege('service_role',
      'public.finalize_paid_checkout(uuid,text,uuid,text,text,text,text,jsonb,bigint,bigint,timestamptz,text,text,text)', 'execute') then
    raise exception 'Unexpected checkout permissions';
  end if;

  quote := public.prepare_checkout(first_id, customer, basket, 500, 'a@example.test',
    'Client test', '0102030405', 'Adresse test', 'home', null, null);
  if quote->'items' <> lines or (quote->>'total_cents')::integer <> 2500 then
    raise exception 'Prepared quote is incorrect';
  end if;
  perform public.bind_checkout_session(first_id, customer, 'cs_test_first');
  perform public.bind_checkout_session(first_id, customer, 'cs_test_first');
  failed := false;
  begin
    perform public.bind_checkout_session(first_id, null, 'cs_test_first');
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Checkout bound without its customer'; end if;
  update public.products set price = 1 where id = 1;
  if public.prepare_checkout(first_id, customer, basket, 500, 'a@example.test',
      'Client test', '0102030405', 'Adresse test', 'home', null, null)->'items' <> lines then
    raise exception 'Retry changed the prepared quote';
  end if;
  failed := false;
  begin
    perform public.finalize_paid_checkout(first_id, 'cs_test_first', customer, 'a@example.test',
      'Client test', '0102030405', 'Adresse test', lines, 500, 2400, now(), 'home', null, null);
  exception when others then failed := true;
  end;
  if not failed or (select status from public.stock_reservations where id = first_id) <> 'held'
     or (select quantities->>'M' from public.product_inventory where product_id = 1) <> '2' then
    raise exception 'Incorrect total changed stock';
  end if;

  failed := false;
  begin
    perform public.finalize_paid_checkout(first_id, 'cs_test_first', customer, 'a@example.test',
      'Client test', '0102030405', 'Autre adresse', lines, 500, 2500, now(), 'home', null, null);
  exception when others then failed := true;
  end;
  if not failed or (select status from public.stock_reservations where id = first_id) <> 'held' then
    raise exception 'Changed delivery details were accepted';
  end if;

  failed := false;
  perform set_config('test.fail_order_insert', '1', true);
  begin
    perform public.finalize_paid_checkout(first_id, 'cs_test_first',
      customer, 'a@example.test',
      'Client test', '0102030405', 'Adresse test', lines, 500, 2500, now(), 'home', null, null);
  exception when others then failed := true;
  end;
  perform set_config('test.fail_order_insert', '0', true);
  if not failed or (select status from public.stock_reservations where id = first_id) <> 'held'
     or (select quantities->>'M' from public.product_inventory where product_id = 1) <> '2' then
    raise exception 'Failed order insert did not roll back stock';
  end if;

  result := public.finalize_paid_checkout(first_id, 'cs_test_first', customer, 'a@example.test',
    'Client test', '0102030405', 'Adresse test', lines, 500, 2500, now(), 'home', null, null);
  if public.finalize_paid_checkout(first_id, 'cs_test_first', customer, 'a@example.test',
      'Client test', '0102030405', 'Adresse test', lines, 500, 2500, now(), 'home', null, null) <> result
     or (select count(*) from public.orders where checkout_reservation_id = first_id) <> 1
     or (select count(*) from public.order_items where order_id = result) <> 1
     or (select total from public.orders where id = result) <> 25
     or (select quantities->>'M' from public.product_inventory where product_id = 1) <> '1' then
    raise exception 'Successful payment did not create exactly one order and decrement once';
  end if;

  failed := false;
  begin
    perform public.finalize_paid_checkout(first_id, 'cs_test_other', customer, 'a@example.test',
      'Client test', '0102030405', 'Adresse test', lines, 500, 2500, now(), 'home', null, null);
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Different payment accepted for the same reservation'; end if;

  update public.products set price = 20 where id = 1;
  perform public.prepare_checkout(second_id, customer, basket, 500, 'a@example.test',
    'Client test', '0102030405', 'Adresse test', 'home', null, null);
  failed := false;
  begin
    perform public.bind_checkout_session(second_id, customer, 'cs_test_first');
  exception when others then failed := true;
  end;
  if not failed or (select status from public.stock_reservations where id = second_id) <> 'held'
     or (select quantities->>'M' from public.product_inventory where product_id = 1) <> '1' then
    raise exception 'Reused Stripe session changed the stock';
  end if;

  perform public.release_checkout_stock(second_id);
  second_id := '10000000-0000-0000-0000-000000000003';
  customer := '00000000-0000-0000-0000-000000000002';
  perform public.prepare_checkout(second_id, customer, basket, 500, 'guest@example.test',
    'Invité', '0102030405', 'Relais test', 'pickup', 'Transporteur', 'relais-1');
  perform public.bind_checkout_session(second_id, customer, 'cs_test_guest');
  failed := false;
  begin
    perform public.finalize_paid_checkout(second_id, 'cs_test_guest', customer, 'guest@example.test',
      'Invité', '0102030405', 'Relais test', lines, 500, 2500, now(), 'pickup', null, null);
  exception when others then failed := true;
  end;
  if not failed or (select status from public.stock_reservations where id = second_id) <> 'held' then
    raise exception 'Pickup without a location was accepted';
  end if;
  result := public.finalize_paid_checkout(second_id, 'cs_test_guest', customer, 'guest@example.test',
    'Invité', '0102030405', 'Relais test', lines, 500, 2500, now(), 'pickup', 'Transporteur', 'relais-1');
  if not exists (select 1 from public.orders where id = result and customer_id is null
      and delivery_method = 'pickup' and pickup_carrier = 'Transporteur' and pickup_location_id = 'relais-1') then
    raise exception 'Guest pickup order was not recorded correctly';
  end if;

  quote := public.prepare_checkout('10000000-0000-0000-0000-000000000004', customer,
    '[{"product_id":2,"size":"M","quantity":1}]', 500, 'guest@example.test',
    'Invité', '0102030405', 'Adresse test', 'home', null, null);
  if (quote->>'subtotal_cents')::integer <> 3999 or (quote->>'shipping_cents')::integer <> 500 then
    raise exception 'Shipping below 40 euros is incorrect';
  end if;
  update public.products set price = 40 where id = 2;
  quote := public.prepare_checkout('10000000-0000-0000-0000-000000000005', customer,
    '[{"product_id":2,"size":"M","quantity":1}]', 500, 'guest@example.test',
    'Invité', '0102030405', 'Adresse test', 'home', null, null);
  if (quote->>'subtotal_cents')::integer <> 4000 or (quote->>'shipping_cents')::integer <> 500
     or (quote->>'total_cents')::integer <> 4500 then
    raise exception 'Shipping at 40 euros is incorrect';
  end if;
  failed := false;
  begin
    perform public.prepare_checkout('10000000-0000-0000-0000-000000000006', customer,
      '[{"product_id":2,"size":"M","quantity":1}]', 0, 'guest@example.test',
      'Invité', '0102030405', 'Adresse test', 'home', null, null);
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Unconfigured shipping price was accepted'; end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
do $$
begin
  if (select count(*) from public.orders) <> 1 or (select count(*) from public.order_items) <> 1 then
    raise exception 'Signed-in customer cannot access exactly their own order and items';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002"}', true);
do $$
begin
  if exists (select 1 from public.orders) or exists (select 1 from public.order_items) then
    raise exception 'Guest can read customer orders or items';
  end if;
end;
$$;
reset role;

rollback;
