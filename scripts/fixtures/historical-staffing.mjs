// Only the synthetic compatibility tests use the pre-editor staffing solver.
// The service never imports this module. The compiler comparison also bounds
// the spread by actual minutes on duty, matching its independent verifier.
import assert from 'node:assert/strict';
import {validateOwnerEligibilityConfig,normalGeographyRestrictionApplies,isHardForbidden,mandatoryNormalOwner}
  from '../../src/static-weekly-owner-eligibility.js';
import {recurringIntegerLoadRange} from './schedule-history/static-weekly-recurring-phase-authority.js';
import {recurringSecondaryOwnerReference} from './schedule-history/static-weekly-recurring-staffing-adaptation.js';
const correctionConfigDigest='5aded7a189e3fd70faaa8062c1bea9e6f2e09749ae7c4a238acbf9e84010c11a';
const expression = (terms) => terms.length
  ? terms.map(([n, variable]) => `${n < 0 ? "-" : "+"} ${Math.abs(n)} ${variable}`).join(" ").replace(/^\+ /, "")
  : "0";

export const deriveRecurringStaffingPattern = input => historicalPattern(input,false);
export const deriveForCompiler = input => historicalPattern(input,true);

function historicalPattern({ currentConfig, targetSlots, fullOwners, fullConfig, highs },checkAvailability) {
  assert.ok(currentConfig && targetSlots && fullOwners && highs?.solve);
  validateOwnerEligibilityConfig({...currentConfig,slots:targetSlots});
  const keys = Object.keys(currentConfig.slots).sort();
  assert.deepEqual(Object.keys(targetSlots).sort(), keys, "nine stable positions must be retained");
  assert.equal(keys.length, 9, "nine employee positions required");
  const activeKeys = keys.filter((key) => targetSlots[key].vacancy !== true);
  assert.ok(activeKeys.length >= 6 && activeKeys.length <= 9, "supported staffing is six to nine");
  const incumbentIds = activeKeys.map((key) => String(targetSlots[key].personId || "").toLowerCase());
  assert.equal(new Set(incumbentIds).size, activeKeys.length, "one current employee may occupy only one position");
  for (const key of keys) {
    assert.equal(targetSlots[key].slotId, currentConfig.slots[key].slotId, `stable position changed: ${key}`);
    assert.deepEqual(targetSlots[key].workDays, currentConfig.slots[key].workDays, `work pattern changed: ${key}`);
    assert.deepEqual(targetSlots[key].shift, currentConfig.slots[key].shift, `shift changed: ${key}`);
    assert.deepEqual(targetSlots[key].lunch, currentConfig.slots[key].lunch, `fixed lunch changed: ${key}`);
    if (targetSlots[key].vacancy !== true) {
      assert.match(String(targetSlots[key].personId || ""), /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i, `incumbent identity required: ${key}`);
      assert.ok(String(targetSlots[key].name || "").trim(), `incumbent name required: ${key}`);
    }
  }
  if (activeKeys.length === 9) {
    assert.ok(fullConfig, "approved full nine-position source required for nine staff");
    // All positions staffed: return the owner's existing nine-position source
    // exactly, including its intentionally split families. Change only the
    // current incumbencies; former people in the base packet are not revived.
    assert.deepEqual(Object.keys(fullConfig.slots).sort(), keys);
    const restored = structuredClone(fullConfig);
    restored.slots = structuredClone(targetSlots);
    restored.effectiveDate = currentConfig.effectiveDate;
    restored.correctionNotes = [
      "Nine staffed positions use the existing approved full-staff position pattern without re-optimization.",
      "Incumbents are current roster identities only; historical people are not restored from the pattern."
    ];
    return { config: restored, preview: [{ pattern: "existing-nine-position-template", publicationRequired: true }] };
  }
  const result = structuredClone(currentConfig);
  result.slots = structuredClone(targetSlots);
  result.preserveBaseDays = [];
  result.overrides = {};
  const preview = [];
  const restroom = new Set(result.publicRestroomFamilies);
  const isFullPositionPattern = currentConfig.preserveBaseDays?.length > 0;
  if (isFullPositionPattern) {
    assert.ok(fullConfig, "full-position source required when reducing from nine staff");
    assert.deepEqual(currentConfig.overrides, fullConfig.overrides, "current full-position overrides changed");
    assert.deepEqual(currentConfig.preserveBaseDays, fullConfig.preserveBaseDays,
      "current full-position base days changed");
  }
  for (let day = 0; day < 7; day += 1) {
    result.overrides[String(day)] = {};
    for (const phase of ["morning", "equalized"]) {
      const previous = currentConfig.overrides?.[String(day)]?.[phase]
        || (isFullPositionPattern && Object.fromEntries(keys.map((owner) => [owner,
          Object.entries(fullOwners[String(day)]?.[phase] || {})
            .filter(([, preferred]) => preferred === owner).map(([family]) => family)])));
      assert.ok(previous, `current static baseline missing ${day}/${phase}`);
      const sourceOwner = new Map();
      for (const [owner, families] of Object.entries(previous)) for (const family of families) {
        assert.ok(!sourceOwner.has(family), `duplicate current family ${day}/${phase}/${family}`);
        sourceOwner.set(family, owner);
      }
      const families = [...sourceOwner.keys()].sort();
      const owners = activeKeys.filter((key) => targetSlots[key].workDays.includes(day));
      assert.ok(owners.length >= 3, `insufficient working custodians ${day}`);
      const vars = new Map();
      const all = [];
      for (let f = 0; f < families.length; f += 1) for (let o = 0; o < owners.length; o += 1) {
        const family = families[f], owner = owners[o];
        if(result.fullNineReductionBinding){
          assert.equal(result.fullNineReductionBinding.correctionAuthorityDigest,correctionConfigDigest,'normal reduction correction authority changed');
          const mandatory=phase==='equalized'?result.fullNineReductionBinding.mandatoryPrimaryOwnerBindings
            .find(b=>b.dayOfWeek===day&&b.family===family):null;
          if(mandatory&&targetSlots[owner].slotId!==mandatory.mandatoryPrimarySlotId)continue;
        }
        if (isHardForbidden(targetSlots[owner],family,day)) continue;
        const protectedOwner=mandatoryNormalOwner(result,family,day);
        if(protectedOwner&&owners.some(k=>targetSlots[k].slotId===protectedOwner)&&targetSlots[owner].slotId!==protectedOwner)continue;
        if (normalGeographyRestrictionApplies({key:owner,...targetSlots[owner]})
          && !targetSlots[owner].normalAssignmentFamilies.includes(family)) continue;
        // Monday-only route packages stay with their actual handout owner.
        if (result.mondayOnlyFamilies.includes(family) && sourceOwner.get(family) !== owner) continue;
        const variable = `x_${f}_${o}`;
        vars.set(`${family}\0${owner}`, variable); all.push(variable);
      }
      const termsFor = (owner, weighted, sitesOnly = false) => families.flatMap((family) => {
        const variable = vars.get(`${family}\0${owner}`);
        return variable && (!sitesOnly || restroom.has(family))
          ? [[weighted ? result.weights[family] * 2 : 1, variable]] : [];
      });
      const constraints = families.map((family, index) => {
        const options = owners.map((owner) => vars.get(`${family}\0${owner}`)).filter(Boolean);
        assert.ok(options.length, `unassignable family ${day}/${phase}/${family}`);
        return ` cover_${index}: ${expression(options.map((variable) => [1, variable]))} = 1`;
      });
      // All weights here are doubled. Use integral cross products for the
      // two points per actual available hour ceiling in the historical compiler.
      const available=key=>{
        const slot=targetSlots[key],lunch=slot.lunchByDay?.[String(day)]||slot.lunch;
        const time=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
        const split=time('09:45');
        const begin=phase==='morning'?time(slot.shift[0]):split;
        const end=phase==='morning'?split:time(slot.shift[1]);
        const work=end-begin-Math.max(0,Math.min(end,time(lunch[1]))-Math.max(begin,time(lunch[0])));
        assert.ok(work>0);
        return work;
      };
      for (let a = 0; a < owners.length; a += 1) for (let b = 0; b < owners.length; b += 1) if (a !== b) {
        if(checkAvailability){
          const ma=available(owners[a]),mb=available(owners[b]);
          const rates=[...termsFor(owners[a],true).map(([n,v])=>[n*mb,v]),
            ...termsFor(owners[b],true).map(([n,v])=>[-n*ma,v])];
          constraints.push(` rate_${a}_${b}: ${expression(rates)} <= ${Math.floor(ma*mb/15)}`);
        }
        constraints.push(` sites_${a}_${b}: ${expression([...termsFor(owners[a], false, true), ...termsFor(owners[b], false, true).map(([n,v]) => [-n,v])])} <= 1`);
        if (phase === "equalized") constraints.push(` load_${a}_${b}: ${expression([...termsFor(owners[a], true), ...termsFor(owners[b], true).map(([n,v]) => [-n,v])])} <= 3`);
      }
      if (phase === "equalized") {
        // Preserve the existing <=3 pairwise integer workload rule. Its fixed
        // sum implies tighter per-owner integer bounds; no allocation or
        // objective is removed from the original feasible integer model.
        const total=families.reduce((sum,family)=>sum+result.weights[family]*2,0),
          range=recurringIntegerLoadRange({total,owners:owners.length,spread:3});
        for(const [index,owner]of owners.entries()) {
          constraints.push(` integer_load_floor_${index}: ${expression(termsFor(owner,true))} >= ${range.lower}`);
          constraints.push(` integer_load_ceiling_${index}: ${expression(termsFor(owner,true))} <= ${range.upper}`);
        }
      }
      const groups = new Map();
      if (phase === "morning") {
        for (const owner of owners) {
          const start = targetSlots[owner].shift[0];
          groups.set(start, [...(groups.get(start) || []), owner]);
        }
        const starts = [...groups.keys()].sort();
        for (let i = 1; i < starts.length; i += 1) {
          const early = groups.get(starts[i - 1]), late = groups.get(starts[i]);
          constraints.push(` ladder_${i}: ${expression([
            ...early.flatMap((owner) => termsFor(owner, true).map(([n,v]) => [-n * late.length,v])),
            ...late.flatMap((owner) => termsFor(owner, true).map(([n,v]) => [n * early.length,v])),
          ])} <= 0`);
        }
      }
      const costs = new Map();
      const secondaryReferences=new Map(families.map(family=>[family,recurringSecondaryOwnerReference({currentConfig,fullOwners,
        day,phase,family,sourceOwner})]));
      for (const family of families) for (const owner of owners) {
        const variable = vars.get(`${family}\0${owner}`);
        if (!variable) continue;
        const fullOwner = secondaryReferences.get(family).owner;
        // Preserve current geography first. Within balanced solutions, prefer
        // the approved nine-position area and that position's normal region.
        const cost = (sourceOwner.get(family) !== owner ? 100 : 0)
          + (fullOwner !== owner ? 4 : 0)
          + (targetSlots[owner].normalAssignmentFamilies?.includes(family) ? 0 : 2);
        costs.set(variable, cost);
      }
      const primary = [...costs].map(([variable, cost]) => [cost, variable]);
      const fixed = [];
      const solve = (objective, extra = []) => highs.solve(
        `Minimize\n obj: ${expression(objective)}\nSubject To\n${[...constraints, ...fixed, ...extra].join("\n")}\nBinary\n ${all.join(" ")}\nEnd`,
        { time_limit: 30, mip_rel_gap: 0 },
      );
      const selected = (solution) => families.map((family) => {
        const choices = owners.map((owner) => vars.get(`${family}\0${owner}`))
          .filter((variable) => variable && solution.Columns[variable]?.Primal > 0.5);
        assert.equal(choices.length, 1, `non-unique owner ${day}/${phase}/${family}`);
        return choices[0];
      });
      let solved = solve(primary);
      assert.equal(solved.Status, "Optimal", `no balanced ${activeKeys.length}-person plan ${day}/${phase}: ${solved.Status}`);
      const optimum = selected(solved).reduce((sum, variable) => sum + costs.get(variable), 0);
      fixed.push(` primary_opt: ${expression(primary)} = ${optimum}`);
      for (let offset = 0; offset < families.length; offset += 10) {
        const chunk = families.slice(offset, offset + 10);
        const objective = chunk.flatMap((family, index) => owners.flatMap((owner, ownerIndex) => {
          const variable = vars.get(`${family}\0${owner}`);
          const coefficient = ownerIndex * (owners.length ** (chunk.length - index - 1));
          return variable && coefficient ? [[coefficient, variable]] : [];
        }));
        solved = solve(objective);
        assert.equal(solved.Status, "Optimal", `tie selection failed ${day}/${phase}/${offset}`);
        const value = objective.reduce((sum, [n, variable]) => sum + (solved.Columns[variable]?.Primal > 0.5 ? n : 0), 0);
        assert.ok(Number.isSafeInteger(value));
        fixed.push(` lex_${offset}: ${expression(objective)} = ${value}`);
      }
      const exact = selected(solved);
      const alternate = solve(primary, [` no_alternate: ${expression(exact.map((variable) => [1,variable]))} <= ${families.length - 1}`]);
      assert.equal(alternate.Status, "Infeasible", `plan not proven unique ${day}/${phase}`);
      const chosen = Object.fromEntries(owners.map((owner) => [owner, []]));
      for (const family of families) {
        const owner = owners.find((key) => {
          const variable = vars.get(`${family}\0${key}`);
          return variable && solved.Columns[variable]?.Primal > 0.5;
        });
        assert.ok(owner); chosen[owner].push(family);
      }
      assert.ok(owners.every((owner) => chosen[owner].length), `empty staffed shift ${day}/${phase}`);
      result.overrides[String(day)][phase] = chosen;
      preview.push({ day, phase, secondaryPreferenceBindings:[...secondaryReferences.values()].filter(row=>row.kind!=='HISTORICAL_FULL_POSITION'),
        employees: owners.map((owner) => ({ owner,
        weightedLoad: chosen[owner].reduce((n,family) => n + result.weights[family], 0),
        restroomSites: chosen[owner].filter((family) => restroom.has(family)).length,
        gained: chosen[owner].filter((family) => sourceOwner.get(family) !== owner),
        released: [...sourceOwner].filter(([family, prior]) => prior === owner && !chosen[owner].includes(family)).map(([family]) => family),
      })) });
    }
  }
  result.correctionNotes = [
    `${activeKeys.length} actual incumbents in nine stable positions; source is a manager-preview candidate, not an automatic daily reshuffle.`,
    "Six-person current and approved nine-position geographic patterns bound redistribution; fixed lunches and hard restrictions retained.",
    "Publication must be independently reviewed, revision-bound, protected-work safe and explicitly manager-confirmed."
  ];
  return { config: result, preview };
}
