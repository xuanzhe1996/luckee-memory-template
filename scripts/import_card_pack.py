#!/usr/bin/env python3
import argparse
import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CARDS_FILE = ROOT / "data" / "cards.json"
PUBLIC_CARDS_FILE = ROOT / "public" / "data" / "cards.json"
REQUIRED = {"id", "deck", "deckTitle", "type", "question", "answer"}
VALID_TYPES = {"text", "markdown", "essay", "pdf-page"}
VALID_MODES = {"append", "replace-deck", "replace-all"}


def stable_id(card):
    raw = "|".join([
        str(card.get("deck", "")),
        str(card.get("source", "")),
        str(card.get("page", "")),
        str(card.get("question", "")),
    ])
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def read_json(path):
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as file:
        json.dump(value, file, ensure_ascii=False, indent=2)
        file.write("\n")


def normalize_pack(pack):
    if isinstance(pack, list):
        pack = {"version": 1, "mode": "append", "deck": {}, "cards": pack}
    if not isinstance(pack, dict):
        raise ValueError("Import pack must be a JSON object or array")

    mode = pack.get("mode", "append")
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported mode: {mode}")

    deck = pack.get("deck") or {}
    cards = pack.get("cards")
    if not isinstance(cards, list) or not cards:
        raise ValueError("Import pack must contain a non-empty cards array")

    normalized = []
    seen = set()
    for index, card in enumerate(cards, start=1):
        if not isinstance(card, dict):
            raise ValueError(f"Card #{index} is not an object")
        card = dict(card)
        card.setdefault("deck", deck.get("id", "main-custom"))
        card.setdefault("deckTitle", deck.get("title", card["deck"]))
        card.setdefault("type", "markdown")
        card.setdefault("kind", deck.get("kind", "main"))
        card.setdefault("id", stable_id(card))

        missing = sorted(field for field in REQUIRED if not card.get(field))
        if missing:
            raise ValueError(f"Card #{index} missing required fields: {', '.join(missing)}")
        if card["type"] not in VALID_TYPES:
            raise ValueError(f"Card #{index} has unsupported type: {card['type']}")
        if card["id"] in seen:
            raise ValueError(f"Duplicate card id in import pack: {card['id']}")
        seen.add(card["id"])
        normalized.append(card)

    return mode, deck, normalized


def merge_cards(existing, mode, deck, incoming):
    if mode == "replace-all":
        return incoming
    if mode == "replace-deck":
        deck_ids = {card["deck"] for card in incoming}
        if deck.get("id"):
            deck_ids.add(deck["id"])
        kept = [card for card in existing if card.get("deck") not in deck_ids]
        return kept + incoming

    by_id = {card.get("id"): card for card in existing}
    result = list(existing)
    for card in incoming:
        if card["id"] in by_id:
            raise ValueError(f"Card id already exists; use replace-deck if replacing: {card['id']}")
        result.append(card)
    return result


def main():
    parser = argparse.ArgumentParser(description="Import a Luckee Memory card pack JSON file.")
    parser.add_argument("pack", type=Path, help="Path to card pack JSON")
    parser.add_argument("--dry-run", action="store_true", help="Validate and report without writing")
    args = parser.parse_args()

    pack = read_json(args.pack)
    mode, deck, incoming = normalize_pack(pack)
    existing = read_json(CARDS_FILE) if CARDS_FILE.exists() else []
    merged = merge_cards(existing, mode, deck, incoming)

    print(f"Mode: {mode}")
    print(f"Incoming cards: {len(incoming)}")
    print(f"Existing cards: {len(existing)}")
    print(f"Final cards: {len(merged)}")

    if args.dry_run:
        return

    backup = CARDS_FILE.with_suffix(".json.bak")
    if CARDS_FILE.exists():
        shutil.copy2(CARDS_FILE, backup)
        print(f"Backup: {backup}")

    write_json(CARDS_FILE, merged)
    write_json(PUBLIC_CARDS_FILE, merged)
    print(f"Wrote: {CARDS_FILE}")
    print(f"Wrote: {PUBLIC_CARDS_FILE}")


if __name__ == "__main__":
    main()
