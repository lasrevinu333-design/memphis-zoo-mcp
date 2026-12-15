import assert from 'node:assert/strict';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';

// The authenticated pg_dump contains Realtime's native types alongside
// the Auth and Storage definitions. These declarations describe no backed-up
// ordinary column. Validate their complete definitions and owners as DATA.
export const current429ApplicationSchemaSha256 = 'b293878781943e6f93b7b6fb5a985e487a7ed860007f5e53fe41bc146edae015';
const december6ApplicationSchemaSha256 = 'be768a41fb0e9cf3f0ed2fb43e7b1140230d8229dab17f1cb58c0180cdaa2660';
const november30ApplicationSchemaSha256 = '892604621863b4c54baa6c35ab4cf2ff3255c46f7731c80f005d2f32a7750ecd';

// Historical restore readers still require the preceding dumps. The forward
// release selects only the current archive and its matching schema digest.
export function hasSignedRealtimeSchema(digest) {
  return digest === 'ce8ea158f6aacf4e828c1cb8feace05518c2c818cdcc89b843131dd5257b885d' || digest === current429ApplicationSchemaSha256 || digest === december6ApplicationSchemaSha256 || digest === november30ApplicationSchemaSha256;
}

const shapes = {
  action: "ENUM ('INSERT','UPDATE','DELETE','TRUNCATE','ERROR')",
  equality_op: "ENUM ('eq','neq','lt','lte','gt','gte','in','like','ilike','is','match','imatch','isdistinct')",
  user_defined_filter: '(column_name text, op realtime.equality_op, value text, negate boolean)',
  wal_column: '(name text, type_name text, type_oid oid, value jsonb, is_pkey boolean, is_selectable boolean)',
  wal_rls: '(wal jsonb, is_rls_enabled boolean, subscription_ids uuid[], errors text[])',
};

function signature(tokens) {
  return JSON.stringify(tokens.map(({kind, quoted, value}) => [kind, quoted, value]));
}

const expected = new Map();
function expect(sql, id, prerequisite) {
  const {statements} = splitSchemaStatements(sql);
  assert.equal(statements.length, 1);
  expected.set(signature(statements[0].tokens), {id, prerequisite});
}
expect('CREATE SCHEMA realtime;', 'schema', null);
expect('ALTER SCHEMA realtime OWNER TO supabase_admin;', 'schema_owner', 'schema');
for (const [name, shape] of Object.entries(shapes)) {
  const type = 'realtime.' + name;
  expect('CREATE TYPE ' + type + ' AS ' + shape + ';', type, 'schema_owner');
  expect('ALTER TYPE ' + type + ' OWNER TO supabase_realtime_admin;', type + '.owner', type);
}

export function verifyRealtimeTypeDeclarations(statements) {
  const checked = new Set();
  const seen = new Set();
  for (const statement of statements) {
    const [verb, object, namespace] = statement.tokens;
    if (verb?.value === 'drop' && ['schema', 'type'].includes(object?.value) && seen.size
        && statement.tokens.some(token => token.kind === 'identifier' && token.value === 'realtime')) {
      throw new Error('Realtime declaration removed after its definition');
    }
    if (!['create', 'alter'].includes(verb?.value) || !['schema', 'type'].includes(object?.value) || namespace?.value !== 'realtime') continue;
    const declaration = expected.get(signature(statement.tokens));
    assert.ok(declaration && !seen.has(declaration.id), 'Unexpected or repeated Realtime declaration');
    assert.ok(declaration.prerequisite === null || seen.has(declaration.prerequisite), 'Missing Realtime declaration prerequisite');
    seen.add(declaration.id);
    checked.add(statement);
  }
  assert.equal(seen.size, expected.size, 'Incomplete original Realtime definitions or owners');
  return checked;
}
