# Agente Ariba Tradutor na Vercel

Produção em [agente-ariba-tradutor.vercel.app](https://agente-ariba-tradutor.vercel.app/). Projeto Vercel `jean-cruzs-projects/agente-ariba-tradutor`, branch `master`. Painel administrativo em `/adm`.

## Arquitetura e configuração

- [x] Manter `web/` independente do Electron. A Vercel usa `vercel.json` na raiz, publica os arquivos estáticos de `web/` e executa `api/agent.js` e `api/admin.js` no servidor. O comando `npm run build` continua dedicado à interface do desktop.
- [x] Usar `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ARIBA_HISTORY_TOKEN`, `ARIBA_ADMIN_TOKEN`, `ARIBA_ADMIN_PASSWORD` (opcional após definir a senha no primeiro login), `DEEPGRAM_API_KEY` e `GEMINI_API_KEY` exclusivamente no servidor em produção. Não enviar arquivos `.env`, reuniões ou documentos privados para a Vercel.
- [x] Autenticação própria em `public.ariba_accounts` + `public.ariba_settings` (zero uso do Supabase Auth). Senhas com `scrypt` + salt aleatório e sessões por token opaco com hash SHA-256 no banco.
- [x] Administrador `jeanluiz38@gmail.com` criado com `role = 'admin'` e acesso integral ao histórico original (`ariba_user is null`), além de todos os recursos do site e da página `/adm`.
- [x] Novos usuários solicitam cadastro pelo modal do site (`status = 'pending'`) ou são criados diretamente pelo ADM (`status = 'temporary'`). A página `/adm` destaca os pendentes, gera uma senha provisória única para envio externo e exige troca obrigatória no primeiro acesso.
- [x] Contas de usuários comuns têm histórico isolado por RLS via cabeçalho `x-ariba-user` e obedecem aos controles gerais de `ariba_settings` + permissões individuais.
- [x] Oferecer texto e microfone do navegador sem login (quando `public_translator` estiver ativo no ADM). O Deepgram recebe áudio WAV PCM 16 kHz mono segmentado por pausas (`web/audio.js` + `web/pcm.js`).

## Setup único no Supabase e Vercel

1. Rode `node scripts/setup-accounts.cjs` (ou `node scripts/setup-accounts.cjs --password "SuaSenhaInicial"`).
2. Adicione `ARIBA_ADMIN_TOKEN` (e `ARIBA_ADMIN_PASSWORD`, caso não tenha passado `--password`) nas variáveis de ambiente de Production na Vercel.
3. Cole o SQL exibido pelo script no SQL Editor do Supabase e execute uma vez.
4. Após o deploy, entre com `jeanluiz38@gmail.com` em `/` ou `/adm`, defina sua senha definitiva no primeiro acesso e gerencie usuários e controles em `/adm`.

## Validação e operação

- [x] Executar `node --test scripts/web-test.cjs scripts/call-test.cjs` para verificar contas, ADM, isolamento por usuário, permissões, captura WAV e consultor ao vivo com serviços simulados.
- [ ] Conferir em produção `/` e `/adm`, testar novo cadastro pendente -> aprovação com senha provisória -> troca de senha -> isolamento de histórico.
- [ ] Validar microfone e compartilhamento de aba com áudio em Chrome e Edge. Verificar encerramento, exportação e qualidade da tradução. Usar conteúdo de teste com autorização.
- [ ] Monitorar saldo, erros e limites dos provedores. Usar base separada nas prévias. Não copiar os segredos de produção para Preview.
