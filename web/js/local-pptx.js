/* Proxima local PowerPoint builder (PptxGenJS, zero server dependencies).
 *
 * The module has no imports so it can run in the browser, in Tauri (Vite),
 * and in Node tests. The caller passes the PptxGenJS constructor:
 *   - web: window.PptxGenJS from /vendor/pptxgen/pptxgen.bundle.js
 *   - desktop: `import PptxGenJS from "pptxgenjs"`
 *   - tests: the npm package
 */

export const PPTX_THEMES = {
  minimal_dark: {
    key: "minimal_dark",
    name: "Minimal Dark",
    description: "Matte charcoal, warm off-white ink, terracotta accent.",
    background: "#090909",
    surface: "#161616",
    ink: "#F4F3EF",
    muted: "#A9A59C",
    accent: "#D97757",
    onAccent: "#1A0F0A",
    line: "#2D2A26",
    displayFont: "Segoe UI Semibold",
    bodyFont: "Segoe UI",
    chartColors: ["#D97757", "#E8B18F", "#8E8A83", "#5F5B55"],
  },
  academic_light: {
    key: "academic_light",
    name: "Academic Light",
    description: "Ivory paper, navy ink, oxblood accent, calm scholarly serif.",
    background: "#F6F4EE",
    surface: "#EAE6DC",
    ink: "#16213A",
    muted: "#5D6474",
    accent: "#8C2F39",
    onAccent: "#FFF9F2",
    line: "#D7D0C2",
    displayFont: "Palatino Linotype",
    bodyFont: "Calibri",
    chartColors: ["#8C2F39", "#1E3A5F", "#B8893B", "#4F6B57"],
  },
  editorial_warm: {
    key: "editorial_warm",
    name: "Editorial Warm",
    description: "Warm paper, sharp vermilion, serif display type.",
    background: "#F9F2E7",
    surface: "#EFE3D1",
    ink: "#1B1512",
    muted: "#756456",
    accent: "#D6431F",
    onAccent: "#FFF9F0",
    line: "#DCCDB8",
    displayFont: "Georgia",
    bodyFont: "Arial",
    chartColors: ["#D6431F", "#1E4B43", "#C98B3A", "#6B4E71"],
  },
  tech_indigo: {
    key: "tech_indigo",
    name: "Tech Indigo",
    description: "Deep navy, indigo panels, electric cyan signals.",
    background: "#070B1A",
    surface: "#111A36",
    ink: "#F2F5FF",
    muted: "#98A6CC",
    accent: "#7C8CFF",
    onAccent: "#06091A",
    line: "#26335C",
    displayFont: "Trebuchet MS",
    bodyFont: "Verdana",
    chartColors: ["#7C8CFF", "#39E6D0", "#FFB86B", "#5CA8FF"],
  },
  forest_clean: {
    key: "forest_clean",
    name: "Forest Clean",
    description: "Mist paper, deep pine ink, clear leaf-green accent.",
    background: "#F2F6F0",
    surface: "#E0EBDF",
    ink: "#13261D",
    muted: "#536B5D",
    accent: "#237A4B",
    onAccent: "#F7FFF9",
    line: "#C8D9C6",
    displayFont: "Georgia",
    bodyFont: "Segoe UI",
    chartColors: ["#237A4B", "#2F5D50", "#C59A45", "#6E8F7B"],
  },
  high_contrast_pitch: {
    key: "high_contrast_pitch",
    name: "High-Contrast Pitch",
    description: "Pitch-black field, white type, electric yellow accent.",
    background: "#050505",
    surface: "#151515",
    ink: "#FFFFFF",
    muted: "#B7B7B7",
    accent: "#FFE14D",
    onAccent: "#0B0B0B",
    line: "#3B3B3B",
    displayFont: "Arial Black",
    bodyFont: "Arial",
    chartColors: ["#FFE14D", "#FFFFFF", "#FF5A36", "#9DA3FF"],
  },
};

export const PPTX_THEME_LIST = Object.values(PPTX_THEMES).map((theme) => ({
  key: theme.key,
  name: theme.name,
  description: theme.description,
  background: theme.background,
  surface: theme.surface,
  ink: theme.ink,
  accent: theme.accent,
  onAccent: theme.onAccent,
  line: theme.line,
}));

/* Legacy keys keep older decks, links, and host outlines working. */
export const PPTX_LEGACY_THEME_KEYS = {
  proxima: "minimal_dark",
  editorial_light: "editorial_warm",
  midnight_tech: "tech_indigo",
  warm_academic: "academic_light",
  minimal_bold: "high_contrast_pitch",
};

const THEME_ALIASES = {
  auto: "",
  "minimal dark": "minimal_dark",
  minimal: "minimal_dark",
  dark: "minimal_dark",
  charcoal: "minimal_dark",
  "academic light": "academic_light",
  academic: "academic_light",
  light: "academic_light",
  ivory: "academic_light",
  "editorial warm": "editorial_warm",
  editorial: "editorial_warm",
  "editorial light": "editorial_warm",
  magazine: "editorial_warm",
  "tech indigo": "tech_indigo",
  tech: "tech_indigo",
  indigo: "tech_indigo",
  midnight: "tech_indigo",
  "midnight tech": "tech_indigo",
  "forest clean": "forest_clean",
  forest: "forest_clean",
  green: "forest_clean",
  nature: "forest_clean",
  "high-contrast pitch": "high_contrast_pitch",
  "high contrast pitch": "high_contrast_pitch",
  "high contrast": "high_contrast_pitch",
  pitch: "high_contrast_pitch",
  bold: "high_contrast_pitch",
  "minimal bold": "high_contrast_pitch",
  ...PPTX_LEGACY_THEME_KEYS,
};

const TOPIC_THEME_KEYWORDS = {
  tech_indigo: ["ai", "artificial intelligence", "software", "code", "cloud", "data", "robot", "robotics", "space", "chip", "battery", "energy", "solar", "quantum", "security", "network", "engineering"],
  academic_light: ["history", "revolution", "literature", "philosophy", "economics", "government", "ancient", "empire", "chemistry", "mitosis", "grammar", "essay", "classics"],
  forest_clean: ["forest", "climate", "ocean", "water cycle", "biology", "ecology", "photosynthesis", "environment", "sustainability", "renewable", "agriculture", "wildlife"],
  editorial_warm: ["magazine", "culture", "report", "story", "editorial", "travel", "food", "fashion", "art", "music"],
  high_contrast_pitch: ["pitch", "startup", "strategy", "brand", "marketing", "design", "leadership", "business", "finance", "revenue", "growth", "roadmap", "portfolio", "manifesto"],
};

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function cleanText(value, limit = 240) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return text.slice(0, limit);
}

