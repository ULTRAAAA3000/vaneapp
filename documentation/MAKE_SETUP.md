# Make: ручная настройка приложения Vane (пошагово)

Если приложение собирается руками в Make (Custom Apps), каждую вкладку нужно заполнить **ровно** так. Все значения взяты из `integrations/make/`.

## Правила, на которых всё ломается

1. **Поле ключа в Connection называется `apiKey`** (регистр важен). Ключ берётся как `{{connection.apiKey}}`. Если поле названо иначе, заголовок уйдёт пустым и будет `[401] Missing API key`.
2. **Подключение в сценарии нужно создать заново после любых правок поля ключа.** Старое подключение хранит значение под старым именем и продолжает слать пустой ключ. Удали подключение в сценарии (Credentials → удалить) и создай новое.
3. **Заголовок `Authorization` есть в каждом модуле и RPC** (в репо он прописан в каждой вкладке Communication), поэтому от вкладки Base нужен только `baseUrl`.
4. **Имя RPC любое, но оно должно совпадать со ссылкой.** Если RPC называется `vaneapp`, то в поле Channels стоит `"options": "rpc://vaneapp"`. В репо RPC называется `listChannels`, ссылка `rpc://listChannels`.
5. **Названия и описания модулей: sentence case, глагол + предмет** (`Create a post`, `Search posts`, `Watch posts`), описание в третьем лице (`Creates a new post…`). Это проверяет ревью Make; значения уже стоят в `makecomapp.json`.
6. **Даты** в ответах приходят как unix-секунды, поэтому в Communication они превращаются в настоящие даты: `{{parseDate(body.scheduledAt; "X")}}`, а в Interface поле имеет тип `date`. Если после *Run once* дата выглядит числом, проверь формат `"X"`.
7. **Обязателен модуль `Make an API call`** (universal), и он работает только с относительным путём под `https://vaneapp.dev/api`.
8. **Поля, которые пользователь заполняет в модуле (текст, время, каналы), лежат в Mappable parameters**, а не в Static parameters. Только из Mappable можно подставлять значения из предыдущих модулей (строка Notion или Google Sheets, результат другого модуля). В Static остаётся пустой список `[]`.

## 1. Base

```json
{
  "baseUrl": "https://vaneapp.dev/api/v1",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "error": {
      "message": "[{{statusCode}}] {{body.error}}{{if(body.code; \" (\" + body.code + \")\"; \"\")}}"
    }
  },
  "log": {
    "sanitize": [
      "request.headers.authorization"
    ]
  }
}
```

## 2. Connection (тип: Basic)

*Parameters*:

```json
[
  {
    "name": "apiKey",
    "type": "password",
    "label": "API key",
    "required": true,
    "help": "Create a key in the [Vane dashboard](https://post.vaneapp.dev/#api) under **API keys** and choose **Make** under *Used with*. Starts with `cpost_live_` (real posts, needs a plan with API access) or `cpost_test_` (nothing is posted or counted)."
  }
]
```

*Communication* (проверка ключа):

```json
{
  "url": "/me",
  "method": "GET",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "temp": {
      "keyName": "{{body.key.name}}"
    }
  }
}
```

## 3. Remote procedure (список каналов)

Имя RPC: `listChannels`. *Communication*:

```json
{
  "url": "/channels",
  "method": "GET",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "iterate": "{{body.channels}}",
    "output": {
      "label": "{{item.name}} ({{item.platform}})",
      "value": "{{item.id}}"
    },
    "limit": 100
  }
}
```

*Test RPC* вернёт список вида `{"label": "VaneNews (telegram)", "value": "<id>"}`. На вкладке *Connections* внизу страницы RPC должно быть выбрано подключение Vane.

## 4. Webhook для instant-триггера (Dedicated, Attached)

Имя вебхука: `vane-posts`, тип *Dedicated webhook*, *Attached* (Make сам регистрирует адрес в Vane через `POST /webhooks` и снимает через `DELETE /webhooks/{id}`). К вебхуку привяжи подключение Vane.

*Parameters*:

```json
[
  {
    "name": "event",
    "type": "select",
    "label": "Event",
    "required": true,
    "default": "post.published",
    "options": [
      {
        "label": "A post is published",
        "value": "post.published"
      },
      {
        "label": "A post fails after all retries",
        "value": "post.failed"
      }
    ]
  }
]
```

*Communication* (превращает входящий запрос в пакет данных):

