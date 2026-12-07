# PLN — instalação no Windows

Implementação e conferência em 11/11/2026.

## Experiência

A aplicação oferece “Instalar aplicativo” no menu, com ícone PLN, instruções para Microsoft Edge e Google Chrome e cópia do endereço de produção. Quando o navegador disponibiliza a instalação automática, o diálogo oferece “Instalar agora”. A confirmação final é controlada pelo navegador.

O manifesto contém identidade estável, escopo e início em `/`, modo `standalone`, nome/descrição em português e PNGs de 192 × 192 e 512 × 512. O documento usa `crossorigin="use-credentials"`, pois o Site exige autenticação.

O componente detecta `navigator.install()` e usa `beforeinstallprompt` como alternativa. A chamada ocorre no gesto do usuário, eventos são consumidos uma única vez e os listeners são removidos no cleanup. Cancelamento não produz mensagem de sucesso. O estado instalado é confirmado por `appinstalled`; a API moderna informa corretamente que o aplicativo foi instalado ou aberto.

A funcionalidade central continua online. Não foi adicionado service worker, cache offline, instalador executável, alteração de API, permissões ou dados.

## Verificação

- `npx tsc --noEmit`: aprovado.
- Manifesto JSON válido; PNGs com dimensões, formato e aparência conferidos.
- Geometria original do símbolo PLN preservada, sem mudanças nos arquivos de logo existentes.
- Revisão estática do componente e integração aprovada.
- Prévia no navegador: botão abre o diálogo, instruções legíveis, imagem carregada em 192 × 192, endereço copiado com confirmação visível.
- DOM confirmado com um link de manifesto em `/manifest.webmanifest` e `crossorigin="use-credentials"`.
- Layout do modal admite rolagem em janelas menores.
- Captura real: `pln-instalar-windows.png`.

O ambiente de conferência é um navegador Linux. Não foi executada instalação no Windows nem confirmado um prompt nativo de instalação nesta rodada; a conclusão no dispositivo do usuário segue os passos do Edge/Chrome. O caminho manual permanece disponível quando o navegador não oferece o prompt automático.

## Referências oficiais

- https://support.microsoft.com/pt-br/edge/install-manage-or-uninstall-apps-in-microsoft-edge
- https://support.google.com/chrome/answer/9658361?hl=pt-br
- https://developer.chrome.com/docs/modern-web-guidance/guides/pwa/install-web-app
- https://web.dev/articles/install-criteria
- https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest
- https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/
