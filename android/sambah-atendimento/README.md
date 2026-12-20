# SamBah Android 1.1 — atendimento no celular

Aplicativo nativo, conectado à mesma Central de Conversas do SamBah.
O número permanece na API oficial já configurada no servidor.

- Lista de conversas abertas e histórico em **Todas**, com busca por nome ou telefone.
- Abrir uma conversa não a remove da lista.
- Histórico aberto atualizado a cada 10 segundos enquanto o app está visível.
- Rascunhos separados por usuário e conversa, preservados ao voltar ou girar a tela.
- Respostas com confirmação do servidor. `duplicate` sozinho não significa envio bem-sucedido.
- Uma tentativa sem confirmação mantém o mesmo `manualSendId` ao consultar/repetir,
  inclusive após recriar o processo. Não há reenvio automático de respostas.
- Quando uma tentativa continua sem confirmação, preparar outro envio exige
  decisão explícita, com aviso de possível repetição. Rejeições definitivas são
  diferenciadas de timeout e não são anunciadas como sucesso.
- Conclusão com confirmação, controle de versão e possibilidade de reabrir.
- Notificações nativas para mensagens não lidas, com estado de conexão visível.
- Sessão expirada interrompe o monitoramento e solicita novo login.
- Compatibilidade de teclado e margens com Android 15.

## Monitoramento

O serviço `remoteMessaging` mantém a continuidade do atendimento entre computador
SamBah e celular. Esse é o caso de uso descrito pelo Android para mensagens remotas:
<https://developer.android.com/develop/background-work/services/fgs/service-types#remote-messaging>

O serviço inicia ao entrar/abrir o aplicativo e tenta retornar após reiniciar o
aparelho ou atualizar o pacote. A notificação permanente informa quando a conexão
não pode ser atualizada. Permissões de notificação, restrições de bateria impostas
pelo fabricante, ausência de rede e o comando **Forçar parada** podem impedir os
alertas. Não se promete recebimento instantâneo durante Doze ou após forçar parada.

Não usa Chrome, WebView, Web Push nem Firebase. Preferências locais guardam apenas
sessão, rascunhos, IDs de tentativas e deduplicação de notificações; o servidor
continua sendo a fonte oficial das conversas.

## Servidor

Endereço: `https://api.insanofoodtruck.com.br`.
Usa autenticação e rotas existentes: `/api/auth/login`, `/api/auth/logout`,
`/api/conversas`, detalhes, `/responder`, `/read`, `/resolve` e `/reopen`.
Não altera o webhook Meta, os dados em produção ou o número do WhatsApp.

O envio continua sujeito às regras da API oficial, incluindo a janela de
atendimento. Nesta versão o app envia texto; mensagens recebidas sem texto são
identificadas, mas reprodução/download de mídias não foi implementada.

## Verificação e compilação

Com Java 17, Gradle 8.9 e Android SDK 35:

```bash
gradle :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleRelease
```

Os testes cobrem busca/histórico, confirmação de envio, persistência da tentativa,
HTTP real com servidor local, sessão/cookies, redirecionamento e abertura/recriação
da Activity em ambiente Robolectric Android 15. Isso não substitui teste no aparelho.

A release sai sem assinatura. A chave de distribuição deve permanecer privada,
fora deste repositório; nunca adicionar keystore ou senha ao Git.

## Aprovação no aparelho

1. Instalar com assinatura compatível ou fazer a transição de instalação acordada.
2. Entrar com o mesmo usuário do SamBah e autorizar notificações.
3. Receber mensagem real, abrir e responder, verificando o recebimento pelo cliente.
4. Confirmar atualização da conversa, retorno à lista e rascunho ao girar a tela.
5. Testar perda/retorno de internet, tela apagada e encerramento da sessão.

Não declarar homologação no celular apenas por compilar ou passar em testes.
