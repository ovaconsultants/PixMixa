import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret } from "./commands.mjs";
import { historyAction, spokenReply } from "./speechLanguage.mjs";
const ops = (text) => interpret(text).operations;
test("Spoken commands share one interpreter", () => {
  for (const [english, spanish, hindi] of [
    ["Remove the background.", "Quita el fondo.", "बैकग्राउंड हटाओ।"],
    [
      "Change the background to a beach.",
      "Cambia el fondo a una playa.",
      "बैकग्राउंड को समुद्र तट में बदलो।",
    ],
    [
      "Remove the person standing on the left.",
      "Elimina a la persona de la izquierda.",
      "बाईं ओर खड़े व्यक्ति को हटाओ।",
    ],
    [
      "Remove the person standing behind me.",
      "Quita a la persona detrás de mí.",
      "मेरे पीछे वाले आदमी को हटाओ।",
    ],
    [
      "Make this picture brighter.",
      "Aumenta el brillo.",
      "इस फोटो की चमक बढ़ाओ।",
    ],
    [
      "Remove the text from the wall.",
      "Borra el texto de la pared.",
      "दीवार से टेक्स्ट हटाओ।",
    ],
    ["Blur the background.", "Desenfoca el fondo.", "बैकग्राउंड को धुंधला करो।"],
    [
      "Replace the background with my uploaded picture.",
      "Reemplaza el fondo con mi imagen subida.",
      "अपलोड की हुई तस्वीर को बैकग्राउंड में लगाओ।",
    ],
    [
      "Change the background to a garden and increase brightness",
      "Cambia el fondo a un jardín y aumenta el brillo",
      "बैकग्राउंड को बगीचे में बदलो और चमक बढ़ाओ",
    ],
  ]) {
    for (const text of [spanish, hindi])
      assert.deepEqual(ops(text), ops(english), text);
  }
});
test("Caption contents and negation are protected", () => {
  assert.equal(ops("Add Happy New Year 2027.")[0].text, "Happy New Year 2027");
  assert.equal(ops('Add text "Cielo y playa"')[0].text, "Cielo y playa");
  assert.equal(
    ops("Añade texto Feliz Año Nuevo 2027")[0].text,
    "Feliz Año Nuevo 2027",
  );
  assert.equal(ops("नया साल मुबारक लिखो")[0].text, "नया साल मुबारक");
  for (const negative of [
    "No borres el fondo",
    "बैकग्राउंड मत हटाओ",
    "Do not remove the background",
  ])
    assert.throws(() => ops(negative));
});
test("Only whole history commands undo or redo", () => {
  for (const text of [
    "Undo my last change.",
    "On do my last change.",
    "Un do my last edit.",
    "Undo that",
    "Deshaz el último cambio.",
    "पिछला बदलाव वापस लो।",
  ])
    assert.equal(historyAction(text), "undo");
  for (const text of ["Redo that", "Rehacer", "फिर से करो"])
    assert.equal(historyAction(text), "redo");
  assert.equal(historyAction('Add text "undo"'), undefined);
  assert.match(spokenReply("Undid the last change.", "es-ES"), /deshecho/);
  assert.match(spokenReply("Applied to the photo.", "hi-IN"), /लागू/);
});
test("Hindi alternate dictation spellings retain the same intent", () => {
  assert.deepEqual(ops("तस्वीर का बैक्ग्राउंड, हताउ"), ops("Remove the background"));
  assert.deepEqual(ops("तस्मीर का बैक्ग्राउन हताव"), ops("Remove the background"));
});
