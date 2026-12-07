# Modelo de importação de proposta

`public/templates/modelo_proposta_pln.xlsx` é o modelo baixado pelo aplicativo. A primeira aba, `Proposta`, contém somente os sete cabeçalhos aceitos pelo importador e 20 linhas vazias. A aba `Como preencher` explica as regras e traz três linhas identificadas como exemplos.

As referências e os demais campos de texto usam o formato de texto do Excel. Quantidade usa formato inteiro e preço unitário usa duas casas decimais. A primeira linha fica congelada. O arquivo não contém fórmulas, proteção de células ou dados de clientes reais.

## Regenerar

O gerador usa exclusivamente `@oai/artifact-tool` do runtime primário. Não instala pacotes nem exige alterações nas dependências do aplicativo. Execute uma cópia temporária do gerador para que a resolução do pacote use o runtime correto:

```bash
repo_dir="$(pwd -P)"
template_tmp_dir="$(mktemp -d /tmp/pln-proposal-template.XXXXXX)"
ln -s "$CODEX_PRIMARY_RUNTIME_NODE_MODULES" "$template_tmp_dir/node_modules"
cp "$repo_dir/scripts/build-proposal-template.mjs" "$template_tmp_dir/build-proposal-template.mjs"
cd "$template_tmp_dir"
"$CODEX_PRIMARY_RUNTIME_NODE" build-proposal-template.mjs "$repo_dir/outputs/proposal-template"
```

O gerador exporta o XLSX, duas prévias PNG e uma inspeção compacta. Confira as prévias antes de copiar o XLSX para `public/templates/modelo_proposta_pln.xlsx`. Os formatos e os dados de exemplo são definidos no gerador. Não edite XML do arquivo exportado para alterar a planilha.

## Verificação do modelo

- Duas abas, na ordem `Proposta` e `Como preencher`.
- Cabeçalhos exatos na primeira linha: Cliente, Título da proposta, Referência, Cor, Quantidade, Preço unitário, Observação.
- Nenhum valor ou fórmula nas 20 linhas de preenchimento.
- Referências de exemplo preservadas como texto, com quantidade e preço armazenados como números.
- Nenhuma fórmula, vínculo externo ou proteção na pasta de trabalho.
- Congelamento da linha 1, formatos de texto/inteiro/decimal e estilos mantidos no arquivo exportado.

O modelo deixa a validação das regras de negócio para a revisão de importação do aplicativo.
