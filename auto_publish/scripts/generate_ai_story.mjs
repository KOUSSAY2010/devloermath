import fs from 'node:fs';
import path from 'node:path';

const STORIES_FILE = path.resolve('stories.json');

export async function generateAndAddAiStory(apiKey) {
  const stories = fs.existsSync(STORIES_FILE) ? JSON.parse(fs.readFileSync(STORIES_FILE, 'utf8')) : [];
  const existingSlugs = stories.map((s) => s.slug);
  const existingTitles = stories.map((s) => s.title);

  const prompt = `You are the writer and director of viral vertical animated explainer shorts (like "Why Perfect Railroads Don't Work", 37M views).
Style: flat-paint round-head bean characters with bold black ink outlines acting out a tiny clever drama in a bright, stylized 3D world.

Write a brand new, TRUE, surprising hidden-mechanism story in **ENGLISH** (real engineering, science, history, architecture, or everyday trick that looks stupid at first glance, then turns out brilliant!).
IMPORTANT: You must ALSO design the custom 3D scene objects ("objects" array: 10 to 18 primitives representing the ACTUAL hero machine/building/vehicle/mechanism of the story plus background props, positioned around z=-2 to z=-14, keeping x between -8 and +8, y above 0, NEVER blocking the two characters standing at x=-0.92 and x=+0.92, z=0.4) AND the 2D comparison card ("chart").
Examples of tone (do NOT repeat them):
- Why lighthouses wear stripes instead of only lamps
- Why airplanes have tiny holes in their windows
- Why manhole covers are round instead of square
- Why skyscrapers hang giant pendulums inside
- Why Roman concrete gets stronger in seawater

Avoid repeating any previous title or slug:
Previous titles: ${JSON.stringify(existingTitles)}
Previous slugs: ${JSON.stringify(existingSlugs)}

Return ONLY valid JSON (no markdown code fences, no extra text) with this exact shape:
{
  "id": "story-${Date.now()}",
  "slug": "short-kebab-slug",
  "title": "Catchy viral title WITH 1-2 relevant emojis (5-9 words, under 85 chars)",
  "hook": "Opening punchy hook sentence (15-22 words)",
  "script": "Complete 105-125 word English voiceover narration (38-45 seconds spoken): (1) strange object or rule that looks stupid, (2) skeptic laughs or tests the 'perfect' way, (3) disaster/surprise happens, (4) clever reveal of why the weird design is brilliant, (5) end with a clear, energetic call to action asking viewers to like the video, leave a comment, and subscribe for more!",
  "theme": "one of: railway, aviation, city, harbor, desert, lab",
  "seconds": 40,
  "hero": {
    "coat": "#1F7A6E",
    "trousers": "#2C3A47",
    "accent": "#E8B949",
    "outfit": "one of: overalls, uniform, suit, oilskin, worker, doctor, tweed, gent",
    "hat": "one of: peaked, cap, souwester, beanie, bowler, top, fedora, chef, none",
    "hatCol": "#2C3E50",
    "headShape": "one of: squircle, egg, bean",
    "mustache": true,
    "beard": "#5C3A21",
    "propR": "one of: stick, pointer, book, paper, scroll, telescope, mug, gavel, none"
  },
  "rival": {
    "coat": "#D4A33A",
    "trousers": "#262626",
    "accent": "#1E1E1E",
    "outfit": "one of: gent, suit, uniform, doctor, worker, overalls",
    "hat": "one of: bowler, top, fedora, peaked, cap, none",
    "hatCol": "#1A1A1A",
    "headShape": "one of: egg, squircle, bean",
    "mustache": true,
    "beard": "#2A2421",
    "propR": "one of: pointer, stick, letter, paper, pipe, none"
  },
  "world": {
    "skyTop": "#1D5CA8",
    "skyMid": "#4C93DC",
    "skyHorizon": "#BFE2FF",
    "fog": "#9BCBF5",
    "groundColor": "#5B626E",
    "groundPattern": "one of: asphalt, gravel, water, tile, sand",
    "sunColor": "#FFF9D6",
    "cloudColor": "#FFFFFF"
  },
  "objects": [
    {
      "shape": "one of: box, cylinder, sphere, cone, torus, octahedron",
      "pos": [0, 2.0, -3.5],
      "rot": [0, 0, 0],
      "size": [2.4, 1.4, 1.2],
      "color": "#E2E8F0",
      "emissive": "#000000",
      "opacity": 1,
      "metalness": 0.3,
      "roughness": 0.5,
      "anim": "one of: none, spin, bob, pulse, slideX, sway"
    }
  ],
  "chart": {
    "header": "SHORT UPPERCASE COMPARISON TITLE",
    "leftTitle": "WRONG WAY",
    "leftEmoji": "1 emoji",
    "leftText": "Max 5 words explaining disaster",
    "rightTitle": "CLEVER DESIGN",
    "rightEmoji": "1 emoji",
    "rightText": "Max 5 words explaining why it works"
  },
  "description": "Exciting 3-4 sentence YouTube Shorts description WITH relevant emojis explaining the shocking hook, a teaser question to drive comments, and a strong call to like & subscribe for more hidden engineering/science stories!",
  "hashtags": ["Provide 22 to 28 relevant lowercase hashtags starting with # (including #shorts, #viral, #facts, #engineering, #science, #animation, #explained, plus topic-specific hashtags)"],
  "tags": ["Provide 22 to 30 high-reach YouTube search tags relevant to the story (short 1-4 word phrases, no # symbol, total under 480 characters)"],
  "captions": ["key", "words", "from", "story"]
}`;

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let data = null;
  let lastError = null;
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.95,
            responseMimeType: 'application/json',
          },
        }),
      });
      const json = await response.json();
      if (json?.candidates?.[0]?.content?.parts?.[0]?.text) {
        data = json;
        break;
      }
      lastError = new Error(`Model ${model}: ` + JSON.stringify(json));
    } catch (e) {
      lastError = e;
    }
  }

  if (!data) {
    throw lastError || new Error('Failed to generate story via Gemini API.');
  }

  const content = data.candidates[0].content.parts[0].text.trim();
  const stripped = content.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '');
  const match = stripped.match(/\{[\s\S]*\}/);
  const newStory = JSON.parse(match ? match[0] : stripped);
  if (!newStory.id) newStory.id = `story-${Date.now()}`;
  if (!newStory.slug) newStory.slug = `story-${Date.now()}`;

  stories.push(newStory);
  fs.writeFileSync(STORIES_FILE, JSON.stringify(stories, null, 2), 'utf8');
  console.log(`✨ [Master-Shorts AI] Generated new character story: [${newStory.slug}] ${newStory.title}`);
  return newStory;
}
