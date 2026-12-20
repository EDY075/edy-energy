<p align="center">
  <img src="assets/og-banner.jpg" alt="EDY ENERGY — identidade visual da experiência web" width="100%">
</p>

<p align="center">
  <a href="https://edy-energy.edy-scanurl-family-worker.workers.dev/"><img alt="Demo Cloudflare" src="https://img.shields.io/badge/Demo-Cloudflare%20Workers-f38020?style=flat-square&logo=cloudflare&logoColor=white"></a>
  <a href="https://edy-appsec-workbench.edy-scanurl-family-worker.workers.dev/?tab=fleet"><img alt="Status Ao Vivo EDY Energy" src="https://edy-appsec-fleet.edy-scanurl-family-worker.workers.dev/badge/site.svg?id=edy-energy"></a>
  <img alt="Three.js 0.160" src="https://img.shields.io/badge/Three.js-0.160-000000?style=flat-square&logo=threedotjs&logoColor=white">
  <img alt="Durable Objects SQLite" src="https://img.shields.io/badge/Durable%20Objects-SQLite-0F80CC?style=flat-square&logo=sqlite&logoColor=white">
  <a href="LICENSE"><img alt="Licença MIT" src="https://img.shields.io/badge/License-MIT-1e4d3b?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://edy-energy.edy-scanurl-family-worker.workers.dev/"><strong>Abrir a loja →</strong></a> ·
  <a href="https://edy-energy.edy-scanurl-family-worker.workers.dev/operacao">Painel de operação</a> ·
  <a href="#arquitetura-e-fluxo">Arquitetura</a> ·
  <a href="#três-prelúdios">Três prelúdios</a> ·
  <a href="docs/README.md">Documentação</a>
</p>

---

# EDY ENERGY

Experiência web 3D para uma marca conceito de energético. Explore seis sabores em um carrossel interativo, acompanhe a lata entre as seções e monte um pack com as suas escolhas.

## Apresentação em vídeo

https://github.com/user-attachments/assets/65adb7d7-507b-4379-a666-8158e0b590cb

