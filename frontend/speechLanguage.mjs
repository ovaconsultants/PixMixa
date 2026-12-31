// Normalize short editing phrases, keeping user-supplied caption text verbatim.
const scenes = [
  [/नय[ाे] साल|नव वर्ष|न्यू ईयर|año nuevo|fuegos artificiales/i, "new year"],
  [/समुद्र तट|बीच का|समंदर|playa|oc[eé]ano/i, "beach"],
  [/बगीच|बाग|गार्डन|jard[ií]n|parque/i, "garden"],
  [/पहाड़|पर्वत|montaña/i, "mountain"],
  [/ऑफिस|दफ़्तर|दफ्तर|oficina/i, "office"],
  [/जंगल|प्रकृति|bosque|naturaleza/i, "nature"],
  [/शहर|ciudad/i, "city"],
  [/सफ़ेद|सफेद|blanc[oa]/i, "white"],
  [/हरा|हरे|verde/i, "green"],
  [/लाल|roj[oa]/i, "red"],
  [/नील[ाे]|azul/i, "blue"],
  [/काला|काल[ेी]|negr[oa]/i, "black"],
];
export function historyAction(text) {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/^un do\b/, "undo")
    .replace(
      /^on do (?=(?:my |the )?(?:last |previous )(?:change|action|edit)\b)/,
      "undo ",
    )
    .replace(/^re do\b/, "redo")
    .replace(/[!.?।,]+$/u, "")
    .replace(/^(please |por favor |कृपया )/, "");
  if (
    /^(?:undo(?: (?:that|it|this|(?:my |the )?(?:last |previous )?(?:change|edit|action)))?|deshaz(?: (?:eso|el último cambio|mi último cambio))?|deshacer(?: el último cambio)?|revierte el último cambio|(?:पिछला |आखिरी )?(?:बदलाव|परिवर्तन) (?:वापस लो|हटाओ|पूर्ववत करो)|पूर्ववत(?: करो| करें)?|वापस (?:लो|करो|करें)|अंडू(?: करो)?)$/.test(
      s,
    )
  )
    return "undo";
  if (
    /^(?:redo(?: (?:that|it|this|(?:my |the )?(?:last |previous )?(?:change|edit|action)))?|rehaz(?: eso| el último cambio)?|rehacer(?: el último cambio)?|फिर से (?:करो|करें)|दोबारा (?:करो|करें)|रीडू(?: करो)?)$/.test(
      s,
    )
  )
    return "redo";
}
export function translateClause(raw) {
  const s = raw
    .normalize("NFC")
    // Common Devanagari spellings from multilingual dictation.
    .replace(/बैक्?\s*ग्राउ(?:ंड|न्ड|न)(?=$|[\s,।.!])/g, "बैकग्राउंड")
    .replace(/बैकग्राउंड[, ]+ह[तट]ा[उवओ]/g, "बैकग्राउंड हटाओ")
    .trim()
    .replace(/^(por favor[ ,]*|कृपया )/i, "")
    .replace(/[!.?।]+$/u, "");
  if (
    /^(?:add|write) (?:happy new year|happy birthday|merry christmas)\b/i.test(
      s,
    )
  )
    return "Add text " + s.replace(/^\w+\s+/, "");
  if (/^(?:no |sin )|नहीं|मत (?:करो|हटाओ)/i.test(s))
    throw Error("Describe only the changes you want.");
  const caption = s.match(
    /^(?:añade|agrega|escribe|pon)\s+(?:(?:el )?texto\s+)?(.+)$/i,
  );
  if (
    caption &&
    (!/fondo|objeto|imagen|brillo|contraste|filtro/i.test(s) ||
      /texto|escribe/i.test(s))
  )
    return "Add text " + caption[1];
  const hindi = s.match(
    /^(?:टेक्स्ट )?(.+?)\s+(?:लिखो|लिखें|लिख दीजिए|टेक्स्ट जोड़ो|टेक्स्ट जोड़ें)$/,
  );
  if (hindi) return "Add text " + hindi[1];
  const side = /izquierda|izquierdo|बाए|बाय|बाई|बाँ|बांई|लेफ्ट/i.test(s)
    ? "left"
    : /derech|दाए|दाय|दाई|दाहिन|राइट/i.test(s)
      ? "right"
      : /medio|centro|बीच में/i.test(s)
        ? "middle"
        : "";
  if (
    side &&
    /^(?:a la |la |el |de la )?(?:izquierda|derecha|medio|centro|बाएं|बाएँ|दाएं|दाएँ|बाईं|दाईं|बीच)$/i.test(
      s,
    )
  )
    return side;
  if (/^(todos|todas|सभी|सब)$/i.test(s)) return "all";
  const remove =
    /\b(?:elimina|quita|borra|quitar|eliminar|borrar|saca)\b|हटा|मिटा|निकाल|रिमूव/i.test(
      s,
    );
  const keep = /mant[eé]n|conserva|deja solo|रखो|रखें|रहने दो/i.test(s);
  const target = [
    [
      /persona|hombre|mujer|व्यक्ति|आदमी|इंसान|महिला|लड़का|लड़की|शख्स|पर्सन/i,
      "person",
    ],
    [/texto|letras|palabras|टेक्स्ट|लिखावट|शब्द/i, "text"],
    [/silla|कुर्सी/i, "chair"],
    [/coche|auto|carro|कार |गाड़ी/i, "car"],
    [/mesa|मेज़|मेज|टेबल/i, "table"],
    [/mancha|grano|दाग|मुंहास/i, "blemish"],
    [/sombra|परछाई|छाया/i, "shadows"],
  ].find(([pattern]) => pattern.test(s))?.[1];
  if (remove && /excepto a m[ií]|menos a m[ií]|मुझे छोड़|मेरे अलावा/i.test(s))
    return "remove everyone except me";
  if (target && (remove || keep))
    return (
      (keep ? "keep " : "remove ") +
      target +
      " " +
      (/detrás de m[ií]|मेरे पीछे/i.test(s) ? "behind me" : side)
    );
  const bg = /fondo|पृष्ठभूमि|बैकग्राउंड|बैकग्राउण्ड|बैक ग्राउंड|बैकग्राउन्ड/i.test(s);
  const sky = /cielo|आसमान|आकाश/i.test(s);
  const scene = scenes.find(([pattern]) => pattern.test(s))?.[1];
  const n = s.match(/[-+]?\d+/)?.[0] || "";
  if (bg || sky) {
    const area = sky ? "sky" : "background";
    if (remove || /transparente|पारदर्शी/i.test(s)) return "remove " + area;
    if (/desenfo|difumin|borroso|borrosa|धुंधल|धुँधल|ब्लर/i.test(s))
      return "blur " + area + " " + n;
    if (
      scene ||
      /cambia|reemplaza|sustituye|pon|adjunt|subid|बदल|लगाओ|लगाएं|अपलोड|तस्वीर/i.test(
        s,
      )
    )
      return "replace " + area + " with " + (scene || "uploaded image");
  }
  if (
    scene &&
    s.length < 24 &&
    !/\b(?:background|change|person|remove|text)\b/i.test(s)
  )
    return scene;
  const reduce = /baja|reduce|menos|oscure|कम|घटा|गहरा/i.test(s);
  const control = [
    [
      /brillo|ilumina|brillante|aclara|luminosa|oscure|चमक|उजाल|रोशनी|ब्राइट|उज्ज्वल/i,
      "brightness",
    ],
    [/contraste|कंट्रास्ट/i, "contrast"],
    [/saturaci[oó]n|सैचुरेशन/i, "saturation"],
    [/nitidez|शार्प/i, "sharpness"],
  ].find(([pattern]) => pattern.test(s))?.[1];
  if (control) return (reduce ? "decrease " : "increase ") + control + " " + n;
  if (/mejora|restaura|बेहतर|सुधार|क्वालिटी/i.test(s))
    return /retrato|पोर्ट्रेट/i.test(s)
      ? "enhance portrait"
      : /restaura|पुरानी/i.test(s)
        ? "restore old photo"
        : "enhance photo";
  if (/blanco y negro|श्वेत श्याम|ब्लैक एंड व्हाइट/i.test(s)) return "black and white";
  if (/recorta|क्रॉप|काटो/i.test(s))
    return (
      "crop " +
      (/cuadrad|चौकोर|वर्ग/i.test(s) ? "square" : s.replace(/ por | बाय /g, "x"))
    );
  if (/tamaño|रिसाइज|आकार/i.test(s))
    return "resize " + s.replace(/ por | बाय /g, "x");
  return raw;
}