function cleanList(value, limit = 180, maxItems = 8) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, limit))
    .filter(Boolean)
    .slice(0, maxItems);
}

function cleanRows(value, maxRows = 10, maxCols = 5) {
  if (!Array.isArray(value)) return [];
  return value
    .map((row) => (Array.isArray(row) ? row.map((cell) => cleanText(cell, 80)).slice(0, maxCols) : []))
    .filter((row) => row.some(Boolean))
    .slice(0, maxRows);
}

export function resolvePptxThemeKey(theme, topic = "") {
  const raw = cleanText(theme, 60).toLowerCase();
  if (raw && raw !== "auto") {
    const byKey = raw.replace(/[\s-]+/g, "_");
    if (PPTX_THEMES[byKey]) return byKey;
    if (THEME_ALIASES[raw]) return THEME_ALIASES[raw];
    if (THEME_ALIASES[byKey]) return THEME_ALIASES[raw.replace(/[\s-]+/g, " ")];
  }
  const text = cleanText(topic, 400).toLowerCase();
  let best = "minimal_dark";
  let bestScore = 0;
  for (const [key, words] of Object.entries(TOPIC_THEME_KEYWORDS)) {
    let score = 0;
    for (const word of words) {
      if (text.includes(word)) score += word.length > 3 ? 2 : 1;
    }
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}

export function pptxFileName(topic = "Proxima deck") {
  const slug = cleanText(topic, 80)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return `${slug || "proxima-deck"}.pptx`;
}

/* ---- Local deterministic outline ----------------------------------------- */

function titleCaseTopic(topic) {
  const text = cleanText(topic, 100);
  if (!text) return "A practical overview";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function capitalise(text) {
  const value = cleanText(text, 200);
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function localDeckOutline(topicInput, options = {}) {
  const topic = titleCaseTopic(topicInput || options.title || "A practical overview");
  const count = clampInt(options.slideCount, 1, 12, 6);
  const contentCount = Math.max(0, count - 1);
  const all = [
    {
      layout: "section",
      title: `Why ${topic} matters`,
      kicker: "01 · Orientation",
      bullets: [
        `A working definition of ${topic.toLowerCase()}`,
        "The problem it solves and who benefits",
        "Three ideas that make the rest easier to follow",
      ],
      notes: `Open by framing ${topic} in one sentence. Ask the audience where they already meet it in daily life, then preview the three main ideas.`,
    },
    {
      layout: "bullets",
      title: `How ${topic} works`,
      bullets: [
        "Inputs: the pieces you start with",
        "Process: the steps that change them",
        "Outputs: the result you can check",
        "Feedback: how the system corrects itself",
      ],
      notes: `Walk through the mechanism one step at a time. Pause after inputs and ask the audience to name an example before you continue.`,
    },
    {
      layout: "twocolumn",
      title: "Two sides of the story",
      headers: ["Upside", "Watch-out"],
      bullets: [
        "Faster feedback and clearer decisions | Hype can outrun the evidence",
        "Reusable building blocks | Hidden maintenance and training cost",
        "Measurable progress when goals are explicit | Shortcuts create fragile results",
      ],
      notes: "Keep both columns balanced. For every benefit, name one practical cost and how to reduce it.",
    },
    {
      layout: "table",
      title: `${topic}: at a glance`,
      headers: ["Area", "What to track", "Quick win"],
      rows: [
        ["Foundations", "Core terms and constraints", "Write a one-page glossary"],
        ["Execution", "Small repeatable steps", "Run a weekly 20-minute review"],
        ["Quality", "Evidence and error checks", "Compare two real examples"],
      ],
      notes: "Point to one row at a time. Invite the audience to pick the quick win they could start this week.",
    },
    {
      layout: "timeline",
      title: "A simple path forward",
      steps: [
        "Pick one concrete question",
        "Collect two trustworthy sources",
        "Test a small version",
        "Review the result and adjust",
      ],
      bullets: ["Keep the loop short and visible"],
      notes: "Present the four steps as a loop rather than a finish line. Emphasise that the review step feeds the next question.",
    },
    {
      layout: "stat",
      title: "Make progress visible",
      stat: "1 / 3",
      statLabel: "Pick one goal, one measure, and one weekly check",
      bullets: ["A small repeated action beats a large one-off plan", "Write the result where the next step can see it"],
      notes: "Use the one-third marker as a memorable rule: one goal, one measure, one check. Ask what the audience would measure first.",
    },
    {
      layout: "bullets",
      title: "Common mistakes to avoid",
      bullets: [
        "Starting without a clear question",
        "Trusting a single source or demo",
        "Changing several variables at once",
        "Skipping the review step",
      ],
      notes: "Ask which mistake is most common in the audience's area. Turn the answer into a quick preventive check.",
    },
    {
      layout: "twocolumn",
      title: "Put it into practice",
      headers: ["Try now", "Check later"],
      bullets: [
        "Write the question in one sentence | Did the result answer that question?",
        "Choose a small test you can finish today | What evidence changed your mind?",
        "Share the result with one person | Which step should change next time?",
      ],
      notes: "Pair each action with its check. This keeps practice honest without adding heavy process.",
    },
    {
      layout: "table",
      title: "Trade-offs worth naming",
      headers: ["Option", "Strength", "Trade-off"],
      rows: [
        ["Fast draft", "Quick feedback", "Needs a careful review"],
        ["Thorough study", "High confidence", "Takes more time"],
        ["Mixed approach", "Balanced pace", "Needs clear boundaries"],
      ],
      notes: "Contrast the three options without declaring one universal winner. Tie the choice to the goal and the deadline.",
    },
    {
      layout: "bullets",
      title: "Questions to take home",
      bullets: [
        `What part of ${topic.toLowerCase()} affects you most?`,
        "Which idea would you explain to someone else?",
        "What is the smallest useful next step?",
      ],
      notes: "Leave ten seconds of quiet for each question. Invite one answer before moving to the closing slide.",
    },
    {
      layout: "summary",
      title: "What to remember",
      takeaways: [
        `${topic} is easier when the core question is explicit`,
        "Small tested steps build confidence",
        "Review turns practice into progress",
      ],
      notes: "Close with the three takeaways in plain words. Repeat the smallest next step so the audience leaves with one action.",
    },
  ];
  const content = all.slice(0, contentCount).map((slide) => ({ ...slide }));
  if (content.length >= 3) {
    // Close with the summary slide so generated decks always end on takeaways.
    content[content.length - 1] = { ...all[all.length - 1] };
  }
  const spec = {
    title: topic,
    subtitle: "A practical overview",
    theme: resolvePptxThemeKey(options.theme, topic),
    slides: content,
  };
  return spec;
}

/* ---- JSON / Markdown structured input ------------------------------------ */

function stripFence(text) {
  let value = String(text || "").trim();
  const fence = /^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```\s*$/.exec(value);
  if (fence) value = fence[1].trim();
  return value;
}

function tryParseDeckJson(text) {
  const raw = stripFence(text);
  if (!raw || !(raw.startsWith("{") || raw.startsWith("["))) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return { slides: parsed };
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    return null;
  }
  return null;
}

function parseMarkdownDeck(markdown) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const deck = { title: "", subtitle: "", slides: [] };
  let current = null;
  let notesMode = false;
  let tableLines = [];

  const flushTable = () => {
    if (!tableLines.length) return;
    if (!current) {
      current = { title: deck.title || "Slide", bullets: [] };
      deck.slides.push(current);
    }
    const rows = tableLines
      .map((line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cleanText(cell, 80)))
      .filter((row) => row.some(Boolean));
    tableLines = [];
    const separator = rows.length > 1 && rows[1].every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, "")));
    if (separator) rows.splice(1, 1);
    if (!rows.length) return;
    current.headers = rows[0];
    current.rows = rows.slice(1);
    current.layout = "table";
  };

  const ensureSlide = () => {
    if (!current) {
      current = { title: deck.title || "Overview", bullets: [], notes: "" };
      deck.slides.push(current);
    }
    return current;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (notesMode) notesMode = false;
      flushTable();
      continue;
    }
    if (/^\|.*\|/.test(line)) {
      notesMode = false;
      tableLines.push(line);
      continue;
    }
    flushTable();
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = cleanText(heading[2], 140);
      if (level === 1 && !deck.title && !deck.slides.length) {
        deck.title = text;
      } else {
        current = { title: text, bullets: [], notes: "" };
        deck.slides.push(current);
      }
      notesMode = false;
      continue;
    }
    const noteLine = /^(?:speaker\s+notes?|notes?)\s*:\s*(.*)$/i.exec(line);
    if (noteLine) {
      notesMode = true;
      const slide = ensureSlide();
      slide.notes = cleanText([slide.notes, noteLine[1]].filter(Boolean).join(" "), 600);
      continue;
    }
    const layoutLine = /^layout\s*:\s*(.+)$/i.exec(line);
    if (layoutLine) {
      ensureSlide().layout = cleanText(layoutLine[1], 30).toLowerCase().replace(/\s+/g, "_");
      continue;
    }
    const bullet = /^(?:[-*+•]|\d+[.)])\s+(.+)$/.exec(line);
    if (bullet) {
      notesMode = false;
      const slide = ensureSlide();
      if (/^layout\s*:/i.test(bullet[1])) continue;
      if (!slide.bullets) slide.bullets = [];
      slide.bullets.push(cleanText(bullet[1], 200));
      continue;
    }
    if (notesMode) {
      const slide = ensureSlide();
      slide.notes = cleanText([slide.notes, line].filter(Boolean).join(" "), 600);
    } else if (!deck.title) {
      deck.title = cleanText(line, 140);
    } else if (!current && !deck.slides.length) {
      deck.subtitle = cleanText(line, 180);
    } else {
      const slide = ensureSlide();
      if (!slide.bullets) slide.bullets = [];
      slide.bullets.push(cleanText(line, 200));
    }
  }
  flushTable();
  return deck;
}

export function parseDeckInput(input, options = {}) {
  const topic = cleanText(options.topic || "", 140);
  if (input && typeof input === "object") {
    if (input.deck && typeof input.deck === "object") return input.deck;
    return input;
  }
  const text = String(input == null ? "" : input).trim();
  if (!text) {
    return localDeckOutline(topic || "A practical overview", options);
  }
  const json = tryParseDeckJson(text);
  if (json) return json;
  const hasMarkdown = /^(#{1,4}\s+|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*\|.*\||.*\bnotes?\s*:)/im.test(text);
  if (hasMarkdown) {
    const parsed = parseMarkdownDeck(text);
    if (!parsed.title && topic) parsed.title = topic;
    if (!parsed.slides.length) return localDeckOutline(topic || parsed.title, options);
    return parsed;
  }
  // A plain paragraph can still be a short deck: title + bullet split.
  const lines = text.split(/\n+/).map((line) => cleanText(line, 200)).filter(Boolean);
  if (lines.length >= 3) {
    return {
      title: topic || lines[0],
      subtitle: lines[0] === topic ? "A practical overview" : lines[0],
      slides: lines.slice(1).map((line, index) => ({
        title: index === 0 ? "Overview" : `Point ${index + 1}`,
        bullets: [line],
      })),
    };
  }
  return localDeckOutline(topic || text, options);
}

function layoutForSlide(raw, index, total, prev) {
  const requested = cleanText(raw && raw.layout, 30).toLowerCase().replace(/[\s-]+/g, "_");
  if (["comparison", "table"].includes(requested)) return "table";
  const source = raw && typeof raw === "object" ? raw : {};
  const rawRows = Array.isArray(source.rows) ? source.rows : Array.isArray(source.table) ? source.table : [];
  if (rawRows.length && rawRows.some((row) => Array.isArray(row) && row.length >= 2)) return "table";
  if (["twocolumn", "two_column", "split", "columns"].includes(requested)) return "twocolumn";
  if (requested === "section" || requested === "chapter" || requested === "divider") return "section";
  if (requested === "timeline" || requested === "steps" || requested === "process") return "timeline";
  if (requested === "stat" || requested === "quote") return "stat";
  if (requested === "summary" || requested === "takeaways" || requested === "closing") return "summary";
  if (["bullets", "title", "content"].includes(requested)) return "bullets";
  if (index === total - 1 && total > 1) return "summary";
  if (prev === "section") return "bullets";
  return "bullets";
}

function normalizeSlide(raw, index, total, topic, prev) {
  const source = raw && typeof raw === "object" ? raw : {};
  const bullets = cleanList(source.bullets || source.points || source.bullet_points, 190, 6);
  const steps = cleanList(source.steps || source.process, 160, 6);
  const takeaways = cleanList(source.takeaways || source.key_takeaways, 170, 5);
  const headers = cleanList(source.headers || source.columns, 70, 4);
  const rows = cleanRows(source.rows || source.table, 8, 4);
  const layout = layoutForSlide(source, index, total, prev);
  const quote = cleanText(source.quote || "", 140);
  const attribution = cleanText(source.attribution || "", 80);
  const rawStat = cleanText(source.stat || source.value || source.big_stat || "", 28);
  const slide = {
    layout,
    title: cleanText(source.title || source.headline || `Slide ${index + 1}`, 110),
    bullets,
    steps,
    takeaways,
    headers,
    rows,
    notes: cleanText(source.notes || source.speaker_notes || source.speakerNotes, 800),
    stat: rawStat,
    statLabel: cleanText(source.stat_label || source.label || "", 140),
    kicker: cleanText(source.kicker || source.eyebrow || "", 60),
  };
  if (layout === "table" && !headers.length && !rows.length) {
    const pairs = bullets.map((line) => line.split(/\s*\|\s*/)).filter((row) => row.length >= 2);
    if (pairs.length) {
      slide.layout = "table";
      slide.headers = ["Item", "Detail"];
      slide.rows = pairs.map((row) => [cleanText(row[0], 80), cleanText(row.slice(1).join(" — "), 120)]);
    } else {
      slide.layout = "bullets";
    }
  }
  if (layout === "twocolumn") {
    slide.bullets = bullets.length ? bullets : ["First point | Second point"];
    slide.headers = headers.length >= 2 ? headers.slice(0, 2) : ["One side", "Other side"];
  }
  if (layout === "timeline" && !steps.length) slide.steps = bullets.length ? bullets : ["Step one", "Step two", "Step three"];
  if (layout === "summary" && !takeaways.length) slide.takeaways = bullets.length ? bullets : ["Key idea to remember"];
  if (layout === "stat") {
    if (rawStat) {
      slide.statLabel = slide.statLabel || attribution;
    } else if (quote) {
      slide.stat = quote;
      slide.statLabel = attribution || slide.statLabel || "Quote";
    } else {
      slide.stat = "1 / 3";
    }
  }
  if (!slide.notes) {
    slide.notes = `Talk through "${slide.title}" in plain language. Give one concrete example and pause for a short question before moving on.`;
  }
  return slide;
}

export function normalizeDeckSpec(input, options = {}) {
  const parsed = parseDeckInput(input, options);
  const topic = titleCaseTopic(options.topic || parsed.topic || parsed.title || "A practical overview");
  const slideCount = options.slideCount == null ? null : clampInt(options.slideCount, 1, 12, 6);
  const wantedContent = slideCount == null ? null : Math.max(0, slideCount - 1);
  const theme = resolvePptxThemeKey(options.theme || parsed.theme, topic);
  let rawSlides = Array.isArray(parsed.slides) ? parsed.slides.slice() : [];
  // Drop an explicit title slide if the outline repeats the cover.
  if (rawSlides.length && /^(title|cover)$/i.test(cleanText(rawSlides[0].layout, 20)) && !rawSlides[0].bullets) {
    rawSlides = rawSlides.slice(1);
  }
  const title = cleanText(parsed.title || topic, 120) || topic;
  const subtitle = cleanText(parsed.subtitle || parsed.subtitle_text || "A practical overview", 180) || "A practical overview";
  if (wantedContent != null) {
    if (rawSlides.length > wantedContent) rawSlides = rawSlides.slice(0, wantedContent);
    if (rawSlides.length < wantedContent) {
      const filler = localDeckOutline(topic, { slideCount: 12, theme }).slides;
      for (let i = 0; rawSlides.length < wantedContent && i < filler.length; i += 1) {
        const candidate = filler[i];
        if (!rawSlides.some((slide) => cleanText(slide && slide.title, 110).toLowerCase() === candidate.title.toLowerCase())) {
          rawSlides.push({ ...candidate, layout: i === wantedContent - 1 ? "summary" : candidate.layout });
        }
      }
    }
  }
  let prev = "";
  const slides = rawSlides.map((slide, index) => {
    const normalized = normalizeSlide(slide, index, rawSlides.length, topic, prev);
    prev = normalized.layout;
    return normalized;
  });
  if (!slides.length && wantedContent !== 0) {
    const generated = localDeckOutline(topic, { slideCount: Math.max(2, slideCount || 6), theme });
    return normalizeDeckSpec(generated, { topic, theme, slideCount: slideCount || Math.max(2, generated.slides.length + 1) });
  }
  return { title, subtitle, topic, theme, slides };
}


/* ---- Interactive slide studio model -------------------------------------- */

export const PPTX_STUDIO_FORMAT = "pptx-studio/v1";

export const PPTX_SLIDE_LAYOUTS = [
  { key: "title", label: "Title" },
  { key: "bullets", label: "Bullets" },
  { key: "section", label: "Section" },
  { key: "twocolumn", label: "Two columns" },
  { key: "table", label: "Table" },
  { key: "timeline", label: "Timeline" },
  { key: "stat", label: "Stat" },
  { key: "summary", label: "Summary" },
];

const CONTENT_LAYOUT_KEYS = new Set(["bullets", "section", "twocolumn", "table", "timeline", "stat", "summary"]);

function editorMaxBullets(layout) {
  if (layout === "timeline") return 5;
  if (layout === "summary") return 4;
  if (layout === "twocolumn") return 4;
  return 6;
}

function editorBulletsFromSlide(slide, layout) {
  if (layout === "timeline" && Array.isArray(slide.steps) && slide.steps.length) return slide.steps.slice();
  if (layout === "summary" && Array.isArray(slide.takeaways) && slide.takeaways.length) return slide.takeaways.slice();
  if (layout === "table" && Array.isArray(slide.rows) && slide.rows.length) {
    return slide.rows.map((row) => (Array.isArray(row) ? row.join(" | ") : cleanText(row, 190))).filter(Boolean);
  }
  return Array.isArray(slide.bullets) ? slide.bullets.slice() : [];
}

export function deckToEditorModel(input, options = {}) {
  const parsed = parseDeckInput(input, options);
  const deck = normalizeDeckSpec(input, options);
  const theme = resolvePptxThemeKey(options.theme || deck.theme, deck.topic);
  const rawNotes = parsed && typeof parsed === "object" ? cleanText(parsed.notes, 800) : "";
  const cover = {
    layout: "title",
    title: deck.title,
    subtitle: deck.subtitle,
    kicker: "PROXIMA · LOCAL DECK",
    bullets: [],
    steps: [],
    takeaways: [],
    headers: [],
    rows: [],
    stat: "",
    statLabel: "",
    notes: rawNotes || `Cover slide. Introduce "${deck.title}" and explain why the topic matters to this audience.`,
  };
  const slides = [cover, ...deck.slides.map((slide) => {
    const layout = CONTENT_LAYOUT_KEYS.has(slide.layout) ? slide.layout : "bullets";
    return {
      layout,
      title: slide.title,
      subtitle: "",
      kicker: slide.kicker || "",
      bullets: editorBulletsFromSlide(slide, layout),
      steps: layout === "timeline" && Array.isArray(slide.steps) ? slide.steps.slice() : [],
      takeaways: layout === "summary" && Array.isArray(slide.takeaways) ? slide.takeaways.slice() : [],
      headers: Array.isArray(slide.headers) ? slide.headers.slice() : [],
      rows: layout === "table" && Array.isArray(slide.rows) ? slide.rows.map((row) => row.slice()) : [],
      stat: slide.stat || "",
      statLabel: slide.statLabel || "",
      notes: slide.notes || "",
    };
  })];
  return {
    format: PPTX_STUDIO_FORMAT,
    title: deck.title,
    subtitle: deck.subtitle,
    topic: deck.topic,
    theme,
    slides,
  };
}

export function normalizeEditorDeck(input, options = {}) {
  const source = input && typeof input === "object" ? input : {};
  const rawSlides = Array.isArray(source.slides) ? source.slides : [];
  if (!rawSlides.length) {
    const generated = localDeckOutline(options.topic || source.topic || source.title || "A practical overview", {
      slideCount: options.slideCount || 6,
      theme: options.theme || source.theme,
    });
    return deckToEditorModel(generated, options);
  }
  const topic = titleCaseTopic(options.topic || source.topic || source.title || "A practical overview");
  const theme = resolvePptxThemeKey(options.theme || source.theme, topic);
  const slides = rawSlides.map((raw, index) => {
    const s = raw && typeof raw === "object" ? raw : {};
    const requested = cleanText(s.layout, 30).toLowerCase().replace(/[\s-]+/g, "_");
    const notes = cleanText(s.notes || s.speaker_notes || s.speakerNotes, 800);
    if (requested === "title" || requested === "cover") {
      return {
        layout: "title",
        title: cleanText(s.title, 110),
        subtitle: cleanText(s.subtitle || s.subtitle_text, 180),
        kicker: cleanText(s.kicker, 60) || "PROXIMA · LOCAL DECK",
        bullets: [],
        steps: [],
        takeaways: [],
        headers: [],
        rows: [],
        stat: "",
        statLabel: "",
        notes,
      };
    }
    const layout = CONTENT_LAYOUT_KEYS.has(requested) ? requested : "bullets";
    const rawBullets = Array.isArray(s.bullets)
      ? s.bullets
      : typeof s.bullets === "string"
        ? s.bullets.split(/\r?\n/)
        : [];
    const maxBullets = editorMaxBullets(layout);
    const rawLines = rawBullets.map((item) => cleanText(item, 190)).filter(Boolean).slice(0, maxBullets);
    const headers = cleanList(s.headers || s.columns, 70, 4);
    let bullets = rawLines;
    let steps = [];
    let takeaways = [];
    let rows = [];
    if (layout === "timeline") {
      steps = rawLines.map((item) => cleanText(item, 160)).filter(Boolean).slice(0, 5);
      bullets = steps.slice();
    } else if (layout === "summary") {
      takeaways = rawLines.map((item) => cleanText(item, 170)).filter(Boolean).slice(0, 4);
      bullets = takeaways.slice();
    } else if (layout === "table") {
      rows = rawLines
        .map((line) => line.split(/\s*\|\s*/).map((cell) => cleanText(cell, 90)).slice(0, 4))
        .filter((row) => row.some(Boolean))
        .slice(0, 6);
      bullets = rows.map((row) => row.join(" | "));
      if (!headers.length) headers.push("Item", "Detail");
    }
    return {
      layout,
      title: cleanText(s.title || s.headline, 110) || `Slide ${index + 1}`,
      subtitle: "",
      kicker: cleanText(s.kicker || s.eyebrow, 60),
      bullets,
      steps,
      takeaways,
      headers,
      rows,
      stat: layout === "stat" ? cleanText(s.stat || s.value || s.big_stat || s.quote, 140) || "1 / 3" : "",
      statLabel: layout === "stat" ? cleanText(s.statLabel || s.stat_label || s.label || s.attribution, 140) || "One clear idea to remember" : "",
      notes,
    };
  });
  const firstTitle = slides.find((slide) => slide.layout === "title");
  return {
    format: PPTX_STUDIO_FORMAT,
    title: firstTitle ? firstTitle.title : cleanText(source.title || topic, 120),
    subtitle: firstTitle ? firstTitle.subtitle : cleanText(source.subtitle || "A practical overview", 180),
    topic,
    theme,
    slides,
  };
}

export function isStudioDeck(input) {
  return Boolean(input && typeof input === "object" && input.format === PPTX_STUDIO_FORMAT);
}

/* ---- PptxGenJS renderer -------------------------------------------------- */

function addText(slide, text, options) {
  slide.addText(text, {
    fontFace: options.fontFace,
    fontSize: options.fontSize,
    color: options.color,
    bold: Boolean(options.bold),
    align: options.align || "left",
    valign: options.valign || "top",
    margin: options.margin == null ? 0 : options.margin,
    breakLine: false,
    fit: options.fit || "shrink",
    ...options,
  });
}

function addRect(slide, x, y, w, h, fill, options = {}) {
  slide.addShape("rect", {
    x,
    y,
    w,
    h,
    fill: { color: fill, transparency: options.transparency || 0 },
    line: options.line ? { color: options.line, width: options.lineWidth || 1, transparency: options.lineTransparency || 0 } : { color: fill, transparency: 100 },
    radius: options.radius || 0,
  });
}

function addRule(slide, x, y, w, theme, color) {
  slide.addShape("rect", { x, y, w, h: 0.025, fill: { color: color || theme.line }, line: { color: color || theme.line, transparency: 100 } });
}

function addTextBlock(slide, lines, options) {
  if (!lines.length) return;
  const runs = [];
  lines.forEach((line, index) => {
    runs.push({
      text: line.replace(/^[-*•]\s*/, ""),
      options: { bullet: options.bullet === false ? false : { code: "2022" }, breakLine: index < lines.length - 1 },
    });
  });
  slide.addText(runs, {
    x: options.x,
    y: options.y,
    w: options.w,
    h: options.h,
    fontFace: options.fontFace,
    fontSize: options.fontSize || 17,
    color: options.color,
    valign: "top",
    margin: 0,
    paraSpaceAfterPt: options.paraSpaceAfterPt == null ? 10 : options.paraSpaceAfterPt,
    lineSpacingMultiple: 1.08,
    fit: "shrink",
  });
}

function addSlideFooter(slide, theme, topic, page, total) {
  addRule(slide, 0.62, 7.08, 12.09, theme);
  addText(slide, cleanText(topic, 70).toUpperCase(), {
    x: 0.62, y: 7.17, w: 8.6, h: 0.25, fontFace: theme.bodyFont, fontSize: 8.5, color: theme.muted, charSpacing: 1.2,
  });
  addText(slide, `${String(page).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, {
    x: 10.7, y: 7.17, w: 2.0, h: 0.25, fontFace: theme.bodyFont, fontSize: 8.5, color: theme.muted, align: "right",
  });
}

function addContentHeader(slide, spec, theme, kicker, page, total) {
  const tag = cleanText(spec.kicker || kicker || `Slide ${page}`, 50).toUpperCase();
  addText(slide, tag, {
    x: 0.62, y: 0.42, w: 7.0, h: 0.28, fontFace: theme.bodyFont, fontSize: 9.5, color: theme.accent, bold: true, charSpacing: 1.6,
  });
  addText(slide, cleanText(spec.title, 110), {
    x: 0.62, y: 0.78, w: 11.8, h: 0.82, fontFace: theme.displayFont, fontSize: 29, color: theme.ink, bold: true, fit: "shrink",
  });
  addRule(slide, 0.62, 1.7, 1.15, theme, theme.accent);
  addSlideFooter(slide, theme, spec.topic || "", page, total);
}

function renderTitleSlide(pptx, deck, theme, spec, page, total) {
  const slide = pptx.addSlide();
  const title = spec ? spec.title : deck.title;
  const subtitle = spec ? spec.subtitle : deck.subtitle;
  const slideTotal = total || deck.slides.length + 1;
  slide.background = { color: theme.background };
  addRect(slide, 0, 0, 0.16, 7.5, theme.accent);
  addRect(slide, 8.9, 0, 4.43, 7.5, theme.surface);
  addRect(slide, 9.45, 1.0, 3.25, 0.04, theme.accent);
  addText(slide, cleanText((spec && spec.kicker) || "PROXIMA · LOCAL DECK", 60), {
    x: 0.85, y: 0.75, w: 6.8, h: 0.3, fontFace: theme.bodyFont, fontSize: 10, color: theme.accent, bold: true, charSpacing: 1.8,
  });
  addText(slide, cleanText(title, 120), {
    x: 0.85, y: 1.55, w: 7.3, h: 2.5, fontFace: theme.displayFont, fontSize: 42, color: theme.ink, bold: true, valign: "top", fit: "shrink",
  });
  addText(slide, cleanText(subtitle, 180), {
    x: 0.85, y: 4.35, w: 6.9, h: 1.15, fontFace: theme.bodyFont, fontSize: 18, color: theme.muted, valign: "top", fit: "shrink",
  });
  addRule(slide, 0.85, 5.95, 2.2, theme, theme.accent);
  addText(slide, `${String(slideTotal).padStart(2, "0")} SLIDES · EXPORTED ON THIS DEVICE`, {
    x: 0.85, y: 6.2, w: 6.8, h: 0.3, fontFace: theme.bodyFont, fontSize: 9, color: theme.muted, charSpacing: 1.1,
  });
  // Small geometric cover mark, built from primitives.
  addRect(slide, 9.55, 3.15, 2.9, 1.35, theme.background, { line: theme.line });
  addRect(slide, 9.55, 3.15, 2.9, 0.16, theme.accent);
  addText(slide, cleanText(deck.topic || title, 50), {
    x: 9.75, y: 3.55, w: 2.5, h: 0.7, fontFace: theme.bodyFont, fontSize: 11.5, color: theme.ink, bold: true, align: "center", valign: "middle", fit: "shrink",
  });
  const notes = spec
    ? cleanText(spec.notes, 800)
    : `Cover slide. Introduce "${cleanText(deck.title, 120)}" and explain why the topic matters to this audience.`;
  if (notes) slide.addNotes(notes);
}

function renderBulletsSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "", page, total);
  const bullets = spec.bullets && spec.bullets.length ? spec.bullets : ["Add the first key point", "Add the second key point"];
  const top = 2.08;
  const rowH = Math.min(1.0, 4.55 / Math.max(1, bullets.length));
  bullets.slice(0, 6).forEach((item, index) => {
    const y = top + index * rowH;
    addRect(slide, 0.64, y + 0.06, 0.14, 0.14, theme.accent);
    addText(slide, cleanText(item, 200), {
      x: 0.98, y, w: 11.35, h: Math.min(0.78, rowH - 0.08), fontFace: theme.bodyFont, fontSize: 18, color: theme.ink, valign: "top", fit: "shrink",
    });
  });
  slide.addNotes(spec.notes);
}

function renderSectionSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addRect(slide, 0, 0, 4.35, 7.5, theme.surface);
  addRect(slide, 0.78, 2.0, 0.12, 2.65, theme.accent);
  addText(slide, String(page).padStart(2, "0"), {
    x: 0.95, y: 1.9, w: 3.1, h: 2.2, fontFace: theme.displayFont, fontSize: 92, color: theme.accent, bold: true, valign: "middle",
  });
  addText(slide, cleanText(spec.kicker || "SECTION", 50).toUpperCase(), {
    x: 5.05, y: 1.6, w: 7.2, h: 0.32, fontFace: theme.bodyFont, fontSize: 10.5, color: theme.accent, bold: true, charSpacing: 1.8,
  });
  addText(slide, cleanText(spec.title, 110), {
    x: 5.05, y: 2.05, w: 7.05, h: 1.65, fontFace: theme.displayFont, fontSize: 36, color: theme.ink, bold: true, fit: "shrink",
  });
  addRule(slide, 5.05, 3.9, 1.2, theme, theme.accent);
  addTextBlock(slide, spec.bullets || [], {
    x: 5.05, y: 4.22, w: 7.05, h: 2.25, fontFace: theme.bodyFont, fontSize: 15.5, color: theme.muted,
  });
  addSlideFooter(slide, theme, deck.topic, page, total);
  slide.addNotes(spec.notes);
}

function renderTwoColumnSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "", page, total);
  const headers = spec.headers && spec.headers.length >= 2 ? spec.headers : ["One side", "Other side"];
  let pairs = (spec.bullets || []).map((line) => {
    const parts = String(line).split(/\s*\|\s*/);
    return [cleanText(parts[0] || "", 140), cleanText(parts.slice(1).join(" — ") || "", 140)];
  });
  if (!pairs.some((pair) => pair[1])) {
    const half = Math.ceil((spec.bullets || []).length / 2);
    const left = (spec.bullets || []).slice(0, half);
    const right = (spec.bullets || []).slice(half);
    pairs = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [cleanText(left[i] || "", 140), cleanText(right[i] || "", 140)]);
  }
  const colW = 5.78;
  [0, 1].forEach((col) => {
    const x = 0.62 + col * (colW + 0.42);
    addRect(slide, x, 2.0, colW, 4.62, theme.surface, { line: theme.line });
    addRect(slide, x, 2.0, colW, 0.08, col === 0 ? theme.accent : theme.muted);
    addText(slide, cleanText(headers[col], 70).toUpperCase(), {
      x: x + 0.32, y: 2.28, w: colW - 0.64, h: 0.34, fontFace: theme.bodyFont, fontSize: 11, color: col === 0 ? theme.accent : theme.muted, bold: true, charSpacing: 1.3,
    });
    const items = pairs.map((pair) => pair[col]).filter(Boolean);
    items.slice(0, 4).forEach((item, index) => {
      addRect(slide, x + 0.32, 2.95 + index * 0.82, 0.1, 0.1, col === 0 ? theme.accent : theme.muted);
      addText(slide, item, {
        x: x + 0.58, y: 2.85 + index * 0.82, w: colW - 0.92, h: 0.68, fontFace: theme.bodyFont, fontSize: 14.5, color: theme.ink, fit: "shrink",
      });
    });
  });
  slide.addNotes(spec.notes);
}

function renderTableSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "", page, total);
  const headers = spec.headers && spec.headers.length ? spec.headers : ["Item", "Detail"];
  let rows = spec.rows && spec.rows.length ? spec.rows : [];
  if (!rows.length) {
    rows = (spec.bullets || []).map((line, index) => [`Point ${index + 1}`, cleanText(line, 100)]);
  }
  const colCount = Math.max(2, Math.min(4, Math.max(headers.length, ...rows.map((row) => row.length))));
  const normalizedHeaders = Array.from({ length: colCount }, (_, i) => cleanText(headers[i] || "", 70));
  const bodyRows = rows.slice(0, 6).map((row) => Array.from({ length: colCount }, (_, i) => cleanText(row[i] || "", 90)));
  const tableRows = [
    normalizedHeaders.map((cell) => ({
      text: cell,
      options: { bold: true, color: theme.onAccent, fill: { color: theme.accent }, fontFace: theme.bodyFont, fontSize: 12.5, margin: 0.09 },
    })),
    ...bodyRows.map((row, r) => row.map((cell) => ({
      text: cell,
      options: {
        color: theme.ink,
        fill: { color: r % 2 === 0 ? theme.surface : theme.background },
        fontFace: theme.bodyFont,
        fontSize: 12.5,
        margin: 0.09,
      },
    }))),
  ];
  const totalW = 11.86;
  const firstW = colCount >= 3 ? 2.6 : totalW * 0.36;
  const otherW = (totalW - firstW) / (colCount - 1);
  const colW = [firstW, ...Array.from({ length: colCount - 1 }, () => otherW)];
  slide.addTable(tableRows, {
    x: 0.62,
    y: 2.02,
    w: totalW,
    colW,
    rowH: bodyRows.length > 4 ? 0.68 : 0.82,
    border: { type: "solid", pt: 0.75, color: theme.line },
    fontFace: theme.bodyFont,
    fontSize: 12.5,
    color: theme.ink,
    fill: { color: theme.surface },
    valign: "middle",
    autoPage: false,
  });
  if (!bodyRows.length) {
    addText(slide, "Add rows to this table to compare options or data.", {
      x: 0.62, y: 6.3, w: 11.8, h: 0.4, fontFace: theme.bodyFont, fontSize: 13, color: theme.muted,
    });
  }
  slide.addNotes(spec.notes);
}

function renderTimelineSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "", page, total);
  const steps = (spec.steps && spec.steps.length ? spec.steps : spec.bullets || []).slice(0, 5);
  const top = 2.05;
  const rowH = Math.min(0.9, 4.45 / Math.max(1, steps.length));
  steps.forEach((step, index) => {
    const y = top + index * rowH;
    addRect(slide, 0.64, y, 0.66, 0.66, theme.accent);
    addText(slide, String(index + 1), {
      x: 0.64, y: y + 0.04, w: 0.66, h: 0.56, fontFace: theme.displayFont, fontSize: 19, color: theme.onAccent, bold: true, align: "center", valign: "middle",
    });
    addText(slide, cleanText(step, 160), {
      x: 1.62, y: y + 0.06, w: 10.6, h: Math.max(0.38, rowH - 0.14), fontFace: theme.bodyFont, fontSize: 17.5, color: theme.ink, valign: "middle", fit: "shrink",
    });
    if (index < steps.length - 1) addRule(slide, 0.95, y + 0.7, 0.04, theme, theme.line);
  });
  slide.addNotes(spec.notes);
}

function renderStatSlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "", page, total);
  addRect(slide, 0.62, 2.0, 4.25, 4.55, theme.surface, { line: theme.line });
  const statText = cleanText(spec.stat || "1 / 3", 140);
  const statSize = statText.length > 28 ? 22 : statText.length > 16 ? 30 : statText.length > 9 ? 42 : 62;
  addText(slide, statText, {
    x: 0.92, y: 2.25, w: 3.65, h: 1.95, fontFace: theme.displayFont, fontSize: statSize, color: theme.accent, bold: true, valign: "middle", fit: "shrink",
  });
  addRule(slide, 0.92, 4.22, 1.1, theme, theme.accent);
  addText(slide, cleanText(spec.statLabel || "One clear idea to remember", 140), {
    x: 0.92, y: 4.48, w: 3.65, h: 1.45, fontFace: theme.bodyFont, fontSize: 15.5, color: theme.ink, fit: "shrink",
  });
  addTextBlock(slide, spec.bullets || [], {
    x: 5.35, y: 2.15, w: 7.1, h: 3.85, fontFace: theme.bodyFont, fontSize: 17.5, color: theme.ink,
  });
  slide.addNotes(spec.notes);
}

