# Modelo de dados

Contrato entre o Módulo 1 (Registo) e o Módulo 2 (Análise). Fonte de verdade em código: `src/data/types.ts`.
Esquema atual: **versão 8** (`SCHEMA_VERSION`).

| Versão | Alteração |
|---|---|
| 1 | Transações, categorias, regras, perfis, lotes, taxas, definições |
| 2 | Tabela `drafts` (rascunho da importação de CSV). Campo opcional `Transaction.completedDate` |
| 3 | Tabela `descriptionRules` (regras manuais de substituição da descrição). Campo opcional `Transaction.originalDescription` |
| 4 | Subcategorias: campo `Category.parentId` (as categorias existentes passam a principais) |
| 5 | Contas: tabela `accounts`, `Transaction.accountId`, `ImportBatch.accountId`, `ImportProfile.lastAccountId` (as transações existentes ficam sem conta) |
| 6 | Conferência de saldos: tabela `balanceChecks`, `Account.balanceReminderDays`, `Account.balanceSnoozedUntil` |
| 7 | Índice `transferPairId` em `transactions` (encontrar a outra ponta de uma transferência). Os dados não mudam |
| 8 | Tabela `trash` (caixote do lixo: transações apagadas da lista, guardadas 60 dias). Fora do backup |

## Regras de estabilidade
- Alterar um campo ou tabela exige: nova `this.version(n)` em `src/data/db.ts` (nunca editar versões antigas), função `upgrade`, atualizar `SCHEMA_VERSION`, atualizar este documento e adicionar teste de migração.
- O Módulo 2 lê **apenas** através de `src/data/repository.ts` (por exemplo `listTransactions`).

## Convenções
- Datas: `YYYY-MM-DD` (data local da transação). Datas/horas de sistema: ISO 8601 UTC.
- `amount`: moeda original. **Negativo = despesa**, positivo = entrada ou reembolso. `amountBase` segue o mesmo sinal, em EUR.
- Ids: UUID v4 (`crypto.randomUUID()`).

## Valores do utilizador (contas partilhadas)
`amount` e `amountBase` são sempre o **total** que o banco mostra. O que conta para o utilizador é `myBase(tx)` = `amountBase × share` para despesas e receitas; transferências e investimentos contam pelo montante inteiro (`src/domain/share.ts`). **Os relatórios devem somar `myBase`.**

## Tipos de movimento
| Tipo | Sinal | Para somar |
|---|---|---|
| `expense` | − (reembolsos: +) | Gastos: `-Σ amountBase` |
| `income` | + | Receitas: `Σ amountBase` |
| `investment` | − contribuição para uma corretora, + resgate | Investido: `-Σ amountBase` (líquido) |
| `transfer` | ± | Não conta (entre contas do utilizador, câmbios) |

`TX_TYPES` e `usesCategory(type)` estão em `src/data/types.ts`.

## Tabelas (IndexedDB, via Dexie)

### Transaction (`transactions`)
Índices: `id, date, categoryId, type, importHash, importBatchId, source, accountId, transferPairId`

| Campo | Tipo | Notas |
|---|---|---|
| id | string | UUID |
| accountId | string \| null (opcional) | Conta. null ou ausente = sem conta |
| share | number (opcional, 0 a 1) | Parte do utilizador. Ausente = 1. Só se aplica a despesas e receitas |
| counterAccountId | string \| null (opcional) | A outra conta numa transferência (origem de uma entrada) ou investimento |
| transferPairId | string \| null (opcional) | Id comum às duas pontas de uma transferência ligada. Apagar uma ponta (sozinha, numa importação ou com a conta) desliga a outra |
| date | string | `YYYY-MM-DD`. No CSV Revolut é a data de `Started Date` (nunca `Completed Date`, que muda despesas de mês) |
| completedDate | string \| null (opcional) | Só CSV: data de conclusão no banco. Nunca usar para agrupar por mês |
| amount | number | Moeda original, com sinal |
| currency | string | ISO 4217 |
| amountBase | number | EUR |
| fxRate, fxRateDate | number, string | Taxa usada (1 EUR = x moeda) e a sua data |
| fxPending | boolean | `true` se a taxa foi estimada offline |
| type | `expense` \| `income` \| `investment` \| `transfer` | Ver "Tipos" abaixo. Só `expense` e `income` têm categoria |
| categoryId | string \| null | |
| description | string | Texto mostrado: o do CSV (ou o que o substituiu por uma regra de descrição) ou escrito/ditado |
| originalDescription | string \| null (opcional) | Só CSV: texto original do CSV, quando a descrição foi substituída |
| merchant | string \| null | Comerciante normalizado |
| source | `manual` \| `csv` | |
| importBatchId, importHash | string \| null | Só para CSV |
| classification | objeto \| null | `{ confidence, level, reason, userCorrected }` |
| createdAt, updatedAt | string | ISO datetime |