```json
{
  "output": {
    "id": "{{body.data.post.id}}",
    "groupId": "{{body.data.post.groupId}}",
    "channelId": "{{body.data.post.channelId}}",
    "channelName": "{{body.data.post.channelName}}",
    "platform": "{{body.data.post.platform}}",
    "content": "{{body.data.post.content}}",
    "mediaUrl": "{{body.data.post.mediaUrl}}",
    "mediaKind": "{{body.data.post.mediaKind}}",
    "status": "{{body.data.post.status}}",
    "scheduledAt": "{{parseDate(body.data.post.scheduledAt; \"X\")}}",
    "sentAt": "{{if(body.data.post.sentAt; parseDate(body.data.post.sentAt; \"X\"); null)}}",
    "attempts": "{{body.data.post.attempts}}",
    "error": "{{body.data.post.error}}",
    "url": "{{body.data.post.url}}"
  }
}
```

*Attach*:

```json
{
  "url": "/webhooks",
  "method": "POST",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "body": {
    "url": "{{webhook.url}}",
    "events": [
      "{{parameters.event}}"
    ]
  },
  "response": {
    "data": {
      "externalHookId": "{{body.webhook.id}}"
    }
  }
}
```

*Detach*:

```json
{
  "url": "/webhooks/{{webhook.externalHookId}}",
  "method": "DELETE",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  }
}
```

## 5. Модули

Для каждого модуля вкладки: *Communication*, *Static parameters*, *Mappable parameters*, *Interface* (у instant-триггера ещё *Samples*). Названия и описания (поля *Label* и *Description* в настройках модуля) — как ниже и как в `makecomapp.json`.

### Create a post (Action)

*Описание модуля*: Creates a new post and schedules it on one or more of your channels.

*Communication*:

```json
{
  "url": "/posts",
  "method": "POST",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "body": {
    "content": "{{parameters.content}}",
    "channelIds": "{{parameters.channelIds}}",
    "scheduledAt": "{{parameters.scheduledAt}}",
    "mediaUrl": "{{ifempty(parameters.mediaUrl; null)}}"
  },
  "response": {
    "output": {
      "groupId": "{{body.groupId}}",
      "scheduledAt": "{{parseDate(body.scheduledAt; \"X\")}}",
      "test": "{{body.test}}",
      "overage": "{{body.overage}}",
      "posts": "{{body.posts}}"
    }
  }
}
```

*Static parameters*:

```json
[]
```

*Mappable parameters*:

```json
[
  {
    "name": "channelIds",
    "type": "array",
    "label": "Channels",
    "required": true,
    "spec": {
      "type": "select",
      "options": "rpc://listChannels"
    },
    "help": "Where to publish. One run counts as one post against your quota, however many channels you pick."
  },
  {
    "name": "content",
    "type": "text",
    "label": "Text",
    "required": true,
    "multiline": true
  },
  {
    "name": "scheduledAt",
    "type": "date",
    "label": "Publish at",
    "required": true,
    "help": "Must be in the future."
  },
  {
    "name": "mediaUrl",
    "type": "url",
    "label": "Image URL",
    "help": "Optional. A public https link to an image."
  }
]
```

*Interface*:

```json
[
  {
    "name": "groupId",
    "type": "text",
    "label": "Group ID"
  },
  {
    "name": "scheduledAt",
    "type": "date",
    "label": "Scheduled at"
  },
  {
    "name": "test",
    "type": "boolean",
    "label": "Test run (nothing was posted)"
  },
  {
    "name": "overage",
    "type": "boolean",
    "label": "Billed as an extra post"
  },
  {
    "name": "posts",
    "type": "array",
    "label": "Posts",
    "spec": [
      {
        "name": "id",
        "type": "text",
        "label": "Post ID"
      },
      {
        "name": "channelId",
        "type": "text",
        "label": "Channel ID"
      },
      {
        "name": "status",
        "type": "text",
        "label": "Status"
      }
    ]
  }
]
```

### Get a post (Action)

*Описание модуля*: Returns information about a specific post by its ID.

*Communication*:

