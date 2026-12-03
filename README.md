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
