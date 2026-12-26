-- Run against an isolated database after the inventory and reservation scripts.
begin;

insert into public.products (id, name, category, price, images, sizes, is_published)
values (1, 'Article test', 'Test', 10, array['test.jpg'], array['S', 'M'], true),
       (2, 'Article test 2', 'Test', 10, array['test.jpg'], array['Taille unique'], true);
insert into public.product_inventory (product_id, quantities)
values (1, '{"S": 2, "M": 1}'), (2, '{"Taille unique": 1}');

do $$
declare
  first_id uuid := '00000000-0000-0000-0000-000000000001';
  second_id uuid := '00000000-0000-0000-0000-000000000002';
  third_id uuid := '00000000-0000-0000-0000-000000000003';
  fourth_id uuid := '00000000-0000-0000-0000-000000000004';
  basket jsonb := '[{"product_id": 1, "size": "M", "quantity": 1}]';
  result jsonb;
  failed boolean;
begin
  if has_function_privilege('anon', 'public.reserve_checkout_stock(uuid,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.confirm_checkout_stock(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.release_checkout_stock(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.reserve_checkout_stock(uuid,jsonb)', 'execute') then
    raise exception 'Unexpected function permissions';
  end if;

  result := public.reserve_checkout_stock(first_id, basket);
  if result->>'status' <> 'held'
     or (result->>'expires_at')::timestamptz < clock_timestamp() + interval '29 minutes 59 seconds'
     or (result->>'expires_at')::timestamptz > clock_timestamp() + interval '30 minutes 1 second' then
    raise exception 'Reservation duration incorrect';
  end if;
  if public.reserve_checkout_stock(first_id, basket)->>'status' <> 'held' then
    raise exception 'Retry did not return the reservation';
  end if;

  failed := false;
  begin
    perform public.reserve_checkout_stock(second_id, basket);
  exception when others then failed := true;
  end;
  if not failed or exists (select 1 from public.stock_reservations where id = second_id) then
    raise exception 'Insufficient stock was not rolled back';
  end if;
  failed := false;
  begin
    perform public.reserve_checkout_stock(first_id, '[{"product_id":1,"size":"S","quantity":1}]');
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Changed basket accepted on retry'; end if;

  failed := false;
  begin
    update public.product_inventory set quantities = '{"S":2,"M":0}' where product_id = 1;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Admin reduced stock below active reservations'; end if;
  failed := false;
  begin
    update public.products set sizes = array['S'] where id = 1;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Reserved size removed'; end if;
  failed := false;
  begin
    delete from public.products where id = 1;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Product with active reservation deleted'; end if;

  if public.confirm_checkout_stock(first_id) <> 'committed'
     or public.confirm_checkout_stock(first_id) <> 'committed' then
    raise exception 'Payment confirmation is not idempotent';
  end if;
  if (select quantities->>'M' from public.product_inventory where product_id = 1) <> '0'
     or (select revision from public.product_inventory where product_id = 1) <> 2 then
    raise exception 'Confirmed stock or revision incorrect';
  end if;
  failed := false;
  begin
    perform public.release_checkout_stock(first_id);
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Committed reservation released'; end if;

  perform public.reserve_checkout_stock(second_id, '[{"product_id":2,"size":"Taille unique","quantity":1}]');
  if public.release_checkout_stock(second_id) <> 'released'
     or public.release_checkout_stock(second_id) <> 'released' then
    raise exception 'Release is not idempotent';
  end if;
  if (select quantities->>'Taille unique' from public.product_inventory where product_id = 2) <> '1' then
    raise exception 'Release changed physical stock';
  end if;
  perform public.reserve_checkout_stock(third_id, '[{"product_id":2,"size":"Taille unique","quantity":1}]');
  update public.stock_reservations set expires_at = clock_timestamp() - interval '1 minute' where id = third_id;
  failed := false;
  begin
    perform public.reserve_checkout_stock(fourth_id, '[{"product_id":2,"size":"Taille unique","quantity":1}]');
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Unreconciled expired reservation was released'; end if;
  if public.confirm_checkout_stock(third_id) <> 'committed' then
    raise exception 'Late payment confirmation rejected';
  end if;
  failed := false;
  begin
    perform public.confirm_checkout_stock(second_id);
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Released reservation confirmed'; end if;

  failed := false;
  begin
    perform public.reserve_checkout_stock(fourth_id,
      '[{"product_id":1,"size":"S","quantity":1},{"product_id":1,"size":"S","quantity":1}]');
  exception when others then failed := true;
  end;
  if not failed then raise exception 'Duplicate size accepted'; end if;

  failed := false;
  begin
    perform public.reserve_checkout_stock(fourth_id,
      '[{"product_id":1,"size":"S","quantity":1},{"product_id":2,"size":"Taille unique","quantity":1}]');
  exception when others then failed := true;
  end;
  if not failed or exists (select 1 from public.stock_reservation_items where reservation_id = fourth_id)
     or exists (select 1 from public.stock_reservations where id = fourth_id) then
    raise exception 'Partially available basket was not rolled back';
  end if;
end;
$$;

rollback;
