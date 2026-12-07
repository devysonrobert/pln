# Conferência de empresas na carteira simples

## Problema

Uma lista de notas podia usar uma abreviação da fantasia da emissora, enquanto a base do ERP trazia outro nome. A correspondência estrita protegia contra notas com o mesmo número em empresas diferentes, mas deixava parte da seleção fora do total sem um aviso persistente no painel.

## Alteração

- A leitura do CSV/XLSX inventaria nomes de empresas e quantidades de registros no Worker.
- Antes de enviar a seleção, o usuário pode vincular explicitamente cada nome ao código de uma emissora da base ativa. Não há associação automática por semelhança.
- O servidor valida os códigos no proprietário e na base ativa. O vínculo é imutável por importação, conserva o hash original e fica disponível na revisão e no histórico.
- O mesmo arquivo pode ter uma nova conferência com vínculos diferentes; retries da mesma configuração reutilizam a atualização. Importações concluídas não são reativadas implicitamente.
- A seleção continua usando emissora + nota + parcela opcional. Repetições não multiplicam títulos ou valores.
- O painel mostra pendências da seleção completa, mesmo sob filtros. A revisão diferencia emissora desconhecida, emissora ambígua e nota/parcela ausente.
- Continuar com pendências requer confirmação com a quantidade de títulos e o valor identificado. Cancelar mantém a posição ativa.

## Migração

`0009_warm_jetstream.sql` adiciona `company_mappings_json` com padrão `[]` e amplia o índice de identidade da importação. Não altera os valores, títulos ou regras de seleções anteriores.

## Validação

- Parser: 15 casos aprovados.
- Store com SQLite e migrações: 20 casos aprovados, incluindo isolamento, nomes equivalentes, duplicidades, códigos de destino inválidos e histórico.
- Cliente: 6 casos de cancelamento, cache por revisão e concorrência aprovados.
- Exportação: 57 títulos e 22 grupos, com paginação de PDF/planilha verificada.
- TypeScript e build de produção aprovados.
- Browser com dados de demonstração: vínculo por código recalculou o saldo, confirmou a preservação ao cancelar, ativou somente após confirmação e manteve a NF ausente visível. Evidência: `qa/receivables-v18/conferencia-demonstracao.jpg`.
- Conciliação independente dos arquivos fornecidos em banco isolado confirmou o saldo, títulos, notas, repetição, pendência e distribuição mensal; os arquivos e dados financeiros não integram este repositório.

## Aplicação da correção a uma seleção existente

Reenviar a lista original em **Substituir seleção**, escolher a emissora correta para o nome divergente, conferir o total e confirmar a ativação. **Adicionar** conserva regras anteriores e não substitui a lista inteira.
