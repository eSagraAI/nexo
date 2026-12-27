# Nexo

[Español](README.md) · [English](README.en.md) · **Português** · [简体中文](README.zh-CN.md)

> Conversas que movem as coisas.

**Nexo** é uma alternativa open source ao Slack, pensada para rodar no seu próprio computador ou servidor, sem depender de serviços pagos. Reúne mensagens, fóruns, threads, arquivos, busca, notas, listas, chamadas, automações e agentes como membros em uma interface própria, rápida e tranquila.

A ideia é simples: as conversas e o contexto da sua equipe deveriam viver em um lugar que você consiga entender, executar e controlar. O Nexo guarda tudo em SQLite e em uma pasta local de arquivos, é servido a partir de um único processo e não precisa de serviços externos obrigatórios.

**Estado:** alpha local `0.3.0`. Licença [AGPL-3.0-only](LICENSE). Instala-se no Windows com um instalador próprio ou roda a partir do código com Node.js 24 e pnpm 11.

## Novidades na 0.3.0

- **Atualizações automáticas assinadas:** o app de desktop verifica ao iniciar e a cada 4 horas, mostra versão, notas, tamanho e progresso, instala em silêncio com a assinatura do updater do Tauri 2 e reinicia sem tocar nos seus dados. Guia em [docs/UPDATES.md](docs/UPDATES.md).
- **Visualizador de arquivos próprio:** imagens com zoom, PDFs com páginas e teclado, vídeo e áudio com controles e velocidade, e texto, Markdown e CSV pequenos (até 256 KB), sem sair do app. Guia em [docs/FILES.md](docs/FILES.md).
- **Temas e aparência:** quatro temas (Papel, Noche, Alto contraste e Nexo), quatro acentos, densidade confortável ou compacta, tamanho da letra e seguir o sistema, salvo por pessoa.
- **Mensagens diretas em grupo:** até 20 membros, com nome e cor próprios, adicionar, remover e sair.
- **Rascunhos automáticos:** salvos sozinhos por pessoa em cada canal, DM ou thread.

Notas completas da versão: [docs/releases/0.3.0.md](docs/releases/0.3.0.md). Se você vem da 0.2.1, instale a 0.3.0 uma vez manualmente: a 0.2.1 não incluía o updater e, a partir da 0.3.0, as próximas versões chegam sozinhas.

## Capturas de tela

![Busca global no Nexo](docs/screenshots/busqueda-escritorio.png)

<p>
  <img src="docs/screenshots/llamadas-escritorio.png" alt="Chamada de voz e vídeo com compartilhamento de tela" width="49%">
  <img src="docs/screenshots/notificaciones-escritorio.png" alt="Central de notificações com menções e palavras-chave" width="49%">
</p>
<p>
  <img src="docs/screenshots/notas-panel-escritorio.png" alt="Nota colaborativa aberta ao lado do chat" width="49%">
  <img src="docs/screenshots/automatizaciones-escritorio.png" alt="Painel de automações com regras e histórico" width="49%">
</p>

Há mais capturas em [docs/screenshots](docs/screenshots), incluindo dos quatro temas (Papel, Noche, Alto contraste e Nexo), do seletor de aparência, de celular, da passada de polimento 0.2.1 e das notificações finas e não perturbe.

## O que inclui

