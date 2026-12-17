-- Review-only private reader for a single possible prior route.
-- The existing manager period-basis transaction owns caller and target validation.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create function custodial_coverall.prior_accepted_route_day(
  p_publication uuid, p_version uuid, p_target_date date, p_prior_date date
)
returns jsonb
language plpgsql stable
set search_path=pg_catalog,public
as $prior_route$
declare
  authority record;
  envelope jsonb;
  day_basis jsonb;
  matching_days integer;
  lunch jsonb;
begin
  if p_publication is null or p_version is null
    or p_target_date is null or p_prior_date is null
    or not isfinite(p_target_date) or not isfinite(p_prior_date)
    or p_prior_date >= p_target_date
    or extract(dow from p_prior_date) <> extract(dow from p_target_date) then
    return null;
  end if;

  select * into strict authority from public.static_weekly_v6_schedule_authority_state(p_prior_date);
  if authority.governed is not true or authority.projection_status is distinct from 'current'
    or authority.publication_id is distinct from p_publication
    or authority.version_id is distinct from p_version or authority.projection_id is null then
    return null;
  end if;

  select p.projection_envelope into envelope
  from public.weekly_schedule_compiled_projections p
  where p.projection_id=authority.projection_id and p.publication_id=p_publication
    and p.version_id=p_version and p_prior_date between p.week_start and p.week_end
    and p.compiler_version='approved-manual-period-v1'
    and p.projection_envelope->'adapter'=
      '{"schema":"custodial.approved-manual-period-database-adapter.v1","version":"approved-manual-period-v1"}'::jsonb
    and p.projection_envelope#>>'{authority,schema}'='custodial.approved-manual-period-projection-authority.v1'
    and p.projection_envelope#>>'{authority,sourcePublicationId}'=p_publication::text
    and p.projection_envelope#>>'{authority,sourceVersionId}'=p_version::text;
  if jsonb_typeof(envelope#>'{authority,datedDayBases}') is distinct from 'array' then return null; end if;

  select count(*),jsonb_agg(d.item)->0 into matching_days,day_basis
  from jsonb_array_elements(envelope#>'{authority,datedDayBases}') d(item)
  where d.item->>'serviceDate'=p_prior_date::text;
  if matching_days<>1 or octet_length(day_basis::text)>524288 or day_basis->>'kind' is distinct from 'ABSENCE'
    or jsonb_typeof(day_basis->'input') is distinct from 'object'
    or jsonb_typeof(day_basis->'plan') is distinct from 'object'
    or jsonb_typeof(day_basis#>'{input,absentPersonIds}') is distinct from 'array' then
    return null;
  end if;
  if jsonb_array_length(day_basis#>'{input,absentPersonIds}') not between 1 and 2
    or day_basis#>>'{input,inputDigest}' is distinct from
      public.static_weekly_digest_jsonb((day_basis->'input')-'inputDigest')
    or day_basis#>>'{plan,planDigest}' is distinct from
      public.static_weekly_digest_jsonb((day_basis->'plan')-'planDigest') then
    return null;
  end if;

  -- A native capacity or explicit work transfer on this date has its own
  -- authority. A bare absence route cannot describe this amended day.
  if exists (
    select 1 from jsonb_array_elements(coalesce(envelope#>'{authority,datedOperations}','[]')) op
    where coalesce(op->>'serviceDate',op#>>'{command,serviceDate}')=p_prior_date::text
  ) then
    return null;
  end if;

  begin
    lunch:=public.static_weekly_v8_read_lunch_document(p_prior_date);
  exception when sqlstate '55000' then
    return null;
  end;
  if lunch->>'persistence_status' is distinct from 'PERSISTED'
    or lunch->>'projection_id' is distinct from authority.projection_id::text
    or coalesce(lunch->>'document_identity','') !~ '^[a-f0-9]{64}$' then
    return null;
  end if;

  return jsonb_build_object('origin',jsonb_build_object('serviceDate',p_prior_date,
    'publicationId',p_publication,'versionId',p_version,'projectionId',authority.projection_id,
    'authorityRevision',authority.projection_authority_revision,'lunchDocumentIdentity',lunch->>'document_identity'),
    'dayBasis',day_basis);
end $prior_route$;

revoke all on function custodial_coverall.prior_accepted_route_day(uuid,uuid,date,date)
  from public, anon, authenticated, service_role,
    static_weekly_release_operator, static_weekly_control_plane, custodial_application_reader;

create function custodial_coverall.prior_accepted_route_candidates(
  p_publication uuid, p_version uuid, p_frame date, p_command jsonb,
  p_source jsonb, p_exceptions jsonb
)
returns jsonb
language plpgsql stable
set search_path=pg_catalog,public
as $prior_candidates$
declare
  publication_start date := (p_source#>>'{version,effectiveStart}')::date;
  d date;
  source_day date;
  absent_ids uuid[];
  candidate jsonb;
  results jsonb := '[]'::jsonb;
begin
  -- Read candidates only while planning a fresh exact absence. Cancellation
  -- and CoverAll keep the existing same-date basis and validation.
  if p_command#>>'{semanticBody,commandKind}' is distinct from 'absence' then return results; end if;
  if publication_start is null or publication_start > p_frame
    or p_source#>>'{version,publicationId}' is distinct from p_publication::text
    or p_source#>>'{version,id}' is distinct from p_version::text then return results; end if;

  for d in
    select x::date from generate_series(
      greatest(p_frame,(p_command#>>'{semanticBody,startDate}')::date),
      least(p_frame+6,(p_command#>>'{semanticBody,endDate}')::date),interval '1 day') x
  loop
    -- Resolve only canonical absence facts and effective incumbent identities.
    select array_agg(distinct (i->>'personId')::uuid order by (i->>'personId')::uuid)
      into absent_ids
    from jsonb_array_elements(p_exceptions) e
    join lateral jsonb_array_elements(p_source->'slots') s on s->'id'=e#>'{payload,slotId}'
    cross join lateral jsonb_array_elements(s->'incumbencies') i
    where e->>'serviceDate'=d::text and e->>'type' in ('daily_absence','pto')
      and (i->>'effectiveStart')::date <= d
      and (i->>'effectiveEnd' is null or d < (i->>'effectiveEnd')::date);
    if coalesce(cardinality(absent_ids),0) not between 1 and 2 then continue; end if;

    -- The employee/window index narrows this to the same absent people.
    -- Work backwards within their accepted ranges, clipped by any cancellation.
    -- The limit bounds candidate checks, regardless of the publication's age.
    for source_day in
      with relevant as (
        select a.start_date,a.end_date,
          least(a.end_date,d-1,coalesce(z.remaining_start_date-1,a.end_date)) as last_date
        from public.static_weekly_staffing_commands c
        join public.static_weekly_staffing_absences a on a.accepted_operation_id=c.operation_id
        left join public.static_weekly_staffing_absence_cancellations z on z.absence_id=a.absence_id
        where c.employee_id=absent_ids[1] and c.state='ACCEPTED' and c.command_kind='absence'
          and c.start_date<d and c.start_date>=publication_start-365 and c.end_date>=publication_start
          and a.employee_id=c.employee_id and a.accepted_revision=c.accepted_revision
          and a.start_date=c.start_date and a.end_date=c.end_date
          and c.accepted_receipt->>'event'='ACCEPTED'
          and exists(select 1 from jsonb_each(c.accepted_receipt->'projections') p
            where p.value->>'publication_id'=p_publication::text)
        order by c.start_date desc,c.operation_id
        limit 16
      ), same_weekday as (
        select greatest(start_date,publication_start) as first_date,
          last_date-((extract(dow from last_date)::integer-extract(dow from d)::integer+7)%7) as last_same_date
        from relevant
      )
      select distinct stamp::date from same_weekday
      cross join lateral generate_series(last_same_date,greatest(first_date,last_same_date-49),interval '-7 days') stamp
      order by stamp::date desc limit 12
    loop
      candidate:=custodial_coverall.prior_accepted_route_day(p_publication,p_version,d,source_day);
      if candidate is not null
        and candidate#>'{dayBasis,input,absentPersonIds}'=to_jsonb(absent_ids)
        and not exists(select 1 from jsonb_array_elements(results) r
          where r#>>'{origin,serviceDate}'=source_day::text) then
        results:=results||jsonb_build_array(candidate);
      end if;
    end loop;
  end loop;
  return coalesce((select jsonb_agg(r order by r#>>'{origin,serviceDate}' desc)
    from (select r from jsonb_array_elements(results) r order by r#>>'{origin,serviceDate}' desc limit 8) newest),
    '[]'::jsonb);
end $prior_candidates$;

revoke all on function custodial_coverall.prior_accepted_route_candidates(uuid,uuid,date,jsonb,jsonb,jsonb)
  from public, anon, authenticated, service_role, static_weekly_release_operator,
    static_weekly_control_plane, custodial_application_reader;

-- Existing authenticated entry and privileges. Guard the exact insertion
-- points in the frozen definition so the ordinary basis remains intact.
do $basis_reuse$
declare
  target regprocedure := 'public.static_weekly_manual_period_basis(uuid,uuid,date,bigint,uuid)'::regprocedure;
  original text := pg_get_functiondef(target);
  signature constant text := $anchor$'priorRefreshTargets',public.static_weekly_v11_read_current_refresh_targets($anchor$;
  replacement constant text := $anchor$'acceptedRouteCandidates',custodial_coverall.prior_accepted_route_candidates(
   p_publication,version,frame,ctx->'originalCommand',normal_source,exceptions),
  'priorRefreshTargets',public.static_weekly_v11_read_current_refresh_targets($anchor$;
begin
  if public.static_weekly_digest_text(original) is distinct from '6ddda335a3747a28be81fea7e262fd3b11f224b1a46a60f85965639e69fd55cf'
    or length(original)-length(replace(original,signature,'')) <> length(signature)
    or not (select prosecdef from pg_proc where oid=target)
    or original like '%acceptedRouteCandidates%' then
    raise exception 'Review 137 prior-route basis preimage or permissions differ';
  end if;
  execute replace(original,signature,replacement);
  if public.static_weekly_digest_text(pg_get_functiondef(target)) is distinct from 'fdc30860611ec07f8abc7ecfad17af7ba8c9d6f3a9df5525473c6115e378126f' then
    raise exception 'Review 137 prior-route basis postimage differs';
  end if;
end $basis_reuse$;
commit;
