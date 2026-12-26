# Especificação: tipos de movimento, contas, partilha e transferências

Estado: **aprovada** (com as decisões da secção 9). Complementa a especificação do Módulo 1 e o contrato em `docs/data-model.md`.

## Objetivo

- Distinguir **despesas, receitas, investimentos e transferências**.
- Suportar **várias contas**, criadas e apagadas livremente (sem contas fixas no código).
- Contas **partilhadas** (por exemplo a conta de casal): cada transação conta pela **parte do utilizador** (por defeito, a da conta; editável).
- **Transferências entre contas** que não são contadas como gasto nem receita, e que não contam a dobrar quando as duas contas são importadas.
- Tudo numa **única lista de transações**; cada transação mostra a conta a que pertence.
- Genérico: nada depende do Revolut. O Revolut é só um formato de CSV que a app já conhece.

### Regra de ouro (contar cada euro uma vez)
Transferir 500 € da conta pessoal para a conta partilhada não é gasto. Gasto é quando a conta partilhada paga: 400 € de supermercado a 50% = **200 €** de despesa do utilizador.

## 1. Tipos de movimento

| Tipo | Significado | Sinal | Conta como |
|---|---|---|---|
| `expense` Despesa | Dinheiro gasto | − (reembolso: +) | Gasto |
| `income` Receita | Dinheiro ganho | + | Receita |
| `investment` Investimento (novo) | Dinheiro posto numa corretora (−) ou retirado de lá (+) | ± | Investimento (total próprio) |
| `transfer` Transferência | Dinheiro que muda de conta mas continua do utilizador; câmbios | ± | Nada |

- Investimento e transferência não precisam de categoria.
- Fora de âmbito: valor da carteira, cotações, mais-valias.
- Importação (Excel/CSV genérico): "Investimento", "investment", "invest", "ETF", "poupança"… passam a `investment` automaticamente.

## 2. Contas

`Account { id, name, shortName?, icon, color, currency, share, incomingAs, isInvestment, order, createdAt, updatedAt }`

| Campo | Significado |
|---|---|
| `share` | Parte do utilizador, de 0 a 1. Pessoal = 1; casal = 0,5. Editável |
| `incomingAs` | O que é o dinheiro que entra na conta: `income` (receita), `transfer` (transferência de outra conta) ou `ask` (perguntar sempre na importação) |
| `isInvestment` | Conta de corretora: aparece como destino dos investimentos; normalmente sem transações próprias |

- Criar, editar, reordenar e apagar contas a qualquer momento (Definições → Contas).
- Apagar uma conta com transações: o utilizador escolhe **mover** as transações para outra conta ou **apagá-las** (com confirmação explícita e "Desfazer").
- **A app não cria contas com nomes de bancos.** As contas são só as que o utilizador cria.
- Migração: as transações que já existem ficam **sem conta** (como "sem categoria"); nenhuma conta é criada pela app. Um convite na lista sugere criar a primeira conta, e ao criá-la a app oferece-se para pôr nela as transações sem conta. Também se podem atribuir em lote.
- Os perfis de CSV (por exemplo o do Revolut) são formatos de ficheiro, não contas: um formato pode ser usado em várias contas.
- Transação nova (registo manual): a conta escolhida da última vez fica por defeito (seletor pequeno, como o da moeda). O caso normal continua com 3 toques.

## 3. Partilha ("a minha parte")

- `Transaction.share` (0 a 1). Ao criar ou importar, vem de `Account.share`. Fica guardado na transação: mudar a percentagem da conta **não** altera o histórico (opção para aplicar às transações existentes, com confirmação).
- O montante guardado é o **total** que o banco mostra (`amount`, `amountBase`). É isso que permite detetar duplicados e verificar o saldo.
- **Na lista mostra-se só a parte do utilizador** (`amount × share`), sem etiqueta. Ao abrir a transação aparece o total e a parte (editável: 0%, 50%, 100% ou outra).
- No registo manual numa conta partilhada, o montante escrito é o **total**; por baixo aparece quanto conta para o utilizador.
- Excel exportado: colunas Conta, Montante total, Parte, Montante (parte do utilizador). O Resumo soma a parte do utilizador.
- Contrato com o Módulo 2: valores por utilizador = `amountBase × share`.

## 4. Importação com contas

