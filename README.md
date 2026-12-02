# Altus Finance - 6° Sem

![Node.js](https://img.shields.io/badge/Node.js-20.19%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?logo=prisma&logoColor=white)

> [!NOTE]
> O **Altus Finance** é um projeto acadêmico desenvolvido para ser um sistema web de gestão financeira para pequenas e médias empresas, MEIs e startups.
> - Todos os dados existentes são fictícios, sejam usuários, empresas e valores, foram criados para apenas demonstração;
> - Não é preciso instalar o banco de dados, basta seguir as [Instruções de utilização](#instruções-de-utilização).

## Integrantes

- Gabriel Faia
- Gabriel Bandeira
- Maria Bianca 
- Maria Clara 
- Thiago Coutinho

## Professores

- Fernando Macedo

## Funcionalidades
- **Transações com categorização automática**: receitas e despesas com filtros, busca sem acentos e totais, regras personalizadas.
- **Contas a pagar e receber**: situação pendente, paga ou vencida, registro de pagamento que lança a transação sozinho, estorno, contas recorrentes.
- **Dashboard e fluxo de caixa**: saldo, receitas, despesas, lucro e margem do mês, evolução dos últimos 6 meses, despesas por categoria, projeção de saldo.
- **Relatórios em PDF e Excel**: receitas, despesas, fluxo de caixa, contas, categorias, comparativo mensal, DRE, inadimplência e projeção.
- **Metas e indicadores**: metas de faturamento, teto de despesas, lucro, margem, crescimento e inadimplência.
- **Segurança**: verificação em duas etapas (MFA), bloqueio após 5 tentativas falhas, auditoria, exportação de dados, anonimização e backup.

## Instruções de utilização

Requer apenas o **Node.js 20.19+**. O projeto traz um PostgreSQL embutido.

```bash
git clone https://github.com/gabrielfaia/altusfinance-6sem.git
cd altusfinance-6sem
npm install
cp .env.example .env
```

Em um terminal, suba o banco e **deixe-o aberto**:

```bash
npm run db:local            # PostgreSQL 16 embutido na porta 5432
```

Em outro terminal, crie as tabelas carregando os dados do sistema:

```bash
npm run db:deploy           # Criação das tabelas
npm run db:seed             # Usuários de teste e dados fictícios
npm run dev                 # Telas em http://localhost:5173 e API em http://localhost:3333
```

Abra **http://localhost:5173** e entre com um dos usuários de teste:

| Perfil | E-mail | Senha | O que dá para ver |
| --- | --- | --- | --- |
| Financeiro | `carlos@empresa.com.br` | `AltusDev#Fin-2967` | Lançamentos, Contas, Relatórios e o Dashboard |
| Gestor | `ana@empresa.com.br` | `AltusDev#Ges-7354` | Dashboard, Aprovação de relatórios e metas |
| Administrador | `roberto@empresa.com.br` | `AltusDev#Adm-4821` | Tudo (pede MFA no celular) |

Os dados de exemplo vão de maio a novembro de 2026: no Dashboard, escolha **Outubro/2026** no seletor de período para ver os números completos.

## Usuários de teste

| Perfil | Nome | E-mail | Senha |
|---|---|---|---|
| Administrador | Roberto Alves | roberto@empresa.com.br | `AltusDev#Adm-4821` |
| Gestor | Ana Souza | ana@empresa.com.br | `AltusDev#Ges-7354` |
| Financeiro | Carlos Lima | carlos@empresa.com.br | `AltusDev#Fin-2967` |

## Rodar localmente

```bash
npm run dev                 # Telas (Vite) em :5173 + API em :3333; o Vite repassa /api para a API
npm run dev:api             # Somente a API
npm run dev:web             # Somente as telas
```

Modo de produção (um único processo entrega as telas e a API na mesma porta):

```bash
npm run build               # Gera dist/server (API) e dist/client (telas)
npm start                   # http://localhost:3333
```

Em produção a API exige `NODE_ENV=production` e segredos próprios no `.env` (`JWT_SECRET`, `MFA_ENCRYPTION_KEY`): ela se recusa a subir com os valores de desenvolvimento do `.env.example`.

Banco de dados:

```bash
npm run db:local            # PostgreSQL 16 embutido (deixe o terminal aberto)
npm run db:deploy           # Cria/atualiza as tabelas
npm run db:seed             # Dados fictícios de demonstração (só desenvolvimento)
npm run db:studio           # Navegar pelas tabelas no navegador (Prisma Studio)
npm run db:backup           # Backup em backups/
npm run db:restore -- <arquivo> --yes   # Restaura um backup (substitui todos os dados)
npm run lgpd:retencao -- --dry-run      # Mostra quantos logs antigos perderiam IP/navegador
```

Para usar um PostgreSQL 16 já instalado em vez do embutido, ajuste `DATABASE_URL` no `.env` e pule o `npm run db:local`.

## Problemas comuns
- **Erro `EPERM` no Windows** ao rodar `npm run build`, `npm run typecheck` ou `npm install`: pare o `npm run dev` antes, porque com a API aberta um arquivo do Prisma fica travado;
- **Porta 5432 ocupada** (outro PostgreSQL rodando na máquina): troque `POSTGRES_PORT` e a porta em `DATABASE_URL` no `.env`;
- **Valores com `#` no `.env`** precisam ficar entre aspas, porque o Node trata `#` como início de comentário.


## Estrutura do repositório

```
altusfinance-6sem/
├── src/
│   ├── server/
│   │   ├── config/
│   │   ├── errors/
│   │   ├── lib/
│   │   ├── middlewares/
│   │   ├── modules/
│   │   ├── types/
│   │   ├── app.ts
│   │   ├── routes.ts
│   │   └── server.ts
│   └── client/
│       ├── auth/
│       ├── components/
│       │   ├── auth/
│       │   ├── dashboard/
│       │   ├── layout/
│       │   ├── metas/
│       │   └── ui/
│       ├── lib/
│       ├── pages/
│       ├── public/
│       ├── styles/
│       ├── types/
│       ├── App.tsx
│       ├── index.html
│       └── main.tsx
├── prisma/
│   ├── migrations/
│   ├── schema.prisma
│   └── seed.ts
├── scripts/
├── tests/
├── .env.example
├── LICENSE.md
├── README.md
├── package.json
├── tsconfig.json
├── tsconfig.client.json
├── tsconfig.server.json
├── tsconfig.server.build.json
├── vite.config.mts
└── vitest.config.mts
```

## Licença

Distribuído sob a licença MIT. Veja [LICENSE.md](LICENSE.md).