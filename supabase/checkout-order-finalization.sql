-- TEST ONLY. Requires orders.sql and stock-reservations.sql.
-- The trusted payment service must verify the Stripe session before calling this function.
begin;

alter table public.stock_reservations
  add column customer_id uuid references auth.users(id) on delete restrict,
  add column guest_checkout boolean not null default false,
  add column checkout_quote jsonb,
  add column stripe_checkout_session_id text unique,
  add constraint stock_reservations_checkout_pair check (
    (customer_id is null and checkout_quote is null and stripe_checkout_session_id is null)
    or (customer_id is not null and checkout_quote is not null)
  );

alter table public.orders
  add column checkout_reservation_id uuid unique references public.stock_reservations(id),
  add column stripe_checkout_session_id text unique,
  add constraint orders_checkout_reference_pair check (
    (checkout_reservation_id is null and stripe_checkout_session_id is null)
    or (checkout_reservation_id is not null and stripe_checkout_session_id is not null)
  );

create function public.prepare_checkout(
  p_reservation_id uuid,
  p_customer_id uuid,
  p_items jsonb,
  p_standard_shipping_cents bigint,
  p_customer_email text,
  p_recipient_name text,
  p_phone text,
  p_delivery_address text,
  p_delivery_method text,
  p_pickup_carrier text,
  p_pickup_location_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  reservation public.stock_reservations%rowtype;
  item jsonb;
  product public.products%rowtype;
  lines jsonb := '[]'::jsonb;
  subtotal numeric := 0;
  shipping bigint;
  quote jsonb;
  is_guest boolean;
begin
  if p_customer_id is null or p_standard_shipping_cents is null
     or p_standard_shipping_cents not between 0 and 9999999999
     or p_customer_email is null or char_length(p_customer_email) not between 1 and 320
     or p_recipient_name is null or char_length(p_recipient_name) not between 1 and 200
     or p_phone is null or char_length(p_phone) not between 1 and 40
     or p_delivery_address is null or char_length(p_delivery_address) not between 1 and 1000
     or p_delivery_method is null or p_delivery_method not in ('home', 'pickup')
     or (p_delivery_method = 'home' and (p_pickup_carrier is not null or p_pickup_location_id is not null))
     or (p_delivery_method = 'pickup' and (
       p_pickup_carrier is null or char_length(p_pickup_carrier) not between 1 and 100
       or p_pickup_location_id is null or char_length(p_pickup_location_id) not between 1 and 100
     )) then
    raise exception 'Client ou livraison invalide.';
  end if;
  select is_anonymous is true into is_guest from auth.users where id = p_customer_id for share;
  if not found then raise exception 'Client introuvable.'; end if;
  perform public.reserve_checkout_stock(p_reservation_id, p_items);
  select * into reservation from public.stock_reservations where id = p_reservation_id for update;
  if reservation.status <> 'held' or reservation.expires_at <= clock_timestamp() then
    raise exception 'Réservation indisponible ou expirée.';
  end if;
  if reservation.customer_id is not null then
    if reservation.customer_id <> p_customer_id
       or (reservation.checkout_quote->>'standard_shipping_cents')::bigint <> p_standard_shipping_cents
       or reservation.checkout_quote->>'customer_email' is distinct from p_customer_email
       or reservation.checkout_quote->>'recipient_name' is distinct from p_recipient_name
       or reservation.checkout_quote->>'phone' is distinct from p_phone
       or reservation.checkout_quote->>'delivery_address' is distinct from p_delivery_address
       or reservation.checkout_quote->>'delivery_method' is distinct from p_delivery_method
       or reservation.checkout_quote->>'pickup_carrier' is distinct from p_pickup_carrier
       or reservation.checkout_quote->>'pickup_location_id' is distinct from p_pickup_location_id then
      raise exception 'Réservation associée à d’autres données de commande.';
    end if;
    return reservation.checkout_quote;
  end if;
  for item in select value from jsonb_array_elements(reservation.items) loop
    select * into product from public.products where id = (item->>'product_id')::bigint;
    if not found or product.price < 0 or product.price * 100 <> trunc(product.price * 100) then
      raise exception 'Prix du catalogue invalide.';
    end if;
    subtotal := subtotal + product.price * 100 * (item->>'quantity')::integer;
    lines := lines || jsonb_build_array(jsonb_build_object(
      'product_id', product.id, 'name', product.name, 'size', item->>'size',
      'quantity', (item->>'quantity')::integer, 'unit_price_cents', (product.price * 100)::bigint
    ));
  end loop;
  shipping := case when subtotal >= 4000 then 0 else p_standard_shipping_cents end;
  if subtotal > 9999999999 or subtotal + shipping > 9999999999 then
    raise exception 'Montant de commande trop élevé.';
  end if;
  quote := jsonb_build_object(
    'currency', 'eur', 'items', lines, 'subtotal_cents', subtotal::bigint,
    'standard_shipping_cents', p_standard_shipping_cents,
    'shipping_cents', shipping, 'total_cents', (subtotal + shipping)::bigint,
    'customer_email', p_customer_email, 'recipient_name', p_recipient_name, 'phone', p_phone,
    'delivery_address', p_delivery_address, 'delivery_method', p_delivery_method,
    'pickup_carrier', p_pickup_carrier, 'pickup_location_id', p_pickup_location_id,
    'expires_at', reservation.expires_at
  );
  update public.stock_reservations
  set customer_id = p_customer_id, guest_checkout = is_guest, checkout_quote = quote
  where id = p_reservation_id;
  return quote;
end;
$$;

create function public.bind_checkout_session(p_reservation_id uuid, p_customer_id uuid, p_session_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reservation public.stock_reservations%rowtype;
begin
  if p_session_id is null or p_session_id !~ '^cs_(test|live)_[A-Za-z0-9]{1,240}$' then
    raise exception 'Référence de paiement invalide.';
  end if;
  select * into reservation from public.stock_reservations where id = p_reservation_id for update;
  if not found or p_customer_id is null or reservation.customer_id is distinct from p_customer_id
     or reservation.checkout_quote is null or reservation.status <> 'held' then
    raise exception 'Réservation de paiement indisponible.';
  end if;
  if reservation.stripe_checkout_session_id is not null
     and reservation.stripe_checkout_session_id <> p_session_id then
    raise exception 'Une autre session de paiement est déjà associée.';
  end if;
  update public.stock_reservations set stripe_checkout_session_id = p_session_id where id = p_reservation_id;
end;
$$;

create function public.finalize_paid_checkout(
  p_reservation_id uuid,
  p_stripe_session_id text,
  p_customer_id uuid,
  p_customer_email text,
  p_recipient_name text,
  p_phone text,
  p_delivery_address text,
  p_items jsonb,
  p_shipping_cents bigint,
  p_paid_total_cents bigint,
  p_paid_at timestamptz,
  p_delivery_method text,
  p_pickup_carrier text,
  p_pickup_location_id text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  reservation public.stock_reservations%rowtype;
  existing public.orders%rowtype;
  item jsonb;
  normalized jsonb;
  subtotal numeric := 0;
  order_id bigint;
begin
  if p_reservation_id is null or p_customer_id is null
     or p_stripe_session_id is null
     or p_stripe_session_id !~ '^cs_(test|live)_[A-Za-z0-9]{1,240}$' then
    raise exception 'Référence de paiement invalide.';
  end if;

  select * into reservation from public.stock_reservations
  where id = p_reservation_id for update;
  if not found then raise exception 'Réservation introuvable.'; end if;
  if reservation.customer_id is distinct from p_customer_id
     or reservation.stripe_checkout_session_id is distinct from p_stripe_session_id
     or reservation.checkout_quote is null then
    raise exception 'La session de paiement ne correspond pas à la réservation.';
  end if;
  if reservation.status = 'committed' then
    select * into existing from public.orders where checkout_reservation_id = p_reservation_id;
    if not found or existing.stripe_checkout_session_id <> p_stripe_session_id
       or existing.customer_id is distinct from
          (case when reservation.guest_checkout then null else p_customer_id end) then
      raise exception 'La réservation est déjà associée à une autre commande.';
    end if;
    return existing.id;
  end if;
  if reservation.status <> 'held' then
    raise exception 'La réservation a déjà été libérée ; une vérification manuelle est nécessaire.';
  end if;

  if p_customer_email is null or char_length(p_customer_email) not between 1 and 320
     or p_recipient_name is null or char_length(p_recipient_name) not between 1 and 200
     or p_phone is null or char_length(p_phone) not between 1 and 40
     or p_delivery_address is null or char_length(p_delivery_address) not between 1 and 1000
     or p_delivery_method is null or p_delivery_method not in ('home', 'pickup')
     or (p_delivery_method = 'home' and (p_pickup_carrier is not null or p_pickup_location_id is not null))
     or (p_delivery_method = 'pickup' and (
       p_pickup_carrier is null or char_length(p_pickup_carrier) not between 1 and 100
       or p_pickup_location_id is null or char_length(p_pickup_location_id) not between 1 and 100
     ))
     or p_paid_at is null or p_shipping_cents is null or p_shipping_cents not between 0 and 9999999999
     or p_paid_total_cents is null or p_paid_total_cents not between 0 and 9999999999
     or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Données de commande invalides.';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'product_id') is distinct from 'number'
       or (item->>'product_id') !~ '^[1-9][0-9]{0,15}$'
       or (item->>'product_id')::numeric > 9007199254740991
       or jsonb_typeof(item->'name') is distinct from 'string'
       or char_length(item->>'name') not between 1 and 120
       or jsonb_typeof(item->'size') is distinct from 'string'
       or char_length(item->>'size') not between 1 and 100
       or jsonb_typeof(item->'quantity') is distinct from 'number'
       or (item->>'quantity') !~ '^[1-9][0-9]{0,2}$'
       or (item->>'quantity')::integer > 100
       or jsonb_typeof(item->'unit_price_cents') is distinct from 'number'
       or (item->>'unit_price_cents') !~ '^(0|[1-9][0-9]{0,9})$'
       or (item->>'unit_price_cents')::numeric > 9999999999 then
      raise exception 'Article de commande invalide.';
    end if;
    subtotal := subtotal + (item->>'unit_price_cents')::numeric * (item->>'quantity')::integer;
  end loop;

  select jsonb_agg(jsonb_build_object('product_id', (e->>'product_id')::bigint,
    'size', e->>'size', 'quantity', (e->>'quantity')::integer)
    order by (e->>'product_id')::bigint, e->>'size')
  into normalized from jsonb_array_elements(p_items) e;
  if normalized <> reservation.items then
    raise exception 'Les articles ne correspondent pas à la réservation.';
  end if;
  if subtotal > 9999999999 or subtotal + p_shipping_cents <> p_paid_total_cents then
    raise exception 'Les montants de la commande ne correspondent pas au paiement.';
  end if;
  if p_items <> reservation.checkout_quote->'items'
     or p_shipping_cents <> (reservation.checkout_quote->>'shipping_cents')::bigint
     or p_paid_total_cents <> (reservation.checkout_quote->>'total_cents')::bigint
     or reservation.checkout_quote->>'currency' <> 'eur'
     or reservation.checkout_quote->>'customer_email' is distinct from p_customer_email
     or reservation.checkout_quote->>'recipient_name' is distinct from p_recipient_name
     or reservation.checkout_quote->>'phone' is distinct from p_phone
     or reservation.checkout_quote->>'delivery_address' is distinct from p_delivery_address
     or reservation.checkout_quote->>'delivery_method' is distinct from p_delivery_method
     or reservation.checkout_quote->>'pickup_carrier' is distinct from p_pickup_carrier
     or reservation.checkout_quote->>'pickup_location_id' is distinct from p_pickup_location_id then
    raise exception 'La commande ne correspond pas au devis enregistré.';
  end if;

  perform public.confirm_checkout_stock(p_reservation_id);
  insert into public.orders (
    customer_id, customer_email, recipient_name, phone, delivery_address, delivery_method,
    pickup_carrier, pickup_location_id,
    subtotal, shipping_total, total, paid_at, checkout_reservation_id, stripe_checkout_session_id
  ) values (
    case when reservation.guest_checkout then null else p_customer_id end,
    p_customer_email, p_recipient_name, p_phone, p_delivery_address, p_delivery_method,
    p_pickup_carrier, p_pickup_location_id,
    subtotal / 100, p_shipping_cents::numeric / 100, p_paid_total_cents::numeric / 100,
    p_paid_at, p_reservation_id, p_stripe_session_id
  ) returning id into order_id;

  for item in select value from jsonb_array_elements(p_items) loop
    insert into public.order_items (order_id, product_id, product_name, size, quantity, unit_price)
    values (order_id, (item->>'product_id')::bigint, item->>'name', item->>'size',
      (item->>'quantity')::integer, (item->>'unit_price_cents')::numeric / 100);
  end loop;
  return order_id;
end;
$$;

revoke all on function public.prepare_checkout(uuid, uuid, jsonb, bigint, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.bind_checkout_session(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.prepare_checkout(uuid, uuid, jsonb, bigint, text, text, text, text, text, text, text) to service_role;
grant execute on function public.bind_checkout_session(uuid, uuid, text) to service_role;
revoke all on function public.finalize_paid_checkout(
  uuid, text, uuid, text, text, text, text, jsonb, bigint, bigint, timestamptz, text, text, text
) from public, anon, authenticated;
grant execute on function public.finalize_paid_checkout(
  uuid, text, uuid, text, text, text, text, jsonb, bigint, bigint, timestamptz, text, text, text
) to service_role;

commit;
