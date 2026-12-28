---
id: assistant-ask-about-an-image
name: Perguntar sobre uma imagem
persona: common-user
entry: "/web/s/e2e-ws/e2e-proj"
preconditions:
  - Engine com `assistant_images` ligado, um provedor que lê imagens e o campo `images` em `GET /api/v1/assistant/status`. Sem esse campo, nem o botão aparece e colar uma imagem não faz nada.
  - Na suíte (`e2e-fixtures/assistant-dock.e2e.ts`), as imagens são desenhadas pelo teste e a resposta é simulada; o corpo do pedido é conferido.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-images.tsx", "src/lib/assistant-images.ts"]
surfaces:
  - screen:/s/:workspace/:project
---

## User goal
Mostrar uma captura de tela ou uma foto ao assistente e perguntar sobre ela.

## Steps (each step is a UI ACTION + the expected result)
1. (campo do assistente) **cola uma captura (Ctrl/Cmd+V)** → a miniatura aparece acima do texto, dentro do campo; nada é enviado.
2. **Cola células de uma planilha ou um trecho de página** → entra só o texto, como sempre.
3. **Clica em "Adicionar imagem"**, ao lado do microfone e do "@" → abre o seletor do sistema; no celular, a galeria ou a câmera.
4. **Arrasta arquivos até o campo** → o campo ganha o contorno de foco e as imagens entram ao soltar.
5. **Tenta enviar com uma imagem ainda em preparo** → o botão fica desabilitado e uma linha diz por quê.
6. **Anexa um arquivo de outro tipo, um corrompido, uma quinta imagem ou uma que não cabe** → uma linha explica; o texto e as outras imagens ficam.
7. **Remove uma miniatura** com mouse, toque ou teclado → ela sai, e o foco vai para a próxima ou para o campo.
8. **Envia**, com ou sem texto → a pergunta mostra as miniaturas; sem texto, leva "Descreva a imagem." no idioma da pessoa.
9. **Clica numa miniatura enviada** → a imagem abre grande num diálogo; Esc fecha só o diálogo e devolve o foco.
10. **Edita a pergunta** → as imagens dela vêm junto, e o campo aceita outras pelos mesmos três caminhos.
11. **Refaz a resposta ou troca de versão** → refazer reenvia as imagens; cada versão mostra as suas.
12. **Limpa a conversa, sai ou troca de pessoa** → todas as imagens somem da página, também as que ainda não foram enviadas.

## Expected result
A imagem sai reduzida ao tamanho que o servidor aceita, em pé e sem EXIF,
localização ou nome do arquivo. As imagens das perguntas anteriores vão junto
enquanto couberem no limite do pedido, da mais nova para a mais antiga; as que não
couberem continuam na conversa. Nada é gravado no navegador.
