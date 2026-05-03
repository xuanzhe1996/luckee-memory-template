# Luckee Memory 脱敏模板

这是一个私人背诵软件模板，已经移除真实题库、复习记录、OCR 缓存、原始资料路径、Cloudflare 账号信息和数据库 ID。

## 本地运行

```bash
npm install
npm run dev
```

打开：

```text
http://127.0.0.1:4173
```

如果想启用访问密码：

```bash
ACCESS_PASSWORD=your-password ACCESS_SESSION_SECRET=replace-with-a-long-random-string npm run dev
```

## 导入卡片

卡片包是一个 UTF-8 JSON 文件：

```json
{
  "version": 1,
  "mode": "append",
  "deck": {
    "id": "main-custom",
    "title": "主线｜自定义资料",
    "kind": "main"
  },
  "cards": []
}
```

验证：

```bash
python3 scripts/import_card_pack.py imports/luckee_card_pack_template.json --dry-run
```

导入：

```bash
python3 scripts/import_card_pack.py path/to/card_pack.json
```

也可以在网页里打开“管理题库”，直接导入 JSON。

## 卡片字段

必填字段：

- `id`: 稳定唯一 ID，重新导入时不要随意改变。
- `deck`: 题库 ID。
- `deckTitle`: 题库显示名。
- `type`: `text`、`markdown` 或 `essay`。
- `question`: 问题。
- `answer`: 答案正文。

常用可选字段：

- `mnemonic`: 口诀/辅助记忆，和正式答案分开。
- `chapter`: 章节。
- `source`: 来源文件名。
- `page`: 页码。
- `studyMode`: `recite`、`understanding-recite`、`understand`、`name-recite`。
- `studyModeLabel`: 中文显示名。
- `tags`: 标签数组。
- `warnings`: OCR 或整理疑点。

遮盖规则：在 `answer` 里用 Markdown `**加粗**` 标出需要遮盖背诵的词句。

## Cloudflare Pages + D1

1. 复制 `wrangler.toml.example` 为 `wrangler.toml`。
2. 创建 D1 数据库并填入自己的 `database_id`。
3. 运行迁移：

```bash
npx wrangler d1 migrations apply luckee_memory --remote
```

4. 设置访问密码：

```bash
npx wrangler pages secret put ACCESS_PASSWORD --project-name luckee-memory
npx wrangler pages secret put ACCESS_SESSION_SECRET --project-name luckee-memory
```

5. 部署：

```bash
npx wrangler pages deploy public --project-name luckee-memory
```

首次部署后，登录网页的“管理题库”页面，可以点“同步静态卡片”把 `public/data/cards.json` 写入 D1；也可以直接导入 Skill 生成的 JSON 卡片包。

## 隐私说明

这个模板只包含演示卡片。公开或交给他人时，不要加入：

- 真实 `data/cards.json`
- 真实 `public/data/cards.json`
- 真实 `data/memory.json`
- OCR 缓存
- 原始资料路径
- `.wrangler/`
- 真实 Cloudflare 账号、数据库 ID、API Token、访问密码

`skills/luckee-recite-card-import/` 中有一份可交给其他 AI 使用的 Skill，用来把 PDF、DOCX、Excel、OCR 文本等资料整理成可一键导入本软件的卡片包。
