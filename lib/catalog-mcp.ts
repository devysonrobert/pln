import { z } from "zod";
import { addCatalogItems, createCatalog, getCatalog, getProduct, getStats, listCatalogs, searchProducts, upsertProduct } from "./catalog-store";
import { catalogViewUri, siteUrl } from "./catalog-mcp-view";
import { CatalogError } from "./catalog-auth";

const text = (max = 200) => z.string().trim().max(max);
const ref = text(80).min(1);
const refs = z.array(ref).min(1).max(100);
const noArgs = z.object({}).strict();
const search = z.object({ busca: text(250).optional(), referencias: refs.optional(), categoria: text().optional(), tecido: text().optional(), colecao: text().optional(), fotos: z.enum(["with", "without"]).optional(), pagina: z.number().int().min(1).max(10000).optional(), por_pagina: z.number().int().min(1).max(100).optional() }).strict();
const writeProduct = z.object({referencia:ref,nome:text().optional(),categoria:text().optional(),tecido:text().optional(),cores:text(500).optional(),tamanhos:text(500).optional(),colecao:text().optional(),observacoes:text(3000).optional()}).strict();
const schemas: Record<string, z.ZodTypeAny> = {
  abrir_biblioteca: noArgs,
  buscar_referencias: search,
  consultar_referencia: z.object({referencia:ref}).strict(),
  resumo_biblioteca: noArgs,
  listar_catalogos: noArgs,
  consultar_catalogo: z.object({catalogo_id:text(100).min(1)}).strict(),
  criar_catalogo: z.object({nome:text().min(1),cliente:text().optional(),referencias:refs,observacoes:text(3000).optional()}).strict(),
  adicionar_ao_catalogo: z.object({catalogo_id:text(100).min(1),referencias:refs}).strict(),
  cadastrar_referencia: writeProduct,
};
const stringProp = (description:string,maxLength=200) => ({type:"string",description,maxLength});
const refsProp = {type:"array",items:{type:"string",minLength:1,maxLength:80},minItems:1,maxItems:100,description:"Códigos exatos. Preserve @ e #: B1018 e B1018@ são referências diferentes."};
const object = (properties:Record<string,unknown>, required:string[]=[]) => ({type:"object",properties,required,additionalProperties:false});
const read = {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const write = {readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
export const mcpTools = [
  {name:"abrir_biblioteca",title:"PLN Referências",description:"Abre a biblioteca interativa de referências e catálogos da PLN. Permite buscar peças cadastradas e consultar seleções de clientes. O painel completo permite importar fotos/pastas/CSV e imprimir catálogos.",inputSchema:object({}),annotations:read,_meta:{ui:{resourceUri:catalogViewUri,visibility:["model","app"]},"openai/ui":{entrypoints:[{type:"global"}]}}},
  {name:"buscar_referencias",title:"Buscar referências",description:"Pesquisa apenas peças reais cadastradas nesta biblioteca por código, nome, tecido, categoria, coleção ou lista de referências exatas. Retorna paginação e referências ausentes. Não pesquisa automaticamente pastas do computador ou da rede da empresa.",inputSchema:object({busca:stringProp("Código, nome ou palavra para buscar.",250),referencias:refsProp,categoria:stringProp("Categoria da peça."),tecido:stringProp("Tecido."),colecao:stringProp("Coleção."),fotos:{type:"string",enum:["with","without"],description:"with: com fotos; without: sem fotos."},pagina:{type:"integer",minimum:1,maximum:10000},por_pagina:{type:"integer",minimum:1,maximum:100}}),annotations:read},
  {name:"consultar_referencia",title:"Consultar uma peça",description:"Retorna ficha cadastrada e fotos de uma referência exata. Confere existência antes de montar um catálogo; não inventa composição, NCM ou medidas.",inputSchema:object({referencia:stringProp("Código exato da referência.",80)},["referencia"]),annotations:read},
  {name:"resumo_biblioteca",title:"Resumo da biblioteca",description:"Conta as referências, fotos, catálogos e peças sem foto na biblioteca do usuário.",inputSchema:object({}),annotations:read},
  {name:"listar_catalogos",title:"Listar catálogos",description:"Lista catálogos salvos, clientes e quantidades de peças. Não compartilha nem envia catálogos.",inputSchema:object({}),annotations:read},
  {name:"consultar_catalogo",title:"Consultar catálogo",description:"Consulta as peças e dados de um catálogo privado salvo.",inputSchema:object({catalogo_id:stringProp("ID retornado pela listagem de catálogos.",100)},["catalogo_id"]),annotations:read},
  {name:"criar_catalogo",title:"Criar catálogo por cliente",description:"Cria um catálogo privado usando referências que já existem na biblioteca. Se qualquer referência estiver ausente, informa a lista e não cria um catálogo parcial. Não envia mensagens nem compartilha o catálogo.",inputSchema:object({nome:stringProp("Nome do catálogo."),cliente:stringProp("Nome do cliente."),referencias:refsProp,observacoes:stringProp("Observações do catálogo.",3000)},["nome","referencias"]),annotations:write},
  {name:"adicionar_ao_catalogo",title:"Adicionar peças ao catálogo",description:"Adiciona referências existentes a um catálogo salvo. Mantém as peças já selecionadas e ignora repetições. Se faltarem referências, não altera o catálogo.",inputSchema:object({catalogo_id:stringProp("ID do catálogo.",100),referencias:refsProp},["catalogo_id","referencias"]),annotations:{...write,idempotentHint:true}},
  {name:"cadastrar_referencia",title:"Cadastrar ou atualizar referência",description:"Cadastra uma referência ou atualiza somente os campos informados de uma referência existente. Use apenas informações fornecidas pelo usuário ou por documentos verificados. Fotos são enviadas pelo painel. Não gera imagens nem inventa dados técnicos.",inputSchema:object({referencia:stringProp("Código exato.",80),nome:stringProp("Descrição da peça."),categoria:stringProp("Categoria, por exemplo Polo ou Camiseta."),tecido:stringProp("Nome do tecido."),cores:stringProp("Cores disponíveis.",500),tamanhos:stringProp("Grade de tamanhos.",500),colecao:stringProp("Coleção."),observacoes:stringProp("Observações verificadas.",3000)},["referencia"]),annotations:{...write,destructiveHint:true,idempotentHint:true}},
];

async function resolveReferences(ownerId:string, values:string[]) {
  const unique=Array.from(new Set(values.map(s=>s.trim().toUpperCase())));
  const found=await searchProducts(ownerId,{references:unique,page:1,pageSize:100});
  const byReference=new Map(found.products.map(p=>[p.reference.toUpperCase(),p.id]));
  const missing=unique.filter(s=>!byReference.has(s));
  if(missing.length)throw new CatalogError("Referências não cadastradas: "+missing.join(", ")+". Cadastre ou importe essas peças antes de alterar o catálogo.");
  return unique.map(s=>byReference.get(s)!);
}

export async function callCatalogTool(ownerId:string,name:string,args:unknown) {
  const schema=schemas[name];
  if(!schema)throw new Error("Ferramenta desconhecida.");
  const a=schema.parse(args??{});
  let value:unknown;
  switch(name){
    case "abrir_biblioteca": value={stats:await getStats(ownerId),panelUrl:siteUrl};break;
    case "resumo_biblioteca": value=await getStats(ownerId);break;
    case "buscar_referencias": value=await searchProducts(ownerId,{q:a.busca,references:a.referencias,category:a.categoria,fabric:a.tecido,collection:a.colecao,photo:a.fotos,page:a.pagina,pageSize:a.por_pagina});break;
    case "consultar_referencia": {
      const found=await searchProducts(ownerId,{references:[a.referencia],pageSize:1});
      if(!found.products.length)throw new CatalogError("Referência não cadastrada: "+a.referencia,404);
      value={product:await getProduct(ownerId,found.products[0].id),panelUrl:siteUrl};break;
    }
    case "listar_catalogos":value={catalogs:await listCatalogs(ownerId),panelUrl:siteUrl};break;
    case "consultar_catalogo":value={catalog:await getCatalog(ownerId,a.catalogo_id),panelUrl:siteUrl};break;
    case "criar_catalogo": {
      const productIds=await resolveReferences(ownerId,a.referencias);
      value={catalog:await createCatalog(ownerId,{name:a.nome,client:a.cliente,notes:a.observacoes,productIds}),panelUrl:siteUrl};break;
    }
    case "adicionar_ao_catalogo":{
      const productIds=await resolveReferences(ownerId,a.referencias);
      value={catalog:await addCatalogItems(ownerId,a.catalogo_id,productIds),panelUrl:siteUrl};break;
    }
    case "cadastrar_referencia":value={product:await upsertProduct(ownerId,{reference:a.referencia,name:a.nome,category:a.categoria,fabric:a.tecido,colors:a.cores,sizes:a.tamanhos,collection:a.colecao,notes:a.observacoes}),panelUrl:siteUrl};break;
    default:throw new Error("Ferramenta desconhecida.");
  }
  return {content:[{type:"text",text:JSON.stringify(value)}],structuredContent:value};
}
