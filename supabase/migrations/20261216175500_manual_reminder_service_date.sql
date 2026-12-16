-- Eligibility begins on the approved service date. The reminder key still
-- belongs to the origin-aligned publication frame, including its initial tail.
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));

do $reminder_service_date$
declare
  change record;
  target regprocedure;
  old_body text;
  new_body text;
  old_definition text;
  new_definition text;
  old_attributes jsonb;
begin
  for change in select * from (values
      ('custodial_coverall.teton_weekly_view_items(jsonb,date,jsonb)',
       '39921a1a24fdfb67018ea07afd5f124a9fb2097860d081525563fb8dd6f5bbbf',
       'b97db69a5debe6c9ad888a3ef4027f8fe7c9f8e5b98a69f62f64b7e8075189a7',
       $text$p_week_start<policy.first_week$text$,
       $text$(p_view->>'service_date')::date<policy.first_week$text$),
      ('custodial_coverall.with_weekly_teton_reminder(jsonb)',
       '9ba875fc9ed2b892f8a59d433503ceae1224a59bda85779fdcf58f9adf2c911c',
       'fadcc9c49230379aa2ed7ec43988dda7ef35dcca9e33215bba7bb4b8011bf1cb',
       $text$rule.first_week<=a.week_start$text$,
       $text$rule.first_week<=view_date$text$),
      ('public.static_weekly_manual_projection_view_basis(uuid,uuid)',
       '846c6ac58469e0f802ae6f74ecd5151f8aef2c60fef7a707fdfe11b714c2be5d',
       'bb8360feaacb48c01b17ce031d6fa1ffb0873edd9f487d5eab5ac4a3ac9d97c0',
       $text$((p.week_start>=date '2026-12-28'$text$,
       $text$((v.service_date>=date '2026-12-28'$text$)
    ) expected(signature, before_sha256, after_sha256, old_text, new_text)
  loop
    target:=to_regprocedure(change.signature);
    select p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'
      into old_body,old_definition,old_attributes
      from pg_catalog.pg_proc p where p.oid=target;
    if encode(sha256(convert_to(old_body,'UTF8')),'hex') is distinct from change.before_sha256
       or length(old_body)-length(replace(old_body,change.old_text,''))<>length(change.old_text)
    then raise exception 'Exact installed reminder definition required: %',change.signature; end if;

    new_body:=replace(old_body,change.old_text,change.new_text);
    new_definition:=replace(old_definition,old_body,new_body);
    if encode(sha256(convert_to(new_body,'UTF8')),'hex') is distinct from change.after_sha256
       or replace(new_definition,new_body,old_body) is distinct from old_definition
    then raise exception 'Unexpected reminder service-date definition: %',change.signature; end if;
    execute new_definition;
    if not exists(select from pg_catalog.pg_proc p where p.oid=target
        and p.prosrc=new_body and to_jsonb(p)-'prosrc'=old_attributes
        and pg_get_functiondef(p.oid)=new_definition)
    then raise exception 'Unexpected reminder service-date readback: %',change.signature; end if;
  end loop;
end $reminder_service_date$;
