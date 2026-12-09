# DocuMind
[![CI](https://github.com/croow9/DocuMind/actions/workflows/ci.yml/badge.svg)](https://github.com/croow9/DocuMind/actions/workflows/ci.yml)
[![Покрытие backend](.github/coverage.svg)](https://github.com/croow9/DocuMind/actions/workflows/ci.yml)

## Веб-интерфейс

Для разработки фронтенда нужен Node.js 22.12 или новее. Из корня репозитория запустите:

```sh
npm --prefix frontend ci
npm --prefix frontend run dev
```

Откройте `http://localhost:5173`. Демобиблиотека доступна сразу. Для входа, загрузки файлов и веб-поиска запустите API и воркер по инструкции в [AGENTS.md](AGENTS.md). В режиме разработки Vite перенаправляет `/api` на `http://127.0.0.1:8000`. Другой адрес можно задать переменной `DOCUMIND_API_TARGET` при запуске Vite.

После настройки `.env` и применения миграций весь стек можно поднять командой `docker compose up --build -d`. В Compose интерфейс доступен на `http://localhost:8080`. Nginx передаёт потоковые ответы API браузеру по мере поступления.

Проверка типов и сборка фронтенда выполняются командой `npm --prefix frontend run build`.

## Метрики и Grafana

Поднимите стек с профилем мониторинга.

```sh
docker compose --profile monitoring up --build -d
```

- [Дашборд DocuMind](http://localhost:3000/d/documind-overview) открывается с локального компьютера в режиме просмотра.
- [Цели Prometheus](http://localhost:9090/targets) показывают, доступны ли API и воркер. Первый сбор занимает до 10 секунд.
- [Метрики FastAPI](http://localhost:8000/metrics) можно посмотреть напрямую. Метрики воркера доступны в сети Compose по адресу `worker:9101`.
- [Статистика сайта](http://localhost:8000/metrics/usage) показывает уникальные браузеры, аккаунты и накопленное число вопросов. Grafana отдельно показывает HTTP-запросы за выбранный период.

Войдите в DocuMind, задайте вопрос и загрузите документ. После нескольких сборов на панели будут видны задержка до первого текста, результат потока и индексация. Гостевое демо отвечает в браузере и серверные метрики чата не увеличивает. Метки содержат шаблоны маршрутов, режимы поиска и итоги операций. Длительности измеряются на сервере в секундах.

API возвращает `X-Request-ID`. Для загрузок тот же идентификатор передаётся в событии Kafka и появляется в JSON-логах воркера. Найти записи по идентификатору можно командой `docker compose logs api worker | rg '<request_id>'`.

В аккаунте ответы можно оценить, изменить или снять оценку. В профиле показано число вопросов в сохранённых диалогах и количество положительных и отрицательных оценок.

Посещения считаются с момента включения сбора. При открытии сайта сохраняется случайный идентификатор браузера. Перезагрузка страницы не добавляет нового посетителя, а другой браузер или очистка хранилища создают новый идентификатор. В базе статистики хранится только идентификатор и дата последнего посещения по UTC. Счётчик вопросов начинается с ранее сохранённых вопросов и сохраняется при удалении диалогов.

## Тесты

Юнит-тесты работают без Docker. Полный прогон поднимает временные PostgreSQL с pgvector, Kafka и Redis, применяет миграции с нуля и запускает API и воркер с локальными подменами OpenAI. Запускайте команды из `backend/`.

```sh
uv sync --frozen
uv run pytest -q
DOCUMIND_TEST_DOCKER=1 uv run pytest --cov=app --cov-report=term-missing --cov-report=xml
uv run python scripts/coverage_badge.py coverage.xml ../.github/coverage.svg
```

Процент в README берётся из последнего сохранённого отчёта. В GitHub Actions каждый успешный прогон публикует свежий отчёт и бейдж в артефакте `backend-coverage`.

## Локальная репетиция продакшена

Создайте `.env.production` на основе `.env.production.example`. Задайте случайные пароль PostgreSQL и JWT-секрет. Укажите тот же пароль в `DATABASE_URL`. С пустыми ключами OpenAI и Tavily репетиция использует локальные подмены для поиска по документам и генерации ответа. Для переопределения портов нужна версия Docker Compose 2.24.4 или новее.

```sh
docker compose -p documind-rehearsal --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml \
  --profile monitoring up --build -d --wait
```

Проект `documind-rehearsal` использует отдельные сеть и тома. Сервис `migrate` применяет миграции до запуска API и воркера. Сайт открывается через Nginx по адресу [localhost:8081](http://localhost:8081/), а [Grafana](http://localhost:3001/d/documind-overview) доступна с локального компьютера. Порты API, PostgreSQL, Redis, Kafka и Prometheus доступны только в сети Compose.

Если Docker на Linux не скачивает зависимости через сеть сборки, подготовьте образы через сеть хоста. Затем повторите команду запуска с `--no-build` вместо `--build`.

```sh
docker build --network host -t documind-rehearsal-api backend
docker tag documind-rehearsal-api documind-rehearsal-worker
docker tag documind-rehearsal-api documind-rehearsal-migrate
docker build --network host -t documind-rehearsal-frontend frontend
```

Для сквозной проверки зарегистрируйте тестовый аккаунт, загрузите Markdown с фразой «При HTTP 429 используйте заголовок Retry-After», дождитесь статуса «Готов», задайте вопрос про HTTP 429 и откройте сноску. В Grafana должны появиться успешная индексация и завершённый поток чата.

Для оценки поиска запустите из `backend/`:

```sh
uv sync --frozen
uv run python -m scripts.evaluate_retrieval --top-k 5
```

Скрипт регистрирует отдельный тестовый аккаунт в репетиции и загружает [контрольный набор](backend/eval/retrieval.json). Он читает порядок найденных документов из события SSE `sources`. `Hit@K` показывает долю вопросов, для которых подходящий документ вошёл в первые `K` результатов. MRR учитывает позицию первого совпадения. Вопросы без подходящего документа оцениваются отдельно. Результат с локальным эмбеддером служит базой для сравнения на этом наборе.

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