### Account (`accounts`)
Índices: `id, order`
`{ id, name, shortName?, icon, color, currency, share, incomingAs, isInvestment, balanceReminderDays?, balanceSnoozedUntil?, order, createdAt, updatedAt }`
- Só existem as contas que o utilizador cria (a app não cria contas sozinha). Nomes únicos, sem distinguir maiúsculas.
- `share`: parte do utilizador (0 a 1). Ao importar ou registar, a transação recebe a parte da conta; mudar a parte da conta só altera as transações antigas se o utilizador pedir.
- `incomingAs`: o que é o dinheiro que entra (`income`, `transfer`, ou `ask` = perguntar na importação).
- `isInvestment`: conta de corretora. Aparece primeiro como destino de um investimento e fica fora do emparelhamento de transferências (os investimentos têm uma só ponta).
- Emparelhamento (`src/domain/pairs.ts`): montantes opostos, mesma moeda, contas diferentes, datas a ±2 dias; cada transação entra num só par.
- Apagar uma conta: as transações vão para outra conta, ficam sem conta, ou são apagadas (escolha do utilizador). Nas outras contas, `counterAccountId` passa para a conta de destino (ou fica vazio) e, se as transações forem apagadas, as outras pontas das transferências ficam desligadas. Os saldos conferidos da conta são apagados. Tudo isto é desfeito pelo "Desfazer".
- Para filtrar: `listTransactions({ accountIds: [id, null] })` (null = sem conta).

### Category (`categories`)
`{ id, name, parentId, icon (emoji), color (#rrggbb), order, createdAt, updatedAt }`.
- **Subcategorias (um só nível):** `parentId` aponta para uma categoria principal, ou é `null` numa principal. Uma subcategoria não tem subcategorias.
- `Transaction.categoryId` pode ser uma principal ou uma subcategoria. Para somar uma principal **com** as subcategorias, usar `withDescendants(categories, id)` (`src/domain/categories.ts`) em `listTransactions({ categoryIds })`. Para agrupar por principal, `rootId(byId, categoryId)`. Nome para mostrar: `categoryLabel` ("Casa › Renda").
- `order` é a ordem entre irmãs (principais entre si; subcategorias dentro da mesma principal).
- Nomes únicos entre irmãs, sem distinguir maiúsculas (imposto pelo repositório).
- Apagar uma principal apaga as subcategorias; as transações e regras de todas vão para o destino escolhido.

### CategoryRule (`rules`)
`{ id, merchant (único), categoryId, type, confirmations, corrections, lastUsedAt, updatedAt }`

### DescriptionRule (`descriptionRules`)
Índices: `id, &matchKey`
`{ id, match, matchKey, replacement, createdAt, updatedAt }`. Na importação de CSV, as linhas cuja descrição tem a mesma `matchKey` (sem acentos, maiúsculas, espaços normalizados) passam a ter `replacement` como descrição. O comerciante (`merchant`) é calculado a partir da descrição nova, por isso as regras de categoria aprendem com o nome novo. O hash de duplicados continua a usar o texto original do CSV.

### ImportProfile (`profiles`)
`{ id, name, headerSignature, delimiter, encoding, dateFormat, decimalSep, columnMap, options, updatedAt }`

- `headerSignature`: cabeçalho normalizado (sem BOM, minúsculas, colunas unidas por `|`). Identifica o perfil automaticamente.
- `columnMap`: nomes das colunas do CSV para `date`, `completedDate?`, `amount`, `fee?`, `currency?`, `description`, `type?`, `state?`, `balance?`, `category?`, `subcategory?`.
- `options`: `ignoreStates` (estados que vão para "Ignoradas"), `transferTypes` (valores de `Type` que são sempre transferência), `feeHandling`, `defaultCurrency?` (se o CSV não tem coluna de moeda), `typeValues?`: `'revolut'` (tipos do Revolut) ou `'app'` (Despesa/Receita/Transferência/Reembolso e débito/crédito, em pt ou en; o tipo acerta o sinal do montante).
- O perfil Revolut é pré-configurado no código (`REVOLUT_PROFILE`, id `revolut`) e é gravado na base na primeira importação.

