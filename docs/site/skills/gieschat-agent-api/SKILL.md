---
name: gieschat-agent-api
description: Build an app on GiesChat through the GiesChat Agent API (OpenAI-compatible) - create GiesChat agents with an app key, upload their documents, and chat with them from the app's server, for anyone or for Illinois-signed-in students. Use when adding a GiesChat-powered chatbot or tutor to a site or app, creating or updating its agents, passing users or Illinois sign-in tokens, continuing conversations, or fixing its 400, 401, 404 or 429 errors.
---

# GiesChat Agent API

GiesChat (https://gieschat.azurewebsites.net) runs AI agents for the Gies College of
Business at the University of Illinois. This app's **server** talks to GiesChat; GiesChat
stores the agents, their documents and the conversations.

- Base URL: `https://gieschat.azurewebsites.net/api/agents/v1`
- Full guide: https://gieschat.azurewebsites.net/docs/use-api.html

## Which key do you have?

Ask the professor which kind of key they made. Both start with `sk-` and are shown once.

- **App key** (most apps): made on GiesChat's **API keys** page (key icon in the left sidebar). This app
  creates its own agents with it and chats with any of them. Sections 1–4 below.
- **Agent key**: made in the Agent dashboard's **API access** dialog for one agent the
  professor built by hand (agent id: `agent_YOUR_AGENT_ID`). It can only chat with that
  agent, always as a signed-in student. See "Agent keys" at the end.

For an app key, also ask: **who can use the app?**

- **Anyone** (no sign-in): send the app's own id for each user in `user`.
- **Illinois sign-in**: the key holds the Application (client) ID of this app's Microsoft
  Entra app, and every chat sends the student's Illinois ID token (see "Illinois sign-in").

## Rules

- Call the API from the server only. Read the key from an environment variable
  (`GIESCHAT_API_KEY`). Never put it in browser code, the repo, logs or error messages.
- Every request sends `Authorization: Bearer <GIESCHAT_API_KEY>`.
- One key per app. Don't reuse another app's key.
- Send only the user's new message. GiesChat keeps the history and uses only the last
  `user` message; `system` and `assistant` messages are ignored. To change how an agent
  behaves, update its `instructions` (section 2).
- Tools (web search, MCP, Canvas, Outlook) are off for API agents and calls.

## 1. Models and agents

`GET /models` lists this key's agents (`"type": "agent"`) and the models an agent may use
(`"type": "model"`). Store each agent's id in the app's config or database once created;
don't create a new agent on every start-up.

## 2. Create and update agents

```python
import os, requests

BASE = "https://gieschat.azurewebsites.net/api/agents/v1"
HEADERS = {"Authorization": f"Bearer {os.environ['GIESCHAT_API_KEY']}"}

agent = requests.post(f"{BASE}/agents", headers=HEADERS, json={
    "name": "FIN 300 Flashcards",
    "instructions": "Quiz the student one flashcard at a time.",
    "model": "gpt-6-luna",                      # one of GET /models, type "model"
    "conversation_starters": ["Quiz me on NPV"],
}).json()
agent_id = agent["id"]                         # starts with agent_
```

Allowed fields: `name`, `description`, `instructions` (the prompt), `model` (required to
create), `model_parameters` (e.g. `{"temperature": 0.3}`; not `web_search`),
`conversation_starters`. Anything else answers `400 unsupported_field` with `param` naming
the field.

- `GET /agents` lists this key's agents; `GET /agents/{id}` reads one with its documents.
- `PATCH /agents/{id}` with the same fields updates it (GiesChat keeps versions).
- `DELETE /agents/{id}` deletes it.
- Agents another key or the professor made answer `404`.

## 3. Upload documents

```python
with open("syllabus.pdf", "rb") as f:
    doc = requests.post(f"{BASE}/files", headers=HEADERS,
                        data={"agent_id": agent_id}, files={"file": f}).json()
```

Same file types and size limits as GiesChat's agent builder, and at most 100 documents per agent. One document is read whole;
with two or more, GiesChat searches them per question. `GET /agents/{id}/files` lists the
documents this key uploaded; `DELETE /files/{file_id}` removes one.

## 4. Chat (OpenAI SDK, Responses API)

```python
from openai import OpenAI

client = OpenAI(base_url=BASE, api_key=os.environ["GIESCHAT_API_KEY"])

# Anyone key: pass the app's own id for this user (optional, but keeps users apart).
response = client.responses.create(
    model=agent_id, input=message, user=app_user_id,
    previous_response_id=previous_response_id,  # None for a new conversation
)

# Illinois sign-in key: send the student's ID token instead of user.
response = client.responses.create(
    model=agent_id, input=message,
    previous_response_id=previous_response_id,
    extra_headers={"X-GiesChat-User-Token": student_id_token},
)
# Store response.id per user and agent to continue the conversation.
print(response.output_text)
```

```js
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'https://gieschat.azurewebsites.net/api/agents/v1',
  apiKey: process.env.GIESCHAT_API_KEY,
});

export async function ask(agentId, message, appUserId, previousResponseId) {
  const response = await client.responses.create({
    model: agentId,
    input: message,
    user: appUserId,
    ...(previousResponseId ? { previous_response_id: previousResponseId } : {}),
  });
  return { text: response.output_text, id: response.id };
}
```

`POST /chat/completions` with `{"model": agent_id, "messages": [...]}` also works, with
`"stream": true` for server-sent events. Its `X-GiesChat-Conversation-Id` header (and
`conversation_id` in non-streamed bodies) is the id to send back as `conversation_id`.

Conversations: a key continues only conversations it started, with the same agent and the
same user (or student). An anyone key must not send `X-GiesChat-User-Token`: it is refused.

To read a past reply again, `GET /responses/{id}` with its `response.id`. With an anyone key,
add the same user's id as a query parameter (`?user=<app_user_id>`; leave it out only if the
chat was sent without `user`). With an Illinois key, send the student's token as usual.

