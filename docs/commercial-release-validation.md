# PLN — núcleo comercial e upload de 1.000 peças

## Entrega

Versão com clientes, propostas a partir de catálogos salvos, precificação por cor/referência, desconto, frete, condições comerciais, agenda, aprovação, conversão em pedido e acompanhamento de etapas. Identidade clara mantida, logo PLN original e instalação Windows preservados.

Dados comerciais são persistidos em tabelas D1 próprias. A migração `0002_safe_angel.sql` é aditiva e não reescreve o acervo ou catálogos. O público do Site continua restrito ao proprietário.

### Fluxo comercial

1. Em **Comercial → Clientes**, cadastrar nome e contatos; condição de pagamento habitual é opcional.
2. Criar proposta escolhendo cliente cadastrado e catálogo salvo, ou usar **Criar proposta** dentro do catálogo.
3. Revisar cores, quantidades e preços. O preço pode ser aplicado a uma referência ou a todos os itens, com confirmação do alcance.
4. Informar desconto percentual, frete, validade, próximo contato e entrega prevista.
5. Salvar e registrar **Em negociação**. Informações ausentes bloqueiam o avanço, sem serem convertidas em zero.
6. Registrar aprovação e gerar pedido. Repetir uma conversão retorna o pedido já criado.
7. Acompanhar confirmado, em produção, pronto e concluído; pedidos abertos permitem reagendar contato e entrega.
8. Baixar PDF comercial ou CSV. Os arquivos refletem a revisão salva e recusam exportação inconsistente.

O catálogo fotográfico continua separado do documento de preços. Observações internas do cliente não são incluídas no PDF/CSV. Os documentos comerciais não são notas fiscais.

### Upload de fotos

| Limite | Capacidade |
| --- | --- |
| Peças diferentes por lote | 1.000 referências |
| Arquivos por lote | Até 4.000 fotos |
| Fotos armazenadas por referência | Até 4 |
| Arquivo individual | Até 15 MiB; JPG, PNG ou WebP |
| Envios simultâneos | Até 3; reduzidos para fotos grandes |
| Revisão visível | 20 imagens por página |

Arquivos são enviados individualmente; não há envio de um corpo com milhares de fotos. O tamanho do maior arquivo reduz a concorrência para manter aproximadamente um arquivo de tamanho máximo em trânsito. O limite de quatro fotos por peça e a detecção por hash continuam no servidor.

Seleção acima de 4.000 imagens é rejeitada integralmente, sem cortar a lista. Mais de 1.000 referências distintas bloqueiam o envio até ajustar a seleção. A pausa conclui os envios já iniciados; continuar ignora as fotos confirmadas. Sair ou substituir um lote pendente avisa que a revisão será descartada. A continuidade depende de manter a tela aberta; não é um uploader persistente em segundo plano.

## Verificação automatizada

**41 testes passaram**, além da checagem TypeScript completa:

| Comando | Resultado |
| --- | --- |
| `node scripts/test-sales-store.mjs` | 17/17 |
| `node scripts/test-sales-export.mjs` | 12/12 |
| `node scripts/test-sales-money-and-photo-import.mjs` | 12/12 |
| `node node_modules/typescript/bin/tsc --noEmit --pretty false` | Aprovado |

Cobertura relevante: isolamento entre proprietários, origem das mutações, migração preservando dados, revisão concorrente, criação/conversão idempotentes, snapshots independentes do acervo, transições, pendências, validade, limites monetários, arredondamento e descontos, filtros e agenda combinada, exportação consistente, cancelamento, timeout e proteção CSV contra fórmulas.

Capacidade SQL: criação, precificação, negociação, aprovação e conversão de 200 referências/10.000 variações. Também foi preservada uma linha pendente adicional quando um produto não possui variações. A fila de fotos processou 1.000 referências/4.000 arquivos simulados, com limite de concorrência, pausa e retomada.

## Verificação no navegador

Realizada em preview local, com dados declaradamente fictícios, separados dos dados publicados:

- Cliente cadastrado e condição habitual sugerida na proposta.
- Catálogo com quatro referências, cinco variações e 440 peças importado integralmente na proposta.
- Datas preenchidas e salvas; preço em lote R$ 35,90; desconto de 5%; frete de R$ 250,00.
- Subtotal conferido em R$ 15.796,00; desconto R$ 789,80; total R$ 15.256,20.
- Pendências impediram iniciar negociação antes da precificação.
- Proposta passou por negociação e aprovação; pedido gerado com os mesmos valores e itens.
- Agenda do pedido reagendada; etapa alterada para Em produção; painel e agenda refletiram um único pedido e um único contato devido.
- PDF gerado e baixado; CSV do pedido baixado. Ambos foram inspecionados e os valores recalculados. PDF em A4, sem conteúdo cortado e sem notas internas do cliente.
- Cinco fotos de teste enviadas pela interface: quatro ângulos de uma referência e uma foto de outra. Todas confirmadas, com as referências corretas.
- Tentativa de sair de lote pendente exibiu confirmação; cancelar preservou a revisão.
- Catálogo preexistente abriu com fotos, cores e quantidades; atalho Criar proposta preselecionou sua origem.
- Página comercial no desktop não apresentou transbordamento horizontal. Responsividade revista no CSS; não foi feita medição em dispositivo Windows físico ou viewport móvel.

Evidências: `pln-comercial-dashboard.png`, `pln-upload-1000-pecas.png` e `pln-proposta-comercial.png`. As imagens de demonstração não representam dados reais de clientes.

## Escopo e limites práticos

Este núcleo acompanha a operação comercial. Não inclui emissão fiscal, contas a receber, estoque, integração bancária, envio de mensagens ou permissões de equipe. O acesso permanece privado e os registros separados por proprietário.

Dinheiro usa centavos inteiros e intermediários BigInt, com arredondamento do desconto uma vez sobre o subtotal e frete adicionado depois. O snapshot comercial tem limite explícito de 16 MiB e preserva até 200 referências/10.000 variações, mais linhas de pendência quando necessárias. A leitura/CSV comportou 10.200 linhas nos testes; não foi feito benchmark de PDF desse tamanho no navegador. Testes de capacidade não substituem medição de latência e memória em produção.
