"use client";
import { useEffect, useRef, useState } from "react";
import { DISTRIBUTION_CONSENT, readinessMessages, type Readiness, type Receipt } from "@/lib/fiscal-distribution-types";

const route="/api/fiscal/cofre/distribuicao";
const fmt=(timestamp:number|string)=>new Date(timestamp).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const kinds={invoice:"NF-e",summary:"Resumo de NF-e",event:"Evento",event_summary:"Resumo de evento"};
const roles={issuer:"Emitente",recipient:"Destinatária",interested:"Interessada"};
class QueryError extends Error { constructor(readonly status:number,message:string){super(message);} }
async function query<T>(url:string,init?:RequestInit):Promise<T> {
  const response=await fetch(url,{...init,credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(72_000)});
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("A rota fiscal do ERP não confirmou a resposta.");
  const value=await response.json();
  if (!response.ok) {
    const message=value && typeof value==="object" && "error" in value && typeof value.error==="string" ? value.error : "O ERP não confirmou esta operação.";
    throw new QueryError(response.status,message);
  }
  return value as T;
}
export default function FiscalDistribution({company}:{company?:{id:string;cnpj:string;legalName:string}}) {
  const [check,setCheck]=useState<Readiness|null>(null),[consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [attempt,setAttempt]=useState<string|null>(null);
  const lock=useRef(false);
  const key="pln-cofre-hml-distribuicao:"+(company?.id || "");
  useEffect(()=>{try{setAttempt(sessionStorage.getItem(key));}catch{}},[key]);
  const keep=(id:string|null)=>{
    setAttempt(id);
    try { if(id)sessionStorage.setItem(key,id);else sessionStorage.removeItem(key); }catch{}
  };
  const execute=async(action:()=>Promise<void>)=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{await action();}catch(e){setError(e instanceof Error?e.message:"O ERP não confirmou a solicitação.");}
    finally{lock.current=false;setBusy(false);}
  };
  const url=route+"?companyId="+encodeURIComponent(company?.id || "");
  const pending=!!attempt && (!receipt || receipt.state==="processing" || receipt.state==="unconfirmed");
  const verify=()=>execute(async()=>{
    setCheck(null);setConsent(false);
    setCheck(await query<Readiness>(url));
  });
  const restore=()=>execute(async()=>{
    if(!attempt)return;
    try {setReceipt(await query<Receipt>(url+"&requestId="+encodeURIComponent(attempt)));}
    catch(e){if(e instanceof QueryError && e.status===404){keep(null);setReceipt(null);setCheck(null);}throw e;}
  });
  const submit=()=>execute(async()=>{
    if(!consent || !check?.ready || pending || !company)return;
    const id=crypto.randomUUID();keep(id);setReceipt(null);setCheck(null);setConsent(false);
    setReceipt(await query<Receipt>(route,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({companyId:company.id,requestId:id,consent:DISTRIBUTION_CONSENT})}));
  });
  const result=receipt?.result;
  return <section className="fiscal-vault-source fiscal-distribution" aria-label="Consulta de documentos na SEFAZ">
    <h3>Consultar documentos na SEFAZ</h3>
    <p>Distribuição de DF-e em homologação pelo CNPJ da empresa. A consulta lê um lote do Ambiente Nacional com o A1 cadastrado.</p>
    {!company?<p role="status">Selecione uma empresa no Fiscal para consultar.</p>:<>
      <p><strong>{company.legalName}</strong> · CNPJ {company.cnpj}</p>
      <div className="fiscal-distribution-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={()=>void verify()}>Verificar disponibilidade da consulta</button>
        {attempt&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void restore()}>Ver resultado da tentativa</button>}
      </div>
      {check&&<p role="status">{readinessMessages[check.code]} {check.notBefore ? "Horário informado: "+fmt(check.notBefore)+" (Brasília)." : ""}</p>}
      {pending&&<p role="status">Há uma tentativa registrada nesta aba. Consulte o resultado para acompanhar.</p>}
      {check?.ready&&!pending&&<><label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Autorizo consultar agora um lote da distribuição em homologação com o A1 deste CNPJ.</label>
        <button type="button" className="button secondary" disabled={busy||!consent} onClick={()=>void submit()}>Consultar na SEFAZ agora</button></>}
      {busy&&<p role="status">Aguardando o ERP.</p>}
      {error&&<p role="alert">{error}</p>}
      {receipt&&<div aria-label="Resultado da tentativa">
        <p>{fmt(receipt.at)} (Brasília) · Distribuição de DF-e em homologação</p>
        {receipt.state==="processing"&&<p role="status">A tentativa está registrada e ainda não possui resultado confirmado.</p>}
        {receipt.reason&&<p role="status">{receipt.reason}</p>}
        {result&&<><p role="status"><strong>cStat {result.status}</strong> · {result.state==="stored"?result.documentCount+" registro(s) neste lote.":result.state==="empty"?"A SEFAZ devolveu um lote vazio para esta posição.":result.state==="rate_limited"?"A SEFAZ bloqueou uma nova consulta por enquanto.":"A SEFAZ recusou esta consulta."}</p>
          {result.documents.length>0&&<ul>{result.documents.map(d=><li key={d.nsu}><details><summary>{kinds[d.kind]} · NF {d.number} · {roles[d.role]}</summary>
            <p>NSU {d.nsu} · Emitente {d.issuerName||d.issuerCnpj}</p><p>Chave {d.key}</p>
            {d.issuedOn&&<p>Emissão {d.issuedOn.split("-").reverse().join("/")}</p>}
            {d.eventType&&<p>Evento {d.eventType}{d.eventOn?" · "+d.eventOn.split("-").reverse().join("/"):""}</p>}
          </details></li>)}</ul>}
          <p>Último NSU {result.cursor}{result.notBefore?" · Nova consulta a partir de "+fmt(result.notBefore)+" (Brasília).":""}</p>
        </>}
      </div>}
    </>}
  </section>;
}
