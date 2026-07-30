"""Import Open English WordNet into RecallLoop PostgreSQL.

Each WordNet sense becomes one dictionary row so definitions, examples,
synonyms, and subcategorization frames remain tied to their exact sense.
"""

from __future__ import annotations

import argparse
import json
import os
import time
from collections.abc import Iterable

import psycopg
import wn


SOURCE_NAME = "Open English WordNet"
SOURCE_URL = "https://en-word.net/"
LICENSE_ID = "CC-BY-4.0"
ATTRIBUTION = "Open English WordNet by the Open English WordNet Community."

UPSERT_SQL = """
INSERT INTO dictionary_entries (
  id, lemma, part_of_speech, definition, examples, syntactic_frames,
  synonyms, source_name, source_version, source_url, license_id, attribution
) VALUES (
  %(id)s, %(lemma)s, %(pos)s, %(definition)s,
  %(examples)s::jsonb, %(frames)s::jsonb, %(synonyms)s::jsonb,
  %(source_name)s, %(source_version)s, %(source_url)s,
  %(license_id)s, %(attribution)s
)
ON CONFLICT (id) DO UPDATE SET
  lemma = EXCLUDED.lemma,
  part_of_speech = EXCLUDED.part_of_speech,
  definition = EXCLUDED.definition,
  examples = EXCLUDED.examples,
  syntactic_frames = EXCLUDED.syntactic_frames,
  synonyms = EXCLUDED.synonyms,
  source_version = EXCLUDED.source_version,
  source_url = EXCLUDED.source_url,
  license_id = EXCLUDED.license_id,
  attribution = EXCLUDED.attribution,
  updated_at = now()
"""


def unique(values: Iterable[str]) -> list[str]:
    return list(dict.fromkeys(value.strip() for value in values if value.strip()))


def json_array(values: Iterable[str]) -> str:
    return json.dumps(unique(values), ensure_ascii=False)


def rows(wordnet: wn.Wordnet, source_version: str):
    for word in wordnet.words():
        lemma = word.lemma()
        for sense in word.senses():
            synset = sense.synset()
            definition = synset.definition()
            if not definition:
                continue
            examples = unique([*sense.examples(), *synset.examples()])
            synonyms = [
                synonym
                for synonym in synset.lemmas()
                if synonym.casefold() != lemma.casefold()
            ]
            yield {
                "id": sense.id,
                "lemma": lemma,
                "pos": word.pos,
                "definition": definition,
                "examples": json_array(examples),
                "frames": json_array(sense.frames()),
                "synonyms": json_array(synonyms),
                "source_name": SOURCE_NAME,
                "source_version": source_version,
                "source_url": SOURCE_URL,
                "license_id": LICENSE_ID,
                "attribution": ATTRIBUTION,
            }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--database-url",
        default=os.environ.get("DATABASE_URL"),
        required=os.environ.get("DATABASE_URL") is None,
    )
    parser.add_argument(
        "--lexicon",
        default=os.environ.get("OEWN_LEXICON", "oewn:2025"),
    )
    parser.add_argument(
        "--data-url",
        default=os.environ.get("OEWN_DATA_URL"),
        help="Official WN-LMF URL; defaults to the Wn project index.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=int(os.environ.get("OEWN_IMPORT_LIMIT", "0")),
        help="0 imports all entries; useful for a small smoke test.",
    )
    parser.add_argument(
        "--skip-download",
        action="store_true",
        default=os.environ.get("OEWN_SKIP_DOWNLOAD") == "true",
    )
    args = parser.parse_args()

    if not args.skip_download:
        source = args.data_url or args.lexicon
        print(f"Downloading {source}...")
        for attempt in range(1, 4):
            try:
                wn.download(source, progress_handler=None)
                break
            except Exception:
                if attempt == 3:
                    raise
                delay = attempt * 3
                print(f"Download failed; retrying in {delay} seconds...")
                time.sleep(delay)

    wordnet = wn.Wordnet(args.lexicon)
    batch: list[dict[str, object]] = []
    imported = 0
    with psycopg.connect(args.database_url) as connection:
        with connection.cursor() as cursor:
            for row in rows(wordnet, args.lexicon.split(":", 1)[-1]):
                batch.append(row)
                if len(batch) >= 1_000:
                    cursor.executemany(UPSERT_SQL, batch)
                    connection.commit()
                    imported += len(batch)
                    print(f"Imported {imported:,} senses")
                    batch.clear()
                if args.limit and imported + len(batch) >= args.limit:
                    break
            if batch:
                cursor.executemany(UPSERT_SQL, batch)
                connection.commit()
                imported += len(batch)

    print(f"Done. Imported {imported:,} Open English WordNet senses.")


if __name__ == "__main__":
    main()