- Ao importar um ficheiro, escolhe-se a **conta**. A app sugere a última conta usada com aquele formato.
- Sugestão automática opcional: se o CSV tiver saldo, a app compara o saldo da primeira linha com o último saldo conhecido de cada conta e sugere a que encaixa.
- Duplicados procurados **dentro da mesma conta**. Aviso se o ficheiro parecer já ter sido importado noutra conta (conta errada).
- Dinheiro que entra (`amount > 0`, sem tipo explícito) segue `Account.incomingAs`. Com `ask`, cada entrada fica **por decidir** na validação: "Receita, ou transferência de outra conta? De qual?". Dá para responder a várias de uma vez; a app sugere a última resposta dada para o mesmo remetente (aprendizagem).
- O resto do fluxo (validação, aprendizagem, regras de descrição) mantém-se. Regras e categorias são comuns a todas as contas.

## 5. Transferências entre contas e investimentos

- `Transaction.counterAccountId?`: a outra conta (destino de uma saída, ou origem de uma entrada). Para investimentos: a corretora.
- `Transaction.transferPairId?`: liga as duas pontas de uma transferência quando as duas contas são importadas (por exemplo −500 na pessoal e +500 na partilhada).
- Emparelhamento sugerido: montantes opostos, contas diferentes, datas a ±2 dias, tipo transferência ou ainda por classificar. O utilizador confirma, e as duas pontas ficam `transfer`.
- Registo manual: tipo Transferência ou Investimento mostra "Para a conta…" (opcional).

## 6. Lista de transações

- Uma lista única. Cada linha mostra o ícone ou nome da conta quando há mais de uma conta.
- Filtros: pesquisa, categoria, tipo e **conta**.
- Montante mostrado = parte do utilizador.

## 7. Alterações ao modelo de dados (esquema v5; hoje v7, ver `docs/data-model.md`)

- Nova tabela `accounts`.
- `Transaction`: `accountId` (null = sem conta), `share` (0 a 1), `type` aceita `'investment'`, `counterAccountId?`, `transferPairId?`.
- `ImportBatch`, `ImportDraft`: `accountId`.
- `ImportProfile`: `lastAccountId?` (sugestão de conta).
- `Settings`: `lastManualAccountId?`.
- Backup: inclui `accounts`; backups antigos são migrados sem contas (as transações ficam sem conta, como na migração da base).
- `docs/data-model.md` é atualizado em cada fase.

## 8. Fases

| Fase | Conteúdo | Pronto quando |
|---|---|---|
| A ✅ | Tipo Investimento (formulário, lista, filtro, importação, Excel) e ver e mudar o tipo de cada transação | Um investimento registado ou importado não conta como despesa nem como receita |
| B ✅ | Contas: criar, editar e apagar, conta em cada transação, conta no registo manual e na importação, filtro por conta, duplicados por conta | É possível importar o CSV da conta pessoal e o da partilhada para contas diferentes sem duplicados cruzados |
| C ✅ | Partilha: `share` por conta e por transação, lista mostra a parte, entradas da conta partilhada como transferências | Importar a conta partilhada mostra 50% de cada despesa; as contribuições não contam |
| D ✅ | Transferências: conta de destino, emparelhar as duas pontas, corretora nos investimentos | Uma transferência pessoal → partilhada importada nas duas contas conta uma vez e fica ligada |

Cada fase termina com testes a passar, migração e backup compatíveis, e publicação.

## 9. Decisões tomadas

- Arquivar contas (esconder sem apagar) ficou de fora: não foi implementado. Para deixar de usar uma conta, apaga-se e as transações vão para outra conta.
- Contas livres (sem contas fixas no código); nada específico do Revolut fora do perfil de CSV.
- Investimento é um tipo próprio, não uma transferência.
- Guarda-se o total e a parte; mostra-se a parte.
- Na conta partilhada, cada entrada é perguntada (`incomingAs = ask`).
- No registo manual numa conta partilhada escreve-se o total.
- Transferências pessoal → partilhada: na primeira vez o utilizador marca-as como transferência e a app aprende; na Fase D passam a ser reconhecidas pela ponta oposta.
- Mudar a percentagem de uma conta não altera o histórico sem confirmação.
- Sem acertos "quem deve a quem".
- A parte só se aplica a despesas e receitas: uma transferência (por exemplo, uma contribuição para a conta partilhada) conta pelo montante inteiro.
- Mudar uma transação de conta dá-lhe a parte da conta nova.
