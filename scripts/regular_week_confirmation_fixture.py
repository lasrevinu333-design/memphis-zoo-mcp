"""Use with regular_week_stage_fixture only. Load the exact current confirmation
function body for synthetic schedule checks in a disposable networkless cluster."""
from regular_week_stage_fixture import part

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
 return '\n'.join([part('20261031125902',2694,2721),part('20261031125902',2099,2139),accepted,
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
