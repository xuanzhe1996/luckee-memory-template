# Luckee Memory Card Pack Schema

## Top Level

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

## `mode`

- `append`: add cards; fails if an incoming card ID already exists in the command-line importer.
- `replace-deck`: remove cards in the same deck, then add incoming cards.
- `replace-all`: replace the whole card database. Use only when explicitly requested.

## `deck`

- `id`: stable deck ID, lowercase ASCII recommended.
- `title`: user-facing title.
- `kind`: `main`, `aux`, or `mnemonic`.

## Card Fields

Required:

```json
{
  "id": "main-demo-p001",
  "deck": "main-demo",
  "deckTitle": "主线｜演示资料",
  "type": "markdown",
  "question": "第1页逐页默写",
  "answer": "# 第1页\n\n## 必背要点\n- **示例概念**"
}
```

Optional but recommended:

```json
{
  "kind": "main",
  "mnemonic": "口诀：示例口诀",
  "chapter": "演示章节",
  "section": "小节名",
  "source": "source.pdf",
  "page": 1,
  "studyMode": "recite",
  "studyModeLabel": "背诵",
  "tags": ["tag"],
  "warnings": []
}
```

## Card Types

- `text`: short concept/list cards.
- `markdown`: page-level or structured cards with headings, lists, and tables.
- `essay`: long-form answer frameworks.

## Study Modes

- `recite`: formal recitation.
- `understanding-recite`: understand first, recite key terms accurately.
- `understand`: comprehension only.
- `name-recite`: memorize names/count/order.
- `name-recite+meaning-understand`: memorize names and understand meanings.

## Cloze Masking

The app hides Markdown bold text:

```markdown
项目章程包括 **项目目标**、**主要干系人**、**总体里程碑**。
```

Do not bold labels such as `定义：` or `口诀：` unless the label itself should be hidden.

## Mnemonic Separation

Good:

```json
{
  "answer": "**规划范围管理**、**收集需求**、**定义范围**。",
  "mnemonic": "口诀：规划收定。"
}
```

Avoid mixing the mnemonic into the formal answer as if it were the answer.

## OCR Warnings

Use `warnings` for uncertain OCR:

```json
{
  "warnings": ["Page 12 table header is partially unclear; verify against source image."]
}
```
