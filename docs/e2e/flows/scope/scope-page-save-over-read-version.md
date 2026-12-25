---
id: scope-page-save-over-read-version
name: Salvar só por cima da versão que o editor abriu
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/prazo.md`, apagado no fim.
---

## User goal
Editar uma página sem apagar o que outra pessoa, outra aba ou um salvamento anterior gravou.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre a mesma página no editor em duas abas e escreve um texto em cada uma.**
2. (primeira aba) **clica em "Salvar"** → a tela passa para a página, com o texto.
3. (segunda aba) **clica em "Salvar"** → nada é salvo; o editor diz "Esta página mudou desde que você a abriu. Seu texto continua aqui." e mantém o texto.
4. (segunda aba) **clica em "Abrir a página atual em outra aba"** → a versão da primeira aba abre em outra aba, e o texto da segunda continua no editor.
5. (segunda aba) **clica em "Cancelar" e depois em "Editar"** → o editor abre com a versão atual, e "Salvar" grava.
6. **Clica em "Salvar" e, antes da resposta, vai a outra tela** (link, Voltar do navegador, paleta de comandos, cartão ou menção do assistente, "Cancelar") → o botão mostra que está gravando, e a tela só troca quando o texto está salvo. O Voltar abre o editor com o texto salvo.
7. **Repete o passo 6 com a página mudada por outra pessoa** → a tela não troca; o editor continua com o texto e o aviso do passo 3. Outra tentativa de sair funciona.
8. **Cria uma página com o caminho de uma que já existe** → "Já existe uma página neste caminho. Nada foi salvo"; com outro caminho, a página é criada.

## Expected result
Uma gravação só acontece por cima da versão que o editor leu ou gravou. Nos outros casos nada
muda no servidor e o texto fica na tela, também para quem já estava saindo.

A gravação desiste depois de 15 s com "O servidor não respondeu. Seu texto continua aqui.", e
a pessoa fica no editor. Fechar a aba ou recarregar durante a gravação mostra o aviso padrão do
navegador. Sair da conta não espera.

## Known limits
- Não há botão para sobrescrever: a pessoa abre a versão atual em outra aba e junta os textos.
- Se a gravação é feita e a resposta se perde, o próximo "Salvar" também diz que a página mudou.
- Apertar Voltar duas vezes durante uma gravação que termina recusada: o editor e o texto ficam, mas no Chromium e no Firefox a barra mostra o endereço do leitor, e o próximo Voltar pula uma tela. O Avançar e o salto de várias páginas voltam certo.
- Voltar ao editor antes de a releitura responder abre o texto de antes do salvamento. O próximo "Salvar" é recusado e nada se apaga.
