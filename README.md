# IELTS Writing Studio

An editorial, calm creative writing studio for practising IELTS Academic and General Training Writing.

> *"Your writing is not bad. It is a skill that can be developed."*

---

## Studio Spaces

- **Studio Home (`/`)**: Live 4-band sentence morphing studio, "Try Your Own Sentence" AI rewrite tool, and Returning Studio Desk summary when local history exists.
- **The Arena (`/arena`)**: 15 original practice prompts across Task 2, Academic Task 1 (with interactive SVG charts + data tables), and General Training Letters. Includes Practice, Exam, and Free modes, timestamp-accurate Heartbeat Timer, X-Ray self-editing mode, Planning Pad, and 30-second Panic Brainstorm Helper.
- **Anatomy Lab (`/anatomy-lab`)**: Original model essays featuring Essay Surgeon paragraph breakdowns, multi-layer linguistic annotations, bidirectional Data Storytelling charts with text tables, Overview Builder, Scrambled Essay reordering, and Band 6.5 vs 8.0 comparisons.
- **Lexical Alchemist (`/lexical-alchemist`)**: Cliché Graveyard (with Ghost Mode scanner), Collocation Magnet drag/keyboard matching canvas, Paraphrase Forge, Register Slider, Word Family Trees, Gemini Word Explorer, and an SM-2 Vocabulary Notebook.
- **Examiner's Mind (`/examiners-mind`)**: Structured 4-criterion AI diagnostics with conservative band estimates, confidence ranges, server- and client-side verbatim quote verification, Sentence Surgery, Before & After Museum, Rewrite Roulette, and evaluation history comparison.
- **Wall of Wins (`/wall-of-wins`)**: Deterministic daily 60-Second Hook Challenge, clearly labelled sample-writer gallery with structured feedback, 5 daily micro-challenges, and gentle rest-day streak tracking.
- **My Constellation (`/constellation`)**: Interactive dark night-sky canvas rendered strictly 1:1 from real `ActivityEvent` logs, Writing DNA diagnostics (unlocks at 3+ unique essays), and personalized daily Study Plan.
- **Settings (`/settings`) & Privacy (`/privacy`)**: Light Ivory / Dark Slate theme toggle, typography scaling, reduced motion preference, optional soft Web Audio cues, full JSON **Export my data**, **Delete my data**, and transparent documentation of local vs. AI data handling.

---

## Local Setup & Commands

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (optional for live Gemini AI; without a key, AI tools run transparently in `DEMO MODE`):
   ```bash
   cp .env.example .env
   # Set GEMINI_API_KEY in .env
   ```
3. Run development server (Express + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
4. Type-check, build, and run automated tests:
   ```bash
   npm run lint
   npm run build
   npx tsx --test tests/*.test.ts
   ```

---

## Known Limitations

- **Practice Estimates Only**: All AI band scores display *"AI estimate, not an official IELTS result."* Automated scoring cannot replicate human IELTS examiner calibration or official exam conditions.
- **Browser-Local Persistence**: All essays, drafts, Notebook cards, evaluations, and activity events are stored solely in your browser's `localStorage`. There are no user accounts or cloud sync; clearing browser site data permanently removes local progress unless exported via **Settings → Export my data**.
- **AI Key & Offline Dependency**: Live AI features (`/api/transform-sentence`, `/api/brainstorm`, `/api/word-explain`, `/api/evaluate-essay`, `/api/rewrite-feedback`) require a valid server-side `GEMINI_API_KEY` and internet connectivity. When offline or when no key is configured, features surface clear offline/error states with retry controls and clearly labelled **DEMO MODE** previews.
- **Simulated Community Gallery**: Because there is no multi-user backend, gallery entries in Wall of Wins are curated static examples explicitly labelled **Sample writer**—votes and feedback remain local to your browser.
- **Original Practice Content**: Arena prompts and Anatomy Lab essays are original practice exercises, not official Cambridge/British Council/IDP exam papers.
- **Writing DNA Threshold**: Pattern analysis in My Constellation requires at least **3 unique saved essays** before generating vocabulary diversity and rhythm insights.
- **X-Ray & Sentence Heuristic Boundaries**: Client-side X-Ray highlights and Data Storytelling matches rely on curated linguistic patterns rather than full morphological parsing, and subtle edge cases may require human judgement.
