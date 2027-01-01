export const countries = {
  US: {
    name: "United States",
    formats: [
      {
        title: "Passport · printed",
        mm: [50.8, 50.8],
        head: [25, 35],
        // State Department paper photo composition template, in mm.
        eyesFromBottom: [28, 35],
        background: "White or off-white",
        note: "Face the camera directly. Use an unedited, recent color photo. Online renewal has a separate upload process.",
        source: "https://travel.state.gov/en/passports/apply/help/photos.html",
      },
    ],
  },
  IN: {
    name: "India",
    formats: [
      {
        title: "Adult reissue · print (Helsinki)",
        mm: [35, 45],
        background: "White",
        note: "For adult reissue through the Embassy in Helsinki. Check your mission’s size and copy instructions before printing.",
        source:
          "https://indembhelsinki.gov.in/1-re-issue-%20passports%20for-adult.php",
      },
      {
        title: "Passport Seva · ICAO digital upload",
        pixels: [630, 810],
        face: [80, 85],
        background: "White",
        note: "Upload an unaltered color portrait showing the whole head and upper shoulders. Use JPEG and check your portal’s file limit. Switch to the print format for paper copies.",
        source:
          "https://mportal.passportindia.gov.in/pdf/Guidelines_for_ICAO_Compliant_Photographs_for_Passport_Applications.pdf",
      },
    ],
  },
  GB: {
    name: "United Kingdom",
    formats: [
      {
        title: "Paper application · print",
        mm: [35, 45],
        head: [29, 34],
        background: "Cream or light grey",
        note: "Two identical unaltered photos. The UK excludes cut-down larger pictures. Use a compliant booth or provider for submission. Layout for reference only.",
        source: "https://www.gov.uk/photos-for-passports/photo-requirements",
      },
    ],
  },
  CA: {
    name: "Canada",
    formats: [
      {
        title: "In person or by mail · reference",
        mm: [50, 70],
        head: [31, 36],
        background: "White or light colored",
        note: "Reference only. Use two original, unedited commercial studio prints with the required details on the back. Home prints do not qualify.",
        source:
          "https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html",
      },
    ],
  },
  AU: {
    name: "Australia",
    formats: [
      {
        title: "Passport · printed",
        mm: [35, 45],
        head: [32, 36],
        background: "White or light grey",
        note: "Two identical original prints. This preset uses the lower end of the 35–40 × 45–50 mm range. Use a professional provider and check endorsement rules.",
        source: "https://www.passports.gov.au/PhotoGuidelines",
      },
    ],
  },
  DE: {
    name: "Germany",
    formats: [
      {
        title: "Biometric print · US missions",
        mm: [35, 45],
        head: [32, 36],
        background: "Plain light grey with contrast",
        note: "For missions that accept printed photos abroad. In Germany, use the authorized digital photo process. Check your consulate first.",
        source:
          "https://www.germany.info/resource/blob/906790/6e3eee9fd4d86e16aaefe0e92d809332/dd-sample-photos-data.pdf",
      },
    ],
  },
  FR: {
    name: "France",
    formats: [
      {
        title: "Passport · reference",
        mm: [35, 45],
        head: [32, 36],
        background: "Light grey or pale blue, never white",
        note: "Reference only. Use an authorized booth or professional photographer for your official photo.",
        source:
          "https://www.service-public.gouv.fr/particuliers/vosdroits/F10619",
      },
    ],
  },
};
export const papers = {
  "4 × 6 in": [101.6, 152.4],
  Letter: [215.9, 279.4],
  A4: [210, 297],
};
export const walgreens = Object.keys(papers)[0];
export const px = (mm) => Math.round((mm * 300) / 25.4);
export const dimensions = (spec) => spec.pixels || spec.mm.map(px);

// All layout coordinates are millimetres. Reserve 5 mm at each end for marks.
// A US pair shares its vertical cut at the exact 2-inch midpoint.
export function layout(spec, paper, count) {
  if (!spec.mm || !Number.isInteger(count) || count < 1 || count > 100)
    throw Error("Choose 1 to 100 printed copies.");
  const [W, H] = papers[paper],
    [w, h] = spec.mm;
  const limit = paper === walgreens ? 0 : 5;
  const cols = Math.floor((W - 2 * limit + 1e-7) / w);
  const gapX =
    cols > 1 ? Math.min(2, (W - 2 * limit - w * cols) / (cols - 1)) : 0;
  const gapY = 2;
  const rows = Math.floor((H - 10 + gapY) / (h + gapY));
  if (!cols || !rows) throw Error("Choose a larger sheet.");
  const capacity = cols * rows;
  const pages = [];
  for (let n = count; n > 0; n -= capacity) {
    const total = Math.min(n, capacity),
      r = Math.ceil(total / cols),
      c = Math.min(total, cols);
    const left = (W - w * c - gapX * (c - 1)) / 2,
      top = (H - h * r - gapY * (r - 1)) / 2;
    const photos = Array.from({ length: total }, (_, i) => [
      left + (i % cols) * (w + gapX),
      top + Math.floor(i / cols) * (h + gapY),
      w,
      h,
    ]);
    const cuts = [];
    for (let x = 0; x < c; x++) {
      const edge = left + x * (w + gapX);
      for (const a of [edge, edge + w])
        if (a > 0.01 && a < W - 0.01) {
          cuts.push(
            [a, top - 3, a, top - 0.5],
            [a, H - top + 0.5, a, H - top + 3],
          );
        }
    }
    for (let y = 0; y < r; y++) {
      const edge = top + y * (h + gapY);
      for (const b of [edge, edge + h]) {
        if (left >= 1)
          cuts.push(
            [Math.max(0.2, left - 3), b, left - 0.2, b],
            [W - left + 0.2, b, Math.min(W - 0.2, W - left + 3), b],
          );
        else {
          // Full-bleed edges leave no room at the sides. Mark each cut in the adjacent white strip.
          const d = b === edge ? -1 : 1;
          for (const x of [3, W - 6])
            cuts.push([x, b + d * 0.19, x + 3, b + d * 0.19]);
        }
      }
    }
    const x = left + (w - 25.4) / 2,
      y = top / 2;
    const ruler = [
      [x, y, x + 25.4, y],
      [x, y - 1, x, y + 1],
      [x + 25.4, y - 1, x + 25.4, y + 1],
    ];
    pages.push({ W, H, photos, cuts, ruler });
  }
  return pages;
}
