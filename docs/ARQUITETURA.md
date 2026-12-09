# Arquitetura — PLN Central de Gestão

> Documento vivo. O Claude atualiza ao criar ou alterar módulos, coleções, integrações ou decisões estruturais. Primeira vez: `/auditar-existente mapa`.

## Visão geral
- Objetivo: central de gestão da PLN (comercial, produção, estoque, financeiro, fiscal e painéis).
- Empresas (CNPJs): _preencher_
- Papéis: admin, financeiro, comercial, produção, expedição, leitura (_confirmar_)

## Mapa de sistemas: dono de cada dado
| Domínio | Sistema dono | Como chega à Central | Frequência | Chave na origem | Situação |
|---|---|---|---|---|---|
| Carteira (pedidos, itens, entregas) | ERP da fábrica (_confirmar_) | CSV de posição hoje → integração direta | _definir_ | _definir_ | em uso via CSV |
| Faturamento / NF-e | _definir_ | | | chave de acesso | |
| Produtos (referência, cor, tamanho, grade) | _definir_ | | | | |
| Clientes e grupos econômicos | _definir_ | | | | |
| Estoque | _definir_ | | | | |
| Produção (OP, facção) | _definir_ | | | | |
| Financeiro (títulos, baixas) | _definir_ | | | | |
| Marketplaces (pedidos, repasses) | Mercado Livre e Shopee | API | | `canal_orderId` | |

Dado sem dono definido não recebe funcionalidade nova até o Zé decidir (gatilho 6 do `CLAUDE.md`).

## Decisões-base
| Tema | Decisão | ADR |
|---|---|---|
| Dinheiro | centavos inteiros; percentuais em bps | — |
| Estoque e financeiro da Central | livro-razão de movimentos imutáveis + saldo materializado | — |
| Dados externos | espelho via adaptador → contrato canônico; posições imutáveis | — |
| Multiempresa | `empresaId` em todo documento de negócio | — |
| Acesso | contas criadas pelo admin; sem auto-cadastro e sem fluxo por e-mail; papéis por custom claims | — |
| Região | `southamerica-east1` (confirmar a localização do Firestore) | — |
| Emissão fiscal | _definir: Central ou ERP da fábrica; se Central, provedor de API ou biblioteca_ | — |

## Módulos e telas
Vistos na captura de 09/12/2026; confirmar no código.

| Módulo | Telas | Coleções | Functions | Situação |
|---|---|---|---|---|
| Comercial | Vendas, Carteira | | | em uso |
| Designer | _?_ | | | |
| Financeiro | _?_ | | | |
| Fiscal | _?_ | | | |

## Coleções
| Coleção | Quem escreve | Campos-chave | Índices compostos | Regras (resumo) |
|---|---|---|---|---|

## Fluxos críticos
1. Carga de posição da carteira (CSV ou integração → validação → posição → resumos): _descrever_
2. Pedido atacado: _descrever_
3. Pedido de marketplace: _descrever_
4. Produção (OP → corte → facção → retorno → estoque): _descrever_
5. Compra (XML de entrada → matéria-prima → contas a pagar): _descrever_
6. Faturamento e baixa financeira: _descrever_

## Integrações
| Sistema | Direção | Mecanismo | Idempotência | Segredos | Contrato |
|---|---|---|---|---|---|
| ERP da fábrica | entrada | CSV hoje; API depois | ID na origem + versão | _definir_ | `docs/integracoes/CONTRATO-ERP-FABRICA.md` |
| Mercado Livre | | | | | |
| Shopee | | | | | |
| SEFAZ / provedor fiscal | | | | | |
| Bancos | | | | | |

## Ambientes
| Alias | Projeto Firebase | Uso |
|---|---|---|
| dev | | desenvolvimento |
| staging | | homologação |
| prod | | produção |

## Índice de ADRs
- _vazio_
