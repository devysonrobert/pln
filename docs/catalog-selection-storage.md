# Persistência das seleções comerciais

## Modelo e compatibilidade

A migração `0001_freezing_sir_ram.sql` acrescenta revisão aos catálogos, preferências fotográficas aos seus itens e uma tabela de variações comerciais. Os cadastros mestres de produtos e fotos não são alterados pela gravação comercial.

Catálogos anteriores à migração começam na revisão zero. Seus itens continuam sem variações e sem quantidades presumidas. Preferência fotográfica `null` usa a ordem padrão do acervo; uma lista vazia representa uma escolha explícita sem fotografias.

As variações usam chave composta de catálogo, produto e cor normalizada. A quantidade aceita inteiro positivo seguro ou ausência explícita para edição manual. A origem CSV continua exigindo quantidades completas na revisão. O servidor valida a soma inteira, a unicidade de cores, os limites de campos, as permissões e o vínculo de cada fotografia.

## Gravação em partes

1. `POST /api/catalogs/save-operations` recebe `key`, `sha256`, `totalChunks` e `totalBytes`.
2. `PUT /api/catalogs/save-operations/:key/chunks/:index` recebe `{content}` e confirma cada parte imutável.
3. `POST /api/catalogs/save-operations/:key/commit` confirma a seleção inteira.

O conteúdo montado é o JSON de `CatalogSavePayload`. A assinatura e o número de bytes se referem à representação UTF-8 exata desse JSON. A separação em partes não pode cortar um par substituto UTF-16.

Limites de transporte: 16 MiB de JSON serializado, 256 partes e 256 KiB por parte. O cliente utiliza partes menores, de aproximadamente 64 mil caracteres. O limite acumulado de bytes é verificado durante o recebimento. Esses limites não alteram a capacidade do CSV: 5 MiB e 10.000 registros. A seleção final admite 200 referências e 10.000 variações.

Uma chave de operação pertence a um único usuário e conteúdo. Reenvios idênticos retomam as partes confirmadas ou recuperam o catálogo já salvo. Conteúdo diferente com a mesma chave é rejeitado. Depois de concluída a gravação, as partes são removidas e a identidade da operação permanece. Repetir uma operação concluída não reaplica quantidades; devolve o catálogo identificado, na versão atualmente salva. Se esse catálogo tiver sido excluído, a API informa a exclusão em vez de criar outro automaticamente.

`DELETE /api/catalogs/save-operations/:key` permite descartar uma preparação ainda não concluída. Preparações abandonadas há mais de sete dias são removidas gradualmente quando o mesmo usuário inicia novos envios. Operações concluídas não são eliminadas nessa limpeza.

`GET /api/catalogs/save-operations/:key` consulta o estado de uma operação sem modificá-la. Antes de gerar uma nova chave para um rascunho alterado após falha de rede, consultar esse estado. Se a operação já terminou, recuperar o catálogo salvo e sua revisão. Se ainda estiver em preparação, descartá-la e conferir a confirmação do descarte: a conclusão pode ocorrer entre a consulta e o pedido de descarte.

## Concorrência e confirmação atômica

O cliente envia `baseRevision` para editar um catálogo. Opcionalmente, cada item inclui a referência e a data de atualização do cadastro observadas na revisão.

A confirmação revalida os dados e utiliza um único `D1Database.batch()`. Sua primeira instrução reivindica a operação com um token exclusivo e verifica novamente revisão, proprietário, referências, fotografias e carimbos de atualização. A restrição de estado provoca rollback integral quando essa verificação falha.

Todas as instruções de alteração dependem do token reivindicado. Assim, duas confirmações concorrentes da mesma operação produzem apenas uma alteração; duas operações sobre uma revisão antiga não se sobrescrevem. A atualização dos itens e das variações, o incremento da revisão e a conclusão da operação ficam na mesma transação.

Os caminhos anteriores de criar catálogo, adicionar itens e remover itens também utilizam essa gravação validada. A leitura do catálogo confere a revisão ao final e repete a consulta se houver mudança durante o carregamento.

## Endpoints de apoio

- `POST /api/catalogs/resolve` resolve até 500 códigos exatos por envio, devolvendo produtos autorizados com suas fotos e códigos não encontrados. Zeros à esquerda e sufixos continuam significativos.
- `GET /api/session` fornece um identificador opaco derivado do usuário autenticado para separar rascunhos da sessão no navegador. Não expõe o identificador de autenticação original.

## Rascunhos grandes no navegador

`lib/catalog-draft-client.ts` utiliza IndexedDB para preservar a revisão, inclusive seleções com 10.000 registros cujo JSON exceda a capacidade de `sessionStorage`. Apenas um identificador pequeno da sessão da aba fica em `sessionStorage`; fotografias originais, arquivos CSV brutos e credenciais não integram o rascunho fornecido pela interface.

Cada registro contém a chave do rascunho, o escopo opaco do usuário, a sessão da aba e a data de atualização. A recuperação exige correspondência entre esses campos. A troca de usuário remove rascunhos de outros escopos somente na sessão da aba atual, sem afetar outras abas. Registros dessa sessão com mais de sete dias também são descartados.

As operações de leitura, escrita e exclusão seguem uma fila. Uma exclusão aguarda escritas já solicitadas, evitando que elas recriem um rascunho encerrado. A interface também cancela temporizadores ainda não executados. A confirmação de escrita ocorre somente ao concluir a transação IndexedDB; a identidade de uma gravação pendente permanece junto com o restante do rascunho.

Rascunhos pequenos gravados pela versão inicial em `sessionStorage` são migrados na primeira leitura. Se IndexedDB estiver indisponível ou sem espaço, a interface recebe erro explícito para manter a seleção aberta; o helper não declara persistência concluída nem tenta guardar silenciosamente uma versão reduzida dos dados.

## Verificação automatizada

Executar `node scripts/test-catalog-selection-store.mjs`.

A suíte usa SQLite real em memória e um adaptador da API D1, aplicando todas as migrações. Cobre legado, amostra de 440 peças, concorrência, idempotência, mudança após validação, isolamento de usuários, carimbos de atualização do acervo, limites acumulados de transporte, quantidades inválidas, preferências de fotos, resolução de códigos, retomada de partes e persistência de 200 referências com 10.000 variações.

O teste de capacidade confirma linhas e totais gravados; seu tempo não representa uma medição de navegador, rede ou D1 hospedado. A verificação do fluxo HTTP no preview e a inspeção do PDF devem integrar a validação final da entrega.
