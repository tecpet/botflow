# Fluxos do Chatbot V2 (dev e homolog)

Os 19 fluxos do Chatbot V2 ficam versionados aqui, exportados do ambiente **local**. Quando
`flows/**` muda nas branches `dev` ou `homolog`, o workflow
[`sync-botflow-flows.yml`](../.github/workflows/sync-botflow-flows.yml) sobe os fluxos para o builder
daquele ambiente e publica. **Produção nunca recebe fluxos por aqui.** O workflow só roda em `dev` e
`homolog`, e o script só aceita builders `*.tecpet.dev`.

```
flows/
  environments.json      # nome de cada fluxo + ids de cada ambiente (dev, homolog)
  chatbot-v2/<fluxo>.json  # o fluxo, sem nada que muda de um ambiente para outro
  scripts/export.ts      # local → chatbot-v2/*.json
  scripts/sync.ts        # chatbot-v2/*.json → builder de dev ou homolog
```

## O que muda de um ambiente para outro

Na exportação, o que é próprio de um ambiente vira marcador. Na sincronização, o marcador vira o id
daquele ambiente, que vem do `environments.json`:

| No fluxo | No JSON do repo | Na sincronização |
|---|---|---|
| link fixo para outro fluxo (`typebotId`) | `"$flow:<fluxo>"` | `environments.<env>.typebots.<fluxo>` |
| credencial do bloco (`credentialsId`) | `"$credentials:<tipo do bloco>"` | `environments.<env>.credentials.<tipo>` |
| link pelo `Fluxo.Id` (`fluxByVariable`) | igual | não muda: resolve pelo `publicId`, que é mantido |
| `id`, `publicId`, workspace, pasta, tema | não exportados | ficam como estão no destino |
| settings `security`, `whatsApp`, `publicShare`, `metadata` | não exportados | ficam como estão no destino |

A sincronização **atualiza o typebot que já existe** no ambiente (mesmo `id` e mesmo `publicId`).
Ela não usa o import do builder, que cria outro typebot e tira as credenciais. Os ids de grupo e de
bloco vão junto com o JSON, então os links que apontam para um grupo continuam certos.

## Atualizar os fluxos (no local)

1. Publique no builder local o que vai subir. A exportação pega a versão **publicada**.
2. Na raiz do `botflow`, com o banco local no ar (o `.env` já tem o `DATABASE_URL`):
   ```bash
   bun flows:export                 # todos
   bun flows:export --only clinica  # só alguns (separados por vírgula)
   bun flows:export --draft ia      # rascunho em vez da versão publicada
   ```
   O script avisa:
   - rascunho com alteração não publicada;
   - `localhost` dentro do fluxo;
   - opção de bloco que o código do checkout não conhece. Ela sai do JSON, como o builder faria ao
     salvar.
3. Abra o PR para `dev` ou `homolog` com os JSONs. No merge, o workflow sobe os fluxos.

O código do bloco tem que chegar ao ambiente **antes ou junto** com o fluxo. Um builder sem a ação
descarta as opções dela, e um viewer sem a ação não consegue rodar o fluxo publicado. O `sync.ts`
recusa fluxo com ação que não existe no código da branch, e o workflow espera o deploy do builder e
do viewer do mesmo commit antes de subir.

## O que acontece no merge

O workflow:

1. confere os arquivos (`bun flows:sync --env <env> --check`: ids do ambiente, marcadores e ações
   do bloco);
2. espera o builder e o viewer do ambiente estarem com a imagem do commit (ou uma mais nova). Os
   workflows de deploy (`deploy-*-dev-aws.yml` na `dev`, `build-push-ecr-*.yml` na `homolog`) rodam
   no mesmo push; se um deles falhar, este espera até 1h e falha (ver TP-6319);
3. roda `bun flows:sync --env <env>`, que:
   - lê todos os fluxos antes de gravar e recusa se algum id aponta para um fluxo de outro nome ou de
     outro workspace;
   - atualiza o rascunho só do que mudou (`PATCH /api/v1/typebots/{id}`) e só depois publica
     (`POST /api/v1/typebots/{id}/publish`). Se um rascunho falhar, nada é publicado;
   - avisa se o builder gravou diferente do repo (opção de bloco descartada).

Pontos de atenção:

- **Edição direta no builder de dev ou homolog se perde.** Na próxima sincronização o fluxo volta a
  ser o do repo.
- **Builder e viewer desligados fora do horário.** O KEDA deixa os dois com 0 réplicas fora de
  8h–20h, seg a sex. Fora desse horário o workflow falha com esse aviso; rode de novo (Re-run jobs) em horário
  comercial.
- O `workflow_dispatch` só aparece no GitHub quando o arquivo está na branch padrão (`main`, que é o
  espelho do Typebot). Para rodar à mão, use Re-run jobs ou o script local abaixo.

## Rodar a sincronização local

Com um token de API do builder do ambiente (Configurações da conta → API tokens; o usuário precisa
ser membro do workspace dos fluxos):

```bash
BOTFLOW_API_TOKEN=... bun flows:sync --env homolog --dry-run   # mostra o plano, não grava
BOTFLOW_API_TOKEN=... bun flows:sync --env homolog
BOTFLOW_API_TOKEN=... bun flows:sync --env dev --only menu-inicial,ia
bun flows:sync --env homolog --check                           # só confere os arquivos
```

Localmente, a checagem de ações usa o código do seu checkout, que pode estar à frente do que está
no ambiente. Prefira o workflow.

## Configuração (uma vez por ambiente)

1. Criar um token de API no builder do ambiente e guardar como secret do repositório:
   `BOTFLOW_FLOWS_TOKEN_DEV` e `BOTFLOW_FLOWS_TOKEN_HOMOLOG`.
2. Achar os ids dos fluxos e das credenciais pelo nome:
   ```bash
   BOTFLOW_API_TOKEN=... bun flows:sync --env homolog --discover           # mostra
   BOTFLOW_API_TOKEN=... bun flows:sync --env homolog --discover --write   # grava no environments.json
   ```
   Fluxo que não existe no ambiente: crie no builder (vazio, com o mesmo nome) e rode de novo. A
   credencial de cada tipo de bloco é a mais usada nos fluxos que já estão lá.
3. Conferir o diff do `environments.json` e commitar.

## Fluxo novo

Acrescente `"<chave>": "<nome exato do fluxo>"` em `flows` no `environments.json`, crie o fluxo
(vazio) no builder de dev e de homolog, rode o `--discover --write` dos dois e exporte.
