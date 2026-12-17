-- Review-only inverse. Require the exact proposed authenticated reader.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $basis_reuse_inverse$
declare
  target regprocedure := 'public.static_weekly_manual_period_basis(uuid,uuid,date,bigint,uuid)'::regprocedure;
  observed text := pg_get_functiondef(target);
begin
  if public.static_weekly_digest_text(observed) is distinct from 'fdc30860611ec07f8abc7ecfad17af7ba8c9d6f3a9df5525473c6115e378126f' then
    raise exception 'Review 137 prior-route inverse preimage differs';
  end if;
  execute replace(observed,$anchor$'acceptedRouteCandidates',custodial_coverall.prior_accepted_route_candidates(
   p_publication,version,frame,ctx->'originalCommand',normal_source,exceptions),
  'priorRefreshTargets',public.static_weekly_v11_read_current_refresh_targets($anchor$,$anchor$'priorRefreshTargets',public.static_weekly_v11_read_current_refresh_targets($anchor$);
  if public.static_weekly_digest_text(pg_get_functiondef(target)) is distinct from '6ddda335a3747a28be81fea7e262fd3b11f224b1a46a60f85965639e69fd55cf' then
    raise exception 'Review 137 prior-route inverse postimage differs';
  end if;
end $basis_reuse_inverse$;
drop function custodial_coverall.prior_accepted_route_candidates(uuid,uuid,date,jsonb,jsonb,jsonb);
drop function custodial_coverall.prior_accepted_route_day(uuid,uuid,date,date);
commit;
