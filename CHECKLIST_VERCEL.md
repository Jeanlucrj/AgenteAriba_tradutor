# Agente Ariba Tradutor na Vercel

Produção em [agente-ariba-tradutor.vercel.app](https://agente-ariba-tradutor.vercel.app/). Projeto Vercel `jean-cruzs-projects/agente-ariba-tradutor`, branch `master`.

## Arquitetura e configuração

- [x] Manter `web/` independente do Electron. A Vercel usa `vercel.json` na raiz, publica os arquivos estáticos de `web/` e executa `api/agent.js` no servidor. O comando `npm run build` continua dedicado à interface do desktop.
- [x] Usar `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ARIBA_HISTORY_TOKEN`, `DEEPGRAM_API_KEY` e `ARIBA_OWNER_EMAIL` exclusivamente no servidor em produção. Não enviar arquivos .env, reuniões ou documentos privados para a Vercel.
- [x] Permitir retorno de login por link do Supabase para a URL exata da produção com barra final. O endereço em `api/agent.js` deve coincidir com o autorizado no painel.
- [x] Proteger o banco com RLS e o hash SHA-256 do token local. A chave pública sozinha não permite consultar o histórico. A instalação desktop e a API usam a mesma credencial privada. Não executar o script de criação sobre o banco existente.
- [x] Restringir o histórico e a transcrição via Deepgram a um único e-mail confirmado. O token dá acesso ao histórico completo. Para vários titulares, migrar para RLS por proprietário antes de ampliar o acesso.
- [x] Oferecer texto e microfone do navegador sem login. A tradução usa o serviço gratuito do Google, sujeito a limites. A fonte Deepgram usa blocos WebM de aproximadamente 5,5 segundos, com possível atraso e cortes entre falas.
- [x] Oferecer o Consultor Ariba na web com sugestões locais bilíngues por tema. O botão opcional para enviar o trecho selecionado ao Gemini exige sessão do titular e `GEMINI_API_KEY` no servidor. A sobreposição sobre outras janelas continua no desktop.

## Validação e operação

- [x] Executar `node --test scripts/web-test.cjs` para verificar os controles de acesso e o contrato do histórico com serviços simulados.
- [x] Conferir a página e traduzir uma frase de exemplo em produção. A API deve responder 401 a um POST de histórico sem sessão.
- [x] Testar o link de acesso com o titular e confirmar a consulta das 50 reuniões.
- [ ] Confirmar a gravação de uma sessão de teste com o titular.
- [ ] Validar microfone e compartilhamento de aba com áudio em Chrome e Edge. Verificar encerramento, exportação e qualidade da tradução. Usar conteúdo de teste com autorização.
- [ ] Monitorar saldo, erros e limites dos provedores. Usar base separada nas prévias. Não copiar os segredos de produção para Preview.
- [ ] Em caso de regressão, restaurar um deploy web funcional na Vercel e manter as políticas restritivas do banco.

[Login por e-mail](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Captura de áudio](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia) · [Deepgram](https://developers.deepgram.com/reference/speech-to-text/listen-pre-recorded)
