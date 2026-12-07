import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root=fileURLToPath(new URL("../",import.meta.url)), native=createRequire(import.meta.url);
export const origin="https://erp.example.invalid", relay="https://bridge.example.invalid/status", companyId="qa-company";
export const consent="cofre-distribuicao-hml-v1", preflight="cofre_distribution_preflight_v1", operation="cofre_distribution_v1";
export const id="11111111-1111-4111-8111-111111111111", owner="qa-owner", cnpj="11222333000181", nsu="000000000000001";
export const key="352611"+cnpj+"550010000000011123456789";
export const empty={operation,environment:"homologation",status:"137",state:"empty",documents:[],documentCount:0,cursor:nsu,notBefore:1893456000000};
export function fixture({relayFetch, realSeal=false, masterKey=Buffer.alloc(32,1).toString('base64')}={}){
  const values=new Map(), calls=[], modules=new Map(), stored=Buffer.from("mock object; no PKCS12");
  const opts={enabled:true,ready:"READY",available:true,swapped:false,result:empty,code:200};
  let opened=0, matches=0, auth;
  const c={id:companyId,cnpj,active:true,state:"SP",revision:1}, certificate={id:"qa-a1",companyCnpj:cnpj,status:"active",validityStatus:"within_dates",fingerprintSha256:"a".repeat(64)};
  const verify=async(who,selected)=>{if(who!==owner||selected!==companyId)throw new auth.CatalogError("Empresa indisponível.",404);return c};
  const objects={
    async get(name){if(name==="qa/object")return {size:stored.length,arrayBuffer:async()=>Uint8Array.from(stored).buffer};const v=values.get(name);return v?{json:async()=>JSON.parse(v)}:null},
    async put(name,data,condition){if(condition?.onlyIf?.etagDoesNotMatch==="*"&&values.has(name))return null;values.set(name,data);return {etag:"local-version"}},
  };
  const replacements = {
    "cloudflare:workers":{env:{BUCKET:objects,PLN_FISCAL_VAULT_KEY_V1:"local-only"}},
    "./fiscal-store":{getFiscalCompany:verify},
    "./fiscal-activation-types":{FISCAL_ACTIVATION_EXPECTED_URL:relay},
    "./fiscal-activation-store":{resolveFiscalActivationConnector:async()=>({ready:opts.enabled,url:relay,key:masterKey})},
    "./fiscal-sefaz-store":{getFiscalSefazWorkspace:async(who,selected)=>({company:await verify(who,selected),certificate:opts.available?certificate:null}),
      exactActiveCertificate:async()=>opts.swapped&&++matches>1?null:{objectKey:"qa/object",cipherSha256:createHash("sha256").update(stored).digest("hex")},
      readBounded:async stream=>new Uint8Array(await new Response(stream).arrayBuffer())},
    "./fiscal-certificate-crypto":{FISCAL_PKCS12_CRYPTO_LIMITS:{envelopeBytes:8192},decryptFiscalCertificate:async()=>{opened++;return {pfxBytes:new TextEncoder().encode("inert fixture for transport, not a certificate"),password:"mock"}}},
    "./fiscal-sefaz-protocol":{sealSefazRequest:async(ctx,req,secret)=>{assert.equal(ctx.companyCnpj,cnpj);assert.equal(req,id);assert.equal(secret.password,"mock");return {sealed:"fixture-envelope"}}},
  };
  if(realSeal) delete replacements["./fiscal-sefaz-protocol"];
  async function fakeFetch(url,init) {
    if(relayFetch) return relayFetch(url,init);
    assert.equal(url,relay+"/cofre-distribuicao");
    assert.equal(init.redirect,"manual");
    assert.ok(init.headers["X-PLN-Proof"]);
    const body=JSON.parse(init.body);calls.push(body);
    if(body.operation===preflight) return Response.json({operation:preflight,environment:"homologation",ready:opts.ready==="READY",code:opts.ready,notBefore:null});
    assert.deepEqual(body,{operation,consent,envelope:'{"sealed":"fixture-envelope"}'});
    if(opts.result instanceof Error)throw opts.result;
    return Response.json(opts.result,{status:opts.code});
  }
  function load(filename){
    if(modules.has(filename))return modules.get(filename).exports;
    const module={exports:{}};modules.set(filename,module);
    const source=ts.transpileModule(fs.readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const req=specifier=>{
      if(Object.hasOwn(replacements,specifier))return replacements[specifier];
      if(specifier.startsWith("@/"))return load(path.join(root,specifier.slice(2)+".ts"));
      if(specifier.startsWith("."))return load(path.resolve(path.dirname(filename),specifier+".ts"));
      return native(specifier);
    };
    new vm.Script("(function(require,module,exports,fetch){"+source+"\n})",{filename}).runInThisContext()(req,module,module.exports,fakeFetch);
    return module.exports;
  }
  auth=load(path.join(root,"lib/catalog-auth.ts"));
  const routes=load(path.join(root,"app/api/fiscal/cofre/distribuicao/route.ts"));
  async function http(method="GET",body,who=owner,query="",site=origin){
    const headers={origin:site,"content-type":"application/json"};if(who)headers["oai-authenticated-user-id"]=who;
    const r=await routes[method](new Request(origin+"/api/fiscal/cofre/distribuicao"+(method==="GET"?"?companyId="+companyId+query:""),{method,headers,body:body?JSON.stringify(body):undefined}));
    return {status:r.status,data:await r.json()};
  }
  return {http,opts,calls,opened:()=>opened,posts:()=>calls.filter(x=>x.operation===operation).length};
}
export const command={companyId,requestId:id,consent};
