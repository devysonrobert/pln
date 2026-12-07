import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,id,empty,command,cnpj,key,nsu,relay} from "./fiscal-distribution-erp-fixture.mjs";

test("a ponte recusa redirecionamentos sem seguir o destino nem ler o corpo",async()=>{
  for (const status of [300,301,302,303,307,308,399]) {
    const requests=[];
    let cancelled=false;
    const f=fixture({relayFetch:async(url,init)=>{
      requests.push({url,redirect:init.redirect});
      const body=new ReadableStream({
        start(controller){controller.enqueue(new TextEncoder().encode("{}"));controller.close()},
        cancel(){cancelled=true},
      });
      return new Response(body,{status,headers:{"location":"https://destino.invalid/","content-type":"application/json"}});
    }});
    assert.equal((await f.http()).data.code,"RELAY_UNAVAILABLE");
    assert.deepEqual(requests,[{url:relay+"/cofre-distribuicao",redirect:"manual"}]);
    assert.equal(cancelled,true);
    assert.equal(f.opened(),0);
  }
});

test("login, empresa, origem e consentimento precedem a ponte",async()=>{
  const f=fixture();
  assert.equal((await f.http("GET",null,"")).status,401);
  assert.equal((await f.http("GET",null,"outro")).status,404);
  assert.equal((await f.http("POST",command,owner,"","https://outro.example.invalid")).status,403);
  for(const bad of [{...command,consent:""}, {...command,environment:"1"}, {...command,cursor:nsu}])assert.equal((await f.http("POST",bad)).status,400);
  assert.equal(f.calls.length,0);assert.equal(f.opened(),0);
});
test("disponibilidade não abre A1 e recusa da posição não consome lote",async()=>{
  const f=fixture();f.opts.available=false;
  assert.equal((await f.http()).data.code,"CERTIFICATE_UNAVAILABLE");
  f.opts.available=true;f.opts.enabled=false;assert.equal((await f.http()).data.code,"RELAY_UNAVAILABLE");
  f.opts.enabled=true;f.opts.ready="CURSOR_NOT_INITIALIZED";
  assert.equal((await f.http()).data.code,f.opts.ready);assert.equal((await f.http("POST",command)).status,409);
  assert.equal(f.posts(),0);assert.equal(f.opened(),0);
});
test("lote vazio e repetição inclusive concorrente leem o mesmo recibo",async()=>{
  const f=fixture();const results=await Promise.all([f.http("POST",command),f.http("POST",command)]);
  assert.ok(results.every(x=>x.status===200));const saved=await f.http("GET",null,owner,"&requestId="+id);
  assert.equal(saved.data.result.status,"137");assert.equal(saved.data.result.documentCount,0);
  assert.deepEqual((await f.http("POST",command)).data,saved.data);
  assert.equal(f.opened(),1);assert.equal(f.posts(),1);
  assert.equal((await f.http("GET",null,"outro","&requestId="+id)).status,404);
});
test("resultados 138, 656 e rejeição guardam apenas o retorno fiscal contratado",async()=>{
  const f=fixture();f.opts.result={...empty,status:"138",state:"stored",documentCount:1,documents:[{
    key,number:"1",nsu,kind:"event_summary",issuerCnpj:cnpj,role:"interested",issuedOn:null,issuerName:null,eventType:"110111",eventOn:"2026-11-30",extra:"omit"}]};
  const result=(await f.http("POST",command)).data.result;
  assert.equal(result.documents[0].role,"interested");assert.equal(result.documents[0].kind,"event_summary");assert.equal(result.documents[0].extra,undefined);
  for(const [status,state] of [["656","rate_limited"],["999","rejected"]]){
    const g=fixture();g.opts.result={...empty,status,state};
    assert.equal((await g.http("POST",command)).data.result.state,state);
  }
});
test("mudança de vínculo, ausência de resposta e resposta inválida preservam recibo sem reenvio",async()=>{
  const changed=fixture();changed.opts.swapped=true;
  assert.equal((await changed.http("POST",command)).data.state,"not_sent");assert.equal(changed.posts(),0);
  for(const data of [new Error("No response"),{...empty,environment:"production"},{...empty,documentCount:1}]){
    const f=fixture();f.opts.result=data;
    assert.equal((await f.http("POST",command)).data.state,"unconfirmed");
    assert.equal((await f.http("POST",command)).data.state,"unconfirmed");assert.equal(f.posts(),1);
  }
  const r=fixture();r.opts.code=409;r.opts.result={error:"CURSOR_BUSY"};
  assert.equal((await r.http("POST",command)).data.state,"not_sent");
});
