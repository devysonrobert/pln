# PLN ERP — Acervo, comercial, financeiro e fiscal

Aplicação privada da PLN para organizar o acervo e os catálogos, preparar propostas, acompanhar carteiras e operar os módulos financeiro e fiscal. O painel e as ferramentas do plugin preservam a identidade autenticada do proprietário.

## Interface

Tema claro, superfícies neutras, contraste grafite e detalhes dourados discretos, com logo PLN e fonte Inter local. Referências, catálogos e tabelas de cores estão agrupados em Designer; a carteira integra o Comercial. A documentação visual anterior permanece em `docs/` como histórico das entregas.

## Uso

1. Cadastre uma referência pelo painel ou importe uma planilha CSV UTF-8.
2. Envie fotos JPG, PNG ou WebP, individualmente ou selecionando uma pasta. Revise o código de cada peça e a classificação das imagens antes de confirmar a importação.
3. Busque por código, nome ou tecido. Para conferir uma lista de códigos, use a busca por lista; referências ausentes são apresentadas separadamente.
4. Selecione peças e crie um catálogo com nome e cliente. Abra o catálogo para revisar, exportar os dados ou usar **Baixar PDF**. O PDF é gerado diretamente, com logo, fotos otimizadas, texto selecionável, paginação, progresso e cancelamento; não depende da janela de impressão do navegador. Abra o arquivo baixado para imprimir. Fotos indisponíveis são identificadas no PDF e no aviso de conclusão, com opção de gerar novamente.

Os dados começam vazios. Não há cadastro de peças, fotos, preços, composição ou medidas de demonstração em produção.

## Regras dos dados

- Os códigos são aparados e convertidos para maiúsculas. Sufixos como `@` e `#` são preservados e diferenciam as referências.
- Campos ausentes em uma atualização mantêm os dados anteriores. Um campo enviado como texto vazio apaga somente aquele campo.
- Até quatro fotos por referência, com até 15 MB cada. Os bytes originais são preservados e as repetições dentro da mesma referência são detectadas por SHA-256.
- A classificação `frente` tem prioridade na capa. Sugestões de referência e ângulo na importação vêm do nome do arquivo e devem ser conferidas; não representam reconhecimento visual automático.
- A importação CSV aceita até 10.000 linhas de dados por importação, em arquivos de até 5 MB. O cabeçalho não entra nesse limite. Arquivos maiores mostram um aviso explícito de que somente as primeiras 10.000 linhas serão consideradas.
- O painel envia os dados automaticamente em grupos pequenos, mostra o progresso e permite continuar após uma interrupção a partir do último grupo confirmado. As referências já confirmadas não são reenviadas ao continuar na mesma tela.
- A revisão verifica limites de campos antes do envio e informa linhas inválidas ou repetidas. Em referências repetidas no CSV, mantém a primeira ocorrência válida. O servidor também valida os registros de cada envio antes de gravar.
- Cada catálogo aceita até 200 referências. As ferramentas de chat recebem até 100 códigos por chamada.
- Dados e arquivos são isolados por identidade autenticada do Sites. A publicação inicial tem acesso privado do proprietário.

## Arquivos do computador

O painel recebe somente os arquivos que a pessoa seleciona. Ele não examina nem monitora automaticamente uma pasta local ou compartilhamento de rede. Para trazer uma pasta da empresa, é necessário que ela esteja acessível no computador usado para abrir o painel e selecioná-la no importador.

O Comercial aceita propostas em Excel (.xlsx) ou CSV, com modelo para download e conferência antes de salvar. Para importar referências do acervo, use CSV UTF-8. Fotos e dados enviados ficam persistidos; a seleção original de pastas não concede acesso contínuo ao computador.

## Componentes

- Vinext e React: painel responsivo em português.
- Cloudflare D1: referências, metadados das fotos, catálogos e seleções.
- Cloudflare R2: imagens originais privadas.
- `/mcp`: servidor JSON-RPC stateless com descoberta MCP 2026-07-28, ferramentas e uma visualização MCP App para pesquisa e consulta.
- `lib/catalog-types.ts`: contrato compartilhado entre interface, API e servidor MCP.
- `db/schema.ts` e `drizzle/`: esquema e migrações.

Não há envio automático de mensagens, divulgação pública dos catálogos ou acesso automático a diretórios locais. A integração fiscal está limitada ao preparo e à consulta de disponibilidade da SEFAZ-SP em homologação; a implantação e o resultado real precisam ser confirmados separadamente. Não há emissão, cancelamento ou captura automática de notas nesta etapa.

## Ativação fiscal no Firebase

Em **Fiscal → Empresas e certificados → Conexão SEFAZ**, o proprietário pode baixar o pacote vinculado ao seu ERP e importar o arquivo cifrado produzido pela implantação no Cloud Shell. A chave privada de ativação é persistida como secret do servidor, separada da chave do cofre de certificados. O fluxo não depende da continuidade de uma conversa.

O projeto autorizado é `pln-erp---sp`, região `southamerica-east1`. O arquivo de ativação é vinculado ao site e ao proprietário; arquivos antigos v1 não são aceitos. A importação configura o conector, mas não consulta a SEFAZ nem declara sucesso fiscal. O teste de homologação é explícito e usa o certificado já vinculado.

Veja [o fluxo e os limites da ativação](docs/fiscal-activation-v25.md), [a revisão da arquitetura](docs/firebase-architecture-review-v24.md) e [o serviço de integração](services/sefaz-bridge/README.md).

## Desenvolvimento e publicação

Use os helpers do Sites associados à identidade existente em `.openai/hosting.json`. Preserve o `project_id` e publique pelo mesmo repositório. Não crie um segundo plugin: Sites provisiona o plugin canônico ao publicar com a capacidade `mcp`.

O acesso anônimo de desenvolvimento usa `local-preview` apenas em builds de desenvolvimento. Em produção, as operações sobre os dados exigem a identidade autenticada injetada pelo Sites. Fixtures de teste local não fazem parte das migrações nem da publicação.
