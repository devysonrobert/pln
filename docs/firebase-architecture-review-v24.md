# Revisão de arquitetura Firebase — PLN v24

**Data:** 27/11/2026. **Base de código:** v23 publicada, commit `d174b4da54759068efcfede6c22d66ced944c43d`. **Projeto autorizado:** `pln-erp---sp` — PLN ERP - SP.

## 1. Estado verificado e limites desta revisão

- Blaze ativo, confirmado no Console Firebase.
- Firestore `(default)`, edição Standard, criado em `southamerica-east1`. As regras de produção `allow read, write: if false` foram verificadas no Console após a criação e após reabrir a tela. O acesso IAM da futura função ainda depende da implantação.
- Firebase CLI local sem contas autorizadas; Cloud Shell embutido indisponível nesta sessão.
- O conector fiscal está implementado no repositório. Esta revisão não comprova implantação da função, configuração de IAM/secrets, conectividade mTLS ou consulta real à SEFAZ.
- A base operacional permanece no ambiente atual. Nenhuma migração completa dos dados para Firebase decorre da ativação do Blaze.

## 2. Arquitetura constatada no código

O sistema usa React/Vinext, TypeScript e APIs em Cloudflare Workers. D1 conserva os registros relacionais e R2 armazena arquivos privados. A identidade atual vem do Sites, e `owner_id` delimita o acesso aos dados. Cadastro de empresas não equivale a compartilhamento por organização ou permissões de funcionários.

Há dois domínios financeiros distintos: `receivables_*` conserva posições importadas do ERP legado e seleções da carteira simples; `finance_*` mantém títulos operacionais manuais ou originados de XML. Valores usam centavos inteiros, revisões, registros de operações e eventos. Esses mecanismos devem ser preservados, mas a existência de eventos não comprova um livro contábil imutável ou escrituração de partidas dobradas.

O serviço `services/sefaz-bridge` foi preparado exclusivamente para `NFeStatusServico4`, NF-e 55, SP, homologação. Usa Node.js em Functions de segunda geração; Firestore controla tentativas e intervalo. O cofre e a chave de comunicação são separados. Uma resposta de disponibilidade não autoriza emissão, não valida tributos e não comprova credenciamento da empresa.

## 3. Revisão com Gemini e julgamento técnico

Foram realizadas duas rodadas de consulta ao Gemini integrado, com contexto técnico sem certificados ou credenciais. As respostas foram tratadas como propostas a verificar.

O Gemini inicialmente afirmou que IP estático/NAT seriam obrigatórios para acesso à SEFAZ, sem apresentar fonte oficial. A afirmação foi contestada e retirada. Não será provisionada essa infraestrutura com base nessa suposição; necessidades de rede deverão resultar de documentação aplicável e evidência do ambiente implantado.

Também foi corrigida a sugestão de isolamento IAM por coleção: não se deve apresentar o papel de acesso ao banco como uma restrição às duas coleções do conector. O alcance real das permissões precisa ser revisado. Gemini reconheceu o suporte a transações Firestore, já utilizado pelo adaptador de repetição. Nenhuma concordância entre assistentes substitui teste no serviço real.

## 4. Decisões de arquitetura

### Persistência e responsáveis pelos dados

Preservar inicialmente o núcleo relacional e as relações, restrições e agregações existentes. Firestore entra no escopo limitado do conector. Uma futura migração precisa demonstrar consistência, custo, recuperação e desempenho com consultas representativas; não será justificada apenas pela disponibilidade do produto.

Cada domínio terá um sistema responsável por suas alterações. Enquanto a carteira importada representar o ERP legado, ela continuará sendo evidência dessa origem. Títulos operacionais, documentos comerciais e resultados fiscais manterão responsabilidades explícitas. Integrações poderão produzir projeções ou solicitar comandos, sem criar dois responsáveis concorrentes pelo mesmo saldo.

### Identidade, organização e empresas

Antes de liberar funcionários, definir organização, empresas, usuários e vínculos de acesso, com papéis conferidos no servidor. O UID Firebase não será presumido equivalente ao proprietário atual nem vinculado somente por coincidência de e-mail. A transição deverá mapear as identidades e preservar a propriedade dos registros. Histórico e snapshots documentam fatos; não concedem autorização atual.

### Idempotência e conciliação financeira

Identificador da origem e ID externo evitam determinadas repetições, mas não identificam, sozinhos, a mesma obrigação em sistemas diferentes. Será necessária conciliação por empresa, direção, documento, parcela e relações de origem, tratando agrupamentos, desdobramentos, renegociações e ambiguidades.

As duas carteiras não serão somadas automaticamente. Diferenças terão rastreabilidade e resolução explícita; um XML ou evento fiscal não comprova saldo aberto. Confirmação de títulos exige condições comerciais e situação financeira compatíveis. Eventos repetidos deverão recuperar o resultado da operação, sem aplicar nova baixa ou nova geração de parcelas.

### Histórico, recuperação e custos

Quando implantado um razão contábil, lançamentos confirmados deverão ser preservados, com ajustes por estornos ou lançamentos compensatórios e reconciliação das projeções. Isso é evolução planejada, não capacidade contábil já certificada.

R$ 200–300 mensais é referência de dimensionamento, não orçamento garantido. Medir execução, armazenamento, operações, logs, artefatos de build e transferência. Instâncias mínimas zero e limites de escala não constituem teto monetário. Backup deve incluir ensaio de restauração e definição do que será recuperado.

## 5. Sequência e critérios de avanço

1. Concluir acesso autorizado de implantação; verificar banco, regras e permissões efetivas.
2. Configurar identidade dedicada, secrets independentes e função fiscal limitada; registrar os recursos realmente implantados.
3. Consultar homologação pela aplicação e conservar evidência do retorno autenticado, inclusive estados indeterminados e falhas.
4. Medir custos e comportamento; estruturar organização e acesso de funcionários sem alterar indevidamente a propriedade da base.
5. Definir contratos com a fábrica, conciliação e recuperação antes de ampliar automações ou migrar módulos.

Permanecem pendentes: autenticação de implantação, IAM/secrets, teste remoto, consumo real, política de retenção/restauração e contratos de identidade e conciliação. Emissão, captura e cancelamento fiscal exigem entregas próprias.

## Fontes primárias da implementação

- `package.json`, `lib/catalog-auth.ts` e `db/schema.ts`: runtime, identidade e estruturas persistidas.
- `lib/receivables-store.ts`, `lib/finance-store.ts` e `lib/sales-store.ts`: domínios, consultas e alterações.
- `lib/fiscal-certificate-store.ts`, `lib/fiscal-sefaz-store.ts` e `lib/fiscal-sefaz-protocol.ts`: cofre e contrato fiscal.
- `services/sefaz-bridge/src/index.ts`, `services/sefaz-bridge/src/replay-store.ts` e `services/sefaz-bridge/README.md`: execução, transações e implantação.
- `docs/fiscal-integration-v20.md` e `docs/fiscal-sefaz-v23.md`: alcance e limites das evidências fiscais.
