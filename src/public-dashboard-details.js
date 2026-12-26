import {managerOnDuty,chicagoServiceDate} from './manager-on-duty.js';
import {projectOperationsEvents} from './operations-board.js';

// Owner-authorized link access to operational display facts. This is a separate
// read surface, not an anonymous manager session or a grant on manager routes.
const scalar = value => value === null || ['string','number','boolean'].includes(typeof value);
function pick(value, fields) {
  return Object.fromEntries(fields.filter(key => Object.hasOwn(value || {}, key))
    .map(key => {
      const field = value[key];
      // The PostgreSQL reader returns timestamp columns as Date objects. Match
      // normal JSON serialization before filtering approved display fields.
      if (field instanceof Date) {
        if (!Number.isFinite(field.getTime())) throw Error('public_display_source_invalid');
        return [key, field.toISOString()];
      }
      return [key, field];
    }).filter(([, field]) => scalar(field)));
}
function rows(value, fields, arrays = []) {
  if (!Array.isArray(value) || value.length > 10000) throw Error('public_display_source_invalid');
  return value.map(row => ({...pick(row, fields), ...Object.fromEntries(arrays
    .filter(key => Array.isArray(row?.[key]) && row[key].every(item => typeof item === 'string'))
    .map(key => [key, [...row[key]]]))}));
}
const LOCATION = ['location_id','location_code','location_name','location_type','form_type',
  'latest_employee_name','latest_completed_at','latest_checked_at','latest_completed_session_id',
  'latest_completed_session_uuid','latest_completed_at_display','open_ticket_count','status_code',
  'status_color','duration_display','open_session_status','open_session_uuid',
  'open_session_employee_name','open_session_started_at_display','latest_verified_check_at','latest_verified_checker_name'];
const TICKET = ['ticket_id','location_code','location_name','maintenance_issue','reported_by',
  'fixture_type','fixture_identifier','issue_source','out_of_order','date_submitted_display','created_at_display'];
