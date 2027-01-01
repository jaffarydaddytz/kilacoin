import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { openapi } from '../../../src/config/swagger.js';
test('OpenAPI covers registered routes', () => {
 const expected = new Set(['GET /health','GET /ready']);
 for (const mod of readdirSync('src/modules')) {
  for (const file of readdirSync(`src/modules/${mod}`).filter(f=>f.endsWith('.routes.js'))) {
   const source=readFileSync(`src/modules/${mod}/${file}`,'utf8');
   const prefix='/api/v1'+(['finance','binders'].includes(mod)?'':'/'+mod);
   for(const match of source.matchAll(/router\.(get|post|patch|delete)\(\s*'([^']+)'/g)) expected.add(match[1].toUpperCase()+' '+prefix+match[2].replace(/\/$/,'').replace(/:(\w+)/g,'{$1}'));
   for(const match of source.matchAll(/register\('([^']+)','([^']+)'/g)) expected.add(match[1].toUpperCase()+' '+prefix+match[2].replace(/:(\w+)/g,'{$1}'));
  }
 }
 const actual=new Set(); const ids=new Set();
 for(const [path,methods] of Object.entries(openapi.paths)) for(const [method,op] of Object.entries(methods)) {
  actual.add(method.toUpperCase()+' '+path);
  if(!op.responses || !op.operationId || ids.has(op.operationId)) throw Error('Invalid operation '+path);
  ids.add(op.operationId);
  for(const [,name] of path.matchAll(/\{(\w+)\}/g)) if(!op.parameters?.some(p=>p.in==='path'&&p.name===name&&p.required)) throw Error('Missing path parameter '+path);
 }
 const missing=[...expected].filter(x=>!actual.has(x)); const extra=[...actual].filter(x=>!expected.has(x));
 if(missing.length||extra.length) throw Error(JSON.stringify({missing,extra}));
 console.log(`${actual.size} documented operations`);
});
