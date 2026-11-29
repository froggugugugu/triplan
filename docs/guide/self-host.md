---
type: document
title: 本番セルフホスト手順
description: Docker Composeでweb（クライアント）・APIサーバー・PostgreSQLの3コンテナを立ち上げ、チームで使える本番構成を運用する手順。バックアップ・更新・トラブルシュートを含む。
tags: [guide, self-host, docker, operations]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "docker-compose.prod.yml・docker/（server.Dockerfile・client.Dockerfile・nginx.conf）・deploy/env.example・server/src/env.ts・server/src/scripts/create-admin.ts"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

## この手順でできること

開発用のクイックスタート（`npm run dev:postgres`）はNode.jsと2つのターミナルが必要な
「開発者の構成」です。この手順では**Dockerだけで完結する常駐構成**を立ち上げます。

```
ブラウザ ──→ web（nginx: 画面の配信 + /api/* の中継）──→ server（API）──→ db（PostgreSQL）
```

- ブラウザが接続するのは `web` だけ（既定: `http://localhost:8080`）。APIは同一オリジンの
  `/api/*` として中継されるため、CORS設定の悩みが構造的にありません
- データは名前付きボリューム `triplan-prod-db` に永続化されます

## 前提

- Docker（`docker compose` が使えること）。Node.jsは**不要**です
- リポジトリのクローン

## 手順

### 1. 環境変数を用意する

```bash
cp deploy/env.example deploy/prod.env
```

`deploy/prod.env` を開き、`change-me` の値を**必ず**置き換えます。

```bash
# ランダム値の生成（それぞれ別の値を使うこと）
openssl rand -hex 32
```

| 変数 | 説明 |
| --- | --- |
| `POSTGRES_PASSWORD` | DBパスワード（接続文字列にも自動で使われます） |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_PEPPER` | 認証トークンの署名用（16文字以上・別々の値） |
| `SSO_ENCRYPTION_KEY` | 暗号化鍵（64桁の16進数、`openssl rand -hex 32`） |
| `CORS_ORIGIN` | 公開オリジン。既定 `http://localhost:8080`。ドメインを当てる場合はそのURL |
| `WEB_PORT` | 公開ポート（既定8080） |

次は任意です（使う機能があるときだけ設定します）。

| 変数 | 説明 |
| --- | --- |
| `TASK_WEBHOOK_SECRET` | 外部ツールの完了同期Webhookの認証用（16文字以上。未設定なら受信は無効。[外部ツール連携](integration.md)） |
| `ASANA_ACCESS_TOKEN` | AsanaのWebhookを受けるときのタスク詳細取得用 |
| `NOTIFY_DIGEST_TIME` | 日次ダイジェストの送信時刻（`HH:MM`。未設定なら送信しない） |
| `APP_TIME_ZONE` | 業務タイムゾーン（IANA名。既定 `Asia/Tokyo`）。作業記録の「今日」と、予定が実績へ変わる日付の変わり目を決めます。`deploy/env.example` には載っていないため、変える場合は行を追加します |

`deploy/prod.env` はgit管理外です（誤ってコミットされない構成になっています）。

### 2. ビルドして起動する

```bash
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml up -d --build
```

初回はイメージのビルドに数分かかります。`server` は起動時にDBマイグレーションを
自動適用します（冪等なので再起動しても安全です）。

```bash
# 状態確認（3つとも Up になること）
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml ps
```

### 3. 管理者ユーザーを作成する

```bash
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml \
  exec server npm run db:seed-admin -- \
  --email=admin@example.com --name=管理者 --password=<8文字以上>
```

`http://localhost:8080` を開き、このアカウントでログインできれば完了です。
以降のユーザー追加は画面（管理画面 →「ユーザー」）から行えます。

- `--role=<ロール>` を付けるとadmin以外のロールで作成できます（既定はadmin）
- 既存アカウントのパスワードを再設定するときだけ `--reset-password` を付けます
- [マイワーク](my-work.md)（自分のアサイン・作業記録・担当タスク）を使うには、同じ画面で
  ログインユーザーに担当者を紐づけます

## バックアップとリストア

データはすべてPostgreSQLにあります。定期的にダンプを取ってください。

```bash
# バックアップ（プレーンSQL形式）
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml \
  exec db pg_dump -U postgres resource_manager > backup-$(date +%Y%m%d).sql

# リストア（空のDBに流し込む）
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml \
  exec -T db psql -U postgres resource_manager < backup-YYYYMMDD.sql
```

**バックアップは`pg_dump`を正としてください。** 管理画面の「データ管理」（JSONエクスポート/インポート・
スナップショット。admin限定）は、ブラウザ内（localStorage）のデータを読み書きする実装で、
postgresモードではサーバーのデータを対象にしません。

業務データだけをJSONで出し入れしたい場合は、サーバーのAPI（`GET /api/database/export`・
`POST /api/database/import`。adminのアクセストークンが必要、importは全置換）を直接呼びます。
ユーザー・監査ログ等は含みません。

## 更新手順

```bash
git pull
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml up -d --build
```

新しいイメージがビルドされ、コンテナが入れ替わります。DBマイグレーションは
`server` の起動時に自動適用されます。**更新前にバックアップを取る**ことを推奨します。

## 停止・削除

```bash
# 停止（データは保持される）
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml down

# データごと完全に削除する（元に戻せません）
docker compose --env-file deploy/prod.env -f docker-compose.prod.yml down -v
```

## HTTPS（ドメイン）で公開する場合

本構成はHTTP（社内ネットワーク・VPN内での利用）を想定しています。
インターネットへ公開する場合は、`web`（`WEB_PORT`）の手前にHTTPS終端を担う
リバースプロキシ（Caddy・nginx＋certbot・クラウドのLB等）を置き、
`deploy/prod.env` の `CORS_ORIGIN` を公開URL（`https://...`）へ変更してください。

## トラブルシュート

| 症状 | 確認すること |
| --- | --- |
| `POSTGRES_PASSWORD を設定し…` と表示されて起動しない | `--env-file deploy/prod.env` を付け忘れていないか。`deploy/prod.env` が存在するか |
| `server` が再起動を繰り返す | `docker compose ... logs server`。環境変数の検証エラー（`JWT_ACCESS_SECRET`が16文字未満・`SSO_ENCRYPTION_KEY`が64桁hexでない等）は起動時にfail-fastで表示されます |
| ログインできない（401） | 手順3の管理者作成を実行したか。メール・パスワードの打ち間違いがないか |
| ポート8080が使用中 | `deploy/prod.env` の `WEB_PORT` を変更して `up -d` し直す |
| 画面は出るがAPIエラーになる | `docker compose ... logs server` と、ブラウザ開発者ツールで `/api/health` の応答を確認 |