function renderSummarySlide(pptx, deck, spec, theme, page, total) {
  const slide = pptx.addSlide();
  slide.background = { color: theme.background };
  addContentHeader(slide, { ...spec, topic: deck.topic }, theme, "CLOSING", page, total);
  const items = (spec.takeaways && spec.takeaways.length ? spec.takeaways : spec.bullets || []).slice(0, 4);
  const cardW = items.length > 2 ? 3.78 : 5.78;
  items.forEach((item, index) => {
    const col = items.length > 2 ? index % 2 : index;
    const row = items.length > 2 ? Math.floor(index / 2) : 0;
    const x = 0.62 + col * (cardW + 0.26);
    const y = 2.05 + row * 2.14;
    addRect(slide, x, y, cardW, 1.86, theme.surface, { line: theme.line });
    addRect(slide, x, y, 0.08, 1.86, theme.accent);
    addText(slide, String(index + 1).padStart(2, "0"), {
      x: x + 0.3, y: y + 0.24, w: 0.8, h: 0.3, fontFace: theme.bodyFont, fontSize: 10.5, color: theme.accent, bold: true, charSpacing: 1.2,
    });
    addText(slide, cleanText(item, 160), {
      x: x + 0.3, y: y + 0.64, w: cardW - 0.58, h: 1.0, fontFace: theme.bodyFont, fontSize: 16, color: theme.ink, fit: "shrink",
    });
  });
  slide.addNotes(spec.notes);
}