```json
{
  "url": "/posts/{{parameters.id}}",
  "method": "GET",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "output": {
      "id": "{{body.post.id}}",
      "groupId": "{{body.post.groupId}}",
      "channelId": "{{body.post.channelId}}",
      "channelName": "{{body.post.channelName}}",
      "platform": "{{body.post.platform}}",
      "content": "{{body.post.content}}",
      "mediaUrl": "{{body.post.mediaUrl}}",
      "mediaKind": "{{body.post.mediaKind}}",
      "status": "{{body.post.status}}",
      "scheduledAt": "{{parseDate(body.post.scheduledAt; \"X\")}}",
      "sentAt": "{{if(body.post.sentAt; parseDate(body.post.sentAt; \"X\"); null)}}",
      "attempts": "{{body.post.attempts}}",
      "error": "{{body.post.error}}",
      "url": "{{body.post.url}}"
    }
  }
}
```

*Static parameters*:

```json
[]
```

*Mappable parameters*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Post ID",
    "required": true
  }
]
```

*Interface*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Post ID"
  },
  {
    "name": "groupId",
    "type": "text",
    "label": "Group ID"
  },
  {
    "name": "channelId",
    "type": "text",
    "label": "Channel ID"
  },
  {
    "name": "channelName",
    "type": "text",
    "label": "Channel name"
  },
  {
    "name": "platform",
    "type": "text",
    "label": "Network"
  },
  {
    "name": "content",
    "type": "text",
    "label": "Text"
  },
  {
    "name": "mediaUrl",
    "type": "text",
    "label": "Media URL"
  },
  {
    "name": "mediaKind",
    "type": "text",
    "label": "Media type"
  },
  {
    "name": "status",
    "type": "text",
    "label": "Status"
  },
  {
    "name": "scheduledAt",
    "type": "date",
    "label": "Scheduled at"
  },
  {
    "name": "sentAt",
    "type": "date",
    "label": "Sent at"
  },
  {
    "name": "attempts",
    "type": "number",
    "label": "Attempts"
  },
  {
    "name": "error",
    "type": "text",
    "label": "Error"
  },
  {
    "name": "url",
    "type": "text",
    "label": "Link to the published post"
  }
]
```

### Cancel a post (Action)

*Описание модуля*: Cancels a post that is still scheduled. This action cannot be undone.

*Communication*:

```json
{
  "url": "/posts/{{parameters.id}}",
  "method": "DELETE",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "output": "{{body}}"
  }
}
```

*Static parameters*:

```json
[]
```

*Mappable parameters*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Post ID",
    "required": true,
    "help": "Only a post that is still scheduled can be cancelled. The quota unit is not given back."
  }
]
```

*Interface*:

```json
[
  {
    "name": "ok",
    "type": "boolean",
    "label": "Cancelled"
  }
]
```

### Search posts (Search)

*Описание модуля*: Returns a list of posts filtered by upcoming or history.

*Communication*:

```json
{
  "url": "/posts",
  "method": "GET",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "qs": {
    "view": "{{parameters.view}}"
  },
  "response": {
    "iterate": "{{body.posts}}",
    "limit": "{{parameters.limit}}",
    "output": {
      "id": "{{item.id}}",
      "groupId": "{{item.groupId}}",
      "channelId": "{{item.channelId}}",
      "channelName": "{{item.channelName}}",
      "platform": "{{item.platform}}",
      "content": "{{item.content}}",
      "mediaUrl": "{{item.mediaUrl}}",
      "mediaKind": "{{item.mediaKind}}",
      "status": "{{item.status}}",
      "scheduledAt": "{{parseDate(item.scheduledAt; \"X\")}}",
      "sentAt": "{{if(item.sentAt; parseDate(item.sentAt; \"X\"); null)}}",
      "attempts": "{{item.attempts}}",
      "error": "{{item.error}}",
      "url": "{{item.url}}"
    }
  }
}
```

*Static parameters*:

```json
[
  {
    "name": "view",
    "type": "select",
    "label": "Which posts",
    "default": "upcoming",
    "options": [
      {
        "label": "Upcoming",
        "value": "upcoming"
      },
      {
        "label": "History (sent, failed, cancelled)",
        "value": "history"
      }
    ]
  },
  {
    "name": "limit",
    "type": "uinteger",
    "label": "Limit",
    "default": 10,
    "help": "The maximum number of posts returned in one run."
  }
]
```

*Mappable parameters*:

```json
[]
```

*Interface*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Post ID"
  },
  {
    "name": "groupId",
    "type": "text",
    "label": "Group ID"
  },
  {
    "name": "channelId",
    "type": "text",
    "label": "Channel ID"
  },
  {
    "name": "channelName",
    "type": "text",
    "label": "Channel name"
  },
  {
    "name": "platform",
    "type": "text",
    "label": "Network"
  },
  {
    "name": "content",
    "type": "text",
    "label": "Text"
  },
  {
    "name": "mediaUrl",
    "type": "text",
    "label": "Media URL"
  },
  {
    "name": "mediaKind",
    "type": "text",
    "label": "Media type"
  },
  {
    "name": "status",
    "type": "text",
    "label": "Status"
  },
  {
    "name": "scheduledAt",
    "type": "date",
    "label": "Scheduled at"
  },
  {
    "name": "sentAt",
    "type": "date",
    "label": "Sent at"
  },
  {
    "name": "attempts",
    "type": "number",
    "label": "Attempts"
  },
  {
    "name": "error",
    "type": "text",
    "label": "Error"
  },
  {
    "name": "url",
    "type": "text",
    "label": "Link to the published post"
  }
]
```

