# DocuMind
![CI](https://github.com/ТВОЙ_ЛОГИН/DocuMind/actions/workflows/ci.yml/badge.svg)

## Веб-интерфейс

Для разработки фронтенда нужен Node.js 22.12 или новее. Из корня репозитория запустите:

```sh
npm --prefix frontend ci
npm --prefix frontend run dev
```

Откройте `http://localhost:5173`. Демобиблиотека доступна сразу. Для входа, загрузки файлов и веб-поиска запустите API и воркер по инструкции в [AGENTS.md](AGENTS.md). В режиме разработки Vite перенаправляет `/api` на `http://127.0.0.1:8000`. Другой адрес можно задать переменной `DOCUMIND_API_TARGET` при запуске Vite.

После настройки `.env` и применения миграций весь стек можно поднять командой `docker compose up --build -d`. В Compose интерфейс доступен на `http://localhost:8080`. Nginx передаёт потоковые ответы API браузеру по мере поступления.

Проверка типов и сборка фронтенда выполняются командой `npm --prefix frontend run build`.

## Вход через Google и GitHub

Создайте OAuth-клиенты в своём проекте Google Cloud и в настройках GitHub. В качестве callback укажите точный адрес фронтенда. Для Docker Compose подходят следующие значения.

| Провайдер | Тип клиента | Callback URL |
| --- | --- | --- |
| [Google Cloud](https://console.cloud.google.com/auth/clients) | Web application | `http://localhost:8080/auth/callback/google` |
| [GitHub](https://github.com/settings/developers) | OAuth App | `http://localhost:8080/auth/callback/github` |

Добавьте в локальный `.env` пары `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` и `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`. Для Vite используйте `OAUTH_PUBLIC_ORIGIN=http://localhost:5173` и тот же порт в callback URL. Для публичного сайта укажите его HTTPS-адрес. В тестовом режиме Google добавьте нужные аккаунты в список тестовых пользователей. [Документация Google](https://developers.google.com/identity/openid-connect/openid-connect) · [Документация GitHub](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)

После добавления ключей выполните `docker compose up -d --force-recreate api`. Кнопки становятся доступны независимо друг от друга. Новый пользователь получает аккаунт при первом входе с подтверждённой почтой. Для уже занятого адреса используется исходный способ входа.

## Восстановление пароля

Для отправки письма заполните в `.env` `SMTP_HOST`, `SMTP_FROM`, а при необходимости `SMTP_USERNAME` и `SMTP_PASSWORD`. По умолчанию используется STARTTLS на порту 587. Для SMTP с TLS с момента подключения задайте `SMTP_USE_SSL=true` и порт провайдера, обычно 465. Ссылки ведут на адрес из `OAUTH_PUBLIC_ORIGIN` и действуют 20 минут. После настройки перезапустите API.
