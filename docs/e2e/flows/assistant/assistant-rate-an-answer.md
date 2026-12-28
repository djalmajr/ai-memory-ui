---
id: assistant-rate-an-answer
name: Dizer se a resposta do assistente foi boa ou ruim
persona: common-user
entry: "/web/my-sessions"
preconditions:
  - Engine real no ar pelo harness com o binário local, os casos ligados e as avaliações também (`feedback_minutes` diferente de 0, o padrão). O `done` do turno precisa trazer `turn_id`.
  - Na suíte, o texto da resposta é do stub do harness. O voto, o caso, a contagem e a recusa são do engine.
  - Para o passo do administrador, o root e pelo menos um voto ruim no dia.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-feedback.tsx", "src/lib/assistant-feedback.ts"]
surfaces:
  - screen:/my-sessions
---

## User goal
Avisar, com um clique, que uma resposta foi boa ou ruim e, se quiser, o que faltou.

## Steps (each step is a UI ACTION + the expected result)
1. **Pergunta algo, e a resposta chega** → embaixo dela, logo depois de Copiar, "Boa resposta" e "Resposta ruim", nenhum marcado. O horário continua por último.
2. **Clica em "Boa resposta"** → o botão fica marcado na hora. Clicar de novo não muda nada.
3. **Para em "Resposta ruim"** → a dica diz que marcar como ruim guarda a pergunta e a resposta por tempo limitado. O leitor de tela ouve o mesmo como descrição do botão; numa tela de toque, a frase fica embaixo das ações. **Clica** → a marca passa para ele e, depois de gravar, abre embaixo das ações "O que faltou? (opcional)", com a linha que diz que o comentário também fica guardado e que os administradores podem ler. As outras ações não saem do lugar.
4. **Escreve e aperta Enter (ou Enviar)** → o campo dá lugar a "Comentário enviado.". Se o envio falha, o texto continua no campo, com o motivo, dito de novo a cada falha. O foco que estava no campo volta ao botão.
5. **Aperta Esc ou clica em Fechar, em vez de enviar** → só o campo fecha, também no celular, e o foco volta ao botão.
6. **Edita a pergunta e troca de versão** → cada resposta mostra o voto dela, e o texto não enviado espera na versão em que foi escrito.
7. **Abre "Casos do assistente"** → o caso com a etiqueta "Resposta ruim"; dentro dele, "O que faltou, segundo quem perguntou", também em "Copiar caso". O administrador lê quantas foram boas e ruins hoje e nos últimos 30 dias.
8. **Volta a "Boa resposta" no painel** → o caso que só existia pelo voto ruim é apagado.
9. **Avalia uma resposta que o servidor já esqueceu** (depois de 60 minutos ou de outras 20) → "Não dá mais para avaliar esta resposta.", e os dois botões saem sem mover os vizinhos.
10. **Recarrega a página** → a conversa e os votos somem da tela, como sempre; o que foi gravado fica no servidor.

## Expected result
A marca na tela é a que o servidor guardou: numa falha ela volta ao que era, e dois cliques seguidos terminam
no último. Se a resposta do servidor se perde, ou vem 503, a frase diz que não foi possível confirmar, e clicar
em qualquer um dos dois botões envia de novo. Nada do que chega depois de Limpar, ou de outra pessoa entrar, marca a conversa nova. Sem `turn_id`
(servidor antigo, recurso desligado, resposta com erro ou interrompida) não há botões nem lugar vazio.