### TrashedTransaction (`trash`, não entra no backup)
Índices: `id, deletedAt`. `{ id, deletedAt, tx }`: as transações apagadas da lista de transações ou do formulário (`trashTransactions`), com a transação tal como estava. Ficam 60 dias (`TRASH_DAYS`; `listTrash` remove as mais antigas) e podem ser repostas (`restoreFromTrash`, também usado pelo "Desfazer"). Não contam em nada. Apagar uma importação ou uma conta com as transações não passa pelo caixote. Restaurar em "Substituir" esvazia-o. Ecrã: Definições → Histórico (`src/ui/HistoryScreen.tsx`), que mostra também as últimas transações adicionadas (por `createdAt`).

### ImportDraft (`drafts`, não entra no backup)
Rascunho da importação em curso (um só, id `current`). Guarda as linhas já classificadas, erros e avisos de saldo até o utilizador aceitar ou cancelar. Nada disto é visível ao Módulo 2.

## Importação de Excel (.xlsx)
- `src/import/xlsxImport.ts`. Lê a primeira folha (de preferência "Transações"/"Transactions") cuja primeira linha tenha as colunas Data, Descrição e Montante (pt ou en, sem distinguir maiúsculas nem acentos). Moeda, Categoria, Subcategoria e Tipo são opcionais e podem vir por qualquer ordem.
- As células são normalizadas (datas ISO a partir de datas do Excel, números de série ou texto dd/mm/aaaa; montantes com ponto decimal) e seguem o mesmo caminho do CSV, com um perfil gerado (`id: "xlsx-template"`, `typeValues: "app"`).
- Modelo para preencher: `src/export/template.ts` (folhas Transações, Categorias e Como preencher).
- Categorias pelo nome (`resolveCategoryName`): as que não existem ficam em `DraftRow.fileCategory` até o utilizador as criar na janela de validação.
- Possíveis duplicados: em ficheiros que não são do Revolut, compara-se com **todas** as transações (`ImportDraft.duplicateScope = "all"`), porque podem repetir meses já importados.

## Importação de CSV: regras que o Módulo 2 deve conhecer

- **Contas:** ao importar escolhe-se a conta. Os duplicados procuram-se só nessa conta; o aviso "já existe noutra conta" ajuda a apanhar a conta errada.
- **Duplicados:** `Transaction.importHash` = SHA-256 de `Started Date + Amount + Fee + Currency + Description + Balance` (texto tal como vem no CSV). Linhas idênticas no mesmo ficheiro recebem sufixo `#n`. A comissão tem hash próprio (`<hash>|fee`).
- **Comissões:** `Fee > 0` gera uma transação separada (`merchant = "COMISSAO"`, descrição "Comissão: …").
- **Tipos:** `Card Payment`, `Transfer −` = `expense`. `Transfer +` = `income`. `Card Refund` = `expense` com montante positivo (reembolso, abate ao total da categoria). `Topup` e `Exchange` = `transfer`.
- **Somas:** para totais de despesa, somar `amountBase` das transações `type = "expense"` (os reembolsos já vêm com sinal positivo). `transfer` não conta como despesa nem receita.
- **`classification.reason`:** texto legível no idioma usado no momento da importação.
- **Regras (`CategoryRule`):** `confirmations` sobe a cada linha aceite com a mesma categoria. Ao mudar de categoria, `categoryId` passa para a nova, `confirmations` volta a 1 e `corrections` sobe. `categoryId` pode ser `null` quando só o tipo (transferência) foi aprendido.

### ImportBatch (`batches`)
`{ id, fileName, profileId, importedAt, counts{ total, imported, duplicates, ignored, errors } }`

### FxRate (`fxRates`)
Chave `date`. `{ date, base: "EUR", rates: { HUF: 392.1, ... } }`

### Settings (`settings`)
Registo único com `id: "main"`. `{ language: "pt-PT"|"en", baseCurrency: "EUR", schemaVersion, lastBackupAt, backupReminderEnabled, onboardingDone, lastManualAccountId?, accountsIntroDismissed?, savingsGoals?, savingsGoal? (antigo), savingsGoalOn? }`
- `schemaVersion` é a versão com que o registo foi criado ou restaurado; a versão em uso é sempre `SCHEMA_VERSION`.

## Repositório (`src/data/repository.ts`)
- `listTransactions({ from?, to?, categoryIds?, type?, accountIds? })`: mais recentes primeiro. `categoryIds` e `accountIds` aceitam `null` ("sem categoria", "sem conta").
- `addTransaction`, `updateTransaction`, `deleteTransaction`, `restoreTransaction`, `getTransaction`.
- `listCategories`, `createCategory`, `updateCategory`, `reorderCategories`, `deleteCategory(id, moveToId|null)`, `categoryUsageCounts`.
- `listAccounts`, `listBalanceChecks`, `listRules`, `getSettings`, `updateSettings`.
- Funções puras para relatórios: `myBase` (`src/domain/share.ts`), `withDescendants`/`rootId`/`categoryLabel` (`src/domain/categories.ts`), `reconcile`/`currentBalance` (`src/domain/balance.ts`).

