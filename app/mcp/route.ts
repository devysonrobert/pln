import { z } from "zod";
import { assertSameOrigin, CatalogError, getActor, readRequestText } from "@/lib/catalog-auth";
import { callCatalogTool, mcpTools } from "@/lib/catalog-mcp";
import { catalogViewHtml, catalogViewUri, siteUrl } from "@/lib/catalog-mcp-view";

export const dynamic="force-dynamic";
const protocol="2026-07-28";
const capabilities={tools:{},resources:{},extensions:{"io.modelcontextprotocol/ui":{mimeTypes:["text/html;profile=mcp-app"]}}};
const serverInfo={name:"pln-referencias",title:"PLN Referências",version:"1.0.0",websiteUrl:siteUrl};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const rpcError=(id:unknown,code:number,message:string,status=200)=>json({jsonrpc:"2.0",id:id??null,error:{code,message}},status);

export async function POST(request:Request){
  let body:Record<string,unknown>;
  try{body=JSON.parse(await readRequestText(request,{maxBytes:128*1024,limitMessage:"Solicitação muito grande."}));}catch(error){return error instanceof CatalogError&&error.status===413?rpcError(null,-32600,error.message,413):rpcError(null,-32700,"JSON inválido.",400);}
  if(!body||Array.isArray(body)||body.jsonrpc!=="2.0"||typeof body.method!=="string")return rpcError(null,-32600,"Solicitação JSON-RPC inválida.",400);
  const id=body.id;
  if(id!==undefined&&id!==null&&typeof id!=="string"&&typeof id!=="number")return rpcError(null,-32600,"Identificador inválido.",400);
  if(body.method.startsWith("notifications/")&&id===undefined)return new Response(null,{status:202});
  const params=(body.params&&typeof body.params==="object"&&!Array.isArray(body.params)?body.params:{}) as Record<string,unknown>;
  const result=(value:unknown)=>json({jsonrpc:"2.0",id:id??null,result:value});
  switch(body.method){
    case "server/discover":return result({supportedVersions:[protocol,"2025-11-25"],capabilities,_meta:{"io.modelcontextprotocol/serverInfo":serverInfo}});
    case "initialize":return result({protocolVersion:params.protocolVersion==="2025-11-25"?"2025-11-25":protocol,capabilities,serverInfo,instructions:"Biblioteca privada de referências de confecção. Trabalhe somente com dados cadastrados. Preserve códigos completos, inclusive @ e #. Importação de arquivos e impressão pelo painel; arquivos locais não são acessados automaticamente."});
    case "ping":return result({});
    case "tools/list":return result({tools:mcpTools});
    case "resources/list":return result({resources:[{uri:catalogViewUri,name:"PLN Referências",description:"Biblioteca interativa de referências e catálogos.",mimeType:"text/html;profile=mcp-app"}]});
    case "resources/read":
      if(params.uri!==catalogViewUri)return rpcError(id,-32002,"Recurso não encontrado.");
      return result({contents:[{uri:catalogViewUri,mimeType:"text/html;profile=mcp-app",text:catalogViewHtml,_meta:{ui:{csp:{connectDomains:[],resourceDomains:[]},prefersBorder:false},"openai/ui":{availableDisplayModes:["inline","fullscreen"],preferredDisplayMode:"fullscreen"}}}]});
    case "tools/call":{
      try{
        if(typeof params.name!=="string")return rpcError(id,-32602,"Informe o nome da ferramenta.");
        if(!mcpTools.some(t=>t.name===params.name))return rpcError(id,-32602,"Ferramenta desconhecida.");
        assertSameOrigin(request);
        const ownerId=await getActor(request);
        return result(await callCatalogTool(ownerId,params.name,params.arguments));
      }catch(error){
        const message=error instanceof z.ZodError?"Parâmetros inválidos: "+error.issues.map(i=>(i.path.join(".")||"campos")+": "+i.message).join("; "):error instanceof CatalogError?error.message:"Não foi possível concluir a operação. Atualize a consulta e tente novamente.";
        return result({content:[{type:"text",text:message}],isError:true});
      }
    }
    default:return rpcError(id,-32601,"Método não disponível.");
  }
}

export async function GET(){return new Response("Use POST /mcp para acessar as ferramentas PLN Referências.",{status:405,headers:{Allow:"POST","Cache-Control":"no-store"}});}