## Illinois sign-in

Register the app in Microsoft Entra (University of Illinois directory), sign users in with
MSAL or any OIDC library, v2.0 endpoint, scopes `openid profile email` (`profile` is
required: GiesChat matches the student by `oid`). Send the **ID token**, not an access
token. It expires after about an hour; refresh the sign-in and send the new one. Never send
one student's token for another.

## Limits

- Daily cap: each app key may use 1,000,000 tokens a day (in + out), counted in Central
  time. At the cap, chats answer `429 daily_cap_reached` until midnight Central. Show users
  a friendly "the tutor is resting until tomorrow" message; don't retry.
- 300 chat calls a minute per key; 20 a minute per user or student (without `user`, only
  the key's limit applies).
- 60 agent/document calls a minute per key; 20 uploads a minute.
- Over a per-minute limit: `429 rate_limit_exceeded` with `Retry-After` in seconds. Show a
  short "try again in a minute" message rather than retrying in a loop.

## Errors

Errors use the OpenAI shape `{"error": {"message", "type", "code"}}`.

| Status | Code | Fix |
|---|---|---|
| 400 | `invalid_request` | GiesChat refused a value or couldn't read a document (empty, too large, unreadable); `message` says why. |
| 400 | `missing_file` | Send the document as multipart field `file`, together with `agent_id`. |
| 400 | `unsupported_field` | Only the allowed agent fields can be set; `param` names the bad one. |
| 400 | `model_not_allowed` / `missing_model` | Give the agent a model from `GET /models`. |
| 400 | `too_many_documents` | The agent holds 100 documents, the most allowed. Remove one first. |
| 400 | `invalid_user` | `user` must be a string of 1 to 128 characters. |
| 400 | `user_token_not_accepted` | Anyone key: send `user`, not a token. |
| 401 | `invalid_user_token` | Illinois key: token missing, expired, not an ID token, or issued to a different Entra app. Decode it: `aud` must be the key's app id, `iss` must end in `/v2.0`, and it must have `oid`. |
| 401 | `invalid_api_key` | Unknown or revoked key. Ask the professor for a new one. |
| 401 | `app_key_required` | Agent and document calls need an app key. |
| 404 | `agent_not_found` / `file_not_found` | This key didn't make that agent or upload that document. |
| 404 | `model_not_found` | In a chat, `model` must be one of this key's agents. |
| 404 | `response_not_found` | Reading a past reply: wrong id, another key or user, or (anyone key) that `user` never chatted. Check `?user=`. |
| 404 | `conversation_not_found` | Wrong id, or another key, agent or user. Start a new conversation. |
| 429 | `daily_cap_reached` | The key used today's tokens; it resets at midnight Central. |
| 429 | `rate_limit_exceeded` | Wait `Retry-After` seconds. |

## Agent keys

An agent key chats with `agent_YOUR_AGENT_ID` only, and every call sends
`X-GiesChat-User-Token` (Illinois sign-in above). Leave `model` as the agent id, or send an
allowed model id from `GET /models` to use another model for one call. It cannot create
agents or upload documents.

## Before you call it done

- The key is only in server-side environment settings, and `.env` files are gitignored.
- Agent ids are created once and stored, not re-created on every start.
- A real chat reaches the agent and gets a reply; a second message continues the same
  conversation (the agent remembers the first).
- Errors show users a clear message: sign in again (401), try again in a minute (429
  `rate_limit_exceeded`), or come back tomorrow (429 `daily_cap_reached`).