### List channels (Search)

*Описание модуля*: Returns a list of your connected channels.

*Communication*:

```json
{
  "url": "/channels",
  "method": "GET",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Content-Type": "application/json",
    "Accept": "application/json"
  },
  "response": {
    "iterate": "{{body.channels}}",
    "output": {
      "id": "{{item.id}}",
      "platform": "{{item.platform}}",
      "name": "{{item.name}}",
      "isActive": "{{item.isActive}}",
      "createdAt": "{{parseDate(item.createdAt; \"X\")}}"
    },
    "limit": "{{parameters.limit}}"
  }
}
```

*Static parameters*:

```json
[
  {
    "name": "limit",
    "type": "uinteger",
    "label": "Limit",
    "default": 10,
    "help": "The maximum number of channels returned in one run."
  }
]
```

*Mappable parameters*:

```json
[]
```

*Interface*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Channel ID"
  },
  {
    "name": "platform",
    "type": "text",
    "label": "Network"
  },
  {
    "name": "name",
    "type": "text",
    "label": "Name"
  },
  {
    "name": "isActive",
    "type": "boolean",
    "label": "Active"
  },
  {
    "name": "createdAt",
    "type": "date",
    "label": "Connected at"
  }
]
```

### Make an API call (Universal)

*Описание модуля*: Sends a custom API call to Vane. You can use this to call endpoints that aren't covered by existing modules.

*Communication*:

```json
{
  "url": "https://vaneapp.dev/api/{{parameters.url}}",
  "method": "{{parameters.method}}",
  "headers": {
    "Authorization": "Bearer {{connection.apiKey}}",
    "Accept": "application/json",
    "{{...}}": "{{toCollection(parameters.headers, 'key', 'value')}}"
  },
  "qs": {
    "{{...}}": "{{toCollection(parameters.qs, 'key', 'value')}}"
  },
  "body": "{{parameters.body}}",
  "type": "text",
  "response": {
    "output": {
      "body": "{{body}}",
      "headers": "{{headers}}",
      "statusCode": "{{statusCode}}"
    }
  }
}
```

*Static parameters*:

```json
[]
```

*Mappable parameters*:

```json
[
  {
    "name": "url",
    "type": "text",
    "label": "URL",
    "required": true,
    "help": "Enter a path relative to `https://vaneapp.dev/api`.\nFor example: `/v1/channels`"
  },
  {
    "name": "method",
    "type": "select",
    "label": "Method",
    "default": "GET",
    "required": true,
    "options": [
      {
        "label": "GET",
        "value": "GET"
      },
      {
        "label": "POST",
        "value": "POST"
      },
      {
        "label": "PUT",
        "value": "PUT"
      },
      {
        "label": "PATCH",
        "value": "PATCH"
      },
      {
        "label": "DELETE",
        "value": "DELETE"
      }
    ]
  },
  {
    "name": "headers",
    "type": "array",
    "label": "Headers",
    "spec": [
      {
        "name": "key",
        "type": "text",
        "label": "Key"
      },
      {
        "name": "value",
        "type": "text",
        "label": "Value"
      }
    ],
    "help": "You don't have to add authorization headers; we already did that for you.",
    "default": [
      {
        "key": "Content-Type",
        "value": "application/json"
      }
    ]
  },
  {
    "name": "qs",
    "type": "array",
    "label": "Query string",
    "spec": [
      {
        "name": "key",
        "type": "text",
        "label": "Key"
      },
      {
        "name": "value",
        "type": "text",
        "label": "Value"
      }
    ]
  },
  {
    "name": "body",
    "type": "any",
    "label": "Body"
  }
]
```

*Interface*:

```json
[
  {
    "name": "body",
    "type": "any",
    "label": "Body"
  },
  {
    "name": "headers",
    "type": "collection",
    "label": "Headers"
  },
  {
    "name": "statusCode",
    "type": "number",
    "label": "Status code"
  }
]
```

### Watch posts (Instant trigger)

*Описание модуля*: Triggers when an event occurs related to a post.

*Communication*:

```json
{}
```

*Static parameters*:

```json
[
  {
    "name": "hook",
    "type": "hook:vane-posts",
    "label": "Webhook",
    "required": true
  }
]
```

*Mappable parameters*:

```json
[]
```

*Interface*:

```json
[
  {
    "name": "id",
    "type": "text",
    "label": "Post ID"
  },
  {
    "name": "groupId",
    "type": "text",
    "label": "Group ID"
  },
  {
    "name": "channelId",
    "type": "text",
    "label": "Channel ID"
  },
  {
    "name": "channelName",
    "type": "text",
    "label": "Channel name"
  },
  {
    "name": "platform",
    "type": "text",
    "label": "Network"
  },
  {
    "name": "content",
    "type": "text",
    "label": "Text"
  },
  {
    "name": "mediaUrl",
    "type": "text",
    "label": "Media URL"
  },
  {
    "name": "mediaKind",
    "type": "text",
    "label": "Media type"
  },
  {
    "name": "status",
    "type": "text",
    "label": "Status"
  },
  {
    "name": "scheduledAt",
    "type": "date",
    "label": "Scheduled at"
  },
  {
    "name": "sentAt",
    "type": "date",
    "label": "Sent at"
  },
  {
    "name": "attempts",
    "type": "number",
    "label": "Attempts"
  },
  {
    "name": "error",
    "type": "text",
    "label": "Error"
  },
  {
    "name": "url",
    "type": "text",
    "label": "Link to the published post"
  }
]
```

*Samples*:

```json
{
  "id": "33333333-3333-4333-8333-333333333333",
  "groupId": "44444444-4444-4444-8444-444444444444",
  "channelId": "11111111-1111-4111-8111-111111111111",
  "channelName": "My channel",
  "platform": "telegram",
  "content": "Hello from Vane",
  "mediaUrl": null,
  "mediaKind": null,
  "status": "sent",
  "scheduledAt": "2026-10-20T09:00:00.000Z",
  "sentAt": "2026-10-20T09:00:10.000Z",
  "attempts": 1,
  "error": null,
  "url": "https://t.me/mychannel/77"
}
```

В *Static parameters* тип `hook:vane-posts` — выбор вебхука из шага 4.

## 6. Проверка в сценарии

1. Создай новое подключение: вставь ключ `cpost_test_…` (ничего не публикуется и не списывается). Make проверит его запросом `GET /me`.
2. В модуле **Create a post** в поле *Channels* переключатель **Map** выключен: открывается выпадающий список каналов по именам. Если вместо него красная ошибка `[401]`, значит подключение в сценарии держит пустой ключ (правила 1 и 2).
3. *Publish at* должно быть в будущем.
4. Для **Watch posts**: нажми *Run once* и в Vane создай тестовый ключ-пост (ключ `cpost_test_…` вебхуки не вызывает, нужен `cpost_live_…`). После публикации поста сценарий получит пакет с датами.
5. *Run once*. С тестовым ключом ответ содержит `"test": true`; потом замени ключ на `cpost_live_…`.

## Частые ошибки

| Что видишь | Причина |
|---|---|
| `[401] Missing API key` под полем Channels или в модуле | подключение в сценарии держит пустой ключ: поле названо не `apiKey`, или подключение создано до правки. Создай новое |
| `[401] Invalid API key` | ключ неверный или отозван; ключи для видео (`cvid_`) не подходят |
| Выпадающего списка каналов нет, можно только вписать id | включён переключатель Map, или имя в `rpc://…` не совпадает с именем RPC |
| Нельзя подставить текст из предыдущего модуля | поля лежат в Static parameters, перенеси в Mappable |
| `[400] scheduledAt must be in the future` | время публикации уже прошло |
| `[402] … (quota_exceeded)` | исчерпан лимит постов тарифа |
