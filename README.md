# GiesChat

**The AI workspace for Gies College of Business students, faculty and staff.**

GiesChat is the University of Illinois Gies College of Business deployment of
[LibreChat](https://github.com/danny-avila/LibreChat). Students chat, study and
build. Faculty create class agents, see how their students use them, and share
them wherever the class lives. Everyone signs in with their Illinois account,
and there is nothing to install.

[Open GiesChat](https://gieschat.azurewebsites.net) ·
[Documentation](https://gieschat.azurewebsites.net/docs/) ·
[Report an issue](https://github.com/gies-ai-hub/GiesChat/issues)

## Contents

- [What's new](#whats-new)
- [Features for students](#features-for-students)
- [Features for faculty](#features-for-faculty)
- [Connected apps](#connected-apps)
- [Platform](#platform)
- [Quick start](#quick-start)
- [Testing](#testing)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [License](#license)

## What's new

Newest first. The monthly notes also go out as "What's new in GiesChat"
emails, drafted in `config/updates/`.

**December 2026**

- **One link for the class:** turn on "Anyone with the link can chat" and any
  signed-in student who opens an agent's link can use it.
- **Agent icons:** GiesChat draws four from the agent's name and description.
- **More model choices:** Auto picks GPT-6 Luna or GPT-6.2 Sol for each
  message, and agents can run on Grok 4.7.
- **Bug report emails:** tick "Email me when this is fixed" when you report a
  problem.
- **Unreadable documents are marked** in the agent builder.
- **Transcripts:** turn on "Let instructors read students' conversations"
  for an agent, then read its conversations under Student progress. Students
  see a line in the chat saying their instructor can read it.
- **PDFs read right:** PDFs added to an agent (up to 30 pages) are read the
  way they look, so Canvas pages saved as PDF no longer come through as
  unreadable text.
- **Agents through the API:** a key from the new API keys page lets your
  code create agents, give them documents and chat with them. GiesChat runs
  them.
- **On the Agent dashboard:** pick one agent above the charts to see only
  its numbers, give an agent more than one owner, or transfer it to someone.
- **Save a conversation as a PDF,** with the date and time of each message.
- **Import from Canvas:** pick the course's tabs first (Syllabus,
  Announcements, Modules, Assignments, Discussions, Files, Pages), then the
  items inside them, and send them to an agent with one bookmark. Items
  students can't see start unticked, and Pages and other documents can be saved
  as HTML or PDF.
- **Update notice:** a page left open, including an agent embedded in Canvas,
  asks you to reload once a newer GiesChat is deployed. It never reloads on its
  own.
- **Prompt builder:** describe what an agent should do, answer two or three
  questions, and GiesChat writes the instructions.
- **Suggested questions:** up to four one-click questions for students.
  Write them yourself, or generate them from the agent's instructions and
  documents.
- **More on the dashboard:** a tour of the Agent dashboard, a Copy link
  button for each agent, and the bug button inside Canvas embeds.
- **Faster and easier to use:** faster answers from agents with many
  documents, and new class-agent models (GPT-6.2 Sol, GPT-6.1 Terra). The 32
  most serious accessibility problems are fixed.

**November 2026**

- **Weekly email** about your agents, with a "Send me a test" button.
- **Agent API:** run an agent inside your own course site. Students sign in
  with their Illinois account.
- **The Agent dashboard is open to everyone** with a GiesChat account.
- **More documents:** agents can now hold up to 100.

**October 2026**

- **Websites:** an agent can learn from a course website (up to 50 pages,
  re-checked every night).
- **Pictures count:** photos of tables and charts are read into text.
- **Drafts stay current:** TA drafts keep up with the author's changes.
- **Renamed:** the class dashboard is now the Agent dashboard.
- **New default model:** chat runs on GPT-6 Luna.

## Features for students

### Chat with GPT-6 Luna

Ask anything and attach your readings: PDFs, Word and text files, and photos of
tables and charts.

### Course Tutors and Career Prep

The agent marketplace holds Socratic tutor agents for Gies courses, built on
each course's reference material. They guide students to an answer rather than
handing it over. Career Prep agents help students practice interviews and
tighten a résumé before recruiting season.

### PowerPoint decks

Turn an outline into an Illinois-branded PowerPoint in chat. Preview it, ask
for changes, and download the `.pptx`.

### App Builder

Describe an app in plain words and get a working prototype on Replit, running
in the chat's preview panel. It needs a free personal Replit account for now.

### Help when you need it

A guided tour shows first-time users around. The bug button files a report
with the context needed to fix it.

## Features for faculty

Everything in this section lives on the **Agent dashboard** (`/admin`). It is
built around teaching, but anyone with a GiesChat account can use it, and a
built-in tour walks through it.

### Build a class agent

- Write the instructions yourself, or let the **prompt builder** write them
  from a short description.
- Add up to four **suggested questions**, or generate them from the
  instructions and documents.
- Pick the model: a GPT-6 model or Claude 5.5.
- Add up to 100 documents. Photos of tables and charts are read into text.
- **File Context:** add documents from your computer, or **import them from
  Canvas** with one bookmark. The bookmark reads your course with your own
  Canvas login and needs no token. You choose the tabs, then the items in
  them, and items students can't see start unticked.
- **Websites:** paste an address. GiesChat saves a clean copy of up to 50
  pages and re-checks it every night.

### See how your class uses it

- Usage for each agent, with a drill-down for each student.
- Class analytics: conversations per day, what students ask, and how many come
  back. Every chart has a data table.
- **Weekly email:** an AI summary of your agents' week, sent on the day and
  hour you pick, to up to 10 Illinois addresses.

### Work on it together

- **Collaborators** edit a private draft and share a no-login test link.
- The author or a **co-admin** posts a draft to the live agent. Every change is
  versioned.

### Put it where students already are

- **Share with your class** inside GiesChat.
- **Embed it in Canvas** with an iframe link. Open it to anyone with the link,
  or only to Illinois accounts, in a light or dark theme.
- **Agent API:** a course site with its own backend can call one agent through
  OpenAI-compatible routes, with a key that works only for that agent.

## Connected apps

Users connect their own accounts through MCP servers configured in
`librechat.yaml`:

| App                   | What it gives GiesChat                                        |
| --------------------- | ------------------------------------------------------------- |
| Canvas                | Your courses through the Illinois Canvas API                  |
| Microsoft 365 Outlook | Read-only mail, calendar and contacts (students only for now) |
| Granola               | Read-only meeting notes, transcripts and summaries            |
| PowerPoint            | Deck generation and `.pptx` download                          |
| Replit                | The App Builder                                               |

## Platform

- **Illinois SSO** (Microsoft Entra), so each person is their own user.
- **Runs on Azure:** App Service, Azure Cosmos DB for MongoDB, Blob storage for
  uploads, a hosted RAG API for document search, and Azure Communication
  Services for email.
- **Accessibility:** a full accessibility audit ran in November 2026, and all
  32 serious findings are fixed.
- **Public landing page** at `/welcome` and a **documentation site** at
  `/docs`.
- **What's new emails** announce major changes, with a short clip of each.
- **Brainstorm Rooms** (multi-user rooms with an `@ai` participant) are built
  but switched off. Turn them on with `interface.brainstormRooms` in
  `librechat.yaml`.

## Quick start

**Prerequisites:** Node.js 24 (`v24.16.0`), MongoDB (local or hosted), and
optionally Docker for the RAG API and MeiliSearch.

```bash
npm ci
npm run build            # build all workspaces with Turborepo
cp .env.example .env     # then fill it in
```

Required secrets include `MONGO_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`,
`CREDS_KEY` (64 hex characters), `CREDS_IV` (32 hex characters) and
`MEILI_MASTER_KEY`. `DOMAIN_CLIENT` and `DOMAIN_SERVER` must match the URL the
app is served from. Never commit real secrets.

App configuration (endpoints, MCP servers and feature flags) lives in
`librechat.yaml`. If users see `AADSTS50011` while connecting Outlook, see
`infra/ms365-mcp/README.md`.

```bash
npm run backend:dev      # API with file watching, http://localhost:3080
npm run frontend:dev     # frontend with hot reload, http://localhost:3090
```

After changing a shared package, rebuild it, e.g. `npm run build:data-provider`.
`npm run smart-reinstall` reinstalls and rebuilds when dependencies change.

To try **Import from Canvas** without a real course, run
`node scripts/fake-canvas.js`. It serves a fake course at
`http://localhost:3092/courses/350`.

## Testing

Tests use Jest and run from each workspace's directory:

```bash
cd packages/api && npx jest <pattern>
cd api && npx jest <pattern>
cd client && npx jest <pattern>
```

Backend tests use `mongodb-memory-server`, a real in-memory MongoDB, instead of
mocked database calls.

## Deployment

Pushing to `main` deploys production at
[gieschat.azurewebsites.net](https://gieschat.azurewebsites.net). Pushing to
`staging` deploys the staging slot. The workflow is
`.github/workflows/azure-deploy.yml`. It builds the Docker image and runs only
when app code, `librechat.yaml` or the docs site changes. A change to this
README alone does not deploy.

## Project structure

| Workspace                | Purpose                                                      |
| ------------------------ | ------------------------------------------------------------ |
| `api`                    | Express server, thin JavaScript wrappers over `packages/api` |
| `packages/api`           | Backend logic (TypeScript)                                   |
| `packages/data-schemas`  | Mongoose models and schemas                                  |
| `packages/data-provider` | Shared API types, endpoints and data service                 |
| `client`                 | React frontend                                               |
| `packages/client`        | Shared frontend components and utilities                     |
| `docs/site`              | The `/docs` site (static HTML)                               |
| `infra`                  | Hosted MCP servers (PowerPoint, Microsoft 365)               |

## License

GiesChat is derived from LibreChat and distributed under the same license. See
the upstream [LibreChat](https://github.com/danny-avila/LibreChat) project for
license terms and full platform documentation.
