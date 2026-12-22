"""Use with regular_week_stage_fixture only. Load the exact current confirmation
function body for synthetic schedule checks in a disposable networkless cluster."""
from pathlib import Path
import re
from regular_week_stage_fixture import part

def with_absence_observations(accepted):
 # Step 19 changes both staffing and the older manual writer. This fixture
 # exercises only staffing. Use the selected edits and the real observation
 # table and functions, including the later standing comparison in step 22.
 alerts=Path('proposals/accepted-absence-alerts.sql').read_text()
 standing=Path('proposals/absence-alert-standing-baseline.review.sql').read_text()
 edits=alerts.split('case target\n',1)[1].split("when 'public.static_weekly_finalize_manual_recurring",1)[0]
 changes=re.findall(r'\$needle\$(.*?)\$needle\$,\$replacement\$(.*?)\$replacement\$',edits,re.S)
 assert len(changes)==3
 for before,after in changes:
  assert accepted.count(before)==1
  updated=accepted.replace(before,after)
  assert updated.replace(after,before)==accepted
  accepted=updated
 schema=alerts[alerts.index('create table custodial_coverall.absence_alert_observations'):alerts.index('select custodial_coverall.absence_alert_acceptance_hooks(true);')]
 return '\n'.join([schema,standing[standing.index('do $guard$'):standing.rindex('commit;')],accepted,
 """DO $test$ BEGIN
 IF public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)'::regprocedure))
  IS DISTINCT FROM '56a156611b46508adb9f7d8b0edd83afd72dc75f6b9515dc1da3b97b9d494bc6'
 THEN RAISE EXCEPTION 'Unexpected Scheduler acceptance function after absence observations';END IF;
 END $test$;"""])


def confirmation_defs():
 original=part('20261031125902',1807,2098)
 hook=part('20261031125902',3349,3350)
 old,new=[s.replace("''","'").replace('\\n','\n') for s in hook.split("',\n  E'")]
 old=old.strip()[1:]
 new=new.rstrip()[:-2]
 assert original.count(old)==1 and new.startswith(old)
 original=original.replace(old,new)
 patch=part('20261216052624',120,126)
 old=patch.split('$old$')[1]
 new=patch.split('$new$')[1]
 assert original.count(old)==1
 accepted=original.replace(old,new)
 assert accepted.replace(new,old)==original
 return '\n'.join([part('20261031125902',2694,2721),part('20261031125902',2099,2139),with_absence_observations(accepted),
 """REVOKE ALL ON FUNCTION public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid),
 public.static_weekly_v11_staged_projection_digest_matches(uuid,text,uuid),
 public.static_weekly_coverall_accept_companion(uuid,uuid,bigint) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)
  TO static_weekly_control_plane;
 """])

def empty_targets():
 return '\n'.join(["""
 DO $test$ BEGIN
  ASSERT NOT EXISTS(SELECT FROM public.devices);
  ASSERT NOT EXISTS(SELECT FROM public.device_auth_credentials);
 END $test$;
 ALTER TABLE public.devices ALTER COLUMN id TYPE uuid USING id::uuid, ADD PRIMARY KEY(id);
 ALTER TABLE public.device_auth_credentials ALTER COLUMN device_id TYPE uuid USING device_id::uuid, ADD PRIMARY KEY(credential_id);
 """,part('20260925050718',113,128)])
