"""Rebuild model.json from datas.txt for the browser front end.

The model is a second-order character Markov chain. Symbol indices:
    0   START
    1   END
  2..   letters from MODEL["alphabet"]

A state is the last two symbols (START or a letter), compacted by mapping
START -> 0 and letter symbol -> symbol - 1. Row layout is
    ((prevprev * state_symbols + prev) * symbols + target)
so the browser can read a row with a single slice of the flat array.
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "datas.txt"
OUTPUT = ROOT / "model.json"


def main() -> None:
    with SOURCE.open(encoding="utf-8") as handle:
        words = [line.rstrip("\r\n") for line in handle if line.strip()]

    alphabet = "".join(sorted(set("".join(words))))
    symbol = {ch: index + 2 for index, ch in enumerate(alphabet)}
    state_symbols = len(alphabet) + 1  # START plus every letter
    symbols = state_symbols + 1  # plus END
    counts = [0] * (state_symbols * state_symbols * symbols)

    for word in words:
        seq = [0, 0] + [symbol[ch] for ch in word] + [1]
        for t in range(2, len(seq)):
            prevprev, prev, target = seq[t - 2], seq[t - 1], seq[t]
            pp = 0 if prevprev == 0 else prevprev - 1
            p = 0 if prev == 0 else prev - 1
            counts[(pp * state_symbols + p) * symbols + target] += 1

    model = {
        "version": 1,
        "source": SOURCE.name,
        "words": len(words),
        "alphabet": alphabet,
        "state_symbols": state_symbols,
        "symbols": symbols,
        "counts": counts,
    }
    OUTPUT.write_text(
        json.dumps(model, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"wrote {OUTPUT.name}: {len(words):,} words, "
        f"{state_symbols ** 2:,} states, {len(counts):,} counts, "
        f"{OUTPUT.stat().st_size / 1024:.1f} KiB"
    )


if __name__ == "__main__":
    main()
