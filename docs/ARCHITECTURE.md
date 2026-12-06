# Arquitetura — EDY ENERGY

O **EDY ENERGY** combina uma vitrine 3D client-side em **Three.js + WebGL** (sem etapa de build) com uma camada serverless em **Cloudflare Workers + Durable Objects (SQLite)** responsável pelo checkout demonstrativo, controle de estoque e sincronização em tempo real com o painel `/operacao`.

```mermaid
flowchart LR
  CLI["Vitrine 3D (index.html · Three.js 0.160 + Canvas 2D)"] -- "POST /api/orders" --> WRK["Cloudflare Worker (worker/index.mjs)"]
  OP["Painel Operacional (operacao.html)"] -- "GET/PATCH /api/*" --> WRK
  WRK --> DO["Durable Object (DemoStore SQLite)"]
  DO --> STO["Estoque · Pedidos · Novos Sabores · Idempotência"]
  CLI --> SEC["6/6 Security Headers (_headers)"]
```

## Camadas principais

- `index.html`: três prelúdios cinematográficos, carrossel interativo de 6 sabores, cena 3D compartilhada e montador de packs.
- `operacao.html`: painel administrativo de demonstração para gerenciar estoque, status dos pedidos e novos lançamentos.
- `worker/index.mjs`: roteamento `/api/*` e camada de persistência transacional via Durable Object `DemoStore` (`wrangler.jsonc`).
- `assets/`: texturas WebP das latas (`can-*.webp`, `label-*.webp`), banner OG e partículas.
- `docs/`: documentação de arquitetura e [prompts visuais das latas](prompts-latas-edy-energy.md) (ignorados no upload estático via `.assetsignore`).
