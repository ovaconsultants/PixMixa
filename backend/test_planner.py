import asyncio
import json
from pathlib import Path
import unittest
from threading import Event

from planner import Instruction, generate, targets, validate

cases = [
    ("Remove the person.", "remove", "1"),
    ("Get rid of the person.", "remove", "1"),
    ("Delete that guy.", "remove", "1"),
    ("Erase the person behind me.", "remove", "1"),
    ("Make the person disappear.", "remove", "1"),
    (
        "I don't want the chair in this picture.",
        "remove",
        str(targets.index("chair") + 1),
    ),
    ("Change the background to a beach.", "background", "beaches"),
    ("Use my uploaded photo as the background.", "background", "Image"),
    ("Make this photo brighter.", "adjust", "Brightness"),
    ("Undo what you just did.", "undo", None),
    (
        "keep the left person and change background to New Year",
        "background",
        "new-year",
    ),
    ("remove background and add new year background", "background", "new-year"),
    ("Get rid of the guy on the left", "remove", "1"),
    ("Make the background brighter", "adjust", "bgLight"),
    ("Actually, make it a little darker", "adjust", "bgLight"),
    ("Can you get that ugly thing out of my photo?", "clarify", None),
]


class PlannerTest(unittest.TestCase):
    def test_target_ids_match_editor(self):
        catalog = Path(__file__).resolve().parents[1] / "frontend" / "targets.json"
        if not catalog.is_file():
            self.skipTest("Frontend not included in this deployment")
        self.assertEqual(targets, json.loads(catalog.read_text(encoding="utf-8")))

    def test_grounding(self):
        raw = '[["remove","person","right"],["background","gardens"]]'
        self.assertEqual(validate(raw, "remove the right one")[0]["position"], "right")
        self.assertEqual(validate(raw, "remove someone")[0]["position"], "single")

    def test_tool_conflicts(self):
        for raw, prompt in [
            ('[["resize",4,5]]', "Crop to 4:5"),
            ('[["text","Hello","top","#ffffff"]]', "Remove text"),
            ('[["undo"]]', "Redo the last change"),
        ]:
            with self.assertRaises(ValueError):
                validate(raw, prompt)
        (op,) = validate(
            '[["remove","chair","right"]]', "Make it brighter and remove the chair"
        )
        self.assertEqual(op["position"], "single")

    def test_validation(self):
        for bad in [
            "[]",
            '[["run","abc"]]',
            '[["adjust","Brightness",101]]',
            '[["undo"],["redo"]]',
        ]:
            with self.assertRaises(ValueError):
                validate(bad)

    def test_compound(self):
        operations = asyncio.run(
            generate(
                Instruction(
                    prompt="Make this photo brighter and get rid of the chair."
                ),
                Event(),
            )
        )
        self.assertEqual([o["type"] for o in operations], ["remove", "adjust"])
        self.assertEqual(operations[0]["target"], str(targets.index("chair") + 1))
        self.assertEqual(operations[1]["key"], "Brightness")

    def test_inference(self):
        for i, (text, kind, value) in enumerate(cases):
            with self.subTest(text=text):
                previous = (
                    '[{"type":"adjust","key":"bgLight","value":15}]' if i == 14 else ""
                )
                (op,) = asyncio.run(
                    generate(
                        Instruction(prompt=text, previous=previous, attached=i == 7),
                        Event(),
                    )
                )
                self.assertEqual(op["type"], kind)
                if value:
                    self.assertIn(value, op.values())
                if i in (0, 1, 2, 4, 5):
                    self.assertEqual(op["position"], "single")
                if i == 3:
                    self.assertTrue(op["ask"])
                if i == 10:
                    self.assertEqual(op["person"], "left")
                if i == 12:
                    self.assertEqual(op["position"], "left")
                if i == 14:
                    self.assertLess(op["value"], 0)