- **Mensagens:** canais públicos e privados, mensagens diretas 1:1 e em grupo (em **Nova mensagem → Grupo**, com 2 ou mais pessoas e até 20 membros, nome gerado ou próprio, cor, adicionar/remover membros e sair do grupo), threads, menções, reações, edição, exclusão, anexos de até 10 MB, mensagens fixadas, salvos privados com etiqueta e nota, rascunhos salvos automaticamente por pessoa e conversa (canal, DM ou thread) com indicador **Rascunho** na lista, e links permanentes para mensagens (`/m/:id`) que saltam para o canal e para a mensagem.
- **Modelos de espaço e canal:** ao criar um espaço ou um canal, escolha um modelo pronto (Projeto de software, Equipe pequena, Comunidade open source, Com agentes; ou Anúncios, Projeto, Suporte, Voz e chamada, Agentes) com canais, descrições, cores, permissões, fixados de boas-vindas, guia e notas ou listas iniciais; **Começar em branco** continua disponível. Biblioteca e editor próprios para ver, duplicar, criar, editar e excluir modelos do espaço (apenas administradores) ou pessoais (cada pessoa), com prévia e aviso claro quando um nome já existe e é omitido. Guia em [docs/TEMPLATES.md](docs/TEMPLATES.md).
- **Prévias de arquivos:** visualizador próprio sem sair do app para imagens (zoom, ajustar e baixar), PDFs (páginas, zoom e navegação por teclado), vídeo e áudio (controles, tempo e velocidade) e texto, Markdown e CSV pequenos (até 256 KB); miniaturas preguiçosas de imagens e PDFs no chat, aviso claro para tipos não suportados ou grandes demais, permissões de canal, intervalos HTTP, download e abrir em nova aba. Guia breve em [docs/FILES.md](docs/FILES.md).
- **Fóruns:** canais do tipo fórum com tópicos, etiquetas, filtros, respostas, citações, solução aceita, resposta fixada, assinaturas, moderação e auditoria própria.
- **Busca global:** índice FTS5 do SQLite em mensagens, tópicos, notas, listas e pessoas, com filtros por tipo, canal, pessoa e data, resultados agrupados e destaque. Respeita as permissões de cada canal.
- **Notas tipo Canvas:** notas por canal, tópico de fórum ou DM, documento por blocos (títulos, parágrafos, listas, caixas de seleção, código, citações, links, tabelas e imagens por URL), edição concorrente por bloco, presença e histórico de versões.
- **Listas:** tabelas por canal com colunas configuráveis (texto, pessoa, data, status, etiqueta), modelos, filtros, ordenação, comentários e prazo.
- **Agendadas e lembretes:** envio de mensagens em um horário específico e lembretes sobre mensagens, com painel próprio e cancelamento.
- **Chamadas de voz e vídeo:** áudio, câmera e compartilhamento de tela em canais e DMs para até 6 pessoas com WebRTC em malha, sem serviços pagos. Para chamadas entre redes, usam-se candidatos ICE do Tailscale ou coturn.
- **Notificações:** nível por canal e por espaço (tudo, apenas menções e palavras-chave, ou nada) pelo menu do canal, menu do espaço e Ajustes; palavras-chave sem distinguir acentos; `@aquí` e `@canal`; Não perturbe por pessoa com 30 min, 1 hora, até amanhã (08:00 locais) ou horários, dias da semana e fuso horário; uma única notificação agrupada por conversa com clique na mensagem e marcar como lida; contadores por canal e espaço, ponto de menções e selo do ícone; sons próprios por tipo com silêncio total; agentes silenciados; central de notificações, resumo ao reconectar e avisos nativos do navegador ou do Windows.
- **Agentes ACP como membros:** um agente tem usuário, avatar, selo de agente e permissões por canal; lê o histórico recente, responde em streaming, pede aprovações humanas e pode ser interrompido. Inclui ponte WebSocket ↔ stdio, agente de demonstração local e presets para Claude Code e Codex. Os limites de turnos, tokens e custo, o modo de teste, as políticas de aprovação, a defesa contra instruções maliciosas e a auditoria vivem no servidor.
- **Automações:** regras por espaço com gatilhos de mensagem, fórum, lista e horário; ações encadeadas para enviar mensagens, criar linhas, abrir tópicos, avisar pessoas e mencionar agentes; prévia, histórico, limite por minuto, anti-loop, permissões de administrador e auditoria.
- **Funções e permissões por canal:** funções próprias com nome, cor e oito permissões (canais, membros, expulsar, convites, agentes, moderar, auditoria e chamadas), várias funções por pessoa, permissões por canal para escrever, reagir, abrir tópicos, convidar e gerenciar com herança e substituição, canais privados por pessoas e funções, painel «quem pode fazer o quê» com cartões e modal de permissões do canal; tudo verificado no servidor.
- **Administração do espaço:** ajustes, membros, funções, convites gerenciados com validade e limite de usos, canais, emojis personalizados, perfil com avatar e status, favoritos e auditoria de ações administrativas.
- **Backups, exportação e importação:** backups automáticos e manuais a quente do SQLite e de `uploads/`, restauração validada com backup prévio, exportação ZIP portátil do espaço sem segredos e importação do Slack (ZIP padrão) ou do Discord (DiscordChatExporter).
- **Acesso remoto:** Cloudflare Tunnel e Tailscale Serve/Funnel com proxies confiáveis, cookies `Secure`, URL pública, CORS restrito e verificação de origem no WebSocket.
- **Desktop Windows:** app Tauri 2 com servidor e Node.js incluídos, dados em `%LOCALAPPDATA%\NexoData`, bandeja do sistema, instância única, diálogo nativo para salvar downloads, links externos no navegador, notificações e chamadas.
- **Aparência:** quatro temas próprios sobre tokens CSS (Papel, Noche, Alto contraste e Nexo), quatro acentos (coral, verde floresta, dourado e violeta), densidade confortável ou compacta, tamanho da letra do chat e opção «seguir o sistema», com prévia ao vivo em **Ajustes de aparência**. A preferência é salva por pessoa no servidor e aplicada ao carregar sem piscar, também no app de desktop Tauri; o contraste AA é verificado com `pnpm contrast:check` e o movimento reduzido é respeitado.
- **Atualizações automáticas:** o app de desktop para Windows usa o updater oficial do Tauri 2 e o GitHub Releases. Verifica ao iniciar e a cada 4 horas, mostra um diálogo próprio com notas, tamanho e progresso, instala um pacote assinado em silêncio, reinicia sem tocar em `%LOCALAPPDATA%\NexoData` e permite buscar atualizações e ver a versão atual em **Ajustes** ou em **Ajuda → Buscar atualizações**. Guia de chaves, publicação e reversão em [docs/UPDATES.md](docs/UPDATES.md).
- **Interface adaptável:** barra lateral com busca rápida, paleta de comandos (`Ctrl/Cmd+K`), atalhos de teclado, layout móvel com menu de ações secundárias, painéis com carregamento preguiçoso, foco preso em diálogos e modo de movimento reduzido.