// A public map needs to know whether a native visit had started at the
// observation, without receiving the private timestamp or device identity.
function visitMicros(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? BigInt(value.getTime()) * 1000n : null;
  if (typeof value !== 'string' || value.startsWith('0000-')
    || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return null;
  const ms = Date.parse(value), day = value.slice(0,10);
  if (!Number.isFinite(ms) || new Date(day + 'T00:00:00Z').toISOString().slice(0,10) !== day) return null;
  return BigInt(ms) * 1000n + BigInt((/\.(\d+)/.exec(value)?.[1] || '').padEnd(6,'0').slice(3));
}
function publicLocations(source, observed, generated, dayStart) {
  // Only closed results roll over at the operational boundary. An open
  // native visit can legitimately have started on the preceding day.
  const startOfDay=visitMicros(dayStart);
  const withinDay=value=>{
    const at=visitMicros(value);
    return at!==null && observed!==null && generated!==null && at<=observed && at<=generated
      && (dayStart==null || (startOfDay!==null && startOfDay<=at));
  };
  const locations = rows(source, LOCATION, ['services_performed']);
  for (const [index, location] of locations.entries()) {
    if (observed!==null) {
      if (!withinDay(location.latest_completed_at)) {
        for(const key of ['latest_completed_at','latest_completed_at_display','latest_completed_session_id',
          'latest_completed_session_uuid','latest_employee_name','duration_display']) location[key]=null;
        location.services_performed=[];
        if (['okay','ok'].includes(location.status_code) && !['active','pending_submit'].includes(location.open_session_status)) {
          location.status_code='unknown';
          location.status_color=null;
        }
      }
      if (!withinDay(location.latest_checked_at)) location.latest_checked_at=null;
      if (!withinDay(location.latest_verified_check_at)) {
        location.latest_verified_checker_name=null;
        location.latest_verified_check_at=null;
      }
    }
    if (!['active','pending_submit'].includes(location.open_session_status)) continue;
    const start = source[index].open_session_started_at;
    if (start == null) continue;
    const time = visitMicros(start);
    location.open_session_start_observed = time !== null && observed !== null && generated !== null
      && time <= observed && time <= generated;
    // Older viewers also need to withhold the actor when the start is invalid.
    if (!location.open_session_start_observed) {
      location.open_session_uuid = null;
      location.open_session_employee_name = null;
      location.open_session_started_at_display = null;
    }
  }
  return locations;
}
export function publicDashboardDetails(data) {
  if (data?.meta?.contracts?.dashboard !== 'dashboard.v1') throw Error('public_dashboard_contract_unavailable');
  const observed = visitMicros(data.snapshot?.snapshot_at), generated = visitMicros(data.meta.generated_at);
  return {
    snapshot: pick(data.snapshot, ['snapshot_at','operational_day_start','active_sessions','pending_submit_sessions',
      'closed_sessions_today','open_ticket_count','overdue_locations','due_soon_locations','in_progress_locations','active_locations']),
    meta: {...pick(data.meta,['generated_at']), contracts:{dashboard:'dashboard.v1'},audience:'public_readonly'},
    restrooms: publicLocations(data.restrooms, observed, generated, data.snapshot?.operational_day_start),
    exhibits: publicLocations(data.exhibits, observed, generated, data.snapshot?.operational_day_start),
    open_tickets: rows(data.open_tickets, TICKET),
  };
}
function mailFeed(feed, fields) {
  if (!['current','snapshot'].includes(feed?.state)) return {state:'unavailable',reason:'source_unavailable',rows:[]};
  return {...pick(feed,['state','generated_at','source_latest_at','coverage','mailbox_completeness_verified']),rows:rows(feed.rows,fields)};
}
export function publicOperationsDetails(events, mail, now = new Date(), city = null) {
  // Addressed employee messages and unresolved audiences are not a public event feed.
  const visible = events.filter(row => ['assigned_location','all_working_employees'].includes(row?.audience_scope));
  return {schema:'custodial.operations-board.v1',generated_at:now.toISOString(),timezone:'America/Chicago',
    events:projectOperationsEvents(visible),
    manager_on_duty:managerOnDuty(chicagoServiceDate(now)),
    schools:mailFeed(mail?.schools,['id','order_id','name','date','arrival_at','departure_at','departure_source',
      'status','issue','students','chaperones','teachers','unclassified','buses','adults','total']),
    spiceworks:mailFeed(mail?.spiceworks,['ticket_id','title','category','assignee','status','custodial','active']),
    spiceworks_activity:mailFeed(mail?.spiceworks_activity,['ticket_id','title','kind','from','to','at']),
    city:mailFeed(city,['id','work_order_id','facility','facility_label_conflict','description','status','requested_at','source_close_date','updated_at']),
    staff_locations:{state:'unavailable',reason:'qualified_location_projection_not_bound',rows:[]},school_departure_policy:null};
}
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value+'T12:00:00Z')) && new Date(value+'T12:00:00Z').toISOString().slice(0,10) === value;
export async function readPublicSchedule(runReadOnlySql, serviceDate) {
  if (!date(serviceDate)) throw Object.assign(Error('invalid_service_date'), {status:400});
  // One statement binds the roster and assignments to the same current accepted
  // publication/projection. Stale/absent authority returns no claimed schedule.
  const result = await runReadOnlySql(`select jsonb_build_object(
    'service_date',a.service_date,'current_service_date',public.sch_service_date(now()),
    'projection_status',a.projection_status,'version_id',a.version_id,
    'publication_id',a.publication_id,'projection_id',a.projection_id,
    'roster',(select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
      from public.static_weekly_v6_read_roster('${serviceDate}'::date) r
      where a.governed and a.projection_status='current'
      having count(*)=count(*) filter (where r.publication_id=a.publication_id and r.projection_id=a.projection_id
        and r.governed and r.projection_status='current' and r.version_id=a.version_id)),
    'assignments',coalesce((select jsonb_agg(to_jsonb(s)) from public.static_weekly_v6_read_schedule_segments('${serviceDate}'::date) s
      where a.governed and a.projection_status='current'),'[]'::jsonb)
    ) as data from public.static_weekly_v6_schedule_authority_state('${serviceDate}'::date) a`);
  const data = Array.isArray(result) && result.length === 1 ? result[0].data : null;
  // Validate the whole set before stripping bindings. Filtering a bad
  // interval out of an otherwise current response would hide a real gap.
  const items = data?.assignments;
  if (!data || data.service_date !== serviceDate || data.projection_status !== 'current'
    || !data.publication_id || !data.projection_id || !data.version_id || !Array.isArray(items) || !Array.isArray(data.roster)
    || (!items.length && !(date(data.current_service_date) && serviceDate < data.current_service_date))
    || items.some(row => !row?.segment_id || row.governed !== true || row.service_date !== serviceDate
      || row.projection_status !== 'current' || row.publication_id !== data.publication_id
      || row.projection_id !== data.projection_id || row.version_id !== data.version_id)
    || new Set(items.map(row => row.segment_id)).size !== items.length)
    return {service_date:serviceDate,projection_status:'unavailable',roster:[],assignments:[]};
  return {...pick(data,['service_date','projection_status','publication_id','projection_id']),
    roster:rows(data.roster,['employee_name','shift_start','shift_end','lunch_start','lunch_end','active','slot_label','staffing_state']),
    assignments:rows(data.assignments,['group_name','assigned_employee_name','coverage_start','coverage_end','status','coverage_purpose','service_mode'],['included_locations'])};
}
export function installPublicDashboardDetails(app, {readSummary, readEvents, readMail, readCity=async()=>null, runReadOnlySql, now=()=>new Date()}) {
  const readers = {
    summary:async()=>publicDashboardDetails(await readSummary()),
    operations:async()=>{
      const [events,mail,city] = await Promise.all([readEvents(),readMail().catch(()=>null),readCity().catch(()=>null)]);
      return publicOperationsDetails(events,mail,now(),city);
    },
    schedule:req=>readPublicSchedule(runReadOnlySql,req.query.service_date || now().toLocaleDateString('en-CA',{timeZone:'America/Chicago'})),
  };
  for (const [path,read] of Object.entries(readers)) {
    app.get('/viewer-api/'+path,async(req,res)=>{
      res.setHeader('Cache-Control','no-store');
      try {res.json({ok:true,data:await read(req)});}
      catch(error) {res.status(error.status===400?400:503).json({ok:false,error:error.status===400?'Invalid service date.':'Operational source unavailable.'});}
    });
    app.all('/viewer-api/'+path,(_req,res)=>res.status(405).json({ok:false,error:'Read-only dashboard.'}));
  }
}
