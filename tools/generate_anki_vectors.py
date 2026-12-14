#!/usr/bin/env python3
"""Regenerate offline fixtures via the official Anki Rust/Python backend.

Run in a disposable venv with anki==26.11. Does not read a user collection.
Only the generator needs Python/Anki; normal Go tests consume the JSON.
"""
import json
import os
import tempfile
import time
from importlib.metadata import version
from pathlib import Path

assert version("anki") == "26.11"
# Rust reads this once. Disable randomness, but not scheduling or FSRS.
os.environ["ANKI_TEST_MODE"] = "1"
# Keep real-time calls away from the day boundary regardless of the runner.
hour = time.gmtime().tm_hour
os.environ["TZ"] = "Etc/GMT%+d" % (hour - 12) if hour != 12 else "UTC"
time.tzset()
from anki.collection import Collection

GRADES = ["again", "hard", "good", "easy"]
CUSTOM_V5 = [0.45,1.18385,3.173,15.69105,7.1949,0.5345,1.4604,0.0046,1.54575,
             0.1192,1.01925,1.9395,0.11,0.29605,2.2698,0.2315,2.9898,0.51655,0.6621]

def observe(state):
    if state.HasField("review"):
        target = state.review
        kind, days, seconds, left = "review", target.scheduled_days, 0, 0
    else:
        if state.HasField("learning"):
            kind, target = "learning", state.learning
        else:
            kind, target = "relearning", state.relearning.learning
        days, seconds, left = 0, target.scheduled_secs, target.remaining_steps
    return dict(state=kind, days=days, seconds=seconds, remaining=left,
                stability=target.memory_state.stability, difficulty=target.memory_state.difficulty)

def observe_path(col, retention, steps, weights, path):
    config = col.decks.get_config(1)
    assert config["new"]["delays"] == [1.0, 10.0]
    config["lapse"]["delays"] = steps
    config["desiredRetention"] = retention
    config["fsrsParams5"] = weights
    col.decks.update_config(config)
    note = col.new_note(col.models.current())
    note["Front"], note["Back"] = str(path), "example"
    col.add_note(note, 1)
    card = note.cards()[0]
    samples = []
    for elapsed, grade in path:
        if elapsed:
            card.last_review_time = int(time.time()) - elapsed * 86400
            card.due = col.sched.today + card.ivl - elapsed
            col.update_card(card)
        card.start_timer()
        states = col._backend.get_scheduling_states(card.id)
        options = {g:observe(getattr(states,g).normal) for g in GRADES}
        col.sched.answerCard(card, grade)
        samples.append(dict(elapsed=elapsed, grade=GRADES[grade-1], options=options,
                            storedS=card.memory_state.stability, storedD=card.memory_state.difficulty,
                            lapses=card.lapses))
    return dict(retention=retention, relearning=steps, weights=weights, samples=samples)

def main():
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(tmp + "/test.anki2")
        try:
            col.set_config("fsrs", True)
            assert col.decks.get_config(1)["lapse"]["delays"] == [10.0]
            data = [
                observe_path(col, .9, [10], [], [(0,1),(0,2),(0,3),(0,2),(0,3),(1,1),(0,2),(0,3),(10,4)]),
                observe_path(col, .9, [10], [], [(0,4),(8,2),(14,3),(60,4),(241,1),(0,1),(0,4)]),
                observe_path(col, .85, [7,15], [], [(0,3),(0,3),(4,1),(0,3),(0,3),(21,3)]),
                observe_path(col, .97, [10], [], [(0,2),(0,3),(0,3),(14,1),(0,3),(1,3)]),
                observe_path(col, .9, [10], CUSTOM_V5, [(0,3),(0,3),(6,3),(32,1),(0,3),(12,2)]),
            ]
        finally:
            col.close()
    target = Path(__file__).resolve().parents[1] / "backend/internal/study/testdata/anki-26.11.json"
    target.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(sum(len(case["samples"]) for case in data), "answer sets of four choices")

if __name__ == "__main__":
    main()