const SLIDE_RENDERERS = {
  bullets: renderBulletsSlide,
  section: renderSectionSlide,
  twocolumn: renderTwoColumnSlide,
  table: renderTableSlide,
  timeline: renderTimelineSlide,
  stat: renderStatSlide,
  summary: renderSummarySlide,
};

function createPresentation(PptxGenJS, deck, theme) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "Proxima";
  pptx.company = "Proxima";
  pptx.subject = deck.title || "Proxima deck";
  pptx.title = deck.title || "Proxima deck";
  pptx.lang = "en-US";
  pptx.theme = {
    headFontFace: theme.displayFont,
    bodyFontFace: theme.bodyFont,
    lang: "en-US",
  };
  return pptx;
}

function renderOrderedSlides(pptx, deck, theme, slides) {
  const total = slides.length;
  slides.forEach((spec, index) => {
    const page = index + 1;
    if (spec.layout === "title") {
      renderTitleSlide(pptx, deck, theme, spec, page, total);
      return;
    }
    const renderer = SLIDE_RENDERERS[spec.layout] || renderBulletsSlide;
    renderer(pptx, deck, spec, theme, page, total);
  });
}

export function buildPptxPresentation(PptxGenJS, input, options = {}) {
  if (typeof PptxGenJS !== "function") {
    throw new Error("PptxGenJS is not loaded. Rebuild the desktop app or reload the page.");
  }
  if (isStudioDeck(input)) {
    const deck = normalizeEditorDeck(input, options);
    const theme = PPTX_THEMES[deck.theme] || PPTX_THEMES.minimal_dark;
    const pptx = createPresentation(PptxGenJS, deck, theme);
    renderOrderedSlides(pptx, deck, theme, deck.slides);
    const slideCount = pptx.slides ? pptx.slides.length : deck.slides.length;
    return { pptx, deck, theme, slideCount };
  }
  const deck = normalizeDeckSpec(input, options);
  const theme = PPTX_THEMES[deck.theme] || PPTX_THEMES.minimal_dark;
  const pptx = createPresentation(PptxGenJS, deck, theme);
  const total = deck.slides.length + 1;
  renderTitleSlide(pptx, deck, theme, null, 1, total);
  deck.slides.forEach((spec, index) => {
    const renderer = SLIDE_RENDERERS[spec.layout] || renderBulletsSlide;
    renderer(pptx, deck, spec, theme, index + 2, total);
  });
  const slideCount = pptx.slides ? pptx.slides.length : total;
  return { pptx, deck, theme, slideCount };
}

