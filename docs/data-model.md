# Modelo de dados

Contrato entre o Módulo 1 (Registo) e o Módulo 2 (Análise). Fonte de verdade em código: `src/data/types.ts`.
Esquema atual: **versão 1** (`SCHEMA_VERSION`).

## Regras de estabilidade
- Alterar um campo ou tabela exige: nova `this.version(n)` em `src/data/db.ts` (nunca editar versões antigas), função `upgrade`, atualizar `SCHEMA_VERSION`, atualizar este documento e adicionar teste de migração.
- O Módulo 2 lê **apenas** através de `src/data/repository.ts` (por exemplo `listTransactions`).

## Convenções
- Datas: `YYYY-MM-DD` (data local da transação). Datas/horas de sistema: ISO 8601 UTC.
- `amount`: moeda original. **Negativo = despesa**, positivo = entrada ou reembolso. `amountBase` segue o mesmo sinal, em EUR.
- Ids: UUID v4 (`crypto.randomUUID()`).

## Tabelas (IndexedDB, via Dexie)

### Transaction (`transactions`)
Índices: `id, date, categoryId, type, importHash, importBatchId, source, fxPending`

| Campo | Tipo | Notas |
|---|---|---|
| id | string | UUID |
| date | string | `YYYY-MM-DD`. No CSV Revolut é a data de `Started Date` |
| amount | number | Moeda original, com sinal |
| currency | string | ISO 4217 |
| amountBase | number | EUR |
| fxRate, fxRateDate | number, string | Taxa usada (1 EUR = x moeda) e a sua data |
| fxPending | boolean | `true` se a taxa foi estimada offline |
| type | `expense` \| `income` \| `transfer` | |
| categoryId | string \| null | |
| description | string | Texto original (CSV) ou escrito/ditado |
| merchant | string \| null | Comerciante normalizado |
| source | `manual` \| `csv` | |
| importBatchId, importHash | string \| null | Só para CSV |
| classification | objeto \| null | `{ confidence, level, reason, userCorrected }` |
| createdAt, updatedAt | string | ISO datetime |

### Category (`categories`)
`{ id, name, icon (emoji), color (#rrggbb), order, createdAt, updatedAt }`. Nomes únicos sem distinguir maiúsculas (imposto pelo repositório).

### CategoryRule (`rules`)
`{ id, merchant (único), categoryId, type, confirmations, corrections, lastUsedAt, updatedAt }`

### ImportProfile (`profiles`)
`{ id, name, headerSignature, delimiter, encoding, dateFormat, decimalSep, columnMap, options, updatedAt }`

### ImportBatch (`batches`)
`{ id, fileName, profileId, importedAt, counts{ total, imported, duplicates, ignored, errors } }`

### FxRate (`fxRates`)
Chave `date`. `{ date, base: "EUR", rates: { HUF: 392.1, ... } }`

### Settings (`settings`)
Registo único com `id: "main"`. `{ language: "pt-PT"|"en", baseCurrency: "EUR", schemaVersion, lastBackupAt, backupReminderEnabled, onboardingDone }`

## Repositório (`src/data/repository.ts`)
- `listTransactions({ from?, to?, categoryIds?, type? })`: mais recentes primeiro. `categoryIds` aceita `null` para "sem categoria".
- `addTransaction`, `updateTransaction`, `deleteTransaction`, `restoreTransaction`, `getTransaction`.
- `listCategories`, `createCategory`, `updateCategory`, `reorderCategories`, `deleteCategory(id, moveToId|null)`, `categoryUsageCounts`.
- `listRules`, `getSettings`, `updateSettings`.

## Formato do backup (a implementar na tarefa 13)
`expense-tracker-backup-AAAA-MM-DD.zip` contém:
- `backup.json`: `{ transactions[], categories[], rules[], profiles[], batches[], fxRates[], settings }`
- `manifest.json`: `{ appName, schemaVersion, exportedAt, counts{ <tabela>: n }, checksum (SHA-256 hex do backup.json) }`