### O que ainda falta

O Nexo é, honestamente, um alpha. Não inclui gravação, transcrição nem moderação de chamadas, Clips, workflows com fila persistente, SDK, servidor MCP, SSO/SCIM, retenção configurável, federação entre espaços, notificações push nem app móvel nativo com Expo. O instalador do Windows não é assinado, então o SmartScreen avisa. As chamadas funcionam em malha para grupos pequenos (máximo de 6 participantes e sem SFU LiveKit); as imagens das notas são links URL; as prévias de texto, Markdown e CSV são limitadas a 256 KB e os tipos não suportados (ZIP, Office, SVG, HTML) são oferecidos para download; os backups são locais e não são criptografados; as mensagens agendadas, os lembretes e as automações usam um agendador em um único processo. A [matriz de paridade](docs/PARITY.md) diz o que está pronto, o que é parcial e o que falta.

## Instalar no Windows

O app desktop inclui Node.js, o servidor e a web compilada dentro do instalador: não é preciso instalar Node nem pnpm para usá-lo.

1. Baixe `Nexo_0.3.0_x64-setup.exe` da página de **Releases** do repositório (o instalador é anexado como arquivo da release; não é versionado no git). Se compilar a partir do código, `pnpm desktop:build` o deixa em `releases/Nexo_0.3.0_x64-setup.exe`.
2. Execute o `.exe` com clique duplo. Se o Windows SmartScreen mostrar «O Windows protegeu o seu PC», clique em **Mais informações** e depois em **Executar mesmo assim**. O instalador não é assinado com um certificado pago; é o aviso esperado se você baixou o arquivo de uma fonte confiável.
3. Siga o assistente de instalação (em espanhol ou inglês). A instalação é por usuário em `%LOCALAPPDATA%\Nexo`, sem pedir administrador, e cria atalhos na área de trabalho e no menu Iniciar. Também aceita instalação silenciosa com `/S`.
4. Abra o **Nexo** e crie sua conta e seu espaço. Os dados são guardados em `%LOCALAPPDATA%\NexoData` e são preservados ao atualizar, desinstalar ou reinstalar.

- **Requisitos:** Windows 10 ou 11 de 64 bits. O WebView2 vem com o Windows 11 e o Edge atualizado; se faltar, o instalador baixa o bootstrapper oficial da Microsoft (nesse caso, precisa de conexão).
- **Arquivo:** `Nexo_0.3.0_x64-setup.exe`, anexado à release v0.3.0 junto ao pacote assinado do updater e ao `latest.json`. O GitHub mostra o tamanho de cada arquivo anexado.
- **Verificação:** não há um SHA-256 fixo publicado nas notas da release, porque o instalador é compilado ao publicar; o pacote de atualização é assinado com a chave do updater do Tauri e o app o verifica antes de instalar.
- **Atualizar e desinstalar:** desde a 0.3.0 o Nexo se atualiza sozinho pelo GitHub Releases (a 0.2.1 não inclui o updater, então na primeira vez é preciso instalar a 0.3.0 manualmente). A atualização manual continua funcionando: feche o Nexo por completo (**Nexo → Sair do Nexo**), execute o instalador novo por cima e os dados são preservados. Para desinstalar, use **Aplicativos instalados** ou `%LOCALAPPDATA%\Nexo\uninstall.exe`; `%LOCALAPPDATA%\NexoData` não é apagado automaticamente.