## Formato do backup

Gerado em `src/export/backup.ts`. Nome: `expense-tracker-backup-AAAA-MM-DD.zip`. Contém dois ficheiros:

### backup.json
```
{
  transactions: Transaction[],
  accounts:     Account[],
  balanceChecks: BalanceCheck[],
  categories:   Category[],
  rules:        CategoryRule[],
  descriptionRules: DescriptionRule[],
  profiles:     ImportProfile[],
  batches:      ImportBatch[],
  fxRates:      FxRate[],
  settings:     Settings | null
}
```
Os registos têm exatamente a forma das tabelas descritas acima. O rascunho da importação (`drafts`) não entra no backup.

### manifest.json
```
{
  appName:       "expense-tracker",
  schemaVersion: 7,
  exportedAt:    "2026-12-19T10:00:00.000Z",
  counts:        { transactions, accounts, balanceChecks, categories, rules, descriptionRules, profiles, batches, fxRates, settings },
  checksum:      "<SHA-256 em hexadecimal dos bytes de backup.json>"
}
```

### Validação ao restaurar
O ZIP é recusado, sem alterar nada, se: não for um ZIP, faltar um dos ficheiros, o manifesto for ilegível, `appName` for outro, o checksum não bater, `schemaVersion` for maior que a da app ("Atualiza a app antes de restaurar"), os dados forem inválidos, ou as contagens do manifesto não baterem com o conteúdo.
Backups de versões anteriores são migrados (as tabelas que ainda não existiam, como `descriptionRules` antes da v3, `accounts` antes da v5 e `balanceChecks` antes da v6, contam como listas vazias) (`MIGRATIONS` em `src/export/backup.ts`; ao subir `SCHEMA_VERSION`, acrescentar o passo correspondente).

### Modos de restauro (sempre atómicos)
- **Substituir:** apaga transações, contas, saldos conferidos, categorias, regras, perfis, lotes, taxas e rascunho, e repõe os do backup. As definições também vêm do backup (incluindo a última conta usada e o convite das contas).
- **Juntar:** junta por `id`. O que já existe mantém-se; em conflito prevalece o `updatedAt` mais recente.
  - Transações com o mesmo `importHash` não são duplicadas (mesmo com ids diferentes).
  - Categorias com o mesmo nome entre irmãs (sem distinguir maiúsculas) contam como a mesma; a estrutura (principal e ordem) das que já existem é a deste dispositivo; as referências do backup (transações e regras) são redirecionadas.
  - Regras são únicas por `merchant`; regras de descrição por `matchKey`; perfis por `headerSignature`.
  - Taxas em cache: acrescentam-se as datas e moedas que faltam.
  - As definições locais mantêm-se.

## Exportação Excel (só leitura)
`expense-tracker-AAAA-MM-DD.xlsx`, gerado em `src/export/xlsx.ts`. Não serve para restaurar.
- **Transações:** Data (data real), Descrição, Comerciante, Categoria (principal), Subcategoria, Tipo, Montante (número, moeda original), Moeda, Montante EUR (número), Taxa, Origem. Cabeçalho fixo e filtros ativos.
- **Resumo:** total em EUR por categoria principal × mês (as subcategorias somam na principal), para despesas e receitas; e um bloco Investimento com o investido líquido por mês (mês de `date`), em dois blocos: despesas (valor positivo gasto, com reembolsos a abater) e receitas. Transferências não entram.
- **Categorias:** nome, categoria principal (vazia nas principais), ícone, cor, ordem e número de transações.

## Conferência de saldos (v6)

`BalanceCheck`: `{ id, accountId, date, balance, createdAt, updatedAt }`. Saldo que o utilizador viu no banco, na moeda da conta. Cada saldo conferido fica guardado.

- O valor calculado **não é guardado**: `reconcile()` (`src/domain/balance.ts`) calcula-o sempre a partir do saldo conferido anterior: `calculado(k) = saldo(k−1) + Σ amount` das transações da conta, na moeda da conta, entre as duas conferências. Editar uma transação antiga atualiza logo as diferenças.
- A primeira conferência de uma conta é o ponto de partida.
- No próprio dia de uma conferência, só contam as transações registadas antes dela (`createdAt`).
- Usa `amount` (o total do banco), não a parte do utilizador. Transferências, comissões e investimentos contam com o sinal real. Uma transferência ou investimento de outra conta só com uma ponta registada (sem `transferPairId`) entra na conta de destino com o sinal trocado (`accountLegs`).
- `Account.balanceReminderDays`: 7, 14, 30 ou 0 (desligado). Ausente = 7. `balanceSnoozedUntil`: "lembrar amanhã".

