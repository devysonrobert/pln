---
paths:
  - "**/*.tsx"
  - "**/*.jsx"
  - "**/*.css"
  - "**/*.scss"
  - "**/tailwind.config.*"
  - "**/components/**"
  - "**/componentes/**"
  - "**/ui/**"
  - "apps/web/**"
---

# Interface — ERP, painéis e catálogo

## Direção visual
- Minimalismo contemporâneo e sofisticado (referências: Zara, COS, Represent, Zegna): tipografia protagonista, paleta neutra (off-white, cinzas, grafite, preto) e um único acento sóbrio para ação e estado.
- Bordas de 1 px ou nenhuma, sombras mínimas, cantos discretos, ícones de traço fino e consistentes. Sem gradiente decorativo, cor saturada em massa ou componente inchado.
- Espaçamento em escala de 4/8 px. Densidade alta e organizada nas telas operacionais; mais respiro em catálogo e vitrine.
- Tokens centralizados (CSS variables ou tema do Tailwind) para cor, tipo, espaço, raio e sombra. Proibido valor solto em componente.
- Destaque visual só no item ativo (menu, aba, filtro); nada de destaque duplo.

## Hierarquia da tela
- Cada tela tem uma pergunta principal; a resposta (KPIs, tabela ou gráfico) aparece acima da dobra em 1440 × 900 px.
- Filtros compactos numa linha (com "Mais filtros" para o restante); resumo dos filtros ativos visível.
- A ação principal combina com o propósito da tela. Em tela de consulta é analisar ou exportar; importação e configuração ficam em área administrativa restrita por papel.
- Um termo, um sentido por tela. Não use a mesma palavra para coisas diferentes (ex.: "Saldo a faturar" e a coleção "SALDOS").
- Rótulos dizem o que acontece: "Atualizar" vago vira "Recarregar dados" ou "Buscar nova posição".

## Números e formatação BR
- `tabular-nums` em tabelas e valores; monetários alinhados à direita; `R$ 1.234,56`; datas `dd/mm/aaaa`; CNPJ, CPF, CEP e telefone mascarados.
- Valores grandes abreviados (R$ 36,8 mi) com o exato no tooltip; sem centavos em cifras de milhões nos cartões.
- Negativo e estorno com sinal e cor semântica, nunca só cor.

## Dados confiáveis na tela
- Mostrar data e hora da posição e a idade do dado ("há 28 dias"), com alerta acima do limite definido para a tela.
- Valor estimado ou imputado sinalizado com a quantidade e o montante.
- Estados: skeleton no lugar do conteúdo (não spinner de página inteira); vazio com próxima ação; erro com mensagem útil e "tentar novamente". Nunca zero no lugar de erro.

## Telas de ERP
- Listagens: cabeçalho fixo, ordenação, filtros refletidos na URL, paginação ou virtualização acima de ~100 linhas, seleção e ações em lote com confirmação, exportar CSV.
- Formulários: React Hook Form + Zod; validação inline; foco no primeiro erro; atalhos em telas de lançamento intenso (Enter avança, Ctrl+S salva); aviso ao sair com alterações não salvas.
- Ação destrutiva ou financeira: confirmação com resumo do impacto. Sem UI otimista em operação financeira, fiscal ou de estoque.

## Painéis (dashboards)
- Ordem: KPIs principais → tendência → composição → tabela detalhada com drill-down.
- Cada KPI mostra período, comparação (posição anterior, período anterior ou meta) e definição no tooltip; percentuais de avanço quando houver meta natural (ex.: % faturado).
- Gráficos: linha para tempo, barra para comparação; evitar pizza com muitas fatias, 3D e eixo duplo. Cores semânticas iguais em todas as telas.
- Dados vêm de resumos pré-calculados: ver `/painel`.

## Responsividade e acessibilidade
- Mobile real para chão de fábrica, expedição e conferência (alvos de toque ≥ 44 px; leitura de código de barras pela câmera quando fizer sentido); desktop denso para back-office.
- Verificar em 375 px e 1440 px.
- WCAG 2.2 AA: contraste (inclusive em textos auxiliares cinza), foco visível, labels, navegação por teclado, `aria-live` para avisos.

## Desempenho
- Code splitting por rota; memoização só quando medida; listas grandes virtualizadas; imagens otimizadas no catálogo.
- Meta de INP abaixo de 200 ms nas telas de lançamento.
