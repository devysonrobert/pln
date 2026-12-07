# Financeiro — Contas a receber (v16)

## Finalidade

Consultar recebíveis da carteira simples por mês, semana e grupo econômico. O módulo mantém a base financeira e a lista de notas selecionadas como fontes independentes e reutiliza o padrão visual claro da aplicação.

## Regras de negócio

- **Base financeira:** cada registro representa um título ou parcela, identificado pela empresa emissora, duplicata e tipo. O saldo da duplicata é armazenado em centavos inteiros. A repetição de uma nota na lista de seleção não multiplica os valores de suas parcelas.
- **Seleção independente:** a lista identifica empresa emissora pelo nome fantasia e número da nota. A duplicata é opcional. É possível selecionar ou retirar notas inteiras e títulos individuais; a regra mais específica prevalece. Atualizar a base reaplica a seleção existente.
- **Grupos econômicos:** quando o grupo não está informado, a apresentação usa a razão social do cliente. A identidade utiliza o documento do cliente, quando disponível, para manter clientes distintos separados. Na ausência do documento, utiliza o nome normalizado. Não existe agrupamento genérico de todos esses clientes em “Sem grupo”.
- **Situação financeira:** títulos cancelados continuam disponíveis para consulta e auditoria, mas não compõem os valores esperados. Tipos de título são preservados e podem ser filtrados. Um título não selecionado não é automaticamente classificado como recebido ou antecipado.
- **Correspondências:** regras sem correspondência ou com identificação ambígua da empresa são apresentadas na revisão. Não são aplicadas por aproximação. Uma seleção que abrange toda a base gera um aviso informativo, sem impedir a confirmação.

## Datas e indicadores

O vencimento prorrogado válido tem prioridade sobre o vencimento original, que permanece preservado. As datas de entrega da carteira comercial não são usadas neste módulo. Finais de semana e feriados não deslocam vencimentos automaticamente.

O painel apresenta semanas de segunda a domingo, recortadas pelo início e fim do mês. Os totais das semanas reconciliam com o total mensal. A data de referência do painel orienta as classificações de vencidos, vencimento no dia e vencimentos futuros. A posição do arquivo é exibida separadamente; o módulo não presume que ela representa uma consulta bancária em tempo real.

## Histórico e concorrência

A base e a seleção têm versões próprias. Consultas fixam o mesmo par de versões e a mesma data de referência para evitar misturar resultados de atualizações diferentes. As posições confirmadas permanecem no histórico.

Uma atualização é preparada e revisada antes da ativação atômica. A confirmação e as alterações manuais verificam a revisão do painel para evitar sobrescrever alterações concorrentes. Repetir o envio ou a confirmação após uma resposta perdida não duplica os dados nem reativa implicitamente uma posição antiga. Um título ausente em uma base posterior não recebe baixa automática.

## Importação e desempenho

- Base de recebíveis em CSV; seleção em CSV ou XLSX.
- Validação de cabeçalhos, datas, valores, identificadores financeiros repetidos e linhas de totalização.
- Processamento em partes de até 250 linhas, ajustadas também pelo tamanho do envio, com acompanhamento e retomada.
- Consultas agregadas no servidor e listas paginadas; o painel não precisa baixar toda a base para calcular indicadores.
- Índices específicos para vencimento, empresa, grupo e correspondência de notas. A migração adicional de conciliação evita varrer a base inteira para cada regra da seleção.
- Tratamento de erros por seção e registros técnicos sem expor dados financeiros nas mensagens de diagnóstico.

## Verificações concluídas

Foram aprovados 13 cenários de integridade do armazenamento, cobrindo importação incompleta, retomada, respostas perdidas, duplicidades de seleção, distinção de empresas e tipos, clientes sem grupo, prorrogação, semanas, seleção por parcela, atualização da base, ambiguidades, concorrência, isolamento por usuário e cancelados. O teste também verifica o uso do índice de conciliação no plano de execução.

Uma amostra fornecida para validação foi conciliada em quantidade de títulos e notas, totais financeiros, distribuição semanal e clientes sem grupo econômico. Os valores e identificadores dessa amostra não fazem parte deste documento.

Um teste sintético de **100 mil títulos e 100 mil regras de seleção** foi concluído em uma instância SQLite local. Os resultados validam a lógica, a paginação e o comportamento das consultas nessa execução; não representam uma garantia de latência ou capacidade do ambiente hospedado. A verificação de tipos com TypeScript também foi concluída sem erros.

## Limites funcionais

O módulo não realiza conciliação bancária automática, baixa automática por recebimento, cobrança automática ou classificação inferida de antecipações em FIDC. A atualização depende dos arquivos enviados e da seleção mantida pelo usuário. Os indicadores representam os dados confirmados nessas fontes.
