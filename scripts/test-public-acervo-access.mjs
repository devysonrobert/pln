import assert from 'node:assert/strict';
import { servePublicAcervoPhoto } from '../lib/public-acervo-access.ts';

const id='4fbbed27-ab02-4b58-86e2-67986ced44c0';
const config={ownerId:'verified-gallery-owner',key:'fixture-'.repeat(8)};
const base='https://example.test/api/acervo-publico/photos/';
let reads=0;
const reader=async(owner,photo)=>{
  reads++; assert.equal(owner,config.ownerId); assert.equal(photo,id);
  return new Response(new Uint8Array([255,216,255]),{headers:{'Content-Type':'image/jpeg','Content-Disposition':'inline; filename="private-original-name.jpg"','Set-Cookie':'private=value','Content-Length':'3'}});
};
const req=(method='GET',key=config.key)=>new Request(base+id,{method,headers:{'x-pln-acervo-key':key,'oai-authenticated-user-id':'visitor-is-not-the-owner'}});
assert.equal((await servePublicAcervoPhoto(req('GET','wrong'),id,config,reader)).status,401);
assert.equal((await servePublicAcervoPhoto(req('POST'),id,config,reader)).status,405);
assert.equal((await servePublicAcervoPhoto(req(),id,{},reader)).status,503);
assert.equal((await servePublicAcervoPhoto(req(),'../../fiscal',config,reader)).status,404);
assert.equal(reads,0);
const valid=await servePublicAcervoPhoto(req(),id,config,reader);
assert.equal(valid.status,200); assert.equal(valid.headers.get('Content-Type'),'image/jpeg');
assert.equal(valid.headers.get('Content-Disposition'),'inline'); assert.equal(valid.headers.get('Set-Cookie'),null);
assert.deepEqual([...new Uint8Array(await valid.arrayBuffer())],[255,216,255]);
const missing=await servePublicAcervoPhoto(req(),id,config,async()=>{throw {status:404}});
assert.equal(missing.status,404);
const unsafe=await servePublicAcervoPhoto(req(),id,config,async()=>new Response('<script>private</script>',{headers:{'Content-Type':'text/html'}}));
assert.equal(unsafe.status,404);
console.log('Public gallery access: authorization, fixed owner, allowed image types, path validation and private-header stripping verified.');