Guia completo do app desktop, compilação, SmartScreen, atualizações e desinstalação: [docs/DESKTOP.md](docs/DESKTOP.md) e [docs/UPDATES.md](docs/UPDATES.md). Notas desta versão: [docs/releases/0.3.0.md](docs/releases/0.3.0.md).

## Rodar a partir do código-fonte

Requisitos: **Node.js 24 ou superior** (usa `node:sqlite`) e **pnpm 11**.

```bash
pnpm install
pnpm dev
```

Abra <http://127.0.0.1:5173>. O servidor de desenvolvimento escuta em `127.0.0.1:4000` e o Vite faz proxy de `/api` e `/ws`.

Para testar a versão de produção:

```bash
pnpm build
pnpm start
```

Abra <http://127.0.0.1:4000>. O servidor serve o cliente compilado e a API a partir da mesma origem. Os dados são guardados em `./data/nexo.db` e `./data/uploads/`; você pode mudar isso com `NEXO_DATA_DIR`. Para configurar porta, backups, acesso remoto ou agentes, copie `.env.example` para `.env` (o Nexo funciona sem configuração adicional).

Verificações do projeto (lint, tipos, testes, build, orçamento do bundle e medições):

```bash
pnpm check   # ou seu alias pnpm verify
```

A verificação sempre roda na sua máquina. Se quiser que ela rode antes de cada commit, ative o hook opcional incluído com `git config core.hooksPath .githooks` (pode ser pulado com `git commit --no-verify`).

Branches e releases: a branch de trabalho é `dev`; as mudanças entram na `main` apenas por um pull request de `dev` para `main`, e a `main` guarda somente versões estáveis. As releases saem de uma tag anotada na `main` (`v0.3.0`, `v0.3.1`…). Consulte [CONTRIBUTING.md](CONTRIBUTING.md) e [AGENTS.md](AGENTS.md).

Para compilar o app desktop e o instalador no Windows, são necessários Rust, Visual Studio Build Tools 2022 com «Desenvolvimento para desktop com C++» e o Windows SDK. Depois: `pnpm desktop:build`. Os detalhes estão em [docs/DESKTOP.md](docs/DESKTOP.md).

### Primeiros passos

1. Crie uma conta. É criado um espaço chamado «Espaço do seu nome» com o canal `#general`.
2. Crie canais públicos ou privados a partir da barra lateral.
3. Abra o perfil de outra pessoa para iniciar uma mensagem direta.
4. Use **Convidar** para copiar o link do espaço.
5. Pressione `Ctrl/Cmd + K` para abrir a paleta de comandos ou `?` para ver os atalhos.

## Usar remotamente (Cloudflare Tunnel e Tailscale)

O Nexo pode sair do seu computador sem abrir portas do roteador com **Cloudflare Tunnel** (`cloudflared`) ou **Tailscale Serve/Funnel**. O servidor aceita cabeçalhos encaminhados apenas de proxies confiáveis, usa o IP real do cliente no limitador de taxa, marca os cookies como `Secure` quando chegam por HTTPS de verdade e verifica a origem do WebSocket.

Configuração mínima se o túnel roda na mesma máquina:

```bash
HOST=127.0.0.1
PORT=4000
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://nexo.tudominio.com
COOKIE_SECURE=auto
```

Valide a configuração com `pnpm remote:check` e siga o guia passo a passo em [docs/REMOTE.md](docs/REMOTE.md). As chamadas de voz e vídeo precisam ainda de uma rota para o áudio e o vídeo: Tailscale ou coturn; Cloudflare Tunnel e Tailscale Funnel não transportam WebRTC por si só. Explicamos isso em [docs/CALLS.md](docs/CALLS.md).

Antes de expor o Nexo à Internet, leia [SECURITY.md](SECURITY.md): esta versão não verifica e-mails, não recupera senhas e não criptografa os dados em repouso.

## Backups, importação e agentes