## Análise (Módulo 2)
Ecrã `src/ui/AnalysisScreen.tsx`; contas em `src/domain/analysis.ts` (funções puras, com testes). Só lê dados (`listTransactions`) e não grava nada.
- Valores em EUR, sempre a parte do utilizador (`myBase`). Despesas: `−Σ myBase` das despesas (reembolsos abatem). Receitas: `Σ myBase`. Poupança: receitas − despesas (o que foi investido conta como poupança). Investido: `−Σ amountBase` dos investimentos (contribuições − resgates). Transferências não contam.
- Período: barra com Ano · Mês · Datas · Tudo. Ano, Mês e Datas abrem uma janela (`src/ui/PeriodPicker.tsx`: grelha de anos, ◀ ano ▶ com os 12 meses, ou calendário de início e fim); por baixo mostra-se o período escolhido, com setas ◀ ▶ em Ano e Mês (sem passar de hoje). Tudo não tem comparação (`AnalysisPeriod`, `periodBounds`); nunca conta para lá de hoje. Comparação com o período anterior da mesma duração: um período que começa no dia 1 compara com os mesmos meses anteriores até ao mesmo dia (este mês até dia 26 → mês passado até dia 26); os outros comparam com os dias imediatamente antes.
- Os três números grandes (Despesas, Receitas, Poupança) aparecem arredondados (`formatMoney(…, short = true)`: sem cêntimos até 9 999, depois "12,3 mil €"); um toque nos balões mostra o valor exato e outro toque volta ao arredondado.
- Categorias: as subcategorias somam na principal (`expensesByCategory`). Tocar numa categoria abre a lista de transações já filtrada.
- Evolução (`buckets`, `chartRange`, `chartStep`), em SVG feito na app (`src/ui/AnalysisCharts.tsx`, sem bibliotecas): Ano e Tudo em meses, Mês em dias, Datas em dias ou meses (à escolha). Três cartões, um por baixo do outro: barras (despesas, receitas, poupança ou investido, escolhidos no ▾), linhas de receitas, despesas e poupança (em dias acumuladas com `cumulative`; cores para daltonismo e traços diferentes) e património. Arrastar o dedo mostra cada ponto no número grande (e, nas três linhas, na legenda). Os pontos depois de hoje ficam vazios.
- Património (`netWorthSeries`, `src/domain/balance.ts`): começa no **ponto zero**, o primeiro saldo conferido de qualquer conta (antes disso não se calcula, porque o histórico antigo pode estar incompleto). Em cada data, cada conta parte do saldo conferido mais recente até essa data e soma as transações registadas depois dele (`saldo(D) = conferido − Σ já incluídas + Σ até D`); cada nova conferência volta a acertar. Uma conta conferida pela primeira vez depois do ponto zero recua a partir dessa conferência. Os investimentos e as transferências não ligadas feitos a partir de outra conta entram na conta indicada em `counterAccountId` (`accountLegs`), para o dinheiro não desaparecer nem contar duas vezes. Conta a parte do utilizador (`Account.share`) e converte com a taxa mais recente em cache (`eurConverter`). Contas sem saldo conferido (ou sem taxa) ficam fora do total e são indicadas. O 👁️ esconde os valores do cartão (o gráfico fica); a escolha fica guardada no dispositivo (`localStorage` `nw-hidden`).
- Meta de poupança (`src/domain/goal.ts`): uma meta por ano em EUR (`Settings.savingsGoals`, por exemplo `{ "2027": 7000 }`; pode-se definir já a do ano seguinte; a meta única da primeira versão conta como a de 2026, `goalsOf`), ligada e desligada com o interruptor 🎯 (`Settings.savingsGoalOn`). Aparece só com Ano (meta inteira desse ano) ou Mês (1/12 da meta desse ano). O normal (`habits`) é a mediana da poupança e das despesas por categoria principal nos últimos 6 meses completos (pelo menos 3). Previsão (`goalStatus`) = poupado + normal × meses que faltam (sem histórico: proporcional aos dias). Sinal: 🟢 previsão ≥ meta, 🟡 até 10% abaixo, 🔴 mais abaixo; com 🟡/🔴 indica a categoria mais acima do normal nos meses começados. Meta sugerida (`suggestGoal`): o normal × 12 + 5%, às centenas. No gráfico das três linhas aparece a linha da meta (em dias, crescendo até ao fim do mês).
