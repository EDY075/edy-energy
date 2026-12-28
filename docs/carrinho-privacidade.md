# Carrinho e sessão da demonstração

A remoção de uma linha e a limpeza do carrinho pedem confirmação. A gravação compara os itens atuais com a lista exibida antes da confirmação. As linhas de um pedido pendente ficam protegidas. Uma falha de gravação mantém a lista e mostra o erro.

O rodapé da loja e o painel de operação levam à explicação do cookie necessário de 24 horas, da migração de sessão, das preferências locais e da biblioteca de visualização 3D.

## Verificação

Na raiz da loja, execute `node tests/cart-ui.cjs` com Chrome, playwright-core e three@0.160.0 disponíveis para o Node. As rotas do navegador servem arquivos locais e simulam indisponibilidade da API. O teste usa itens fictícios, simula falha de armazenamento e troca da lista antes de confirmar e verifica o bloqueio de pedidos pendentes. Também adiciona uma lata após limpar para detectar mensagens antigas.

O teste verifica os limites horizontais do controle de limpeza em 18 dimensões entre 320 e 3840 pixels. Na página de privacidade, mede a largura com fonte padrão e a 200%. A verificação usa um navegador isolado, sem compras reais ou dispositivos físicos.