const responses = [
  [
    /^The background has been removed/,
    "He quitado el fondo. Puedes deshacerlo.",
    "बैकग्राउंड हटा दिया गया है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^The background has been blurred/,
    "He desenfocado el fondo. Puedes deshacerlo.",
    "बैकग्राउंड धुंधला कर दिया गया है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^The background has been replaced/,
    "He cambiado el fondo. Puedes deshacerlo.",
    "बैकग्राउंड बदल दिया गया है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^The sky has been edited/,
    "He editado el cielo. Puedes deshacerlo.",
    "आसमान बदल दिया गया है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^Brightness adjusted/,
    "He ajustado el brillo. Puedes deshacerlo.",
    "चमक बदल दी गई है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^The caption has been added/,
    "He añadido el texto. Puedes deshacerlo.",
    "टेक्स्ट जोड़ दिया गया है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^The selected area has been repaired/,
    "He reparado la zona seleccionada. Puedes deshacerlo.",
    "चुने हुए हिस्से की मरम्मत हो गई है। आप इसे वापस ले सकते हैं।",
  ],
  [
    /^Applied to the photo/,
    "Cambios aplicados. Puedes deshacerlos.",
    "बदलाव लागू हो गए हैं। आप उन्हें वापस ले सकते हैं।",
  ],
  [
    /^Your edit is ready|^\d+ edits are ready/,
    "La vista previa está lista. Revisa los cambios antes de aplicarlos.",
    "प्रीव्यू तैयार है। लागू करने से पहले बदलाव देख लें।",
  ],
  [/^Undid/, "He deshecho el último cambio.", "पिछला बदलाव वापस ले लिया गया है।"],
  [
    /^Redid/,
    "He vuelto a aplicar el cambio.",
    "बदलाव फिर से लागू कर दिया गया है।",
  ],
  [
    /^Nothing to undo/,
    "No hay cambios que deshacer.",
    "वापस लेने के लिए कोई बदलाव नहीं है।",
  ],
  [
    /^Nothing to redo/,
    "No hay cambios que rehacer.",
    "दोबारा लागू करने के लिए कोई बदलाव नहीं है।",
  ],
  [
    /^Preview discarded|^Request cancelled|^Cancelled/,
    "Cancelado. La foto no ha cambiado.",
    "रद्द कर दिया। फ़ोटो नहीं बदली है।",
  ],
  [
    /^Tap the person to keep|^Which person should I keep/,
    "Toca a la persona que quieres conservar.",
    "जिस व्यक्ति को रखना है उस पर टैप करें।",
  ],
  [/^Tap the blemish/, "Toca la mancha que quieres corregir.", "दाग पर टैप करें।"],
  [
    /^Attach|^Choose beach/,
    "Adjunta una imagen o elige un fondo de la galería.",
    "एक तस्वीर जोड़ें या गैलरी से पृष्ठभूमि चुनें।",
  ],
  [
    /^Choose a readable/,
    "Usa una imagen JPG, PNG o WebP de hasta 50 MB y 32 megapíxeles.",
    "पचास एम बी और बत्तीस मेगापिक्सेल तक की तस्वीर चुनें।",
  ],
  [
    /tap|which one/i,
    "Toca el sujeto en la foto para continuar.",
    "जारी रखने के लिए फ़ोटो में विषय पर टैप करें।",
  ],
];
export function spokenReply(text, lang) {
  if (lang === "en-US") return text;
  const phrase = responses.find(([pattern]) => pattern.test(text));
  if (phrase) return phrase[lang === "hi-IN" ? 2 : 1];
  return lang === "hi-IN"
    ? "यह अनुरोध पूरा नहीं हुआ। चैट में विवरण देखें।"
    : "No se pudo completar la solicitud. Consulta los detalles en el chat.";
}
