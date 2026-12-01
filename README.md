# Lima Transportes Gestão — Motor Configurável de Provedores de Consulta CPF (LGPD)

Este projeto implementa um motor genérico e configurável de provedores de consulta de CPF gerenciado pelo painel Superadmin (**Configurações → Provedores de Consulta CPF**), sem credenciais ou URLs hardcoded no código-fonte.

## Variáveis de Ambiente (Servidor)

Configure estas variáveis no ambiente do servidor (ou em **Settings → Secrets**):

| Variável | Obrigatória | Descrição |
| :--- | :---: | :--- |
| `MASTER_KEY` | Sim (prod) | Chave mestra de 32 bytes (64 hex ou base64) usada no **AES-256-GCM** para cifrar URL base e segredos de autenticação dos provedores. |
| `SALT_HASH` | Sim (prod) | Salt criptográfico usado no HMAC-SHA256 para gerar `cpfHash` nos logs de auditoria sem armazenar o CPF em claro. |
| `CPF_PROVIDERS_STORE_PATH` | Não | Caminho opcional (fora de `public/` e `src/`) para persistência cifrada dos provedores e auditoria (padrão: `.data/cpf_providers.enc.json`). |
| `SUPERADMIN_EMAIL` | Sim | E-mail do superadministrador autorizado a gerenciar os provedores no backend (`/api/admin/providers/*`). |

> Nunca exponha `MASTER_KEY`, `SALT_HASH`, tokens ou chaves de API com prefixo `VITE_`.

## Notas de Conformidade LGPD

- **Criptografia em repouso (AES-256-GCM):** `baseUrlCifrada` e `authSegredoCif` nunca são armazenados nem retornados em texto claro. O `GET /api/admin/providers` retorna apenas `baseUrlMascarada` (`https://***.com/***`) e `tokenDefinido: true/false`.
- **Somente POST:** Todas as chamadas externas com CPF usam exclusivamente `POST` com corpo JSON montado via `requestTemplate` (nunca `GET` com CPF na URL), timeout de 10 segundos e até 2 retentativas com backoff exponencial para erros 5xx/rede/timeout (sem retentativa em 4xx).
- **Validação prévia:** O CPF passa por remoção de pontuação, validação de 11 dígitos e validação dos dígitos verificadores (Módulo 11) antes de qualquer chamada externa.
- **Minimização de dados:** A resposta é extraída via `responsePath` (ex.: `dados[0]`, `result.customer`), mapeada via `fieldMap` e filtrada estritamente pela lista branca `camposPermitidos`, descartando quaisquer campos extras ou sensíveis.
- **Logs seguros e auditoria sem PII:** Logs operacionais mascaram o CPF como `***.***.***-**` e nunca exibem URL, token ou corpo da resposta. A auditoria registra apenas `providerId`, `cpfHash` (SHA-256 com salt), `finalidade`, `status` HTTP e data/hora.
- **Teste seguro:** `POST /api/admin/providers/:id/testar` envia um CPF fictício válido e retorna apenas `{ ok: true }` ou `{ ok: false, motivo }`, sem exibir dados de resposta.

## Testes

```bash
npx tsx --test tests/*.test.ts
```