[Baixar vídeo de apresentação (MP4)](https://github.com/EDY075/edy-energy/releases/download/apresentacao-2026-11/edy-energy-apresentacao-github.mp4)

O vídeo mostra o carrossel 3D, os seis sabores e a montagem de um pack na loja demonstrativa.

## Sobre o projeto

O EDY ENERGY explora como uma mesma lata pode conduzir a navegação de uma vitrine inteira. Na abertura, ela faz parte de um carrossel com cores, tipografia e partículas próprias de cada sabor. Na rolagem, muda de posição e enquadramento para acompanhar a apresentação da fórmula e chegar à grade da loja.

A loja é demonstrativa. A vitrine mantém o carrinho no navegador e envia a seleção ao Worker para simular o pagamento. O checkout calcula o preço e baixa o estoque dos sabores ao registrar o pedido.

## O que você encontra

| Recurso | Como funciona |
| --- | --- |
| **Abertura cinematográfica** | Três prelúdios alternados entre visitas, com a opção **Pular intro**. |
| **Carrossel de sabores** | Arraste, toque ou use as setas do teclado para trocar de sabor. O autoplay pode ser pausado. |
| **Fórmula em movimento** | A rolagem leva a lata por etapas que apresentam os ingredientes da marca conceito. |
| **Vitrine interativa** | Veja as seis latas em cards interativos e adicione unidades ao carrinho de demonstração. |
| **Montador de pack** | Combine até seis latas. A composição visual e o valor exibido acompanham a seleção. |
| **Checkout demonstrativo** | Revise unidades e packs, simule o pagamento e abra o pedido confirmado. O navegador guarda o pack e o carrinho entre visitas. |
| **Operação da loja** | Acompanhe o estoque dos seis sabores, avance pedidos para preparo e envio ou cancele um pedido para devolver suas latas ao estoque. |

## Experimente a operação da loja

1. Adicione uma lata na loja ou monte um pack e abra o carrinho.
2. Selecione **Simular pagamento**. O pedido recebe um número e o estoque dos sabores diminui.
3. Abra **Ver pedido no painel** para acompanhar e atualizar o status. O painel também fica disponível em `/operacao`.

Cada navegador recebe uma sessão de demonstração com pedidos e estoque próprios. A operação usa somente dados de exemplo. O checkout não coleta dados pessoais, credenciais de pagamento ou endereço de entrega.

A sessão dura 24 horas. O Worker emite um cookie `HttpOnly`, `Secure` e `SameSite=Strict` e agenda a limpeza dos pedidos e do estoque ao expirar. Ao retornar com uma sessão da versão anterior, o navegador pode migrar os dados existentes uma vez. A limpeza automática abrange sessões emitidas ou migradas pelo Worker atualizado.

Em cada janela de um minuto, a API aceita até 5 novas sessões e 30 solicitações de gravação por IP, com cotas globais de 30 sessões e 120 solicitações de gravação. Ao atingir um limite, a API responde com HTTP 429 e informa o tempo de espera em `Retry-After`.

O painel reutiliza a paleta, as fontes e os seis cards coloridos da vitrine. Na loja, a projeção 3D é alinhada ao centro de cada card enquanto a fileira é percorrida em telas menores.

Em **Novo sabor**, cadastre o nome, a cor e o estoque inicial. Selecione **Em breve** para anunciar o lançamento na vitrine sem habilitar compras. Use **Gerenciar** para repor latas ou liberar o sabor. As novas edições aparecem como unidades na seção **Novos sabores**. Os seis sabores originais continuam no montador de packs.

## Três prelúdios

| Prelúdio | O que aparece | Demo |
| --- | --- | --- |
| **Dark Voltage Forge** | Emblema cromado, arcos elétricos e um anel de interface sobre fundo escuro. | [Abrir versão A](https://edy-energy.edy-scanurl-family-worker.workers.dev/?intro=a) |
| **Turbo 6-Flavour Flash Roulette** | Cortes rápidos entre cores, nomes e recortes de ingredientes dos seis sabores. | [Abrir versão B](https://edy-energy.edy-scanurl-family-worker.workers.dev/?intro=b) |
| **3D Can Vortex Spin-Up** | Lata 3D em rotação, cercada por anéis de energia, até a entrada do carrossel. | [Abrir versão C](https://edy-energy.edy-scanurl-family-worker.workers.dev/?intro=c) |

Na prévia local, use `?intro=a`, `?intro=b` ou `?intro=c` para selecionar a abertura. Com a preferência de movimento reduzido ativa, a experiência pula o prelúdio.

## Coleção de sabores

| Manga Loco | Original Nitro | Zero Ultra |
| :---: | :---: | :---: |
| <img src="assets/can-manga.webp" alt="Lata Manga Loco" width="105"> | <img src="assets/can-original.webp" alt="Lata Original Nitro" width="105"> | <img src="assets/can-ultra.webp" alt="Lata Zero Ultra" width="105"> |
| Turquesa | Verde elétrico | Prata |

| Ultra Rosa | Pacific Punch | Ultra Violeta |
| :---: | :---: | :---: |
| <img src="assets/can-rosa.webp" alt="Lata Ultra Rosa" width="105"> | <img src="assets/can-punch.webp" alt="Lata Pacific Punch" width="105"> | <img src="assets/can-violeta.webp" alt="Lata Ultra Violeta" width="105"> |
| Rosa | Vermelho | Violeta |

## Motion e direção visual

- **Latas 3D.** Geometria procedural, materiais metálicos, iluminação de estúdio e texturas WebP específicas de cada sabor.
- **Troca de ambiente.** A revelação radial acompanha a mudança de cor, tipografia, rótulo e partículas do carrossel.
- **Transições por rolagem.** A lata em destaque muda de escala, posição e rotação conforme avança do carrossel para a fórmula e a vitrine.
- **Interações de compra.** A seleção do pack reorganiza as latas e a adição de itens usa uma animação em direção ao carrinho.
- **Áudio e movimento.** Efeitos sonoros sintetizados no navegador, controle de som e tratamento para `prefers-reduced-motion`.

## Arquitetura e fluxo

```mermaid
flowchart LR
  USR["Visitante (Navegador WebGL)"] --> UI["Vitrine 3D (index.html · Three.js + Canvas 2D)"]
  UI -- "Pack & Checkout Simulado (/api/*)" --> WRK["Cloudflare Worker (worker/index.mjs)"]
  OP["Painel de Loja (operacao.html)"] -- "Estoque & Pedidos (/api/*)" --> WRK
  WRK --> DO[("Durable Object DemoStore · SQLite")]
```

| Tecnologia | Papel no projeto |
| --- | --- |
| **HTML, CSS e JavaScript** | Estrutura, layout responsivo, navegação, animações e lógica do carrinho. |
| **Three.js 0.160.0 e WebGL** | Cena compartilhada para as latas 3D e sua iluminação. |
| **Canvas 2D e Web Audio API** | Efeitos gráficos da abertura e sons de interação. |
| **WebP, Archivo Black e Inter** | Rótulos e imagens das latas, títulos e texto da interface servido localmente. |
| **Cloudflare Workers e Durable Objects SQLite** | Hospedagem (`6/6` security headers), API e estado transacional por sessão. |

Detalhes em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

A vitrine e o painel funcionam sem etapa de build do frontend. A prévia local precisa do Wrangler para a API e de acesso à internet para carregar o Three.js pelo jsDelivr.

## Executar localmente

Use Git, Node.js 22.12 ou superior com npm e um navegador com suporte a WebGL para ver as latas em 3D. A prévia foi verificada com Wrangler 4.166.0.

```sh
git clone https://github.com/EDY075/edy-energy.git
cd edy-energy
npx wrangler@4.166.0 dev --local
```

Abra o endereço indicado pelo Wrangler, normalmente [http://localhost:8787/](http://localhost:8787/). Uma rota inexistente abre a página 404 customizada, que também inclui uma simulação visual do estado 503.

### Verificação da demonstração

Para verificar os controles de sessão e gravação, inicie o Wrangler local em um diretório de estado vazio e execute `node tests/security-local.mjs http://127.0.0.1:8787` em outro terminal.

- Chromium com viewports emulados de 320 × 568 a 1920 × 1080, incluindo o breakpoint de 820 px e celular em paisagem. A verificação cobriu navegação entre Sabores, Fórmula, Loja e Pack, acesso ao carrinho, leitura durante a rolagem e movimento reduzido.
- Compra por toque no Chromium com carrinho salvo da versão anterior, pack, reenvio após resposta perdida e avanço do pedido no painel. A API local também foi exercitada com compras concorrentes, estoque insuficiente, cancelamento e sessões isoladas.
- Cadastro e reposição no painel, anúncio de sabor na vitrine, liberação para compra e devolução da lata ao cancelar o pedido. A migração foi verificada com pedidos e saldos gravados pelo Worker anterior.

Para publicar uma cópia na sua conta, ajuste o nome do Worker em `wrangler.jsonc`, autentique-se e execute a publicação. [Guia do Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/get-started/).

```sh
npx wrangler login
npx wrangler deploy
```

## Estrutura do repositório

```text
edy-energy/
├── index.html          # vitrine, motion e cena 3D
├── operacao.html       # painel de pedidos e estoque
├── 404.html            # página 404 temática com modo visual 503
├── manifest.json       # nome, ícone e cores do app
├── _headers            # 6/6 security headers na borda Cloudflare
├── worker/index.mjs    # API e Durable Object DemoStore
├── wrangler.jsonc      # Worker, bindings e arquivos estáticos
├── assets/             # marca, banner, rótulos, latas e partículas
└── docs/               # arquitetura e direção de arte dos rótulos
```

As variantes e as referências a texturas ficam no catálogo `FLAVORS` de [index.html](index.html). As artes aplicadas estão em [assets/](assets/) como `label-*.webp`.

## Documentação organizada

| Documento | Conteúdo |
| --- | --- |
| [docs/README.md](docs/README.md) | Índice central da documentação |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arquitetura Three.js + Worker + Durable Object |
| [docs/prompts-latas-edy-energy.md](docs/prompts-latas-edy-energy.md) | Referências e prompts visuais dos rótulos |
| [LICENSE](LICENSE) | Licença MIT |

## Créditos

Projeto de [Edmilson Gomes](https://github.com/EDY075).