- **Backups e restauração:** backups automáticos a cada 24 h e manuais a partir de **Administrar espaço → Backups**, retenção configurável, restauração validada com `pnpm backup:restore` e exportação ZIP portátil do espaço. Guia em [docs/BACKUP.md](docs/BACKUP.md).
- **Importar do Slack ou do Discord:** a partir de **Administrar espaço → Importar** ou em uma instalação vazia; análise prévia, progresso cancelável, resumo de avisos e usuários importados sem acesso até receberem um convite. Guia em [docs/IMPORT.md](docs/IMPORT.md).
- **Agentes ACP:** crie um agente em **Agentes**, copie o token e conecte a demo local com `pnpm agent:demo -- --token nexo_ag_…` ou um adaptador do Claude Code ou do Codex. Guia em [docs/AGENTS.md](docs/AGENTS.md).

## Stack

| Camada      | Tecnologia                                                           |
| ----------- | -------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces, TypeScript 7, Biome 2                               |
| Servidor    | Node.js 24, Fastify 5, Zod 4, `node:sqlite` (SQLite com WAL e FTS5)  |
| Tempo real  | WebSocket com `@fastify/websocket`                                   |
| Voz e vídeo | WebRTC em malha no navegador, coturn opcional                        |
| Agentes     | ACP v1 (JSON-RPC), ponte WebSocket ↔ stdio própria                   |
| Cliente     | React 19, Vite 8, CSS próprio, Manrope e Newsreader                  |
| Desktop     | Tauri 2 (Rust e WebView2)                                            |
| Testes      | Vitest 5, Biome e `tsc --noEmit`; verificação local com `pnpm check` |

Não há Postgres, Valkey, S3, OpenSearch nem Docker nesta etapa. A decisão está no [ADR 0001](docs/DECISIONS/0001-local-first-sqlite.md) e a arquitetura completa em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentação

- [Notas da release 0.3.0](docs/releases/0.3.0.md) e [mudanças](CHANGELOG.md)
- [App desktop para Windows](docs/DESKTOP.md)
- [Atualizações automáticas: chaves, publicação e reversão](docs/UPDATES.md)
- [Acesso remoto com Cloudflare Tunnel e Tailscale](docs/REMOTE.md)
- [Chamadas de voz e vídeo e coturn](docs/CALLS.md)
- [Prévias de arquivos](docs/FILES.md)
- [Modelos de espaço e canal](docs/TEMPLATES.md)
- [Backups, restauração e exportação](docs/BACKUP.md)
- [Importar do Slack e do Discord](docs/IMPORT.md)
- [Agentes ACP](docs/AGENTS.md)
- [Arquitetura](docs/ARCHITECTURE.md)
- [Plano de produto e orçamentos](docs/PLAN.md)
- [Matriz de paridade com o Slack](docs/PARITY.md) e [roteiro](ROADMAP.md)
- [Guia para agentes de código e colaboradores](AGENTS.md)
- [Contribuir](CONTRIBUTING.md), [segurança](SECURITY.md) e [código de conduta](CODE_OF_CONDUCT.md)

## Licença e créditos

O Nexo é distribuído sob a **GNU Affero General Public License v3.0 only** (`AGPL-3.0-only`); veja [LICENSE](LICENSE). Todo o código atual do monorepo, incluindo o pacote `@nexo/acp`, usa essa licença. Se no futuro os SDKs, a CLI e as especificações forem separados como pacotes independentes, poderão ser publicados sob **Apache-2.0** para facilitar a integração, mas essa decisão ainda não foi aplicada a este repositório.

O Nexo não contém código, marca, ícones, textos nem recursos do Slack. Não é afiliado nem patrocinado pela Slack Technologies. A compatibilidade se limita a APIs públicas e exportações oficiais.

Obrigado aos projetos open source que tornam isso possível: [Node.js](https://nodejs.org), [SQLite](https://sqlite.org), [Fastify](https://fastify.dev), [React](https://react.dev), [Vite](https://vite.dev), [Tauri](https://tauri.app), [Rust](https://www.rust-lang.org), [Zod](https://zod.dev), [lucide](https://lucide.dev), [Manrope](https://fonts.google.com/specimen/Manrope) e [Newsreader](https://fonts.google.com/specimen/Newsreader) (SIL Open Font License), [Vitest](https://vitest.dev), [Biome](https://biomejs.dev) e [pnpm](https://pnpm.io). Obrigado também ao [DiscordChatExporter](https://github.com/Tyrrrz/DiscordChatExporter) e às ferramentas open source que facilitam as exportações e os testes.
