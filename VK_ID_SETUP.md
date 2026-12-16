# VK ID + честный розыгрыш

Фронтенд остаётся на GitHub Pages, а вход и выбор приза выполняются сервером Supabase.

## Что уже добавлено в репозиторий

- VK ID OAuth 2.1 callback с PKCE и проверкой одноразового state.
- Случайный серверный session token (в БД хранится только его SHA-256).
- Уникальность результата по VK user ID на уровне PostgreSQL.
- Серверный криптографический выбор с шансами 5%, 25%, 25%, 25%, 20%.
- Запись VK ID, результата и времени в закрытую таблицу аудита.
- Повторные и одновременные запросы не создают второй результат.
- Supabase Edge Function настроена как публичный OAuth endpoint; её собственная проверка сессии выполняется внутри функции.

## Что нужно сделать владельцу проекта

### 1. Создать Supabase

Создай проект в [Supabase](https://supabase.com/dashboard). Открой SQL Editor и выполни целиком файл:

`supabase/migrations/202612160001_vk_prize_draw.sql`

### 2. Создать приложение VK ID

В [кабинете VK ID](https://id.vk.ru/) создай приложение для Web и получи App ID и секрет приложения. В настройках приложения укажи callback URL (точно, без изменений):

`https://YOUR_PROJECT_REF.supabase.co/functions/v1/vk-auth?action=callback`

Заменить `YOUR_PROJECT_REF` на Project Reference из Supabase → Project Settings → General.

### 3. Развернуть Edge Function

Установи Supabase CLI, выполни вход и привяжи проект:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy vk-auth
```

В репозитории уже есть `supabase/config.toml`, который отключает проверку Supabase JWT на этом endpoint: функция использует собственную случайную сессию VK, поэтому это необходимо.

Добавь секреты через CLI (значения вводи локально, не отправляй их в чат и не коммить):

```bash
supabase secrets set VK_CLIENT_ID="APP_ID"
supabase secrets set VK_CLIENT_SECRET="APP_SECRET"
supabase secrets set VK_REDIRECT_URI="https://YOUR_PROJECT_REF.supabase.co/functions/v1/vk-auth?action=callback"
supabase secrets set SITE_ORIGIN="https://masterbrovist.github.io"
```

`SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` предоставляются Edge Functions автоматически. Если в настройках проекта они переопределены, проверь их значения. Service Role Key нельзя размещать в `index.html`, GitHub или присылать в чат.

### 4. Прописать URL функции в сайте

В `index.html` найди строку:

```js
const API_BASE="https://YOUR_PROJECT_REF.supabase.co/functions/v1/vk-auth";
```

Замени `YOUR_PROJECT_REF` на Project Reference своего Supabase-проекта и сохрани файл в GitHub.

### 5. Проверить

- Открой GitHub Pages в приватном окне.
- Нажми «Войти через ВК», разреши доступ.
- После возврата нажми «Крутить колесо».
- Повтори попытку с тем же аккаунтом в другом браузере: сервер должен отказать.
- Проверь таблицу `public.prize_draws` в Supabase — там должна быть одна строка на VK ID.

## Правила и ограничения

- Один VK ID = одна попытка. Это не доказывает «один реальный человек = одна попытка»: у человека может быть несколько аккаунтов VK.
- Фронтенд не передаёт желаемый приз и не выбирает его самостоятельно.
- Таблицы розыгрыша закрыты RLS; не создавай публичные политики на них.
- Для публичной проверки результатов публикуй только обезличенный журнал, не VK ID.
- До настройки Supabase, приложения VK ID и deployment розыгрыш не считается активированным или защищённым.
- Перед реальным запуском проверь актуальные требования VK ID к Web-приложениям, redirect URI и scopes в кабинете и официальном SDK: https://github.com/VKCOM/vkid-web-sdk
