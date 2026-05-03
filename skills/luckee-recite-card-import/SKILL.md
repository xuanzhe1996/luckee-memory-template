---
name: luckee-recite-card-import
description: Convert PDFs, DOCX, spreadsheets, OCR text, screenshots, study notes, or exam materials into a Luckee Memory JSON card pack that can be imported into the Luckee Memory recitation app. Use when asked to make 背诵卡, 题库导入 JSON, Luckee Memory cards, cloze cards, or separate formal answers from 口诀/助记.
---

# Luckee Recite Card Import

Use this skill to turn study materials into a single UTF-8 JSON card pack that Luckee Memory can import from the Manage page or with `scripts/import_card_pack.py`.

## Load The Schema

Before producing the final JSON, read:

- `references/card_pack_schema.md`

Use the example in:

- `examples/demo_card_pack.json`

## Workflow

1. Inspect every provided source file. For PDFs, process every page; do not skip image-only pages.
2. Extract selectable text and OCR text from screenshots, scans, diagrams, and image-heavy pages when possible.
3. Remove covers, watermarks, repeated headers/footers, publisher slogans, page numbers, blank dividers, and branding-only pages.
4. Split content into useful cards:
   - Use `text` for short definitions, lists, steps, formulas, 输入输出与关键要点, names, and atomic concepts.
   - Use `markdown` for page-level PDF/OCR cards, tables, diagrams, or multi-section notes.
   - Use `essay` for long-form answer frameworks, cases, or thesis-style outputs.
5. Keep formal recitation content in `answer`.
6. Put 口诀、顺口溜、谐音、记忆技巧 in `mnemonic`; do not let mnemonic replace the formal answer.
7. Add Markdown `**bold**` around exact words or clauses that should be hidden as cloze masks.
8. Preserve provenance with `source`, `page`, `chapter`, `section`, `tags`, and `warnings` when useful.
9. Validate every card has stable `id`, `deck`, `deckTitle`, `type`, `question`, and `answer`.

## Deck Modes

Use:

- `append` to add a new deck.
- `replace-deck` to replace one deck safely.
- `replace-all` only when the user explicitly asks to wipe all existing cards.

Prefer `replace-deck` for updated versions of the same material.

## Card ID Rules

IDs must be stable across repeated imports. Use lowercase ASCII with dashes where practical:

```text
{deck-id}-p{page-number}
{deck-id}-{short-topic}
```

If generating from many atomic points, include a deterministic index or short hash. Never use a random ID if the card may be updated later.

## Output

Produce one `.json` file shaped like:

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

Final response should report:

- output file path
- card count
- source files/pages covered
- skipped cover/branding pages
- OCR uncertainty or warnings

Do not include private source text in chat when a file output is more appropriate.