export async function buildPptxBlob(PptxGenJS, input, options = {}) {
  const { pptx, deck, theme, slideCount } = buildPptxPresentation(PptxGenJS, input, options);
  const output = await pptx.write({ outputType: "blob" });
  const pptxMime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const blob = new Blob([output], { type: pptxMime });
  return { blob, deck, theme, slideCount, fileName: options.fileName || pptxFileName(deck.title) };
}

export async function exportPptxFile(PptxGenJS, input, options = {}) {
  const { pptx, deck } = buildPptxPresentation(PptxGenJS, input, options);
  const fileName = options.fileName || pptxFileName(deck.title);
  // In the browser PptxGenJS triggers a direct local download.
  await pptx.writeFile({ fileName });
  return { fileName, deck };
}

export async function buildEditedPptxBlob(PptxGenJS, model, options = {}) {
  return buildPptxBlob(PptxGenJS, normalizeEditorDeck(model, options), options);
}

export async function exportEditedPptxFile(PptxGenJS, model, options = {}) {
  return exportPptxFile(PptxGenJS, normalizeEditorDeck(model, options), options);
}

export const deckBuilder = {
  themes: PPTX_THEMES,
  themeList: PPTX_THEME_LIST,
  layouts: PPTX_SLIDE_LAYOUTS,
  legacyThemeKeys: PPTX_LEGACY_THEME_KEYS,
  resolveThemeKey: resolvePptxThemeKey,
  parseInput: parseDeckInput,
  normalize: normalizeDeckSpec,
  outline: localDeckOutline,
  buildPresentation: buildPptxPresentation,
  buildBlob: buildPptxBlob,
  exportFile: exportPptxFile,
  fileName: pptxFileName,
  editorModel: deckToEditorModel,
  normalizeEditor: normalizeEditorDeck,
  buildEditedBlob: buildEditedPptxBlob,
  exportEditedFile: exportEditedPptxFile,
  isStudioDeck,
};

export default deckBuilder;
