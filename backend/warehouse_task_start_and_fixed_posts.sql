CREATE OR REPLACE FUNCTION public.warehouse_cloud_write(p_revision bigint, p_snapshot jsonb, p_admin boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare old warehouse_private.workspace%rowtype; d record; k record; r record; old_day jsonb; new_day jsonb; person text; person_uuid uuid; prior jsonb; field text; next_revision bigint; fixed_id uuid; fixed_count integer; fixed_name text;
begin
 perform pg_advisory_xact_lock(889151,2);
 select * into old from warehouse_private.workspace where id=1;
 if p_revision is distinct from coalesce(old.revision,0) then return jsonb_build_object('conflict',true,'revision',coalesce(old.revision,0));end if;
 if p_snapshot is null or octet_length(p_snapshot::text)>1000000 or jsonb_typeof(p_snapshot) is distinct from 'object' or p_snapshot->>'version' is distinct from '1' or jsonb_typeof(p_snapshot->'days') is distinct from 'object' or jsonb_typeof(p_snapshot->'people') is distinct from 'object' or jsonb_typeof(p_snapshot->'plans') is distinct from 'object' or p_snapshot->>'season' not in ('winter','summer') or (select count(*) from jsonb_object_keys(p_snapshot->'days'))>3000 then raise exception 'Μη έγκυρο αρχείο Αποθήκης.';end if;
 if old.revision is null and p_admin is not true then raise exception 'Η αρχική μεταφορά χρειάζεται Admin.';end if;
 if old.revision is not null and p_admin is not true then
  if (p_snapshot-'days'-'people') is distinct from (old.snapshot-'days'-'people') then raise exception 'Μόνο ο Admin αλλάζει το πρόγραμμα.';end if;
  for d in select * from jsonb_each(old.snapshot->'days') loop
   new_day:=p_snapshot->'days'->d.key;
   if new_day is null or (new_day-'entries'-'skipped'-'startedAt'-'taskStartedAt') is distinct from (d.value-'entries'-'skipped'-'startedAt'-'taskStartedAt') then raise exception 'Μόνο ο Admin διορθώνει υπάρχουσες ημέρες.';end if;
   foreach field in array array['entries','skipped'] loop
    for k in select * from jsonb_each(coalesce(d.value->field,'{}'::jsonb)) loop
     for r in select * from jsonb_each(k.value) loop
      if new_day->field->k.key->r.key is distinct from r.value then raise exception 'Μόνο ο Admin διορθώνει καταχωρίσεις.';end if;
     end loop;
    end loop;
   end loop;
  end loop;
 end if;
 if old.snapshot is not null then
  for d in select * from jsonb_each(old.snapshot->'days') loop
   for r in select * from jsonb_each(coalesce(d.value->'startedAt','{}'::jsonb)) loop
    if p_snapshot->'days'->d.key->'startedAt'->r.key is distinct from r.value then raise exception 'Η αρχική ώρα μαζέματος δεν αλλάζει.';end if;
   end loop;
  end loop;
 end if;
 for d in select * from jsonb_each(p_snapshot->'days') loop
  if d.value ? 'startedAt' then
   if jsonb_typeof(d.value->'startedAt') is distinct from 'object' then raise exception 'Μη έγκυρες ώρες μαζέματος.';end if;
   for r in select * from jsonb_each(d.value->'startedAt') loop
    if old.snapshot->'days'->d.key->'startedAt'->r.key is not distinct from r.value then continue;end if;
    if not coalesce((d.value->'routes') ? r.key,false) then raise exception 'Άγνωστο δρομολόγιο.';end if;
    if jsonb_typeof(r.value) is distinct from 'string' then raise exception 'Μη έγκυρη ώρα μαζέματος.';end if;
    if (r.value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' then raise exception 'Μη έγκυρη μορφή ώρας.';end if;
    if (((r.value#>>'{}')::timestamptz at time zone 'Europe/Athens')::date)::text <> d.key or ((r.value#>>'{}')::timestamptz > now()+interval '5 minutes') then raise exception 'Η ώρα μαζέματος πρέπει να ανήκει στην ημέρα του δρομολογίου.';end if;
   end loop;
  end if;
 end loop;
 -- Preserve the first task start for every category/route, including admin edits.
 if old.snapshot is not null then
  for d in select * from jsonb_each(old.snapshot->'days') loop
   for k in select * from jsonb_each(coalesce(d.value->'taskStartedAt','{}'::jsonb)) loop
    for r in select * from jsonb_each(k.value) loop
     if p_snapshot->'days'->d.key->'taskStartedAt'->k.key->r.key is distinct from r.value then raise exception 'Η αρχική ώρα πόστου δεν αλλάζει.';end if;
    end loop;
   end loop;
  end loop;
 end if;
 for d in select * from jsonb_each(p_snapshot->'days') loop
  if d.value ? 'taskStartedAt' then
   if jsonb_typeof(d.value->'taskStartedAt') is distinct from 'object' then raise exception 'Μη έγκυρες ώρες πόστων.';end if;
   for k in select * from jsonb_each(d.value->'taskStartedAt') loop
    if k.key not in ('freezer','other','chill','dry','orders','receiving','putaway','ioniki','creta') or jsonb_typeof(k.value) is distinct from 'object' then raise exception 'Άγνωστο πόστο.';end if;
    for r in select * from jsonb_each(k.value) loop
     if old.snapshot->'days'->d.key->'taskStartedAt'->k.key->r.key is not distinct from r.value then continue;end if;
     if not ((k.key in ('freezer','other','chill','dry') and coalesce((d.value->'routes') ? r.key,false)) or (k.key in ('orders','receiving','putaway','ioniki','creta') and r.key='@job') or (k.key='putaway' and left(r.key,5)='@put:' and length(r.key) between 6 and 85)) then raise exception 'Άγνωστη εργασία.';end if;
     if jsonb_typeof(r.value) is distinct from 'string' or (r.value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z against live roster and leave data.
 -- The explicit initial admin import preserves historical records verbatim.
 if old.revision is not null then
  for d in select * from jsonb_each(p_snapshot->'days') loop
   if d.key !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Μη έγκυρη ημερομηνία.';end if;
   for k in select * from jsonb_each(coalesce(d.value->'entries','{}'::jsonb)) loop
    for r in select * from jsonb_each(k.value) loop
     prior:=old.snapshot->'days'->d.key->'entries'->k.key->r.key;
     if prior is not distinct from r.value then continue;end if;
     if old.snapshot->'days'->d.key->'skipped'->k.key->r.key='true'::jsonb and p_admin is not true then raise exception 'Μόνο ο Admin διορθώνει καταχωρίσεις.';end if;
     if jsonb_typeof(r.value) is distinct from 'array' or jsonb_array_length(r.value) not between 1 and 2 or (select count(distinct value) from jsonb_array_elements_text(r.value))<>jsonb_array_length(r.value) then raise exception 'Μη έγκυρη επιλογή προσωπικού.';end if;
     if k.key='creta' and r.key='@job' then
      if extract(isodow from d.key::date) not between 1 and 4 or jsonb_array_length(r.value) <> case when extract(isodow from d.key::date) in (2,3) then 2 else 1 end then raise exception 'Μη έγκυρος αριθμός ατόμων Creta Farm.';end if;
     end if;
     if k.key in ('receiving','creta') and r.key='@job' and d.key=(now() at time zone 'Europe/Athens')::date::text then
      fixed_name:=case when k.key='receiving' then 'θωμασ' else 'νικοσ' end;
      select count(*),min(s.id::text)::uuid into fixed_count,fixed_id from public.douleia_staff s join staff_registry.people p on p.staff_id=s.id
       where s.active and p.role in ('driver','warehouse') and translate(lower(split_part(btrim(s.name),' ',1)),'άέήίόύώςϊϋΐΰ','αεηιουωσιυιυ')=fixed_name
       and not exists(select 1 from public.douleia_leaves l left join staff_registry.staff_aliases a on a.alias_staff_id=l.staff_id where coalesce(a.staff_id,l.staff_id)=s.id and d.key::date between l.start_date and l.end_date);
      if fixed_count=1 and not (r.value ? fixed_id::text) then raise exception 'Το σταθερό πόστο πρέπει να περιλαμβάνει τον διαθέσιμο εργαζόμενο.';end if;
     end if;
     for person in select jsonb_array_elements_text(r.value) loop
      if prior is not null and prior ? person then continue;end if;
      if person !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'Ο εργαζόμενος δεν είναι συνδεδεμένος στο μητρώο.';end if;
      person_uuid:=person::uuid;
      if not exists(select 1 from staff_registry.people p join public.douleia_staff s on s.id=p.staff_id where p.staff_id=person_uuid and p.role in ('driver','warehouse') and s.active) then raise exception 'Μη διαθέσιμος εργαζόμενος.';end if;
      if exists(select 1 from public.douleia_leaves l left join staff_registry.staff_aliases a on a.alias_staff_id=l.staff_id where coalesce(a.staff_id,l.staff_id)=person_uuid and d.key::date between l.start_date and l.end_date) then raise exception 'Ο εργαζόμενος έχει άδεια.';end if;
     end loop;
    end loop;
   end loop;
  end loop;
 end if;
 if old.snapshot is not distinct from p_snapshot then return jsonb_build_object('ok',true,'revision',old.revision);end if;
 next_revision:=coalesce(old.revision,0)+1;
 insert into warehouse_private.workspace(id,revision,snapshot) values(1,next_revision,p_snapshot)
 on conflict(id) do update set previous_snapshot=warehouse_private.workspace.snapshot,snapshot=excluded.snapshot,revision=excluded.revision,updated_at=now();
 return jsonb_build_object('ok',true,'revision',next_revision);
end $function$
 then raise exception 'Μη έγκυρη ώρα πόστου.';end if;
     if (((r.value#>>'{}')::timestamptz at time zone 'Europe/Athens')::date)::text <> d.key or ((r.value#>>'{}')::timestamptz > now()+interval '5 minutes') then raise exception 'Η ώρα πόστου πρέπει να ανήκει στην ημέρα εργασίας.';end if;
    end loop;
   end loop;
  end if;
 end loop;
 -- Validate only new or changed assignments against live roster and leave data.
 -- The explicit initial admin import preserves historical records verbatim.
 if old.revision is not null then
  for d in select * from jsonb_each(p_snapshot->'days') loop
   if d.key !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Μη έγκυρη ημερομηνία.';end if;
   for k in select * from jsonb_each(coalesce(d.value->'entries','{}'::jsonb)) loop
    for r in select * from jsonb_each(k.value) loop
     prior:=old.snapshot->'days'->d.key->'entries'->k.key->r.key;
     if prior is not distinct from r.value then continue;end if;
     if old.snapshot->'days'->d.key->'skipped'->k.key->r.key='true'::jsonb and p_admin is not true then raise exception 'Μόνο ο Admin διορθώνει καταχωρίσεις.';end if;
     if jsonb_typeof(r.value) is distinct from 'array' or jsonb_array_length(r.value) not between 1 and 2 or (select count(distinct value) from jsonb_array_elements_text(r.value))<>jsonb_array_length(r.value) then raise exception 'Μη έγκυρη επιλογή προσωπικού.';end if;
     for person in select jsonb_array_elements_text(r.value) loop
      if prior is not null and prior ? person then continue;end if;
      if person !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'Ο εργαζόμενος δεν είναι συνδεδεμένος στο μητρώο.';end if;
      person_uuid:=person::uuid;
      if not exists(select 1 from staff_registry.people p join public.douleia_staff s on s.id=p.staff_id where p.staff_id=person_uuid and p.role in ('driver','warehouse') and s.active) then raise exception 'Μη διαθέσιμος εργαζόμενος.';end if;
      if exists(select 1 from public.douleia_leaves l left join staff_registry.staff_aliases a on a.alias_staff_id=l.staff_id where coalesce(a.staff_id,l.staff_id)=person_uuid and d.key::date between l.start_date and l.end_date) then raise exception 'Ο εργαζόμενος έχει άδεια.';end if;
     end loop;
    end loop;
   end loop;
  end loop;
 end if;
 if old.snapshot is not distinct from p_snapshot then return jsonb_build_object('ok',true,'revision',old.revision);end if;
 next_revision:=coalesce(old.revision,0)+1;
 insert into warehouse_private.workspace(id,revision,snapshot) values(1,next_revision,p_snapshot)
 on conflict(id) do update set previous_snapshot=warehouse_private.workspace.snapshot,snapshot=excluded.snapshot,revision=excluded.revision,updated_at=now();
 return jsonb_build_object('ok',true,'revision',next_revision);
end $function$
