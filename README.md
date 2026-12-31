# My Personal Blog (Astro)

## Prerequisites

- Node.js 20+
- pnpm
- Docker Desktop (for container run)

## Environment Variables

Copy `.env.example` to `.env` for local development or `.env.runtime` for Docker Compose.
Set `PB_URL`, `PB_SERVICE_EMAIL` and `PB_SERVICE_PASSWORD` at runtime for the
server's `blog_service_accounts` login. Use a separate instance for development.

## Blog comments

`/api/comments` lists comments by published post slug and accepts new comments
and replies. Email stays in PocketBase. The service account can list, view and
create `blog_comments`. Only administrators can edit or delete records.

To initialize a new instance, create the `blog_service_accounts` auth collection
and provision the server login first. Run the following once with `PB_URL` and
a temporary superuser `PB_MIGRATION_TOKEN` in the migration shell only.

```sh
node scripts/migrate-comments.mjs < comments.json
```

Use a JSON array of rows with `id`, `created_at`, `name`, `email`, `post_slug`,
`body` and nullable numeric `parent`, or `[]` for an empty installation. Keep
exports outside the repository. The importer creates the collection, maps old
slugs, inserts parents before replies and verifies each record. Rerunning with
a fresh export picks up late submissions and stops on conflicting records.

## Run Locally

```bash
pnpm install
pnpm run dev
```

Open: `http://localhost:4321`

## Build Locally

```bash
pnpm run build
pnpm run preview
```

Open: `http://localhost:4321`

## Run with Docker (Compose)

```bash
docker compose up -d --build
```

Open: `http://localhost:8080`

Stop:

```bash
docker compose down
```

## Run with Docker (Manual)

```bash
docker build -t smn-blog:latest .
docker run -d --name smn-blog --env-file .env.runtime -p 8080:80 smn-blog:latest
```

Stop/remove:

```bash
docker stop smn-blog
docker rm smn-blog
```
