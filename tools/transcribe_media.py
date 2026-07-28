from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".analysis_python"))

from faster_whisper import WhisperModel


def format_timestamp(seconds: float) -> str:
    total = int(seconds)
    return f"{total // 60:02d}:{total % 60:02d}"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("media", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", default="base")
    parser.add_argument("--language")
    args = parser.parse_args()

    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        str(args.media),
        language=args.language,
        beam_size=5,
        vad_filter=True,
        condition_on_previous_text=True,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8") as handle:
        handle.write(
            f"language={info.language} probability={info.language_probability:.3f}\n"
        )
        for segment in segments:
            line = (
                f"[{format_timestamp(segment.start)}–"
                f"{format_timestamp(segment.end)}] {segment.text.strip()}"
            )
            print(line, flush=True)
            handle.write(line + "\n")


if __name__ == "__main__":
    main()
